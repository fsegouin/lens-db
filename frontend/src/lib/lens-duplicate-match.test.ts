import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensKey, modelWords, rankDuplicates } from "./lens-duplicate-match.ts";

// Names are real catalogue rows.
const catalogue = [
  { name: "Sigma Mini-Wide MF 28mm F/2.8", brand: "Sigma" },
  { name: "Sigma Mini-Wide MF 28mm F/2.8 II", brand: "Sigma" },
  { name: "Sigma MF 28mm F/2.8 Mini-Wide Multi-Coated", brand: "Sigma" },
  { name: "Sigma 28mm F/2.8 EX DG Aspherical", brand: "Sigma" },
  { name: "Sigma 28mm F/2.8 Super-Wide II", brand: null },
];

describe("lensKey", () => {
  it("reads focal length and aperture from the name when the fields are blank", () => {
    assert.deepEqual(lensKey("Sigma Mini-Wide MF 28mm F/2.8", {}), {
      focalMin: 28,
      focalMax: 28,
      aperture: 2.8,
    });
    assert.deepEqual(lensKey("Tokina AT-X 24-40mm 1:2.8", {}), {
      focalMin: 24,
      focalMax: 40,
      aperture: 2.8,
    });
  });

  it("prefers the fields over the name", () => {
    assert.deepEqual(
      lensKey("Sigma 28mm F/2.8", { focalLengthMin: "35", focalLengthMax: "", apertureMin: 2 }),
      { focalMin: 35, focalMax: 35, aperture: 2 },
    );
  });

  it("gives up without a focal length", () => {
    assert.equal(lensKey("Sigma Mini-Wide", {}), null);
  });

  it("ignores a number the columns cannot hold", () => {
    assert.equal(lensKey(`Canon ${"9".repeat(40)}mm`, {}), null);
    assert.equal(lensKey("Canon", { focalLengthMin: "1e-60" }), null);
    assert.deepEqual(lensKey("Canon 50mm", { apertureMin: 1e39 }), { focalMin: 50, focalMax: 50, aperture: null });
  });

  it("reads a focal range written with an en dash", () => {
    assert.deepEqual(lensKey("Canon EF 24–70mm f/2.8L", {}), { focalMin: 24, focalMax: 70, aperture: 2.8 });
  });

  it("does not read a mount letter before the focal length as the aperture", () => {
    assert.deepEqual(lensKey("Nikon F 28mm f/2.8", {}), { focalMin: 28, focalMax: 28, aperture: 2.8 });
    assert.deepEqual(lensKey("Nikkor 50mm f/1.8.", {}), { focalMin: 50, focalMax: 50, aperture: 1.8 });
  });
});

describe("modelWords", () => {
  it("drops the brand, the numbers and the aperture", () => {
    assert.deepEqual([...modelWords("Sigma Mini-Wide MF 28mm F/2.8 II", "Sigma")], ["mini", "wide", "mf", "ii"]);
    assert.deepEqual([...modelWords("Sigma 28mm f2.8", null)], []);
  });
});

describe("rankDuplicates", () => {
  it("finds the same lens submitted for another mount", () => {
    const found = rankDuplicates({ name: "Sigma Mini-Wide MF 28mm F/2.8" }, catalogue).map((c) => c.name);
    assert.equal(found[0], "Sigma Mini-Wide MF 28mm F/2.8");
    assert.ok(found.includes("Sigma MF 28mm F/2.8 Mini-Wide Multi-Coated"));
    assert.ok(!found.includes("Sigma 28mm F/2.8 EX DG Aspherical"));
    assert.ok(!found.includes("Sigma 28mm F/2.8 Super-Wide II"));
  });

  it("shows every candidate when the name has nothing to tell them apart", () => {
    assert.equal(rankDuplicates({ name: "Sigma 28mm f/2.8" }, catalogue).length, catalogue.length);
  });

  it("shows nothing when no candidate shares the model words", () => {
    assert.deepEqual(rankDuplicates({ name: "Sigma Zoom-Gamma 28mm f/2.8" }, catalogue), []);
  });
});
