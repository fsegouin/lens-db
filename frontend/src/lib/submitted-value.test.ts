import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSubmittedValue } from "./submitted-value.ts";

const accepts = (field: string, value: unknown, expected: unknown) =>
  assert.deepEqual(parseSubmittedValue(field, value), { ok: true, value: expected }, `${field}: ${String(value)}`);
const refuses = (field: string, value: unknown) =>
  assert.equal(parseSubmittedValue(field, value).ok, false, `${field}: ${JSON.stringify(value)}`);

describe("parseSubmittedValue", () => {
  it("takes what the forms send", () => {
    accepts("name", "Canon 7", "Canon 7");
    accepts("description", "", "");
    accepts("coverage", null, null);
    accepts("systemId", 12, 12);
    accepts("yearIntroduced", "1961", 1961);
    accepts("apertureMin", "0.95", 0.95);
    accepts("weightG", "", null);
    accepts("maxMagnification", 0, 0);
    accepts("isZoom", false, false);
  });

  it("refuses an object or a list where text belongs", () => {
    for (const field of ["description", "alias", "url", "brand"]) {
      refuses(field, ["x".repeat(6000)]);
      refuses(field, { toString: 1 });
      refuses(field, 7);
    }
  });

  it("refuses anything but true or false in a yes or no field", () => {
    for (const value of ["yes", 1, []]) refuses("isMacro", value);
  });

  it("refuses a number its column cannot hold", () => {
    for (const value of [99999999999, 1961.5, "abc", [5], true]) refuses("yearIntroduced", value);
    refuses("systemId", 1e300);
    for (const value of [1e39, "1e-60", "abc", [5], true]) refuses("focalLengthMin", value);
  });
});
