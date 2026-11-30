import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findCameraDuplicates, type CatalogueCamera } from "./camera-duplicate-match.ts";

// Names are real catalogue rows.
const rows: [id: number, brand: string, name: string, alias?: string, mergedIntoId?: number][] = [
  [60, "Canon", "Canon 7"],
  [61, "Canon", "Canon 7s"],
  [64, "Canon", "Canon AE-1"],
  [65, "Canon", "Canon EOS 7"],
  [112, "Canon", "Canon EOS 5D mark II"],
  [113, "Canon", "Canon EOS 5DS"],
  [300, "Canon", "Canon EOS 600D", "EOS Rebel T3i / EOS Kiss X5"],
  [440, "Fuji", "Fujifilm X-T5"],
  [458, "Hasselblad", "Hasselblad 500C/M"],
  [459, "Hasselblad", "Hasselblad 500C"],
  [652, "Leica", "Leica M6 (Typ 2248)"],
  [653, "Leica", "Leica M6"],
  [700, "Leica", "Leica M (Typ 240)"],
  [701, "Leica", "Leica M-E (Typ 240)"],
  [800, "Mamiya", "Mamiya 35 Ruby F/1.9"],
  [801, "Mamiya", "Mamiya 35 Ruby F/2.8"],
  [850, "Minolta", "Minolta Riva 35"],
  [851, "Minolta", "Minolta Freedom GT", undefined, 850],
  [927, "Nikon", "Nikon D3"],
  [928, "Nikon", "Nikon D300"],
  [950, "Pentax", "Pentax K-m (K2000)"],
  [951, "Pentax", "Asahi Pentax Spotmatic"],
];
const catalogue: CatalogueCamera[] = rows.map(([id, brand, name, alias, mergedIntoId]) => ({
  id,
  name,
  brand,
  alias: alias ?? null,
  mergedIntoId: mergedIntoId ?? null,
}));
const find = (name: string, alias?: string) => findCameraDuplicates({ name, alias }, catalogue);

describe("findCameraDuplicates", () => {
  it("finds a camera however its name is spelled", () => {
    for (const name of ["Canon 7", "canon-7", "CANON  7", "Canon Model 7", "Canon 7 (1961)"]) {
      assert.deepEqual(find(name), [60], name);
    }
    assert.deepEqual(find("Hasselblad 500 C/M"), [458]);
  });

  it("does not take one model for another it only resembles", () => {
    assert.deepEqual(find("Canon 7s"), [61]);
    assert.deepEqual(find("Canon EOS 7"), [65]);
    assert.deepEqual(find("Nikon D3"), [927]);
    assert.deepEqual(find("Nikon D300"), [928]);
    assert.deepEqual(find("Canon EOS 5DS"), [113]);
    assert.deepEqual(find("Canon 8"), []);
  });

  it("reads Mark II, Mk II and II alike", () => {
    for (const name of ["Canon EOS 5D Mark II", "Canon EOS 5D Mk II", "Canon EOS 5D II"]) {
      assert.deepEqual(find(name), [112], name);
    }
  });

  it("finds a name given without its brand, its line or its maker", () => {
    assert.deepEqual(find("AE-1"), [64]);
    assert.deepEqual(find("Canon 5D Mark II"), [112]);
    assert.deepEqual(find("Fuji X-T5"), [440]);
    assert.deepEqual(find("Pentax Spotmatic"), [951]);
  });

  it("finds a camera by its other names, on either side", () => {
    assert.deepEqual(find("Canon Rebel T3i"), [300]);
    assert.deepEqual(find("EOS Kiss X5"), [300]);
    assert.deepEqual(find("Pentax K2000"), [950]);
    assert.deepEqual(find("Canon Seven", "Canon 7"), [60]);
    assert.deepEqual(find("Canon EOS 600D / Rebel T3i"), [300]);
    const black = { id: 1, brand: "Leica", name: "Leica M3 (Black)", alias: null, mergedIntoId: null };
    assert.deepEqual(findCameraDuplicates({ name: "Leica M6 (Silver/Black)" }, [black]), []);
  });

  it("reads only the start of a very long alias", () => {
    assert.deepEqual(find("Canon Seven", `Canon 7, ${"x".repeat(5000)}`), [60]);
    assert.deepEqual(find("Canon Seven", `${"x".repeat(5000)}, Canon 7`), []);
    // Cut after "Canon 7", which is another camera.
    assert.deepEqual(find("Canon Seven", `${"x".repeat(191)}, Canon 7s`), []);
  });

  it("leads from a retired name to the camera it was merged into", () => {
    assert.deepEqual(find("Minolta Freedom GT"), [850]);
  });

  it("puts the same name before a version of it", () => {
    assert.deepEqual(find("Leica M6"), [653, 652]);
    assert.deepEqual(find("M6"), [653, 652]);
  });

  it("does not match on a bracketed detail or a slash inside a name", () => {
    assert.deepEqual(find("Leica M (Typ 240)"), [700]);
    assert.deepEqual(find("Mamiya 35 Ruby F/1.9"), [800]);
  });

  it("says nothing for a name too short to identify a camera", () => {
    assert.deepEqual(find("7"), []);
    assert.deepEqual(find("Canon"), []);
    assert.deepEqual(find("--"), []);
  });
});
