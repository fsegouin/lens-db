import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensMountFields } from "./dpreview-import.ts";

describe("lensMountFields", () => {
  const systems = [
    { id: 4, name: "Sony E" },
    { id: 9, name: "Nikon Z" },
    { id: 2, name: "Leica L" },
    { id: 7, name: "Canon RF" },
  ];

  it("keeps every mount of a lens made for several, the first as its primary", () => {
    assert.deepEqual(lensMountFields("Nikon Z, Sony FE, Leica L", systems), {
      systemId: 9,
      systemIds: [2, 4],
    });
  });

  it("leaves systemIds out when there is no other mount", () => {
    assert.deepEqual(lensMountFields("Sony E", systems), { systemId: 4 });
    // Two of DPReview's names for one mount.
    assert.deepEqual(lensMountFields("Sony FE, Sony E", systems), { systemId: 4 });
    assert.deepEqual(lensMountFields("Canon RF, Unheard-of mount", systems), { systemId: 7 });
  });

  it("still keeps the others when the first mount is not one we list", () => {
    assert.deepEqual(lensMountFields("Unheard-of mount, Sony E", systems), {
      systemId: null,
      systemIds: [4],
    });
  });

  it("claims nothing when DPReview names no mount", () => {
    assert.deepEqual(lensMountFields(undefined, systems), { systemId: null });
    assert.deepEqual(lensMountFields("", systems), { systemId: null });
  });
});
