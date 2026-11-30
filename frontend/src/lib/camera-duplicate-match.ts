import { nameKey } from "./search.ts";

/**
 * Spotting a new camera submission that is already in the catalogue.
 *
 * A lens is recognised by its focal length, its aperture and some of its
 * words. A camera has only its name, and one character tells two bodies apart
 * (D3 and D300, 5D and 5DS), so sharing words proves nothing. Whole names are
 * compared instead, once spelling is out of the way: every name the catalogue
 * knows a body by against the names the submission gives.
 */

export type CatalogueCamera = {
  id: number;
  name: string;
  alias: string | null;
  brand: string | null;
  mergedIntoId: number | null;
};

// A submitted alias can run to thousands of characters, and every name in it
// is read once for each brand, for each camera waiting in the review queue.
const MAX_ALIAS_LENGTH = 200;

/** Words people add or leave out without meaning another camera. */
function dropFiller(name: string): string {
  return name
    // "Mark II", "Mk II" and "II" are one generation.
    .replace(/(?<![a-z])m(?:ar)?k\.?\s*(?=[ivx]+\b|\d)/gi, " ")
    .replace(/\bmodel\s+(?=\S)/gi, " ")
    // The catalogue files Fujifilm under Fuji, and Asahi made every Pentax.
    .replace(/\bfujifilm\b/gi, "Fuji")
    .replace(/\basahi\s+(?=pentax\b)/gi, "");
}

const LINE_NAMES = /\b(?:eos|alpha|lumix|coolpix|finepix|powershot|cyber-?shot|digital)\b/gi;

/**
 * The name without its product line ("Canon 5D" for "Canon EOS 5D"), when
 * what remains is still a model: letters and digits after the brand. Without
 * that the Canon EOS 7 would be the Canon 7.
 */
function withoutLine(name: string, brand: string | null): string | null {
  const short = name.replace(LINE_NAMES, " ");
  if (short === name) return null;
  const brandPrefix = nameKey(brand ?? "");
  const key = nameKey(short);
  const model = brandPrefix && key.startsWith(brandPrefix) ? key.slice(brandPrefix.length) : key;
  return /^(?=.*\d)(?=.*[a-z])[a-z0-9 ]{2,}$/.test(model) ? short : null;
}

/**
 * The names a slash separates ("Snappy LXII/Prima BF-8"). It also sits inside
 * single names (500C/M, F/1.9), where one of the words it touches is too
 * short to be a name.
 */
function splitSlashes(name: string): string[] {
  const pieces = name.split("/").map((p) => p.trim());
  const separates = pieces
    .slice(1)
    .every((right, i) => /\S{3,}$/.test(pieces[i]) && /^\S{3,}/.test(right));
  return pieces.length > 1 && separates ? [name, ...pieces] : [name];
}

function splitAlias(alias: string | null | undefined, maxLength = Infinity): string[] {
  const text = alias ?? "";
  const names = text.slice(0, maxLength).split(/\s*[,;]\s*|\s+\/\s+/);
  // Half a name can be another camera's: "Canon 7" starts "Canon 70D".
  if (text.length > maxLength) names.pop();
  return names.flatMap(splitSlashes);
}

function toKeys(names: string[], brand: string | null): Set<string> {
  const keys = new Set<string>();
  const brandPrefix = nameKey(brand ?? "");
  for (const raw of names) {
    const name = dropFiller(raw);
    const short = withoutLine(name, brand);
    for (const spelling of short ? [name, short] : [name]) {
      const key = nameKey(spelling);
      if (key.length < 2 || key === brandPrefix) continue;
      keys.add(key);
      if (!brandPrefix) continue;
      if (!key.startsWith(brandPrefix)) keys.add(brandPrefix + key);
      // Typed without its brand, as "AE-1" for the Canon AE-1.
      else if (key.length >= brandPrefix.length + 2) keys.add(key.slice(brandPrefix.length));
    }
  }
  return keys;
}

/**
 * The listed cameras a submission may be, by id, the same name first. A
 * retired duplicate counts under its old name and leads to the camera it was
 * merged into, so a name already folded away is not submitted again.
 *
 * The catalogue's brackets are read both ways, as a detail to ignore
 * ("M6 (Typ 2248)") and as another name ("K-m (K2000)"). The submission's
 * are kept, because they say which version is meant, unless they only hold
 * a year.
 */
export function findCameraDuplicates(
  submitted: { name: string; alias?: string | null },
  catalogue: CatalogueCamera[],
  limit = 5,
): number[] {
  const name = submitted.name.replace(/\(\s*\d{4}\s*\)/g, " ").trim();
  const names = [
    // A slash inside brackets lists details ("Silver/Black"), not names.
    ...(name.includes("(") ? [name] : splitSlashes(name)),
    ...splitAlias(submitted.alias, MAX_ALIAS_LENGTH),
  ];
  // A submission does not say which part of its name is the brand, so it is
  // read with the brand of each camera it is compared with.
  const wantedFor = new Map<string | null, Set<string>>();
  const exactKey = nameKey(dropFiller(name));

  const exact = new Set<number>();
  const other = new Set<number>();
  for (const camera of catalogue) {
    const bracketed = [...camera.name.matchAll(/\(([^)]*)\)/g)].flatMap((m) => splitSlashes(m[1]));
    let wanted = wantedFor.get(camera.brand);
    if (!wanted) wantedFor.set(camera.brand, (wanted = toKeys(names, camera.brand)));
    const listed = [
      camera.name,
      ...splitSlashes(camera.name.replace(/\([^)]*\)/g, " ").trim()),
      ...bracketed,
      ...splitAlias(camera.alias),
    ];
    const keys = toKeys(listed, camera.brand);
    if (![...wanted].some((key) => keys.has(key))) continue;
    // The same name with or without the brand in front, on either side.
    const listedKey = nameKey(dropFiller(camera.name));
    const brandPrefix = nameKey(camera.brand ?? "");
    const same =
      listedKey === exactKey || listedKey === brandPrefix + exactKey || brandPrefix + listedKey === exactKey;
    (same ? exact : other).add(camera.mergedIntoId ?? camera.id);
  }
  return [...new Set([...exact, ...other])].slice(0, limit);
}
