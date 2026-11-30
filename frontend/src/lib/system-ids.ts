// Every table's id is a serial (int4): a larger number cannot name a row, and
// Postgres refuses it with an error instead of matching nothing.
const MAX_ROW_ID = 2147483647;

const MAX_EXTRA_MOUNTS = 50;

/** Whether `value` could be the id of a row at all, before asking the database. */
export function isRowId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_ROW_ID;
}

/** Whether `value` could be a mount id at all, before asking the database. */
export function isSystemId(value: unknown): value is number {
  return isRowId(value);
}

/**
 * The mount ids among an entry's values, primary and others, for looking up
 * their names. A queued edit holds whatever was sent, so what cannot be an id
 * is left out: one such number would fail the lookup for the whole page.
 */
export function mountIdsIn(values: Record<string, unknown>): number[] {
  return [values.systemId, values.systemIds].flat().filter(isSystemId);
}

/**
 * An edit's proposed extra mounts ("also made for"), as sorted unique ids
 * without the primary. Null when the value is not a short list of ids.
 */
export function parseExtraSystemIds(value: unknown, primarySystemId: number | null): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_EXTRA_MOUNTS) return null;
  if (!value.every(isSystemId)) return null;
  return [...new Set(value)]
    .filter((id) => id !== primarySystemId)
    .sort((a, b) => a - b);
}
