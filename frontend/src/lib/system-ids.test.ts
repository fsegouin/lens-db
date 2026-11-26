import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSystemId, parseExtraSystemIds } from "./system-ids.ts";

describe("isSystemId", () => {
  it("takes a positive integer", () => {
    assert.equal(isSystemId(7), true);
  });

  it("refuses what cannot be a mount id", () => {
    for (const value of [0, -3, 1.5, 3000000000, 1e300, Number.NaN, "7", null]) {
      assert.equal(isSystemId(value), false, String(value));
    }
  });
});

describe("parseExtraSystemIds", () => {
  it("sorts, dedupes and drops the primary", () => {
    assert.deepEqual(parseExtraSystemIds([5, 3, 5, 7], 7), [3, 5]);
  });

  it("refuses an id beyond the mount id column", () => {
    assert.equal(parseExtraSystemIds([3000000000], null), null);
    assert.equal(parseExtraSystemIds([1e300], null), null);
  });

  it("refuses a value that is not a short list", () => {
    assert.equal(parseExtraSystemIds("3", null), null);
    assert.equal(parseExtraSystemIds(Array.from({ length: 51 }, (_, i) => i + 1), null), null);
  });
});
