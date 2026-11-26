import { NextRequest, NextResponse } from "next/server";
import { checkBotId } from "botid/server";
import { db } from "@/db";
import { lenses, cameras, pendingEdits, lensSystems, systems } from "@/db/schema";
import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { requireUserAPI } from "@/lib/user-auth";
import { createRevision } from "@/lib/revisions";
import { revalidateEntity } from "@/lib/revalidate-entity";
import { getUserTier } from "@/lib/edit-validation";
import { getClientIP, hashIP } from "@/lib/api-utils";
import { createRateLimit } from "@/lib/rate-limit";
import { normalizeSensorSize } from "@/lib/sensor-size";
import { normalizeBodyType } from "@/lib/body-type";
import { normalizeShutterControl, normalizeShutterType } from "@/lib/shutter";
import { normalizeControlledValue, refusedValueMessage } from "@/lib/controlled-value";
import { inferCameraBrand } from "@/lib/camera-brand-infer";
import {
  normalizeCoverage,
  normalizeEra,
  normalizeLensType,
  normalizeProductionStatus,
} from "@/lib/vocabularies";
import { buildBrandMatch } from "@/lib/search";
import { lensKey, rankDuplicates, type PossibleDuplicate } from "@/lib/lens-duplicate-match";

const submitLimiter = createRateLimit("submissions", 10, "3600 s"); // 10 submissions per hour

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Lenses already in the catalogue that a new lens submission may be: same
 * brand, focal length and aperture, and a name that reads as the same lens.
 * Most often it is the same lens on another mount, which belongs on the
 * existing entry rather than in a second one.
 */
async function findPossibleDuplicates(data: Record<string, unknown>): Promise<PossibleDuplicate[]> {
  const name = String(data.name);
  const key = lensKey(name, data);
  if (!key) return [];
  const brand = typeof data.brand === "string" && data.brand.trim() ? data.brand.trim() : null;
  const brandWord = brand ?? name.trim().split(/\s+/)[0];
  const namePrefix = `${brandWord.replace(/[\\%_]/g, "\\$&")}%`;

  const candidates = await db
    .select({ id: lenses.id, name: lenses.name, slug: lenses.slug, brand: lenses.brand })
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
  return matches.map((m) => ({
    name: m.name,
    slug: m.slug,
    mounts: mountRows.filter((r) => r.lensId === m.id).map((r) => r.name),
  }));
}

// Allowed fields for new submissions (subset of editable fields)
const lensFields = [
  "name", "url", "brand", "description", "lensType", "era", "productionStatus",
  "systemId",
  "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
  "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
  "lensElements", "lensGroups", "diaphragmBlades",
  "yearIntroduced", "yearDiscontinued",
  "isZoom", "isMacro", "isPrime", "hasStabilization", "hasAutofocus",
  "coverage",
];

const cameraFields = [
  "name", "url", "description", "alias",
  "systemId",
  "sensorType", "sensorSize", "megapixels", "resolution",
  "yearIntroduced", "bodyType", "shutterType", "shutterControl", "weightG",
];

const numericFields = new Set([
  "systemId",
  "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
  "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
  "lensElements", "lensGroups", "diaphragmBlades",
  "yearIntroduced", "yearDiscontinued", "megapixels",
]);

export async function POST(request: NextRequest) {
  const verification = await checkBotId();
  if (verification.isBot) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  const token = request.cookies.get("user_session")?.value;
  const authResult = await requireUserAPI(token);
  if (authResult instanceof NextResponse) return authResult;
  const { user } = authResult;

  // Email verification check
  if (!user.emailVerifiedAt) {
    return NextResponse.json({ error: "Please verify your email before submitting" }, { status: 403 });
  }

  // Ban check
  if (user.isBanned) {
    return NextResponse.json({ error: "Your account is suspended" }, { status: 403 });
  }

  // Rate limit
  const { success: rateLimitOk } = await submitLimiter.limit(`submit:${user.id}`);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many submissions. Please wait before submitting again." }, { status: 429 });
  }

  const body = await request.json();
  const { entityType, data, summary, notDuplicate } = body as {
    entityType: string;
    data: Record<string, unknown>;
    summary: string;
    /** The submitter saw the possible duplicates and says this lens is none of them. */
    notDuplicate?: boolean;
  };

  if (entityType !== "lens" && entityType !== "camera") {
    return NextResponse.json({ error: "Entity type must be 'lens' or 'camera'" }, { status: 400 });
  }

  // Validate name
  const name = data?.name;
  if (!name || typeof name !== "string" || name.trim().length < 2 || name.trim().length > 200) {
    return NextResponse.json({ error: "Name is required (2-200 characters)" }, { status: 400 });
  }

  if (!summary || typeof summary !== "string" || summary.trim().length < 3 || summary.trim().length > 500) {
    return NextResponse.json({ error: "Summary must be 3-500 characters" }, { status: 400 });
  }

  // URL validation
  if (data.url && typeof data.url === "string") {
    if (!/^https?:\/\//i.test(data.url)) {
      return NextResponse.json({ error: "URL must start with http:// or https://" }, { status: 400 });
    }
    if (data.url.length > 2000) {
      return NextResponse.json({ error: "URL is too long (max 2000 characters)" }, { status: 400 });
    }
  }

  // String length validation
  for (const [key, val] of Object.entries(data)) {
    if (typeof val === "string" && val.length > 5000 && key !== "url") {
      return NextResponse.json({ error: `${key} is too long (max 5000 characters)` }, { status: 400 });
    }
  }

  // Build entity data from allowed fields only
  const allowedFields = entityType === "lens" ? lensFields : cameraFields;
  const entityData: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (data[field] !== undefined) {
      let val = data[field];
      if (numericFields.has(field)) {
        val = val != null && val !== "" ? Number(val) : null;
        if (val !== null && !Number.isFinite(val)) {
          return NextResponse.json({ error: `${field} must be a finite number` }, { status: 400 });
        }
      }
      entityData[field] = val;
    }
  }

  // Normalize empty strings to null for text fields
  for (const [key, val] of Object.entries(entityData)) {
    if (val === "" && !numericFields.has(key)) entityData[key] = null;
  }
  // Refuse a value outside a controlled vocabulary, as /api/edits does, so the
  // submitter learns which one was dropped instead of losing it unseen.
  for (const [key, val] of Object.entries(entityData)) {
    const normalized = normalizeControlledValue(key, val);
    if (normalized === undefined) continue;
    if (normalized === null) {
      return NextResponse.json({ error: refusedValueMessage(key, val) }, { status: 400 });
    }
    entityData[key] = normalized;
  }

  entityData.name = name.trim();

  if (entityType === "lens" && notDuplicate !== true) {
    const possibleDuplicates = await findPossibleDuplicates(entityData);
    if (possibleDuplicates.length > 0) {
      return NextResponse.json(
        { error: "This lens may already be in the catalogue", possibleDuplicates },
        { status: 409 },
      );
    }
  }

  const slug = generateSlug(name.trim());
  entityData.slug = slug;

  const ipHash = await hashIP(getClientIP(request));
  const userTier = getUserTier(user);
  const canAutoApply = userTier !== "none";

  if (!canAutoApply) {
    // Queue for admin review
    const [pending] = await db
      .insert(pendingEdits)
      .values({
        entityType,
        entityId: 0, // 0 indicates a new entity creation
        changes: entityData,
        summary: summary.trim(),
        userId: user.id,
        ipHash,
      })
      .returning({ id: pendingEdits.id });

    return NextResponse.json({
      success: true,
      pending: true,
      pendingEditId: pending.id,
      message: "Your submission has been queued for review. An admin will approve it shortly.",
    });
  }

  // Auto-create for trusted users
  let created: { id: number; slug: string };
  try {
  if (entityType === "lens") {
    const [row] = await db
      .insert(lenses)
      .values({
        name: entityData.name as string,
        slug,
        url: (entityData.url as string) || null,
        brand: (entityData.brand as string) || null,
        systemId: (entityData.systemId as number) || null,
        description: (entityData.description as string) || null,
        // The vocabularies the review queue applies on approval; a trusted
        // account's submission skips that queue.
        lensType: normalizeLensType(entityData.lensType),
        era: normalizeEra(entityData.era),
        productionStatus: normalizeProductionStatus(entityData.productionStatus),
        focalLengthMin: (entityData.focalLengthMin as number) ?? null,
        focalLengthMax: (entityData.focalLengthMax as number) ?? null,
        apertureMin: (entityData.apertureMin as number) ?? null,
        apertureMax: (entityData.apertureMax as number) ?? null,
        weightG: (entityData.weightG as number) ?? null,
        filterSizeMm: (entityData.filterSizeMm as number) ?? null,
        minFocusDistanceM: (entityData.minFocusDistanceM as number) ?? null,
        maxMagnification: (entityData.maxMagnification as number) ?? null,
        lensElements: (entityData.lensElements as number) ?? null,
        lensGroups: (entityData.lensGroups as number) ?? null,
        diaphragmBlades: (entityData.diaphragmBlades as number) ?? null,
        yearIntroduced: (entityData.yearIntroduced as number) ?? null,
        yearDiscontinued: (entityData.yearDiscontinued as number) ?? null,
        isZoom: (entityData.isZoom as boolean) ?? false,
        isMacro: (entityData.isMacro as boolean) ?? false,
        isPrime: (entityData.isPrime as boolean) ?? false,
        hasStabilization: (entityData.hasStabilization as boolean) ?? false,
        hasAutofocus: (entityData.hasAutofocus as boolean) ?? false,
        coverage: normalizeCoverage(entityData.coverage),
        specs: {},
        images: [],
      })
      .returning({ id: lenses.id, slug: lenses.slug });
    created = row;
  } else {
    const [row] = await db
      .insert(cameras)
      .values({
        name: entityData.name as string,
        slug,
        url: (entityData.url as string) || null,
        systemId: (entityData.systemId as number) || null,
        description: (entityData.description as string) || null,
        alias: (entityData.alias as string) || null,
        brand: await inferCameraBrand(entityData.name as string),
        sensorType: (entityData.sensorType as string) || null,
        sensorSize: normalizeSensorSize(entityData.sensorSize, entityData.megapixels),
        megapixels: (entityData.megapixels as number) ?? null,
        resolution: (entityData.resolution as string) || null,
        yearIntroduced: (entityData.yearIntroduced as number) ?? null,
        bodyType: normalizeBodyType(entityData.bodyType, entityData.megapixels),
        shutterType: normalizeShutterType(entityData.shutterType),
        shutterControl: normalizeShutterControl(entityData.shutterControl),
        weightG: (entityData.weightG as number) ?? null,
        specs: {},
        images: [],
      })
      .returning({ id: cameras.id, slug: cameras.slug });
    created = row;
  }
  } catch (error) {
    // Postgres unique violation (duplicate name/slug)
    const pgCode =
      (error as { code?: string })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return NextResponse.json(
        { error: "An entity with this name or slug already exists" },
        { status: 409 }
      );
    }
    throw error;
  }

  const isAdmin = user.role === "admin";
  const isTrusted = user.role === "trusted";

  await createRevision({
    entityType,
    entityId: created.id,
    summary: summary.trim(),
    userId: user.id,
    ipHash,
    autoPatrol: isAdmin || isTrusted,
  });

  // A new row must reach the cached lists, not just its own page.
  revalidateEntity(entityType, created.slug);

  return NextResponse.json({
    success: true,
    pending: false,
    entityId: created.id,
    slug: created.slug,
    entityType,
  });
}
