import { db, type Database } from "@/db";
import { lensSystems, systems } from "@/db/schema";
import { asc, eq, inArray, sql } from "drizzle-orm";

/**
 * Replace a lens's mount availability (lens_systems) with `systemIds`.
 * The primary mount (lenses.systemId) is always kept in the set; a DB
 * trigger enforces the same invariant for writes that bypass this helper.
 * Pass the transaction as `executor` when the lens is written in one.
 */
export async function syncLensSystems(
  lensId: number,
  primarySystemId: number | null | undefined,
  systemIds: number[],
  executor: Pick<Database, "select" | "transaction"> = db,
): Promise<boolean> {
  const ids = new Set(systemIds.filter((n) => Number.isInteger(n)));
  if (primarySystemId) ids.add(primarySystemId);
  // Report whether the mounts actually changed, so an edit that only touched
  // the description does not have to clear every mount page's cache.
  const current = await executor
    .select({ systemId: lensSystems.systemId })
    .from(lensSystems)
    .where(eq(lensSystems.lensId, lensId));
  if (current.length === ids.size && current.every((r) => ids.has(r.systemId))) return false;
  await executor.transaction(async (tx) => {
    await tx.delete(lensSystems).where(eq(lensSystems.lensId, lensId));
    if (ids.size > 0) {
      await tx
        .insert(lensSystems)
        .values([...ids].map((systemId) => ({ lensId, systemId })))
        .onConflictDoNothing();
    }
  });
  return true;
}

/**
 * Lens revisions written before mounts joined the snapshot have no
 * `systemIds`, so the first mount change after them would be invisible in
 * the history and a revert to them could not undo it. Call this before a
 * write that may change a lens's mounts or primary mount, and before the
 * row update (whose trigger adds a new primary to lens_systems): the latest
 * revision then learns the mounts the lens has had until now.
 */
export async function recordMountBaseline(lensId: number): Promise<void> {
  await db.execute(sql`
    update revisions
    set data = data || jsonb_build_object(
      'systemIds',
      coalesce(
        (select jsonb_agg(system_id order by system_id) from lens_systems where lens_id = ${lensId}),
        '[]'::jsonb
      )
    )
    where id = (
      select id from revisions
      where entity_type = 'lens' and entity_id = ${lensId}
      order by revision_number desc
      limit 1
    )
    and not (data ? 'systemIds')
  `);
}

/**
 * A lens's other mounts once its primary mount changes from `oldPrimary` to
 * `newPrimary` and nobody said otherwise: the others stay, the old primary
 * goes, because changing the primary mount corrects it. A lens also made for
 * the old mount says so in its list of other mounts.
 */
export async function extrasAfterPrimaryChange(
  lensId: number,
  oldPrimary: number | null,
  newPrimary: number | null,
): Promise<number[]> {
  return (await getLensSystemIds(lensId)).filter((id) => id !== oldPrimary && id !== newPrimary);
}

/** Every mount a lens is listed for, primary included, in id order. */
export async function getLensSystemIds(
  lensId: number,
  executor: Pick<Database, "select"> = db,
): Promise<number[]> {
  const rows = await executor
    .select({ systemId: lensSystems.systemId })
    .from(lensSystems)
    .where(eq(lensSystems.lensId, lensId))
    .orderBy(asc(lensSystems.systemId));
  return rows.map((r) => r.systemId);
}

/** The ids among `ids` that are still mounts: one merged away since is dropped. */
export async function existingSystemIds(ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: systems.id })
    .from(systems)
    .where(inArray(systems.id, ids));
  const known = new Set(rows.map((r) => r.id));
  return ids.filter((id) => known.has(id));
}

/** Mount names by id, for showing an edit's mount ids to a person. */
export async function systemNamesById(ids: Iterable<number>): Promise<Record<number, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return {};
  const rows = await db
    .select({ id: systems.id, name: systems.name })
    .from(systems)
    .where(inArray(systems.id, unique));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}
