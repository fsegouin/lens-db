/**
 * Calls `handler` with the target of every press on the page, and returns the
 * unsubscribe. Pointer events rather than mousedown, which iOS Safari may not
 * send for a tap on plain content. A touch counts on release, because one that
 * turns into a scroll is cancelled and never releases.
 */
export function onPress(handler: (target: Node) => void): () => void {
  function listener(e: PointerEvent) {
    const press = e.pointerType === "mouse" ? "pointerdown" : "pointerup";
    if (e.type === press) handler(e.target as Node);
  }
  document.addEventListener("pointerdown", listener);
  document.addEventListener("pointerup", listener);
  return () => {
    document.removeEventListener("pointerdown", listener);
    document.removeEventListener("pointerup", listener);
  };
}
