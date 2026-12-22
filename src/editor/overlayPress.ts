// src/editor/overlayPress.ts — a press outside an overlay's box, on its backdrop (CONTRACT §12.7). The app's three modal
// overlays cover the window with a backdrop: a question (src/app/dialogs.ts), the command palette (palette.ts) and 设置
// (src/app/settingsPanel.ts). What a press there does follows mainstream software (§12.7 records the evidence):
//   - installBackdropShield — a question and 设置, which have their own way out (取消 / 完成, Escape): nothing. The overlay
//     stays up, the keyboard stays where it was, as a macOS alert or sheet stays when the window behind it is clicked
//     and as a modal HTML dialog stays when its backdrop is clicked. Every press of a double- or triple-click lands on
//     the backdrop, which is still there.
//   - installBackdropPress — the palette, which has no button of its own: the press closes it as Escape does, as the
//     command palettes of VS Code, Zed, JetBrains IDEs, Obsidian and GitLab close on a click outside. Which event acts
//     depends on the press:
//       - the primary button (without ⌃ on macOS): its mousedown (fix round 4d);
//       - a press that opens a context menu — the secondary button, or ⌃ with the primary button on macOS: the
//         backdrop's own contextmenu (fix round 4e: Chromium on macOS and Linux sends it right after the mousedown and
//         hit-tests it again; Windows sends it after the mouseup);
//       - any other button (middle, back, forward): its mouseup on the backdrop (fix round 4e).
//     A press acts only through its own event on the backdrop: one released inside the box or that never gets that
//     event answers nothing (a pending press is dropped by the next mousedown, by a contextmenu elsewhere when it waits
//     for its contextmenu, and when the palette opens or closes: reset()).
// Either way no part of the gesture reaches what lies behind the backdrop:
//   - every mousedown, contextmenu and mouseup whose target is the backdrop is default-prevented: nothing is focused,
//     selected, pasted, navigated (the back / forward buttons, on the web) and no context menu opens;
//   - the page's listeners do not get the press: its pointerdown is stopped at the window (App's narrow-window TOC
//     drawer stays open) and its mousedown at the backdrop (the toolbar's recent-files list stays open), as on Escape;
//     only capture-phase mousedown listeners on the document still see that mousedown, its target the backdrop;
//   - the rest of a press that began on the backdrop is swallowed wherever it lands — its mouseup, contextmenu, click,
//     auxclick and dblclick inside the box, on a toast or (the palette being gone) on the page: default-prevented and
//     stopped at the window before any other listener sees it;
//   - the palette: the presses that continue the click sequence of the press that closed it (the second press of a
//     double-click, the third of a triple-click: their mousedown's detail, the click count, is above 1, and they come
//     within SEQUENCE_SLOP_PX of the previous press) are swallowed whole. Their pointerdown comes before the browser
//     says so, and is held back when it comes within SEQUENCE_SLOP_PX and SEQUENCE_POINTER_MS of the previous press.
// Until this rule a question and 设置 closed on such a press too, and the second press of a double-click, the recent-
// files list, the narrow window's TOC drawer and the web's back button (a press begun inside the box and released on
// the backdrop) still reached the page (CONTRACT §12.10 recorded them as inherited from 0.2.1).
// Here because palette.ts imports nothing from src/app.
import { IS_MAC } from '../shared/keys';

export interface BackdropPress {
  /** Forgets a press in progress as one that may still close the overlay, and the click sequence that closed it (the
   *  palette, whose root stays in the document between uses, calls it as it opens and closes). The rest of a press that
   *  began on the backdrop is still swallowed. */
  reset(): void;
  /** Removes the listeners: the backdrop's at once, the window's once a press that began on the backdrop has ended. */
  dispose(): void;
}

/** A press that opens a context menu: the secondary button, or ⌃ with the primary button on macOS (read at the press,
 *  so a test can switch the platform). */
export function opensContextMenu(e: MouseEvent): boolean {
  return e.button === 2 || (e.button === 0 && e.ctrlKey && IS_MAC);
}

/** How far (CSS px, on each axis) a press may lie from the previous press of a click sequence and still continue it:
 *  Windows and GTK count a second click within 4 and 5 px; the browser's click count (detail) decides the rest. */
export const SEQUENCE_SLOP_PX = 8;
/** How long (ms) after the previous press of the palette's closing click sequence a pointerdown near it is held back
 *  from the page, before its mousedown says (detail) whether it continues the sequence: the double-click time is 500 ms
 *  by default on Windows and macOS. A later second press of a slow double-click is still swallowed from its mousedown. */
export const SEQUENCE_POINTER_MS = 600;

/** A question and 设置: a press on `backdrop` (outside the box) does nothing, and none of it reaches the page. */
export function installBackdropShield(backdrop: HTMLElement): BackdropPress {
  return install(backdrop, null);
}

/** The palette: a press on `backdrop` (outside the box) calls `close` once, on the event named above, and none of it
 *  reaches the page, nor do the presses that continue its click sequence. A press inside the box is left alone. */
export function installBackdropPress(backdrop: HTMLElement, close: () => void): BackdropPress {
  return install(backdrop, close);
}

/** Where and when a press went down, and its button. */
interface At {
  readonly x: number;
  readonly y: number;
  readonly t: number;
  readonly button: number;
}
const atOf = (e: MouseEvent): At => ({ x: e.clientX, y: e.clientY, t: e.timeStamp, button: e.button });

/** A press in progress that is the backdrop's. */
interface Held {
  readonly button: number;
  /** It opens a context menu: its contextmenu is part of it (after its mousedown, or on Windows after its mouseup). */
  readonly menu: boolean;
  /** It continues the palette's closing click sequence: every event of it is swallowed, wherever it lands. Otherwise
   *  it began on the backdrop, and its events off the backdrop are swallowed (on the backdrop its listeners act). */
  readonly whole: boolean;
  up: boolean;
  menuSeen: boolean;
}

function install(backdrop: HTMLElement, act: (() => void) | null): BackdropPress {
  const win = backdrop.ownerDocument.defaultView!;
  /** The palette: the press the backdrop saw begin and that has not acted yet — the event it waits for, its button. */
  let pending: { readonly on: 'contextmenu' | 'mouseup'; readonly button: number; readonly at: At } | null = null;
  /** The press in progress that is the backdrop's, until it ended (its last event, then the tick it was sent in). */
  let held: Held | null = null;
  /** The palette, after a press outside closed it: the last press of that click sequence. */
  let sequence: At | null = null;
  let disposed = false;
  let winListening = true;

  const swallow = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const near = (e: MouseEvent, at: At): boolean =>
    e.button === at.button && Math.abs(e.clientX - at.x) <= SEQUENCE_SLOP_PX && Math.abs(e.clientY - at.y) <= SEQUENCE_SLOP_PX;

  /** The palette closes; then the click sequence of the press that closed it is watched (close() resets it first). */
  const fire = (at: At): void => {
    pending = null;
    act?.();
    sequence = at;
  };

  /** A press ends after its last event and what the browser sends with it (click, auxclick, dblclick: the same tick). */
  const endSoon = (h: Held): void => {
    win.setTimeout(() => {
      if (held !== h) return;
      held = null;
      if (disposed) removeWin();
    }, 0);
  };

  // ---- the backdrop itself (its target is the backdrop, not its box)
  const onDown = (e: MouseEvent): void => {
    if (e.target !== backdrop) return;
    e.preventDefault();
    e.stopPropagation(); // not the document's: the recent-files list stays open, as on Escape
    held = { button: e.button, menu: opensContextMenu(e), whole: false, up: false, menuSeen: false };
    if (!act) return;
    const at = atOf(e);
    if (opensContextMenu(e)) pending = { on: 'contextmenu', button: e.button, at };
    else if (e.button === 0) fire(at);
    else pending = { on: 'mouseup', button: e.button, at };
  };
  const onUp = (e: MouseEvent): void => {
    if (e.target !== backdrop) return;
    e.preventDefault(); // whichever press it ends, one begun inside the box included: no back / forward, no paste
    const p = pending;
    if (!p || e.button !== p.button) return;
    if (p.on === 'mouseup') fire(p.at);
    // A context-menu press waits for its contextmenu, which Windows sends after this mouseup, to the backdrop.
  };
  const onMenu = (e: MouseEvent): void => {
    if (e.target !== backdrop) return;
    e.preventDefault();
    const p = pending;
    if (p?.on === 'contextmenu') fire(p.at);
  };

  // ---- the window, capture phase: before every other listener, the document's included
  const onWinPointerDown = (e: PointerEvent): void => {
    if (disposed) return;
    if (e.target === backdrop) {
      // The page's pointer listeners never see it: App's TOC drawer (document, capture) stays open, as on Escape.
      e.stopImmediatePropagation();
      return;
    }
    const s = sequence;
    if (s && near(e, s) && e.timeStamp - s.t <= SEQUENCE_POINTER_MS) e.stopImmediatePropagation();
  };
  const onWinDown = (e: MouseEvent): void => {
    // Every press starts over: nothing of the previous one acts or is swallowed any more.
    held = null;
    pending = null;
    if (disposed) {
      removeWin();
      return;
    }
    const s = sequence;
    if (!s) return;
    if (e.detail > 1 && near(e, s)) {
      // The next press of the click sequence whose first press closed the palette: swallowed whole.
      swallow(e);
      held = { button: e.button, menu: opensContextMenu(e), whole: true, up: false, menuSeen: false };
      sequence = atOf(e);
      return;
    }
    sequence = null;
  };
  const onWinUp = (e: MouseEvent): void => {
    const p = pending;
    // Released off the backdrop (inside the box): the pending press answers nothing; a context-menu press's contextmenu
    // then goes there too (Windows).
    if (p && e.button === p.button && e.target !== backdrop) pending = null;
    const h = held;
    if (!h || e.button !== h.button || h.up) return;
    h.up = true;
    if (h.whole || e.target !== backdrop) swallow(e);
    if (!h.menu || h.menuSeen) endSoon(h);
  };
  const onWinMenu = (e: MouseEvent): void => {
    // A contextmenu elsewhere (the keyboard's menu key on the focused element) drops a press that waits for its own.
    if (pending?.on === 'contextmenu' && e.target !== backdrop) pending = null;
    const h = held;
    if (!h || !h.menu || h.menuSeen || e.button !== h.button) return;
    h.menuSeen = true;
    if (h.whole || e.target !== backdrop) swallow(e);
    if (h.up) endSoon(h);
  };
  /** click, auxclick, dblclick: the browser sends them with the mouseup of the press. */
  const onWinClick = (e: MouseEvent): void => {
    const h = held;
    if (h?.up && (h.whole || e.target !== backdrop)) swallow(e);
  };
  /** The pointerup comes before the mouseup: held back from the page the same way. */
  const onWinPointerUp = (e: PointerEvent): void => {
    const h = held;
    if (h && !h.up && e.button === h.button && (h.whole || e.target !== backdrop)) e.stopImmediatePropagation();
  };

  const WIN: Array<[string, (e: never) => void]> = [
    ['pointerdown', onWinPointerDown],
    ['mousedown', onWinDown],
    ['pointerup', onWinPointerUp],
    ['mouseup', onWinUp],
    ['contextmenu', onWinMenu],
    ['click', onWinClick],
    ['auxclick', onWinClick],
    ['dblclick', onWinClick],
  ];
  const removeWin = (): void => {
    if (!winListening) return;
    winListening = false;
    for (const [type, fn] of WIN) win.removeEventListener(type, fn as EventListener, true);
  };

  for (const [type, fn] of WIN) win.addEventListener(type, fn as EventListener, true);
  backdrop.addEventListener('mousedown', onDown);
  backdrop.addEventListener('mouseup', onUp);
  backdrop.addEventListener('contextmenu', onMenu);
  return {
    reset() {
      pending = null;
      sequence = null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pending = null;
      sequence = null;
      backdrop.removeEventListener('mousedown', onDown);
      backdrop.removeEventListener('mouseup', onUp);
      backdrop.removeEventListener('contextmenu', onMenu);
      if (!held) removeWin();
    },
  };
}
