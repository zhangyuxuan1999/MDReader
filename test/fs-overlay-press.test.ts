// @vitest-environment jsdom
// test/fs-overlay-press.test.ts — CONTRACT §12.7: a press on an overlay's backdrop, outside its box, with any mouse
// button, on macOS and elsewhere (IS_MAC through a module mock). The rule since the outside-press round (2026-12-20),
// after mainstream software (§12.7 has the evidence):
//   - a question (confirmDialog, chooseDialog) and 设置, which have their own way out: nothing. The overlay stays up with
//     the keyboard where it was; Escape then answers it, once, as before.
//   - the command palette, which has no button of its own: it closes as Escape does, on the press's own event (the
//     primary button's mousedown, a context-menu press's contextmenu, any other button's mouseup: fix rounds 4d and
//     4e), and the focus ends where Escape leaves it.
//   - either way no part of the gesture reaches the page behind: every mousedown, mouseup and contextmenu to the
//     backdrop is default-prevented; the rest of the press (its pointerup, mouseup, click, auxclick, contextmenu, which
//     land on the page once the palette is gone) and, for the palette, the presses that continue its click sequence
//     (the second press of a double-click, the third of a triple-click) reach no element of the page; and the page's
//     own document listeners — the recent-files list's mousedown (bubble phase), the narrow window's TOC drawer's
//     pointerdown (capture phase) — see none of it.
// Each press is played as Chromium sends it, every event hit-tested again (to the backdrop while it is up, else to the
// element under the pointer) and followed by the browser's default action unless it was prevented:
//   - pointerdown before the mousedown and pointerup before the mouseup, to the same element;
//   - mousedown: the focus goes to the element under the pointer, or to <body>;
//   - contextmenu: the word under the pointer is selected and its element focused (macOS), and a menu opens;
//   - mouseup: the back / forward buttons navigate; the middle button pastes the primary selection (Linux);
//   - after the mouseup, click (the primary button) or auxclick (the others) to the nearest common ancestor of the
//     mousedown's and the mouseup's targets, when the mousedown's is still in the document, and dblclick after a second
//     click (detail 2).
// The orders: a right press sends mousedown, contextmenu, mouseup on macOS and Linux, and mousedown, mouseup, contextmenu
// on Windows; a ⌃-left press on macOS sends mousedown, contextmenu, mouseup with ctrlKey and button 0 (measured in
// Chromium on this Mac), elsewhere it is a primary press; the other buttons send mousedown, mouseup. A mousedown's detail
// is the click count; a pointerdown's is 0 (measured in Chromium: the browser says only at the mousedown whether a press
// continues a double-click).
// History. Until fix round 4e every press acted on its mousedown: the contextmenu then reached what lay under the
// pointer, and the back / forward buttons' mouseup navigated. Fix rounds 4f and 4g pinned when a pending press is dropped
// (v4e:check's mutants MPa6 and MP11; v4f:check's MX1, MX1b, MX2, MX3, MX3b; v4g:final's Y1 and Y6); that still holds for
// the palette. Until the outside-press round a question and 设置 answered such a press as Escape does too, and four
// behaviours inherited from 0.2.1 remained (CONTRACT §12.10): the second press of a double-click landed on the page; the
// press closed the toolbar's recent-files list and, in a narrow window, the TOC drawer, where Escape left them open; a
// back or forward press begun inside the box and released on the backdrop navigated the web page back or forward. The
// describe block 'the four behaviours inherited from 0.2.1' pins each of them, for every overlay.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ mac: false }));
vi.mock('../src/shared/keys', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/shared/keys')>();
  return {
    ...orig,
    get IS_MAC() {
      return platform.mac;
    },
  };
});
vi.mock('../src/app/typography', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/typography')>()),
  isFontAvailable: vi.fn(() => true), // no canvas in jsdom
}));

import { chooseDialog, confirmDialog } from '../src/app/dialogs';
import { createPalette, disposePalette } from '../src/editor/palette';
import { createSettingsPanel, type SettingsPanelApi } from '../src/app/settingsPanel';
import * as overlayPress from '../src/editor/overlayPress';
import { createCommandRegistry } from '../src/app/registry';
import { installShortcuts } from '../src/app/shortcuts';
import { matchShortcut } from '../src/shared/keys';
import type { ResolvedTheme, ThemeApi, ThemePref } from '../src/shared/types';
import type { TypographyApi, TypographyState } from '../src/app/typography';
import type { PaletteApi } from '../src/shared/types';

const { opensContextMenu } = overlayPress;
/** The bounds of a click sequence (overlayPress.ts). The code before this round has none, hence the fallbacks: these
 *  cases also run against it, to show that they catch its behaviour. */
const SLOP = (overlayPress as { SEQUENCE_SLOP_PX?: number }).SEQUENCE_SLOP_PX ?? 8;
const POINTER_MS = (overlayPress as { SEQUENCE_POINTER_MS?: number }).SEQUENCE_POINTER_MS ?? 600;

const cleanups: Array<() => void> = [];
/** Takes down what a case set up — the overlays and their listeners, the page — so the next part of the case starts
 *  clean. */
const fresh = (): void => {
  for (const c of cleanups.splice(0)) c();
  document.body.replaceChildren();
};
afterEach(() => {
  fresh();
  platform.mac = false;
});
const flush = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- what reaches the page

/** What of a press reached the page — an element of it, not the overlay — as the page's own listeners see it. */
const seen = {
  /** Every event whose target is an element of the page (outside .mdr-overlay), in the document's capture phase: nothing
   *  stopped it at the window. */
  page: [] as string[],
  /** The document's mousedown listeners, bubble phase: the toolbar's recent-files list closes on one (App.ts). */
  list: 0,
  /** The document's pointerdown listeners, capture phase: the narrow window's TOC drawer closes on one (App.ts). */
  drawer: 0,
};
const RECORDED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'] as const;
const nameOf = (t: Element): string => (t === document.body ? 'body' : String(t.className || t.tagName).split(' ')[0]);
const onPage = (e: Event): void => {
  const t = e.target as Element | null;
  if (t && t.nodeType === 1 && !t.closest('.mdr-overlay')) seen.page.push(`${e.type}@${nameOf(t)}`);
};
const onList = (): void => {
  seen.list++;
};
const onDrawer = (): void => {
  seen.drawer++;
};
const resetSeen = (): void => {
  seen.page = [];
  seen.list = 0;
  seen.drawer = 0;
};
beforeEach(() => {
  resetSeen();
  for (const t of RECORDED) document.addEventListener(t, onPage, true);
  document.addEventListener('mousedown', onList);
  document.addEventListener('pointerdown', onDrawer, true);
});
afterEach(() => {
  for (const t of RECORDED) document.removeEventListener(t, onPage, true);
  document.removeEventListener('mousedown', onList);
  document.removeEventListener('pointerdown', onDrawer, true);
});

// ---------------------------------------------------------------- the page and the three overlays

/** The page around an overlay: the editor's content (a tabindex -1 div: jsdom cannot focus a contenteditable), the find
 *  field, a toolbar button, and the overlay layer the app raises them in. */
function page() {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement = document.body): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    el.className = cls;
    parent.append(el);
    return el;
  };
  const editor = make('div', 'cm-content');
  editor.tabIndex = -1;
  const find = make('input', 'cm-textfield');
  const button = make('button', 'mdr-toolbar__btn');
  const overlay = make('div', 'mdr-overlay');
  make('div', 'mdr-toasts', overlay);
  return { editor, find, button, overlay };
}
type Page = ReturnType<typeof page>;

function fakeTheme(): ThemeApi {
  let pref: ThemePref = 'system';
  return {
    get: () => pref,
    set: (p: ThemePref) => {
      pref = p;
    },
    resolved: (): ResolvedTheme => 'light',
    onChange: () => () => {},
  };
}
function fakeTypography(): TypographyApi {
  const s: TypographyState = { prefs: { fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' }, offset: 0, size: 16 };
  return {
    state: () => s,
    step: () => {},
    resetWindow: () => {},
    setPrefs: () => {},
    resetPrefs: () => {},
    onChange: () => () => {},
    setHooks: () => {},
    dispose: () => {},
  };
}

/** One open overlay: its backdrop, a part of its box, whether it is up, and how Escape answers it. */
interface Opened {
  backdrop: HTMLElement;
  inside: HTMLElement;
  up(): boolean;
  escape(): void;
  /** What the overlay answered (a question), or 'closed'; undefined while it is up. */
  answer(): unknown;
  /** Its own way out by the mouse: 取消 (a question), 完成 (设置); the palette has none. */
  ownButton?(): HTMLButtonElement;
  /** Opens it again after it closed: the palette only (⌘⇧P, which App runs as palette.open()). */
  reopen?(): void;
  /** The palette only: Enter on one of its items, typed into its field — an editor command (加粗: the palette closes with
   *  close(true), the editor takes the keyboard, then the command runs) or a global command (切换主题). */
  enter?(scope: 'editor' | 'global'): void;
  /** The palette only: ⌘, in its field. src/app/shortcuts.ts runs 设置 while the palette is topmost, and 设置 closes the
   *  palette before the panel takes the keyboard (App's view.settings). */
  settings?(): void;
  /** The palette only: Escape to the 设置 that settings() opened. */
  escapeSettings?(): void;
  /** The palette only: whether that 设置 is up. */
  settingsUp?(): boolean;
  /** The palette only: the commands run so far, in order. */
  ran?(): readonly string[];
}
interface Kind {
  name: string;
  /** What a press outside does (CONTRACT §12.7): nothing (a question, 设置), or it closes as Escape does (the palette). */
  outside: 'nothing' | 'closes';
  /** Opens it over `pg` with the keyboard in the editor. */
  open(pg: Page): Opened;
  /** Escape's answer. */
  cancel: unknown;
  /** Its backdrop stays in the document, hidden, between uses and is opened again (the palette); a question and 设置
   *  build a new one each time. */
  reopens?: boolean;
}

const escapeKey = (): KeyboardEvent => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

const question = (name: string, ask: (o: HTMLElement) => Promise<unknown>, cancel: unknown, cancelLabel: string): Kind => ({
  name,
  outside: 'nothing',
  cancel,
  open(pg) {
    let answered: { v: unknown } | null = null;
    void ask(pg.overlay).then((v) => {
      answered = { v };
    });
    const backdrop = pg.overlay.querySelector<HTMLElement>('.mdr-dialog-backdrop')!;
    // A case that stops half-way leaves no question (and no listener of its) to the next one.
    cleanups.push(() => {
      if (backdrop.isConnected) backdrop.querySelector('.mdr-dialog')!.dispatchEvent(escapeKey());
    });
    return {
      backdrop,
      inside: backdrop.querySelector<HTMLElement>('.mdr-dialog__text')!,
      up: () => backdrop.isConnected,
      escape: () => document.activeElement!.dispatchEvent(escapeKey()),
      answer: () => (answered ? answered.v : backdrop.isConnected ? undefined : 'pending'),
      ownButton: () => [...backdrop.querySelectorAll<HTMLButtonElement>('.mdr-dialog__btn')].find((b) => b.textContent === cancelLabel)!,
    };
  },
});

const KINDS: Kind[] = [
  question('confirmDialog (the discard question)', (o) => confirmDialog(o, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true }), false, '取消'),
  question('chooseDialog (the desktop close question)', (o) => chooseDialog(o, {
    text: '「a.md」有未保存的更改。',
    choices: [{ id: 'discard', label: '不保存', kind: 'danger' }, { id: 'cancel', label: '取消' }, { id: 'save', label: '保存', kind: 'primary' }],
    defaultId: 'save',
    cancelId: 'cancel',
  }), 'cancel', '取消'),
  {
    name: 'the command palette',
    outside: 'closes',
    cancel: 'closed',
    reopens: true,
    open(pg) {
      const registry = createCommandRegistry();
      const ran: string[] = [];
      registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: () => { ran.push('edit.bold'); } });
      registry.register({ id: 'view.toggleTheme', title: '切换主题', scope: 'global', run: () => { ran.push('view.toggleTheme'); } });
      // 设置 as App's view.settings opens it, and the app's shortcut listener, which runs it on ⌘, in the palette.
      const settings = createSettingsPanel({ overlay: pg.overlay, theme: fakeTheme(), typography: fakeTypography() });
      cleanups.push(() => settings.dispose());
      registry.register({
        id: 'view.settings',
        title: '设置',
        shortcut: 'Mod-,',
        scope: 'global',
        run: () => {
          ran.push('view.settings');
          if (palette.isOpen()) palette.close();
          settings.open(document.activeElement);
        },
      });
      cleanups.push(installShortcuts(registry, window));
      const palette: PaletteApi = createPalette(pg.overlay, registry);
      cleanups.push(() => disposePalette(palette));
      palette.open();
      const root = pg.overlay.querySelector<HTMLElement>('.mdr-palette')!;
      const input = root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
      return {
        backdrop: root,
        // Its padding: a click on an item would run the item.
        inside: root.querySelector<HTMLElement>('.mdr-palette__box')!,
        up: () => palette.isOpen(),
        escape: () => root.querySelector('.mdr-palette__input')!.dispatchEvent(escapeKey()),
        answer: () => (palette.isOpen() ? undefined : ran.length ? `ran ${ran.join(',')}` : 'closed'),
        reopen: () => palette.open(),
        enter: (scope) => {
          input.value = scope === 'editor' ? 'edit.bold' : 'view.toggleTheme';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        },
        settings: () => input.dispatchEvent(modComma()),
        escapeSettings: () => document.activeElement!.dispatchEvent(escapeKey()),
        settingsUp: () => settings.isOpen(),
        ran: () => ran,
      };
    },
  },
  {
    name: '设置',
    outside: 'nothing',
    cancel: 'closed',
    open(pg) {
      const panel: SettingsPanelApi = createSettingsPanel({ overlay: pg.overlay, theme: fakeTheme(), typography: fakeTypography() });
      cleanups.push(() => panel.dispose());
      panel.open();
      const backdrop = pg.overlay.querySelector<HTMLElement>('.mdr-settings-backdrop')!;
      return {
        backdrop,
        inside: backdrop.querySelector<HTMLElement>('.mdr-settings__title')!,
        up: () => panel.isOpen(),
        escape: () => document.activeElement!.dispatchEvent(escapeKey()),
        answer: () => (panel.isOpen() ? undefined : 'closed'),
        ownButton: () => backdrop.querySelector<HTMLButtonElement>('button[data-act="done"]')!,
      };
    },
  },
];
const SHIELDS = KINDS.filter((k) => k.outside === 'nothing');
const PALETTE = KINDS.find((k) => k.outside === 'closes')!;

// ---------------------------------------------------------------- Chromium's presses and default actions

type Ev = 'mousedown' | 'mouseup' | 'contextmenu';
/** One event of a press: its type, its button, and where it goes when that is not decided by hit testing (`inside`: a
 *  part of the box; `focus`: the element that has the focus, where the keyboard's menu key sends its contextmenu).
 *  `detail` is the click count of a mousedown / mouseup (1 by default); `x`, `y` the pointer (100, 100 by default); `t`
 *  the event's timeStamp (jsdom's own by default). */
interface Step { type: Ev; button: number; ctrl?: boolean; at?: 'inside' | 'focus'; detail?: number; x?: number; y?: number; t?: number }
/** A key pressed while a button is held: Escape (to the overlay); for the palette also ⌘⇧P opening it again (`open`,
 *  reopen), Enter on one of its items (`enter`), ⌘, in its field (`settings`: 设置 opens as the palette closes) and
 *  Escape to that 设置 (`escape-settings`). */
type Act = { type: 'escape' | 'open' | 'settings' | 'escape-settings' } | { type: 'enter'; scope: 'editor' | 'global' };
const isAct = (s: Step | Act): s is Act => s.type !== 'mousedown' && s.type !== 'mouseup' && s.type !== 'contextmenu';
/** The keydown of ⌘, (Mod-,) as keys.ts's matcher reads it: its Mod is ⌘ or Ctrl by keys.ts's own IS_MAC, which this
 *  file's mock does not reach (false in jsdom, so Ctrl). */
function modComma(): KeyboardEvent {
  const init: KeyboardEventInit = { key: ',', code: 'Comma', bubbles: true, cancelable: true };
  const ctrl = new KeyboardEvent('keydown', { ...init, ctrlKey: true });
  return matchShortcut(ctrl, 'Mod-,') ? ctrl : new KeyboardEvent('keydown', { ...init, metaKey: true });
}
/** What the browser did by default (only for events nobody prevented). */
interface Effects { focusedUnder: number; menus: number; navigations: number; pastes: number }
const NO_EFFECTS: Effects = { focusedUnder: 0, menus: 0, navigations: 0, pastes: 0 };

/** The nearest common inclusive ancestor of two elements (where Chromium sends a click). */
function commonAncestor(a: Element, b: Element): Element {
  for (let n: Element | null = a; n; n = n.parentElement) if (n.contains(b)) return n;
  return document.documentElement;
}

/**
 * Plays `steps` as Chromium would: each event goes to the backdrop while the overlay is up (hit testing; `at: 'inside'`
 * sends it to a part of the box instead, `at: 'focus'` to the focused element), else to `under` (the element under the
 * pointer: the find field, the editor, a toolbar button; null = nothing focusable, <body>). Returns, for each step,
 * where it went, whether it was prevented and whether the overlay was still up after it (`log`, one entry per step), the
 * events Chromium sends along (pointerdown, pointerup, click, auxclick, dblclick: `along`), and the default actions that
 * ran outside the box.
 */
function play(o: Opened, under: HTMLElement | null, steps: Array<Step | Act>) {
  const fx: Effects = { ...NO_EFFECTS };
  const log: Array<{ type: Ev | Act['type']; to: string; prevented: boolean; upAfter: boolean; settingsUpAfter?: boolean }> = [];
  const along: Array<{ type: string; to: string; prevented: boolean }> = [];
  /** The mousedown target of each button's press in progress: its click goes to the common ancestor. */
  const downOn = new Map<number, Element>();
  const where = (target: Element): string => (target === o.backdrop ? 'backdrop' : o.backdrop.contains(target) ? 'inside' : 'under');
  const send = (type: string, target: Element, s: Step, init: MouseEventInit & PointerEventInit, pointer = false): MouseEvent => {
    const base: MouseEventInit = { bubbles: true, cancelable: true, composed: true, button: s.button, ctrlKey: !!s.ctrl, clientX: s.x ?? 100, clientY: s.y ?? 100 };
    const e = pointer
      ? new PointerEvent(type, { ...base, pointerType: 'mouse', pointerId: 1, isPrimary: true, ...init })
      : new MouseEvent(type, { ...base, ...init });
    if (s.t !== undefined) Object.defineProperty(e, 'timeStamp', { value: s.t });
    target.dispatchEvent(e);
    return e;
  };
  for (const s of steps) {
    if (isAct(s)) {
      if (s.type === 'escape') o.escape();
      else if (s.type === 'open') o.reopen!();
      else if (s.type === 'enter') o.enter!(s.scope);
      else if (s.type === 'settings') o.settings!();
      else o.escapeSettings!();
      log.push({ type: s.type, to: 'the keyboard', prevented: false, upAfter: o.up(), settingsUpAfter: o.settingsUp?.() });
      continue;
    }
    const onBackdrop = o.up() && !s.at;
    const target: Element = s.at === 'focus' ? document.activeElement ?? document.body : s.at === 'inside' && o.up() ? o.inside : onBackdrop ? o.backdrop : under ?? document.body;
    const inBox = target !== o.backdrop && o.backdrop.contains(target);
    const detail = s.detail ?? 1;
    const held = [1, 4, 2, 8, 16][s.button] ?? 0;
    const press = s.at !== 'focus'; // the keyboard's menu key sends a contextmenu alone
    if (press && s.type === 'mousedown') along.push({ type: 'pointerdown', to: where(target), prevented: send('pointerdown', target, s, { buttons: held, detail: 0 }, true).defaultPrevented });
    if (press && s.type === 'mouseup') along.push({ type: 'pointerup', to: where(target), prevented: send('pointerup', target, s, { buttons: 0, detail: 0 }, true).defaultPrevented });
    const e = send(s.type, target, s, { buttons: s.type === 'mouseup' ? 0 : held, detail: s.type === 'contextmenu' ? 0 : detail });
    if (!e.defaultPrevented && !inBox) {
      if (s.type === 'mousedown') {
        // The press focuses what lies under the pointer once the backdrop is gone (fix round 4d's case).
        if (under) under.focus();
        else (document.activeElement as HTMLElement | null)?.blur?.();
        fx.focusedUnder++;
      } else if (s.type === 'contextmenu') {
        if (under) under.focus();
        fx.menus++;
      } else if (s.button === 3 || s.button === 4) fx.navigations++;
      else if (s.button === 1) fx.pastes++;
    }
    const to = onBackdrop ? 'backdrop' : s.at === 'focus' ? `the focused element, ${inBox ? 'in' : 'outside'} the box` : target === o.inside ? 'inside' : 'under';
    log.push({ type: s.type, to, prevented: e.defaultPrevented, upAfter: o.up() });
    if (press && s.type === 'mousedown') downOn.set(s.button, target);
    if (press && s.type === 'mouseup') {
      const from = downOn.get(s.button);
      downOn.delete(s.button);
      // Chromium sends no click when the mousedown's node has left the document.
      if (from?.isConnected) {
        const at = commonAncestor(from, target);
        along.push({ type: s.button === 0 ? 'click' : 'auxclick', to: where(at), prevented: send(s.button === 0 ? 'click' : 'auxclick', at, s, { buttons: 0, detail }).defaultPrevented });
        if (s.button === 0 && detail === 2) along.push({ type: 'dblclick', to: where(at), prevented: send('dblclick', at, s, { buttons: 0, detail }).defaultPrevented });
      }
    }
  }
  return { fx, log, along };
}

const down = (button: number, ctrl = false, more: Partial<Step> = {}): Step => ({ type: 'mousedown', button, ctrl, ...more });
const up = (button: number, ctrl = false, more: Partial<Step> = {}): Step => ({ type: 'mouseup', button, ctrl, ...more });
const menu = (button: number, ctrl = false): Step => ({ type: 'contextmenu', button, ctrl });
/** A primary click (mousedown, mouseup) with click count `detail`, at (x, y), at time `t`. */
const click = (detail: number, more: Partial<Step> = {}): Step[] => [down(0, false, { detail, ...more }), up(0, false, { detail, ...more })];
const ESC: Act = { type: 'escape' };
const OPEN: Act = { type: 'open' };
const ENTER_EDITOR: Act = { type: 'enter', scope: 'editor' };
const ENTER_GLOBAL: Act = { type: 'enter', scope: 'global' };
const COMMA: Act = { type: 'settings' };
const ESC_SETTINGS: Act = { type: 'escape-settings' };

/** [press, its events, the event that acts when the overlay closes on a press outside] per platform. */
const PRESSES = (mac: boolean): Array<[string, Step[], Ev]> => [
  ['the primary button', [down(0), up(0)], 'mousedown'],
  ['the secondary button (macOS / Linux order: mousedown, contextmenu, mouseup)', [down(2), menu(2), up(2)], 'contextmenu'],
  ['the secondary button (Windows order: mousedown, mouseup, contextmenu)', [down(2), up(2), menu(2)], 'contextmenu'],
  mac
    ? ['⌃ with the primary button (macOS: a context-menu press)', [down(0, true), menu(0, true), up(0, true)], 'contextmenu']
    : ['⌃ with the primary button (not macOS: a primary press)', [down(0, true), up(0, true)], 'mousedown'],
  ['the middle button', [down(1), up(1)], 'mouseup'],
  ['the back button (3)', [down(3), up(3)], 'mouseup'],
  ['the forward button (4)', [down(4), up(4)], 'mouseup'],
];

// [where the pointer is, the element under it once the backdrop is gone]
const UNDER: Array<[string, (pg: Page) => HTMLElement | null]> = [
  ['over the find field', (pg) => pg.find],
  ["over the editor's text", (pg) => pg.editor],
  ['over a toolbar button', (pg) => pg.button],
  ['over nothing focusable (the preview)', () => null],
];

/** Opens `kind` with the keyboard in the editor: the page, the overlay, the element the overlay focused, and a spy on
 *  the editor's focus (the hand-back of Escape and of a close). */
function opened(kind: Kind) {
  const pg = page();
  pg.editor.focus();
  const o = kind.open(pg);
  const focused = document.activeElement;
  expect(o.backdrop.contains(focused), `${kind.name}: the overlay has the focus`).toBe(true);
  const restore = vi.spyOn(pg.editor, 'focus');
  resetSeen();
  return { pg, o, focused, restore };
}

/** Opens `kind` with the keyboard in the editor, then answers it by Escape: where the focus ends, and the answer. */
async function byEscape(kind: Kind) {
  fresh();
  const pg = page();
  pg.editor.focus();
  const o = kind.open(pg);
  expect(o.backdrop.contains(document.activeElement), `${kind.name}: the overlay has the focus`).toBe(true);
  o.escape();
  await flush();
  return { focus: document.activeElement, editor: pg.editor, answer: o.answer() };
}

/** Nothing of the press reached the page: no element of it got an event, the document's listeners saw none. */
function expectPageUntouched(what: string): void {
  expect(seen.page, `${what}: no event of the gesture reached an element of the page`).toEqual([]);
  expect(seen.list, `${what}: the document's mousedown listeners (the recent-files list) saw none of it`).toBe(0);
  expect(seen.drawer, `${what}: the document's pointerdown listeners (the TOC drawer) saw none of it`).toBe(0);
}

describe('opensContextMenu (src/editor/overlayPress.ts)', () => {
  it('the secondary button on every platform; ⌃ with the primary button only on macOS', () => {
    const ev = (button: number, ctrlKey = false) => new MouseEvent('mousedown', { button, ctrlKey });
    for (const mac of [true, false]) {
      platform.mac = mac;
      expect(opensContextMenu(ev(2)), `right, mac=${mac}`).toBe(true);
      expect(opensContextMenu(ev(2, true)), `⌃-right, mac=${mac}`).toBe(true);
      expect(opensContextMenu(ev(0, true)), `⌃-left, mac=${mac}`).toBe(mac);
      for (const b of [0, 1, 3, 4]) expect(opensContextMenu(ev(b)), `button ${b}, mac=${mac}`).toBe(false);
    }
  });
});

for (const mac of [true, false]) {
  describe(`a press on the backdrop, outside the box, ${mac ? 'on macOS' : 'off macOS (Windows / Linux)'} (CONTRACT §12.7)`, () => {
    for (const kind of KINDS) {
      describe(kind.name, () => {
        for (const [press, steps, acts] of PRESSES(mac)) {
          if (kind.outside === 'nothing') {
            it.each(UNDER)(`${press}, %s: nothing — it stays up with the keyboard where it was, every event to the backdrop prevented, none of the press reaches the page; Escape then answers once`, async (_where, under) => {
              platform.mac = mac;
              const { pg, o, focused, restore } = opened(kind);
              const { fx, log, along } = play(o, under(pg), steps);
              await flush();
              expect(log.every((l) => l.upAfter), `it stays up through the whole press: ${JSON.stringify(log)}`).toBe(true);
              expect(log.every((l) => l.to === 'backdrop' && l.prevented), `every event goes to the backdrop and is prevented: ${JSON.stringify(log)}`).toBe(true);
              expect(along.every((l) => l.to === 'backdrop'), `so does everything Chromium sends along: ${JSON.stringify(along)}`).toBe(true);
              expect(fx, 'no default action reached what lay under the pointer').toEqual(NO_EFFECTS);
              expect(o.answer(), 'no answer').toBeUndefined();
              expect(restore, 'no focus handed back').not.toHaveBeenCalled();
              expect(document.activeElement, 'the keyboard stays where it was, in the overlay').toBe(focused);
              expectPageUntouched(press);
              o.escape();
              await flush();
              expect(o.answer(), 'Escape answers the cancel answer').toEqual(kind.cancel);
              expect(restore, 'answered once: the focus handed back once').toHaveBeenCalledTimes(1);
              expect(document.activeElement, 'Escape gives the focus back to the editor').toBe(pg.editor);
            });
          } else {
            it.each(UNDER)(`${press}, %s: closes once, on its ${acts}, as Escape does; every event to the backdrop prevented, none of the press reaches the page`, async (_where, under) => {
              platform.mac = mac;
              const esc = await byEscape(kind);
              expect(esc.answer, 'Escape answers the cancel answer').toEqual(kind.cancel);
              expect(esc.focus, 'Escape gives the focus back to the editor').toBe(esc.editor);

              fresh();
              const { pg, o, restore } = opened(kind);
              const { fx, log, along } = play(o, under(pg), steps);
              await flush();
              const acted = log.findIndex((l) => !l.upAfter);
              expect(acted, `the overlay goes away on its ${acts}: ${JSON.stringify(log)}`).toBe(steps.findIndex((s) => s.type === acts));
              expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
              expect(log.filter((l) => l.to === 'under').every((l) => l.prevented), `the rest of the press, on the page, is prevented: ${JSON.stringify(log)}`).toBe(true);
              expect(fx, 'no default action reached what lay under the pointer').toEqual(NO_EFFECTS);
              expect(o.answer(), 'the cancel answer').toEqual(kind.cancel);
              expect(restore, 'answered once: the focus handed back once').toHaveBeenCalledTimes(1);
              expect(document.activeElement, 'the focus ends where Escape leaves it').toBe(pg.editor);
              expectPageUntouched(`${press} ${JSON.stringify(along)}`);
            });
          }
        }

        // A press that never gets its acting event leaves the overlay up; nothing answers on a later, unrelated event.
        // (For a question and 设置 nothing answers any press outside; these sequences must not change that either.)
        const NEVER: Array<[string, Step[]]> = [
          ['a right press released inside the box (Windows: its contextmenu goes to the box)', [down(2), { ...up(2), at: 'inside' }, { ...menu(2), at: 'inside' }]],
          ['a middle press released inside the box', [down(1), { ...up(1), at: 'inside' }]],
          ['a back press released inside the box', [down(3), { ...up(3), at: 'inside' }]],
          ['a right press whose contextmenu never comes, then a click inside the box, then a stray contextmenu on the backdrop', [down(2), { ...down(0), at: 'inside' }, { ...up(0), at: 'inside' }, menu(2)]],
          ['a middle press, then a click inside the box, then the middle button\'s mouseup on the backdrop', [down(1), { ...down(0), at: 'inside' }, { ...up(0), at: 'inside' }, up(1)]],
          ['a contextmenu on the backdrop with no press (a touch long-press)', [menu(0)]],
          ['a mouseup of the middle / back button on the backdrop with no press', [up(1), up(3)]],
          // Fix round 4f (v4e:check, mutant MP11): a contextmenu elsewhere drops a press that waits for its contextmenu.
          // In the Windows order a right press waits for the one that follows its mouseup; while the button is held, the
          // keyboard's menu key sends one to the focused element, inside the box (button -1, as Chromium sends it on this
          // Mac). The press's own then answers nothing.
          ["a right press (Windows order), the keyboard's menu key while it is held (a contextmenu on the focused element, inside the box), then the press's own mouseup and contextmenu on the backdrop", [down(2), { ...menu(-1), at: 'focus' }, up(2), menu(2)]],
          // Fix round 4g (v4f:check, mutant MX3): the next mousedown in the overlay drops a pending press whatever its
          // button, a right press inside the box as a click there does (macOS / Linux order, as Chromium on this Mac
          // sends it). The middle press's release on the backdrop then answers nothing.
          ["a middle press, then a right press inside the box while it is held, then the middle button's release on the backdrop", [down(1), { ...down(2), at: 'inside' }, { ...menu(2), at: 'inside' }, { ...up(2), at: 'inside' }, up(1)]],
          // Fix round 4g, lead (v4g:final, mutant Y1): a back or forward press inside the box drops it too (a chorded
          // press: Chromium on this Mac sends the second button's mousedown while the first is held).
          ["a middle press, then the forward button pressed and released inside the box while it is held, then the middle button's release on the backdrop", [down(1), { ...down(4), at: 'inside' }, { ...up(4), at: 'inside' }, up(1)]],
          ["a middle press, then the back button pressed and released inside the box while it is held, then the middle button's release on the backdrop", [down(1), { ...down(3), at: 'inside' }, { ...up(3), at: 'inside' }, up(1)]],
        ];
        it.each(NEVER)('%s: no answer, the overlay stays up; Escape then answers once', async (_what, steps) => {
          platform.mac = mac;
          const { pg, o, restore } = opened(kind);
          const { log } = play(o, pg.find, steps);
          await flush();
          expect(o.up(), JSON.stringify(log)).toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(restore).not.toHaveBeenCalled();
          expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
          expect(log.filter((l) => l.to === 'the focused element, outside the box'), 'setup: the overlay has the focus when the menu key is pressed').toEqual([]);
          o.backdrop.querySelector<HTMLElement>('.mdr-dialog, .mdr-palette__input, .mdr-settings')?.focus();
          o.escape();
          await flush();
          expect(o.answer()).toEqual(kind.cancel);
          expect(restore).toHaveBeenCalledTimes(1);
          expect(document.activeElement).toBe(pg.editor);
        });

        // Fix round 4g (v4f:check, mutants MX2 and MX3b): a pending press acts once, on its own event, when what comes
        // first does not drop it.
        //   - A contextmenu elsewhere drops only a press that waits for its contextmenu (the NEVER entry above): with a
        //     middle, back or forward press held, the keyboard's menu key leaves it, and its mouseup on the backdrop acts.
        //   - The next mousedown on the backdrop drops a pending press and is a press of its own: a left press acts at
        //     once, a right press on its contextmenu (macOS / Linux order).
        // For a question and 设置 the same sequences answer nothing.
        const ONCE: Array<[string, Step[], number]> = [
          ["a middle press, the keyboard's menu key while it is held (a contextmenu on the focused element, inside the box), then its release on the backdrop", [down(1), { ...menu(-1), at: 'focus' }, up(1)], 2],
          ["a back press, the keyboard's menu key while it is held, then its release on the backdrop", [down(3), { ...menu(-1), at: 'focus' }, up(3)], 2],
          ["a forward press, the keyboard's menu key while it is held, then its release on the backdrop", [down(4), { ...menu(-1), at: 'focus' }, up(4)], 2],
          ['a middle press, then a left press on the backdrop while it is held (the left press acts, on its mousedown)', [down(1), down(0), up(0)], 1],
          ['a middle press, then a right press on the backdrop while it is held (the right press acts, on its contextmenu)', [down(1), down(2), menu(2), up(2)], 2],
          // Fix round 4g, lead (v4g:final, mutant Y6): a press waiting for its contextmenu is dropped the same way. In the
          // Windows order a right press's contextmenu follows its mouseup, so a left press can come while it is held.
          ['a right press on the backdrop (Windows order: its contextmenu follows its mouseup), then a left press on the backdrop while it is held (the left press acts, on its mousedown)', [down(2), down(0), up(0)], 1],
        ];
        if (kind.outside === 'closes') {
          it.each(ONCE)('%s: acts once, every event to the backdrop prevented, the focus where Escape leaves it', async (_what, steps, acts) => {
            platform.mac = mac;
            const { pg, o, restore } = opened(kind);
            const { fx, log } = play(o, pg.find, steps);
            await flush();
            expect(log.filter((l) => l.to === 'the focused element, outside the box'), 'setup: the overlay has the focus when the menu key is pressed').toEqual([]);
            expect(log.findIndex((l) => !l.upAfter), `the overlay goes away on event ${acts}: ${JSON.stringify(log)}`).toBe(acts);
            expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            expect(log.filter((l) => l.to === 'under').every((l) => l.prevented), `the rest of the presses, on the page, is prevented: ${JSON.stringify(log)}`).toBe(true);
            expect(fx, 'no default action reached what lay under the pointer').toEqual(NO_EFFECTS);
            expect(o.answer(), 'the cancel answer').toEqual(kind.cancel);
            expect(restore, 'answered once: the focus handed back once').toHaveBeenCalledTimes(1);
            expect(document.activeElement, 'the focus ends where Escape leaves it').toBe(pg.editor);
          });
        } else {
          it.each(ONCE)('%s: nothing — it stays up, every event to the backdrop prevented, the keyboard where it was', async (_what, steps) => {
            platform.mac = mac;
            const { o, focused, restore } = opened(kind);
            const { fx, log } = play(o, null, steps);
            await flush();
            expect(log.every((l) => l.upAfter), JSON.stringify(log)).toBe(true);
            expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            expect(fx).toEqual(NO_EFFECTS);
            expect(o.answer()).toBeUndefined();
            expect(restore).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(focused);
            expectPageUntouched('the presses');
          });
        }

        // Fix round 4f (v4e:check, mutant MPa6): a pending press is dropped when the palette closes or opens. Its root stays
        // in the document, hidden, between uses (a question and 设置 build a new backdrop each time), so a press it saw
        // begin before it closed could otherwise act on a release after it opens again. Keys are what close and reopen
        // it while a button is held: Escape, then ⌘⇧P. While it is closed, the press's events go to the page — those of
        // a press begun on its backdrop are still swallowed (this round): its release pastes and navigates nothing.
        if (kind.reopens) {
          const ACROSS: Array<[string, Array<Step | Act>, number]> = [
            ['a middle press on the backdrop, Escape while it is held, the palette opened again, then the release on the backdrop (no new mousedown)', [down(1), ESC, OPEN, up(1)], 0],
            ['a middle press on the backdrop, Escape while it is held, the release on the page; then a middle press on the page with the palette closed, the palette opened while it is held, and the release on the backdrop', [down(1), ESC, up(1), down(1), OPEN, up(1)], 1],
            ['a right press on the backdrop (Windows order), Escape while it is held, the palette opened again, then the press\'s mouseup and contextmenu on the backdrop', [down(2), ESC, OPEN, up(2), menu(2)], 0],
          ];
          it.each(ACROSS)('%s: no answer once it is open again; it keeps the keyboard, and Escape then closes it', async (_what, steps, pageDowns) => {
            platform.mac = mac;
            const pg = page();
            pg.editor.focus();
            const o = kind.open(pg);
            const { fx, log } = play(o, pg.editor, steps);
            await flush();
            expect(log.find((l) => l.type === 'escape')?.upAfter, `setup: Escape closes it while the button is held: ${JSON.stringify(log)}`).toBe(false);
            const reopened = log.findIndex((l) => l.type === 'open');
            expect(log.slice(reopened).every((l) => l.upAfter), `nothing answers once it is open again: ${JSON.stringify(log)}`).toBe(true);
            expect(o.up()).toBe(true);
            expect(o.answer()).toBeUndefined();
            expect(o.backdrop.contains(document.activeElement), 'it keeps the keyboard').toBe(true);
            expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            // The press begun on the backdrop and released on the page: swallowed (no paste). A press begun on the page
            // with the palette closed is the page's: its mousedown focuses the editor under the pointer, as anywhere.
            expect(fx, 'the default actions: only the mousedown of a press begun on the page').toEqual({ ...NO_EFFECTS, focusedUnder: pageDowns });
            expect(log.filter((l) => l.type === 'mouseup' && l.to === 'under').every((l) => l.prevented), `the release on the page of a press begun on the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            o.backdrop.querySelector<HTMLElement>('.mdr-palette__input')!.focus();
            o.escape();
            await flush();
            expect(o.answer()).toEqual(kind.cancel);
          });

          // Fix round 4g (v4f:check, mutants MX1 and MX1b): whatever closes the palette drops the press, not only Escape:
          // Enter on an editor command (加粗: close(true), the editor takes the keyboard, then the command runs), Enter on
          // a global command (切换主题), ⌘, in its field (设置 opens, closing it; Escape then closes 设置). ⌘⇧P opens it
          // again while the button is still held, and the press ends on its backdrop.
          const CLOSERS: Array<[string, Array<Step | Act>, string[]]> = [
            ['a middle press on the backdrop, Enter on an editor command (加粗) while it is held, the palette opened again, then the release on the backdrop', [down(1), ENTER_EDITOR, OPEN, up(1)], ['edit.bold']],
            ["a right press on the backdrop (Windows order), Enter on an editor command (加粗) while it is held, the palette opened again, then the press's mouseup and contextmenu on the backdrop", [down(2), ENTER_EDITOR, OPEN, up(2), menu(2)], ['edit.bold']],
            ['a middle press on the backdrop, Enter on a global command (切换主题) while it is held, the palette opened again, then the release on the backdrop', [down(1), ENTER_GLOBAL, OPEN, up(1)], ['view.toggleTheme']],
            ['a middle press on the backdrop, ⌘, while it is held (设置 opens, closing the palette), Escape on 设置, the palette opened again, then the release on the backdrop', [down(1), COMMA, ESC_SETTINGS, OPEN, up(1)], ['view.settings']],
          ];
          it.each(CLOSERS)('%s: no answer once it is open again, nothing runs on the release; it keeps the keyboard, and Escape then closes it', async (_what, steps, ran) => {
            platform.mac = mac;
            const pg = page();
            pg.editor.focus();
            const o = kind.open(pg);
            const { log } = play(o, pg.editor, steps);
            await flush();
            const closer = log.find((l) => l.type === 'enter' || l.type === 'settings');
            expect(closer?.upAfter, `setup: ${closer?.type} closes it while the button is held: ${JSON.stringify(log)}`).toBe(false);
            expect(o.ran!(), 'setup: Enter ran the item (⌘,: 设置) while the button was held').toEqual(ran);
            expect(log.filter((l) => l.type === 'settings' || l.type === 'escape-settings').map((l) => l.settingsUpAfter), 'setup: ⌘, opens 设置, its Escape closes it').toEqual(steps.includes(COMMA) ? [true, false] : []);
            const reopened = log.findIndex((l) => l.type === 'open');
            expect(log.slice(reopened).every((l) => l.upAfter), `nothing answers once it is open again: ${JSON.stringify(log)}`).toBe(true);
            expect(o.up()).toBe(true);
            expect(o.backdrop.contains(document.activeElement), 'it keeps the keyboard').toBe(true);
            expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            o.escape();
            await flush();
            expect(o.up(), 'Escape closes it').toBe(false);
            expect(o.ran!(), 'no command ran after the item, on the release or on Escape').toEqual(ran);
            expect(document.activeElement).toBe(pg.editor);
          });
        }
      });
    }
  });
}

// ---------------------------------------------------------------- the four behaviours of 0.2.1, one by one

/** The toolbar's recent-files list as App.ts builds it (createFileMenu): open while its <ul> is in the host, closed by a
 *  mousedown that bubbles to the document from anywhere but the host. */
function recentList() {
  const host = document.createElement('div');
  host.className = 'mdr-file';
  const list = document.createElement('ul');
  list.className = 'mdr-recent';
  host.append(list);
  document.body.prepend(host);
  const onDocDown = (e: MouseEvent): void => {
    if (list.isConnected && !host.contains(e.target as Node)) list.remove();
  };
  document.addEventListener('mousedown', onDocDown);
  cleanups.push(() => document.removeEventListener('mousedown', onDocDown));
  return { isOpen: () => list.isConnected };
}
/** The narrow window's TOC drawer as App.ts closes it: a pointerdown in the document's capture phase, anywhere but the
 *  TOC and the toolbar, while it is open. */
function tocDrawer(pg: Page) {
  const toc = document.createElement('nav');
  toc.className = 'mdr-toc';
  document.body.prepend(toc);
  let open = true;
  const onDocPointerDown = (e: Event): void => {
    if (!open) return;
    const t = e.target as Node | null;
    if (t && (toc.contains(t) || pg.button.contains(t))) return;
    open = false;
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  cleanups.push(() => document.removeEventListener('pointerdown', onDocPointerDown, true));
  return { isOpen: () => open };
}

for (const mac of [true, false]) {
  describe(`the four behaviours inherited from 0.2.1 (CONTRACT §12.10), ${mac ? 'on macOS' : 'off macOS'}: none survives`, () => {
    for (const kind of KINDS) {
      describe(kind.name, () => {
        const shield = kind.outside === 'nothing';

        // 1. Until this round the second press of a double-click (and the third of a triple-click) came when the backdrop
        //    was gone and acted on the page: over 新建 it ran it, over a task box it ticked it, over the editor's text it
        //    selected a word. Now a question and 设置 stay up, so every press lands on the backdrop; the palette closes on
        //    the first press and swallows the rest of the click sequence.
        it.each([
          ['a double-click', [...click(1), ...click(2)]],
          ['a triple-click', [...click(1), ...click(2), ...click(3)]],
        ] as Array<[string, Step[]]>)(`1. %s outside, over the editor's text: ${shield ? 'nothing' : 'the first press closes it as Escape does'}; no press of it reaches the page`, async (_what, steps) => {
          platform.mac = mac;
          const { pg, o, focused, restore } = opened(kind);
          const { fx, log } = play(o, pg.editor, steps);
          await flush();
          expect(fx, 'no default action reached the editor (no word selected, no focus taken)').toEqual(NO_EFFECTS);
          expectPageUntouched('the double-click');
          if (shield) {
            expect(log.every((l) => l.upAfter && l.to === 'backdrop' && l.prevented), JSON.stringify(log)).toBe(true);
            expect(o.answer()).toBeUndefined();
            expect(document.activeElement).toBe(focused);
          } else {
            expect(log.findIndex((l) => !l.upAfter), `it goes away on the first mousedown: ${JSON.stringify(log)}`).toBe(0);
            expect(log.slice(1).every((l) => l.to === 'under' && l.prevented), `the rest of the presses is swallowed: ${JSON.stringify(log)}`).toBe(true);
            expect(o.answer()).toEqual(kind.cancel);
            expect(restore).toHaveBeenCalledTimes(1);
            expect(document.activeElement, 'the focus where Escape leaves it').toBe(pg.editor);
          }
        });

        // 2. Until this round a press outside also closed an open recent-files list (its document mousedown listener),
        //    where Escape left it open.
        it.each([
          ['the primary button', [down(0), up(0)]],
          ['the secondary button', mac ? [down(2), menu(2), up(2)] : [down(2), up(2), menu(2)]],
          ['the middle button', [down(1), up(1)]],
          ['a double-click', [...click(1), ...click(2)]],
        ] as Array<[string, Step[]]>)('2. %s outside: an open recent-files list stays open, as on Escape', async (_what, steps) => {
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const list = recentList();
          play(o, pg.editor, steps);
          await flush();
          expect(list.isOpen(), 'the recent-files list is still open').toBe(true);
          if (o.up()) o.escape();
          await flush();
          expect(list.isOpen(), 'and Escape leaves it open, as before').toBe(true);
        });

        // 3. Until this round, in a narrow window, a press outside the palette or 设置 also closed the TOC drawer (App's
        //    document pointerdown), where Escape left it open.
        it.each([
          ['the primary button', [down(0), up(0)]],
          ['the secondary button', mac ? [down(2), menu(2), up(2)] : [down(2), up(2), menu(2)]],
          ['the middle button', [down(1), up(1)]],
          ['a double-click', [...click(1), ...click(2)]],
        ] as Array<[string, Step[]]>)("3. %s outside, in a narrow window: the TOC drawer stays open, as on Escape", async (_what, steps) => {
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const drawer = tocDrawer(pg);
          play(o, pg.editor, steps);
          await flush();
          expect(drawer.isOpen(), 'the TOC drawer is still open').toBe(true);
        });

        // 4. Until this round a back or forward press begun inside the box and released on the backdrop navigated the web
        //    page (the backdrop's mouseup was prevented only for a press it saw begin); so did one begun on the backdrop and
        //    released inside the box. Now neither navigates, and neither answers.
        it.each([
          ['the back button, pressed inside the box and released on the backdrop', [{ ...down(3), at: 'inside' }, up(3)]],
          ['the forward button, pressed inside the box and released on the backdrop', [{ ...down(4), at: 'inside' }, up(4)]],
          ['the back button, pressed on the backdrop and released inside the box', [down(3), { ...up(3), at: 'inside' }]],
          ['the forward button, pressed on the backdrop and released inside the box', [down(4), { ...up(4), at: 'inside' }]],
          ['the middle button, pressed inside the box and released on the backdrop', [{ ...down(1), at: 'inside' }, up(1)]],
          ['the middle button, pressed on the backdrop and released inside the box', [down(1), { ...up(1), at: 'inside' }]],
          ['the secondary button (Windows order), pressed on the backdrop and released inside the box, where its contextmenu goes', [down(2), { ...up(2), at: 'inside' }, { ...menu(2), at: 'inside' }]],
        ] as Array<[string, Step[]]>)('4. %s: no back / forward navigation, no paste, no context menu; it stays up', async (_what, steps) => {
          platform.mac = mac;
          const { o, focused } = opened(kind);
          const { log } = play(o, null, steps);
          await flush();
          expect(log[1].type).toBe('mouseup');
          expect(log.slice(1).every((l) => l.prevented), `its release (and its contextmenu) is prevented: ${JSON.stringify(log)}`).toBe(true);
          expect(o.up(), 'it stays up: the press did not begin and end on the backdrop').toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(document.activeElement).toBe(focused);
        });
      });
    }
  });
}

// ---------------------------------------------------------------- the palette: the click sequence of its closing press

describe('the palette, after a press outside closed it: the presses that continue its click sequence are swallowed whole, no others', () => {
  /** Opens the palette with the keyboard in the editor and closes it with a primary press outside, at (100, 100) and
   *  time 1000; returns what `play` returned for the presses that follow. */
  async function closeThen(steps: Step[]) {
    const { pg, o } = opened(PALETTE);
    const first = play(o, pg.editor, click(1, { t: 1000 }));
    expect(first.log[0].upAfter, 'setup: the first press closes it').toBe(false);
    resetSeen();
    const rest = play(o, pg.editor, steps);
    await flush();
    return { pg, o, ...rest };
  }

  it('a press that the browser counts as the second click (detail 2) at the same place: swallowed whole, its pointerdown included', async () => {
    const { fx, log } = await closeThen(click(2, { t: 1200 }));
    expect(log.every((l) => l.prevented), JSON.stringify(log)).toBe(true);
    expect(fx).toEqual(NO_EFFECTS);
    expectPageUntouched('the second press');
  });

  it(`a second click within ${SLOP} px on each axis: swallowed; one farther away is the page's, even with detail 2 (a quick click elsewhere)`, async () => {
    const nearBy = await closeThen(click(2, { t: 1200, x: 100 + SLOP, y: 100 - SLOP }));
    expect(nearBy.fx, 'near: swallowed').toEqual(NO_EFFECTS);
    expectPageUntouched('near');
    fresh();
    const far = await closeThen(click(2, { t: 1200, x: 100 + SLOP + 1, y: 100 }));
    expect(far.fx, 'farther: its mousedown focuses the editor under the pointer, as any press there').toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
    expect(seen.page, 'farther: the page sees the whole press').toEqual(expect.arrayContaining(['pointerdown@cm-content', 'mousedown@cm-content', 'mouseup@cm-content', 'click@cm-content']));
    expect(seen.drawer, 'farther: the document pointerdown listeners see it').toBe(1);
  });

  it('a press that begins a new click sequence (detail 1) at the same place is the page\'s, and so is the double-click it starts: a double-click there selects as usual', async () => {
    const { fx, log } = await closeThen([...click(1, { t: 3000 }), ...click(2, { t: 3200 })]);
    expect(log.every((l) => !l.prevented), JSON.stringify(log)).toBe(true);
    expect(fx, 'both mousedowns reach the editor').toEqual({ ...NO_EFFECTS, focusedUnder: 2 });
    expect(seen.page.filter((p) => p === 'mousedown@cm-content' || p === 'dblclick@cm-content')).toEqual(['mousedown@cm-content', 'mousedown@cm-content', 'dblclick@cm-content']);
  });

  it(`the second press's pointerdown is held back from the document (the TOC drawer) within ${POINTER_MS} ms of the first press; later it reaches it, while its mousedown, detail 2, is still swallowed`, async () => {
    await closeThen(click(2, { t: 1000 + POINTER_MS }));
    expect(seen.drawer, `${POINTER_MS} ms later: held back`).toBe(0);
    expectPageUntouched('in time');
    fresh();
    const late = await closeThen(click(2, { t: 1000 + POINTER_MS + 1 }));
    expect(seen.drawer, 'later: the pointerdown reaches the document').toBe(1);
    expect(seen.page, 'later: only the pointerdown reaches the page').toEqual(['pointerdown@cm-content']);
    expect(late.fx, 'its mousedown is swallowed').toEqual(NO_EFFECTS);
  });

  it('after the palette closed by Escape, a press with detail 2 is the page\'s: only a press outside starts the watch', async () => {
    const { pg, o } = opened(PALETTE);
    o.escape();
    await flush();
    expect(o.up()).toBe(false);
    resetSeen();
    const { fx } = play(o, pg.editor, click(2));
    expect(fx).toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
    expect(seen.page).toEqual(expect.arrayContaining(['mousedown@cm-content', 'click@cm-content', 'dblclick@cm-content']));
  });
});

// ---------------------------------------------------------------- the overlay's own way out, and nothing left behind

describe("a question and 设置, after a press outside: their own way out works, and nothing of the rule outlives them", () => {
  for (const kind of SHIELDS) {
    it(`${kind.name}: after a press outside, a click on its own button (${kind.name === '设置' ? '完成' : '取消'}) answers as before`, async () => {
      const { pg, o } = opened(kind);
      play(o, pg.editor, [down(0), up(0)]);
      await flush();
      expect(o.up()).toBe(true);
      const b = o.ownButton!();
      const d = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1 });
      b.dispatchEvent(d);
      expect(d.defaultPrevented, 'a press on its button is the browser\'s').toBe(false);
      b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
      b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
      await flush();
      expect(o.answer()).toEqual(kind.cancel);
      expect(document.activeElement).toBe(pg.editor);
    });

    it(`${kind.name}: once it is answered, a press on the page is the page's again (the window's listeners are gone)`, async () => {
      const { pg, o } = opened(kind);
      o.escape();
      await flush();
      expect(o.up()).toBe(false);
      resetSeen();
      const { fx } = play(o, pg.editor, [...click(1), ...click(2)]);
      expect(fx).toEqual({ ...NO_EFFECTS, focusedUnder: 2 });
      expect(seen.drawer).toBe(2);
      expect(seen.list).toBe(2);
      expect(seen.page).toEqual(expect.arrayContaining(['mousedown@cm-content', 'mouseup@cm-content', 'click@cm-content', 'dblclick@cm-content']));
    });

    it(`${kind.name}: a middle or back press begun on its backdrop, Escape while it is held, released on the page: the release is swallowed (no paste, no navigation); the next press is the page's`, async () => {
      for (const button of [1, 3]) {
        fresh();
        const { pg, o } = opened(kind);
        const { fx, log } = play(o, pg.editor, [down(button), ESC, up(button)]);
        await flush();
        expect(log[1].upAfter, 'setup: Escape answers it while the button is held').toBe(false);
        expect(log[2].to).toBe('under');
        expect(log[2].prevented, `button ${button}: its release on the page is prevented`).toBe(true);
        expect(fx).toEqual(NO_EFFECTS);
        resetSeen();
        const next = play(o, pg.editor, click(1));
        expect(next.fx, 'the next press is the page\'s').toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
        expect(seen.list).toBe(1);
      }
    });
  }
});

describe('once a press outside has ended, the rule lets go of it', () => {
  for (const kind of KINDS) {
    it(`${kind.name}: a click that no press began (Space on a focused button: detail 0) reaches its button${kind.outside === 'nothing' ? ' — its own button, which answers it, then one on the page' : ' on the page'}`, async () => {
      const { pg, o } = opened(kind);
      play(o, pg.button, [down(0), up(0)]);
      await flush(); // a press ends in the tick after its last event
      if (kind.outside === 'nothing') {
        const own = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 });
        o.ownButton!().dispatchEvent(own);
        expect(own.defaultPrevented, 'Space on its own button is not swallowed').toBe(false);
        await flush();
        expect(o.answer(), 'and answers it').toEqual(kind.cancel);
      } else expect(o.up(), 'setup: the press closed it').toBe(false);
      resetSeen();
      const c = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 });
      pg.button.dispatchEvent(c);
      expect(c.defaultPrevented, 'Space on a toolbar button is not swallowed').toBe(false);
      expect(seen.page).toEqual(['click@mdr-toolbar__btn']);
    });

    it(`${kind.name}: every window listener it adds for presses goes with it${kind.outside === 'nothing' ? ', once a press begun on its backdrop and held across Escape has ended' : ' (disposePalette), once the press that closed it has ended'}`, async () => {
      const add = vi.spyOn(window, 'addEventListener');
      const remove = vi.spyOn(window, 'removeEventListener');
      try {
        const { pg, o } = opened(kind);
        const PRESS = new Set<string>(RECORDED);
        const capture = (opt: unknown): boolean => opt === true || (typeof opt === 'object' && opt !== null && !!(opt as AddEventListenerOptions).capture);
        const mine = () => add.mock.calls.filter(([type, , opt]) => PRESS.has(type) && capture(opt));
        expect(mine().length, 'setup: it listens at the window').toBeGreaterThan(0);
        const kept = () => mine().filter(([t, f]) => !remove.mock.calls.some(([rt, rf, ro]) => rt === t && rf === f && capture(ro)));
        if (kind.outside === 'nothing') {
          play(o, pg.editor, [down(1), ESC]);
          expect(o.up(), 'setup: Escape answers it').toBe(false);
          expect(kept().length, 'while the press is held, its listeners stay to swallow its release').toBeGreaterThan(0);
          play(o, pg.editor, [up(1)]);
        } else {
          play(o, pg.editor, [down(1), up(1)]);
          expect(o.up(), 'setup: the press closed it').toBe(false);
          fresh();
        }
        await flush();
        expect(kept(), 'none is left').toEqual([]);
      } finally {
        add.mockRestore();
        remove.mockRestore();
      }
    });
  }
});

describe('presses inside the box stay the browser\'s (the question and 设置) or keep the field\'s focus (the palette)', () => {
  it('a question: a right press on its text is neither prevented nor answered', async () => {
    const pg = page();
    pg.editor.focus();
    const o = KINDS[0].open(pg);
    for (const s of [down(2), menu(2), up(2)]) {
      const e = new MouseEvent(s.type, { bubbles: true, cancelable: true, button: s.button });
      o.inside.dispatchEvent(e);
      expect(e.defaultPrevented, s.type).toBe(false);
    }
    await flush();
    expect(o.up()).toBe(true);
  });
  it('设置: a right press on its title is neither prevented nor answered', async () => {
    const pg = page();
    pg.editor.focus();
    const o = KINDS[3].open(pg);
    for (const s of [down(2), menu(2), up(2)]) {
      const e = new MouseEvent(s.type, { bubbles: true, cancelable: true, button: s.button });
      o.inside.dispatchEvent(e);
      expect(e.defaultPrevented, s.type).toBe(false);
    }
    await flush();
    expect(o.up()).toBe(true);
  });
});
