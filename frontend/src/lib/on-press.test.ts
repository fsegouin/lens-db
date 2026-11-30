import { test } from "node:test";
import assert from "node:assert/strict";
import { onPress } from "./on-press.ts";

test("onPress counts a mouse press, a tap on release, and no scroll", (t) => {
  const page = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const send = (type: string, pointerType: string) =>
    page.dispatchEvent(Object.assign(new Event(type), { pointerType }));

  let presses = 0;
  const stop = onPress(() => presses++);

  send("pointerdown", "mouse");
  assert.equal(presses, 1);
  send("pointerup", "mouse");
  assert.equal(presses, 1);

  send("pointerdown", "touch");
  assert.equal(presses, 1);
  send("pointerup", "touch");
  assert.equal(presses, 2);

  send("pointerdown", "touch");
  send("pointercancel", "touch");
  assert.equal(presses, 2);

  stop();
  send("pointerdown", "mouse");
  send("pointerup", "touch");
  assert.equal(presses, 2);
});
