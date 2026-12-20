// src/editor/overlayPress.ts — a press on an overlay's backdrop, outside its box (CONTRACT §12.7, fix round 4e). The app's
// three modal overlays — a question (src/app/dialogs.ts), the command palette (palette.ts) and 设置
// (src/app/settingsPanel.ts) — answer or close on such a press exactly as Escape does, and the press leaves the keyboard
// exactly where Escape leaves it, whichever button is pressed (one press: the second press of a double-click comes when
// the backdrop is gone and lands on the page, as in 0.2.1). Here because palette.ts imports nothing from src/app.
//
// Which event acts depends on the press:
//   - the primary button (without ⌃ on macOS): its mousedown, default-prevented (fix round 4d). The browser runs that
//     mousedown's default action after the handler, when the backdrop is already gone: it would focus what lay under
//     the pointer (the find field, the editor with its caret put there) or drop the focus to <body>.
//   - a press that opens a context menu — the secondary button, or ⌃ with the primary button on macOS: the backdrop's
//     own contextmenu event, default-prevented; its mousedown is default-prevented and does not act. Chromium on macOS
//     (and Linux) sends the contextmenu right after the mousedown and hit-tests it again: acting on the mousedown let it
//     reach what lay under the pointer, which selected the word there and took the focus (in the editor the next key
//     replaced that word; over the find field it took the query), and on the web the browser's menu opened. Windows
//     sends it after the mouseup, to what is under the pointer then: the backdrop, which is still up.
//   - any other button (the middle, back and forward buttons): its mouseup on the backdrop, default-prevented; its
//     mousedown is default-prevented and does not act. No autoscroll, no primary-selection paste, and no history
//     navigation: the back / forward buttons navigate on their mouseup, which used to leave the page under the answer.
// A contextmenu whose target is the backdrop is always prevented. A press that never gets its acting event leaves the
// overlay up: a middle, back or forward press released inside the box or off the backdrop, or a right press released
// inside the box on Windows (its contextmenu goes to the box). On macOS a right or ⌃-left press has already answered
// when it is released, wherever that is: its contextmenu follows the mousedown. Nothing answers on a later, unrelated
// event: every mousedown starts over, and the event that acts must belong to the press the backdrop saw begin.
import { IS_MAC } from '../shared/keys';

export interface BackdropPress {
  /** Forgets a press in progress (an overlay that stays in the document, the palette, calls it as it opens and closes). */
  reset(): void;
  /** Removes the listeners. */
  dispose(): void;
}

/** A press that opens a context menu: the secondary button, or ⌃ with the primary button on macOS (read at the press,
 *  so a test can switch the platform). */
export function opensContextMenu(e: MouseEvent): boolean {
  return e.button === 2 || (e.button === 0 && e.ctrlKey && IS_MAC);
}

/**
 * Makes a press on `backdrop` itself (the event's target is the backdrop, not its box) call `act` once, on the event
 * the rules above name, and default-prevents every event of that press the backdrop receives. A press inside the box
 * is left to the browser.
 */
export function installBackdropPress(backdrop: HTMLElement, act: () => void): BackdropPress {
  /** The press the backdrop saw begin and that has not acted yet: the event it waits for, and its button. */
  let pending: { readonly on: 'contextmenu' | 'mouseup'; readonly button: number } | null = null;

  const onDown = (e: MouseEvent): void => {
    pending = null;
    if (e.target !== backdrop) return;
    e.preventDefault();
    if (opensContextMenu(e)) pending = { on: 'contextmenu', button: e.button };
    else if (e.button === 0) act();
    else pending = { on: 'mouseup', button: e.button };
  };
  const onUp = (e: MouseEvent): void => {
    const p = pending;
    if (!p || e.button !== p.button) return;
    const onBackdrop = e.target === backdrop;
    if (onBackdrop) e.preventDefault();
    if (p.on === 'contextmenu') {
      // Windows sends the contextmenu after this mouseup, to what is under the pointer: worth waiting for only here.
      if (!onBackdrop) pending = null;
      return;
    }
    pending = null;
    if (onBackdrop) act();
  };
  const onMenu = (e: MouseEvent): void => {
    const onBackdrop = e.target === backdrop;
    if (onBackdrop) e.preventDefault();
    if (pending?.on !== 'contextmenu') return;
    pending = null;
    if (onBackdrop) act();
  };

  backdrop.addEventListener('mousedown', onDown);
  backdrop.addEventListener('mouseup', onUp);
  backdrop.addEventListener('contextmenu', onMenu);
  return {
    reset() {
      pending = null;
    },
    dispose() {
      pending = null;
      backdrop.removeEventListener('mousedown', onDown);
      backdrop.removeEventListener('mouseup', onUp);
      backdrop.removeEventListener('contextmenu', onMenu);
    },
  };
}
