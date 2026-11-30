import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findDuplicate, followMerge } from "./dpreview-import.ts";

describe("followMerge", () => {
  const entry = (id: number, name: string, slug: string, mergedIntoId: number | null = null) => ({
    id,
    name,
    slug,
    yearIntroduced: null,
    mergedIntoId,
  });
  const retired = entry(1, "Sigma Mini-Wide", "sigma-mini-wide", 2);
  const survivor = entry(2, "Sigma 28mm F2.8 Mini-Wide", "sigma-28mm-f2-8-mini-wide");
  const existing = [retired, survivor];

  it("takes a product matched by a retired entry's name to the entry it was merged into", () => {
    const match = findDuplicate("Sigma Mini-Wide", null, existing);
    assert.equal(match, retired);
    assert.equal(followMerge(match, existing), survivor);
  });

  it("keeps a match that was not merged", () => {
    assert.equal(followMerge(survivor, existing), survivor);
  });

  it("stays empty when nothing matched", () => {
    assert.equal(followMerge(null, existing), null);
  });
});
