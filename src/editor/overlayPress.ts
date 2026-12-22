// src/editor/overlayPress.ts — a press outside an overlay's box, on its backdrop, and the back and forward buttons
// inside it (CONTRACT §12.7). The app's three modal overlays cover the window with a backdrop: a question
// (src/app/dialogs.ts), the command palette (palette.ts) and 设置 (src/app/settingsPanel.ts). What a press there does
// follows mainstream software (§12.7 records the evidence):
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
//     selected, pasted, navigated (the back / forward buttons, on the web, where a page can stop them: below) and no
//     context menu opens;
//   - the page's listeners do not get the press: its pointerdown is stopped at the window (App's narrow-window TOC
//     drawer stays open) and its mousedown at the backdrop (the toolbar's recent-files list stays open), as on Escape;
//     only capture-phase mousedown listeners on the document still see that mousedown, its target the backdrop;
//   - the rest of a press that began on the backdrop is swallowed wherever it lands — its mouseup, contextmenu, click,
//     auxclick and dblclick inside the box, on a toast or (the palette being gone) on the page: default-prevented and
//     stopped at the window before any other listener sees it — until its own release and the tick that sends its
//     click, whatever other buttons go down meanwhile (the chord round, below); each button's press is held apart;
//   - the palette: the presses that continue the click sequence of the press that closed it (the second press of a
//     double-click, the third of a triple-click: their mousedown's detail, the click count, is above 1, and they come
//     within SEQUENCE_SLOP_PX of the previous press) are swallowed whole, and held the same way. Their pointerdown
//     comes before the browser says so, and is held back when it comes within SEQUENCE_SLOP_PX and SEQUENCE_POINTER_MS
//     of the previous press.
// Such a press is held until its release whatever goes down meanwhile but its own button (the chord round, R5T-3,
// 2026-12-20): the browser sends the click of a release to what the last mousedown hit, so until then the primary
// button pressed on a question's or 设置's backdrop and released on 丢弃, 不保存 or 完成 after a middle, secondary, back
// or forward press there (a chord: that press ended the hold) clicked it, and the palette's closing press so released on
// the page clicked what lay under it (that one already in 0.3.0). A press ends early only when its button goes down
// again — at its pointerdown, or its mousedown (a page listener that prevents a pointerdown, as the split gutter does,
// keeps the mousedown from coming) —, or, but for the primary button, when a press says it is up (its bit is not in
// MouseEvent.buttons: its release was lost). The primary button's release comes on every platform, outside the window
// too, and on macOS MouseEvent.buttons is the system's state as the browser handles each event, so a press of another
// button can say the primary button is up while its release is still on its way (the review r7check). The other
// button's press is its own: inside the box the box's, on the page the page's.
// Until this rule a question and 设置 closed on such a press too, and the second press of a double-click, the recent-
// files list, the narrow window's TOC drawer and the web's back button (a press begun inside the box and released on
// the backdrop) still reached the page (CONTRACT §12.10 recorded them as inherited from 0.2.1).
// Inside the box a press stays the box's and the browser's — but for the back and forward buttons, which go nowhere
// (the in-box round, 2026-12-20). The web goes back or forward on their mouseup: one whose press went down in the
// overlay, its box or its backdrop, is default-prevented wherever it is released (in the overlay, on a toast, outside
// the window, after the overlay closed), and so is one released inside the overlay while it is up, and one whose press
// the palette swallowed whole as the next press of the click sequence that closed it (a question or 设置 raised in the
// meantime under the pointer never sees that press: the palette's window listeners come first). Their mousedown in the
// overlay is default-prevented too, so the press does not move the focus (nor, chorded into a drag selection in a
// field, collapse what was selected: the drag ends either way). Both at the window, before any other listener; nothing
// else of such a press changes — it is not stopped, its pointer events and auxclick are left alone, and it answers,
// closes and runs nothing — but for the palette's swallow of the press it takes whole. Each install remembers its own
// presses until their release; one whose release never comes (Chrome on macOS sends the page none outside the window,
// unless the primary button is held) is forgotten when that button next goes down outside the overlay, and a lone
// release of it meanwhile is default-prevented and ends it too.
// That stops the navigation where a page can, here and on the backdrop alike: in Chromium (so Electron) and in Firefox
// from 162; an older Firefox sends the page no event for these buttons, and Safari does not go back or forward on them.
// Not covered: a press that goes down on what paints above 设置 outside its backdrop — a toast, the ?perf=1 panel — and
// is released outside that backdrop (on the toast or panel itself included). Until this round a back or forward press
// that went down inside the box could move the focus (on a question's text to the question's box, on a button or a
// field to it) and took the web page back or forward unless it was released on the backdrop.
// Here because palette.ts imports nothing from src/app.
import { IS_MAC } from '../shared/keys';

export interface BackdropPress {
  /** Forgets a press in progress as one that may still close the overlay, and the click sequence that closed it (the
   *  palette, whose root stays in the document between uses, calls it as it opens and closes). The rest of a press that
   *  began on the backdrop is still swallowed, and a back or forward press that went down in the overlay, or that the
   *  palette swallowed whole, still goes nowhere. */
  reset(): void;
  /** Removes the listeners: the backdrop's at once, the window's once the overlay holds no press — once each press that
   *  began on the backdrop, or that the palette swallowed whole, has ended (its release lost: at the next press of its
   *  button, or, but for the primary button, at a press that says it is up), and a back or forward press that went down
   *  in the overlay, or that the palette swallowed whole, has been released (its release lost: when that button next
   *  goes down, or comes up alone). */
  dispose(): void;
}

/** A press that opens a context menu: the secondary button, or ⌃ with the primary button on macOS (read at the press,
 *  so a test can switch the platform). */
export function opensContextMenu(e: MouseEvent): boolean {
  return e.button === 2 || (e.button === 0 && e.ctrlKey && IS_MAC);
}

/** The back and forward buttons (MouseEvent.button 3 and 4): on the web their release takes the tab back or forward in
 *  its history unless it is default-prevented (Chromium, and Firefox from 162; an older Firefox sends no event for
 *  them, and Safari does not navigate on them). */
export function isBackForward(e: MouseEvent): boolean {
  return e.button === 3 || e.button === 4;
}

/** How far (CSS px, on each axis) a press may lie from the previous press of a click sequence and still continue it:
 *  Windows and GTK count a second click within 4 and 5 px; the browser's click count (detail) decides the rest. */
export const SEQUENCE_SLOP_PX = 8;
/** How long (ms) after the previous press of the palette's closing click sequence a pointerdown near it is held back
 *  from the page, before its mousedown says (detail) whether it continues the sequence: the double-click time is 500 ms
 *  by default on Windows and macOS. A later second press of a slow double-click is still swallowed from its mousedown. */
export const SEQUENCE_POINTER_MS = 600;

/** A question and 设置: a press on `backdrop` (outside the box) does nothing, and none of it reaches the page. A press
 *  inside the box is left alone, but for the back and forward buttons, which go nowhere wherever they are released. */
export function installBackdropShield(backdrop: HTMLElement): BackdropPress {
  return install(backdrop, null);
}

/** The palette: a press on `backdrop` (outside the box) calls `close` once, on the event named above, and none of it
 *  reaches the page, nor do the presses that continue its click sequence. A press inside the box is left alone, but for
 *  the back and forward buttons, which go nowhere wherever they are released. */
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

/** MouseEvent.buttons' bit of each MouseEvent.button: primary, middle, secondary, back, forward. */
const BUTTON_BITS = [1, 4, 2, 8, 16];
/** Whether a mousedown says `button` is held as it goes down (MouseEvent.buttons, which the browser reads from the
 *  system: a button whose release the page never got, outside the window, is up there). */
const holds = (e: MouseEvent, button: number): boolean => (e.buttons & (BUTTON_BITS[button] ?? 0)) !== 0;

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
  /** The presses in progress that are the backdrop's, by button: each until it ended (its last event, then the tick it
   *  was sent in). Another button going down does not end it (the chord round); see endHeld. */
  const held = new Map<number, Held>();
  /** The palette, after a press outside closed it: the last press of that click sequence. */
  let sequence: At | null = null;
  /** The back and forward buttons whose press went down in the overlay and has not been released: each one's mouseup
   *  goes nowhere, wherever it lands (the in-box round). */
  const sides = new Set<number>();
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
      if (held.get(h.button) !== h) return;
      held.delete(h.button);
      if (disposed && !held.size && !sides.size) removeWin();
    }, 0);
  };

  /** A press goes down: its pointerdown, then its mousedown (none comes when a page listener prevents the pointerdown,
   *  as the split gutter's does). A press held is not ended by another button going down (the chord round): the browser
   *  would send its release's click to what this press hits. It ends here only when its own button goes down again — a
   *  new press, whatever the old one still waited for — or, but for the primary button, when this press says it is up:
   *  its release was lost, or it was released and all that could follow it (its click, its contextmenu) is past. The
   *  primary button's release comes on every platform, outside the window too (Chrome on macOS forwards it, Windows and
   *  Linux capture it), and on macOS MouseEvent.buttons is the system's state when the browser handles the event, so a
   *  press of another button can say the primary button is up while its release, whose click would go to what that
   *  press hit, is still on its way (the review r7check). Another button's late release sends an auxclick at most,
   *  which nothing here acts on (and a back or forward one goes nowhere: `sides`). */
  const endHeld = (e: MouseEvent): void => {
    for (const button of held.keys()) if (button === e.button || (button !== 0 && !holds(e, button))) held.delete(button);
  };

  // ---- the backdrop itself (its target is the backdrop, not its box)
  const onDown = (e: MouseEvent): void => {
    if (e.target !== backdrop) return;
    e.preventDefault();
    e.stopPropagation(); // not the document's: the recent-files list stays open, as on Escape
    held.set(e.button, { button: e.button, menu: opensContextMenu(e), whole: false, up: false, menuSeen: false });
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

  /** In the overlay while it is up — its box, or its backdrop — and not once it is disposed: a question's or 设置's
   *  backdrop leaves the document as it closes, and the palette's hidden root gets no press. */
  const inOverlay = (e: MouseEvent): boolean => !disposed && e.target instanceof Node && backdrop.contains(e.target);
  /** A back or forward press that goes down in the overlay goes nowhere (the in-box round): its mousedown is
   *  default-prevented, so the focus stays, and its button is remembered until its mouseup. One that goes down elsewhere
   *  is the page's, and so the same button's earlier press, whose mouseup never came, is forgotten. Nothing else of the
   *  press is touched. */
  const sideDown = (e: MouseEvent): void => {
    if (!isBackForward(e)) return;
    if (inOverlay(e)) {
      e.preventDefault();
      sides.add(e.button);
    } else sides.delete(e.button);
  };
  /** A back or forward release is default-prevented, so the web page does not go back or forward, when its press went
   *  down in the overlay — wherever it lands: in the overlay, on a toast, outside the window, after the overlay closed —
   *  or when it lands in the overlay. */
  const sideUp = (e: MouseEvent): void => {
    if (!isBackForward(e)) return;
    if (sides.delete(e.button) || inOverlay(e)) e.preventDefault();
  };
  const onWinPointerDown = (e: PointerEvent): void => {
    endHeld(e);
    if (disposed) {
      if (!held.size && !sides.size) removeWin();
      return;
    }
    if (e.target === backdrop) {
      // The page's pointer listeners never see it: App's TOC drawer (document, capture) stays open, as on Escape.
      e.stopImmediatePropagation();
      return;
    }
    const s = sequence;
    if (s && near(e, s) && e.timeStamp - s.t <= SEQUENCE_POINTER_MS) e.stopImmediatePropagation();
  };
  const onWinDown = (e: MouseEvent): void => {
    sideDown(e);
    endHeld(e);
    // A pending press acts no more: the next mousedown, of any button, drops it (fix rounds 4f and 4g).
    pending = null;
    if (disposed) {
      if (!held.size && !sides.size) removeWin();
      return;
    }
    const s = sequence;
    if (!s) return;
    if (e.detail > 1 && near(e, s)) {
      // The next press of the click sequence whose first press closed the palette: swallowed whole. A back or forward
      // one is remembered as if it had gone down in the overlay (the in-box round): its mouseup then goes nowhere even
      // once the swallow has ended without it (its release lost, as a later press says), and an overlay raised in the
      // meantime under the pointer (a question, 设置), whose own window listeners come after this one and so never see
      // the press, need not.
      if (isBackForward(e)) sides.add(e.button);
      swallow(e);
      held.set(e.button, { button: e.button, menu: opensContextMenu(e), whole: true, up: false, menuSeen: false });
      sequence = atOf(e);
      return;
    }
    sequence = null;
  };
  const onWinUp = (e: MouseEvent): void => {
    sideUp(e);
    if (disposed && !held.size && !sides.size) {
      // The overlay is gone and the last press it held has been released.
      removeWin();
      return;
    }
    const p = pending;
    // Released off the backdrop (inside the box): the pending press answers nothing; a context-menu press's contextmenu
    // then goes there too (Windows).
    if (p && e.button === p.button && e.target !== backdrop) pending = null;
    const h = held.get(e.button);
    if (!h || h.up) return;
    h.up = true;
    if (h.whole || e.target !== backdrop) swallow(e);
    if (!h.menu || h.menuSeen) endSoon(h);
  };
  const onWinMenu = (e: MouseEvent): void => {
    // A contextmenu elsewhere (the keyboard's menu key on the focused element) drops a press that waits for its own.
    if (pending?.on === 'contextmenu' && e.target !== backdrop) pending = null;
    const h = held.get(e.button);
    if (!h || !h.menu || h.menuSeen) return;
    h.menuSeen = true;
    if (h.whole || e.target !== backdrop) swallow(e);
    if (h.up) endSoon(h);
  };
  /** click, auxclick, dblclick: the browser sends them with the mouseup of the press, and with its button. */
  const onWinClick = (e: MouseEvent): void => {
    const h = held.get(e.button);
    if (h?.up && (h.whole || e.target !== backdrop)) swallow(e);
  };
  /** The pointerup comes before the mouseup: stopped at the window the same way (it has no default action). */
  const onWinPointerUp = (e: PointerEvent): void => {
    const h = held.get(e.button);
    if (h && !h.up && (h.whole || e.target !== backdrop)) e.stopImmediatePropagation();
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
      if (!held.size && !sides.size) removeWin();
    },
  };
}
