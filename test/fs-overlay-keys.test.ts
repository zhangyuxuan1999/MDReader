// @vitest-environment jsdom
// test/fs-overlay-keys.test.ts — CONTRACT §12.7 (fix round 4e): while a question or the palette is open the keyboard
// stays inside it, and whatever element has the focus, while a question, the palette or 设置 is open the topmost of them
// owns every key the app binds.
//   - A question: Tab / Shift-Tab cycle its buttons (from the box itself Tab goes to the first, Shift-Tab to the last).
//     Before, two Tabs reached <body> and a third the toolbar; ⌘B then bolded the document behind the question and
//     Enter on 新建 replaced it. ⌥Tab counts as Tab (Chromium on macOS moves the focus on it); ⌘Tab / ⌃Tab are left alone.
//   - The palette: Tab / Shift-Tab (⌥ or not) do nothing in the search field, and a press inside the box outside the
//     field (an item, the list, the padding) is default-prevented so the focus stays in the field; a click on an item
//     still runs it and hover still moves the selection. Before, Tab went to the list and then to <body>.
//   - src/app/shortcuts.ts: the topmost open overlay owns every key the app binds whatever the event's target, with the
//     same consuming rule as for a target inside it (consumed, never run; ⌘, in the palette opens 设置; undo / redo in a
//     text field stay the field's; keys the app does not bind stay unconsumed). Before, only a key whose target was
//     inside the overlay: with the focus on <body> ⌘B, ⌘= and ⌘O acted behind it.
// jsdom moves no focus on Tab or on mousedown by itself, so "the browser's own Tab" is whatever is not prevented, and IS_MAC
// is false here (Mod = Ctrl).
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/typography', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/typography')>()),
  isFontAvailable: vi.fn(() => true), // no canvas in jsdom
}));

import { chooseDialog, confirmDialog } from '../src/app/dialogs';
import { createPalette, disposePalette } from '../src/editor/palette';
import { createSettingsPanel } from '../src/app/settingsPanel';
import { createCommandRegistry } from '../src/app/registry';
import { installShortcuts } from '../src/app/shortcuts';
import { IS_MAC } from '../src/shared/keys';
import type { ResolvedTheme, ThemeApi, ThemePref } from '../src/shared/types';
import type { TypographyApi, TypographyState } from '../src/app/typography';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.body.replaceChildren();
});
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A keydown at `target`, bubbling, as the browser sends it; Mod = the platform modifier. */
function key(target: EventTarget, k: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: k,
    code: k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : undefined,
    metaKey: !!mods.mod && IS_MAC,
    ctrlKey: !!mods.mod && !IS_MAC,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(e);
  return e;
}
const tab = (shift = false): KeyboardEvent => key(document.activeElement ?? document.body, 'Tab', { shift });
/** A Tab keydown at the focused element with exactly these modifier flags (⌘ and ⌃ apart, whatever the platform). */
function modTab(init: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e;
}
/** Tab with ⌘ or ⌃ (Shift or not): Chromium moves no focus on them, so the traps leave them alone. */
const CMD_CTRL_TABS = [{ metaKey: true }, { ctrlKey: true }, { metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }];
const press = (el: Element, type: 'mousedown' | 'contextmenu' | 'mouseup' | 'click', button = 0): MouseEvent => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button });
  el.dispatchEvent(e);
  return e;
};

function page() {
  const editor = document.createElement('div');
  editor.className = 'cm-editor';
  const content = document.createElement('div');
  content.className = 'cm-content';
  content.tabIndex = -1; // jsdom cannot focus a contenteditable
  editor.append(content);
  const newBtn = document.createElement('button');
  newBtn.textContent = '新建';
  const overlay = document.createElement('div');
  overlay.className = 'mdr-overlay';
  document.body.append(newBtn, editor, overlay);
  content.focus();
  return { content, newBtn, overlay };
}

const DISCARD = { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true };
const CLOSE = {
  text: '「a.md」有未保存的更改。',
  choices: [{ id: 'discard', label: '不保存', kind: 'danger' as const }, { id: 'cancel', label: '取消' }, { id: 'save', label: '保存', kind: 'primary' as const }],
  defaultId: 'save',
  cancelId: 'cancel',
};
const label = (el: Element | null): string => (el === document.body ? '<body>' : el?.classList.contains('mdr-dialog') ? '<box>' : el?.textContent ?? String(el));

describe('a question: Tab / Shift-Tab cycle its buttons', () => {
  const CASES: Array<[string, (o: HTMLElement) => Promise<unknown>, string, string[]]> = [
    // [question, ask, focused on open, buttons in DOM order]
    ['the discard question (confirmDialog, danger: 取消 focused)', (o) => confirmDialog(o, DISCARD), '取消', ['取消', '丢弃']],
    ['a plain confirmDialog (the confirm button focused)', (o) => confirmDialog(o, { text: '继续？', ok: '继续' }), '继续', ['取消', '继续']],
    ['the desktop close question (chooseDialog: 保存 focused)', (o) => chooseDialog(o, CLOSE), '保存', ['不保存', '取消', '保存']],
  ];
  it.each(CASES)('%s: Tab ×1..4 and Shift-Tab ×1..4 stay on its buttons, round, every Tab prevented', async (_name, ask, first, order) => {
    for (const shift of [false, true]) {
      const pg = page();
      void ask(pg.overlay);
      expect(label(document.activeElement)).toBe(first);
      const seen: string[] = [];
      for (let i = 0; i < 4; i++) {
        const e = tab(shift);
        expect(e.defaultPrevented, `Tab #${i + 1} (shift ${shift}) prevented`).toBe(true);
        seen.push(label(document.activeElement));
      }
      const start = order.indexOf(first);
      const step = shift ? -1 : 1;
      expect(seen).toEqual([1, 2, 3, 4].map((n) => order[(((start + step * n) % order.length) + order.length) % order.length]));
      // Nothing behind it took the keyboard, and the question is still up.
      expect(pg.overlay.querySelector('.mdr-dialog')).not.toBeNull();
      document.body.replaceChildren();
    }
  });

  it.each(CASES)('%s: from the box itself (a click on its text focuses it) Tab goes to the first button, Shift-Tab to the last', async (_name, ask, _first, order) => {
    for (const shift of [false, true]) {
      const pg = page();
      void ask(pg.overlay);
      const box = pg.overlay.querySelector<HTMLElement>('.mdr-dialog')!;
      box.focus();
      expect(document.activeElement).toBe(box);
      expect(tab(shift).defaultPrevented).toBe(true);
      expect(label(document.activeElement)).toBe(shift ? order[order.length - 1] : order[0]);
      document.body.replaceChildren();
    }
  });

  it('⌥Tab / ⇧⌥Tab cycle like Tab / Shift-Tab (Chromium on macOS moves the focus on them, links included); Tab with ⌘ or ⌃ is left alone; Enter / Escape keep their meaning after Tabs', async () => {
    const pg = page();
    let answer: unknown = 'pending';
    void confirmDialog(pg.overlay, DISCARD).then((v) => {
      answer = v;
    });
    const box = pg.overlay.querySelector('.mdr-dialog')!;
    for (const init of CMD_CTRL_TABS) {
      expect(modTab(init).defaultPrevented, JSON.stringify(init)).toBe(false);
      expect(label(document.activeElement)).toBe('取消');
    }
    for (const [init, to] of [[{ altKey: true }, '丢弃'], [{ altKey: true }, '取消'], [{ altKey: true, shiftKey: true }, '丢弃'], [{ altKey: true, shiftKey: true }, '取消']] as const) {
      expect(modTab(init).defaultPrevented, JSON.stringify(init)).toBe(true);
      expect(label(document.activeElement), JSON.stringify(init)).toBe(to);
    }
    tab(); // 取消 → 丢弃
    expect(label(document.activeElement)).toBe('丢弃');
    key(document.activeElement!, 'Escape');
    await flush();
    expect(answer).toBe(false);
    expect(box.isConnected).toBe(false);
    expect(document.activeElement).toBe(pg.content);
    // Enter on the button Tab reached answers it.
    void confirmDialog(pg.overlay, DISCARD).then((v) => {
      answer = v;
    });
    tab();
    key(document.activeElement!, 'Enter');
    await flush();
    expect(answer).toBe(true);
    void chooseDialog(pg.overlay, CLOSE).then((v) => {
      answer = v;
    });
    tab(); // 保存 → 不保存
    tab(); // → 取消
    key(document.activeElement!, 'Enter');
    await flush();
    expect(answer).toBe('cancel');
  });
});

describe('the palette: the keyboard stays in the search field', () => {
  function setup() {
    const pg = page();
    const registry = createCommandRegistry();
    const ran: string[] = [];
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: () => { ran.push('edit.bold'); } });
    registry.register({ id: 'edit.italic', title: '斜体', shortcut: 'Mod-i', scope: 'editor', run: () => { ran.push('edit.italic'); } });
    registry.register({ id: 'view.toggleTheme', title: '切换主题', scope: 'global', run: () => { ran.push('view.toggleTheme'); } });
    const palette = createPalette(pg.overlay, registry);
    cleanups.push(() => disposePalette(palette));
    palette.open();
    const root = pg.overlay.querySelector<HTMLElement>('.mdr-palette')!;
    const input = root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
    const list = root.querySelector<HTMLElement>('.mdr-palette__list')!;
    const box = root.querySelector<HTMLElement>('.mdr-palette__box')!;
    const items = () => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item')];
    return { ...pg, palette, root, input, list, box, items, ran };
  }

  it('Tab ×1..4 and Shift-Tab ×1..4 in the field: prevented, the focus stays in the field, the selection does not move', () => {
    const p = setup();
    for (const shift of [false, true]) {
      for (let i = 0; i < 4; i++) {
        const e = tab(shift);
        expect(e.defaultPrevented, `Tab #${i + 1} (shift ${shift})`).toBe(true);
        expect(document.activeElement).toBe(p.input);
      }
    }
    expect(p.items().findIndex((li) => li.classList.contains('is-active'))).toBe(0);
    expect(p.palette.isOpen()).toBe(true);
  });

  it('⌥Tab / ⇧⌥Tab are prevented like Tab (Chromium on macOS moves the focus on them); Tab with ⌘ or ⌃, or during IME composition, is left alone', () => {
    const p = setup();
    for (const init of [{ altKey: true }, { altKey: true, shiftKey: true }]) {
      expect(modTab(init).defaultPrevented, JSON.stringify(init)).toBe(true);
      expect(document.activeElement).toBe(p.input);
    }
    for (const init of CMD_CTRL_TABS) expect(modTab(init).defaultPrevented, JSON.stringify(init)).toBe(false);
    const ime = new KeyboardEvent('keydown', { key: 'Tab', isComposing: true, bubbles: true, cancelable: true });
    p.input.dispatchEvent(ime);
    expect(ime.defaultPrevented).toBe(false);
    expect(p.palette.isOpen()).toBe(true);
  });

  it('a press inside the box outside the field (an item, its label, the list, the box) is prevented; in the field it is not', () => {
    const p = setup();
    const item = p.items()[1];
    for (const el of [item, item.firstElementChild ?? item, p.list, p.box]) {
      for (const type of ['mousedown', 'contextmenu'] as const) {
        for (const button of type === 'mousedown' ? [0, 1, 2] : [0, 2]) {
          expect(press(el, type, button).defaultPrevented, `${type}/${button} on ${el.className}`).toBe(true);
        }
      }
    }
    for (const type of ['mousedown', 'contextmenu'] as const) expect(press(p.input, type).defaultPrevented, `${type} on the field`).toBe(false);
    expect(document.activeElement).toBe(p.input);
    expect(p.palette.isOpen()).toBe(true);
    expect(p.ran).toEqual([]);
  });

  it('a click on an item still runs it (and closes the palette); the pointer moving over the list still moves the selection', () => {
    const p = setup();
    for (const screenY of [200, 201]) p.items()[2].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, screenY }));
    expect(p.items().findIndex((li) => li.classList.contains('is-active'))).toBe(2);
    const item = p.items()[1];
    press(item, 'mousedown');
    press(item, 'mouseup');
    press(item, 'click');
    expect(p.ran).toEqual(['edit.italic']);
    expect(p.palette.isOpen()).toBe(false);
    // An editor command chosen in the palette: the editor gets the keyboard back.
    expect(document.activeElement).toBe(p.content);
  });
});

// ---------------------------------------------------------------- src/app/shortcuts.ts

function fakeTheme(): ThemeApi {
  let pref: ThemePref = 'system';
  return { get: () => pref, set: (v: ThemePref) => { pref = v; }, resolved: (): ResolvedTheme => 'light', onChange: () => () => {} };
}
function fakeTypography(): TypographyApi {
  const s: TypographyState = { prefs: { fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' }, offset: 0, size: 16 };
  return { state: () => s, step: () => {}, resetWindow: () => {}, setPrefs: () => {}, resetPrefs: () => {}, onChange: () => () => {}, setHooks: () => {}, dispose: () => {} };
}

describe('src/app/shortcuts.ts: the topmost open overlay owns every key the app binds, wherever the focus is', () => {
  function setup() {
    const pg = page();
    const registry = createCommandRegistry();
    const log: string[] = [];
    const run = (id: string) => () => { log.push(`run:${id}`); };
    registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run: run('file.save') });
    registry.register({ id: 'file.open', title: '打开', shortcut: 'Mod-o', scope: 'global', run: run('file.open') });
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run: run('file.new') }); // no shortcut: the desktop ⌘N is the menu's
    registry.register({ id: 'view.fontLarger', title: '增大字号', shortcut: 'Mod-=', scope: 'global', run: run('view.fontLarger') });
    registry.register({ id: 'view.settings', title: '设置', shortcut: 'Mod-,', scope: 'global', run: run('view.settings') });
    registry.register({ id: 'view.cycleMode', title: '切换模式', shortcut: 'Mod-/', scope: 'global', run: run('view.cycleMode') });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: run('edit.bold') });
    cleanups.push(installShortcuts(registry, window, {
      editorCommand: (id) => { log.push(`editorCommand:${id}`); },
      history: (redo) => { log.push(redo ? 'history:redo' : 'history:undo'); },
    }));
    const palette = createPalette(pg.overlay, registry);
    cleanups.push(() => disposePalette(palette));
    const settings = createSettingsPanel({ overlay: pg.overlay, theme: fakeTheme(), typography: fakeTypography() });
    cleanups.push(() => settings.dispose());
    return { ...pg, registry, log, palette, settings };
  }

  /** The keys the app binds: each consumed and nothing run while an overlay is open. */
  const BOUND: Array<[string, { mod?: boolean; shift?: boolean }]> = [
    ['b', { mod: true }], ['=', { mod: true }], ['o', { mod: true }], ['/', { mod: true }], ['s', { mod: true }],
    ['z', { mod: true }], ['z', { mod: true, shift: true }],
  ];
  /** Keys the app does not bind (the menu roles, the field's own editing, the desktop ⌘N): never consumed. */
  const UNBOUND = ['w', 'q', 'c', 'v', 'x', 'a', 'n', 'h', 'm'];

  const blurToBody = (): void => {
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
  };

  const OVERLAYS: Array<[string, (s: ReturnType<typeof setup>) => void]> = [
    ['a question', (s) => { void confirmDialog(s.overlay, DISCARD); }],
    ['the desktop close question', (s) => { void chooseDialog(s.overlay, CLOSE); }],
    ['the palette', (s) => s.palette.open()],
    ['设置', (s) => s.settings.open()],
  ];
  it.each(OVERLAYS)('%s open, the focus on <body>, behind it (the editor, a toolbar button): every key the app binds is consumed and nothing runs', (_name, open) => {
    const s = setup();
    open(s);
    for (const where of [document.body, s.content, s.newBtn]) {
      if (where === document.body) blurToBody();
      for (const [k, m] of BOUND) expect(key(where, k, m).defaultPrevented, `${JSON.stringify([k, m])} at ${label(where)}`).toBe(true);
      for (const k of UNBOUND) expect(key(where, k, { mod: true }).defaultPrevented, `Mod-${k} at ${label(where)}`).toBe(false);
    }
    expect(s.log).toEqual([]);
  });

  it('with every overlay closed the same keys on <body> act as before', () => {
    const s = setup();
    blurToBody();
    key(document.body, 'b', { mod: true });
    key(document.body, '=', { mod: true });
    key(document.body, 'z', { mod: true });
    expect(s.log).toEqual(['editorCommand:edit.bold', 'run:view.fontLarger', 'history:undo']);
  });

  it('the palette topmost: ⌘, from <body> runs view.settings (the one key that runs); a question above it owns ⌘,', async () => {
    const s = setup();
    s.palette.open();
    blurToBody();
    expect(key(document.body, ',', { mod: true }).defaultPrevented).toBe(true);
    expect(s.log).toEqual(['run:view.settings']);
    s.log.length = 0;
    // A question above the palette (it waits behind the palette's open file): the question is topmost.
    void confirmDialog(s.overlay, DISCARD);
    const input = s.overlay.querySelector('.mdr-palette__input')!;
    for (const where of [document.body, input]) expect(key(where, ',', { mod: true }).defaultPrevented).toBe(true);
    expect(s.log).toEqual([]);
  });

  it('设置 topmost: ⌘, from <body> is consumed and not run (设置\'s own ⌘, needs the focus inside it)', () => {
    const s = setup();
    s.settings.open();
    blurToBody();
    expect(key(document.body, ',', { mod: true }).defaultPrevented).toBe(true);
    expect(s.log).toEqual([]);
    expect(s.settings.isOpen()).toBe(true);
  });

  it('undo / redo in a text field stay the field\'s (the palette\'s search field, 设置\'s 默认字号) while the same keys on <body> are consumed', () => {
    const s = setup();
    s.palette.open();
    const input = s.overlay.querySelector('.mdr-palette__input')!;
    expect(key(input, 'z', { mod: true }).defaultPrevented).toBe(false);
    expect(key(input, 'z', { mod: true, shift: true }).defaultPrevented).toBe(false);
    blurToBody();
    expect(key(document.body, 'z', { mod: true }).defaultPrevented).toBe(true);
    s.palette.close();
    s.settings.open();
    const size = s.overlay.querySelector<HTMLInputElement>('.mdr-settings input[type="number"]')!;
    expect(size).not.toBeNull();
    expect(key(size, 'z', { mod: true }).defaultPrevented).toBe(false);
    expect(s.log).toEqual([]);
  });

  it('the overlays\' own keys still reach them with the focus inside: Escape closes the palette, 设置 and a question', async () => {
    const s = setup();
    s.palette.open();
    key(document.activeElement!, 'Escape');
    expect(s.palette.isOpen()).toBe(false);
    s.settings.open();
    key(document.activeElement!, 'Escape');
    expect(s.settings.isOpen()).toBe(false);
    let answer: unknown = 'pending';
    void confirmDialog(s.overlay, DISCARD).then((v) => {
      answer = v;
    });
    key(document.activeElement!, 'Escape');
    await flush();
    expect(answer).toBe(false);
    expect(s.log).toEqual([]);
  });
});
