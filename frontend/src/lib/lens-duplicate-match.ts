import { normalizeName } from "./search.ts";

/**
 * Spotting a new lens submission that is already in the catalogue.
 *
 * The usual case is the same lens on another mount. The catalogue keeps one
 * entry per lens with every mount it was sold for, but a contributor who
 * does not know that submits a second entry, named the way they remember it.
 * The focal length and aperture narrow the candidates in SQL; the words of
 * the name that are not the brand or those numbers decide which to show.
 */

export type LensKey = { focalMin: number; focalMax: number; aperture: number | null };

/** A listed lens a new submission may be, as the 409 from /api/submissions names it. */
export type PossibleDuplicate = { name: string; slug: string; mounts: string[] };

// A range is written with a hyphen or, after autocorrect, an en dash.
const FOCAL = /(\d+(?:\.\d+)?)\s*(?:[-–]\s*(\d+(?:\.\d+)?)\s*)?mm/i;
// "F/2.8", "f2.8" and "1:2.8" all name the same aperture. A number followed
// by "mm" is a focal length after a mount letter ("Nikon F 28mm"), not one.
const APERTURE = /(?:\bf\s*\/?\s*|\b1\s*:\s*)(\d+(?:\.\d+)?)(?!\d|\.\d|\s*mm)/i;

function positive(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The focal length and aperture of a submission, from its fields or, when
 * those are blank, from its name. Null without a focal length: a name alone
 * is too vague to call anything a duplicate.
 */
export function lensKey(
  name: string,
  fields: { focalLengthMin?: unknown; focalLengthMax?: unknown; apertureMin?: unknown },
): LensKey | null {
  const focal = name.match(FOCAL);
  const focalMin = positive(fields.focalLengthMin) ?? positive(focal?.[1]);
  if (focalMin === null) return null;
  const focalMax = positive(fields.focalLengthMax) ?? positive(focal?.[2]) ?? focalMin;
  const aperture = positive(fields.apertureMin) ?? positive(name.match(APERTURE)?.[1]);
  return { focalMin, focalMax, aperture };
}

/**
 * The words that tell one lens of a given focal length from another: the
 * name without its brand, its numbers and its aperture. "Sigma Mini-Wide MF
 * 28mm F/2.8 II" gives mini, wide, mf and ii.
 */
export function modelWords(name: string, brand?: string | null): Set<string> {
  const words = normalizeName(name).toLowerCase().split(/\s+/).filter(Boolean);
  const brandWords = new Set(
    normalizeName(brand || words[0] || "").toLowerCase().split(/\s+/).filter(Boolean),
  );
  return new Set(
    words
      .map((w) => w.replace(/^\.+|\.+$/g, ""))
      .filter(
        (w) =>
          w.length > 0 &&
          !brandWords.has(w) &&
          w !== "f" &&
          w !== "mm" &&
          !/^\d[\d.]*(mm)?$/.test(w) &&
          !/^f\d[\d.]*$/.test(w),
      ),
  );
}

/**
 * Which candidates (already matched on brand, focal length and aperture)
 * read as the submitted lens, closest first. A candidate qualifies when it
 * carries at least half of the submission's model words. A submission with
 * none ("Sigma 28mm f/2.8") cannot be told apart from any of them, so every
 * candidate is shown.
 */
export function rankDuplicates<T extends { name: string; brand: string | null }>(
  submitted: { name: string; brand?: string | null },
  candidates: T[],
  limit = 5,
): T[] {
  const wanted = modelWords(submitted.name, submitted.brand);
  return candidates
    .map((candidate) => {
      const words = modelWords(candidate.name, candidate.brand);
      let shared = 0;
      for (const w of wanted) if (words.has(w)) shared++;
      const share = wanted.size === 0 ? 1 : shared / wanted.size;
      return { candidate, share, extra: words.size - shared };
    })
    .filter((r) => r.share >= 0.5)
    .sort((a, b) => b.share - a.share || a.extra - b.extra || a.candidate.name.localeCompare(b.candidate.name))
    .slice(0, limit)
    .map((r) => r.candidate);
}
