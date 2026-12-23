// src/app/scrollKeys.ts — 预览: the keys that scroll, while nothing has the focus (0.3.3)
//
// With such a key a browser scrolls what has the focus or, when nothing has it, what was pressed last. In 预览 nothing takes
// the focus, so until the reader pressed somewhere in the text, 空格, PageDown, the arrows and End did nothing at all: after
// opening a file, after 设置, after a click in the outline. The pane now has the focus while such a key is down, and the
// browser scrolls it as it always does (its own distances, its own animation). Not for longer: a pane that kept the focus,
// or could be given it with the mouse, would no longer be "nothing has the focus" to everything that asks.

import { SCROLL_KEYS } from '../preview/keys';

/** The longest the pane keeps the focus after a key went down: macOS sends no keyup for a key released under ⌘. */
const LENT_MS = 500;

/**
 * `pane`: the preview's scroller. `reads()`: the reader is in 预览, with no overlay on top. Returns the uninstaller.
 */
export function installScrollKeys(pane: HTMLElement, reads: () => boolean): () => void {
  const doc = pane.ownerDocument;
  let timer = 0;   // running while the pane has the focus on loan
  const giveBack = (): void => {
    if (!timer) return;
    window.clearTimeout(timer);
    timer = 0;
    if (doc.activeElement === pane) pane.blur();
    pane.removeAttribute('tabindex');
  };
  // At the document, on the way up: what handles the key itself has had it. The browser scrolls after this (with 空格 only at
  // the keypress), and a key that is held down comes again with the pane as its target.
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.target !== doc.body && !(timer && e.target === pane)) return;
    // ⇧ with any of them but 空格 (a page up) extends the selection.
    if (e.defaultPrevented || !SCROLL_KEYS.has(e.key) || (e.shiftKey && e.key !== ' ') || !reads()) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(giveBack, LENT_MS);
    pane.tabIndex = -1;
    pane.focus({ preventScroll: true });
  };
  doc.addEventListener('keydown', onKeyDown);
  doc.addEventListener('keyup', giveBack, true);
  return () => {
    giveBack();
    doc.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('keyup', giveBack, true);
  };
}
