import { unstable_cache } from "next/cache";
import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { cameras, lenses, lensSystems, systems } from "@/db/schema";
import { buildBrandMatch } from "@/lib/search";
import { lensKey, rankDuplicates } from "@/lib/lens-duplicate-match";
import { findCameraDuplicates, type CatalogueCamera } from "@/lib/camera-duplicate-match";

/** A listed lens or camera that a new submission may be. */
export type PossibleDuplicate = {
  id: number;
  name: string;
  slug: string;
  year: number | null;
  mounts: string[];
};

/**
 * Every camera name, retired duplicates included: those still lead to the
 * camera they were merged into. Five short columns of a few thousand rows.
 */
export async function loadCameraNames(): Promise<CatalogueCamera[]> {
  return db
    .select({
      id: cameras.id,
      name: cameras.name,
      alias: cameras.alias,
      brand: cameras.brand,
      mergedIntoId: cameras.mergedIntoId,
    })
    .from(cameras)
    .orderBy(asc(cameras.id));
}

/**
 * The same names for the check that runs while someone types. A submission
 * and the review queue read the table itself, so a camera added a moment ago
 * is never missed where it counts.
 */
export const getCachedCameraNames = unstable_cache(loadCameraNames, ["camera-duplicate-names"], {
  revalidate: 3600,
  tags: ["cameras"],
});

/**
 * Listed cameras whose name, alias or former name is the submitted one.
 */
export async function findPossibleCameras(
  data: Record<string, unknown>,
  names: CatalogueCamera[],
): Promise<PossibleDuplicate[]> {
  const ids = findCameraDuplicates(
    { name: String(data.name ?? ""), alias: typeof data.alias === "string" ? data.alias : null },
    names,
  );
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: cameras.id,
      name: cameras.name,
      slug: cameras.slug,
      year: cameras.yearIntroduced,
      mount: systems.name,
    })
    .from(cameras)
    .leftJoin(systems, eq(cameras.systemId, systems.id))
    .where(and(inArray(cameras.id, ids), isNull(cameras.mergedIntoId)));
  return ids.flatMap((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row) return [];
    const { mount, ...camera } = row;
    return [{ ...camera, mounts: mount ? [mount] : [] }];
  });
}

/**
 * Listed lenses a new lens may be: same brand, focal length and aperture, and
 * a name that reads as the same lens. Most often it is the same lens on
 * another mount, which belongs on the existing entry rather than in a second
 * one.
 */
export async function findPossibleLenses(data: Record<string, unknown>): Promise<PossibleDuplicate[]> {
  const name = String(data.name ?? "");
  const key = lensKey(name, data);
  if (!key) return [];
  const brand = typeof data.brand === "string" && data.brand.trim() ? data.brand.trim() : null;
  const brandWord = brand ?? name.trim().split(/\s+/)[0];
  const namePrefix = `${brandWord.replace(/[\\%_]/g, "\\$&")}%`;

  const candidates = await db
    .select({
      id: lenses.id,
      name: lenses.name,
      slug: lenses.slug,
      brand: lenses.brand,
      year: lenses.yearIntroduced,
    })
    .from(lenses)
    .where(
      and(
        isNull(lenses.mergedIntoId),
        sql`abs(${lenses.focalLengthMin} - ${key.focalMin}) < 0.05`,
        sql`abs(coalesce(${lenses.focalLengthMax}, ${lenses.focalLengthMin}) - ${key.focalMax}) < 0.05`,
        // A row without an aperture may well be the same lens: many imported
        // rows have no specs, and those are the ones dedupe passes miss.
        key.aperture === null
          ? undefined
          : sql`(${lenses.apertureMin} is null or abs(${lenses.apertureMin} - ${key.aperture}) < 0.05)`,
        or(buildBrandMatch(lenses.brand, brandWord), ilike(lenses.name, namePrefix)),
      ),
    )
    .limit(200);

  const matches = rankDuplicates({ name, brand }, candidates);
  if (matches.length === 0) return [];
  const mountRows = await db
    .select({ lensId: lensSystems.lensId, name: systems.name })
    .from(lensSystems)
    .innerJoin(systems, eq(lensSystems.systemId, systems.id))
    .where(inArray(lensSystems.lensId, matches.map((m) => m.id)))
    .orderBy(asc(systems.name));
  return matches.map(({ id, name, slug, year }) => ({
    id,
    name,
    slug,
    year,
    mounts: mountRows.filter((r) => r.lensId === id).map((r) => r.name),
  }));
}

/**
 * Possible duplicates for each pending edit that would add a lens or camera,
 * by edit id. Edits with none are left out.
 */
export async function possibleDuplicatesOf(
  edits: { id: number; entityType: string; entityId: number; changes: unknown }[],
): Promise<Map<number, PossibleDuplicate[]>> {
  const additions = edits.filter(
    (e) => e.entityId === 0 && (e.entityType === "lens" || e.entityType === "camera"),
  );
  const names = additions.some((e) => e.entityType === "camera") ? await loadCameraNames() : [];
  const found = await Promise.all(
    additions.map(async (e) => {
      const data = (e.changes ?? {}) as Record<string, unknown>;
      const matches =
        e.entityType === "camera" ? await findPossibleCameras(data, names) : await findPossibleLenses(data);
      return [e.id, matches] as const;
    }),
  );
  return new Map(found.filter(([, matches]) => matches.length > 0));
}
