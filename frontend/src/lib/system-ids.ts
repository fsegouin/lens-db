// systems.id is a serial (int4): a larger number cannot name a mount, and
// Postgres refuses it with an error instead of matching nothing.
const MAX_SYSTEM_ID = 2147483647;

const MAX_EXTRA_MOUNTS = 50;

/** Whether `value` could be a mount id at all, before asking the database. */
export function isSystemId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_SYSTEM_ID;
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
