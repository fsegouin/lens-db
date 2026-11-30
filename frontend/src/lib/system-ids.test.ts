import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isRowId, isSystemId, mountIdsIn, parseExtraSystemIds } from "./system-ids.ts";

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

describe("isRowId", () => {
  it("refuses a number no id column can hold", () => {
    assert.equal(isRowId(2147483647), true);
    for (const value of [2147483648, 0, -1, 1.5, Number.NaN]) {
      assert.equal(isRowId(value), false, String(value));
    }
  });
});

describe("mountIdsIn", () => {
  it("takes the primary mount and the others", () => {
    assert.deepEqual(mountIdsIn({ systemId: 7, systemIds: [3, 5] }), [7, 3, 5]);
    assert.deepEqual(mountIdsIn({ name: "Canon 7" }), []);
  });

  it("leaves out a number that would fail the name lookup", () => {
    assert.deepEqual(mountIdsIn({ systemId: 99999999999, systemIds: [3, 1e300, "5", null] }), [3]);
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
