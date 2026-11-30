// The columns that hold whole numbers; the other numbers are 32-bit floats.
const INTEGER_FIELDS = new Set([
  "systemId",
  "lensElements", "lensGroups", "diaphragmBlades",
  "yearIntroduced", "yearDiscontinued",
]);

const REAL_FIELDS = new Set([
  "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
  "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
  "megapixels",
]);

const BOOLEAN_FIELDS = new Set(["isZoom", "isMacro", "isPrime", "hasStabilization", "hasAutofocus"]);

const MAX_INTEGER = 2147483647;

function parseNumber(field: string, value: unknown): number | null {
  const n = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (INTEGER_FIELDS.has(field)) return Number.isInteger(n) && Math.abs(n) <= MAX_INTEGER ? n : null;
  const stored = Math.fround(n);
  return Number.isFinite(stored) && (stored !== 0 || n === 0) ? n : null;
}

/**
 * A field of a submission or an edit, as its column takes it, or why it is
 * refused. A request body is not typed: an object or a list in a text field
 * has no length to check, breaks the review page that prints it, and is
 * stored as text. A number its column cannot hold fails on approval.
 */
export function parseSubmittedValue(
  field: string,
  value: unknown,
): { ok: true; value: string | number | boolean | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, value };
  const isInteger = INTEGER_FIELDS.has(field);
  if (isInteger || REAL_FIELDS.has(field)) {
    if (value === "") return { ok: true, value: null };
    const n = parseNumber(field, value);
    return n === null
      ? { ok: false, error: `${field} must be a ${isInteger ? "whole" : "finite"} number` }
      : { ok: true, value: n };
  }
  if (BOOLEAN_FIELDS.has(field)) {
    return typeof value === "boolean" ? { ok: true, value } : { ok: false, error: `${field} must be true or false` };
  }
  return typeof value === "string" ? { ok: true, value } : { ok: false, error: `${field} must be text` };
}
