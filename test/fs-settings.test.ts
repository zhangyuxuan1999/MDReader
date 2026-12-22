// @vitest-environment jsdom
// test/fs-settings.test.ts — the 设置 panel (CONTRACT §12.6, src/app/settingsPanel.ts) against fake theme / typography /
// preview-edit objects. jsdom has no layout, does not move focus on mousedown and has no canvas; IS_MAC is false here,
// so the panel's shortcut is Ctrl-, and the hint reads Ctrl+- / Ctrl+= (A− / A+, in that order).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ResolvedTheme, ThemeApi, ThemePref } from '../src/shared/types';
import type { TypographyApi, TypographyPrefs, TypographyState } from '../src/app/typography';

vi.mock('../src/app/typography', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/typography')>()),
  // No canvas in jsdom: each test decides which families are installed.
  isFontAvailable: vi.fn(() => true),
}));

import { isFontAvailable } from '../src/app/typography';
import { createSettingsPanel, type PreviewEditSwitch, type SettingsPanelApi } from '../src/app/settingsPanel';

const DEFAULTS: TypographyPrefs = { fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' };

/** The semantics of CONTRACT §12.2 that the panel relies on: a fontSize in setPrefs puts the offset back to 0, other
 *  prefs keep it (normalized), listeners run after every change of state() and only then. */
function fakeTypography(prefs: Partial<TypographyPrefs> = {}, offset = 0) {
  let p: TypographyPrefs = { ...DEFAULTS, ...prefs };
  let off = offset;
  const listeners = new Set<(s: TypographyState) => void>();
  const state = (): TypographyState => ({ prefs: { ...p }, offset: off, size: p.fontSize + off });
  const commit = (next: TypographyPrefs, nextOff: number): void => {
    const before = JSON.stringify(state());
    p = next;
    off = Math.min(32 - p.fontSize, Math.max(12 - p.fontSize, nextOff));
    if (JSON.stringify(state()) === before) return;
    const s = state();
    for (const fn of [...listeners]) fn(s);
  };
  const api: TypographyApi = {
    state: vi.fn(state),
    step: vi.fn((dir: 1 | -1) => {
      const s = p.fontSize + off + dir;
      if (s >= 12 && s <= 32) commit(p, off + dir);
    }),
    resetWindow: vi.fn(() => commit(p, 0)),
    setPrefs: vi.fn((q: Partial<TypographyPrefs>) => commit({ ...p, ...q }, 'fontSize' in q ? 0 : off)),
    resetPrefs: vi.fn(() => commit({ ...DEFAULTS }, 0)),
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setHooks: vi.fn(),
    dispose: vi.fn(),
  };
  /** A change made elsewhere: another tab's storage event, the toolbar's A− / A+. */
  const external = (q: Partial<TypographyPrefs>, nextOff = off): void => commit({ ...p, ...q }, nextOff);
  return { api, listeners, external };
}

function fakeTheme(initial: ThemePref = 'system') {
  let pref = initial;
  const listeners = new Set<(t: ResolvedTheme) => void>();
  const resolved = (): ResolvedTheme => (pref === 'dark' ? 'dark' : 'light');
  // Like theme.ts: listeners hear about a change of the RESOLVED theme only.
  const apply = (next: ThemePref): void => {
    const was = resolved();
    pref = next;
    if (resolved() !== was) for (const fn of [...listeners]) fn(resolved());
  };
  const api: ThemeApi = {
    get: () => pref,
    set: vi.fn(apply),
    resolved,
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  return { api, listeners, external: apply };
}

function fakePreviewEdit(on: boolean) {
  let v = on;
  const listeners = new Set<(on: boolean) => void>();
  const external = (next: boolean): void => {
    v = next;
    for (const fn of [...listeners]) fn(next);
  };
  const api: PreviewEditSwitch = {
    isOn: () => v,
    set: vi.fn(external),
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  return { api, listeners, external };
}

const panels: SettingsPanelApi[] = [];
afterEach(() => {
  for (const p of panels.splice(0)) p.dispose();
  document.body.replaceChildren();
  vi.mocked(isFontAvailable).mockReset();
  vi.mocked(isFontAvailable).mockImplementation(() => true);
});

interface Options {
  prefs?: Partial<TypographyPrefs>;
  offset?: number;
  theme?: ThemePref;
  /** null: no previewEdit dependency. */
  edit?: boolean | null;
  listFonts?: () => Promise<string[]>;
  anchor?: () => DOMRect | null;
  align?: () => { left: number } | null;
}

function setup(o: Options = {}) {
  const outside = document.createElement('button');
  outside.textContent = 'outside';
  const overlay = document.createElement('div');
  overlay.className = 'mdr-overlay';
  document.body.append(outside, overlay);
  outside.focus();
  const typography = fakeTypography(o.prefs, o.offset);
  const theme = fakeTheme(o.theme);
  const edit = o.edit === null ? null : fakePreviewEdit(o.edit ?? false);
  const restoreFocus = vi.fn();
  const panel = createSettingsPanel({
    overlay,
    theme: theme.api,
    typography: typography.api,
    previewEdit: edit?.api ?? null,
    listFonts: o.listFonts,
    anchor: o.anchor,
    align: o.align,
    restoreFocus,
  });
  panels.push(panel);
  const root = (): HTMLElement => {
    const r = overlay.querySelector<HTMLElement>('.mdr-settings');
    if (!r) throw new Error('panel not open');
    return r;
  };
  /** The control a <label for> with this text names. */
  const labelled = <T extends HTMLElement>(text: string): T => {
    const label = [...root().querySelectorAll('label')].find((l) => l.textContent === text);
    const el = label && document.getElementById(label.htmlFor);
    if (!el) throw new Error(`no control labelled ${text}`);
    return el as T;
  };
  /** A radio of the group named by the row label `group`. */
  const radio = (group: string, text: string): HTMLInputElement => {
    const g = [...root().querySelectorAll('[role="radiogroup"]')].find(
      (x) => document.getElementById(x.getAttribute('aria-labelledby')!)?.textContent === group,
    );
    const item = g && [...g.querySelectorAll('label')].find((l) => l.textContent === text);
    const input = item?.querySelector('input');
    if (!input) throw new Error(`no radio ${group}/${text}`);
    return input;
  };
  const button = (name: string): HTMLButtonElement => {
    const b = [...root().querySelectorAll('button')].find((x) => x.textContent === name || x.getAttribute('aria-label') === name);
    if (!b) throw new Error(`no button ${name}`);
    return b;
  };
  const customField = (name: '自定义正文字体' | '自定义代码字体'): HTMLInputElement =>
    root().querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  const hint = (): HTMLElement => document.getElementById(labelled('默认字号').getAttribute('aria-describedby')!)!;
  return { overlay, outside, typography, theme, edit, restoreFocus, panel, root, labelled, radio, button, customField, hint };
}

const key = (el: Element, init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};
const fire = (el: Element, type: 'change' | 'input'): void => {
  el.dispatchEvent(new Event(type, { bubbles: true }));
};
const choose = (select: HTMLSelectElement, value: string): void => {
  select.value = value;
  fire(select, 'change');
};
const check = (r: HTMLInputElement): void => {
  r.checked = true;
  fire(r, 'change');
};
/** What a browser does on a click: mousedown, then focus to the nearest focusable ancestor of the target (the panel
 *  root's tabindex -1 exists for this), then the click. jsdom does not move focus on mousedown by itself. */
const clickLikeBrowser = (el: HTMLElement): void => {
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  el.dispatchEvent(down);
  if (!down.defaultPrevented) {
    const target = el.closest<HTMLElement>('button, input, select, textarea, [tabindex]');
    if (target) target.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  el.click();
};
/** A click on the backdrop, outside the panel (CONTRACT §12.7, since the outside-press round): nothing — the panel stays
 *  open with the keyboard where it was; then Escape, on the element that has the focus, closes it. */
const outsideThenEscape = (s: { overlay: HTMLElement; panel: { isOpen(): boolean } }): void => {
  const before = document.activeElement;
  clickLikeBrowser(s.overlay.querySelector<HTMLElement>('.mdr-settings-backdrop')!);
  expect(s.panel.isOpen(), 'a click outside leaves it open').toBe(true);
  expect(document.activeElement, 'with the keyboard where it was').toBe(before);
  key(document.activeElement as HTMLElement, { key: 'Escape' });
};
const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const prefsCalls = (t: TypographyApi): unknown[] => vi.mocked(t.setPrefs).mock.calls.map((c) => c[0]);

describe('settings panel: lifecycle, focus and keys', () => {
  it('builds nothing before open, builds on open and removes everything on close', () => {
    const s = setup({ edit: true });
    expect(s.overlay.children.length).toBe(0);
    expect(isFontAvailable).not.toHaveBeenCalled();
    expect(s.typography.listeners.size + s.theme.listeners.size + s.edit!.listeners.size).toBe(0);
    expect(s.panel.isOpen()).toBe(false);

    s.panel.open();
    expect(s.panel.isOpen()).toBe(true);
    const backdrop = s.overlay.querySelector('.mdr-settings-backdrop')!;
    const root = s.root();
    expect(root.parentElement).toBe(backdrop);
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(root.getAttribute('tabindex')).toBe('-1');
    expect(document.getElementById(root.getAttribute('aria-labelledby')!)?.textContent).toBe('设置');
    expect(s.typography.listeners.size).toBe(1);
    expect(s.theme.listeners.size).toBe(1);
    expect(s.edit!.listeners.size).toBe(1);

    s.panel.close();
    expect(s.panel.isOpen()).toBe(false);
    expect(s.overlay.querySelector('.mdr-settings, .mdr-settings-backdrop')).toBeNull();
    expect(s.overlay.children.length).toBe(0);
    expect(s.typography.listeners.size + s.theme.listeners.size + s.edit!.listeners.size).toBe(0);

    s.panel.open();
    expect(s.root()).not.toBe(root);
    expect(s.overlay.querySelectorAll('.mdr-settings').length).toBe(1);
  });

  it('never carries the .mdr-dialog classes (8 test files count .mdr-dialog)', () => {
    const s = setup({ edit: true, offset: 2 });
    s.panel.open();
    choose(s.labelled<HTMLSelectElement>('正文字体'), 'custom');
    expect(s.overlay.querySelector('.mdr-dialog')).toBeNull();
    const classes = [...s.overlay.querySelectorAll('*')].flatMap((el) => [...el.classList]);
    expect(classes.filter((c) => c.includes('dialog'))).toEqual([]);
  });

  it('focuses the panel root on open and gives the focus back on close', () => {
    const s = setup();
    s.panel.open();
    expect(document.activeElement).toBe(s.root());
    s.panel.close();
    expect(document.activeElement).toBe(s.outside);
    expect(s.restoreFocus).not.toHaveBeenCalled();

    // The element focused before open left the document meanwhile (a committed preview-edit session): the App fallback,
    // given that element (App decides from it where the keyboard goes).
    s.panel.open();
    s.outside.remove();
    s.panel.close();
    expect(s.restoreFocus).toHaveBeenCalledTimes(1);
    expect(s.restoreFocus).toHaveBeenCalledWith(s.outside);
  });

  it('the element focused before open is still there but no longer focusable (a session block ⌘, committed): the App fallback', () => {
    const s = setup();
    const editor = document.createElement('div');
    editor.tabIndex = 0;
    document.body.append(editor);
    s.restoreFocus.mockImplementation(() => editor.focus());
    const field = () => s.labelled<HTMLInputElement>('默认字号');
    // [way, what has the focus when it is taken, the closing action]
    const ways: Array<[string, () => void]> = [
      ['Escape on the root', () => key(s.root(), { key: 'Escape' })],
      ['Escape in the number field', () => (field().focus(), key(field(), { key: 'Escape' }))],
      ['完成', () => clickLikeBrowser(s.button('完成'))],
      ['a click outside (nothing), then Escape', () => outsideThenEscape(s)],
      ['close()', () => s.panel.close()],
    ];
    for (const [i, [way, close]] of ways.entries()) {
      const block = document.createElement('section');
      block.setAttribute('contenteditable', 'true');
      document.body.append(block);
      block.focus();
      expect(document.activeElement, way).toBe(block);
      s.panel.open();
      // The commit re-renders the block in place: still in the document, no longer editable, so not focusable.
      block.removeAttribute('contenteditable');
      close();
      expect(s.panel.isOpen(), way).toBe(false);
      expect(block.isConnected, way).toBe(true);
      expect(s.restoreFocus, way).toHaveBeenCalledTimes(i + 1);
      // Given the block: App's fallback reads its source lines (preview.blockOfElement) against the editor's caret.
      expect(s.restoreFocus, way).toHaveBeenLastCalledWith(block);
      expect(document.activeElement, way).toBe(editor);
      block.remove();
    }

    // A block that can still take the focus back gets it, without the fallback.
    const live = document.createElement('section');
    live.setAttribute('contenteditable', 'true');
    document.body.append(live);
    live.focus();
    s.panel.open();
    key(s.root(), { key: 'Escape' });
    expect(document.activeElement).toBe(live);
    expect(s.restoreFocus).toHaveBeenCalledTimes(ways.length);

    // A question above the panel keeps the focus, whatever the block became.
    s.panel.open();
    live.removeAttribute('contenteditable');
    const question = document.createElement('button');
    s.overlay.append(question);
    question.focus();
    s.panel.close();
    expect(document.activeElement).toBe(question);
    expect(s.restoreFocus).toHaveBeenCalledTimes(ways.length);
  });

  it('open(focusBefore): where the keyboard was before the command took it counts as the element focused before open', () => {
    const s = setup();
    const editor = document.createElement('div');
    editor.tabIndex = 0;
    document.body.append(editor);
    s.restoreFocus.mockImplementation(() => editor.focus());
    // ⌘, in a live session: App commits it first, and Chromium drops the block's focus as it stops being editable
    // (jsdom does not: blurred first here, since jsdom's blur() ignores an element that is no longer focusable).
    const block = document.createElement('section');
    block.setAttribute('contenteditable', 'true');
    document.body.append(block);
    block.focus();
    block.blur();
    block.removeAttribute('contenteditable');
    expect(document.activeElement).toBe(document.body);
    s.panel.open(block);
    expect(document.activeElement).toBe(s.root());
    key(s.root(), { key: 'Escape' });
    expect(s.restoreFocus).toHaveBeenCalledTimes(1);
    expect(s.restoreFocus).toHaveBeenCalledWith(block);
    expect(document.activeElement).toBe(editor);

    // Not given, the same <body> reads as "the reader had clicked the preview": the focus stays on <body>.
    (document.activeElement as HTMLElement).blur();
    s.panel.open();
    key(s.root(), { key: 'Escape' });
    expect(document.activeElement).toBe(document.body);
    expect(s.restoreFocus).toHaveBeenCalledTimes(1);

    // A focusable element given takes the focus back itself; null counts as <body>.
    s.panel.open(s.outside);
    key(s.root(), { key: 'Escape' });
    expect(document.activeElement).toBe(s.outside);
    (document.activeElement as HTMLElement).blur();
    s.panel.open(null);
    clickLikeBrowser(s.button('完成'));
    expect(document.activeElement).toBe(document.body);
    expect(s.restoreFocus).toHaveBeenCalledTimes(1);

    // Already open: open(x) only focuses the panel; close still gives the focus back to what had it at the first open.
    s.outside.focus();
    s.panel.open();
    s.panel.open(block);
    expect(document.activeElement).toBe(s.root());
    key(s.root(), { key: 'Escape' });
    expect(document.activeElement).toBe(s.outside);
    expect(s.restoreFocus).toHaveBeenCalledTimes(1);
  });

  // v2:surface D: the case above blurs everything first, so null and document.activeElement are both <body> there and
  // `focusBefore ?? doc.activeElement` passed it. Here another element has the focus when open(null) is called.
  it('open(null) is <body> even while another element has the focus: every way out leaves the focus on <body>, never on that element, and no fallback', () => {
    const s = setup();
    const field = document.createElement('input');
    field.type = 'text';
    document.body.append(field);
    const ways: Array<[string, () => void]> = [
      ['Escape', () => key(s.root(), { key: 'Escape' })],
      ['完成', () => clickLikeBrowser(s.button('完成'))],
      ['a click outside (nothing), then Escape', () => outsideThenEscape(s)],
      ['close()', () => s.panel.close()],
    ];
    for (const [way, close] of ways) {
      field.focus();
      expect(document.activeElement, way).toBe(field);
      s.panel.open(null);
      expect(document.activeElement, way).toBe(s.root());
      close();
      expect(s.panel.isOpen(), way).toBe(false);
      expect(document.activeElement, way).toBe(document.body);
    }
    expect(s.restoreFocus).not.toHaveBeenCalled();
    // The same element given (or nothing given: the element focused now) takes the focus back.
    for (const given of [field, undefined]) {
      field.focus();
      s.panel.open(given);
      key(s.root(), { key: 'Escape' });
      expect(document.activeElement, String(given)).toBe(field);
    }
  });

  it('nothing was focused (the reader had clicked the preview): every way out leaves the focus on <body>, no fallback', () => {
    const s = setup();
    const field = () => s.labelled<HTMLInputElement>('默认字号');
    // [way, what has the focus when it is taken, the closing action]
    const ways: Array<[string, () => HTMLElement, () => void]> = [
      ['Escape on the root', () => s.root(), () => key(s.root(), { key: 'Escape' })],
      ['Escape in the number field', () => (field().focus(), field()), () => key(field(), { key: 'Escape' })],
      ['完成', () => s.root(), () => clickLikeBrowser(s.button('完成'))],
      ['a click outside (nothing), then Escape', () => s.root(), () => outsideThenEscape(s)],
      ['close()', () => (field().focus(), field()), () => s.panel.close()],
    ];
    for (const [way, focused, close] of ways) {
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement, way).toBe(document.body);
      s.panel.open();
      const had = focused();
      expect(document.activeElement, way).toBe(had);
      // The panel's focused element loses the focus while it is still in the document (not by its removal).
      const lost: Array<[EventTarget | null, boolean]> = [];
      const onOut = (e: FocusEvent): void => void lost.push([e.target, (e.target as Node).isConnected]);
      document.addEventListener('focusout', onOut, true);
      close();
      document.removeEventListener('focusout', onOut, true);
      expect(s.panel.isOpen(), way).toBe(false);
      expect(document.activeElement, way).toBe(document.body);
      expect(lost, way).toContainEqual([had, true]);
    }
    expect(s.restoreFocus).not.toHaveBeenCalled();
  });

  it('leaves the focus alone on close when a question above the panel has it', () => {
    const s = setup();
    s.panel.open();
    const question = document.createElement('button');
    s.overlay.append(question);
    question.focus();
    s.panel.close();
    expect(document.activeElement).toBe(question);
    expect(s.restoreFocus).not.toHaveBeenCalled();
  });

  it('keeps the focus inside when its text is clicked, so Escape still closes it', () => {
    const s = setup();
    s.panel.open();
    s.labelled<HTMLInputElement>('默认字号').focus();
    clickLikeBrowser(s.hint());
    expect(s.root().contains(document.activeElement)).toBe(true);
    const heading = [...s.root().querySelectorAll('h3')].find((h) => h.textContent === '文字')!;
    clickLikeBrowser(heading);
    expect(document.activeElement).toBe(s.root());
    const e = key(document.activeElement!, { key: 'Escape' });
    expect(e.defaultPrevented).toBe(true);
    expect(s.panel.isOpen()).toBe(false);
  });

  it('closes on Escape with preventDefault, and the document never sees that Escape', () => {
    const s = setup();
    const onDoc = vi.fn();
    document.addEventListener('keydown', onDoc);
    try {
      s.panel.open();
      // An IME composition owns its Escape.
      expect(key(s.root(), { key: 'Escape', isComposing: true }).defaultPrevented).toBe(false);
      expect(s.panel.isOpen()).toBe(true);
      const field = s.labelled<HTMLInputElement>('默认字号');
      field.focus();
      const e = key(field, { key: 'Escape' });
      expect(e.defaultPrevented).toBe(true);
      expect(s.panel.isOpen()).toBe(false);
      expect(onDoc.mock.calls.filter(([ev]) => (ev as KeyboardEvent).key === 'Escape' && !(ev as KeyboardEvent).isComposing)).toEqual([]);
    } finally {
      document.removeEventListener('keydown', onDoc);
    }
  });

  it('Ctrl-, keeps it open and the focus where it is; open() again only focuses it', () => {
    const s = setup();
    s.panel.open();
    const field = s.labelled<HTMLInputElement>('默认字号');
    field.focus();
    const e = key(field, { key: ',', code: 'Comma', ctrlKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(s.panel.isOpen()).toBe(true);
    expect(document.activeElement).toBe(field);

    s.panel.open();
    expect(document.activeElement).toBe(field);
    s.outside.focus();
    s.panel.open();
    expect(document.activeElement).toBe(s.root());
    expect(s.overlay.querySelectorAll('.mdr-settings').length).toBe(1);
  });

  it('Ctrl-, is read as shortcuts.ts reads it: another ASCII label on the US "," key is not it, a non-ASCII one is', () => {
    const s = setup();
    s.panel.open();
    // Dvorak W, Bépo G and AZERTY ';' sit on the US ',' key: their own keys (Dvorak ⌘W closes the window), so the
    // panel neither consumes them nor moves the focus.
    for (const k of ['w', 'g', ';']) {
      s.outside.focus();
      expect(key(s.root(), { key: k, code: 'Comma', ctrlKey: true }).defaultPrevented, k).toBe(false);
      expect(document.activeElement, k).toBe(s.outside);
    }
    // Russian Б on that key is Ctrl-, by its position, as everywhere else in the app; so is the label ',' itself.
    for (const k of ['б', ',']) {
      s.outside.focus();
      expect(key(s.root(), { key: k, code: 'Comma', ctrlKey: true }).defaultPrevented, k).toBe(true);
      expect(document.activeElement, k).toBe(s.root());
    }
    expect(s.panel.isOpen()).toBe(true);
  });

  it('traps Tab and Shift-Tab inside the panel', () => {
    const s = setup({ edit: true, theme: 'dark' });
    s.panel.open();
    const done = s.button('完成');
    const first = s.radio('主题', '深色'); // a radio group is one stop: its checked radio
    done.focus();
    let e = key(done, { key: 'Tab' });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    e = key(first, { key: 'Tab', shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
    s.root().focus();
    e = key(s.root(), { key: 'Tab', shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
    // In between, the browser's own Tab order is left alone.
    const field = s.labelled<HTMLInputElement>('默认字号');
    field.focus();
    expect(key(field, { key: 'Tab' }).defaultPrevented).toBe(false);
    expect(key(field, { key: 'Tab', shiftKey: true }).defaultPrevented).toBe(false);
  });

  it('traps ⌥Tab and ⇧⌥Tab the same way, and leaves ⌘Tab and ⌃Tab alone (fix round 4e)', () => {
    // Chromium on macOS moves the focus on ⌥Tab, links included: ⇧⌥Tab from the panel's root left for the document
    // behind it, where the next letter edited the text.
    const s = setup({ edit: true, theme: 'dark' });
    s.panel.open();
    const done = s.button('完成');
    const first = s.radio('主题', '深色');
    done.focus();
    let e = key(done, { key: 'Tab', altKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    e = key(first, { key: 'Tab', shiftKey: true, altKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
    s.root().focus();
    e = key(s.root(), { key: 'Tab', shiftKey: true, altKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { metaKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
      done.focus();
      expect(key(done, { key: 'Tab', ...mod }).defaultPrevented, JSON.stringify(mod)).toBe(false);
      expect(document.activeElement, JSON.stringify(mod)).toBe(done);
    }
  });

  // CONTRACT §12.7, since the outside-press round (2026-12-20): a press outside the panel does nothing, as outside a
  // macOS sheet or a modal HTML dialog; 设置 has 完成 and Escape. Until then it closed the panel.
  it('an outside mousedown does nothing: default-prevented, the panel stays open with the keyboard; nor does one inside', async () => {
    const s = setup();
    s.panel.open();
    const inside = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    s.hint().dispatchEvent(inside);
    expect(s.panel.isOpen()).toBe(true);
    const backdrop = s.overlay.querySelector('.mdr-settings-backdrop')!;
    for (const type of ['mousedown', 'mouseup', 'contextmenu']) {
      const outside = new MouseEvent(type, { bubbles: true, cancelable: true });
      backdrop.dispatchEvent(outside);
      expect(outside.defaultPrevented, type).toBe(true);
      expect(s.panel.isOpen(), type).toBe(true);
      expect(document.activeElement, type).toBe(s.root());
    }
    // The press ends in the tick after its last event (until then its click is swallowed off the backdrop).
    await new Promise((r) => setTimeout(r, 0));
    key(s.root(), { key: 'Escape' });
    expect(s.panel.isOpen()).toBe(false);
    expect(document.activeElement).toBe(s.outside);
  });

  it('closes from 完成', () => {
    const s = setup();
    s.panel.open();
    s.button('完成').click();
    expect(s.panel.isOpen()).toBe(false);
  });

  it('does nothing while a question dialog is on screen', () => {
    const s = setup();
    const q = document.createElement('div');
    q.className = 'mdr-dialog';
    const answer = document.createElement('button');
    q.append(answer);
    s.overlay.append(q);
    answer.focus();
    s.panel.open();
    expect(s.panel.isOpen()).toBe(false);
    expect(s.overlay.querySelector('.mdr-settings')).toBeNull();
    expect(document.activeElement).toBe(answer);

    // Raised while the panel is open: the question keeps the focus.
    q.remove();
    s.panel.open();
    s.overlay.append(q);
    answer.focus();
    s.panel.open();
    expect(document.activeElement).toBe(answer);
    expect(s.panel.isOpen()).toBe(true);
  });

  it('sits under the toasts: a toast raised while it is open takes its own click, and the panel keeps the keyboard', () => {
    const s = setup();
    // The overlay as App builds it: the palette, then the toasts host (src/app/toast.ts), each toast with a × that
    // removes it.
    const palette = document.createElement('div');
    palette.className = 'mdr-palette';
    const host = document.createElement('div');
    host.className = 'mdr-toasts';
    s.overlay.append(palette, host);
    const toast = document.createElement('div');
    toast.className = 'mdr-toast';
    const x = document.createElement('button');
    x.className = 'mdr-toast__close';
    x.addEventListener('click', () => toast.remove());
    toast.append(x);

    s.panel.open();
    host.append(toast);
    const order = () => [...s.overlay.children].map((c) => c.className);
    expect(order()).toEqual(['mdr-palette', 'mdr-settings-backdrop', 'mdr-toasts']);
    // A question raised now still stacks above everything.
    const q = document.createElement('div');
    q.className = 'mdr-dialog';
    s.overlay.append(q);
    expect(order().at(-1)).toBe('mdr-dialog');
    q.remove();

    const field = s.labelled<HTMLInputElement>('默认字号');
    field.focus();
    clickLikeBrowser(x);
    expect(toast.isConnected).toBe(false);
    expect(s.panel.isOpen()).toBe(true);
    expect(document.activeElement).toBe(field); // the × did not take the focus out of the panel
    expect(key(field, { key: 'Escape' }).defaultPrevented).toBe(true);
    expect(s.panel.isOpen()).toBe(false);
    expect(order()).toEqual(['mdr-palette', 'mdr-toasts']);
    // Closed: a toast's mousedown is the toast's own again.
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    host.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);

    // Without a toasts host (the unit setup above), the backdrop is simply appended.
    const t = setup();
    t.panel.open();
    expect(t.overlay.lastElementChild?.className).toBe('mdr-settings-backdrop');
  });

  it('dispose removes the DOM and every listener, applies nothing and moves no focus', () => {
    const s = setup({ edit: true });
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      s.panel.open();
      const resize = add.mock.calls.find(([type]) => type === 'resize')?.[1];
      expect(resize).toBeTypeOf('function');
      s.labelled<HTMLInputElement>('默认字号').value = '20';
      s.panel.dispose();
      expect(s.overlay.children.length).toBe(0);
      expect(s.typography.listeners.size + s.theme.listeners.size + s.edit!.listeners.size).toBe(0);
      expect(remove.mock.calls.some(([type, fn]) => type === 'resize' && fn === resize)).toBe(true);
      expect(s.typography.api.setPrefs).not.toHaveBeenCalled();
      expect(s.restoreFocus).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(s.outside);
      s.panel.open();
      expect(s.panel.isOpen()).toBe(false);
      expect(s.overlay.children.length).toBe(0);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

describe('settings panel: placement', () => {
  it('hangs under the anchor from 720 px up and is centred below, re-placed on resize', async () => {
    const width = window.innerWidth;
    const anchor = vi.fn(() => ({ bottom: 45.4 }) as DOMRect);
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
      const s = setup({ anchor });
      s.panel.open();
      const backdrop = s.overlay.querySelector('.mdr-settings-backdrop')!;
      expect(backdrop.classList.contains('is-centred')).toBe(false);
      expect(s.root().style.getPropertyValue('--mdr-settings-top')).toBe('53px');
      expect(anchor).toHaveBeenCalledTimes(1);

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 640 });
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
      expect(backdrop.classList.contains('is-centred')).toBe(false); // waits for the frame
      await frame();
      expect(backdrop.classList.contains('is-centred')).toBe(true);
      expect(anchor).toHaveBeenCalledTimes(1);

      anchor.mockImplementation(() => ({ bottom: 61 }) as DOMRect);
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 720 });
      for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('resize'));
      await frame();
      expect(backdrop.classList.contains('is-centred')).toBe(false);
      expect(s.root().style.getPropertyValue('--mdr-settings-top')).toBe('69px');
      expect(anchor).toHaveBeenCalledTimes(2); // one read per frame
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });

  it('falls back to 56 px without an anchor rect', () => {
    const width = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
      const a = setup();
      a.panel.open();
      expect(a.root().style.getPropertyValue('--mdr-settings-top')).toBe('56px');
      a.panel.close();
      const b = setup({ anchor: () => null });
      b.panel.open();
      expect(b.root().style.getPropertyValue('--mdr-settings-top')).toBe('56px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });

  it('分栏 (align): hangs over the editor, 12 px in from its left edge and inside the window; re-read on open and resize', async () => {
    const width = window.innerWidth;
    let at: { left: number } | null = { left: 300.4 };
    const align = vi.fn(() => at);
    const anchor = () => ({ bottom: 45 }) as DOMRect;
    const left = (s: ReturnType<typeof setup>) => s.root().style.getPropertyValue('--mdr-settings-left');
    const aligned = (s: ReturnType<typeof setup>) => s.root().classList.contains('is-aligned');
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
      const s = setup({ anchor, align });
      s.panel.open();
      expect(align).toHaveBeenCalledTimes(1);
      expect([aligned(s), left(s), s.root().style.getPropertyValue('--mdr-settings-top')]).toEqual([true, '312px', '53px']);

      // The editor's edge too far right: the panel (400 px) stops 12 px before the window's right edge.
      at = { left: 800 };
      window.dispatchEvent(new Event('resize'));
      await frame();
      expect([aligned(s), left(s)]).toEqual([true, '588px']);
      // …and never left of 12 px.
      at = { left: -50 };
      window.dispatchEvent(new Event('resize'));
      await frame();
      expect(left(s)).toBe('12px');

      // Not 分栏 any more: the right edge, as before.
      at = null;
      window.dispatchEvent(new Event('resize'));
      await frame();
      expect([aligned(s), left(s)]).toEqual([false, '']);

      // Below 720 px: centred, whatever align says (it is not even asked).
      at = { left: 0 };
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 });
      const calls = align.mock.calls.length;
      window.dispatchEvent(new Event('resize'));
      await frame();
      expect(s.overlay.querySelector('.mdr-settings-backdrop')!.classList.contains('is-centred')).toBe(true);
      expect(aligned(s)).toBe(false);
      expect(align).toHaveBeenCalledTimes(calls);

      // Reopened wide in 分栏: read again.
      s.panel.close();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
      s.panel.open();
      expect([aligned(s), left(s)]).toEqual([true, '12px']);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });
});

describe('settings.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/settings.css'), 'utf8');
  const rule = (selector: string): string => {
    const i = css.indexOf(`\n${selector} {`);
    expect(i, `rule ${selector} not found`).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf('}', i));
  };

  it('the aligned panel takes its left edge from --mdr-settings-left; centred, it is a flex item again', () => {
    expect(rule('.mdr-settings.is-aligned')).toMatch(/left\s*:\s*var\(--mdr-settings-left/);
    expect(rule('.mdr-settings.is-aligned')).toMatch(/right\s*:\s*auto/);
    expect(rule('.mdr-settings-backdrop.is-centred > .mdr-settings')).toMatch(/left\s*:\s*auto/);
  });
});

describe('settings panel: controls', () => {
  it('theme radios call theme.set, labelled by their row', () => {
    const s = setup();
    s.panel.open();
    expect(s.radio('主题', '跟随系统').checked).toBe(true);
    expect([s.radio('主题', '浅色'), s.radio('主题', '深色')].map((r) => r.checked)).toEqual([false, false]);
    check(s.radio('主题', '深色'));
    expect(s.theme.api.set).toHaveBeenCalledWith('dark');
    check(s.radio('主题', '跟随系统'));
    expect(s.theme.api.set).toHaveBeenLastCalledWith('system');
    expect(document.querySelector('.mdr-toast')).toBeNull();
  });

  it('no field takes a text replacement from the system: both font names and the size (CONTRACT §12.13)', () => {
    const s = setup();
    s.panel.open();
    const fields = [...s.root().querySelectorAll<HTMLInputElement>('input:not([type=radio]):not([type=checkbox])')];
    expect(fields.map((f) => [f.type, f.getAttribute('autocorrect')])).toEqual([['text', 'off'], ['text', 'off'], ['number', 'off']]);
  });

  it('default size: −, + and the number field apply through setPrefs({ fontSize }), the field on change only', () => {
    const s = setup();
    s.panel.open();
    const field = s.labelled<HTMLInputElement>('默认字号');
    const minus = s.button('减小默认字号');
    const plus = s.button('增大默认字号');
    expect(minus.textContent).toBe('−');
    expect(plus.textContent).toBe('+');
    expect(field.type).toBe('number');
    expect(field.value).toBe('16');

    plus.click();
    expect(prefsCalls(s.typography.api)).toEqual([{ fontSize: 17 }]);
    expect(field.value).toBe('17');
    minus.click();
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ fontSize: 16 });

    field.focus();
    field.value = '18.6';
    fire(field, 'input');
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(2); // typing applies nothing
    fire(field, 'change');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ fontSize: 19 });
    expect(field.value).toBe('19');

    field.value = '216';
    fire(field, 'change');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ fontSize: 32 });
    expect(field.value).toBe('32');
    expect(plus.getAttribute('aria-disabled')).toBe('true');
    expect(plus.disabled).toBe(false); // focusable at the bound
    plus.click();
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(4);

    field.value = '';
    fire(field, 'change');
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(4);
    expect(field.value).toBe('32');

    field.value = '5';
    expect(key(field, { key: 'Enter' }).defaultPrevented).toBe(true);
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ fontSize: 12 });
    expect(field.value).toBe('12');
    expect(minus.getAttribute('aria-disabled')).toBe('true');
    expect(plus.hasAttribute('aria-disabled')).toBe(false);
    minus.click();
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(5);

    // Blur applies what was typed.
    field.value = '14';
    s.root().focus();
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ fontSize: 14 });
  });

  it('Enter, change and blur with the default size unchanged apply nothing: this window keeps its A− / A+ offset', () => {
    // setPrefs({ fontSize }) puts the window offset back to 0 (§12.2): calling it with the same size would throw away
    // the A+ the reader pressed before opening 设置.
    const s = setup({ offset: 2 });
    s.panel.open();
    const field = s.labelled<HTMLInputElement>('默认字号');
    expect(field.value).toBe('16');
    field.focus();
    expect(key(field, { key: 'Enter' }).defaultPrevented).toBe(true);
    expect(prefsCalls(s.typography.api)).toEqual([]);
    expect(s.typography.api.state()).toMatchObject({ offset: 2, size: 18 });
    field.value = '16.2'; // rounds to the same size
    fire(field, 'change');
    expect(prefsCalls(s.typography.api)).toEqual([]);
    expect(field.value).toBe('16');
    field.value = '16.0';
    s.root().focus(); // blur applies what was typed
    expect(prefsCalls(s.typography.api)).toEqual([]);
    field.focus();
    field.value = '16';
    s.panel.close(); // close applies what was typed
    expect(prefsCalls(s.typography.api)).toEqual([]);
    expect(s.typography.api.state()).toMatchObject({ offset: 2, size: 18 });
  });

  it('the number field is described by the hint, with the shortcuts of this platform', () => {
    const s = setup();
    s.panel.open();
    expect(s.hint().textContent).toBe(
      // A− is Ctrl+-, A+ is Ctrl+= (review fix: the order was reversed).
      '新窗口和下次启动都用这里的字号。工具栏的 A− / A+（Ctrl+- / Ctrl+=）只临时调整当前窗口：新建或打开文件时保持，关闭窗口或退出后恢复。',
    );
  });

  it('line-height radios set lineHeight and keep the window size', () => {
    const s = setup({ offset: 2 });
    s.panel.open();
    expect(s.radio('行高', '标准').checked).toBe(true);
    check(s.radio('行高', '宽松'));
    expect(prefsCalls(s.typography.api)).toEqual([{ lineHeight: 2 }]);
    check(s.radio('行高', '紧凑'));
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ lineHeight: 1.5 });
    expect(s.typography.api.state().size).toBe(18);
    expect(s.root().textContent).toContain('当前窗口临时为 18');
  });

  it('font selects: presets, 自定义… and the sanitizer', () => {
    const s = setup();
    s.panel.open();
    const body = s.labelled<HTMLSelectElement>('正文字体');
    const code = s.labelled<HTMLSelectElement>('代码字体');
    expect([...body.options].map((o) => [o.value, o.text])).toEqual([
      ['default', '系统默认'],
      ['serif', '宋体'],
      ['kai', '楷体'],
      ['custom', '自定义…'],
    ]);
    expect([...code.options].map((o) => [o.value, o.text])).toEqual([
      ['default', '系统默认'],
      ['monaco', 'Monaco'],
      ['ptmono', 'PT Mono'],
      ['courier', 'Courier New'],
      ['custom', '自定义…'],
    ]);
    expect(body.value).toBe('default');

    choose(body, 'serif');
    expect(prefsCalls(s.typography.api)).toEqual([{ bodyFont: 'serif' }]);
    choose(code, 'courier');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ codeFont: 'courier' });

    const field = s.customField('自定义正文字体');
    expect(field.closest('[hidden]')).not.toBeNull();
    choose(body, 'custom');
    expect(field.closest('[hidden]')).toBeNull();
    expect(field.placeholder).toBe('例如 LXGW WenKai 或 霞鹜文楷');
    expect(field.hasAttribute('list')).toBe(false);
    expect(s.root().querySelector('datalist')).toBeNull();
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(2); // nothing typed yet

    field.focus();
    field.value = 'LXGW WenKai, @@@, serif';
    fire(field, 'input');
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(2);
    fire(field, 'change');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ bodyFont: 'custom:"LXGW WenKai", serif' });
    expect(field.value).toBe('LXGW WenKai, serif');
    expect(body.value).toBe('custom');

    field.value = '"; } body { color: red';
    fire(field, 'change');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(3);

    field.value = '霞鹜文楷';
    expect(key(field, { key: 'Enter' }).defaultPrevented).toBe(true);
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ bodyFont: 'custom:"霞鹜文楷"' });
    expect(field.hasAttribute('aria-invalid')).toBe(false);

    // Blur applies too; an IME Enter does not.
    field.value = 'Iowan Old Style';
    key(field, { key: 'Enter', isComposing: true });
    expect(s.typography.api.setPrefs).toHaveBeenCalledTimes(4);
    s.root().focus();
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ bodyFont: 'custom:"Iowan Old Style"' });

    // Back to a preset, then to 自定义… again: the list typed before applies again.
    choose(body, 'serif');
    expect(field.closest('[hidden]')).not.toBeNull();
    choose(body, 'custom');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ bodyFont: 'custom:"Iowan Old Style"' });
  });

  it('shows a stored custom list in the field, as typed', () => {
    const s = setup({ prefs: { codeFont: 'custom:"JetBrains Mono", monospace' } });
    s.panel.open();
    expect(s.labelled<HTMLSelectElement>('代码字体').value).toBe('custom');
    const field = s.customField('自定义代码字体');
    expect(field.closest('[hidden]')).toBeNull();
    expect(field.value).toBe('JetBrains Mono, monospace');
    // Emptied and committed: the applied list comes back, nothing changes.
    field.value = '  ';
    fire(field, 'change');
    expect(field.value).toBe('JetBrains Mono, monospace');
    expect(s.typography.api.setPrefs).not.toHaveBeenCalled();
  });

  it('disables presets whose fonts are not installed and says so; checks a custom list', () => {
    const missing = new Set(['Kaiti SC', 'STKaiti', 'KaiTi', 'PT Mono', 'Nope']);
    vi.mocked(isFontAvailable).mockImplementation((f) => !missing.has(f));
    const s = setup();
    expect(isFontAvailable).not.toHaveBeenCalled(); // never before Settings opens
    s.panel.open();
    const body = s.labelled<HTMLSelectElement>('正文字体');
    const code = s.labelled<HTMLSelectElement>('代码字体');
    const opt = (sel: HTMLSelectElement, v: string) => [...sel.options].find((o) => o.value === v)!;
    expect([opt(body, 'kai').text, opt(body, 'kai').disabled]).toEqual(['楷体（未安装）', true]);
    expect([opt(body, 'serif').text, opt(body, 'serif').disabled]).toEqual(['宋体', false]);
    expect([opt(code, 'ptmono').text, opt(code, 'ptmono').disabled]).toEqual(['PT Mono（未安装）', true]);
    expect(opt(code, 'monaco').disabled).toBe(false);
    const notes = (sel: HTMLSelectElement) =>
      [...sel.closest('.mdr-settings__row')!.querySelectorAll('.mdr-settings__note')].filter((n) => !n.closest('[hidden]')).map((n) => n.textContent);
    expect(notes(body)).toEqual(['楷体未安装']);
    expect(notes(code)).toEqual([]);

    choose(body, 'custom');
    const field = s.customField('自定义正文字体');
    field.value = 'Nope';
    fire(field, 'change');
    expect(prefsCalls(s.typography.api).at(-1)).toEqual({ bodyFont: 'custom:"Nope"' });
    expect(notes(body)).toEqual(['未找到该字体，正在使用系统默认', '楷体未安装']);
    const note = document.getElementById(field.getAttribute('aria-describedby')!);
    expect(note?.textContent).toBe('未找到该字体，正在使用系统默认');
    // A generic family always renders.
    field.value = 'Nope, serif';
    fire(field, 'change');
    expect(notes(body)).toEqual(['楷体未安装']);
    expect(field.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows the window size while it differs, and 设为默认 adopts it', () => {
    const s = setup({ offset: 2 });
    s.panel.open();
    const line = () => s.root().querySelector('.mdr-settings__window');
    expect(line()?.textContent).toBe('当前窗口临时为 18设为默认');
    expect(s.labelled<HTMLInputElement>('默认字号').value).toBe('16');
    const adopt = s.button('设为默认');
    adopt.focus();
    adopt.click();
    expect(prefsCalls(s.typography.api)).toEqual([{ fontSize: 18 }]);
    expect(s.typography.api.state()).toMatchObject({ offset: 0, size: 18 });
    expect(line()).toBeNull();
    expect(s.labelled<HTMLInputElement>('默认字号').value).toBe('18');
    // The focused button went with the line: the focus is on the panel, not on <body>.
    expect(document.activeElement).toBe(s.root());

    // Comes back when the window moves away from the default again (the toolbar's A+).
    s.typography.external({}, 1);
    expect(line()?.textContent).toBe('当前窗口临时为 19设为默认');
    s.typography.external({}, -2);
    expect(line()?.textContent).toBe('当前窗口临时为 16设为默认');
    s.typography.external({}, 0);
    expect(line()).toBeNull();
  });

  it('恢复初始设置 calls resetPrefs and shows the defaults, a pending 自定义… included', () => {
    const s = setup({ prefs: { fontSize: 20, lineHeight: 2, bodyFont: 'serif', codeFont: 'custom:"Fira Code"' } });
    s.panel.open();
    const reset = s.button('恢复初始设置');
    expect(reset.textContent).toBe('恢复初始设置');
    expect(reset.getAttribute('aria-label')).toBe('将字体、默认字号、行高恢复为初始设置');
    const body = s.labelled<HTMLSelectElement>('正文字体');
    choose(body, 'custom'); // waiting for a name: nothing applied
    reset.focus();
    reset.click();
    expect(s.typography.api.resetPrefs).toHaveBeenCalledTimes(1);
    expect(body.value).toBe('default');
    expect(s.customField('自定义正文字体').closest('[hidden]')).not.toBeNull();
    expect(s.labelled<HTMLSelectElement>('代码字体').value).toBe('default');
    expect(s.customField('自定义代码字体').value).toBe('');
    expect(s.labelled<HTMLInputElement>('默认字号').value).toBe('16');
    expect(s.radio('行高', '标准').checked).toBe(true);
    expect(document.activeElement).toBe(reset);
  });

  it('nothing stored: a 自定义… still waiting for a name goes back to 系统默认 on 恢复初始设置', () => {
    // resetPrefs changes nothing here, so no onChange comes back to redraw the panel: the panel redraws itself.
    const s = setup();
    s.panel.open();
    const body = s.labelled<HTMLSelectElement>('正文字体');
    const row = (): HTMLElement => s.customField('自定义正文字体').closest<HTMLElement>('.mdr-settings__custom')!;
    choose(body, 'custom');
    expect(row().hidden).toBe(false);
    s.customField('自定义正文字体').value = 'Half typed';
    s.button('恢复初始设置').click();
    expect(s.typography.api.resetPrefs).toHaveBeenCalledTimes(1);
    expect(body.value).toBe('default');
    expect(row().hidden).toBe(true);
    expect(s.customField('自定义正文字体').value).toBe('');
    expect(prefsCalls(s.typography.api)).toEqual([]);
  });

  it('the 预览可编辑 switch reflects and drives previewEdit', () => {
    const s = setup({ edit: true });
    s.panel.open();
    const sw = s.labelled<HTMLInputElement>('预览可编辑（实验性）');
    expect(sw.type).toBe('checkbox');
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.checked).toBe(true);
    sw.checked = false;
    fire(sw, 'change');
    expect(s.edit!.api.set).toHaveBeenCalledWith(false);
    s.edit!.external(true); // e.g. the toolbar button, or a late enable
    expect(sw.checked).toBe(true);

    const t = setup({ edit: null });
    t.panel.open();
    expect(t.root().querySelector('[role="switch"]')).toBeNull();
    expect([...t.root().querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['外观', '文字']);
  });

  it('follows changes made elsewhere, but never rewrites a field that has focus', () => {
    const s = setup({ prefs: { bodyFont: 'custom:"Foo"' } });
    s.panel.open();
    const size = s.labelled<HTMLInputElement>('默认字号');
    size.focus();
    s.typography.external({ fontSize: 32, lineHeight: 2 });
    expect(size.value).toBe('16');
    expect(s.radio('行高', '宽松').checked).toBe(true);
    expect(s.button('增大默认字号').getAttribute('aria-disabled')).toBe('true');
    s.root().focus(); // the field lets go: now it shows the new default (and applied nothing)
    expect(size.value).toBe('32');
    expect(s.typography.api.setPrefs).not.toHaveBeenCalled();

    const body = s.labelled<HTMLSelectElement>('正文字体');
    const field = s.customField('自定义正文字体');
    expect(field.value).toBe('Foo');
    field.focus();
    s.typography.external({ bodyFont: 'serif' });
    expect([body.value, field.value, field.closest('[hidden]')]).toEqual(['custom', 'Foo', null]);
    s.root().focus();
    expect(body.value).toBe('serif');
    expect(field.closest('[hidden]')).not.toBeNull();
    expect(s.typography.api.setPrefs).not.toHaveBeenCalled();

    s.theme.external('dark');
    expect(s.radio('主题', '深色').checked).toBe(true);

    // A pick of 自定义… waiting for a name survives a change made with another control…
    field.value = '';
    choose(body, 'custom');
    expect(s.typography.api.setPrefs).not.toHaveBeenCalled();
    s.typography.external({ lineHeight: 1.5 });
    expect(body.value).toBe('custom');
    expect(field.closest('[hidden]')).toBeNull();
    // …but not a change of that very font made elsewhere.
    s.typography.external({ bodyFont: 'kai' });
    expect(body.value).toBe('kai');
    expect(field.closest('[hidden]')).not.toBeNull();
  });

  it('close applies a value typed but not applied yet', () => {
    const s = setup();
    s.panel.open();
    s.labelled<HTMLInputElement>('默认字号').value = '22';
    choose(s.labelled<HTMLSelectElement>('正文字体'), 'custom');
    s.customField('自定义正文字体').value = 'LXGW WenKai';
    // Code: typed into 自定义…, then the select moved away: that text is not applied.
    const code = s.labelled<HTMLSelectElement>('代码字体');
    choose(code, 'custom');
    s.customField('自定义代码字体').value = '@@@';
    fire(s.customField('自定义代码字体'), 'change');
    choose(code, 'monaco');
    s.customField('自定义代码字体').value = 'Fira Code';
    vi.mocked(s.typography.api.setPrefs).mockClear();
    key(s.root(), { key: 'Escape' });
    expect(prefsCalls(s.typography.api)).toEqual([{ fontSize: 22 }, { bodyFont: 'custom:"LXGW WenKai"' }]);
    expect(s.panel.isOpen()).toBe(false);
  });

  it('listFonts fills a datalist once per open; a failure only leaves it empty', async () => {
    const listFonts = vi.fn(async () => ['Songti SC', 'LXGW WenKai', 'Songti SC']);
    const s = setup({ listFonts });
    s.panel.open();
    expect(listFonts).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    const list = s.root().querySelector('datalist')!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual(['Songti SC', 'LXGW WenKai']);
    expect(s.customField('自定义正文字体').getAttribute('list')).toBe(list.id);
    expect(s.customField('自定义代码字体').getAttribute('list')).toBe(list.id);
    s.panel.open(); // already open: not called again
    expect(listFonts).toHaveBeenCalledTimes(1);
    s.panel.close();
    s.panel.open();
    expect(listFonts).toHaveBeenCalledTimes(2);

    const rejecting = setup({ listFonts: () => Promise.reject(new Error('denied')) });
    rejecting.panel.open();
    const throwing = setup({
      listFonts: () => {
        throw new Error('no API');
      },
    });
    throwing.panel.open();
    await Promise.resolve();
    await Promise.resolve();
    expect(rejecting.root().querySelector('datalist')!.children.length).toBe(0);
    expect(throwing.root().querySelector('datalist')!.children.length).toBe(0);
  });
});
