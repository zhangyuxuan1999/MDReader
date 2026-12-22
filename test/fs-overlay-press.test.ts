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
//   - inside the box (the in-box round, 2026-12-20) the back and forward buttons go nowhere: their mousedown is
//     default-prevented at the window, before any other listener, so it does not move the keyboard, and so is the
//     mouseup of a press that went down in the overlay (its box or its backdrop), or that the palette swallowed whole
//     as the next press of the click sequence that closed it, wherever it lands — inside the overlay, on a toast,
//     outside the window, on the page once the overlay closed; nothing else of them is touched (they are not stopped,
//     but for that swallow, which stops the press it takes).
//     Every other press inside the box is as before: the browser's in a question and 设置; in the palette its mousedown
//     and contextmenu are prevented outside the search field (fix round 4e).
// Each press is played as Chromium sends it, every event hit-tested again (to the backdrop while it is up, else to the
// element under the pointer) and followed by the browser's default action unless it was prevented:
//   - pointerdown before the mousedown and pointerup before the mouseup, to the same element; a button pressed or
//     released while another is held (a chord) sends a pointermove instead (measured in Chromium);
//   - mousedown, whatever the button: the focus goes to the element under the pointer, or to <body>; inside the box, to
//     the nearest focusable element around the part pressed (the one that has the focus keeps it), or to <body>
//     (Blink's HandleMouseFocus; measured in Chromium);
//   - contextmenu: the word under the pointer is selected and its element focused (macOS), and a menu opens;
//   - mouseup: the back / forward buttons navigate, wherever they are released (inside the box too); the middle button
//     pastes the primary selection (Linux);
//   - after the mouseup, click (the primary button) or auxclick (the others) to the nearest common ancestor of the
//     mousedown's and the mouseup's targets, when the mousedown's is still in the document, and dblclick after a second
//     click (detail 2), each with the buttons still held; Chromium keeps one mouse-down element, which each mousedown
//     replaces and each mouseup clears after sending its own click or auxclick, whatever the buttons, so in a chord only
//     the first release after the last mousedown sends one; and none on macOS when a ⌃-primary press (a context-menu
//     press) is released with ⌃ still held — released after ⌃, it sends its click (Blink's MouseEventManager, read in its
//     source; nested chords measured in Chromium).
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
// describe block 'the four behaviours inherited from 0.2.1' pins each of them, for every overlay. Until the in-box round
// a back or forward press pressed inside the box was still the browser's, and the web page went back or forward on its
// release, inside the box or (the overlay gone) on the page; the blocks at the end of this file pin that it no longer
// does, on several parts of every box. Since that round the player also plays the focus of a mousedown inside the box,
// and, since its re-review, that of every button (before, only a back or forward press's) and chords as Chromium sends
// them (before, a chord's second button sent a pointerdown and pointerup of its own and the outer press its click); each
// step notes whether the focus moved. With that the outside-press round's cases check more of the same rule: fix round
// 4g's Y1 cases (NEVER) that the web page goes nowhere and that the back or forward press inside the box is prevented
// and keeps the keyboard, and behaviour 4 that such a press is prevented and keeps the keyboard, where it expected the
// keyboard where it was at open (Chromium does not keep it there for a middle press on a question's text). On the
// outside-press round's code those fail too: the 16 Y1 cases, and the 12 of behaviour 4 that begin a back or forward
// press inside a question's box (its focus went to the question's box) or 设置's (its mousedown was not prevented).
// Since the round's fix check the player also sends the click of a crossed chord (before, only that of a release of the
// button last pressed), none for a ⌃-primary press on macOS released with ⌃ held (before, one) and its click events with
// the buttons still held (before, none), as Blink does, and behaviour 4 checks the default actions as NEVER does. Since
// its check r3check a ⌃-primary press released after ⌃ is one of the presses on the backdrop (its click is sent, and the
// palette swallows it), a crossed chord in the box is played, and no case may leave a window listener for presses behind
// (the first afterEach). Since r4check two chords that cross between the box and the backdrop are played, and so are the
// palette's swallowed back or forward press released while still swallowed or with its release lost, the second right
// press of a right double press that closed the palette (swallowed with its contextmenu) and the palette opened again
// at once; a window listener added after the palette's checks that it stops such a press before every later listener.
// Since r5check the third press of that sequence is released after a primary click has ended its swallow, so only its
// memory stops the release, and the cases of the palette's click sequence give their presses' times.
// Since the chord round (R5T-3, 2026-12-20) a press on the backdrop, and a press the palette swallows whole, is held
// until its own release whatever another button does meanwhile (before, the next mousedown of any button ended it, and
// the primary button held from a question's backdrop and released on 丢弃 after another press there clicked it). The
// player sends a release the page never gets (`lost`): the button is up in the buttons of every later event. The cases
// that played another press while one was held release that one at the end (NEVER, ONCE: on the old code the palette's
// then pasted or opened a menu), the palette's back chord checks that its release is swallowed, the third press of its
// sequence has its release lost (a primary click's mousedown then says the button is up, ending the swallow: only the
// memory stops the lone release), the click sequences of both rounds give their times, and the blocks 'the chord
// round' play every pair of buttons, in both orders of release, on each overlay.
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
  ticking = false;
  // Nothing of a case outlives it (the in-box round's r3check): once fresh() has taken its overlays down and every
  // press it held has ended, no window listener it added for presses is left (`windowPress`, below). One that is, is taken
  // away here, so that this case fails and no later one, where it would act on presses.
  const left = windowPress.filter((l) => !windowPressAtStart.includes(l));
  for (const l of left) window.removeEventListener(l.type, l.fn, true);
  expect(left.map((l) => l.type), 'no window listener for presses outlives the case').toEqual([]);
});
const flush = () => new Promise((r) => setTimeout(r, 0));
/** Whether play() lets the timers due run between input events, as at human speed (set by the describes that run both
 *  ways; afterEach clears it). */
let ticking = false;
/** Defines the cases of `body` twice: with the steps of each play() in one task, and with each input event in its own
 *  task (`ticking`), so that a press that ends a tick too early — before the other button goes down, before its own
 *  release — shows (the review r7check). */
function bothWays(title: string, body: () => void): void {
  for (const ticks of [false, true]) {
    describe(ticks ? `${title} — each input event in its own task` : title, () => {
      beforeEach(() => {
        ticking = ticks;
      });
      body();
    });
  }
}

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

/** The listeners for presses (RECORDED) registered in the window's capture phase, kept up to date as they are added and
 *  removed — the overlays' (src/editor/overlayPress.ts) and a case's own —, and those that were when the case began: the
 *  first afterEach checks that a case leaves none of its own. jsdom's selector engine adds three of its own the first
 *  time a selector is matched in a document, once per document: one is matched in this one before the count starts (a
 *  case that parsed HTML into another document — a template's content, DOMParser — would match one there first). */
const windowPress: Array<{ type: string; fn: EventListenerOrEventListenerObject }> = [];
let windowPressAtStart: typeof windowPress = [];
{
  document.documentElement.matches(':root');
  const PRESS = new Set<string>(RECORDED);
  const capture = (opt: unknown): boolean => opt === true || (typeof opt === 'object' && opt !== null && !!(opt as AddEventListenerOptions).capture);
  const target: EventTarget = window; // EventTarget's signatures, which take any type
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject | null, opt?: boolean | AddEventListenerOptions): void => {
    if (fn && PRESS.has(type) && capture(opt) && !windowPress.some((l) => l.type === type && l.fn === fn)) windowPress.push({ type, fn });
    add(type, fn, opt);
  }) as unknown as typeof window.addEventListener;
  window.removeEventListener = ((type: string, fn: EventListenerOrEventListenerObject | null, opt?: boolean | EventListenerOptions): void => {
    const i = capture(opt) ? windowPress.findIndex((l) => l.type === type && l.fn === fn) : -1;
    if (i >= 0) windowPress.splice(i, 1);
    remove(type, fn, opt);
  }) as unknown as typeof window.removeEventListener;
}
beforeEach(() => {
  windowPressAtStart = [...windowPress];
});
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
/** What a primary click does on a part of an overlay's box (the in-box round): 'acts' — it answers the overlay, closes it
 *  or runs a command; 'field' — a text field, where a drag selects text; 'part' — nothing. */
type Role = 'part' | 'field' | 'acts';
/** A part of an overlay's box a press can land on: its name, the element, what a click there does. */
type Part = [string, (o: Opened) => HTMLElement, Role];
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
  /** The parts of its box a press can land on (the in-box round). */
  parts: Part[];
}

const escapeKey = (): KeyboardEvent => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

const question = (name: string, ask: (o: HTMLElement) => Promise<unknown>, cancel: unknown, cancelLabel: string): Kind => ({
  name,
  outside: 'nothing',
  cancel,
  parts: [
    ['the box itself (its padding)', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-dialog')!, 'part'],
    ['its text', (o) => o.inside, 'part'],
    [`its ${cancelLabel} button`, (o) => o.ownButton!(), 'acts'],
  ],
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
    parts: [
      ['the box itself (its border: it has no padding)', (o) => o.inside, 'part'],
      ['its search field', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-palette__input')!, 'field'],
      ['its list', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-palette__list')!, 'part'],
      ['an item (加粗, an editor command)', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-palette__item[data-cmd="edit.bold"]')!, 'acts'],
    ],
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
        // The box itself (its border: the box has no padding), not an item, where a click would run the item.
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
    parts: [
      ['the panel itself (its border: it has no padding)', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-settings')!, 'part'],
      ['its title', (o) => o.inside, 'part'],
      ['its 默认字号 field', (o) => o.backdrop.querySelector<HTMLElement>('.mdr-settings__number')!, 'field'],
      ['its 完成 button', (o) => o.ownButton!(), 'acts'],
    ],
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
 *  part of the box while the overlay is up — `el`, or the overlay's `inside` when there is none; `there`, for a release:
 *  `el`, wherever it is — <html>, where Chromium on Windows and Linux sends a release outside the window (Chrome on
 *  macOS sends none unless the primary button is held: CONTRACT §12.7), or a toast, which paints above 设置; `focus`: the element that has the focus,
 *  where the keyboard's menu key sends its contextmenu; `lost`, for a release: one the page never gets — outside the
 *  window, Chrome on macOS — so nothing is sent, and the button is up in MouseEvent.buttons from then on, as the browser
 *  reads them from the system). `detail` is the click count of a mousedown / mouseup (1 by default); `x`, `y` the
 *  pointer (100, 100 by default); `t` the event's timeStamp (jsdom's own by default). */
interface Step { type: Ev; button: number; ctrl?: boolean; at?: 'inside' | 'there' | 'focus' | 'lost'; el?: HTMLElement; detail?: number; x?: number; y?: number; t?: number }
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

/** MouseEvent.buttons' bit of each MouseEvent.button. */
const BUTTON_BITS = [1, 4, 2, 8, 16];

/**
 * Plays `steps` as Chromium would: each event goes to the backdrop while the overlay is up (hit testing; `at: 'inside'`
 * sends it to a part of the box instead, `at: 'focus'` to the focused element), else to `under` (the element under the
 * pointer: the find field, the editor, a toolbar button; null = nothing focusable, <body>). Returns, for each step,
 * where it went, whether it was prevented, whether the overlay was still up after it and whether the focus moved during
 * it (`log`, one entry per step), the events Chromium sends along (pointerdown, pointermove, pointerup, click, auxclick,
 * dblclick: `along`), and the default actions that ran outside the box — and the back / forward navigations, which leave
 * the page wherever the release lands, inside the box too. Inside the box a mousedown that nobody prevented moves the
 * focus, as Chromium's does, whatever its button.
 */
async function play(o: Opened, under: HTMLElement | null, steps: Array<Step | Act>) {
  const fx: Effects = { ...NO_EFFECTS };
  const log: Array<{ type: Ev | Act['type']; to: string; prevented: boolean; upAfter: boolean; moved: boolean; settingsUpAfter?: boolean }> = [];
  const along: Array<{ type: string; to: string; prevented: boolean }> = [];
  /** The buttons held (MouseEvent.buttons): a press of a second button while one is held is a chord. */
  let buttons = 0;
  /** Chromium's one mouse-down element (Blink's MouseEventManager): each mousedown's target replaces it, and each mouseup
   *  sends its own click (auxclick for a button other than the primary) to the common ancestor of that element and its
   *  target, then clears it — whatever the buttons, so in a chord only the first release after the last mousedown sends
   *  one. */
  let downOn: Element | null = null;
  /** Blink's click count (MouseEventManager's click_count_): each mousedown sets it from its own click count (detail);
   *  each mouseup, and the click it sends, carries it, and then the release clears it with the mouse-down element. So in
   *  a crossed chord the release of the first press carries the count of the other's mousedown, and only a primary
   *  release that carries 2 sends a dblclick (the review r7check). */
  let count = 0;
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
  let prev: Step | Act | null = null;
  for (const s of steps) {
    // At human speed each input event is its own task, and the timers due run between them (the review r7check): with
    // `ticking` they do, before each step — but for a contextmenu, which Chromium sends in the task of its own press's
    // mousedown (macOS, Linux) or mouseup (Windows). Without it the steps share one task, as queued input does when the
    // main thread is busy (Chromium's MainThreadEventQueue dispatches what has queued up together).
    const sameTask = prev !== null && !isAct(s) && !isAct(prev) && s.type === 'contextmenu' && s.at !== 'focus' && prev.at !== 'lost' && prev.at !== 'focus' && (prev.type === 'mousedown' || prev.type === 'mouseup') && prev.button === s.button;
    if (ticking && prev !== null && !sameTask) await flush();
    prev = s;
    const before = document.activeElement;
    if (isAct(s)) {
      if (s.type === 'escape') o.escape();
      else if (s.type === 'open') o.reopen!();
      else if (s.type === 'enter') o.enter!(s.scope);
      else if (s.type === 'settings') o.settings!();
      else o.escapeSettings!();
      log.push({ type: s.type, to: 'the keyboard', prevented: false, upAfter: o.up(), moved: document.activeElement !== before, settingsUpAfter: o.settingsUp?.() });
      continue;
    }
    if (s.at === 'lost') {
      // A release the page never gets: only the buttons held change (Blink's mouse-down element stays: it never saw it).
      buttons &= ~(BUTTON_BITS[s.button] ?? 0);
      log.push({ type: s.type, to: 'lost', prevented: false, upAfter: o.up(), moved: false });
      continue;
    }
    const onBackdrop = o.up() && !s.at;
    const target: Element =
      s.at === 'focus' ? document.activeElement ?? document.body
      : s.at === 'there' ? s.el!
      : s.at === 'inside' && o.up() ? s.el ?? o.inside
      : onBackdrop ? o.backdrop
      : under ?? document.body;
    const inBox = target !== o.backdrop && o.backdrop.contains(target);
    const detail = s.detail ?? 1;
    const bit = BUTTON_BITS[s.button] ?? 0;
    const press = s.at !== 'focus'; // the keyboard's menu key sends a contextmenu alone
    if (press && s.type === 'mousedown') {
      // The first button down sends a pointerdown; a second one, while it is held, a pointermove (a chord).
      const type = buttons === 0 ? 'pointerdown' : 'pointermove';
      buttons |= bit;
      along.push({ type, to: where(target), prevented: send(type, target, s, { buttons, detail: 0 }, true).defaultPrevented });
    }
    if (press && s.type === 'mouseup') {
      // The last button up sends a pointerup; one released while another is still held, a pointermove.
      buttons &= ~bit;
      const type = buttons === 0 ? 'pointerup' : 'pointermove';
      along.push({ type, to: where(target), prevented: send(type, target, s, { buttons, detail: 0 }, true).defaultPrevented });
    }
    const e = send(s.type, target, s, { buttons, detail: s.type === 'contextmenu' ? 0 : press && s.type === 'mouseup' ? count : detail });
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
    } else if (!e.defaultPrevented && s.type === 'mouseup' && (s.button === 3 || s.button === 4)) {
      // Inside the box: the tab still goes back or forward (until the in-box round it did).
      fx.navigations++;
    } else if (!e.defaultPrevented && s.type === 'mousedown') {
      // Inside the box: the press focuses the nearest focusable element around the part (a question's box and 设置's
      // panel are focusable: tabindex -1; the one already focused keeps it), else nothing has the focus — Chromium's
      // HandleMouseFocus, for any button (a back or forward press's, until the in-box round).
      const f = target.closest<HTMLElement>('button, input, select, textarea, a[href], [tabindex]');
      if (f) f.focus();
      else (document.activeElement as HTMLElement | null)?.blur?.();
    }
    const to = onBackdrop ? 'backdrop' : s.at === 'focus' ? `the focused element, ${inBox ? 'in' : 'outside'} the box` : inBox ? 'inside' : s.at === 'there' ? 'there' : 'under';
    log.push({ type: s.type, to, prevented: e.defaultPrevented, upAfter: o.up(), moved: document.activeElement !== before });
    if (press && s.type === 'mousedown') {
      downOn = target;
      count = detail;
    }
    if (press && s.type === 'mouseup') {
      const from = downOn;
      const clicks = count;
      downOn = null;
      count = 0;
      // Chromium sends no click when the mousedown's node has left the document, nor on macOS after a ⌃-primary press
      // (a context-menu press).
      if (from?.isConnected && !(platform.mac && s.button === 0 && s.ctrl)) {
        const at = commonAncestor(from, target);
        along.push({ type: s.button === 0 ? 'click' : 'auxclick', to: where(at), prevented: send(s.button === 0 ? 'click' : 'auxclick', at, s, { buttons, detail: clicks }).defaultPrevented });
        if (s.button === 0 && clicks === 2) along.push({ type: 'dblclick', to: where(at), prevented: send('dblclick', at, s, { buttons, detail: clicks }).defaultPrevented });
      }
    }
  }
  return { fx, log, along };
}

const down = (button: number, ctrl = false, more: Partial<Step> = {}): Step => ({ type: 'mousedown', button, ctrl, ...more });
const up = (button: number, ctrl = false, more: Partial<Step> = {}): Step => ({ type: 'mouseup', button, ctrl, ...more });
const menu = (button: number, ctrl = false): Step => ({ type: 'contextmenu', button, ctrl });
/** The release of `button` where the page gets none (outside the window: Chrome on macOS sends none unless the primary
 *  button is held): nothing is sent, and the button is up from then on (MouseEvent.buttons). */
const lost = (button: number): Step => ({ type: 'mouseup', button, at: 'lost' });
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
  // Chromium sends the click of a ⌃-primary press whose ⌃ comes up before the button (Blink reads the release's keys).
  ...(mac ? [['⌃ with the primary button, ⌃ released before the button (macOS: a context-menu press whose click follows)', [down(0, true), menu(0, true), up(0)], 'contextmenu'] as [string, Step[], Ev]] : []),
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
              const { fx, log, along } = await play(o, under(pg), steps);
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
              const { fx, log, along } = await play(o, under(pg), steps);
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
          // Released at the end (the chord round): the click does not end the right press, held until its release.
          ['a right press whose contextmenu never comes, then a click inside the box, then a stray contextmenu on the backdrop, then the right release there', [down(2), { ...down(0), at: 'inside' }, { ...up(0), at: 'inside' }, menu(2), up(2)]],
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
        it.each(NEVER)('%s: no answer, the overlay stays up, the web page goes nowhere; Escape then answers once', async (_what, steps) => {
          platform.mac = mac;
          const { pg, o, restore } = opened(kind);
          const { fx, log } = await play(o, pg.find, steps);
          await flush();
          expect(o.up(), JSON.stringify(log)).toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(restore).not.toHaveBeenCalled();
          expect(fx, 'no default action outside the box, no back / forward navigation (inside it too)').toEqual(NO_EFFECTS);
          expect(sidesInside(steps, log), 'a back or forward event inside the box: prevented, and the keyboard does not move (the in-box round)').toEqual(goneNowhere(steps, log));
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
        // For a question and 设置 the same sequences answer nothing. The first press is released last (the chord round):
        // the second does not end it, so its release, and its contextmenu, are still swallowed — on the page, once the
        // palette has closed (no paste, no menu: until the chord round there was one).
        const ONCE: Array<[string, Step[], number]> = [
          ["a middle press, the keyboard's menu key while it is held (a contextmenu on the focused element, inside the box), then its release on the backdrop", [down(1), { ...menu(-1), at: 'focus' }, up(1)], 2],
          ["a back press, the keyboard's menu key while it is held, then its release on the backdrop", [down(3), { ...menu(-1), at: 'focus' }, up(3)], 2],
          ["a forward press, the keyboard's menu key while it is held, then its release on the backdrop", [down(4), { ...menu(-1), at: 'focus' }, up(4)], 2],
          ['a middle press, then a left press on the backdrop while it is held (the left press acts, on its mousedown), then the middle release', [down(1), down(0), up(0), up(1)], 1],
          ['a middle press, then a right press on the backdrop while it is held (the right press acts, on its contextmenu), then the middle release', [down(1), down(2), menu(2), up(2), up(1)], 2],
          // Fix round 4g, lead (v4g:final, mutant Y6): a press waiting for its contextmenu is dropped the same way. In the
          // Windows order a right press's contextmenu follows its mouseup, so a left press can come while it is held.
          ['a right press on the backdrop (Windows order: its contextmenu follows its mouseup), then a left press on the backdrop while it is held (the left press acts, on its mousedown), then the right release and its contextmenu', [down(2), down(0), up(0), up(2), menu(2)], 1],
        ];
        if (kind.outside === 'closes') {
          it.each(ONCE)('%s: acts once, every event to the backdrop prevented, the focus where Escape leaves it', async (_what, steps, acts) => {
            platform.mac = mac;
            const { pg, o, restore } = opened(kind);
            const { fx, log } = await play(o, pg.find, steps);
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
            const { fx, log } = await play(o, null, steps);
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
            const { fx, log } = await play(o, pg.editor, steps);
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
            const { log } = await play(o, pg.editor, steps);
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
          ['a double-click', [...click(1, { t: 1000 }), ...click(2, { t: 1200 })]],
          ['a triple-click', [...click(1, { t: 1000 }), ...click(2, { t: 1200 }), ...click(3, { t: 1400 })]],
        ] as Array<[string, Step[]]>)(`1. %s outside, over the editor's text: ${shield ? 'nothing' : 'the first press closes it as Escape does'}; no press of it reaches the page`, async (_what, steps) => {
          platform.mac = mac;
          const { pg, o, focused, restore } = opened(kind);
          const { fx, log } = await play(o, pg.editor, steps);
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
          ['a double-click', [...click(1, { t: 1000 }), ...click(2, { t: 1200 })]],
        ] as Array<[string, Step[]]>)('2. %s outside: an open recent-files list stays open, as on Escape', async (_what, steps) => {
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const list = recentList();
          await play(o, pg.editor, steps);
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
          ['a double-click', [...click(1, { t: 1000 }), ...click(2, { t: 1200 })]],
        ] as Array<[string, Step[]]>)("3. %s outside, in a narrow window: the TOC drawer stays open, as on Escape", async (_what, steps) => {
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const drawer = tocDrawer(pg);
          await play(o, pg.editor, steps);
          await flush();
          expect(drawer.isOpen(), 'the TOC drawer is still open').toBe(true);
        });

        // 4. Until this round a back or forward press begun inside the box and released on the backdrop navigated the web
        //    page (the backdrop's mouseup was prevented only for a press it saw begin); so did one begun on the backdrop and
        //    released inside the box. Now neither navigates, and neither answers. Since the in-box round one begun inside
        //    the box no longer moves the focus either (before, on a question's text, it went to the question's box).
        it.each([
          ['the back button, pressed inside the box and released on the backdrop', [{ ...down(3), at: 'inside' }, up(3)]],
          ['the forward button, pressed inside the box and released on the backdrop', [{ ...down(4), at: 'inside' }, up(4)]],
          ['the back button, pressed on the backdrop and released inside the box', [down(3), { ...up(3), at: 'inside' }]],
          ['the forward button, pressed on the backdrop and released inside the box', [down(4), { ...up(4), at: 'inside' }]],
          ['the middle button, pressed inside the box and released on the backdrop', [{ ...down(1), at: 'inside' }, up(1)]],
          ['the middle button, pressed on the backdrop and released inside the box', [down(1), { ...up(1), at: 'inside' }]],
          ['the secondary button (Windows order), pressed on the backdrop and released inside the box, where its contextmenu goes', [down(2), { ...up(2), at: 'inside' }, { ...menu(2), at: 'inside' }]],
        ] as Array<[string, Step[]]>)('4. %s: no back / forward navigation, no paste, no context menu; it stays up, with the keyboard', async (_what, steps) => {
          platform.mac = mac;
          const { o, restore } = opened(kind);
          const { fx, log } = await play(o, null, steps);
          await flush();
          expect(log[1].type).toBe('mouseup');
          expect(fx, 'no default action outside the box, no back / forward navigation (inside it too)').toEqual(NO_EFFECTS);
          expect(log.slice(1).every((l) => l.prevented), `its release (and its contextmenu) is prevented: ${JSON.stringify(log)}`).toBe(true);
          expect(o.up(), 'it stays up: the press did not begin and end on the backdrop').toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(restore, 'no focus handed back').not.toHaveBeenCalled();
          expect(sidesInside(steps, log), 'a back or forward event inside the box: prevented, and the keyboard does not move (the in-box round)').toEqual(goneNowhere(steps, log));
          expect(o.backdrop.contains(document.activeElement), 'the keyboard is still in the overlay').toBe(true);
        });
      });
    }
  });
}

// ---------------------------------------------------------------- the palette: the click sequence of its closing press

bothWays('the palette, after a press outside closed it: the presses that continue its click sequence are swallowed whole, no others', () => {
  /** Opens the palette with the keyboard in the editor and closes it with a primary press outside, at (100, 100) and
   *  time 1000; returns what `play` returned for the presses that follow. */
  async function closeThen(steps: Step[]) {
    const { pg, o } = opened(PALETTE);
    const first = await play(o, pg.editor, click(1, { t: 1000 }));
    expect(first.log[0].upAfter, 'setup: the first press closes it').toBe(false);
    resetSeen();
    const rest = await play(o, pg.editor, steps);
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

  // A primary click while that press is held (a chord) is the page's, and leaves the swallow alone (the chord round):
  // the release is swallowed too. Until then the click ended the swallow, and only the in-box round's memory of the
  // press kept its release, which then reached the page, from going back or forward.
  for (const [b, name] of [[3, 'back'], [4, 'forward']] as const) {
    it(`a ${name} press that continues the click sequence of a ${name} press that closed it, on the page: swallowed whole; a primary click while it is held is the page's and leaves the swallow, so the ${name} release is swallowed too and goes nowhere (the in-box round, the chord round)`, async () => {
      const { pg, o } = opened(PALETTE);
      const first = await play(o, pg.editor, [down(b, false, { t: 1000 }), up(b, false, { t: 1000 })]);
      expect(first.log[1].upAfter, `setup: the ${name} press on its backdrop closes it`).toBe(false);
      resetSeen();
      const { fx, log } = await play(o, pg.editor, [down(b, false, { detail: 2, t: 1200 }), ...click(1, { t: 1300 }), up(b, false, { detail: 2, t: 1400 })]);
      await flush();
      expect(log.map((l) => `${l.type}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(['mousedown: prevented', 'mousedown: not prevented', 'mouseup: not prevented', 'mouseup: prevented']);
      expect(fx, `the primary click is the page's (its mousedown focuses the editor under the pointer); the ${name} press goes nowhere`).toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
      expect(seen.page, `of the page, only the primary click reaches it: nothing of the ${name} press, its release included`).toEqual(['mousedown@cm-content', 'mouseup@cm-content', 'click@cm-content']);
    });
  }

  // A back or forward press that continues the sequence is remembered until its own release, which ends it — released
  // while it is still swallowed, or, that release lost, the next lone release of that button — and forgotten when that
  // button next goes down on the page, unless that press continues the sequence too (CONTRACT §12.7; r4check). Its
  // swallow ends with its release, or when its button goes down again, or when a mousedown says the button is up (the
  // chord round: its release lost); after that last, only the memory keeps a lone release from going back (the third
  // row below).
  for (const [b, name] of [[3, 'back'], [4, 'forward']] as const) {
    /** Opens the palette with the keyboard in the editor and closes it with a `name` press on its backdrop, at 1000 ms. */
    const closedBy = async () => {
      const { pg, o } = opened(PALETTE);
      const first = await play(o, pg.editor, [down(b, false, { t: 1000 }), up(b, false, { t: 1000 })]);
      expect(first.log[1].upAfter, `setup: the ${name} press on its backdrop closes it`).toBe(false);
      resetSeen();
      return { pg, o };
    };

    it(`a ${name} press that continues the click sequence of a ${name} press that closed it, on the page, released while still swallowed: swallowed whole, nothing of it reaches the page; its release ends it, so a lone ${name} release later is the page's (the in-box round)`, async () => {
      const { pg, o } = await closedBy();
      const second = await play(o, pg.editor, [down(b, false, { detail: 2, t: 1200 }), up(b, false, { detail: 2, t: 1200 })]);
      await flush();
      expect(second.log.map((l) => l.prevented), 'its mousedown and mouseup: default-prevented').toEqual([true, true]);
      expect(second.fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
      expectPageUntouched(`the second ${name} press`);
      const lone = await play(o, pg.editor, [up(b)]);
      expect(lone.log.map((l) => l.prevented), `a lone ${name} release later: the page's`).toEqual([false]);
      expect(lone.fx).toEqual({ ...NO_EFFECTS, navigations: 1 });
    });

    const LOST: Array<[string, Step[], boolean[], Effects]> = [
      [`a lone ${name} release, default-prevented, which ends it; the next lone one is the page's`, [up(b), up(b)], [true, false], { ...NO_EFFECTS, navigations: 1 }],
      [`a ${name} press that starts a new click sequence (detail 1): the page's, and so is its release`, [down(b, false, { t: 2000 }), up(b, false, { t: 2000 })], [false, false], { ...NO_EFFECTS, focusedUnder: 1, navigations: 1 }],
      [`the third press of that triple press (detail 3), which continues the sequence: swallowed whole and remembered in turn; its release lost too, a primary click, the page's, says the ${name} button is up and so ends the swallow (the chord round), and only that memory keeps a lone ${name} release from going ${name}; the next lone one is the page's`, [down(b, false, { detail: 3, t: 1400 }), lost(b), ...click(1, { t: 1500 }), up(b, false, { detail: 3, t: 1600 }), up(b, false, { t: 1700 })], [true, false, false, false, true, false], { ...NO_EFFECTS, focusedUnder: 1, navigations: 1 }],
    ];
    it.each(LOST)(`a ${name} press that continues the click sequence of a ${name} press that closed it, on the page, swallowed whole, its release lost; then %s (the in-box round)`, async (_what, then, prevented, effects) => {
      const { pg, o } = await closedBy();
      const second = await play(o, pg.editor, [down(b, false, { detail: 2, t: 1200 }), lost(b)]);
      await flush();
      expect(second.log[0].prevented, 'setup: swallowed whole').toBe(true);
      const { fx, log } = await play(o, pg.editor, then);
      await flush();
      expect(log.map((l) => l.prevented)).toEqual(prevented);
      expect(fx).toEqual(effects);
    });
  }

  // A press that continues the sequence is swallowed with every event of it: a right press, its contextmenu too (r4check).
  for (const mac of [true, false]) {
    it(`${mac ? 'macOS' : 'off macOS'}: a right press on its backdrop closes it; the second right press of that double press, on the page: swallowed whole, its contextmenu included, so no menu opens and nothing is focused`, async () => {
      platform.mac = mac;
      const { pg, o } = opened(PALETTE);
      const right = (detail: number, t: number): Step[] => (mac ? [down(2, false, { detail, t }), menu(2), up(2, false, { detail, t })] : [down(2, false, { detail, t }), up(2, false, { detail, t }), menu(2)]);
      const first = await play(o, pg.editor, right(1, 1000));
      expect([o.up(), first.fx], 'setup: it closes, and nothing of the press acts on the page').toEqual([false, NO_EFFECTS]);
      resetSeen();
      const second = await play(o, pg.editor, right(2, 1200));
      await flush();
      expect(second.log.map((l) => `${l.type}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(right(2, 1200).map((s) => `${s.type}: prevented`));
      expect(second.fx, 'no context menu, no focus').toEqual(NO_EFFECTS);
      expectPageUntouched('the second right press');
    });
  }

  // reset(), as the palette opens, forgets the click sequence (r4check): a press in the palette opened again at once is
  // its own, whatever its click count.
  it('closed by a primary press outside, then opened again at once (⌘⇧P): the second press of that double-click, on an item (加粗), is the palette\'s: its click is not swallowed, and runs the item', async () => {
    const { pg, o } = opened(PALETTE);
    const first = await play(o, pg.editor, click(1, { t: 1000 }));
    expect(first.log[0].upAfter, 'setup: the first press closes it').toBe(false);
    o.reopen!();
    expect(o.up(), 'setup: open again').toBe(true);
    const second = await play(o, pg.editor, onPart(partOf(PALETTE, o, 'acts'), click(2, { t: 1200 })));
    await flush();
    expect(second.along.filter((a) => a.type === 'click').map((a) => a.prevented), 'its click is not swallowed').toEqual([false]);
    expect(o.answer(), 'the item runs').toEqual('ran edit.bold');
  });

  it('after the palette closed by Escape, a press with detail 2 is the page\'s: only a press outside starts the watch', async () => {
    const { pg, o } = opened(PALETTE);
    o.escape();
    await flush();
    expect(o.up()).toBe(false);
    resetSeen();
    const { fx } = await play(o, pg.editor, click(2, { t: 1200 }));
    expect(fx).toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
    expect(seen.page).toEqual(expect.arrayContaining(['mousedown@cm-content', 'click@cm-content', 'dblclick@cm-content']));
  });
});

// ---------------------------------------------------------------- the overlay's own way out, and nothing left behind

describe("a question and 设置, after a press outside: their own way out works, and nothing of the rule outlives them", () => {
  for (const kind of SHIELDS) {
    it(`${kind.name}: after a press outside, a click on its own button (${kind.name === '设置' ? '完成' : '取消'}) answers as before`, async () => {
      const { pg, o } = opened(kind);
      await play(o, pg.editor, [down(0), up(0)]);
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
      const { fx } = await play(o, pg.editor, [...click(1, { t: 1000 }), ...click(2, { t: 1200 })]);
      expect(fx).toEqual({ ...NO_EFFECTS, focusedUnder: 2 });
      expect(seen.drawer).toBe(2);
      expect(seen.list).toBe(2);
      expect(seen.page).toEqual(expect.arrayContaining(['mousedown@cm-content', 'mouseup@cm-content', 'click@cm-content', 'dblclick@cm-content']));
    });

    it(`${kind.name}: a middle or back press begun on its backdrop, Escape while it is held, released on the page: the release is swallowed (no paste, no navigation); the next press is the page's`, async () => {
      for (const button of [1, 3]) {
        fresh();
        const { pg, o } = opened(kind);
        const { fx, log } = await play(o, pg.editor, [down(button), ESC, up(button)]);
        await flush();
        expect(log[1].upAfter, 'setup: Escape answers it while the button is held').toBe(false);
        expect(log[2].to).toBe('under');
        expect(log[2].prevented, `button ${button}: its release on the page is prevented`).toBe(true);
        expect(fx).toEqual(NO_EFFECTS);
        resetSeen();
        const next = await play(o, pg.editor, click(1));
        expect(next.fx, 'the next press is the page\'s').toEqual({ ...NO_EFFECTS, focusedUnder: 1 });
        expect(seen.list).toBe(1);
      }
    });
  }
});

bothWays('once a press outside has ended, the rule lets go of it', () => {
  for (const kind of KINDS) {
    it(`${kind.name}: a click that no press began (Space on a focused button: detail 0) reaches its button${kind.outside === 'nothing' ? ' — its own button, which answers it, then one on the page' : ' on the page'}`, async () => {
      const { pg, o } = opened(kind);
      await play(o, pg.button, [down(0), up(0)]);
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
          await play(o, pg.editor, [down(1), ESC]);
          expect(o.up(), 'setup: Escape answers it').toBe(false);
          expect(kept().length, 'while the press is held, its listeners stay to swallow its release').toBeGreaterThan(0);
          await play(o, pg.editor, [up(1)]);
        } else {
          await play(o, pg.editor, [down(1), up(1)]);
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

// ---------------------------------------------------------------- the chord round: a press on the backdrop is held to its release

// The chord round (R5T-3, 2026-12-20, CONTRACT §12.7): a press that began on the backdrop is swallowed until its own
// release and the tick of its click, whatever other buttons go down meanwhile, and each button's press is held apart.
// Until then the next mousedown, of any button, ended it, and Chromium sends the click (auxclick) of a release to the
// element of the last mousedown (Blink's one mouse-down element, which the player plays): the primary button pressed on
// a question's backdrop, the middle, secondary or back button pressed on 丢弃 while it was held and the primary
// released there clicked 丢弃, and the unsaved changes were gone (measured in Chromium on the outside-press round's and
// the in-box round's code); 设置's 完成 closed it so; and the palette, which the primary press closes at once, let that
// click run what lay under it on the page (a toolbar button, 预览), as 0.3.0 already did. The other button's press is
// its own: inside the box the box's (a back or forward press goes nowhere: the in-box round), on the page the page's, so
// a click wholly inside the box still acts. A press held ends early only when its own button goes down again, or when a
// mousedown says it is up (MouseEvent.buttons: its release was lost).

/** A press of one button as the platform sends it, split at its release: its events up to the release, and the release
 *  with what follows it. */
interface Split { name: string; button: number; before: Step[]; after: Step[] }
const SPLITS = (mac: boolean): Split[] => [
  { name: 'the primary button', button: 0, before: [down(0)], after: [up(0)] },
  // Its click follows only when ⌃ comes up before the button (on macOS Chromium sends none for a ⌃-primary release).
  ...(mac ? [{ name: '⌃ with the primary button, ⌃ released first (macOS: a context-menu press whose click follows)', button: 0, before: [down(0, true), menu(0, true)], after: [up(0)] }] : []),
  { name: 'the middle button', button: 1, before: [down(1)], after: [up(1)] },
  { name: 'the secondary button (macOS / Linux order)', button: 2, before: [down(2), menu(2)], after: [up(2)] },
  { name: 'the secondary button (Windows order)', button: 2, before: [down(2)], after: [up(2), menu(2)] },
  { name: 'the back button', button: 3, before: [down(3)], after: [up(3)] },
  { name: 'the forward button', button: 4, before: [down(4)], after: [up(4)] },
];

/** Every press event that reaches the document's capture phase — none stopped at the window — as type(button). */
function reachingDocument(): string[] {
  const reached: string[] = [];
  const rec = (e: Event): void => {
    reached.push(`${e.type}(${(e as MouseEvent).button})`);
  };
  for (const t of RECORDED) document.addEventListener(t, rec, true);
  cleanups.push(() => {
    for (const t of RECORDED) document.removeEventListener(t, rec, true);
  });
  return reached;
}
/** The clicks a toolbar button on the page gets (预览 in the app runs on one). */
function clicksOn(el: HTMLElement): () => number {
  let n = 0;
  const count = (): void => {
    n++;
  };
  el.addEventListener('click', count);
  cleanups.push(() => el.removeEventListener('click', count));
  return () => n;
}

for (const mac of [true, false]) {
  bothWays(`the chord round (CONTRACT §12.7), ${mac ? 'on macOS' : 'off macOS (Windows / Linux)'}: a press on the backdrop is held until its own release whatever another button does meanwhile, and that other press is its own`, () => {
    for (const kind of KINDS) {
      const closes = kind.outside === 'closes';
      const where = closes ? 'on an item (加粗) while the palette is up, else on a toolbar button on the page' : `on its ${kind.name === '设置' ? '完成' : '取消'} button`;
      const PAIRS = SPLITS(mac).flatMap((h) => SPLITS(mac).filter((x) => x.button !== h.button).map((x): [string, string, Split, Split] => [h.name, x.name, h, x]));
      it.each(PAIRS)(`${kind.name}: %s pressed on its backdrop, %s pressed ${where} while it is held, released in either order: the first press's release (and its contextmenu, its click) is swallowed wherever it lands, so nothing acts on it; the other press is as on its own — a primary click wholly ${closes ? 'on the item or the page' : 'on the button'} acts`, async (_h, _x, h, x) => {
        for (const crossed of [true, false]) {
          const order = crossed ? 'the first press released first (a crossed chord)' : 'the other press released first';
          fresh();
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const reached = reachingDocument();
          const clicks = clicksOn(pg.button);
          const part = partOf(kind, o, 'acts');
          const tagged: Array<[Step, 'h' | 'x']> = [
            ...h.before.map((s): [Step, 'h'] => [s, 'h']),
            ...onPart(part, x.before).map((s): [Step, 'x'] => [s, 'x']),
            ...(crossed
              ? [...onPart(part, h.after).map((s): [Step, 'h'] => [s, 'h']), ...onPart(part, x.after).map((s): [Step, 'x'] => [s, 'x'])]
              : [...onPart(part, x.after).map((s): [Step, 'x'] => [s, 'x']), ...onPart(part, h.after).map((s): [Step, 'h'] => [s, 'h'])]),
          ];
          const steps = tagged.map(([s]) => s);
          const { fx, log, along } = await play(o, pg.button, steps);
          await flush();

          // The model. The palette closes at once on the first press's own event when that comes before its release: the
          // primary press's mousedown, a context-menu press's contextmenu (macOS / Linux order). Otherwise it, and a
          // question or 设置, stays up until a primary click of the other press, wholly on the button or item, acts.
          const closesAtOnce = closes && h.before.some((s) => s.type === 'contextmenu' || (s.type === 'mousedown' && s.button === 0 && !s.ctrl));
          const otherClicks = !crossed && x.button === 0; // the other press's own click: sent only when it is released first
          const xTo = closesAtOnce ? 'under' : 'inside';
          const hAfterTo = closesAtOnce || otherClicks ? 'under' : 'inside';
          const label = (s: Step, to: string, prevented: boolean): string => `${s.type}(${s.button}) to ${to}: ${prevented ? 'prevented' : 'not prevented'}`;
          const expected = tagged.map(([s, who], i) =>
            i < h.before.length ? label(s, 'backdrop', true)
            : who === 'h' ? label(s, hAfterTo, true)
            : label(s, xTo, xTo === 'inside' && preventedInside(kind, 'acts', s)),
          );
          expect(log.map((l, i) => label(steps[i], l.to, l.prevented)), `${order}: the first press's events prevented — on the backdrop by its own listeners, elsewhere swallowed; the other press's as on its own`).toEqual(expected);
          const clickOf = (b: number): string => (b === 0 ? 'click' : 'auxclick');
          expect(along.filter((a) => /click$/.test(a.type)).map((a) => `${a.type}: ${a.prevented ? 'prevented' : 'not prevented'}`), `${order}: Chromium sends one click, for the first release after the other press's mousedown — the first press's, swallowed, or the other's own, left alone`).toEqual([crossed ? `${clickOf(h.button)}: prevented` : `${clickOf(x.button)}: not prevented`]);
          const own = (s: Step): string => `${s.type}(${s.button})`;
          expect([...reached].sort(), `${order}: of the first press, only its events on the backdrop reach the document (the rest is stopped at the window); every event of the other press reaches it`).toEqual(
            [...h.before.map(own), ...x.before.map(own), ...x.after.map(own), crossed ? `pointerup(${x.button})` : `${clickOf(x.button)}(${x.button})`].sort(),
          );
          const answer = closesAtOnce ? kind.cancel : otherClicks ? (closes ? 'ran edit.bold' : kind.cancel) : undefined;
          expect([o.answer(), clicks()], `${order}: what answers or acts — only a primary click of the other press, released first`).toEqual([answer, closesAtOnce && otherClicks ? 1 : 0]);
          const fxOf = { ...NO_EFFECTS };
          if (xTo === 'under') {
            for (const s of [...x.before, ...x.after]) {
              if (s.type === 'mousedown') fxOf.focusedUnder++;
              else if (s.type === 'contextmenu') fxOf.menus++;
              else if (s.button === 3 || s.button === 4) fxOf.navigations++;
              else if (s.button === 1) fxOf.pastes++;
            }
          }
          expect(fx, `${order}: the default actions are only those of the other press on the page (the palette closed): its own`).toEqual(fxOf);
        }
      });
    }
  });
}

// When a press on the backdrop is no longer held (the chord round): its button went down again — a new press —, or a
// mousedown said it is up (its release was lost). And each button's press is held apart: two pressed on the backdrop
// are both held. The first two cases pass on the code before the chord round too (a mousedown ended every press then):
// they pin when a press still ends.
bothWays('the chord round: when a press on the backdrop is no longer held; and two held at once', () => {
  for (const kind of KINDS) {
    const closes = kind.outside === 'closes';
    const own = kind.name === '设置' ? '完成' : '取消';
    it(`${kind.name}: the primary button pressed on its backdrop, its release lost; a primary click on ${closes ? 'a toolbar button on the page (the palette closed)' : `its ${own} button`}: the new press of that button ends the first, so the click is its own and acts`, async () => {
      const { pg, o } = opened(kind);
      const clicks = clicksOn(pg.button);
      const { log, along } = await play(o, pg.button, [down(0), lost(0), ...onPart(partOf(kind, o, 'acts'), click(1))]);
      await flush();
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual([
        'mousedown to backdrop: prevented', 'mouseup to lost: not prevented',
        `mousedown to ${closes ? 'under' : 'inside'}: not prevented`, `mouseup to ${closes ? 'under' : 'inside'}: not prevented`,
      ]);
      expect(along.filter((a) => a.type === 'click').map((a) => a.prevented), 'its click is not swallowed').toEqual([false]);
      expect([o.answer(), clicks()], 'and acts').toEqual(closes ? [kind.cancel, 1] : [kind.cancel, 0]);
    });

    const part = (o: Opened): HTMLElement => partOf(kind, o, 'part');
    it(`${kind.name}: the middle button pressed on its backdrop, its release lost; a primary click in its box, whose mousedown says the middle button is up, ends that press: a lone middle release there later is the box's, not swallowed`, async () => {
      const { pg, o } = opened(kind);
      const reached = reachingDocument();
      const { log } = await play(o, pg.button, [down(1), lost(1), ...onPart(part(o), [down(0), up(0), up(1)])]);
      await flush();
      const last = log[log.length - 1];
      expect([last.type, last.to, last.prevented], 'the lone middle release in the box: not prevented (the box prevents no mouseup)').toEqual(['mouseup', 'inside', false]);
      expect(reached.filter((r) => r === 'mouseup(1)'), 'and not stopped: it reaches the document').toEqual(['mouseup(1)']);
      expect([o.up(), o.answer()], 'nothing answers').toEqual([true, undefined]);
    });

    for (const primaryFirst of [false, true]) {
      it(`${kind.name}: the middle button pressed on its backdrop, then the primary button there while it is held${closes ? ' (which closes it)' : ''}, both released ${closes ? 'on the page' : `on its ${own} button`}, the ${primaryFirst ? 'primary' : 'middle'} first: both releases swallowed — each button's press is held apart (the chord round: until then the primary press ended the middle one)`, async () => {
        const { pg, o } = opened(kind);
        const reached = reachingDocument();
        const clicks = clicksOn(pg.button);
        const releases = primaryFirst ? [up(0), up(1)] : [up(1), up(0)];
        const { fx, log } = await play(o, pg.button, [down(1), down(0), ...onPart(partOf(kind, o, 'acts'), releases)]);
        await flush();
        const to = closes ? 'under' : 'inside';
        expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(['mousedown to backdrop: prevented', 'mousedown to backdrop: prevented', `mouseup to ${to}: prevented`, `mouseup to ${to}: prevented`]);
        expect(reached.filter((r) => r.startsWith('mouseup') || r.startsWith('pointerup')), 'swallowed: neither release reaches the document').toEqual([]);
        expect(fx, 'no paste').toEqual(NO_EFFECTS);
        expect([o.answer(), clicks()], closes ? 'the primary press closed it; nothing else acts' : 'nothing answers').toEqual([closes ? kind.cancel : undefined, 0]);
      });
    }

    if (!closes) {
      it(`${kind.name}: the middle and the primary button pressed on its backdrop and held, Escape answering it meanwhile; the primary released on the page, a tick, then the middle there: both releases swallowed — its window listeners stay until the last press it holds has ended, not the first`, async () => {
        const { pg, o } = opened(kind);
        const reached = reachingDocument();
        const first = await play(o, pg.editor, [down(1), down(0), ESC, up(0)]);
        await flush();
        expect([o.up(), o.answer()], 'setup: Escape answered it').toEqual([false, kind.cancel]);
        const second = await play(o, pg.editor, [up(1)]);
        await flush();
        expect([...first.log, ...second.log].map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual([
          'mousedown to backdrop: prevented', 'mousedown to backdrop: prevented', 'escape to the keyboard: not prevented', 'mouseup to under: prevented', 'mouseup to under: prevented',
        ]);
        expect(reached.filter((r) => /^(mouseup|pointerup|click|auxclick)\(/.test(r)), 'swallowed: neither release, nor a click, reaches the document').toEqual([]);
        expect([first.fx, second.fx], 'no paste').toEqual([NO_EFFECTS, NO_EFFECTS]);
      });
    }
  }

  // The palette's whole press is held the same way: the second press of the primary double-click that closed it, swallowed
  // whole, with another button pressed on a toolbar button on the page while it is held, released there in either order.
  const OTHERS = SPLITS(false).filter((x) => x.button !== 0);
  it.each(OTHERS.map((x): [string, Split] => [x.name, x]))('the palette closed by a primary press outside; the second press of that double-click (detail 2), swallowed whole; %s pressed on a toolbar button on the page while it is held, released in either order: the second press\'s release and its click are swallowed, so the toolbar button gets no click; the other press is the page\'s', async (_name, x) => {
    for (const crossed of [true, false]) {
      fresh();
      const { pg, o } = opened(PALETTE);
      const first = await play(o, pg.button, click(1, { t: 1000 }));
      expect(first.log[0].upAfter, 'setup: the first press closes it').toBe(false);
      await flush();
      const reached = reachingDocument();
      const clicks = clicksOn(pg.button);
      const second = (s: Step, t: number): Step => ({ ...s, detail: 2, t });
      const other = (ss: Step[], t: number): Step[] => ss.map((s) => ({ ...s, t }));
      const steps = [second(down(0), 1200), ...other(x.before, 1300), ...(crossed ? [second(up(0), 1400), ...other(x.after, 1500)] : [...other(x.after, 1400), second(up(0), 1500)])];
      const { log, along } = await play(o, pg.button, steps);
      await flush();
      const order = crossed ? 'the second press released first' : 'the other press released first';
      expect(log.map((l, i) => `${steps[i].type}(${steps[i].button}): ${l.prevented ? 'prevented' : 'not prevented'}`), order).toEqual(
        steps.map((s) => `${s.type}(${s.button}): ${s.button === 0 ? 'prevented' : 'not prevented'}`),
      );
      expect(along.filter((a) => /click$/.test(a.type)).map((a) => `${a.type}: ${a.prevented ? 'prevented' : 'not prevented'}`), `${order}: the click of the first release after the other press's mousedown (its click count, so no dblclick)`).toEqual(crossed ? ['click: prevented'] : ['auxclick: not prevented']);
      expect(reached.filter((r) => r.endsWith('(0)')), `${order}: nothing of the second press reaches the document`).toEqual([]);
      expect(clicks(), `${order}: the toolbar button gets no click`).toBe(0);
    }
  });

  it('the palette: the middle button pressed on its backdrop and held, then a primary double-click there — the first press closes it, the second (detail 2) continues its click sequence and is swallowed whole —, then the middle released on the page: swallowed, no paste — each press is held apart, one swallowed whole too', async () => {
    const { pg, o } = opened(PALETTE);
    const reached = reachingDocument();
    const { fx, log } = await play(o, pg.editor, [down(1, false, { t: 900 }), ...click(1, { t: 1000 }), ...click(2, { t: 1200 }), up(1, false, { t: 1300 })]);
    await flush();
    expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual([
      'mousedown to backdrop: prevented', 'mousedown to backdrop: prevented', 'mouseup to under: prevented',
      'mousedown to under: prevented', 'mouseup to under: prevented', 'mouseup to under: prevented',
    ]);
    expect(reached.filter((r) => r.endsWith('(1)') && !r.startsWith('mousedown') && !r.startsWith('pointerdown')), 'swallowed: nothing of the middle release reaches the document').toEqual([]);
    expect(fx, 'no paste, no focus moved').toEqual(NO_EFFECTS);
    expect(o.answer(), 'the primary press closed it').toBe(PALETTE.cancel);
  });
});

// The chord round's review (r7check, 2026-12-20). Its first two blocks fail on the chord round's first take: a press held
// on the backdrop is ended by its own button's pointerdown too, as a page listener that default-prevents a pointerdown
// (the split gutter's) keeps the mousedown from coming; and the primary button's press is not ended by another press
// that says it is up, as on macOS MouseEvent.buttons is the system's state when the browser handles each event, so a
// quick roll from the primary button to another can say it is up while its release is still on its way. The rest pass on
// it too: they pin what nothing pinned (each kills a change of the code that the cases above let through).
bothWays('the chord round after its review (r7check): a press whose release never came, one still on its way, a keyboard click, and the palette under a chord', () => {
  /** A drag on the split gutter (src/app/layout.ts): it default-prevents its pointerdown, so Chromium sends no mousedown
   *  or mouseup for it — its pointer events and its click only. Returns how many pointerups the gutter got: the drag ends
   *  on one (with it the panes' `pointer-events: none`). */
  function gutterDrag(): number {
    const gutter = document.createElement('div');
    gutter.className = 'mdr-gutter';
    document.body.append(gutter);
    let ups = 0;
    gutter.addEventListener('pointerdown', (e) => e.preventDefault());
    gutter.addEventListener('pointerup', () => {
      ups++;
    });
    const p = (type: string, buttons: number): PointerEvent =>
      new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 400, clientY: 300 });
    gutter.dispatchEvent(p('pointerdown', 1));
    gutter.dispatchEvent(p('pointerup', 0));
    gutter.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 0, detail: 1, clientX: 400, clientY: 300 }));
    return ups;
  }
  /** The window listeners for presses a case added that are still there. */
  const leftListening = (): string[] => windowPress.filter((l) => !windowPressAtStart.includes(l)).map((l) => l.type);

  for (const chord of [true, false]) {
    for (const kind of KINDS) {
      const closes = kind.outside === 'closes';
      it(`${kind.name}: the primary button pressed on its backdrop${chord ? `, a secondary press ${closes ? 'on the page (the palette closed)' : 'in its box'} while it is held, whose native context menu takes both releases` : ', its release lost'}; ${closes ? '' : 'Escape; '}then a drag on the split gutter, whose pointerdown is default-prevented, so no mousedown comes: that pointerdown ends the press whose release never came, so the gutter gets its pointerup and the drag ends${closes ? '' : ', and the window listeners go'}`, async () => {
        platform.mac = true;
        const { pg, o } = opened(kind);
        const other = chord ? (closes ? [down(2), menu(2)] : onPart(partOf(kind, o, 'part'), [down(2), menu(2)])) : [];
        const { fx } = await play(o, pg.button, [down(0), ...other, lost(0), ...(chord ? [lost(2)] : [])]);
        if (o.up()) o.escape();
        await flush();
        expect([o.up(), closes ? fx.menus : 'its box\'s'], 'setup: it is gone; the secondary press opened a menu').toEqual([false, closes ? (chord ? 1 : 0) : 'its box\'s']);
        if (!closes) expect(leftListening().length, 'setup: the press keeps the window listeners').toBeGreaterThan(0);
        expect(gutterDrag(), 'the gutter gets its pointerup').toBe(1);
        if (!closes) expect(leftListening(), 'no window listener for presses is left').toEqual([]);
      });
    }
  }

  for (const kind of SHIELDS) {
    it(`${kind.name}: the middle button pressed on its backdrop, its release lost; Escape; then a drag on the split gutter, whose pointerdown says the middle button is up: that pointerdown ends the press, though no mousedown comes, and the window listeners go`, async () => {
      platform.mac = true;
      const { pg, o } = opened(kind);
      await play(o, pg.button, [down(1), lost(1)]);
      o.escape();
      await flush();
      expect([o.up(), leftListening().length > 0], 'setup: it is gone; the press keeps the window listeners').toEqual([false, true]);
      expect(gutterDrag(), 'the gutter gets its pointerup').toBe(1);
      expect(leftListening(), 'no window listener for presses is left').toEqual([]);
    });
  }

  for (const kind of KINDS) {
    const closes = kind.outside === 'closes';
    const label = closes ? '' : kind.name === '设置' ? '完成' : kind.name.startsWith('confirmDialog') ? '丢弃' : '不保存';
    it(`${kind.name}: the primary button pressed on its backdrop; a middle press on ${closes ? 'a toolbar button on the page (the palette closed)' : `its ${label} button`} whose mousedown already says the primary button is up, its release still on its way (a quick roll from one button to the other, on macOS); then that release there, and the middle's: the primary release and its click — to what the middle press hit — are swallowed, so nothing acts`, async () => {
      platform.mac = true;
      const { pg, o } = opened(kind);
      const clicks = clicksOn(pg.button);
      const el = closes ? null : [...o.backdrop.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label)!;
      const rest: Step[] = [down(1), up(0), up(1)];
      const { fx, log, along } = await play(o, pg.button, [down(0), lost(0), ...(el ? onPart(el, rest) : rest)]);
      await flush();
      const to = closes ? 'under' : 'inside';
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual([
        'mousedown to backdrop: prevented', 'mouseup to lost: not prevented',
        `mousedown to ${to}: not prevented`, `mouseup to ${to}: prevented`, `mouseup to ${to}: not prevented`,
      ]);
      expect(along.filter((a) => a.type === 'click').map((a) => `${a.to}: ${a.prevented ? 'prevented' : 'not prevented'}`), 'the primary release\'s click').toEqual([`${to}: prevented`]);
      expect([o.answer(), clicks()], 'nothing acts').toEqual(closes ? [kind.cancel, 0] : [undefined, 0]);
      expect(fx, 'the middle press is the page\'s (the palette) or the box\'s').toEqual(closes ? { ...NO_EFFECTS, focusedUnder: 1, pastes: 1 } : NO_EFFECTS);
    });
  }

  for (const kind of KINDS) {
    const closes = kind.outside === 'closes';
    it(`${kind.name}: the primary button held on its backdrop; Space on ${closes ? 'a toolbar button on the page (the palette closed)' : 'its own button'} — a click that no press sent (detail 0): not swallowed, it acts; the held press's release is still swallowed`, async () => {
      const { pg, o } = opened(kind);
      const clicks = clicksOn(pg.button);
      await play(o, pg.editor, [down(0)]);
      const space = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, button: 0, detail: 0 });
      (closes ? pg.button : o.ownButton!()).dispatchEvent(space);
      await flush();
      expect(space.defaultPrevented, 'the keyboard\'s click is not swallowed').toBe(false);
      expect(closes ? clicks() : o.answer(), 'it acts').toEqual(closes ? 1 : kind.cancel);
      const { log } = await play(o, pg.editor, [up(0)]);
      await flush();
      expect(log.map((l) => l.prevented), 'the held press\'s release').toEqual([true]);
    });
  }

  for (const kind of KINDS) {
    it(`${kind.name}: the back button pressed on its backdrop, a middle press in its box while it is held, the back release lost (outside the window, macOS), the middle released in the box: that release's pointerup is the middle press's own, not stopped`, async () => {
      platform.mac = true;
      const { pg, o } = opened(kind);
      const reached = reachingDocument();
      const part = partOf(kind, o, 'part');
      const { along } = await play(o, pg.button, [down(3), ...onPart(part, [down(1)]), lost(3), ...onPart(part, [up(1)])]);
      await flush();
      expect(along.map((a) => a.type), 'setup: the middle release sends a pointerup (no button is left down)').toContain('pointerup');
      expect(reached.filter((r) => r === 'pointerup(1)'), 'its pointerup reaches the document').toEqual(['pointerup(1)']);
      // A back press on the page ends the back press, and its memory.
      if (o.up()) o.escape();
      await flush();
      await play(o, pg.button, [down(3), up(3)]);
      await flush();
    });
  }

  for (const kind of KINDS) {
    it(`${kind.name}: the middle button pressed on its backdrop, a back press in its box while it is held, the middle release lost; a primary click in the box, the back button still held, whose mousedown says the middle button is up: that ends the middle press, though another button is down, so a lone middle release there later is the box's`, async () => {
      const { pg, o } = opened(kind);
      const reached = reachingDocument();
      const part = partOf(kind, o, 'part');
      await play(o, pg.editor, [down(1), ...onPart(part, [down(3)]), lost(1), ...onPart(part, [down(0), up(0), up(1), up(3)])]);
      await flush();
      expect(reached.filter((r) => r === 'mouseup(1)'), 'the lone middle release reaches the document').toEqual(['mouseup(1)']);
    });
  }

  it('the palette: the primary button held in its box, a middle press on its backdrop, the primary released in the box, then the middle released on the backdrop: the palette closes on that release, as on its own', async () => {
    const { pg, o } = opened(PALETTE);
    const { log } = await play(o, pg.editor, [...onPart(o.inside, [down(0)]), down(1), ...onPart(o.inside, [up(0)]), up(1)]);
    await flush();
    expect(log.map((l) => `${l.type} to ${l.to}: ${l.upAfter ? 'up' : 'closed'}`)).toEqual(['mousedown to inside: up', 'mousedown to backdrop: up', 'mouseup to inside: up', 'mouseup to backdrop: closed']);
  });

  it('the palette: the forward button held in its box, a middle press on its backdrop, the forward released on the backdrop: still up — only the middle press\'s own release acts —; then the middle released there: closed', async () => {
    const { pg, o } = opened(PALETTE);
    const { log } = await play(o, pg.editor, [...onPart(o.inside, [down(4)]), down(1), up(4), up(1)]);
    await flush();
    expect(log.map((l) => `${l.type} to ${l.to}: ${l.upAfter ? 'up' : 'closed'}`)).toEqual(['mousedown to inside: up', 'mousedown to backdrop: up', 'mouseup to backdrop: up', 'mouseup to backdrop: closed']);
  });

  it(`the palette closed by a primary click outside; a slow triple-click there (450 ms apart, each press within the double-click time, the third ${2 * 450} ms after the first): the third press's pointerdown is held back from the document as the second's is — each press is measured from the one before`, async () => {
    const { pg, o } = opened(PALETTE);
    await play(o, pg.button, click(1, { t: 1000 }));
    await flush();
    const reached = reachingDocument();
    await play(o, pg.button, [...click(2, { t: 1450 }), ...click(3, { t: 1900 })]);
    await flush();
    expect(reached.filter((r) => r.startsWith('pointerdown') || r.startsWith('mousedown'))).toEqual([]);
  });

  it('the palette closed by a ⌃-primary press outside (macOS: a context-menu press); the second ⌃-primary press there (detail 2), swallowed whole, its contextmenu included: no menu opens', async () => {
    platform.mac = true;
    const { pg, o } = opened(PALETTE);
    const first = await play(o, pg.editor, [down(0, true, { t: 1000 }), menu(0, true), up(0, true, { t: 1000 })]);
    expect(first.log[1].upAfter, 'setup: its contextmenu closes it').toBe(false);
    await flush();
    resetSeen();
    const second = await play(o, pg.editor, [down(0, true, { detail: 2, t: 1200 }), menu(0, true), up(0, true, { detail: 2, t: 1200 })]);
    await flush();
    expect(second.log.map((l) => l.prevented)).toEqual([true, true, true]);
    expect(second.fx).toEqual(NO_EFFECTS);
    expectPageUntouched('the second ⌃-primary press');
  });

  it('the palette closed by a primary click outside; the second press of that double-click goes down in the task of the first press\'s release (input queued while the page was busy): it is still swallowed whole after that task, its release and click too', async () => {
    const { pg, o } = opened(PALETTE);
    const clicks = clicksOn(pg.button);
    await play(o, pg.button, click(1, { t: 1000 }));
    const second = await play(o, pg.button, [down(0, false, { detail: 2, t: 1200 })]); // no flush between: one task
    await flush();
    const release = await play(o, pg.button, [up(0, false, { detail: 2, t: 1200 })]);
    await flush();
    expect([second.log[0].prevented, release.log[0].prevented, clicks()]).toEqual([true, true, 0]);
  });
});

// (Except the back and forward buttons since the in-box round: the blocks below.)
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

// ---------------------------------------------------------------- inside the box: the back and forward buttons go nowhere

// The in-box round (2026-12-20, CONTRACT §12.7): a back or forward press pressed inside an overlay's box — a
// question's, 设置's, the palette's, on any part of it — could move the focus (on a question's text to the question's
// box, on a button or a field to it) and took the web page back or forward on its release, unless it was released on
// the backdrop. Now its mousedown is default-prevented at the window, before any
// other listener (the focus stays), and so is its mouseup wherever it lands — inside the overlay, on a toast, outside
// the window, on the page once the overlay closed while the button was held — and that of a press that went down on the
// backdrop. Each overlay remembers its own presses until their release (a lost one until its button next goes down).
// Nothing else of it is touched: it is not stopped, its pointer events and auxclick go on, and it does not answer, close
// or act. Every other press inside the box is as before, a click on an item or a button acts as before, and a press
// that goes down once the overlay is gone is the page's.

/** What the box itself prevents of a press other than the back / forward buttons, as before the in-box round: the palette
 *  prevents a mousedown and a contextmenu anywhere in its box but its search field, so the field keeps the keyboard (fix
 *  round 4e); a question and 设置 prevent nothing — the press is the browser's. */
const boxPrevents = (kind: Kind, role: Role, type: string): boolean =>
  kind.outside === 'closes' && role !== 'field' && (type === 'mousedown' || type === 'contextmenu');
/** Whether an event of a press inside the box is default-prevented: a back or forward press's mousedown and mouseup (the
 *  in-box round), else what the box itself prevents. */
const preventedInside = (kind: Kind, role: Role, s: Step): boolean =>
  s.button === 3 || s.button === 4 ? s.type === 'mousedown' || s.type === 'mouseup' : boxPrevents(kind, role, s.type);
/** `steps`, each labelled with its type and button, and whether it was (or is to be) default-prevented. */
const labelled = (steps: Step[], prevented: (s: Step, i: number) => boolean): string[] =>
  steps.map((s, i) => `${s.type}(${s.button}${s.ctrl ? ', ⌃' : ''}): ${prevented(s, i) ? 'prevented' : 'not prevented'}`);

/** One press of each button in turn, in the platform's order: back, primary, secondary, ⌃ with the primary, middle,
 *  forward. */
const EACH_BUTTON = (mac: boolean): Step[] => [
  down(3), up(3),
  down(0), up(0),
  ...(mac ? [down(2), menu(2), up(2)] : [down(2), up(2), menu(2)]),
  ...(mac ? [down(0, true), menu(0, true), up(0, true)] : [down(0, true), up(0, true)]),
  down(1), up(1),
  down(4), up(4),
];
/** `steps`, sent to `el`, a part of the box (which must be in the document: play() would send them elsewhere). */
const onPart = (el: HTMLElement | null, steps: Step[]): Step[] => {
  if (!el?.isConnected) throw new Error(`setup: the part pressed is not in the document (${String(el)})`);
  return steps.map((s) => ({ ...s, at: 'inside' as const, el }));
};
/** The first part of `kind`'s box that does what `role` says. */
const partOf = (kind: Kind, o: Opened, role: Role): HTMLElement => kind.parts.find(([, , r]) => r === role)![1](o);

/** The events whose target is in the overlay that reach the document's bubble phase, by type: none was stopped on the way,
 *  the box's own listeners included. */
function heardAtDocument(): string[] {
  const heard: string[] = [];
  const rec = (e: Event): void => {
    const t = e.target as Element | null;
    if (t && t.nodeType === 1 && t.closest('.mdr-overlay')) heard.push(e.type);
  };
  const TYPES = [...RECORDED, 'pointermove']; // a chord's second button sends a pointermove
  for (const t of TYPES) document.addEventListener(t, rec);
  cleanups.push(() => {
    for (const t of TYPES) document.removeEventListener(t, rec);
  });
  return heard;
}

/** Each back or forward event of `steps` that went inside the box: whether it was default-prevented, and whether the focus
 *  moved during it (an unprevented mousedown moves it, as Chromium's does: only then, so the second half follows from the
 *  first and fails with it). */
const sidesInside = (steps: Array<Step | Act>, log: ReturnType<typeof play>['log']): string[] =>
  steps.flatMap((s, i) =>
    !isAct(s) && (s.button === 3 || s.button === 4) && log[i].to === 'inside'
      ? [`${s.type}(${s.button}): ${log[i].prevented ? 'prevented' : 'not prevented'}, ${log[i].moved ? 'the focus moved' : 'the focus stayed'}`]
      : [],
  );
/** What sidesInside() is to be since the in-box round: every one prevented, and none moves the focus. */
const goneNowhere = (steps: Array<Step | Act>, log: ReturnType<typeof play>['log']): string[] =>
  sidesInside(steps, log).map((l) => l.replace(/: .*$/, ': prevented, the focus stayed'));

/** A mousedown listener in the window's capture phase, added now — after the overlays already up, as the listeners of an
 *  overlay raised later are (r4check): how many mousedowns it has seen. A press that a window listener stops with
 *  stopImmediatePropagation never reaches it; one only default-prevented, or stopped with stopPropagation, does. */
function laterAtWindow(): () => number {
  let seenByIt = 0;
  const count = (): void => {
    seenByIt++;
  };
  window.addEventListener('mousedown', count, true);
  cleanups.push(() => window.removeEventListener('mousedown', count, true));
  return () => seenByIt;
}

/** Spies on the window's addEventListener / removeEventListener: `kept()` lists the press listeners added in its capture
 *  phase since (an overlay's) and not removed. `restore()` ends the spying. */
function windowPressListeners() {
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  const PRESS = new Set<string>(RECORDED);
  const capture = (opt: unknown): boolean => opt === true || (typeof opt === 'object' && opt !== null && !!(opt as AddEventListenerOptions).capture);
  const mine = () => add.mock.calls.filter(([type, , opt]) => PRESS.has(type) && capture(opt));
  const kept = () => mine().filter(([t, f]) => !remove.mock.calls.some(([rt, rf, ro]) => rt === t && rf === f && capture(ro)));
  return {
    mine,
    kept,
    restore: () => {
      add.mockRestore();
      remove.mockRestore();
    },
  };
}

for (const mac of [true, false]) {
  describe(`a press inside the box, ${mac ? 'on macOS' : 'off macOS (Windows / Linux)'} (CONTRACT §12.7, the in-box round): the back and forward buttons go nowhere; every other press is as before`, () => {
    for (const kind of KINDS) {
      describe(kind.name, () => {
        const passive = kind.parts.filter(([, , role]) => role !== 'acts');
        const acting = kind.parts.filter(([, , role]) => role === 'acts');

        it.each(passive)('%s: a press of each button in turn — back, primary, secondary, ⌃-primary, middle, forward: the back and forward presses have their mousedown and mouseup default-prevented, so the web page does not go back or forward, and do not move the keyboard; every other event is as before; none is stopped, nothing answers', async (_name, part, role) => {
          platform.mac = mac;
          const { pg, o, restore } = opened(kind);
          const heard = heardAtDocument();
          const steps = onPart(part(o), EACH_BUTTON(mac));
          const { fx, log, along } = await play(o, pg.editor, steps);
          await flush();
          expect(log.every((l) => l.to === 'inside'), `setup: every event goes to the part: ${JSON.stringify(log)}`).toBe(true);
          expect(labelled(steps, (_s, i) => log[i].prevented), 'back and forward: mousedown and mouseup prevented; the rest as before').toEqual(labelled(steps, (s) => preventedInside(kind, role, s)));
          expect(sidesInside(steps, log), 'the back and forward presses do not move the keyboard (the first, the back press, leaves it where it was at open)').toEqual(goneNowhere(steps, log));
          expect(fx, 'no back / forward navigation (and no default action outside the box)').toEqual(NO_EFFECTS);
          expect(along.filter((a) => a.prevented), 'nothing Chromium sends along (pointerdown, pointerup, click, auxclick) is prevented').toEqual([]);
          expect([...heard].sort(), 'every event of every press reaches the document: none is stopped').toEqual([...log.map((l) => l.type), ...along.map((a) => a.type)].sort());
          expect(log.every((l) => l.upAfter), 'it stays up').toBe(true);
          expect(o.answer(), 'nothing answers').toBeUndefined();
          expect(restore, 'no focus handed back').not.toHaveBeenCalled();
          expect(o.backdrop.contains(document.activeElement), 'the keyboard is still in the overlay, where the other presses put it').toBe(true);
          o.escape();
          await flush();
          expect(o.answer(), 'Escape then answers the cancel answer').toEqual(kind.cancel);
          expect(restore, 'answered once').toHaveBeenCalledTimes(1);
          expect(document.activeElement).toBe(pg.editor);
        });

        it.each(acting)('%s: a back press, then a forward press on it: both have their mousedown and mouseup default-prevented, so the web page does not go back or forward, and neither acts; a primary click on it then acts as before', async (_name, part) => {
          platform.mac = mac;
          const { pg, o, focused, restore } = opened(kind);
          const el = part(o);
          const sides = onPart(el, [down(3), up(3), down(4), up(4)]);
          const pressed = await play(o, pg.editor, sides);
          await flush();
          expect(labelled(sides, (_s, i) => pressed.log[i].prevented)).toEqual(labelled(sides, () => true));
          expect(pressed.fx, 'no back / forward navigation').toEqual(NO_EFFECTS);
          expect(pressed.along.filter((a) => a.prevented), 'nothing Chromium sends along is prevented').toEqual([]);
          expect(o.up(), 'neither acts: it stays up').toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(restore).not.toHaveBeenCalled();
          expect(document.activeElement).toBe(focused);
          const clicked = await play(o, pg.editor, onPart(el, click(1)));
          await flush();
          expect(clicked.log.map((l) => l.prevented), 'the primary press as before').toEqual([boxPrevents(kind, 'acts', 'mousedown'), false]);
          expect(clicked.along.find((a) => a.type === 'click')?.prevented, 'its click is not prevented').toBe(false);
          expect(o.answer(), 'and acts as before').toEqual(kind.outside === 'closes' ? 'ran edit.bold' : kind.cancel);
          expect(restore, 'the focus handed back once').toHaveBeenCalledTimes(1);
          expect(document.activeElement).toBe(pg.editor);
        });

        it.each(passive)('%s: a primary press held with a back and then a forward press while it is held (chords): only the back and forward presses\' mousedown and mouseup are default-prevented, and they do not move the keyboard; every other event is as before, and none is stopped', async (_name, part, role) => {
          platform.mac = mac;
          const { pg, o } = opened(kind);
          const heard = heardAtDocument();
          const steps = onPart(part(o), [down(0), down(3), up(3), down(4), up(4), up(0)]);
          const { fx, log, along } = await play(o, pg.editor, steps);
          await flush();
          expect(along.map((a) => a.type), 'setup: as Chromium sends a chord — a pointermove for the second button, and a click only for the inner presses').toEqual(['pointerdown', 'pointermove', 'pointermove', 'auxclick', 'pointermove', 'pointermove', 'auxclick', 'pointerup']);
          expect(labelled(steps, (_s, i) => log[i].prevented)).toEqual(labelled(steps, (s) => preventedInside(kind, role, s)));
          expect(sidesInside(steps, log), 'the back and forward presses do not move the keyboard').toEqual(goneNowhere(steps, log));
          expect(fx, 'no back / forward navigation').toEqual(NO_EFFECTS);
          expect(along.filter((a) => a.prevented), 'nothing Chromium sends along (pointer events, auxclick) is prevented').toEqual([]);
          expect([...heard].sort(), 'every event of every press reaches the document: none is stopped').toEqual([...log.map((l) => l.type), ...along.map((a) => a.type)].sort());
          expect(o.up()).toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(o.backdrop.contains(document.activeElement), 'the keyboard is still in the overlay, where the primary press put it').toBe(true);
        });
      });
    }
  });
}

// A crossed chord (the in-box round's r3check): the back button goes down in the box, then the primary button on the
// part that acts, and the back button comes up first. Chromium sends the back release's auxclick to that part and, its
// one mouse-down element cleared by that release, no click for the primary release (Blink's MouseEventManager): nothing
// acts, and the back press goes nowhere.
describe('a crossed chord in the box: the back press goes nowhere, and nothing acts (the in-box round)', () => {
  for (const kind of KINDS) {
    const acts = kind.outside === 'closes' ? 'an item (加粗)' : `its ${kind.name === '设置' ? '完成' : '取消'} button`;
    it(`${kind.name}: the back button down in its box, the primary button down on ${acts}, the back button up there, then the primary: the back press's mousedown and mouseup default-prevented, the keyboard not moved by them; the back release's auxclick, sent in the box, is not prevented, no click follows, nothing acts; the web page goes nowhere`, async () => {
      const { pg, o, restore } = opened(kind);
      const steps = [...onPart(o.inside, [down(3)]), ...onPart(partOf(kind, o, 'acts'), [down(0), up(3), up(0)])];
      const { fx, log, along } = await play(o, pg.editor, steps);
      await flush();
      expect(along.map((a) => `${a.type} to ${a.to}: ${a.prevented ? 'prevented' : 'not prevented'}`), 'as Chromium sends a crossed chord').toEqual([
        'pointerdown to inside: not prevented', 'pointermove to inside: not prevented', 'pointermove to inside: not prevented',
        'auxclick to inside: not prevented', 'pointerup to inside: not prevented',
      ]);
      expect(sidesInside(steps, log), 'the back press: prevented, and the keyboard does not move').toEqual(goneNowhere(steps, log));
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
      expect([o.up(), o.answer()], 'nothing acts: it stays up').toEqual([true, undefined]);
      expect(restore, 'no focus handed back').not.toHaveBeenCalled();
    });
  }
});

// Two chords that cross between the box and the backdrop (r4check): the back button goes down in the box, then another
// button on the backdrop, and the back button comes up first. The back press goes nowhere, and its release ends nothing
// of the other press, which stays the backdrop's (the outside-press round): a primary press closes the palette on its
// mousedown (a question and 设置: nothing) and its release is swallowed wherever it lands; a middle press would close the
// palette only on its own mouseup on the backdrop, so released in the box it answers nothing.
describe('a chord between the box and the backdrop: the back press goes nowhere, and the other press stays the backdrop\'s (the in-box round)', () => {
  for (const kind of KINDS) {
    const closes = kind.outside === 'closes';
    it(`${kind.name}: the back button down in its box, the primary button down on its backdrop, the back button up, then the primary in the box: every mousedown and mouseup default-prevented, so the web page goes nowhere; ${closes ? "the primary press closes it as Escape does, its release is swallowed on the page, and only the back release's mouseup (default-prevented, not stopped) and auxclick (left alone) reach the page" : 'it stays up, nothing answers and the keyboard stays where it was'}`, async () => {
      const { pg, o, focused, restore } = opened(kind);
      const steps = [...onPart(o.inside, [down(3)]), down(0), up(3), ...onPart(o.inside, [up(0)])];
      const { fx, log, along } = await play(o, pg.editor, steps);
      await flush();
      expect(along.map((a) => a.type), 'setup: as Chromium sends a crossed chord').toEqual(['pointerdown', 'pointermove', 'pointermove', 'auxclick', 'pointerup']);
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(
        closes
          ? ['mousedown to inside: prevented', 'mousedown to backdrop: prevented', 'mouseup to under: prevented', 'mouseup to under: prevented']
          : ['mousedown to inside: prevented', 'mousedown to backdrop: prevented', 'mouseup to backdrop: prevented', 'mouseup to inside: prevented'],
      );
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
      if (closes) {
        expect([o.up(), o.answer()], 'the primary press closes it').toEqual([false, 'closed']);
        expect([restore.mock.calls.length, document.activeElement], 'the focus handed back once, as Escape does').toEqual([1, pg.editor]);
        expect(seen.page, "of the page, only the back release's mouseup (default-prevented, not stopped) and auxclick (left alone) reach it: nothing of the primary press").toEqual(['mouseup@cm-content', 'auxclick@body']);
      } else {
        expect([o.up(), o.answer()], 'it stays up: nothing answers').toEqual([true, undefined]);
        expect(restore).not.toHaveBeenCalled();
        expect(document.activeElement, 'the keyboard stays where it was').toBe(focused);
      }
    });

    it(`${kind.name}: the back button down in its box, the middle button down on its backdrop, the back button up there, then the middle in the box: every mousedown and mouseup default-prevented, so the web page goes nowhere; it stays up and nothing answers (${closes ? 'the middle press would close it only on its own mouseup on the backdrop' : 'a press outside does nothing'}), and the keyboard stays where it was`, async () => {
      const { pg, o, focused, restore } = opened(kind);
      const steps = [...onPart(o.inside, [down(3)]), down(1), up(3), ...onPart(o.inside, [up(1)])];
      const { fx, log, along } = await play(o, pg.editor, steps);
      await flush();
      expect(along.map((a) => a.type), 'setup: as Chromium sends a crossed chord').toEqual(['pointerdown', 'pointermove', 'pointermove', 'auxclick', 'pointerup']);
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(['mousedown to inside: prevented', 'mousedown to backdrop: prevented', 'mouseup to backdrop: prevented', 'mouseup to inside: prevented']);
      expect(fx, 'no paste, and the web page goes nowhere').toEqual(NO_EFFECTS);
      expect([o.up(), o.answer()], 'it stays up: nothing answers').toEqual([true, undefined]);
      expect(restore).not.toHaveBeenCalled();
      expect(document.activeElement, 'the keyboard stays where it was').toBe(focused);
    });
  }
});

describe('the back and forward buttons go nowhere whatever the other listeners do (the in-box round): the overlay prevents them at the window, before any other listener, inside the box and on the backdrop', () => {
  for (const kind of KINDS) {
    it(`${kind.name}: a listener on the part pressed that stops the mousedown and mouseup at once, then one in the document's capture phase that stops them, then one in the window's capture phase, added after the overlay's, that stops them; and on the backdrop one in the document's capture phase, which keeps the press from the backdrop's own listener: every press is still default-prevented`, async () => {
      const { pg, o } = opened(kind);
      const el = kind.parts[0][1](o);
      const TYPES = ['mousedown', 'mouseup'];
      const stopHere = (e: Event): void => e.stopImmediatePropagation();
      for (const t of TYPES) el.addEventListener(t, stopHere);
      const atPart = await play(o, pg.editor, onPart(el, [down(3), up(3)]));
      for (const t of TYPES) el.removeEventListener(t, stopHere);
      const stopInOverlay = (e: Event): void => {
        if ((e.target as Element).closest?.('.mdr-overlay')) e.stopPropagation();
      };
      for (const t of TYPES) document.addEventListener(t, stopInOverlay, true);
      cleanups.push(() => {
        for (const t of TYPES) document.removeEventListener(t, stopInOverlay, true);
      });
      const atDocument = await play(o, pg.editor, onPart(el, [down(4), up(4)]));
      for (const t of TYPES) document.removeEventListener(t, stopInOverlay, true);
      // A listener in the window's capture phase that stops the event (stopPropagation: the window's other listeners
      // still get it) keeps it from the document, not from the overlay's own listener there.
      for (const t of TYPES) window.addEventListener(t, stopInOverlay, true);
      cleanups.push(() => {
        for (const t of TYPES) window.removeEventListener(t, stopInOverlay, true);
      });
      const atWindow = await play(o, pg.editor, onPart(el, [down(3), up(3)]));
      for (const t of TYPES) window.removeEventListener(t, stopInOverlay, true);
      // On the backdrop the overlay's own listener there (the outside-press round's) never gets a press stopped in the
      // document's capture phase; the one at the window does.
      for (const t of TYPES) document.addEventListener(t, stopInOverlay, true);
      const onBackdrop = await play(o, pg.editor, [down(4), up(4)]);
      for (const t of TYPES) document.removeEventListener(t, stopInOverlay, true);
      await flush();
      expect(atPart.log.map((l) => l.prevented), 'stopped at the part').toEqual([true, true]);
      expect(atDocument.log.map((l) => l.prevented), "stopped in the document's capture phase").toEqual([true, true]);
      expect(atWindow.log.map((l) => l.prevented), "stopped in the window's capture phase").toEqual([true, true]);
      expect(onBackdrop.log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`), "on the backdrop, stopped in the document's capture phase").toEqual(['mousedown to backdrop: prevented', 'mouseup to backdrop: prevented']);
      expect([atPart.fx, atDocument.fx, atWindow.fx, onBackdrop.fx], 'no back / forward navigation').toEqual([NO_EFFECTS, NO_EFFECTS, NO_EFFECTS, NO_EFFECTS]);
      expect(o.up()).toBe(true);
      expect(o.answer()).toBeUndefined();
    });
  }
});

describe('a back or forward press that goes down in the box goes nowhere wherever it is released, the overlay gone or not (the in-box round)', () => {
  for (const kind of KINDS) {
    const withToast = kind.name === '设置';
    it(`${kind.name}: released outside the window (as Chromium on Windows and Linux sends that mouseup, to <html>)${withToast ? ', or on a toast, which paints above the panel' : ''}: the release is default-prevented, so the web page goes nowhere; nothing answers, the keyboard stays`, async () => {
      const { pg, o, focused, restore } = opened(kind);
      const releases: Array<[string, HTMLElement]> = [['<html>', document.documentElement]];
      if (withToast) {
        const toast = document.createElement('div');
        toast.className = 'mdr-toast';
        pg.overlay.querySelector('.mdr-toasts')!.append(toast);
        releases.push(['a toast', toast]);
      }
      for (const [where, target] of releases) {
        for (const b of [3, 4]) {
          const { fx, log } = await play(o, pg.editor, [...onPart(o.inside, [down(b)]), up(b, false, { at: 'there', el: target })]);
          await flush();
          expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`), `button ${b}, released on ${where}`).toEqual(['mousedown to inside: prevented', 'mouseup to there: prevented']);
          expect(fx, `button ${b}, released on ${where}: the web page goes nowhere`).toEqual(NO_EFFECTS);
        }
      }
      expect(o.up(), 'it stays up').toBe(true);
      expect(o.answer()).toBeUndefined();
      expect(restore).not.toHaveBeenCalled();
      expect(document.activeElement, 'the keyboard stays where it was').toBe(focused);
    });

    const actsOn = kind.outside === 'closes' ? 'an item (加粗), which a click runs' : `its ${kind.name === '设置' ? '完成' : '取消'} button`;
    const acted = kind.outside === 'closes' ? 'ran edit.bold' : kind.cancel;
    const CLOSERS: Array<[string, (o: Opened) => Array<Step | Act>, unknown]> = [
      ['a back press in its box, Escape while it is held', (o) => [...onPart(o.inside, [down(3)]), ESC, up(3)], kind.cancel],
      [`a forward press on ${actsOn}, a primary click there while it is held`, (o) => [...onPart(partOf(kind, o, 'acts'), [down(4), ...click(1)]), up(4)], acted],
      ['a back press in its box held, a forward press there, then Escape', (o) => [...onPart(o.inside, [down(3), down(4), up(4)]), ESC, up(3)], kind.cancel],
      // Chrome on macOS loses a release outside the window: the same button then goes down in the box again.
      ['a back press in its box whose release never comes, then another back press there, Escape while it is held', (o) => [...onPart(o.inside, [down(3)]), ...onPart(o.inside, [down(3)]), ESC, up(3)], kind.cancel],
      // A press that goes down on the backdrop is in the overlay too: once the click's mousedown has ended what the
      // backdrop held of it (the outside-press round), only that memory keeps its release from going back or forward.
      [`a back press on its backdrop, outside the box, a primary click on ${actsOn} while it is held`, (o) => [down(3), ...onPart(partOf(kind, o, 'acts'), click(1)), up(3)], acted],
      [`a forward press on its backdrop, outside the box, a primary click on ${actsOn} while it is held`, (o) => [down(4), ...onPart(partOf(kind, o, 'acts'), click(1)), up(4)], acted],
    ];
    it.each(CLOSERS)(`${kind.name}: %s, the button released on the page: the release is default-prevented, so the web page goes nowhere; the next back press on the page is the page's`, async (_what, steps, answer) => {
      const { pg, o } = opened(kind);
      const played = steps(o);
      const { fx, log } = await play(o, pg.editor, played);
      await flush();
      const last = log[log.length - 1];
      expect([o.up(), last.to], 'setup: it is gone, and the release lands on the page').toEqual([false, 'under']);
      expect(o.answer(), 'it answers as before').toEqual(answer);
      expect(sidesInside(played, log), 'every back or forward event inside the box: prevented, and the keyboard does not move').toEqual(goneNowhere(played, log));
      expect(last.prevented, 'the release is default-prevented').toBe(true);
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
      const next = await play(o, pg.editor, [down(3), up(3)]);
      await flush();
      expect(next.log.map((l) => l.prevented), "the next back press, on the page: the page's").toEqual([false, false]);
      expect(next.fx).toEqual({ ...NO_EFFECTS, focusedUnder: 1, navigations: 1 });
    });

    it(`${kind.name}: a back press in its box whose release never comes, Escape while it is held: the next back press, on the page, is the page's`, async () => {
      const { pg, o } = opened(kind);
      await play(o, pg.editor, [...onPart(o.inside, [down(3)]), ESC]);
      await flush();
      expect(o.up(), 'setup: Escape answers or closes it').toBe(false);
      const next = await play(o, pg.editor, [down(3), up(3)]);
      await flush();
      expect(next.log.map((l) => l.prevented), "its mousedown and mouseup are the page's").toEqual([false, false]);
      expect(next.fx).toEqual({ ...NO_EFFECTS, focusedUnder: 1, navigations: 1 });
    });

    /** Takes `kind` down as the app does: a question and 设置 answered by Escape, the palette disposed (disposePalette). */
    const takeDown = (o: Opened): void => {
      if (kind.outside === 'nothing') {
        o.escape();
        expect(o.up(), 'setup: Escape answers it').toBe(false);
      } else fresh();
    };
    const takenDown = kind.outside === 'nothing' ? 'answered by Escape' : 'disposed (disposePalette)';
    const mouse = (type: string, button: number): boolean => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, button });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    };

    it(`${kind.name}: ${takenDown} while a back press begun in its box is held, its window listeners stay until that release, which goes nowhere, and then go`, async () => {
      const spy = windowPressListeners();
      try {
        const { pg, o } = opened(kind);
        expect(spy.mine().length, 'setup: it listens at the window').toBeGreaterThan(0);
        await play(o, pg.editor, onPart(o.inside, [down(3)]));
        takeDown(o);
        await flush();
        expect(spy.kept().length, 'while the back button is held, its listeners stay').toBeGreaterThan(0);
        expect(mouse('mouseup', 3), 'the release goes nowhere').toBe(true);
        await flush();
        expect(spy.kept(), 'then none is left').toEqual([]);
      } finally {
        spy.restore();
      }
    });

    it(`${kind.name}: ${takenDown} while a forward press begun in its box is held whose release never comes: its window listeners stay until the forward button next goes down — a primary click and a back press leave them, and are the page's — and that press, the page's, takes them`, async () => {
      const spy = windowPressListeners();
      try {
        const { pg, o } = opened(kind);
        await play(o, pg.editor, onPart(o.inside, [down(4)]));
        takeDown(o);
        await flush();
        const others = [mouse('mousedown', 0), mouse('mouseup', 0), mouse('mousedown', 3), mouse('mouseup', 3)];
        await flush();
        expect(others, "a primary click and a back press on the page: the page's").toEqual([false, false, false, false]);
        expect(spy.kept().length, 'they leave its listeners').toBeGreaterThan(0);
        expect(mouse('mousedown', 4), "the next forward press: the page's").toBe(false);
        expect(spy.kept(), 'and its mousedown takes them, before its mouseup').toEqual([]);
        expect(mouse('mouseup', 4), "its release: the page's").toBe(false);
      } finally {
        spy.restore();
      }
    });

    it(`${kind.name}: a back press pressed and released in its box, then ${takenDown}: every window listener goes at once, and a lone back release on the page later is the page's`, async () => {
      const spy = windowPressListeners();
      try {
        const { pg, o } = opened(kind);
        const inBox = await play(o, pg.editor, onPart(o.inside, [down(3), up(3)]));
        expect(inBox.log.map((l) => l.prevented), 'setup: it goes nowhere').toEqual([true, true]);
        takeDown(o);
        expect(spy.kept(), 'nothing of the released press is remembered: no listener is left, at once').toEqual([]);
        await flush();
        expect(mouse('mouseup', 3), "a lone back release on the page: the page's").toBe(false);
      } finally {
        spy.restore();
      }
    });
  }

  // In the app a question opens over the palette or 设置 when something asks before they close: a drop on an unsaved
  // document, or closing the window on the desktop.
  for (const under of [PALETTE, KINDS.find((k) => k.name === '设置')!]) {
    it(`each overlay keeps its own: ${under.name} up, a question raised over it, a back press in the question's box whose release never comes, Escape; a back press in the box of ${under.name}, released outside the window, then goes nowhere`, async () => {
      const { pg, o } = opened(under);
      const q = KINDS[0].open(pg);
      expect([q.up(), o.up()], `setup: the question is up over ${under.name}`).toEqual([true, true]);
      const asked = await play(q, pg.editor, [...onPart(q.inside, [down(3)]), ESC]);
      await flush();
      expect(asked.log[0].prevented, 'setup: the press in the question goes nowhere').toBe(true);
      expect([q.up(), q.answer(), o.up()], `setup: Escape answers the question; ${under.name} stays up`).toEqual([false, false, true]);
      const { fx, log } = await play(o, pg.editor, [...onPart(o.inside, [down(3)]), up(3, false, { at: 'there', el: document.documentElement })]);
      await flush();
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual(['mousedown to inside: prevented', 'mouseup to there: prevented']);
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
      expect(o.up()).toBe(true);
    });
  }

  // The palette swallows whole the next press of the click sequence whose first press closed it (the outside-press
  // round), at the window, before the listeners of every overlay opened after it. A question or 设置 raised in the
  // meantime under the pointer (by a key: ⌘O on an unsaved document, ⌘,) never sees a back or forward press that
  // continues the sequence there; the palette holds it until its release, a primary click meanwhile included (the chord
  // round: until then that click ended the swallow, and the release reached the page, default-prevented only by the
  // palette's memory of the press), and remembers it, so its release goes nowhere even once the swallow has ended
  // without it (its release lost). That the palette, not the box's own rule, takes the press: its mousedown never
  // reaches the document (`seen.list` counts only the primary press's), nor a window listener added after the
  // palette's, as the question's and 设置's own are (r4check: stopped at once, not only from the document).
  for (const kind of SHIELDS) {
    const own = kind.name === '设置' ? '完成' : '取消';
    const VARIANTS: Array<[string, (q: Opened) => Array<Step | Act>, boolean]> = [
      ['a primary click there while it is held, the release outside the window: it stays up', (q) => [...onPart(q.inside, [down(3, false, { detail: 2, t: 1200 }), ...click(1, { t: 1300 })]), up(3, false, { at: 'there', el: document.documentElement, detail: 2, t: 1400 })], true],
      [`a primary click on its ${own} button while it is held, which answers it, the release on the page`, (q) => [...onPart(q.inside, [down(3, false, { detail: 2, t: 1200 })]), ...onPart(q.ownButton!(), click(1, { t: 1300 })), up(3, false, { detail: 2, t: 1400 })], false],
    ];
    it.each(VARIANTS)(`the palette closed by a back press on its backdrop, then ${kind.name} raised at once under the pointer; the second back press of that double press (detail 2) in its box, which the palette swallows whole; %s: the release is swallowed and goes nowhere`, async (_what, steps, staysUp) => {
      const { pg, o } = opened(PALETTE);
      const first = await play(o, pg.editor, [down(3, false, { t: 1000 }), up(3, false, { t: 1000 })]);
      expect([first.log.map((l) => l.prevented), o.up()], 'setup: the back press on its backdrop closes the palette').toEqual([[true, true], false]);
      const q = kind.open(pg);
      const later = laterAtWindow();
      resetSeen();
      const played = steps(q);
      const { fx, log } = await play(q, pg.editor, played);
      await flush();
      expect(log[0].prevented, 'the second back press: prevented').toBe(true);
      expect(seen.list, "the second back press's mousedown never reaches the document: the palette stopped it at the window; the primary press's does").toBe(1);
      expect(later(), `nor a window listener added after the palette's, as ${kind.name}'s own are: only the primary press's mousedown`).toBe(1);
      expect([q.up(), q.answer()], staysUp ? 'it stays up' : 'the click answers it').toEqual(staysUp ? [true, undefined] : [false, kind.cancel]);
      const last = log[log.length - 1];
      expect([last.type, last.to, last.prevented], 'its release is default-prevented').toEqual(['mouseup', staysUp ? 'there' : 'under', true]);
      expect(seen.page.filter((p) => /^(pointerup|mouseup|auxclick)@/.test(p)), 'and swallowed: nothing of it reaches the page (the chord round: the primary click left the swallow alone)').toEqual([]);
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
    });

    // The third press of a triple press continues the sequence too.
    it(`the palette closed by a back press on its backdrop, then ${kind.name} raised at once under the pointer; the second and third back presses of that triple press (detail 2, 3) in its box, which the palette swallows whole, the second released there; a primary click there while the third is held, its release outside the window: it stays up, and the release is swallowed and goes nowhere`, async () => {
      const { pg, o } = opened(PALETTE);
      const first = await play(o, pg.editor, [down(3, false, { t: 1000 }), up(3, false, { t: 1000 })]);
      expect([first.log.map((l) => l.prevented), o.up()], 'setup: the back press on its backdrop closes the palette').toEqual([[true, true], false]);
      const q = kind.open(pg);
      const later = laterAtWindow();
      resetSeen();
      const { fx, log } = await play(q, pg.editor, [
        ...onPart(q.inside, [down(3, false, { detail: 2, t: 1200 }), up(3, false, { detail: 2, t: 1200 }), down(3, false, { detail: 3, t: 1400 }), ...click(1, { t: 1500 })]),
        up(3, false, { at: 'there', el: document.documentElement, detail: 3, t: 1600 }),
      ]);
      await flush();
      expect(log.map((l) => `${l.type} to ${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`)).toEqual([
        'mousedown to inside: prevented', 'mouseup to inside: prevented', 'mousedown to inside: prevented',
        'mousedown to inside: not prevented', 'mouseup to inside: not prevented', 'mouseup to there: prevented',
      ]);
      expect(seen.list, "the second and third back presses' mousedowns never reach the document; the primary press's does").toBe(1);
      expect(later(), `nor a window listener added after the palette's, as ${kind.name}'s own are: only the primary press's mousedown`).toBe(1);
      expect([q.up(), q.answer()], 'it stays up').toEqual([true, undefined]);
      expect(seen.page.filter((p) => /^(pointerup|mouseup|auxclick)@/.test(p)), 'the third press\'s release is swallowed: nothing of it reaches the page (the chord round)').toEqual([]);
      expect(fx, 'the web page goes nowhere').toEqual(NO_EFFECTS);
    });
  }
});

describe('a back or forward press that goes down once the overlay is gone is the page\'s (the in-box round)', () => {
  for (const kind of KINDS) {
    it(`${kind.name}: up, a back press in its box goes nowhere; ${kind.reopens ? 'closed by Escape, a lone back release on the page (its press went down elsewhere) is the page\'s, and a back and a forward press there go back and forward as before (its root and window listeners stay between uses); open again, a forward press in its box goes nowhere again' : 'answered by Escape, a lone back release on the page (its press went down elsewhere) is the page\'s, and a back and a forward press there go back and forward as before'}`, async () => {
      const { pg, o } = opened(kind);
      const inBox = await play(o, pg.editor, onPart(o.inside, [down(3), up(3)]));
      expect(inBox.log.map((l) => l.prevented), 'up: in its box').toEqual([true, true]);
      expect(inBox.fx).toEqual(NO_EFFECTS);
      o.escape();
      await flush();
      expect(o.up(), 'setup: Escape answers or closes it').toBe(false);
      const lone = await play(o, pg.editor, [up(3)]);
      expect(lone.log.map((l) => `${l.to}: ${l.prevented ? 'prevented' : 'not prevented'}`), 'nothing of the back press released in its box is remembered: a lone back release on the page is the page\'s').toEqual(['under: not prevented']);
      const onThePage = await play(o, pg.editor, [down(3), up(3), down(4), up(4)]);
      await flush();
      expect(onThePage.log.every((l) => l.to === 'under' && !l.prevented), `on the page: the browser's — ${JSON.stringify(onThePage.log)}`).toBe(true);
      expect(onThePage.fx, 'the page goes back, then forward; each mousedown focuses the editor under the pointer').toEqual({ ...NO_EFFECTS, focusedUnder: 2, navigations: 2 });
      if (kind.reopens) {
        o.reopen!();
        expect(o.up(), 'setup: open again').toBe(true);
        const again = await play(o, pg.editor, onPart(o.inside, [down(4), up(4)]));
        await flush();
        expect(again.log.map((l) => l.prevented), 'open again: in its box').toEqual([true, true]);
        expect(again.fx).toEqual(NO_EFFECTS);
        o.escape();
        await flush();
        expect(o.up()).toBe(false);
      }
    });
  }
});

describe('installBackdropShield and installBackdropPress (src/editor/overlayPress.ts, the in-box round): a back or forward press that goes down in the overlay goes nowhere wherever it is released, and so does one released there; until dispose(), and the release of such a press then held; inside the box no other button (on the backdrop every button, as before), and no press wholly outside the overlay', () => {
  const INSTALLS = [
    ['installBackdropShield', (bd: HTMLElement) => overlayPress.installBackdropShield(bd)],
    ['installBackdropPress', (bd: HTMLElement) => overlayPress.installBackdropPress(bd, () => {})],
  ] as Array<[string, (bd: HTMLElement) => overlayPress.BackdropPress]>;
  /** A backdrop with a box and a field in it, and an element outside the overlay. */
  function fixture() {
    const backdrop = document.createElement('div');
    const box = document.createElement('div');
    const field = document.createElement('input');
    box.append(field);
    backdrop.append(box);
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere, backdrop);
    return { backdrop, box, field, elsewhere };
  }
  /** Sends one event and returns whether it was default-prevented. `buttons`, the buttons held as it is sent
   *  (MouseEvent.buttons): by default a mousedown's own button only, and none for the other events — a press held from
   *  before is up, its release lost (the chord round reads that at a mousedown); pass them for a chord. `t`: its
   *  timeStamp (jsdom's own by default). */
  const send = (type: string, button: number, target: Element, detail = 1, more: { buttons?: number; t?: number } = {}): boolean => {
    const buttons = more.buttons ?? (type === 'mousedown' ? BUTTON_BITS[button] ?? 0 : 0);
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button, buttons, detail });
    if (more.t !== undefined) Object.defineProperty(e, 'timeStamp', { value: more.t });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const pressOn = (button: number, target: Element): boolean[] => [send('mousedown', button, target), send('mouseup', button, target)];

  it.each(INSTALLS)('%s', async (_name, install) => {
    const { backdrop, box, field, elsewhere } = fixture();
    const press = install(backdrop);
    cleanups.push(() => press.dispose());
    for (const [where, t] of [['the box', box], ['a field in it', field]] as Array<[string, Element]>) {
      for (const b of [3, 4]) expect(pressOn(b, t), `button ${b} on ${where}: mousedown and mouseup prevented`).toEqual([true, true]);
      for (const b of [0, 1, 2]) expect(pressOn(b, t), `button ${b} on ${where}: the browser's`).toEqual([false, false]);
    }
    for (const b of [3, 4]) {
      expect(pressOn(b, elsewhere), `button ${b} outside the overlay: the browser's`).toEqual([false, false]);
      expect([send('mousedown', b, box, 1, { t: 1000 }), send('mouseup', b, box, 1, { t: 1000 }), send('mousedown', b, box, 2, { t: 1200 }), send('mouseup', b, box, 2, { t: 1200 })], `button ${b}, a double press in the box: prevented`).toEqual([true, true, true, true]);
      expect([send('mousedown', b, box, 1, { t: 2000 }), send('mouseup', b, box, 1, { t: 2000 }), send('mousedown', b, box, 2, { t: 2200 }), send('mouseup', b, elsewhere, 2, { t: 2200 })], `button ${b}, a double press, its second press down in the box and up outside the overlay: all prevented`).toEqual([true, true, true, true]);
      expect([send('mousedown', b, box), send('mousedown', b, box), send('mouseup', b, elsewhere)], `button ${b} down in the box, its release lost, then down in the box again: both prevented, and its release outside goes nowhere`).toEqual([true, true, true]);
      expect([send('mousedown', b, box), send('mouseup', b, elsewhere)], `button ${b} down in the box, up outside the overlay: both prevented`).toEqual([true, true]);
      expect([send('mousedown', b, elsewhere), send('mouseup', b, box)], `button ${b} down outside the overlay, up in the box: the release prevented`).toEqual([false, true]);
      expect([send('mousedown', b, box), send('mousedown', b, elsewhere), send('mouseup', b, elsewhere)], `button ${b} down in the box, its release lost, then a press outside the overlay: that press is the browser's`).toEqual([true, false, false]);
      expect([send('mousedown', b, box), send('mousedown', 0, elsewhere, 1, { buttons: 1 | BUTTON_BITS[b] }), send('mouseup', 0, elsewhere, 1, { buttons: BUTTON_BITS[b] }), send('mouseup', b, elsewhere)], `button ${b} down in the box, a primary click outside while it is held, then its release outside: only that release prevented`).toEqual([true, false, false, true]);
      expect([send('mousedown', b, backdrop), send('mousedown', 0, box, 1, { buttons: 1 | BUTTON_BITS[b] }), send('mouseup', 0, box, 1, { buttons: BUTTON_BITS[b] }), send('mouseup', b, elsewhere)], `button ${b} down on the backdrop, a primary click in the box while it is held, then its release outside: only that press prevented`).toEqual([true, false, false, true]);
      expect([send('mousedown', b, backdrop), send('mousedown', 0, box), send('mouseup', 0, box), send('mouseup', b, elsewhere)], `button ${b} down on the backdrop, its release lost: a primary click in the box whose mousedown says it is up ends that press; then a lone release of it outside: default-prevented all the same, as the overlay remembers a back or forward press that went down in it`).toEqual([true, false, false, true]);
    }
    expect([send('mousedown', 3, box), send('mousedown', 4, box), send('mouseup', 4, elsewhere), send('mouseup', 3, elsewhere)], 'back held in the box, forward pressed there too, both released outside: every event prevented').toEqual([true, true, true, true]);
    expect([send('mousedown', 3, box), send('mousedown', 4, elsewhere), send('mouseup', 4, elsewhere), send('mouseup', 3, elsewhere)], 'back held in the box, a forward press outside the overlay: the forward press is the browser\'s, the back release goes nowhere').toEqual([true, false, false, true]);
    expect(send('mousedown', 4, field), 'setup: button 4 down in the box').toBe(true);
    press.dispose();
    expect(pressOn(3, box), 'disposed while button 4 is held: a back press in the box is the browser\'s').toEqual([false, false]);
    expect(pressOn(0, elsewhere), 'and a primary click outside').toEqual([false, false]);
    expect(send('mouseup', 4, elsewhere), 'and the release of button 4 still goes nowhere').toBe(true);
    await flush();
    for (const b of [3, 4]) expect(pressOn(b, box), `after dispose(), button ${b} in the box: the browser's`).toEqual([false, false]);
    for (const b of [3, 4]) expect(pressOn(b, elsewhere), `after dispose(), button ${b} outside the overlay: the browser's`).toEqual([false, false]);
  });

  it.each(INSTALLS)('%s: disposed while a middle press begun on the backdrop and a back press begun in the box are both held: once the middle press has ended, the window listeners stay and the back release still goes nowhere; then they go', async (_name, install) => {
    const spy = windowPressListeners();
    try {
      const { backdrop, box, elsewhere } = fixture();
      const press = install(backdrop);
      cleanups.push(() => press.dispose());
      expect(spy.mine().length, 'setup: it listens at the window').toBeGreaterThan(0);
      expect([send('mousedown', 3, box), send('mousedown', 1, backdrop)], 'setup: both go down, both prevented').toEqual([true, true]);
      press.dispose();
      expect(send('mouseup', 1, elsewhere), 'the middle release, swallowed (the outside-press round)').toBe(true);
      await flush(); // the middle press ends in the tick after its mouseup
      expect(spy.kept().length, 'the back press still held: the listeners stay').toBeGreaterThan(0);
      expect(send('mouseup', 3, elsewhere), 'the back release goes nowhere').toBe(true);
      await flush();
      expect(spy.kept(), 'then none is left').toEqual([]);
      expect(pressOn(3, elsewhere), 'and a back press outside the overlay is the browser\'s').toEqual([false, false]);
    } finally {
      spy.restore();
    }
  });

  it.each(INSTALLS)('%s: a back or forward press pressed and released in the box, then dispose(): every window listener goes at once, and a lone release of that button outside later is the browser\'s', (_name, install) => {
    for (const b of [3, 4]) {
      const spy = windowPressListeners();
      try {
        const { backdrop, box, elsewhere } = fixture();
        const press = install(backdrop);
        cleanups.push(() => press.dispose());
        expect(pressOn(b, box), `setup: button ${b} in the box goes nowhere`).toEqual([true, true]);
        press.dispose();
        expect(spy.kept(), `button ${b}: no listener is left`).toEqual([]);
        expect(send('mouseup', b, elsewhere), `button ${b}: a lone release outside, the browser's`).toBe(false);
      } finally {
        spy.restore();
      }
    }
  });

  it.each(INSTALLS)('%s: disposed while a middle press begun on the backdrop is held whose release never comes: a mousedown that says it is still held (MouseEvent.buttons, a chord) leaves the window listeners (the chord round); the next mousedown, of any button, that says it is up takes them, at that mousedown', (_name, install) => {
    const spy = windowPressListeners();
    try {
      const { backdrop, elsewhere } = fixture();
      const press = install(backdrop);
      cleanups.push(() => press.dispose());
      expect(send('mousedown', 1, backdrop), 'setup: a middle press on the backdrop').toBe(true);
      press.dispose();
      expect(spy.kept().length, 'while it is held, the listeners stay').toBeGreaterThan(0);
      expect([send('mousedown', 0, elsewhere, 1, { buttons: 1 | 4 }), send('mouseup', 0, elsewhere, 1, { buttons: 4 })], "a primary click outside while it is held: the browser's").toEqual([false, false]);
      expect(spy.kept().length, 'and it leaves the listeners: the middle press is still held').toBeGreaterThan(0);
      expect(send('mousedown', 0, elsewhere), "a primary press outside that says the middle button is up (its release lost): the browser's").toBe(false);
      expect(spy.kept(), 'and its mousedown takes them').toEqual([]);
      expect(send('mouseup', 0, elsewhere), "its release: the browser's").toBe(false);
    } finally {
      spy.restore();
    }
  });

  // The primary click in the second's box is a chord (MouseEvent.buttons says the swallowed press is held), which leaves
  // the swallow (the chord round): the release is swallowed. Or its mousedown says the button is up — the release was
  // lost —, which ends the swallow, and only the first's memory of the press keeps a lone release from going back.
  for (const [b, name] of [[3, 'back'], [4, 'forward']] as const) for (const lostRelease of [false, true]) {
    it(`installBackdropPress, then installBackdropShield, as the app installs the palette first: a ${name} press on the first backdrop closes it; the second press of that double press, in the box of the second, which the first swallows whole; ${lostRelease ? `its release lost, a primary click in that box, which says the ${name} button is up and so ends the swallow; a lone ${name} release outside then goes nowhere, default-prevented only: the first remembers the press` : 'a primary click in that box while it is held, which leaves the swallow (the chord round); the release outside is swallowed, and goes nowhere'}`, async () => {
      const palette = fixture();
      const question = fixture();
      let closed = 0;
      const first = overlayPress.installBackdropPress(palette.backdrop, () => {
        closed++;
        palette.backdrop.hidden = true;
      });
      const second = overlayPress.installBackdropShield(question.backdrop);
      cleanups.push(() => {
        first.dispose();
        second.dispose();
      });
      let reached = 0;
      const atDocument = (): void => {
        reached++;
      };
      document.addEventListener('mousedown', atDocument);
      cleanups.push(() => document.removeEventListener('mousedown', atDocument));
      let upReached = 0;
      const upAtDocument = (e: MouseEvent): void => {
        if (e.button === b) upReached++;
      };
      document.addEventListener('mouseup', upAtDocument, true);
      cleanups.push(() => document.removeEventListener('mouseup', upAtDocument, true));
      const later = laterAtWindow();
      expect([send('mousedown', b, palette.backdrop, 1, { t: 1000 }), send('mouseup', b, palette.backdrop, 1, { t: 1000 }), closed], `setup: a ${name} press on the first backdrop closes it`).toEqual([true, true, 1]);
      reached = 0;
      upReached = 0;
      const before = later();
      expect(send('mousedown', b, question.box, 2, { t: 1200 }), 'the second press of that double press, in the box of the second: prevented').toBe(true);
      expect([reached, later() - before], "swallowed by the first: stopped at the window at once, it reaches neither the document nor a window listener added after the first's, as the second's are").toEqual([0, 0]);
      const bit = BUTTON_BITS[b];
      expect([send('mousedown', 0, question.box, 1, { buttons: lostRelease ? 1 : 1 | bit, t: 1300 }), send('mouseup', 0, question.box, 1, { buttons: lostRelease ? 0 : bit, t: 1300 })], "a primary click in that box: the browser's").toEqual([false, false]);
      expect(send('mouseup', b, question.elsewhere, 2, { t: 1400 }), 'the release outside the overlays goes nowhere').toBe(true);
      expect(upReached, lostRelease ? 'default-prevented only: it reaches the document' : 'swallowed: stopped at the window, it never reaches the document').toBe(lostRelease ? 1 : 0);
      await flush(); // a press swallowed ends in the tick after its release
    });
  }

  // Only a back or forward press that the palette swallows is remembered: one of another button that it swallows whole (the
  // second press of a double-click) ends with its own events, and leaves nothing that would keep the window listeners.
  for (const [b, name] of [[0, 'primary'], [1, 'middle']] as const) {
    it(`installBackdropPress: a ${name} press on the backdrop closes it, then the second press of that double press, swallowed whole; disposed once it has ended: no window listener is left`, async () => {
      const spy = windowPressListeners();
      try {
        const { backdrop, elsewhere } = fixture();
        const press = overlayPress.installBackdropPress(backdrop, () => {
          backdrop.hidden = true;
        });
        cleanups.push(() => press.dispose());
        // The primary button acts on its mousedown; the middle on its mouseup, still on the backdrop.
        expect(send('mousedown', b, backdrop, 1, { t: 1000 }), `setup: a ${name} press on the backdrop`).toBe(true);
        send('mouseup', b, b === 0 ? elsewhere : backdrop, 1, { t: 1000 });
        // Its click or auxclick, to the common ancestor of its mousedown's and its mouseup's targets.
        send(b === 0 ? 'click' : 'auxclick', b, b === 0 ? document.body : backdrop, 1, { t: 1000 });
        expect(backdrop.hidden, 'setup: it closed').toBe(true);
        await flush();
        expect(send('mousedown', b, elsewhere, 2, { t: 1200 }), 'the second press of that double press: swallowed').toBe(true);
        expect(send('mouseup', b, elsewhere, 2, { t: 1200 }), 'its release too').toBe(true);
        await flush();
        press.dispose();
        expect(spy.kept(), 'no listener is left').toEqual([]);
      } finally {
        spy.restore();
      }
    });
  }
});
