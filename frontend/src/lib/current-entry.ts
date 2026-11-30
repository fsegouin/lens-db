import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { cameras, lenses } from "@/db/schema";

/**
 * The id a stored entry id stands for now: the entry it has been merged into
 * since, or itself. For joining a stored match to the entry to act on.
 */
export function currentEntryId(
  table: typeof lenses | typeof cameras,
  storedId: PgColumn,
): SQL<number | null> {
  return sql`(select coalesce(stored.merged_into_id, stored.id) from ${table} stored where stored.id = ${storedId})`;
}
