// src/app/tooltip.ts — the top bar's tooltips (CONTRACT §12.5).
// The native `title` tooltip comes after about a second, so late that the user thought the bar had none.
// This one shows 400 ms after the pointer settles on a control (soon, but not on every pass of the
// pointer), swaps at once while one is on screen (scanning along the bar), and is gone the moment the
// user clicks, types or scrolls. One delegated listener set on the scope serves every [data-tip] element
// in it, disabled buttons included (Chromium still sends them hover events); one element, created at the
// first show, lives in the overlay. App installs it once, on the toolbar.
import '../styles/tooltip.css';

interface TipElements { el: HTMLDivElement; label: Text; key: HTMLSpanElement }

export function installTooltips(
  scope: HTMLElement,
  overlay: HTMLElement,
  o: { delay?: number; warmDelay?: number; warmWindow?: number; leaveGrace?: number } = {},
): { hide(): void; dispose(): void } {
  const delay = o.delay ?? 400;
  const warmDelay = o.warmDelay ?? 50;
  const warmWindow = o.warmWindow ?? 500;
  // Bridges the 2–13 px gaps between controls: crossing one keeps the tip, which then swaps at once.
  const leaveGrace = o.leaveGrace ?? 100;
  const doc = scope.ownerDocument;

  let ui: TipElements | null = null;
  let shown: HTMLElement | null = null; // the target whose tip is on screen
  let pending: HTMLElement | null = null; // the target waiting for showTimer
  let suppressed: HTMLElement | null = null; // pressed: no tip until the pointer leaves it (see onOut / onOver)
  let pressX = 0; // where it was pressed (clientX / clientY)
  let pressY = 0;
  let warm = false; // a tip went away on a leave less than warmWindow ago: the next one comes quickly
  let showTimer = 0;
  let hideTimer = 0;
  let warmTimer = 0;

  /** The [data-tip] element inside the scope that `n` belongs to. */
  const owner = (n: EventTarget | null): HTMLElement | null => {
    const t = n instanceof Element ? n.closest<HTMLElement>('[data-tip]') : null;
    return t && scope.contains(t) ? t : null;
  };
  /** owner(n) when it may show its tip: not inside the file chip's menu, not while its own popup is open. */
  const target = (n: EventTarget | null): HTMLElement | null => {
    const t = owner(n);
    return t && !(n as Element).closest('.mdr-recent') && t.getAttribute('aria-expanded') !== 'true' ? t : null;
  };

  const elements = (): TipElements => {
    if (ui) return ui;
    const el = doc.createElement('div');
    el.className = 'mdr-tooltip';
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('role', 'presentation');
    el.hidden = true;
    const label = doc.createTextNode('');
    const key = doc.createElement('span');
    key.className = 'mdr-tooltip__key';
    el.append(label, key);
    overlay.appendChild(el);
    ui = { el, label, key };
    return ui;
  };

  /** Writes the target's text, then reads the layout once (the target's rect and the tip's width, after
   *  every write) and puts the tip below the target, centred, at least 8 px inside the window. */
  const place = (t: HTMLElement): void => {
    const { el, label, key } = elements();
    label.data = t.dataset.tip ?? '';
    const k = t.dataset.tipKey ?? '';
    key.textContent = k;
    key.hidden = !k;
    el.hidden = false;
    const r = t.getBoundingClientRect();
    const w = el.offsetWidth;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(r.bottom + 6)}px)`;
  };

  // The shown target's text can change under the tip: the size button after ⌘= from the menu, a registry
  // refresh of a button's title or shortcut.
  const watch = new MutationObserver(() => {
    if (!shown) return;
    if (shown.hasAttribute('data-tip')) place(shown);
    else hideNow();
  });

  const cancelShow = (): void => {
    window.clearTimeout(showTimer);
    showTimer = 0;
    pending = null;
  };
  const clearHide = (): void => {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
  };
  const endWarm = (): void => {
    window.clearTimeout(warmTimer);
    warmTimer = 0;
    warm = false;
  };
  const show = (t: HTMLElement): void => {
    cancelShow();
    clearHide();
    if (shown !== t) {
      watch.disconnect();
      watch.observe(t, { attributes: true, attributeFilter: ['data-tip', 'data-tip-key'] });
      shown = t;
    }
    place(t);
    // Added after place()'s layout read, so a tip that was hidden fades in from opacity 0 (tooltip.css);
    // a swap keeps the class and moves at once.
    elements().el.classList.add('is-visible');
  };
  const unshow = (): void => {
    clearHide();
    if (!shown || !ui) return;
    shown = null;
    watch.disconnect();
    ui.el.hidden = true;
    ui.el.classList.remove('is-visible');
  };
  const hideNow = (): void => {
    cancelShow();
    unshow();
  };
  /** Every hide but a leave (a press, a key, blur, scrolling, a resize, focus leaving) ends the warm window. */
  const hideCold = (): void => {
    // Every keystroke and wheel tick comes here: nothing shown, pending or warm means nothing to do (a
    // leave-grace timer only runs while a tip is shown).
    if (!shown && !pending && !warm) return;
    hideNow();
    endWarm();
  };
  const schedule = (t: HTMLElement, ms: number): void => {
    cancelShow();
    pending = t;
    showTimer = window.setTimeout(() => show(t), ms);
  };
  /** The pointer left the shown target: the tip goes after the grace (unless a target is entered first),
   *  and a target entered within warmWindow after that shows after warmDelay. */
  const leaveLater = (): void => {
    if (hideTimer) return;
    hideTimer = window.setTimeout(() => {
      unshow();
      endWarm();
      warm = true;
      warmTimer = window.setTimeout(endWarm, warmWindow);
    }, leaveGrace);
  };

  const onOver = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const t = target(e.target);
    // On the pressed target 3 px or more from the press point: the pointer moved, so this is a real return to it.
    if (t && t === suppressed && Math.hypot(e.clientX - pressX, e.clientY - pressY) >= 3) suppressed = null;
    if (!t || t === pending || t === suppressed) return;
    if (t === shown) clearHide(); // back on it within the leave grace
    else if (shown) show(t); // one is on screen: text and position swap at once
    else schedule(t, warm ? warmDelay : delay);
  };
  const onOut = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    // A move between a target and its own children is no leave (the file chip has span children).
    const to = e.relatedTarget as Node | null;
    // For the press's suppression, neither is a move into the overlay — the palette or 设置 the press opened, which
    // appeared under a pointer that stays put; when it goes, the pointer is "over" the button again without having
    // moved — nor one to no element at all. onOver lets a real return through (away from the press point).
    if (suppressed && to && !suppressed.contains(to) && !overlay.contains(to)) suppressed = null;
    if (pending && !pending.contains(to)) cancelShow();
    if (shown && !shown.contains(to)) leaveLater();
  };
  const onDown = (e: PointerEvent): void => {
    suppressed = owner(e.target);
    pressX = e.clientX;
    pressY = e.clientY;
    hideCold();
  };
  const onFocusIn = (e: FocusEvent): void => {
    const t = target(e.target);
    // Keyboard focus only: a click never focuses a toolbar button (their mousedown is prevented).
    if (t && t !== shown && t.matches(':focus-visible')) schedule(t, delay);
  };

  scope.addEventListener('pointerover', onOver);
  scope.addEventListener('pointerout', onOut);
  scope.addEventListener('pointerdown', onDown);
  scope.addEventListener('focusin', onFocusIn);
  scope.addEventListener('focusout', hideCold);
  // ANY key hides (a shortcut may open the palette or Settings under the tip); never prevented or stopped.
  window.addEventListener('keydown', hideCold, { capture: true, passive: true });
  window.addEventListener('wheel', hideCold, { capture: true, passive: true });
  window.addEventListener('blur', hideCold);
  window.addEventListener('resize', hideCold);
  doc.addEventListener('visibilitychange', hideCold);

  return {
    hide: hideCold,
    dispose() {
      hideCold();
      suppressed = null;
      watch.disconnect();
      scope.removeEventListener('pointerover', onOver);
      scope.removeEventListener('pointerout', onOut);
      scope.removeEventListener('pointerdown', onDown);
      scope.removeEventListener('focusin', onFocusIn);
      scope.removeEventListener('focusout', hideCold);
      window.removeEventListener('keydown', hideCold, true);
      window.removeEventListener('wheel', hideCold, true);
      window.removeEventListener('blur', hideCold);
      window.removeEventListener('resize', hideCold);
      doc.removeEventListener('visibilitychange', hideCold);
      ui?.el.remove();
      ui = null;
    },
  };
}
