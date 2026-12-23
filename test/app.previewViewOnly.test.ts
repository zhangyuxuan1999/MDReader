// @vitest-environment jsdom
// test/app.previewViewOnly.test.ts — CONTRACT §12.11 (2026-12-20): 预览 is for reading. The user's decision:
// 「「预览」模式我觉得就光看就行，没必要加编辑功能。现有的「预览」模式里的编辑功能你也先别删，留着说不定之后能用上。」
// Up to 0.3.0 an editor command (scope 'editor': 加粗 … 正文, 切换任务项, 查找, 跳转到行) acted in 预览: chosen in the
// palette, or from the toolbar outside a preview-edit session, it ran on the hidden CodeMirror at its caret and changed
// the document off screen (line 1 after a load); its key or its native menu item first switched 预览 → 分栏 and then
// acted there (so did the toolbar's 标题 1–3 during a session). Now none of them acts in
// 预览, from any path: the palette lists them dimmed after the rest (never run), their keys are consumed and run nothing,
// the menu's items do nothing, the toolbar's buttons are aria-disabled, registry.run refuses them. File, view, font-size
// and settings commands are unchanged there, and so are 编辑 and 分栏. The experimental 预览可编辑 keeps working as it
// did: during a session in 预览, 加粗 / 斜体 / 行内代码 / 链接 from the toolbar or the menu still go to the session
// (its own formatting, on screen); every other editor command does nothing (no commit, no mode switch); an editor-only
// key inside the session says why with a toast that no longer tells the reader to press Esc and the key again. Undo
// and redo (decided, CONTRACT §12.11): they stay, in every case — the keys as before, and 编辑 → 撤销 / 重做 now do in
// 预览 what ⌘Z / ⇧⌘Z do there (no mode switch, no focus) instead of switching to 分栏.
// Each case that pins changed behaviour fails on the 0.3.0 code; the controls (marked so) pass on both. Two cases come
// from the read-only review (CONTRACT §12.11): the palette open over a session that is still live (it has no route to
// the session, so 加粗 … 链接 are dimmed there too), and a session's end shown a moment later (no blink of the toolbar
// when a split or an undo inside the session resumes it); both also failed on this change before that fix. So did the
// palette's chosen entry and the last describe (an overlay opened from the session's link box) before the fix of
// 2026-12-22 (W7 step 6 of the check by hand); the box itself is tested in test/inlineEdit.test.ts. The very last describe
// is not about 预览: App's half of the input-method rule of the same day, here for this file's App.
// Fakes for the preview, scroll sync, the worker and the stores as in test/fs-load-pins.test.ts; the desktop's native
// menu through a fake bridge (window.mdrNative), whose emitCommand App hands to runShellCommand / runHistory.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LS_MODE, LS_PREVIEW_EDIT, type CommandId, type Mode, type OpenedFile, type PreviewApi, type PreviewOptions, type SaveResult } from '../src/shared/types';
import type { MdrNative } from '../src/shared/native';
import { shortcutKeyEvent } from '../src/app/previewEdit';
import { matchShortcut } from '../src/shared/keys';
import { installLayoutStubs } from './editor.helpers';
import { loadInlineEdit } from '../src/preview/inlineEditLoader';
// Rule L: the editing module is a chunk of its own; loaded first so App's start installs it at once.
await loadInlineEdit();

installLayoutStubs();
// jsdom has no canvas: say so quietly (isFontAvailable then counts every font as installed).
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const hoisted = vi.hoisted(() => ({
  preview: null as (PreviewApi & { calls: string[]; editable: boolean }) | null,
  previewOpts: null as PreviewOptions | null,
}));

vi.mock('../src/preview/createPreview', () => ({
  createPreview: (o: PreviewOptions) => {
    hoisted.previewOpts = o;
    const el = document.createElement('div');
    el.className = 'mdr-preview';
    o.parent.appendChild(el);
    const calls: string[] = [];
    const p = {
      el, calls, editable: false,
      applyStructure() {}, applyStructureDelta() {}, applyHtml() {}, applyOutline() {},
      blockCount: () => 1,
      blockAtLine: (line: number) => ({ index: 0, id: 1, startLine: line, lineCount: 1, kind: 0 as const }),
      // A section.md-block it shows is the block of source lines data-line for data-lines (1); anything else is none.
      blockOfElement: (node: Element) => {
        const w = node.closest?.<HTMLElement>('section.md-block') ?? null;
        if (!w || !el.contains(w)) return null;
        return { index: 0, id: Number(w.dataset.id ?? 1), startLine: Number(w.dataset.line ?? 1), lineCount: Number(w.dataset.lines ?? 1), kind: 0 as const };
      },
      elementOfBlock: (id: number) => el.querySelector<HTMLElement>(`section.md-block[data-id="${id}"]`),
      setPreviewEditable(on: boolean): void | Promise<boolean> { calls.push(`editable:${on}`); p.editable = on; },
      isPreviewEditable: () => p.editable,
      endEditSession() { calls.push('end'); },
      flushEditSession() { calls.push('flush'); },
      lineToScrollTop: () => 0,
      scrollTopToLine: () => ({ line: 1, fraction: 0 }),
      topVisible: () => ({ line: 1, fraction: 0 }),
      isLineVisible: () => true,
      scrollToLine() {},
      onScroll: () => () => {},
      setFocusLine() {},
      setVisible() {},
      mountAll: async () => {},
      dispose() {},
    };
    hoisted.preview = p;
    return p;
  },
}));
vi.mock('../src/preview/scrollSync', () => ({
  createScrollSync: () => ({ setEnabled() {}, syncNow() {}, dispose() {} }),
}));
vi.mock('../src/app/workerClient', () => ({
  createWorkerClient: () => ({
    setDoc() {}, edit() {}, viewport() {}, need() {}, setOptions() {}, draft() {},
    exportHtml: async () => '', resync() {}, dispose() {},
  }),
}));
vi.mock('../src/files/drafts', () => ({
  createDraftStore: () => ({ get: async () => undefined, del: async () => {} }),
}));
vi.mock('../src/files/recent', () => ({
  createRecentStore: () => ({
    list: async () => [], push: async () => {}, remove: async () => {},
    findByHandle: async () => undefined, findByPath: async () => undefined,
  }),
}));
vi.mock('../src/files/fileService', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/files/fileService')>();
  return {
    ...orig,
    // The desktop (window.mdrNative set): the real native service over the fake bridge; the web: a fake.
    createFileService: (recent: Parameters<typeof orig.createFileService>[0]) =>
      window.mdrNative ? orig.createFileService(recent) : {
        canSaveInPlace: true,
        newFile: (): OpenedFile => ({ docId: orig.UNTITLED_ID, name: '未命名.md', text: '', lastModified: 0, source: 'new' }),
        open: async () => null,
        openHandle: async () => { throw new Error('unused'); },
        fromDrop: async () => null,
        save: async (file: OpenedFile, text: string): Promise<SaveResult> => ({ ok: true, savedAt: Date.now(), file: { ...file, text } }),
        saveAs: async (text: string, name: string): Promise<SaveResult> =>
          ({ ok: true, savedAt: Date.now(), file: { docId: 'x', name, text, lastModified: 0, source: 'fsa' } }),
      },
  };
});

type App = Awaited<ReturnType<typeof import('../src/app/App').createApp>>;
let root: HTMLElement;
let app: App | null = null;

/** The desktop bridge (src/shared/native.ts) faked as in test/fs-load-pins.test.ts: `emitCommand` is a native menu
 *  item (CommandIds go to App's runShellCommand, 'edit.undo' / 'edit.redo' to its runHistory). */
type Bridge = MdrNative & { emitCommand(id: string): void };
let bridge: Bridge | null = null;
const fakeBridge = (): Bridge => {
  const cmds: Array<(id: string) => void> = [];
  return {
    platform: 'darwin',
    version: '0.3.0',
    openDialog: async () => null,
    saveDialog: async () => null,
    readFile: async (p: string) => { throw { code: 'ENOENT', message: `${p} 不存在` }; },
    writeFile: async () => ({ lastModified: 2 }),
    pathForFile: () => null,
    onOpenFile: () => () => {},
    onCommand(cb) {
      cmds.push(cb);
      return () => { cmds.splice(cmds.indexOf(cb), 1); };
    },
    resolveClose() {},
    setDocumentState() {},
    addRecent() {},
    emitCommand: (id) => cmds.slice().forEach((cb) => cb(id)),
  };
};

/** App started in `mode` with 预览可编辑 `edit` (stored, so the test-mode default does not decide), on the desktop
 *  (the fake bridge: the native menu is wired), TXT loaded. In 预览 the load leaves the focus where it was (<body>). */
const TXT = 'first line\n\nsecond line\n\nthird line\n';
const start = async (mode: Mode, edit: boolean): Promise<App> => {
  localStorage.setItem(LS_MODE, mode);
  localStorage.setItem(LS_PREVIEW_EDIT, edit ? '1' : '0');
  bridge = fakeBridge();
  window.mdrNative = bridge;
  root = document.createElement('div');
  document.body.appendChild(root);
  const { createApp } = await import('../src/app/App');
  app = await createApp(root);
  await app.loadText(TXT, 'doc.md');
  if (mode === 'preview') (document.activeElement as HTMLElement | null)?.blur?.();
  expect(app.layout.getMode()).toBe(mode);
  return app;
};
const stop = (): void => {
  app?.dispose();
  app = null;
  root?.remove();
  delete window.mdrNative;
  bridge = null;
  document.documentElement.removeAttribute('style');
  localStorage.clear();
  sessionStorage.clear();
};

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
/** Long enough for App to show that a session in 预览 ended (it waits a moment, in case the session resumes at once). */
const afterSessionEndShows = (): Promise<void> => new Promise((r) => setTimeout(r, 450));
const settle = async (n = 10): Promise<void> => { for (let i = 0; i < n; i++) await tick(); };
const toasts = (): string[] => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent ?? '');
const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('.mdr-settings');
const paletteEl = (): HTMLElement => root.querySelector<HTMLElement>('.mdr-palette')!;
const paletteInput = (): HTMLInputElement => root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
const paletteItems = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item')];
const toolbarBtn = (id: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(`.mdr-toolbar__btn[data-cmd="${id}"]`)!;
const cmPanel = (a: App): Element | null => a.editor.view.dom.querySelector('.cm-panel');
/** The key of `shortcut` (CodeMirror notation) as a keyboard sends it, dispatched on `target`; returns the event. */
const press = (target: EventTarget, shortcut: string): KeyboardEvent => {
  const e = shortcutKeyEvent(shortcut);
  target.dispatchEvent(e);
  return e;
};
const escape = (target: EventTarget): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
};

/** Every editor-scope command, as the registry has it (a command added later is covered without editing this file). */
const editorCommands = (a: App) => a.registry.list().filter((c) => c.scope === 'editor');
/** The 14 of 0.3.0: a new one must be placed in CONTRACT §12.11's table too. */
const EDITOR_IDS: CommandId[] = [
  'edit.bold', 'edit.italic', 'edit.code', 'edit.link',
  'edit.heading1', 'edit.heading2', 'edit.heading3', 'edit.heading4', 'edit.heading5', 'edit.heading6', 'edit.paragraph',
  'edit.toggleTask', 'edit.find', 'edit.gotoLine',
];
/** On the toolbar (CONTRACT §12.4's order). */
const TOOLBAR_EDITOR_IDS: CommandId[] = ['edit.bold', 'edit.italic', 'edit.code', 'edit.link', 'edit.heading1', 'edit.heading2', 'edit.heading3'];
const SESSION_FORMAT: CommandId[] = ['edit.bold', 'edit.italic', 'edit.code', 'edit.link'];

/** The focused element, short enough to read in a failure (tag, classes) and still told apart from another one with the
 *  same tag and classes (a number per element). */
const elementNumbers = new WeakMap<Element, number>();
let numbered = 0;
const focusName = (): string => {
  const el = document.activeElement;
  if (!el) return 'none';
  if (!elementNumbers.has(el)) elementNumbers.set(el, ++numbered);
  const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
  return `${el.tagName.toLowerCase()}${cls}#${elementNumbers.get(el)}`;
};

/** What a command could have changed: the document, the mode, CodeMirror's selection, the focus, a CodeMirror panel,
 *  a toast, the preview's session calls. */
const state = (a: App) => ({
  text: a.getText(),
  mode: a.layout.getMode(),
  selection: a.editor.view.state.selection.main.toJSON(),
  focus: focusName(),
  editorFocused: a.editor.hasFocus(),
  panel: cmPanel(a) !== null,
  toasts: toasts().length,
  calls: hoisted.preview!.calls.length,
});

/** A preview-edit session in the block of line `line` (data-id 7), the focus in it, as inlineEdit.ts makes one; the fake
 *  preview's endEditSession ends it the way Chromium leaves it (the block blurred, no longer editable, the bus told). */
const session = (a: App, line = 3): HTMLElement => {
  const block = document.createElement('section');
  block.className = 'md-block is-editing';
  block.dataset.id = '7';
  block.dataset.line = String(line);
  block.setAttribute('contenteditable', 'true');
  block.textContent = 'second line';
  hoisted.preview!.el.appendChild(block);
  block.focus();
  const p = hoisted.preview!;
  p.endEditSession = () => {
    p.calls.push('end');
    if (!block.hasAttribute('contenteditable')) return;
    if (document.activeElement === block) block.blur();
    block.removeAttribute('contenteditable');
    block.classList.remove('is-editing');
    a.bus.emit('previewEdit:session', { id: null });
  };
  a.bus.emit('previewEdit:session', { id: 7 });
  p.calls.length = 0;
  return block;
};
/** The keydowns `el` receives (what App forwards to a session). */
const keysOn = (el: HTMLElement): KeyboardEvent[] => {
  const got: KeyboardEvent[] = [];
  el.addEventListener('keydown', (e) => got.push(e));
  return got;
};

describe('预览, 预览可编辑 off: no editor command acts, from any path', () => {
  it('the registry has the 14 editor commands this file and CONTRACT §12.11 know (control)', async () => {
    const a = await start('preview', false);
    expect(editorCommands(a).map((c) => c.id).sort()).toEqual([...EDITOR_IDS].sort());
    expect(editorCommands(a).every((c) => !!c.shortcut)).toBe(true);
  });

  it('their keys, pressed where the reader is (<body>, the preview, the toolbar, the TOC), are consumed and change nothing — no switch to 分栏, no panel, no toast', async () => {
    const a = await start('preview', false);
    const where: Array<[string, EventTarget]> = [
      ['body', document.body],
      ['preview', hoisted.preview!.el],
      ['toolbar', toolbarBtn('view.mode.preview')],
      ['toc', root.querySelector('.mdr-pane--toc') ?? document.body],
    ];
    for (const [at, target] of where) {
      for (const c of editorCommands(a)) {
        const before = state(a);
        const e = press(target, c.shortcut!);
        await settle(3);   // 链接 reads the clipboard first (async)
        expect(e.defaultPrevented, `${c.id} at ${at}: consumed (on macOS an unconsumed key reaches the menu)`).toBe(true);
        expect(state(a), `${c.id} at ${at}`).toEqual(before);
      }
    }
    expect(a.getText()).toBe(TXT);
  });

  it('registry.run refuses them (false) and the document stays as it is', async () => {
    const a = await start('preview', false);
    for (const id of EDITOR_IDS) expect(a.registry.run(id), id).toBe(false);
    await settle();
    expect(a.getText()).toBe(TXT);
    expect(cmPanel(a)).toBeNull();
    expect(a.layout.getMode()).toBe('preview');
  });

  it('the palette lists them dimmed after every other command; Enter on the first entry runs a command that works; a dimmed one never runs', async () => {
    const a = await start('preview', false);
    a.registry.run('view.palette');
    expect(paletteEl().hidden).toBe(false);
    const ids = paletteItems().map((li) => li.dataset.cmd as CommandId);
    const globals = a.registry.list().filter((c) => c.scope === 'global').map((c) => c.id);
    // Every command is there; the runnable ones first (in registry order), the editor commands last, dimmed.
    expect(ids.slice(0, globals.length)).toEqual(globals);
    expect(ids.slice(globals.length).sort()).toEqual([...EDITOR_IDS].sort());
    for (const li of paletteItems()) expect(li.classList.contains('is-disabled'), li.dataset.cmd).toBe(li.dataset.cmd!.startsWith('edit.'));
    expect(paletteItems()[0].classList.contains('is-active')).toBe(true);
    // 加粗 found by its name: dimmed; Enter and a click do nothing, the palette stays open.
    paletteInput().value = '加粗';
    paletteInput().dispatchEvent(new Event('input'));
    expect(paletteItems().map((li) => li.dataset.cmd)).toEqual(['edit.bold']);
    expect(paletteItems()[0].classList.contains('is-disabled')).toBe(true);
    const before = state(a);
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    paletteItems()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(state(a)).toEqual(before);
    expect(paletteEl().hidden).toBe(false);
    escape(paletteInput());
    expect(paletteEl().hidden).toBe(true);
    expect(document.activeElement).toBe(document.body);
    expect(a.getText()).toBe(TXT);
  });

  it('the toolbar\'s editor buttons are aria-disabled (focusable, not `disabled`); a click changes nothing; the other buttons stay live', async () => {
    const a = await start('preview', false);
    for (const id of TOOLBAR_EDITOR_IDS) {
      const b = toolbarBtn(id);
      expect(b.getAttribute('aria-disabled'), id).toBe('true');
      expect(b.disabled, id).toBe(false);
      const before = state(a);
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      b.click();
      await settle(3);
      expect(state(a), id).toEqual(before);
    }
    for (const b of root.querySelectorAll<HTMLButtonElement>('.mdr-toolbar__btn')) {
      if (b.dataset.cmd?.startsWith('edit.')) continue;
      if (b.dataset.cmd === 'view.fontSmaller' || b.dataset.cmd === 'view.fontLarger') continue;   // their own bound marking
      expect(b.hasAttribute('aria-disabled'), b.dataset.cmd).toBe(false);
      expect(b.disabled, b.dataset.cmd).toBe(false);
    }
  });

  it('the native menu\'s editor items do nothing (no switch to 分栏, no panel), with 设置 open too, which stays open', async () => {
    const a = await start('preview', false);
    for (const id of EDITOR_IDS) {
      const before = state(a);
      bridge!.emitCommand(id);
      await settle(3);
      expect(state(a), id).toEqual(before);
    }
    a.registry.run('view.settings');
    expect(panel()).not.toBeNull();
    const focus = document.activeElement;
    for (const id of EDITOR_IDS) {
      bridge!.emitCommand(id);
      await settle(3);
      expect(panel(), `${id}: 设置 stays open`).not.toBeNull();
      expect(document.activeElement, id).toBe(focus);
    }
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
  });

  it('control: view, file, font-size and settings commands still work in 预览 — keys, menu, palette', async () => {
    const a = await start('preview', false);
    const size = a.typography.state().size;
    expect(press(document.body, 'Mod-=').defaultPrevented).toBe(true);
    expect(a.typography.state().size).toBe(size + 1);
    bridge!.emitCommand('view.fontSmaller');
    expect(a.typography.state().size).toBe(size);
    const theme = document.documentElement.dataset.theme;
    press(document.body, 'Mod-Shift-l');
    expect(document.documentElement.dataset.theme).not.toBe(theme);
    // The palette runs a global command (its first entries are the runnable ones).
    a.registry.run('view.palette');
    paletteInput().value = '目录';
    paletteInput().dispatchEvent(new Event('input'));
    const toc = root.dataset.toc;   // the layout's root is .mdr-app itself
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(paletteEl().hidden).toBe(true);
    expect(root.dataset.toc).not.toBe(toc);
    bridge!.emitCommand('view.settings');
    expect(panel()).not.toBeNull();
    escape(panel()!);
    expect(panel()).toBeNull();
    // ⌘/ leaves 预览 (cycle: 预览 → 编辑); the menu's 分栏 too.
    press(document.body, 'Mod-/');
    expect(a.layout.getMode()).toBe('edit');
    a.registry.run('view.mode.preview');
    bridge!.emitCommand('view.mode.split');
    expect(a.layout.getMode()).toBe('split');
    expect(a.getText()).toBe(TXT);
  });

  // CONTRACT §12.14 (m): up to 0.3.2 空格, PageDown, the arrows and End did nothing here until the reader had pressed in the text.
  it('the keys that scroll, with nothing focused, are the preview\'s; not under 设置, the palette or a question, and not in 编辑 / 分栏', async () => {
    const a = await start('preview', false);
    const pane = hoisted.preview!.el;
    const given = (): boolean => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }));
      const got = document.activeElement === pane;
      document.dispatchEvent(new KeyboardEvent('keyup', { key: 'PageDown', bubbles: true }));
      return got;
    };
    expect(given()).toBe(true);
    for (const id of ['view.settings', 'view.palette'] as const) {
      a.registry.run(id);
      expect(given(), id).toBe(false);
      escape(id === 'view.settings' ? panel()! : paletteInput());
      expect(given(), `${id} closed`).toBe(true);
    }
    const question = root.querySelector('.mdr-overlay')!.appendChild(document.createElement('div'));
    question.className = 'mdr-dialog';
    expect(given(), 'a question').toBe(false);
    question.remove();
    for (const mode of ['edit', 'split'] as const) { a.registry.run(`view.mode.${mode}`); expect(given(), mode).toBe(false); }
    a.registry.run('view.mode.preview');
    expect(given(), 'back in 预览').toBe(true);
    expect(a.getText()).toBe(TXT);
  });

  it('undo / redo stay: ⌘Z / ⇧⌘Z as before, and 编辑 → 撤销 / 重做 now do the same in place — no switch to 分栏, the editor not focused', async () => {
    const a = await start('split', false);
    a.editor.view.dispatch({ changes: { from: 0, insert: 'X' }, userEvent: 'input.type' });
    expect(a.getText()).toBe(`X${TXT}`);
    a.registry.run('view.mode.preview');
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(press(document.body, 'Mod-z').defaultPrevented).toBe(true);
    expect(a.getText()).toBe(TXT);
    press(document.body, 'Mod-Shift-z');
    expect(a.getText()).toBe(`X${TXT}`);
    expect(a.layout.getMode()).toBe('preview');
    // The menu's items: the same steps, still in 预览, the focus still on <body>.
    bridge!.emitCommand('edit.undo');
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
    expect(a.editor.hasFocus()).toBe(false);
    expect(document.activeElement).toBe(document.body);
    bridge!.emitCommand('edit.redo');
    expect(a.getText()).toBe(`X${TXT}`);
    expect(a.layout.getMode()).toBe('preview');
    expect(a.editor.hasFocus()).toBe(false);
  });

  it('leaving 预览 makes them live again: the toolbar buttons, the palette, the keys (switching back dims them again)', async () => {
    const a = await start('preview', false);
    expect(toolbarBtn('edit.bold').getAttribute('aria-disabled')).toBe('true');
    a.registry.run('view.mode.split');
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).hasAttribute('aria-disabled'), id).toBe(false);
    expect(a.registry.get('edit.bold')!.enabled?.()).not.toBe(false);
    a.registry.run('view.mode.preview');
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).getAttribute('aria-disabled'), id).toBe('true');
    a.registry.run('view.mode.edit');
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).hasAttribute('aria-disabled'), id).toBe(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
    press(document.body, 'Mod-b');
    expect(a.editor.hasFocus()).toBe(true);
    expect(a.getText()).toBe(`****${TXT}`);
  });
});

describe('编辑 and 分栏 are unchanged (controls)', () => {
  for (const mode of ['edit', 'split'] as const) {
    it(`${mode}: a key from <body> focuses the editor and acts; the menu's 查找… opens CodeMirror's panel; the palette lists editor commands undimmed; the toolbar's buttons are live; 撤销 from the menu focuses the editor`, async () => {
      const a = await start(mode, true);
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(press(document.body, 'Mod-1').defaultPrevented).toBe(true);
      expect(a.editor.hasFocus()).toBe(true);
      expect(a.getText()).toBe(`# ${TXT}`);
      expect(a.layout.getMode()).toBe(mode);
      bridge!.emitCommand('edit.find');
      expect(cmPanel(a)).not.toBeNull();
      expect(a.layout.getMode()).toBe(mode);
      for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).hasAttribute('aria-disabled'), id).toBe(false);
      (document.activeElement as HTMLElement | null)?.blur?.();
      bridge!.emitCommand('edit.undo');
      expect(a.getText()).toBe(TXT);
      expect(a.editor.hasFocus()).toBe(true);
      a.registry.run('view.palette');
      expect(paletteItems().filter((li) => li.classList.contains('is-disabled'))).toHaveLength(0);
      expect(paletteItems().map((li) => li.dataset.cmd).filter((id) => id!.startsWith('edit.')).sort()).toEqual([...EDITOR_IDS].sort());
      escape(paletteInput());
    });
  }

  it('分栏 with a live session: the toolbar\'s 标题 1 and the menu\'s 标题 1 commit it and act on its block, as before', async () => {
    for (const via of ['toolbar', 'menu'] as const) {
      const a = await start('split', true);
      session(a, 3);
      if (via === 'toolbar') toolbarBtn('edit.heading1').click();
      else bridge!.emitCommand('edit.heading1');
      expect(hoisted.preview!.calls[0], via).toBe('end');
      expect(a.getText(), via).toBe('first line\n\n# second line\n\nthird line\n');
      expect(a.layout.getMode(), via).toBe('split');
      stop();
      document.body.replaceChildren();
    }
  });
});

describe('预览 with 预览可编辑 on: a session keeps its own formatting; nothing else acts, during it or after it', () => {
  it('during a session the toolbar\'s 加粗 / 斜体 / 行内代码 / 链接 are live and go to the session; 标题 1–3 are aria-disabled and do nothing — the session is not ended', async () => {
    const a = await start('preview', true);
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).getAttribute('aria-disabled'), `${id} before the session`).toBe('true');
    const block = session(a);
    const got = keysOn(block);
    for (const id of TOOLBAR_EDITOR_IDS) {
      expect(toolbarBtn(id).hasAttribute('aria-disabled'), id).toBe(!SESSION_FORMAT.includes(id));
    }
    for (const id of SESSION_FORMAT) {
      const n = got.length;
      toolbarBtn(id).click();
      expect(got.length, id).toBe(n + 1);
      expect(matchShortcut(got[n], a.registry.get(id)!.shortcut!), id).toBe(true);
    }
    for (const id of ['edit.heading1', 'edit.heading2', 'edit.heading3'] as const) {
      const before = state(a);
      toolbarBtn(id).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      toolbarBtn(id).click();
      expect(state(a), id).toEqual(before);
      expect(block.hasAttribute('contenteditable'), `${id}: the session goes on`).toBe(true);
    }
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
    // The session ends: all seven are aria-disabled again, a moment later (a session that resumes at once does not blink
    // them: see the case below).
    hoisted.preview!.endEditSession();
    await afterSessionEndShows();
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).getAttribute('aria-disabled'), `${id} after the session`).toBe('true');
  });

  it('during a session: ⌘B pressed outside it still goes to it; ⌘1 pressed outside it does nothing (no commit, no switch to 分栏)', async () => {
    const a = await start('preview', true);
    const block = session(a);
    const got = keysOn(block);
    expect(press(document.body, 'Mod-b').defaultPrevented).toBe(true);
    expect(got).toHaveLength(1);
    for (const sc of ['Mod-1', 'Mod-0', 'Mod-Shift-x', 'Mod-f', 'Mod-Alt-g']) {
      const before = state(a);
      expect(press(document.body, sc).defaultPrevented, sc).toBe(true);
      expect(state(a), sc).toEqual(before);
    }
    expect(got).toHaveLength(1);
    expect(block.hasAttribute('contenteditable')).toBe(true);
    expect(a.getText()).toBe(TXT);
  });

  it('during a session: an editor-only key inside it is consumed and says that it is not available in 预览 — no longer "press Esc, then the key"', async () => {
    const a = await start('preview', true);
    const block = session(a);
    const e = press(block, 'Mod-1');
    expect(e.defaultPrevented).toBe(true);
    expect(toasts()).toEqual(['标题 1：预览中不可用，请切换到编辑或分栏']);
    expect(hoisted.preview!.calls).toEqual([]);
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
  });

  it('control: in 分栏 the same key inside a session keeps its old toast (Esc, then the key works there)', async () => {
    const a = await start('split', true);
    const block = session(a);
    press(block, 'Mod-1');
    expect(toasts()).toEqual(['标题 1：预览编辑中不可用，按 Esc 结束编辑后再按']);
  });

  it('during a session: the menu\'s 加粗 … 链接 go to the session; its other editor items do nothing (no commit, no switch); 撤销 goes to the session', async () => {
    const a = await start('preview', true);
    const block = session(a);
    const got = keysOn(block);
    for (const id of SESSION_FORMAT) {
      const n = got.length;
      bridge!.emitCommand(id);
      expect(got.length, id).toBe(n + 1);
      expect(matchShortcut(got[n], a.registry.get(id)!.shortcut!), id).toBe(true);
    }
    for (const id of EDITOR_IDS.filter((x) => !SESSION_FORMAT.includes(x))) {
      const before = state(a);
      bridge!.emitCommand(id);
      await settle(3);
      expect(state(a), id).toEqual(before);
      expect(block.hasAttribute('contenteditable'), id).toBe(true);
    }
    const n = got.length;
    bridge!.emitCommand('edit.undo');
    expect(got.length).toBe(n + 1);
    expect(matchShortcut(got[n], 'Mod-z')).toBe(true);
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
  });

  it('right after a session: ⌘B and the menu\'s 标题 1 do nothing; ⌘Z and 编辑 → 撤销 undo its write in place (the quiet route: no switch, no focus)', async () => {
    const a = await start('preview', true);
    session(a);
    // The session's write (PreviewSourceAccess.replace, as inlineEdit.ts writes), then the session ends.
    hoisted.previewOpts!.source!.replace(3, 1, 'second line edited');
    const edited = 'first line\n\nsecond line edited\n\nthird line\n';
    expect(a.getText()).toBe(edited);
    hoisted.preview!.endEditSession();
    expect(document.activeElement).toBe(document.body);
    for (const [label, act] of [['⌘B', () => press(document.body, 'Mod-b')], ['menu 标题 1', () => bridge!.emitCommand('edit.heading1')]] as const) {
      const before = state(a);
      act();
      await settle(3);
      expect(state(a), label).toEqual(before);
    }
    press(document.body, 'Mod-z');
    expect(a.getText()).toBe(TXT);
    press(document.body, 'Mod-Shift-z');
    expect(a.getText()).toBe(edited);
    bridge!.emitCommand('edit.undo');
    expect(a.getText()).toBe(TXT);
    expect(a.layout.getMode()).toBe('preview');
    expect(a.editor.hasFocus()).toBe(false);
    bridge!.emitCommand('edit.redo');
    expect(a.getText()).toBe(edited);
    expect(a.layout.getMode()).toBe('preview');
    expect(a.editor.hasFocus()).toBe(false);
  });

  it('the palette opened from a session lists the editor commands dimmed, none of them runs, and Escape leaves the focus on <body>', async () => {
    const a = await start('preview', true);
    const block = session(a);
    a.registry.run('view.palette');
    hoisted.preview!.endEditSession();   // the palette's input took the focus: the session ends on its focusout
    expect(block.hasAttribute('contenteditable')).toBe(false);
    const dimmed = paletteItems().filter((li) => li.classList.contains('is-disabled')).map((li) => li.dataset.cmd).sort();
    expect(dimmed).toEqual([...EDITOR_IDS].sort());
    paletteInput().value = '标题 1';
    paletteInput().dispatchEvent(new Event('input'));
    expect(paletteItems()[0].dataset.cmd).toBe('edit.heading1');
    const before = a.getText();
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(paletteEl().hidden).toBe(false);
    expect(a.getText()).toBe(before);
    escape(paletteInput());
    expect(document.activeElement).toBe(document.body);
    expect(a.layout.getMode()).toBe('preview');
  });

  it('设置 opened from a session, then the menu\'s 标题 1 / 查找…: nothing — 设置 stays open, no placement, no switch to 分栏', async () => {
    const a = await start('preview', true);
    session(a);
    a.registry.run('view.settings');
    expect(panel()).not.toBeNull();
    const head = a.editor.view.state.selection.main.head;
    const focus = document.activeElement;
    for (const id of ['edit.heading1', 'edit.find', 'edit.bold'] as const) {
      bridge!.emitCommand(id);
      await settle(3);
      expect(panel(), id).not.toBeNull();
      expect(document.activeElement, id).toBe(focus);
      expect(a.editor.view.state.selection.main.head, id).toBe(head);
      expect(a.layout.getMode(), id).toBe('preview');
      expect(cmPanel(a), id).toBeNull();
    }
    expect(a.getText()).toBe(TXT);
  });

  it('the palette open over a session that is still live (the tick before it ends, a window without the focus) lists 加粗 … 链接 dimmed too and runs none of them on the hidden editor', async () => {
    const a = await start('preview', true);
    const block = session(a);
    const got = keysOn(block);
    // The fake ends a session only by hand: it stays live under the palette, as inlineEdit's does for the tick before the
    // block's focusout ends it, and for as long as the window has no focus.
    a.registry.run('view.palette');
    expect(paletteEl().hidden).toBe(false);
    expect(block.hasAttribute('contenteditable')).toBe(true);
    const dimmed = paletteItems().filter((li) => li.classList.contains('is-disabled')).map((li) => li.dataset.cmd).sort();
    expect(dimmed).toEqual([...EDITOR_IDS].sort());
    for (const name of ['加粗', '链接']) {
      paletteInput().value = name;
      paletteInput().dispatchEvent(new Event('input'));
      expect(paletteItems()[0].classList.contains('is-disabled'), name).toBe(true);
      const before = state(a);
      paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      paletteItems()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle(3);   // 链接 reads the clipboard first (async)
      expect(state(a), name).toEqual(before);
      expect(paletteEl().hidden, name).toBe(false);
    }
    // The native menu's 加粗 while the palette is open: nothing either (no route to the session through the palette).
    const before = state(a);
    bridge!.emitCommand('edit.bold');
    await settle(3);
    expect(state(a)).toEqual(before);
    expect(got).toHaveLength(0);
    expect(a.getText()).toBe(TXT);
    // Closed: the session's 加粗 goes to it again (the toolbar's button is live and routes it).
    escape(paletteInput());
    expect(paletteEl().hidden).toBe(true);
    expect(block.hasAttribute('contenteditable')).toBe(true);
    expect(toolbarBtn('edit.bold').hasAttribute('aria-disabled')).toBe(false);
    toolbarBtn('edit.bold').click();
    expect(got).toHaveLength(1);
    expect(matchShortcut(got[0], 'Mod-b')).toBe(true);
    expect(a.getText()).toBe(TXT);
  });

  it('an entry chosen with ↓ in the palette opened from a session stays chosen when the session\'s end is shown a moment later', async () => {
    const a = await start('preview', true);
    session(a);
    a.registry.run('view.palette');
    hoisted.preview!.endEditSession();   // the palette's input took the focus
    for (let i = 0; i < 3; i++) paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    const chosen = (): string[] => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item.is-active')].map((li) => li.dataset.cmd!);
    const before = chosen();
    const list = paletteItems();
    expect(before).toEqual([list[3].dataset.cmd]);
    await afterSessionEndShows();
    // The list is as it was, down to its elements: made again, the one under a resting pointer would become the chosen one.
    expect(chosen()).toEqual(before);
    expect(paletteItems().every((li, i) => li === list[i])).toBe(true);
    // A switch to 分栏 behind the palette does change the list: 加粗 … are live and in
    // their place again. The entry chosen stays the chosen one.
    a.registry.run('view.mode.split');
    expect(paletteItems().some((li) => li.classList.contains('is-disabled'))).toBe(false);
    expect(chosen()).toEqual(before);
    expect(paletteItems()[3].dataset.cmd).not.toBe(before[0]);
  });

  it('the menu\'s 预览 with the palette open: nothing chosen, the first entry is highlighted, one that runs; an entry chosen with ↓ stays, dimmed', async () => {
    const a = await start('split', true);
    const active = (): string[] => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item.is-active')].map((li) => li.dataset.cmd!);
    a.registry.run('view.palette');
    const first = paletteItems()[0].dataset.cmd!;
    expect(active()).toEqual([first]);
    expect(a.registry.get(first)!.scope, 'the default entry in 分栏 is an editor command').toBe('editor');
    bridge!.emitCommand('view.mode.preview');
    expect(paletteEl().hidden).toBe(false);
    expect(active()).toEqual([paletteItems()[0].dataset.cmd]);
    expect(paletteItems()[0].classList.contains('is-disabled')).toBe(false);
    escape(paletteInput());
    // An entry the reader did move to is theirs, dimmed or not: Enter runs no other command instead.
    bridge!.emitCommand('view.mode.split');
    a.registry.run('view.palette');
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    const chosen = active();
    expect(a.registry.get(chosen[0])!.scope).toBe('editor');
    bridge!.emitCommand('view.mode.preview');
    expect(active()).toEqual(chosen);
    const before = state(a);
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle(3);
    expect(paletteEl().hidden).toBe(false);
    expect(state(a)).toEqual(before);
  });

  it('a session that ends and resumes at once (Enter splitting its block, ⌘Z inside it) does not blink the toolbar: 加粗 … 链接 stay live; one that really ends dims them a moment later', async () => {
    const a = await start('preview', true);
    session(a);
    const dims: string[] = [];
    const mo = new MutationObserver(() => {
      for (const id of SESSION_FORMAT) if (toolbarBtn(id).getAttribute('aria-disabled') === 'true') dims.push(id);
    });
    for (const id of SESSION_FORMAT) mo.observe(toolbarBtn(id), { attributes: true, attributeFilter: ['aria-disabled'] });
    // inlineEdit's flush after a split: teardown (no session), then, once the worker has answered and the new block is
    // mounted, a session in it (begin).
    a.bus.emit('previewEdit:session', { id: null });
    await settle(5);
    expect(a.registry.get('edit.bold')!.enabled!(), 'nothing runs in the gap').toBe(false);
    a.bus.emit('previewEdit:session', { id: 8 });
    await afterSessionEndShows();
    mo.disconnect();
    expect(dims).toEqual([]);
    for (const id of SESSION_FORMAT) expect(toolbarBtn(id).hasAttribute('aria-disabled'), id).toBe(false);
    // The session ends for good (Esc, a click elsewhere): dimmed, a moment later.
    a.bus.emit('previewEdit:session', { id: null });
    await afterSessionEndShows();
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).getAttribute('aria-disabled'), id).toBe('true');
    // Leaving 预览 right after a session's end shows the new mode at once (no late refresh undoes it).
    a.bus.emit('previewEdit:session', { id: 9 });
    a.bus.emit('previewEdit:session', { id: null });
    a.registry.run('view.mode.split');
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).hasAttribute('aria-disabled'), `${id} in 分栏`).toBe(false);
    await afterSessionEndShows();
    for (const id of TOOLBAR_EDITOR_IDS) expect(toolbarBtn(id).hasAttribute('aria-disabled'), `${id} in 分栏, later`).toBe(false);
  });
});

// Gemini's check (W7 step 6, 2026-12-21) and its neighbours. The link box (⌘K) of a session sits beside the session's
// block, not in it, and goes away with the session. An overlay opened from it took no block for that session: in 分栏 a
// 标题 1 chosen in the palette, or in the menu with 设置 open, changed the line of CodeMirror's old caret (line 1 after a
// load), and Escape gave that caret the keyboard. It now acts as one opened from the block (CONTRACT §12.6). That the
// overlay keeps the focus is inlineEdit.ts's half: test/inlineEdit.test.ts, "the link box (⌘K): where
// the focus goes when it leaves the box".
describe('an overlay opened from the session\'s link box (⌘K) acts as one opened from its block', () => {
  /** The link box of `session`'s block, as inlineEdit.ts makes it, with the focus; the session's end takes it away. */
  const linkBox = (): HTMLInputElement => {
    const p = hoisted.preview!;
    const box = document.createElement('div');
    box.className = 'mdr-preview__link-input';
    box.setAttribute('data-mdr-ui', '');
    const input = document.createElement('input');
    input.type = 'url';
    box.appendChild(input);
    p.el.appendChild(box);
    input.focus();
    expect(document.activeElement).toBe(input);
    const end = p.endEditSession;
    p.endEditSession = () => { box.remove(); end.call(p); };
    return input;
  };
  /** `overlay` opened with the link box focused; the session over by then (view.settings commits it, the palette's field
   *  took the focus from it). CodeMirror's caret is on line 1, where the load left it. */
  const openFromLinkBox = async (mode: Mode, overlay: 'palette' | 'settings'): Promise<App> => {
    const a = await start(mode, true);
    session(a, 3);
    const input = linkBox();
    expect(press(input, overlay === 'palette' ? 'Mod-Shift-p' : 'Mod-,').defaultPrevented).toBe(true);
    if (overlay === 'palette') {
      expect(document.activeElement).toBe(paletteInput());
      hoisted.preview!.endEditSession();
    }
    expect(input.isConnected).toBe(false);
    expect(overlay === 'palette' ? !paletteEl().hidden : panel() !== null).toBe(true);
    expect(a.editor.view.state.selection.main.head).toBe(0);
    return a;
  };
  const ON_ITS_BLOCK = 'first line\n\n# second line\n\nthird line\n';

  for (const overlay of ['palette', 'settings'] as const) {
    it(`${overlay}: Escape leaves the focus on <body> in 分栏 and 预览; CodeMirror's old caret does not get the keyboard`, async () => {
      for (const mode of ['split', 'preview'] as const) {
        const a = await openFromLinkBox(mode, overlay);
        escape(overlay === 'palette' ? paletteInput() : panel()!);
        expect(overlay === 'palette' ? paletteEl().hidden : panel() === null, mode).toBe(true);
        expect(document.activeElement, mode).toBe(document.body);
        expect(a.getText(), mode).toBe(TXT);
        stop();
      }
    });

    it(`${overlay} open in 分栏: the menu's 标题 1 acts on the block that was being edited, not on line 1`, async () => {
      const a = await openFromLinkBox('split', overlay);
      bridge!.emitCommand('edit.heading1');
      expect(a.getText()).toBe(ON_ITS_BLOCK);
    });
  }

  it('标题 1 chosen in the palette in 分栏 acts on that block too', async () => {
    const a = await openFromLinkBox('split', 'palette');
    paletteInput().value = '标题 1';
    paletteInput().dispatchEvent(new Event('input'));
    paletteInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(paletteEl().hidden).toBe(true);
    expect(a.getText()).toBe(ON_ITS_BLOCK);
  });
});

// While an input method composes, Escape drops the letters typed so far. App's document listener took it too and closed
// the narrow window's TOC overlay, wherever the letters were typed (0.3.0 did the same).
describe('an input method\'s Escape', () => {
  it('leaves the narrow window\'s TOC overlay open, composed in the editor, the preview or 设置; the next Escape closes it', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 900px'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      const a = await start('split', true);
      const shown = (): string | null => toolbarBtn('view.toggleToc').getAttribute('aria-pressed');
      const send = (target: EventTarget, init: KeyboardEventInit): void => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
      };
      const fields: Array<[string, () => EventTarget]> = [
        ['the editor', () => a.editor.view.contentDOM],
        ['a session\'s block', () => session(a)],
        ['a field of 设置', () => { a.registry.run('view.settings'); return panel()!.querySelector('input')!; }],
      ];
      for (const [name, field] of fields) {
        const target = field();
        if (shown() !== 'true') a.registry.run('view.toggleToc');
        expect(shown(), name).toBe('true');
        // Chromium and Firefox say isComposing; Safari sends the key after compositionend, with keyCode 229 only.
        for (const ime of [{ isComposing: true }, { keyCode: 229 }] as KeyboardEventInit[]) {
          send(target, ime);
          expect(shown(), `${name} ${JSON.stringify(ime)}`).toBe('true');
        }
      }
      send(document.body, { keyCode: 27 });
      expect(shown()).toBe('false');
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});
