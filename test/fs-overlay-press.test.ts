// @vitest-environment jsdom
// test/fs-overlay-press.test.ts — CONTRACT §12.7 (fix round 4e): a press on an overlay's backdrop, outside its box, answers
// or closes it as Escape does and leaves the keyboard where Escape leaves it, whichever mouse button is pressed. For a
// question (confirmDialog, chooseDialog), the command palette and 设置, on macOS and elsewhere (IS_MAC through a module
// mock), each press is played as Chromium sends it, every event hit-tested again (to the backdrop while it is up, else
// to the element under the pointer) and followed by the browser's default action unless it was prevented:
//   - mousedown: the focus goes to the element under the pointer, or to <body>;
//   - contextmenu: the word under the pointer is selected and its element focused (macOS), and a menu opens;
//   - mouseup: the back / forward buttons navigate; the middle button pastes the primary selection (Linux).
// The orders: a right press sends mousedown, contextmenu, mouseup on macOS and Linux, and mousedown, mouseup, contextmenu
// on Windows; a ⌃-left press on macOS sends mousedown, contextmenu, mouseup with ctrlKey and button 0 (measured in
// Chromium on this Mac), elsewhere it is a primary press; the other buttons send mousedown, mouseup. The press must act
// exactly once, on its event (the primary button's mousedown, a context-menu press's contextmenu, any other button's
// mouseup), every event it sends to the backdrop is default-prevented, none of the default actions above runs, and the
// focus ends where Escape leaves it. Until fix round 4e every press acted on its mousedown: the contextmenu then reached
// what lay under the pointer, and the back / forward buttons' mouseup navigated.
// A pending press (one whose acting event has not come yet) is dropped by the next mousedown in the overlay, when the
// palette closes or opens, and, if it waits for its contextmenu, by a contextmenu elsewhere (CONTRACT §12.7). Fix round
// 4f pins the last two, which no case caught (v4e:check's mutants MPa6 and MP11): for the palette, whose root stays in
// the document between uses, a middle or right press held while Escape closes it and ⌘⇧P opens it again; and a right
// press held in the Windows order while the keyboard's menu key sends a contextmenu to the focused element in the box.
// Fix round 4g pins the rest of the rule (v4f:check's mutants MX1, MX1b, MX2, MX3 and MX3b passed every case):
//   - the palette drops the press whatever closes it, not only Escape: Enter on an editor command (close(true)) or on a
//     global command, and ⌘, in its field (设置 opens, closing it first);
//   - a contextmenu elsewhere leaves a pending middle, back or forward press, which still answers on its own mouseup on
//     the backdrop;
//   - a right press inside the box drops a pending press, as a click there does;
//   - a mousedown on the backdrop while a press is pending drops it and is a press of its own (a left press acts at once).
// After fix round 4g's verifier (v4g:final's mutants Y1 and Y6 passed every case), the lead pinned two more: a back or
// forward press inside the box drops a pending press too, and a left press on the backdrop acts at once while a right
// press waits for its contextmenu (the Windows order).
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { opensContextMenu } from '../src/editor/overlayPress';
import { createCommandRegistry } from '../src/app/registry';
import { installShortcuts } from '../src/app/shortcuts';
import { matchShortcut } from '../src/shared/keys';
import type { ResolvedTheme, ThemeApi, ThemePref } from '../src/shared/types';
import type { TypographyApi, TypographyState } from '../src/app/typography';
import type { PaletteApi } from '../src/shared/types';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.body.replaceChildren();
  platform.mac = false;
});
const flush = () => new Promise((r) => setTimeout(r, 0));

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
  /** Opens it over `pg` with the keyboard in the editor. */
  open(pg: Page): Opened;
  /** Escape's answer. */
  cancel: unknown;
  /** Its backdrop stays in the document, hidden, between uses and is opened again (the palette); a question and 设置
   *  build a new one each time. */
  reopens?: boolean;
}

const question = (name: string, ask: (o: HTMLElement) => Promise<unknown>, cancel: unknown): Kind => ({
  name,
  cancel,
  open(pg) {
    let answered: { v: unknown } | null = null;
    void ask(pg.overlay).then((v) => {
      answered = { v };
    });
    const backdrop = pg.overlay.querySelector<HTMLElement>('.mdr-dialog-backdrop')!;
    return {
      backdrop,
      inside: backdrop.querySelector<HTMLElement>('.mdr-dialog__text')!,
      up: () => backdrop.isConnected,
      escape: () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
      answer: () => (answered ? answered.v : backdrop.isConnected ? undefined : 'pending'),
    };
  },
});

const KINDS: Kind[] = [
  question('confirmDialog (the discard question)', (o) => confirmDialog(o, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true }), false),
  question('chooseDialog (the desktop close question)', (o) => chooseDialog(o, {
    text: '「a.md」有未保存的更改。',
    choices: [{ id: 'discard', label: '不保存', kind: 'danger' }, { id: 'cancel', label: '取消' }, { id: 'save', label: '保存', kind: 'primary' }],
    defaultId: 'save',
    cancelId: 'cancel',
  }), 'cancel'),
  {
    name: 'the command palette',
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
        inside: root.querySelector<HTMLElement>('.mdr-palette__item')!,
        up: () => palette.isOpen(),
        escape: () => root.querySelector('.mdr-palette__input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
        answer: () => (palette.isOpen() ? undefined : ran.length ? `ran ${ran.join(',')}` : 'closed'),
        reopen: () => palette.open(),
        enter: (scope) => {
          input.value = scope === 'editor' ? 'edit.bold' : 'view.toggleTheme';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        },
        settings: () => input.dispatchEvent(modComma()),
        escapeSettings: () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
        settingsUp: () => settings.isOpen(),
        ran: () => ran,
      };
    },
  },
  {
    name: '设置',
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
        escape: () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
        answer: () => (panel.isOpen() ? undefined : 'closed'),
      };
    },
  },
];

// ---------------------------------------------------------------- Chromium's presses and default actions

type Ev = 'mousedown' | 'mouseup' | 'contextmenu';
/** One event of a press: its type, its button, and where it goes when that is not decided by hit testing (`inside`: a
 *  part of the box; `focus`: the element that has the focus, where the keyboard's menu key sends its contextmenu). */
interface Step { type: Ev; button: number; ctrl?: boolean; at?: 'inside' | 'focus' }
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

/**
 * Plays `steps` as Chromium would: each event goes to the backdrop while the overlay is up (hit testing; `at: 'inside'`
 * sends it to a part of the box instead, `at: 'focus'` to the focused element), else to `under` (the element under the
 * pointer: the find field, the editor, a toolbar button; null = nothing focusable, <body>). Returns, for each event,
 * where it went, whether it was prevented and whether the overlay was still up after it, plus the default actions that
 * ran outside the box.
 */
function play(o: Opened, under: HTMLElement | null, steps: Array<Step | Act>) {
  const fx: Effects = { focusedUnder: 0, menus: 0, navigations: 0, pastes: 0 };
  const log: Array<{ type: Ev | Act['type']; to: string; prevented: boolean; upAfter: boolean; settingsUpAfter?: boolean }> = [];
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
    const e = new MouseEvent(s.type, {
      bubbles: true,
      cancelable: true,
      button: s.button,
      buttons: s.type === 'mouseup' ? 0 : [1, 4, 2, 8, 16][s.button],
      ctrlKey: !!s.ctrl,
      detail: s.type === 'contextmenu' ? 0 : 1,
    });
    target.dispatchEvent(e);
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
  }
  return { fx, log };
}

const down = (button: number, ctrl = false): Step => ({ type: 'mousedown', button, ctrl });
const up = (button: number, ctrl = false): Step => ({ type: 'mouseup', button, ctrl });
const menu = (button: number, ctrl = false): Step => ({ type: 'contextmenu', button, ctrl });
const ESC: Act = { type: 'escape' };
const OPEN: Act = { type: 'open' };
const ENTER_EDITOR: Act = { type: 'enter', scope: 'editor' };
const ENTER_GLOBAL: Act = { type: 'enter', scope: 'global' };
const COMMA: Act = { type: 'settings' };
const ESC_SETTINGS: Act = { type: 'escape-settings' };

/** [press, its events, the event that must act] per platform. */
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

/** Opens `kind` with the keyboard in the editor, then answers it by Escape: where the focus ends, and the answer. */
async function byEscape(kind: Kind) {
  document.body.replaceChildren();
  const pg = page();
  pg.editor.focus();
  const o = kind.open(pg);
  expect(o.backdrop.contains(document.activeElement), `${kind.name}: the overlay has the focus`).toBe(true);
  o.escape();
  await flush();
  return { focus: document.activeElement, editor: pg.editor, answer: o.answer() };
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
  describe(`a press on the backdrop, outside the box, ${mac ? 'on macOS' : 'off macOS (Windows / Linux)'} (CONTRACT §12.7, fix round 4e)`, () => {
    for (const kind of KINDS) {
      describe(kind.name, () => {
        for (const [press, steps, acts] of PRESSES(mac)) {
          it.each(UNDER)(`${press}, %s: acts once, on its ${acts}, every event to the backdrop prevented, the focus where Escape leaves it`, async (_where, under) => {
            platform.mac = mac;
            const esc = await byEscape(kind);
            expect(esc.answer, 'Escape answers the cancel answer').toEqual(kind.cancel);
            expect(esc.focus, 'Escape gives the focus back to the editor').toBe(esc.editor);

            document.body.replaceChildren();
            const pg = page();
            pg.editor.focus();
            const o = kind.open(pg);
            const restore = vi.spyOn(pg.editor, 'focus');
            const { fx, log } = play(o, under(pg), steps);
            await flush();
            const acted = log.findIndex((l) => !l.upAfter);
            expect(acted, `the overlay goes away on its ${acts}: ${JSON.stringify(log)}`).toBe(steps.findIndex((s) => s.type === acts));
            expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
            expect(fx, 'no default action reached what lay under the pointer').toEqual({ focusedUnder: 0, menus: 0, navigations: 0, pastes: 0 });
            expect(o.answer(), 'the cancel answer').toEqual(kind.cancel);
            expect(restore, 'answered once: the focus handed back once').toHaveBeenCalledTimes(1);
            expect(document.activeElement, 'the focus ends where Escape leaves it').toBe(pg.editor);
          });
        }

        // A press that never gets its acting event leaves the overlay up; nothing answers on a later, unrelated event.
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
          const pg = page();
          pg.editor.focus();
          const o = kind.open(pg);
          const restore = vi.spyOn(pg.editor, 'focus');
          const { log } = play(o, pg.find, steps);
          await flush();
          expect(o.up(), JSON.stringify(log)).toBe(true);
          expect(o.answer()).toBeUndefined();
          expect(restore).not.toHaveBeenCalled();
          expect(log.filter((l) => l.to === 'backdrop' && l.type !== 'mouseup').every((l) => l.prevented), `a mousedown or contextmenu on the backdrop is always prevented: ${JSON.stringify(log)}`).toBe(true);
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
        it.each(ONCE)('%s: acts once, every event to the backdrop prevented, the focus where Escape leaves it', async (_what, steps, acts) => {
          platform.mac = mac;
          const pg = page();
          pg.editor.focus();
          const o = kind.open(pg);
          const restore = vi.spyOn(pg.editor, 'focus');
          const { fx, log } = play(o, pg.find, steps);
          await flush();
          expect(log.filter((l) => l.to === 'the focused element, outside the box'), 'setup: the overlay has the focus when the menu key is pressed').toEqual([]);
          expect(log.findIndex((l) => !l.upAfter), `the overlay goes away on event ${acts}: ${JSON.stringify(log)}`).toBe(acts);
          expect(log.filter((l) => l.to === 'backdrop').every((l) => l.prevented), `every event to the backdrop is prevented: ${JSON.stringify(log)}`).toBe(true);
          expect(fx, 'no default action reached what lay under the pointer').toEqual({ focusedUnder: 0, menus: 0, navigations: 0, pastes: 0 });
          expect(o.answer(), 'the cancel answer').toEqual(kind.cancel);
          expect(restore, 'answered once: the focus handed back once').toHaveBeenCalledTimes(1);
          expect(document.activeElement, 'the focus ends where Escape leaves it').toBe(pg.editor);
        });

        // Fix round 4f (v4e:check, mutant MPa6): a pending press is dropped when the palette closes or opens. Its root stays
        // in the document, hidden, between uses (a question and 设置 build a new backdrop each time), so a press it saw
        // begin before it closed could otherwise act on a release after it opens again. Keys are what close and reopen
        // it while a button is held: Escape, then ⌘⇧P. While it is closed, the press's events go to the page.
        if (kind.reopens) {
          const ACROSS: Array<[string, Array<Step | Act>]> = [
            ['a middle press on the backdrop, Escape while it is held, the palette opened again, then the release on the backdrop (no new mousedown)', [down(1), ESC, OPEN, up(1)]],
            ['a middle press on the backdrop, Escape while it is held, the release on the page; then a middle press on the page with the palette closed, the palette opened while it is held, and the release on the backdrop', [down(1), ESC, up(1), down(1), OPEN, up(1)]],
            ['a right press on the backdrop (Windows order), Escape while it is held, the palette opened again, then the press\'s mouseup and contextmenu on the backdrop', [down(2), ESC, OPEN, up(2), menu(2)]],
          ];
          it.each(ACROSS)('%s: no answer once it is open again; it keeps the keyboard, and Escape then closes it', async (_what, steps) => {
            platform.mac = mac;
            const pg = page();
            pg.editor.focus();
            const o = kind.open(pg);
            const { log } = play(o, pg.editor, steps);
            await flush();
            expect(log.find((l) => l.type === 'escape')?.upAfter, `setup: Escape closes it while the button is held: ${JSON.stringify(log)}`).toBe(false);
            const reopened = log.findIndex((l) => l.type === 'open');
            expect(log.slice(reopened).every((l) => l.upAfter), `nothing answers once it is open again: ${JSON.stringify(log)}`).toBe(true);
            expect(o.up()).toBe(true);
            expect(o.answer()).toBeUndefined();
            expect(o.backdrop.contains(document.activeElement), 'it keeps the keyboard').toBe(true);
            expect(log.filter((l) => l.to === 'backdrop' && l.type !== 'mouseup').every((l) => l.prevented), `a mousedown or contextmenu on the backdrop is always prevented: ${JSON.stringify(log)}`).toBe(true);
            o.escape();
            await flush();
            expect(o.answer()).toEqual(kind.cancel);
            expect(document.activeElement).toBe(pg.editor);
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
            expect(log.filter((l) => l.to === 'backdrop' && l.type !== 'mouseup').every((l) => l.prevented), `a mousedown or contextmenu on the backdrop is always prevented: ${JSON.stringify(log)}`).toBe(true);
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
