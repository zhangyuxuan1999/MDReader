// @vitest-environment jsdom
// test/fs-app-settings.test.ts — CONTRACT §12.6 / §12.7, the App half of 设置: ⌘, and the gear open the real panel over
// the real App; what it changes persists (or keeps this window's offset); view.settings first closes the palette and
// commits a live preview-edit session; the 预览可编辑 switch is the ⌘⇧E controller; focus comes back where it was (on
// <body> when the reader had clicked the preview), or to the editor when that element left the document and is not a
// preview block; from the block of a session the opening ended (设置 and the palette alike; still in the document or
// re-rendered meanwhile) it stays on <body>, whether or not the session typed and wherever CodeMirror's caret is (fix
// round 3); an editor command chosen in the palette from such a block, or from the native menu while 设置 or the
// palette is open after such a session, acts on that block; dispose takes the panel with it and every listener. Fakes
// for the preview, scroll sync, the worker and the stores, as in test/app.previewEdit.test.ts; a fake desktop bridge
// for the native menu, as in test/native.wiring.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LS_MODE, LS_PREVIEW_EDIT, type OpenedFile, type PreviewApi, type PreviewOptions, type SaveResult } from '../src/shared/types';
import type { MdrNative } from '../src/shared/native';
import { PREVIEW_EDIT_T } from '../src/app/previewEdit';
import { installLayoutStubs } from './editor.helpers';
import { loadInlineEdit } from '../src/preview/inlineEditLoader';
// Rule L: the editing module is a chunk of its own; loaded first so App's start installs it at once.
await loadInlineEdit();

installLayoutStubs();
// jsdom has no canvas: say so quietly (isFontAvailable then counts every font as installed, as it does in jsdom anyway).
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const hoisted = vi.hoisted(() => ({
  preview: null as (PreviewApi & { calls: string[]; editable: boolean }) | null,
  /** What a drop of a markdown file reads (the file service's fromDrop); null: nothing usable. */
  dropFile: null as OpenedFile | null,
  /** While set, the file service's save waits for it (a save in flight). */
  saveGate: null as Promise<void> | null,
  /** What the 打开… panel returns (the file service's open); null: the panel was cancelled. */
  picked: null as OpenedFile | null,
}));

vi.mock('../src/preview/createPreview', () => ({
  createPreview: (o: PreviewOptions) => {
    const el = document.createElement('div');
    el.className = 'mdr-preview';
    o.parent.appendChild(el);
    const calls: string[] = [];
    const p = {
      el, calls, editable: false,
      applyStructure() {}, applyStructureDelta() {}, applyHtml() {}, applyOutline() {},
      blockCount: () => 1,
      blockAtLine: (line: number) => ({ index: 0, id: 1, startLine: line, lineCount: 1, kind: 0 as const }),
      // createPreview's answer: a section.md-block it shows is the block of source lines data-line (3 when not given:
      // "hello world" in the texts below) for data-lines (1); anything else, or a block no longer in it, is none.
      blockOfElement: (node: Element) => {
        const w = node.closest?.<HTMLElement>('section.md-block') ?? null;
        if (!w || !el.contains(w)) return null;
        return { index: 0, id: Number(w.dataset.id ?? 1), startLine: Number(w.dataset.line ?? 3), lineCount: Number(w.dataset.lines ?? 1), kind: 0 as const };
      },
      // The section.md-block it shows under that data-id (a block re-rendered in place gets a new element, same id).
      elementOfBlock: (id: number) => el.querySelector<HTMLElement>(`section.md-block[data-id="${id}"]`),
      setPreviewEditable(on: boolean): void | Promise<boolean> { calls.push(`editable:${on}`); p.editable = on; },
      isPreviewEditable: () => p.editable,
      // Whether 设置 was already on screen when the session was ended.
      endEditSession() { calls.push(`end${document.querySelector('.mdr-settings') ? ':after-open' : ''}`); },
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
    createFileService: () => ({
      canSaveInPlace: true,
      newFile: (): OpenedFile => ({ docId: orig.UNTITLED_ID, name: '未命名.md', text: '', lastModified: 0, source: 'new' }),
      open: async () => hoisted.picked,
      openHandle: async () => { throw new Error('unused'); },
      fromDrop: async () => hoisted.dropFile,
      save: async (file: OpenedFile, text: string): Promise<SaveResult> => {
        if (hoisted.saveGate) await hoisted.saveGate;
        return { ok: true, savedAt: Date.now(), file: { ...file, text } };
      },
      saveAs: async (text: string, name: string): Promise<SaveResult> =>
        ({ ok: true, savedAt: Date.now(), file: { docId: 'x', name, text, lastModified: 0, source: 'fsa' } }),
    }),
  };
});

type App = Awaited<ReturnType<typeof import('../src/app/App').createApp>>;
let root: HTMLElement;
let app: App | null = null;

/** The desktop bridge (src/shared/native.ts) as test/native.wiring.test.ts fakes it, for what these cases use of it: a
 *  native menu command (`emitCommand`, which App's installNative hands to runShellCommand), and the shell's open-file
 *  (`emitOpen`: Finder, 打开方式, 文件 → 打开最近), which reads `files` (path → text) through readFile. */
type Bridge = MdrNative & { emitCommand(id: string): void; emitOpen(path: string): void; files: Map<string, string> };
let bridge: Bridge | null = null;
const fakeBridge = (): Bridge => {
  const cmds: Array<(id: string) => void> = [];
  const opens: Array<(path: string) => void> = [];
  const files = new Map<string, string>();
  return {
    platform: 'darwin',
    version: '0.2.1',
    files,
    openDialog: async () => null,
    saveDialog: async () => null,
    readFile: async (p: string) => {
      const text = files.get(p);
      if (text === undefined) throw { code: 'ENOENT', message: '文件不存在或已被移动' };
      return { path: p, name: p.split('/').pop()!, text, lastModified: 1 };
    },
    writeFile: async () => ({ lastModified: 0 }),
    pathForFile: () => null,
    onOpenFile(cb) {
      opens.push(cb);
      return () => { opens.splice(opens.indexOf(cb), 1); };
    },
    onCommand(cb) {
      cmds.push(cb);
      return () => { cmds.splice(cmds.indexOf(cb), 1); };
    },
    resolveClose() {},
    setDocumentState() {},
    addRecent() {},
    emitCommand: (id) => cmds.slice().forEach((cb) => cb(id)),
    emitOpen: (path) => opens.slice().forEach((cb) => cb(path)),
  };
};

/** `desktop`: with the fake bridge (window.mdrNative), so App wires the native menu. */
const start = async (local: Record<string, string> = {}, o: { desktop?: boolean } = {}): Promise<App> => {
  for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
  if (o.desktop) {
    bridge = fakeBridge();
    window.mdrNative = bridge;
  }
  root = document.createElement('div');
  document.body.appendChild(root);
  const { createApp } = await import('../src/app/App');
  app = await createApp(root);
  return app;
};
const panel = () => document.querySelector<HTMLElement>('.mdr-settings');
const backdrop = () => document.querySelector<HTMLElement>('.mdr-settings-backdrop');
const content = (a: App) => a.editor.view.contentDOM;
const press = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const comma = { key: ',', code: 'Comma', ctrlKey: true };
const htmlSize = (): string => document.documentElement.style.getPropertyValue('--mdr-content-font-size');
/** Picks a radio / sets a field the way the browser does before it fires change. */
const change = (el: HTMLInputElement, value?: string): void => {
  if (value === undefined) el.checked = true;
  else el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const toasts = (): string[] => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent ?? '');
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  app?.dispose();
  app = null;
  root?.remove();
  delete window.mdrNative;
  bridge = null;
  hoisted.dropFile = null;
  hoisted.saveGate = null;
  hoisted.picked = null;
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('style');
  localStorage.clear();
  sessionStorage.clear();
});

/** The texts the session cases load; the fake preview's session block is its line 3, "hello world" (offsets 9–20). */
const TEXT = '# Title\n\nhello world\n';
/** CodeMirror's caret inside that block (12, in "hello world"): where a session that wrote leaves it (at the end of the
 *  written block's content; here inside the line), or where it already was when the session wrote nothing (finding B).
 *  Outside it (2, in "# Title"): where it was before a session that wrote nothing — line 1 after opening a file. */
const INSIDE = 12;
const OUTSIDE = 2;

/** A block of a live preview-edit session (data-id 7), holding the focus, with CodeMirror's caret at `caret` (INSIDE by
 *  default): the close must not move it. */
const sessionBlock = (a: App, caret = INSIDE): HTMLElement => {
  a.editor.view.dispatch({ selection: { anchor: caret } });
  const block = document.createElement('section');
  block.className = 'md-block';
  block.dataset.id = '7';
  block.setAttribute('contenteditable', 'true');
  root.querySelector('.mdr-preview')!.appendChild(block);
  block.focus();
  expect(document.activeElement).toBe(block);
  return block;
};
/** The preview re-renders a block in place: a new element under the same data-id (and source lines); the old one leaves
 *  the document. */
const rerender = (block: HTMLElement): HTMLElement => {
  const now = document.createElement('section');
  now.className = 'md-block';
  for (const k of ['id', 'line', 'lines'] as const) if (block.dataset[k] !== undefined) now.dataset[k] = block.dataset[k];
  block.replaceWith(now);
  return now;
};

describe('opening and closing 设置', () => {
  it('Ctrl-, opens it over the app (default prevented, the panel focused); Escape closes it and the editor has the focus again', async () => {
    const a = await start();
    a.editor.focus();
    expect(document.activeElement).toBe(content(a));
    const e = press(content(a), comma);
    expect(e.defaultPrevented).toBe(true);
    expect(panel()).not.toBeNull();
    expect(backdrop()!.parentElement).toBe(root.querySelector('.mdr-overlay'));
    expect(panel()!.getAttribute('role')).toBe('dialog');
    expect(document.activeElement).toBe(panel());
    // Its keys are its own: ⌘, keeps it open, a global shortcut does not act behind it.
    const mode0 = a.layout.getMode();
    press(panel()!, comma);
    press(panel()!, { key: '/', code: 'Slash', ctrlKey: true });
    expect(panel()).not.toBeNull();
    expect(a.layout.getMode()).toBe(mode0);
    press(panel()!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(content(a));
  });

  it('the toolbar gear opens it, anchored under the toolbar; 完成 closes it', async () => {
    const a = await start();
    const toolbar = root.querySelector<HTMLElement>('header.mdr-toolbar')!;
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 45, width: 1024, height: 45, toJSON: () => ({}) } as DOMRect);
    root.querySelector<HTMLButtonElement>('.mdr-toolbar__btn[data-cmd="view.settings"]')!.click();
    expect(panel()).not.toBeNull();
    // jsdom's window is 1024 px wide: anchored, 8 px below the toolbar's bottom.
    expect(backdrop()!.classList.contains('is-centred')).toBe(false);
    expect(panel()!.style.getPropertyValue('--mdr-settings-top')).toBe('53px');
    panel()!.querySelector<HTMLButtonElement>('button[data-act="done"]')!.click();
    expect(panel()).toBeNull();
    expect(a.registry.get('view.settings')!.title).toBe('设置…');
  });

  it('view.settings with the palette open closes the palette first', async () => {
    const a = await start();
    a.editor.focus();
    a.registry.run('view.palette');
    const pal = root.querySelector<HTMLElement>('.mdr-palette')!;
    expect(pal.hidden).toBe(false);
    a.registry.run('view.settings');
    expect(pal.hidden).toBe(true);
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(panel());
    press(panel()!, { key: 'Escape' });
    // Back to what had the focus before either opened.
    expect(document.activeElement).toBe(content(a));
  });

  it('view.settings while a preview-edit session is live commits the session before the panel opens', async () => {
    const a = await start();
    a.bus.emit('previewEdit:session', { id: 3 });
    const p = hoisted.preview!;
    p.calls.length = 0;
    a.registry.run('view.settings');
    expect(p.calls).toEqual(['end']);
    expect(panel()).not.toBeNull();
  });

  it('view.settings while open only focuses it', async () => {
    const a = await start();
    a.registry.run('view.settings');
    const first = panel();
    a.editor.focus();
    a.registry.run('view.settings');
    expect(panel()).toBe(first);
    expect(document.querySelectorAll('.mdr-settings')).toHaveLength(1);
    expect(document.activeElement).toBe(first);
  });

  it('nothing had the focus (the preview was clicked): closing leaves it on <body> in 分栏 and 预览, and the document is untouched', async () => {
    for (const mode of ['split', 'preview'] as const) {
      const a = await start({ [LS_MODE]: mode });
      await a.loadText('# Title\n\nhello world\n');
      a.editor.view.dispatch({ selection: { anchor: 2 } });
      (document.activeElement as HTMLElement | null)?.blur();
      const ways: Array<[string, () => void]> = [
        ['Escape', () => press(panel()!, { key: 'Escape' })],
        ['完成', () => panel()!.querySelector<HTMLButtonElement>('button[data-act="done"]')!.click()],
        ['an outside mousedown (nothing: 设置 stays open with the keyboard), then Escape', () => {
          const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
          backdrop()!.dispatchEvent(down);
          expect(down.defaultPrevented, `${mode}: the press outside is default-prevented`).toBe(true);
          expect(document.activeElement, `${mode}: 设置 keeps the keyboard`).toBe(panel());
          press(panel()!, { key: 'Escape' });
        }],
        ['Ctrl-, from the menu then Escape', () => { a.registry.run('view.settings'); press(panel()!, { key: 'Escape' }); }],
      ];
      for (const [way, close] of ways) {
        expect(document.activeElement, `${mode} ${way}`).toBe(document.body);
        a.registry.run('view.settings');
        expect(document.activeElement, `${mode} ${way}`).toBe(panel());
        close();
        expect(panel(), `${mode} ${way}`).toBeNull();
        expect(document.activeElement, `${mode} ${way}`).toBe(document.body);
      }
      // What a Space or PageDown on <body> would have typed into the editor at its old caret, had it had the focus.
      expect(a.getText()).toBe('# Title\n\nhello world\n');
      expect(a.editor.view.hasFocus).toBe(false);
      app!.dispose();
      app = null;
      root.remove();
      localStorage.clear();
    }
  });

  it('closed from <body>, Ctrl-B still bolds: editor shortcuts reach the editor from <body> (shortcuts.ts)', async () => {
    const a = await start();
    await a.loadText('hello world\n');
    a.editor.view.dispatch({ selection: { anchor: 0, head: 5 } });
    (document.activeElement as HTMLElement | null)?.blur();
    a.registry.run('view.settings');
    press(panel()!, { key: 'Escape' });
    expect(document.activeElement).toBe(document.body);
    expect(press(document.body, { key: 'b', code: 'KeyB', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(a.getText()).toBe('**hello** world\n');
    expect(document.activeElement).toBe(content(a));
  });

  it('the element focused before open left the document and was in no block of the preview: the editor in 分栏, nothing in 预览', async () => {
    for (const mode of ['split', 'preview'] as const) {
      const a = await start({ [LS_MODE]: mode });
      const el = document.createElement('div');
      el.tabIndex = -1; // focusable, outside any section.md-block, replaced while the panel is up
      root.querySelector('.mdr-preview')!.appendChild(el);
      el.focus();
      a.registry.run('view.settings');
      el.remove();
      press(panel()!, { key: 'Escape' });
      expect(panel()).toBeNull();
      if (mode === 'split') expect(document.activeElement, mode).toBe(content(a));
      else expect(document.activeElement, mode).toBe(document.body);
      app!.dispose();
      app = null;
      root.remove();
      localStorage.clear();
    }
  });

  /** Disposes the running app between the rounds of one test (afterEach takes the last one). */
  const stop = (): void => {
    app?.dispose();
    app = null;
    root.remove();
    localStorage.clear();
  };

  /** Every transaction dispatched to the editor from now on: whether the editor had the focus, CodeMirror's head before
   *  it, whether it scrolls, whether it changes the text. */
  type Seen = { focused: boolean; head: number; scroll: boolean; changes: boolean };
  const watchDispatch = (a: App): Seen[] => {
    const view = a.editor.view;
    const seen: Seen[] = [];
    const orig = view.dispatch as (...args: unknown[]) => void;
    vi.spyOn(view, 'dispatch').mockImplementation(((...args: unknown[]) => {
      const head = view.state.selection.main.head;
      for (const x of args.flat() as Array<{ scrollIntoView?: boolean; docChanged?: boolean; changes?: unknown }>) {
        seen.push({
          focused: document.activeElement === view.contentDOM,
          head,
          scroll: x.scrollIntoView === true,
          changes: 'docChanged' in x ? !!x.docChanged : !!x.changes,
        });
      }
      orig(...args);
    }) as typeof view.dispatch);
    return seen;
  };
  /** §11's placement as watchDispatch sees it: one selection-only transaction, without a scroll, before the editor has the
   *  focus, from CodeMirror's caret `from`. */
  const placed = (from: number): Seen => ({ focused: false, head: from, scroll: false, changes: false });

  it('the element focused before open is a session block that stays in the document but stops being focusable while the panel is up: the focus stays on <body> in 分栏 and 预览, CodeMirror\'s caret in the block or not; nothing is dispatched', async () => {
    for (const mode of ['split', 'preview'] as const) {
      for (const caret of [INSIDE, OUTSIDE]) {
        const what = `${mode} caret ${caret}`;
        const a = await start({ [LS_MODE]: mode });
        await a.loadText(TEXT);
        const block = sessionBlock(a, caret);
        expect(press(block, comma).defaultPrevented, what).toBe(true);
        expect(panel(), what).not.toBeNull();
        // Its session ends now (inlineEdit.ts ends one on its focusout) and re-renders it in place, not editable.
        block.removeAttribute('contenteditable');
        const seen = watchDispatch(a);
        press(panel()!, { key: 'Escape' });
        expect(panel(), what).toBeNull();
        expect(block.isConnected, what).toBe(true);
        // Fix round 3: <body> whatever CodeMirror's caret (round 2 gave the editor the focus when it was in the block).
        expect(document.activeElement, what).toBe(document.body);
        expect(a.editor.view.hasFocus, what).toBe(false);
        expect(seen, what).toEqual([]);
        expect(a.editor.view.state.selection.main.head, what).toBe(caret);
        expect(a.getText(), what).toBe(TEXT);
        stop();
      }
    }
  });

  // A click outside 设置 does nothing (CONTRACT §12.7, since the outside-press round): it must not move the keyboard
  // either, so Escape after it ends where Escape alone does.
  type Way = 'Escape' | '完成' | 'a click outside (nothing), then Escape';
  const WAYS: Way[] = ['Escape', '完成', 'a click outside (nothing), then Escape'];
  const closePanel = (way: Way): void => {
    if (way === 'Escape') press(panel()!, { key: 'Escape' });
    else if (way === '完成') panel()!.querySelector<HTMLButtonElement>('button[data-act="done"]')!.click();
    else {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      backdrop()!.dispatchEvent(down);
      expect(down.defaultPrevented, 'the press outside is default-prevented').toBe(true);
      expect(document.activeElement, '设置 keeps the keyboard').toBe(panel());
      press(panel()!, { key: 'Escape' });
    }
  };

  const paletteInput = (): HTMLInputElement => root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
  const paletteHidden = (): boolean => root.querySelector<HTMLElement>('.mdr-palette')!.hidden;
  /** Types `query` into the open palette and runs its first item, which must be `id`. */
  const choose = (query: string, id: string): void => {
    const input = paletteInput();
    input.value = query;
    input.dispatchEvent(new Event('input'));
    expect(root.querySelector<HTMLElement>('.mdr-palette__item.is-active')?.dataset.cmd).toBe(id);
    press(input, { key: 'Enter' });
  };

  /** A live preview-edit session in `mode` on the block of `lines` source lines from line 3 (sessionBlock, `text`, CodeMirror's
   *  caret at `caret`), then 设置 opened by Ctrl-, or the palette by Ctrl-Shift-P on that block: the opening ends the
   *  session — view.settings commits it, which in Chromium also takes the focus from the block (an element that stops
   *  being editable loses the focus at once), so the panel opens from <body> and is told the block; the palette's input
   *  takes the focus, and the session ends on its focusout (inlineEdit.ts). Either way the block stays in place, no longer
   *  editable. Returns with the overlay open. `desktop`: with the fake bridge (the native menu). */
  const overlayFromSession = async (
    mode: 'split' | 'preview',
    o: { caret?: number; overlay?: 'settings' | 'palette'; desktop?: boolean; text?: string; lines?: number } = {},
  ): Promise<{ a: App; block: HTMLElement }> => {
    const what = `${mode} ${o.overlay ?? 'settings'}`;
    const a = await start({ [LS_MODE]: mode }, { desktop: o.desktop });
    await a.loadText(o.text ?? TEXT);
    const block = sessionBlock(a, o.caret ?? INSIDE);
    if (o.lines) block.dataset.lines = String(o.lines);
    const p = hoisted.preview!;
    const end = (): void => {
      // jsdom keeps the focus on an element that stops being editable, and its blur() ignores one that is not
      // focusable: blurred first, to the state Chromium leaves.
      if (document.activeElement === block) block.blur();
      block.removeAttribute('contenteditable');
      a.bus.emit('previewEdit:session', { id: null });
    };
    p.endEditSession = () => {
      p.calls.push('end');
      end();
    };
    a.bus.emit('previewEdit:session', { id: 3 });
    p.calls.length = 0;
    if (o.overlay === 'palette') {
      expect(press(block, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }).defaultPrevented, what).toBe(true);
      expect(document.activeElement, what).toBe(paletteInput());
      end();
    } else {
      expect(press(block, comma).defaultPrevented, what).toBe(true);
      expect(p.calls, what).toEqual(['end']);
      expect(panel(), what).not.toBeNull();
    }
    expect(block.isConnected && !block.hasAttribute('contenteditable'), what).toBe(true);
    return { a, block };
  };

  /** Ctrl-, in a live session (overlayFromSession); `gone`: the block leaves the document while the panel is up (removed,
   *  or re-rendered in place: a new element under the same data-id); `way` closes it. `seen`: what was dispatched to the
   *  editor from just before the close. */
  const ctrlCommaInSession = async (
    mode: 'split' | 'preview',
    o: { caret?: number; way?: Way; gone?: 'removed' | 'rerendered' } = {},
  ): Promise<{ a: App; block: HTMLElement; seen: Seen[] }> => {
    const { a, block } = await overlayFromSession(mode, { caret: o.caret });
    if (o.gone === 'removed') block.remove();
    else if (o.gone === 'rerendered') rerender(block);
    const seen = watchDispatch(a);
    closePanel(o.way ?? 'Escape');
    expect(panel(), mode).toBeNull();
    return { a, block, seen };
  };

  it('Ctrl-, in a live session in 预览, then Escape / 完成 / a click outside and Escape: the focus stays on <body> (the editor is hidden), the caret in the block or not', async () => {
    for (const caret of [INSIDE, OUTSIDE]) {
      for (const way of WAYS) {
        const what = `caret ${caret}, ${way}`;
        const { a, seen } = await ctrlCommaInSession('preview', { caret, way });
        expect(document.activeElement, what).toBe(document.body);
        expect(a.editor.view.hasFocus, what).toBe(false);
        expect(seen, what).toEqual([]);
        expect(a.editor.view.state.selection.main.head, what).toBe(caret);
        expect(a.getText(), what).toBe(TEXT);
        stop();
      }
    }
  });

  // Fix round 3 (v2:surface A and B). A session that wrote leaves CodeMirror's caret at the end of the written block's
  // content (createSourceAccess.replace), not at the reader's edit point; a caret already in the block says nothing about
  // whether the session wrote. Round 2 gave the editor the keyboard whenever that caret was in the block: the next keys
  // went to the end of the block (in a long list 117 lines below the edit, both panes jumping there), or a Space went
  // into a document the session had not changed. App's view.settings still hands the panel the element focused before
  // the commit (`settings.open(focused)`, src/app/settingsPanel.ts open(focusBefore)): the block, whose fallback this is.
  it('Ctrl-, in a live session in 分栏, CodeMirror\'s caret in its block (the session wrote, or the caret was there already: finding B), then Escape / 完成 / a click outside and Escape: the focus stays on <body>, nothing is dispatched', async () => {
    for (const way of WAYS) {
      const { a, seen } = await ctrlCommaInSession('split', { caret: INSIDE, way });
      expect(document.activeElement, way).toBe(document.body);
      expect(a.editor.view.hasFocus, way).toBe(false);
      expect(seen, way).toEqual([]);
      expect(a.editor.view.state.selection.main.head, way).toBe(INSIDE);
      expect(a.getText(), way).toBe(TEXT);
      stop();
    }
  });

  // Fix round 2's hazard: given the keyboard at a caret a session that wrote nothing left elsewhere (line 1 after opening
  // a file), the next Space typed there and threw both panes to it.
  it('Ctrl-, in a live session in 分栏 that wrote nothing (the editor\'s caret outside its block), then Escape / 完成 / a click outside and Escape: the focus stays on <body>, nothing moves', async () => {
    for (const way of WAYS) {
      const { a, seen } = await ctrlCommaInSession('split', { caret: OUTSIDE, way });
      expect(document.activeElement, way).toBe(document.body);
      expect(a.editor.view.hasFocus, way).toBe(false);
      expect(seen, way).toEqual([]);
      expect(a.editor.view.state.selection.main.head, way).toBe(OUTSIDE);
      expect(a.getText(), way).toBe(TEXT);
      stop();
    }
  });

  // v2:surface A in its worst form: a 120-item list, a letter typed in its 3rd item; the session's write put CodeMirror's
  // caret at the end of the list. Round 2 focused the editor there, and the next key threw both panes ~2900 px down.
  it('a tall block (a 120-item list) whose session typed a letter, CodeMirror\'s caret at the end of the written block: 设置 and the palette close to <body>, nothing is dispatched (no selection, no scroll)', async () => {
    const items = Array.from({ length: 120 }, (_, i) => `- item ${i + 1}`).join('\n');
    const text = `# Title\n\n${items}\n`;
    const end = text.length - 1; // the end of line 122, the list's last item
    for (const overlay of ['settings', 'palette'] as const) {
      const { a, block } = await overlayFromSession('split', { text, caret: end, lines: 120, overlay });
      const seen = watchDispatch(a);
      if (overlay === 'settings') press(panel()!, { key: 'Escape' });
      else press(paletteInput(), { key: 'Escape' });
      expect(panel(), overlay).toBeNull();
      expect(paletteHidden(), overlay).toBe(true);
      expect(block.isConnected, overlay).toBe(true);
      expect(document.activeElement, overlay).toBe(document.body);
      expect(seen, overlay).toEqual([]);
      expect(a.editor.view.state.selection.main.head, overlay).toBe(end);
      expect(a.getText(), overlay).toBe(text);
      stop();
    }
  });

  it('the session block left the document while the panel was up (removed, or re-rendered under the same data-id): the focus stays on <body> in 分栏 and 预览, wherever CodeMirror\'s caret is', async () => {
    for (const mode of ['split', 'preview'] as const) {
      for (const caret of [INSIDE, OUTSIDE]) {
        for (const gone of ['removed', 'rerendered'] as const) {
          const what = `${mode} caret ${caret} ${gone}`;
          const { a, block, seen } = await ctrlCommaInSession(mode, { caret, gone });
          expect(block.isConnected, what).toBe(false);
          expect(document.activeElement, what).toBe(document.body);
          expect(seen, what).toEqual([]);
          expect(a.editor.view.state.selection.main.head, what).toBe(caret);
          expect(a.getText(), what).toBe(TEXT);
          stop();
        }
      }
    }
  });

  type PaletteWay = 'Escape' | 'its backdrop' | 'a global command (全部渲染)';
  const PALETTE_WAYS: PaletteWay[] = ['Escape', 'its backdrop', 'a global command (全部渲染)'];
  const closePalette = (way: PaletteWay): void => {
    if (way === 'Escape') press(paletteInput(), { key: 'Escape' });
    else if (way === 'its backdrop') root.querySelector('.mdr-palette')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    else choose('全部渲染', 'view.mountAll');
    expect(paletteHidden(), way).toBe(true);
  };

  it('the palette from a session block, closed by Escape / its backdrop / a global command: the focus stays on <body> in 分栏 and 预览, CodeMirror\'s caret in the block or not, the block in the document or re-rendered', async () => {
    // jsdom cannot hide the editor: App's fallback skips it in 预览 itself (and a browser refuses it there anyway).
    for (const mode of ['split', 'preview'] as const) {
      for (const caret of [INSIDE, OUTSIDE]) {
        for (const way of PALETTE_WAYS) {
          for (const gone of [false, true]) {
            const what = `${mode} caret ${caret}, ${way}${gone ? ', re-rendered' : ''}`;
            const { a, block } = await overlayFromSession(mode, { caret, overlay: 'palette' });
            if (gone) rerender(block);
            const seen = watchDispatch(a);
            closePalette(way);
            expect(block.isConnected, what).toBe(!gone);
            expect(document.activeElement, what).toBe(document.body);
            expect(a.editor.view.hasFocus, what).toBe(false);
            expect(seen, what).toEqual([]);
            expect(a.editor.view.state.selection.main.head, what).toBe(caret);
            expect(a.getText(), what).toBe(TEXT);
            stop();
          }
        }
      }
    }
  });

  // §11's rule for an editor command that reaches App from a session (routeToSession): the caret goes into the block
  // unless it is there already. Before, the command acted at CodeMirror's old caret (0.2.1 too: 标题 1 took line 1's
  // heading off, off screen; 加粗 put ** ** there and threw the editor to the top).
  it('an editor command chosen in the palette from a session block that wrote nothing (标题 1): the caret goes to the block\'s first line without a scroll and the editor has the focus when it runs; line 1 is untouched', async () => {
    const { a } = await overlayFromSession('split', { caret: OUTSIDE, overlay: 'palette' });
    const seen = watchDispatch(a);
    choose('标题 1', 'edit.heading1');
    expect(paletteHidden()).toBe(true);
    expect(a.getText()).toBe('# Title\n\n# hello world\n');
    expect(document.activeElement).toBe(content(a));
    expect(seen.some((t) => t.scroll)).toBe(false);
    expect(seen.filter((t) => !t.changes)).toEqual([placed(OUTSIDE)]);
    const edit = seen.filter((t) => t.changes);
    expect(edit).toHaveLength(1);
    expect(edit[0]).toMatchObject({ focused: true, head: 9 }); // line 3's start
    expect(a.editor.view.state.doc.lineAt(a.editor.view.state.selection.main.head).number).toBe(3);
  });

  it('the same command from a session block with CodeMirror\'s caret in it: it acts at the caret, which does not move first', async () => {
    const { a } = await overlayFromSession('split', { caret: INSIDE, overlay: 'palette' });
    const seen = watchDispatch(a);
    choose('标题 1', 'edit.heading1');
    expect(a.getText()).toBe('# Title\n\n# hello world\n');
    expect(document.activeElement).toBe(content(a));
    expect(seen.some((t) => t.scroll)).toBe(false);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ focused: true, head: INSIDE, changes: true });
  });

  it('"in the block" for that placement is its source lines [startLine, startLine + lineCount): a head on the line above or the line after is moved to the block\'s first line, one inside is left alone', async () => {
    // [CodeMirror's caret, the block's lines (data-lines), the head when the command's change runs]: line 2 (8) and line 4
    // (21) are just outside "hello world" (line 3: 9–20); a block of 2 lines (3–4) holds line 4.
    const cases: Array<[number, number, number]> = [[8, 1, 9], [9, 1, 9], [20, 1, 20], [21, 1, 9], [21, 2, 21]];
    for (const [caret, lines, at] of cases) {
      const what = `caret ${caret}, ${lines} line(s)`;
      const { a } = await overlayFromSession('split', { caret, lines, overlay: 'palette' });
      const seen = watchDispatch(a);
      choose('标题 1', 'edit.heading1');
      expect(seen.filter((t) => !t.changes), what).toEqual(at === caret ? [] : [placed(caret)]);
      const edit = seen.filter((t) => t.changes);
      expect(edit, what).toHaveLength(1);
      expect(edit[0], what).toMatchObject({ focused: true, head: at });
      stop();
    }
  });

  it('an editor command chosen in the palette after the session block was re-rendered meanwhile acts on the block the preview now shows under its data-id; when it shows none, at CodeMirror\'s caret as before', async () => {
    {
      const { a, block } = await overlayFromSession('split', { caret: OUTSIDE, overlay: 'palette' });
      rerender(block);
      const seen = watchDispatch(a);
      choose('标题 1', 'edit.heading1');
      expect(a.getText()).toBe('# Title\n\n# hello world\n');
      expect(document.activeElement).toBe(content(a));
      expect(seen.filter((t) => !t.changes)).toEqual([placed(OUTSIDE)]);
      expect(seen.filter((t) => t.changes)).toEqual([{ focused: true, head: 9, scroll: false, changes: true }]);
      stop();
    }
    {
      const { a, block } = await overlayFromSession('split', { caret: OUTSIDE, overlay: 'palette' });
      block.remove();
      choose('标题 1', 'edit.heading1');
      expect(a.getText()).toBe('Title\n\nhello world\n'); // line 1, where CodeMirror's caret was
      expect(document.activeElement).toBe(content(a));
    }
  });

  // Lead's decision (fix round 2) was: 预览 keeps what the palette did with an editor command before — CodeMirror's command
  // runs at its own caret on the hidden editor. Changed on purpose (CONTRACT §12.11, 2026-12-20, the user's decision): 预览
  // runs no editor command — the palette lists 标题 1 dimmed and Enter on it does nothing.
  it('预览: an editor command chosen in the palette from a session block does nothing — no caret move, no change, the palette stays open', async () => {
    const { a } = await overlayFromSession('preview', { caret: OUTSIDE, overlay: 'palette' });
    const seen = watchDispatch(a);
    choose('标题 1', 'edit.heading1');
    expect(root.querySelector<HTMLElement>('.mdr-palette__item.is-active')!.classList.contains('is-disabled')).toBe(true);
    expect(root.querySelector<HTMLElement>('.mdr-palette')!.hidden).toBe(false);
    expect(document.activeElement).toBe(paletteInput());
    expect(seen).toEqual([]);
    expect(a.getText()).toBe(TEXT);   // before: 'Title…' — 标题 1 toggled line 1, CodeMirror's caret
    expect(a.layout.getMode()).toBe('preview');
  });

  // v2:surface C (older than round 2): on the desktop, a menu item clicked while 设置 was open reached runShellCommand, which
  // closed the panel (the focus to <body>); runEditorCommand then found no session, and the command ran at CodeMirror's
  // old caret — line 1 after opening a file — scrolling both panes to the top. App's native-command entry: the bridge's
  // onCommand (src/app/native.ts installNative → runShellCommand), driven as in test/native.wiring.test.ts.
  // 预览: up to 0.3.0 the menu's editor command turned 分栏 first and then acted the same way; since CONTRACT §12.11 it does
  // nothing there — 设置 or the palette stays open, the caret stays, the document too.
  it('the native menu\'s 标题 1 while 设置 or the palette is open after its opening ended a session that wrote nothing: the caret goes to the block\'s first line without a scroll, then the editor has the focus and the change lands there (分栏; in 预览 nothing happens)', async () => {
    for (const overlay of ['settings', 'palette'] as const) {
      const what = `preview ${overlay}`;
      const { a } = await overlayFromSession('preview', { caret: OUTSIDE, overlay, desktop: true });
      const seen = watchDispatch(a);
      const focus = document.activeElement;
      bridge!.emitCommand('edit.heading1');
      if (overlay === 'settings') expect(panel(), what).not.toBeNull();
      else expect(root.querySelector<HTMLElement>('.mdr-palette')!.hidden, what).toBe(false);
      expect(document.activeElement, what).toBe(focus);
      expect(a.getText(), what).toBe(TEXT);
      expect(a.layout.getMode(), what).toBe('preview');
      expect(seen, what).toEqual([]);
      stop();
    }
    for (const mode of ['split'] as const) {
      for (const overlay of ['settings', 'palette'] as const) {
        const what = `${mode} ${overlay}`;
        const { a } = await overlayFromSession(mode, { caret: OUTSIDE, overlay, desktop: true });
        const seen = watchDispatch(a);
        bridge!.emitCommand('edit.heading1');
        expect(panel(), what).toBeNull();
        expect(a.getText(), what).toBe('# Title\n\n# hello world\n');
        expect(document.activeElement, what).toBe(content(a));
        expect(a.layout.getMode(), what).toBe('split');
        expect(seen.some((t) => t.scroll), what).toBe(false);
        expect(seen.slice(0, seen.findIndex((t) => t.changes)), what).toContainEqual(placed(OUTSIDE));
        const edit = seen.filter((t) => t.changes);
        expect(edit, what).toHaveLength(1);
        expect(edit[0], what).toMatchObject({ focused: true, head: 9 });
        stop();
      }
    }
  });

  it('the native menu\'s 标题 1 / 加粗 after a session that wrote (CodeMirror\'s caret in the block): the caret is not moved first, the change lands at it', async () => {
    for (const overlay of ['settings', 'palette'] as const) {
      for (const [id, want] of [['edit.heading1', '# Title\n\n# hello world\n'], ['edit.bold', '# Title\n\nhel****lo world\n']] as const) {
        const what = `${overlay} ${id}`;
        const { a } = await overlayFromSession('split', { caret: INSIDE, overlay, desktop: true });
        const seen = watchDispatch(a);
        bridge!.emitCommand(id);
        expect(a.getText(), what).toBe(want);
        expect(document.activeElement, what).toBe(content(a));
        expect(seen.filter((t) => !t.changes), what).toEqual([]);
        expect(seen.filter((t) => t.changes)[0], what).toMatchObject({ focused: true, head: INSIDE });
        stop();
      }
    }
  });

  it('the native menu\'s 标题 1 after the session block was re-rendered while 设置 was open: the block the preview shows under its data-id; none: at CodeMirror\'s caret as before', async () => {
    {
      const { a, block } = await overlayFromSession('split', { caret: OUTSIDE, desktop: true });
      rerender(block);
      bridge!.emitCommand('edit.heading1');
      expect(a.getText()).toBe('# Title\n\n# hello world\n');
      expect(document.activeElement).toBe(content(a));
      stop();
    }
    {
      const { a, block } = await overlayFromSession('split', { caret: OUTSIDE, desktop: true });
      block.remove();
      bridge!.emitCommand('edit.heading1');
      expect(a.getText()).toBe('Title\n\nhello world\n');
      expect(document.activeElement).toBe(content(a));
    }
  });

  it('the record is used once: the menu\'s editor command closes the palette, and a second one acts at the caret the reader left, not in the block again', async () => {
    const { a } = await overlayFromSession('split', { caret: OUTSIDE, overlay: 'palette', desktop: true });
    bridge!.emitCommand('edit.heading1');
    expect(a.getText()).toBe('# Title\n\n# hello world\n');
    expect(paletteHidden()).toBe(true); // since 0.3.3: it stayed open in front of the editor that had the keyboard
    expect(document.activeElement).toBe(content(a));
    a.editor.view.dispatch({ selection: { anchor: OUTSIDE } }); // the reader moves the caret to line 1
    bridge!.emitCommand('edit.heading2');
    expect(a.getText()).toBe('## Title\n\n# hello world\n');
  });

  // Fix round 4 (v3-focus finding 2): the guards that keep the record of an open overlay, and the one that forgets it once
  // the overlay is closed, each pinned by a case (mutants V6, V7, V9 of the verifier's: each fails one of these).
  it('设置… from the native menu while 设置 is open only focuses it and keeps its record: the menu\'s 标题 1 still lands in the block', async () => {
    const { a } = await overlayFromSession('split', { caret: OUTSIDE, desktop: true });
    const p = panel();
    bridge!.emitCommand('view.settings');
    expect(panel()).toBe(p);
    expect(document.activeElement).toBe(p);
    bridge!.emitCommand('edit.heading1');
    expect(a.getText()).toBe('# Title\n\n# hello world\n');
    expect(document.activeElement).toBe(content(a));
  });

  it('命令面板 from the native menu while the palette is open keeps its record: the menu\'s 标题 1 still lands in the block', async () => {
    const { a } = await overlayFromSession('split', { caret: OUTSIDE, overlay: 'palette', desktop: true });
    bridge!.emitCommand('view.palette');
    expect(paletteHidden()).toBe(false);
    expect(document.activeElement).toBe(paletteInput());
    bridge!.emitCommand('edit.heading1');
    expect(a.getText()).toBe('# Title\n\n# hello world\n');
    expect(document.activeElement).toBe(content(a));
  });

  it('once 设置 or the palette is closed (Escape) the record is not used: the reader moves CodeMirror\'s head elsewhere and the menu\'s 标题 1 lands at that head, not in the block', async () => {
    const text = '# Title\n\nhello world\n\nanother line\n';
    for (const overlay of ['settings', 'palette'] as const) {
      const { a } = await overlayFromSession('split', { caret: OUTSIDE, overlay, desktop: true, text });
      press(document.activeElement ?? document.body, { key: 'Escape' });
      expect(panel(), overlay).toBeNull();
      expect(paletteHidden(), overlay).toBe(true);
      a.editor.view.dispatch({ selection: { anchor: text.indexOf('another') + 3 } });
      bridge!.emitCommand('edit.heading1');
      expect(a.getText(), overlay).toBe('# Title\n\nhello world\n\n# another line\n');
      stop();
    }
  });

  it('a global command from the menu while 设置 is open after a session (切换主题): as built — the panel closes to <body>, the editor\'s selection and text stay, nothing scrolls', async () => {
    for (const caret of [INSIDE, OUTSIDE]) {
      const { a } = await overlayFromSession('split', { caret, desktop: true });
      const seen = watchDispatch(a);
      const theme0 = a.theme.resolved();
      bridge!.emitCommand('view.toggleTheme');
      expect(panel(), `caret ${caret}`).toBeNull();
      expect(a.theme.resolved(), `caret ${caret}`).not.toBe(theme0);
      expect(document.activeElement, `caret ${caret}`).toBe(document.body);
      expect(seen.filter((t) => t.changes || t.scroll || t.head !== caret), `caret ${caret}`).toEqual([]);
      expect(a.editor.view.state.selection.main.head, `caret ${caret}`).toBe(caret);
      expect(a.getText(), `caret ${caret}`).toBe(TEXT);
      stop();
    }
  });

  // Lead's decision (fix round 3): what counts is a session that the overlay's opening ended (previewEdit.sessionActive()
  // when it opened). A link or task box focused in the preview without one is not a session's block: an editor command
  // after the overlay runs where it did before, at CodeMirror's caret, never moved into that element's block.
  it('no session when the overlay opened (a task box in a preview block had the focus): a menu editor command, and the palette\'s after the block was re-rendered, run at CodeMirror\'s caret, not in that block', async () => {
    const withBox = async (): Promise<{ a: App; block: HTMLElement; box: HTMLInputElement }> => {
      const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
      await a.loadText(TEXT);
      a.editor.view.dispatch({ selection: { anchor: OUTSIDE } });
      const block = document.createElement('section');
      block.className = 'md-block';
      block.dataset.id = '7';
      const box = document.createElement('input');
      box.type = 'checkbox';
      block.appendChild(box);
      root.querySelector('.mdr-preview')!.appendChild(block);
      box.focus();
      expect(document.activeElement).toBe(box);
      return { a, block, box };
    };
    for (const overlay of ['settings', 'palette'] as const) {
      const { a } = await withBox();
      a.registry.run(overlay === 'settings' ? 'view.settings' : 'view.palette');
      bridge!.emitCommand('edit.heading1');
      expect(a.getText(), overlay).toBe('Title\n\nhello world\n'); // line 1's heading taken off: CodeMirror's caret
      stop();
    }
    const { a, block } = await withBox();
    a.registry.run('view.palette');
    rerender(block); // the box leaves the document with its block
    choose('标题 1', 'edit.heading1');
    expect(a.getText()).toBe('Title\n\nhello world\n');
    expect(document.activeElement).toBe(content(a));
  });

  it('分栏: placed over the editor pane, 12 px in from its left edge; 编辑 and 预览: at the right edge', async () => {
    const a = await start({ [LS_MODE]: 'split' });
    const pane = root.querySelector<HTMLElement>('.mdr-pane--editor')!;
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({ x: 220, y: 45, top: 45, left: 220, right: 620, bottom: 700, width: 400, height: 655, toJSON: () => ({}) } as DOMRect);
    a.registry.run('view.settings');
    // jsdom's window is 1024 px wide: anchored, not centred.
    expect(backdrop()!.classList.contains('is-centred')).toBe(false);
    expect(panel()!.classList.contains('is-aligned')).toBe(true);
    expect(panel()!.style.getPropertyValue('--mdr-settings-left')).toBe('232px');
    press(panel()!, { key: 'Escape' });
    for (const mode of ['edit', 'preview'] as const) {
      a.registry.run(`view.mode.${mode}`);
      expect(a.layout.getMode()).toBe(mode);
      a.registry.run('view.settings');
      expect(panel()!.classList.contains('is-aligned'), mode).toBe(false);
      expect(panel()!.style.getPropertyValue('--mdr-settings-left'), mode).toBe('');
      press(panel()!, { key: 'Escape' });
    }
  });

  it('a toast raised while it is open shows above its backdrop and closes on its ×, leaving the panel open with the keyboard', async () => {
    const a = await start();
    a.editor.focus();
    a.registry.run('view.settings');
    a.registry.run('view.togglePreviewEdit'); // ⌘⇧E from the native menu: its 开 / 关 toast
    const overlay = root.querySelector<HTMLElement>('.mdr-overlay')!;
    const order = [...overlay.children].map((c) => c.className);
    expect(order.indexOf('mdr-settings-backdrop')).toBeGreaterThan(-1);
    expect(order.indexOf('mdr-settings-backdrop')).toBeLessThan(order.indexOf('mdr-toasts'));
    expect(toasts()).toHaveLength(1);
    const x = document.querySelector<HTMLButtonElement>('.mdr-toast__close')!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    x.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true); // a browser would not move the focus to the ×
    x.click();
    expect(toasts()).toEqual([]);
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(panel());
    press(panel()!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(content(a));
  });

  it('dispose with the panel open removes it', async () => {
    const a = await start();
    a.registry.run('view.settings');
    expect(panel()).not.toBeNull();
    a.dispose();
    app = null;
    expect(panel()).toBeNull();
    expect(backdrop()).toBeNull();
  });
});

// Fix round 4 (v3-accept finding 1): a document load while 设置 or the palette is open. A load the reader started (a drop;
// the shell's open-file: Finder, 打开方式, 文件 → 打开最近; 新建 and 打开… from the native menu, which does not close the
// palette) closes them before the new document is shown — after its 保存 / 丢弃 question, whose 取消 leaves the overlay
// and its focus as they were. The new document then behaves as any load: the editor has the focus in 分栏, nothing is
// focused in 预览, the window keeps its temporary size. A load the app started by itself (the R7 (a) re-read after its
// own save) leaves the overlay open and the focus where it was, as it does under a question.
describe('a document loaded while 设置 or the palette is open (CONTRACT §12.6)', () => {
  type Overlay = 'settings' | 'palette';
  type Way = 'drop' | 'open-file';
  const settle = async (n = 10): Promise<void> => { for (let i = 0; i < n; i++) await tick(); };
  const paletteEl = (): HTMLElement => root.querySelector<HTMLElement>('.mdr-palette')!;
  const paletteOpen = (): boolean => !paletteEl().hidden;
  const overlayOpen = (o: Overlay): boolean => (o === 'settings' ? panel() !== null : paletteOpen());
  const inOverlay = (): boolean => !!panel()?.contains(document.activeElement) || (paletteOpen() && paletteEl().contains(document.activeElement));
  const dialogUp = (): boolean => document.querySelector('.mdr-dialog') !== null;
  const answer = (label: '丢弃' | '取消'): void => {
    const b = [...document.querySelectorAll<HTMLButtonElement>('.mdr-dialog__btn')].find((x) => x.textContent === label);
    if (!b) throw new Error(`no ${label} button`);
    b.click();
  };
  const stopApp = (): void => {
    app?.dispose();
    app = null;
    root.remove();
    delete window.mdrNative;
    bridge = null;
    hoisted.dropFile = null;
    hoisted.picked = null;
    localStorage.clear();
    sessionStorage.clear();
  };
  /** Opens 设置 (Ctrl-,) or the palette (Ctrl-Shift-P) from the editor (分栏) or from <body> (预览, the reader had
   *  clicked the preview); returns the element that has the focus in it. */
  const openOverlay = (a: App, o: Overlay): Element => {
    const at: HTMLElement = a.layout.getMode() === 'preview' ? document.body : content(a);
    if (at === document.body) (document.activeElement as HTMLElement | null)?.blur?.();
    else at.focus();
    expect(press(at, o === 'settings' ? comma : { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }).defaultPrevented, o).toBe(true);
    expect(inOverlay(), o).toBe(true);
    return document.activeElement!;
  };
  const DROPPED: OpenedFile = { docId: 'legacy:dropped.md', name: 'dropped.md', text: '# Dropped\n\ndropped text\n', lastModified: 1, source: 'legacy' };
  /** A markdown file dropped where the pointer is: on 设置's backdrop, on the palette, else on the app. `read`: what the
   *  file service reads from it (null: nothing usable). */
  const drop = (read: OpenedFile | null = DROPPED): void => {
    hoisted.dropFile = read;
    const f = new File([DROPPED.text], DROPPED.name, { type: 'text/markdown' });
    const ev = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { types: ['Files'], files: [f], items: [{ kind: 'file', type: 'text/markdown', getAsFile: () => f }] } });
    (backdrop() ?? (paletteOpen() ? paletteEl() : root)).dispatchEvent(ev);
  };
  /** The reader's load; resolves to the text it shows. */
  const load = (way: Way): string => {
    if (way === 'drop') {
      drop();
      return DROPPED.text;
    }
    bridge!.files.set('/d/b.md', '# B\n\nbeta\n');
    bridge!.emitOpen('/d/b.md');
    return '# B\n\nbeta\n';
  };

  it('a drop, or the shell\'s open-file, closes 设置 / the palette before the document is shown: 分栏 → the editor has the focus, 预览 → nothing is focused; the window keeps its mode and its temporary size', async () => {
    for (const way of ['drop', 'open-file'] as const) {
      for (const o of ['settings', 'palette'] as const) {
        for (const mode of ['split', 'preview'] as const) {
          const what = `${way} ${o} ${mode}`;
          const a = await start({ [LS_MODE]: mode }, { desktop: way === 'open-file' });
          await a.loadText(TEXT, 'a.md');
          a.registry.run('view.fontLarger'); // this window's temporary size (CONTRACT §12.2)
          expect(a.typography.state().size, what).toBe(17);
          openOverlay(a, o);
          const want = load(way);
          await settle();
          expect(a.getText(), what).toBe(want);
          expect(panel(), what).toBeNull();
          expect(paletteOpen(), what).toBe(false);
          expect(document.activeElement, what).toBe(mode === 'split' ? content(a) : document.body);
          expect(a.layout.getMode(), what).toBe(mode);
          expect(a.typography.state().size, what).toBe(17);
          stopApp();
        }
      }
    }
  });

  it('a dirty document: the 丢弃 question comes first, over the open overlay; 取消 leaves the overlay, its focus and the document as they were; 丢弃 closes it and shows the new document with the editor focused (分栏)', async () => {
    for (const way of ['drop', 'open-file'] as const) {
      for (const o of ['settings', 'palette'] as const) {
        const what = `${way} ${o}`;
        const a = await start({ [LS_MODE]: 'split' }, { desktop: way === 'open-file' });
        await a.loadText(TEXT, 'a.md');
        a.editor.view.dispatch({ changes: { from: a.editor.view.state.doc.length, insert: 'more' } });
        const focused = openOverlay(a, o);
        load(way);
        await settle();
        expect(dialogUp(), what).toBe(true);
        expect(overlayOpen(o), what).toBe(true);
        expect(document.querySelector('.mdr-dialog-backdrop')!.contains(document.activeElement), what).toBe(true);
        if (o === 'settings') {
          // Later in the overlay than the panel's backdrop (which has no z-index): drawn above it.
          expect(backdrop()!.compareDocumentPosition(document.querySelector('.mdr-dialog-backdrop')!) & Node.DOCUMENT_POSITION_FOLLOWING, what).toBeTruthy();
        }
        expect(a.getText(), what).toBe(TEXT + 'more');
        answer('取消');
        await settle();
        expect(dialogUp(), what).toBe(false);
        expect(overlayOpen(o), what).toBe(true);
        expect(document.activeElement, what).toBe(focused);
        expect(a.getText(), what).toBe(TEXT + 'more');
        const want = load(way);
        await settle();
        expect(dialogUp(), what).toBe(true);
        expect(overlayOpen(o), what).toBe(true);
        answer('丢弃');
        await settle();
        expect(a.getText(), what).toBe(want);
        expect(panel(), what).toBeNull();
        expect(paletteOpen(), what).toBe(false);
        expect(document.activeElement, what).toBe(content(a));
        stopApp();
      }
    }
  });

  it('新建 and 打开… from the native menu while the palette is open (the menu leaves the palette up): the palette closes as the new document is shown', async () => {
    for (const id of ['file.new', 'file.open'] as const) {
      const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
      await a.loadText(TEXT, 'a.md');
      hoisted.picked = { docId: 'legacy:picked.md', name: 'picked.md', text: '# Picked\n', lastModified: 1, source: 'legacy' };
      openOverlay(a, 'palette');
      bridge!.emitCommand(id);
      await settle();
      expect(a.getText(), id).toBe(id === 'file.new' ? '' : '# Picked\n');
      expect(paletteOpen(), id).toBe(false);
      expect(document.activeElement, id).toBe(content(a));
      stopApp();
    }
  });

  it('nothing is loaded (a drop with nothing readable, a path that is gone): the overlay stays open with its focus', async () => {
    for (const way of ['drop', 'open-file'] as const) {
      for (const o of ['settings', 'palette'] as const) {
        const what = `${way} ${o}`;
        const a = await start({ [LS_MODE]: 'split' }, { desktop: way === 'open-file' });
        await a.loadText(TEXT, 'a.md');
        const focused = openOverlay(a, o);
        if (way === 'drop') drop(null);
        else bridge!.emitOpen('/d/gone.md');
        await settle();
        expect(toasts().length, what).toBeGreaterThan(0);
        expect(a.getText(), what).toBe(TEXT);
        expect(overlayOpen(o), what).toBe(true);
        expect(document.activeElement, what).toBe(focused);
        stopApp();
      }
    }
  });

  it('a load the app starts by itself — the R7 (a) re-read after its own save — leaves 设置 / the palette open with the keyboard where it was', async () => {
    const { SAVE_WAIT } = await import('../src/app/App');
    const ms = SAVE_WAIT.ms;
    try {
      // No wait for the save in flight: the same file opened again during it asks at once, and 丢弃 shows the file as read
      // then; once the save wrote, the app reads the file again (R7 (a)).
      SAVE_WAIT.ms = 0;
      for (const o of ['settings', 'palette'] as const) {
        const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
        bridge!.files.set('/d/r.md', '# R\n');
        bridge!.emitOpen('/d/r.md');
        await settle();
        expect(a.getText(), o).toBe('# R\n');
        a.editor.view.dispatch({ changes: { from: 4, insert: 'typed' } });
        let release: () => void = () => {};
        hoisted.saveGate = new Promise<void>((r) => { release = r; });
        a.registry.run('file.save');
        await settle();
        bridge!.emitOpen('/d/r.md');
        await settle();
        answer('丢弃');
        await settle();
        expect(a.getText(), o).toBe('# R\n');
        const focused = openOverlay(a, o);
        bridge!.files.set('/d/r.md', '# R\ntyped'); // what the save writes
        hoisted.saveGate = null;
        release();
        await settle(30);
        expect(a.getText(), o).toBe('# R\ntyped');
        expect(overlayOpen(o), o).toBe(true);
        expect(document.activeElement, o).toBe(focused);
        stopApp();
      }
    } finally {
      SAVE_WAIT.ms = ms;
    }
  });

  it('nor under a question: a load of the app\'s own (the test hook\'s, standing in for it) while the close question is up leaves that question the keyboard', async () => {
    const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
    await a.loadText(TEXT, 'a.md');
    a.editor.view.dispatch({ changes: { from: 0, insert: 'x' } });
    bridge!.emitCommand('app.closeRequested');
    await settle();
    expect(dialogUp()).toBe(true);
    const focused = document.activeElement;
    expect(document.querySelector('.mdr-dialog')!.contains(focused)).toBe(true);
    await a.loadText('# Other\n', 'other.md');
    expect(a.getText()).toBe('# Other\n');
    expect(document.activeElement).toBe(focused);
  });

  // 0.3.3. A native menu command bypasses the hold an open overlay has on the keyboard. It must not leave the keyboard
  // in the editor behind one: up to 0.3.2 the Enter meant for the palette wrote a line into the document.
  it('编辑 / 分栏 from the native menu while the palette is open: the palette closes, and the editor behind it has the keyboard', async () => {
    for (const [from, id, to] of [
      ['split', 'view.mode.edit', 'edit'], ['edit', 'view.mode.split', 'split'], ['preview', 'view.mode.edit', 'edit'],
      ['preview', 'view.mode.split', 'split'], ['edit', 'view.cycleMode', 'split'], ['split', 'view.mode.split', 'split'],
      ['edit', 'view.mode.edit', 'edit'],
    ] as const) for (const before of ['the editor', 'a toolbar button']) {
      const what = `${from}, ${id}, ${before} focused before`;
      const a = await start({ [LS_MODE]: from }, { desktop: true });
      await a.loadText(TEXT, 'a.md');
      if (before === 'the editor') a.editor.focus();
      else root.querySelector<HTMLElement>('.mdr-toolbar__btn')!.focus();   // (which the palette gives the focus back to)
      openOverlay(a, 'palette');
      bridge!.emitCommand(id);
      await settle();
      expect(root.dataset.mode, what).toBe(to);
      expect(paletteOpen(), what).toBe(false);
      expect(document.activeElement, what).toBe(content(a));
      expect(a.getText(), what).toBe(TEXT);
      stopApp();
    }
  });

  it('control: 预览 gives nothing the keyboard, so the palette stays open with it (§12.11)', async () => {
    for (const id of ['view.mode.preview', 'view.cycleMode'] as const) {
      const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
      await a.loadText(TEXT, 'a.md');
      const focused = openOverlay(a, 'palette');
      bridge!.emitCommand(id);
      await settle();
      expect(localStorage.getItem(LS_MODE), id).toBe('preview');
      expect(paletteOpen(), id).toBe(true);
      expect(document.activeElement, id).toBe(focused);
      stopApp();
    }
  });

  it('control: without an overlay the same menu items give the editor the keyboard, as before', async () => {
    const a = await start({ [LS_MODE]: 'preview' }, { desktop: true });
    await a.loadText(TEXT, 'a.md');
    bridge!.emitCommand('view.mode.edit');
    expect(document.activeElement).toBe(content(a));
  });

  it('control: 撤销 / 重做 from the native menu while the palette is open are its search field\'s own (G39): the document and the focus stay', async () => {
    const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
    await a.loadText(TEXT, 'a.md');
    a.editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    const focused = openOverlay(a, 'palette');
    for (const id of ['edit.undo', 'edit.redo'] as const) {
      bridge!.emitCommand(id);
      expect(a.getText(), id).toBe(`x${TEXT}`);
      expect(paletteOpen(), id).toBe(true);
      expect(document.activeElement, id).toBe(focused);
    }
  });

  // The palette opened over the question, and what was chosen there changed the document behind it (0.3.2 too).
  it('under a question the menu does nothing to the window: no mode, no palette, no 标题 1, 撤销 or 重做', async () => {
    const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
    await a.loadText(TEXT, 'a.md');
    a.editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    bridge!.emitCommand('app.closeRequested');
    await settle();
    expect(dialogUp()).toBe(true);
    const focused = document.activeElement;
    for (const id of ['view.mode.edit', 'view.mode.preview', 'view.cycleMode', 'view.palette', 'edit.heading1', 'edit.undo', 'edit.redo'] as const) {
      bridge!.emitCommand(id);
      expect(document.activeElement, id).toBe(focused);
      expect(a.getText(), id).toBe(`x${TEXT}`);
      expect(paletteOpen(), id).toBe(false);
      expect(localStorage.getItem(LS_MODE), id).toBe('split');
    }
    expect(dialogUp()).toBe(true);
  });

  it('and with 设置 open, that hook\'s load leaves the panel open with its focus (the app\'s own loads never close it)', async () => {
    for (const o of ['settings', 'palette'] as const) {
      const a = await start({ [LS_MODE]: 'split' });
      await a.loadText(TEXT, 'a.md');
      const focused = openOverlay(a, o);
      await a.loadText('# Other\n', 'other.md');
      expect(a.getText(), o).toBe('# Other\n');
      expect(overlayOpen(o), o).toBe(true);
      expect(document.activeElement, o).toBe(focused);
      stopApp();
    }
  });
});

describe('what 设置 changes', () => {
  it('默认字号 persists and puts this window back on it; 行高 keeps the window\'s offset; 设为默认 adopts the window\'s size', async () => {
    const a = await start();
    a.registry.run('view.fontLarger');
    expect(sessionStorage.getItem('mdr.fontOffset')).toBe('1');
    a.registry.run('view.settings');
    const size = panel()!.querySelector<HTMLInputElement>('input.mdr-settings__number')!;
    expect(size.value).toBe('16');
    expect(panel()!.querySelector('.mdr-settings__window')!.textContent).toContain('当前窗口临时为 17');
    change(size, '20');
    expect(localStorage.getItem('mdr.fontSize')).toBe('20');
    expect(sessionStorage.getItem('mdr.fontOffset')).toBeNull();
    expect(htmlSize()).toBe('20px');
    expect(panel()!.querySelector('.mdr-settings__window')).toBeNull();
    const value = root.querySelector<HTMLElement>('.mdr-toolbar__value')!;
    expect(value.textContent).toBe('20');
    expect(value.classList.contains('is-modified')).toBe(false);

    // A change made elsewhere while it is open shows in the panel.
    a.registry.run('view.fontLarger');
    expect(panel()!.querySelector('.mdr-settings__window')!.textContent).toContain('当前窗口临时为 21');
    const loose = panel()!.querySelector<HTMLInputElement>('input[type="radio"][name$="-lh"][value="2"]')!;
    change(loose);
    expect(localStorage.getItem('mdr.lineHeight')).toBe('2');
    expect(document.documentElement.style.getPropertyValue('--mdr-content-line-height')).toBe('2');
    expect(sessionStorage.getItem('mdr.fontOffset')).toBe('1');
    expect(htmlSize()).toBe('21px');

    panel()!.querySelector<HTMLButtonElement>('button[data-act="adopt"]')!.click();
    expect(localStorage.getItem('mdr.fontSize')).toBe('21');
    expect(sessionStorage.getItem('mdr.fontOffset')).toBeNull();
    expect(htmlSize()).toBe('21px');
    expect(value.classList.contains('is-modified')).toBe(false);
  });

  it('主题 goes through the app\'s theme without a toast', async () => {
    const a = await start();
    a.registry.run('view.settings');
    change(panel()!.querySelector<HTMLInputElement>('input[type="radio"][value="dark"]')!);
    expect(a.theme.get()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(toasts()).toEqual([]);
  });

  it('the 预览可编辑 switch is the ⌘⇧E controller: no 开 / 关 toast, it follows the toggle, and an enable that fails unchecks it', async () => {
    const a = await start();
    const p = hoisted.preview!;
    a.registry.run('view.settings');
    const sw = panel()!.querySelector<HTMLInputElement>('input.mdr-settings__switch')!;
    expect(sw.checked).toBe(true);          // on where the test hooks are installed
    sw.checked = false;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    expect(p.editable).toBe(false);
    expect(localStorage.getItem(LS_PREVIEW_EDIT)).toBe('0');
    const pressed = () => root.querySelector('.mdr-toolbar__btn[data-cmd="view.togglePreviewEdit"]')!.getAttribute('aria-pressed');
    expect(pressed()).toBe('false');
    expect(toasts()).toEqual([]);             // the switch shows the state; the panel raises no toast
    // ⌘⇧E (the command, with its own toast) moves the switch along.
    a.registry.run('view.togglePreviewEdit');
    expect(sw.checked).toBe(true);
    a.registry.run('view.togglePreviewEdit');
    expect(sw.checked).toBe(false);
    const before = toasts().length;
    // The editing code cannot be loaded this time (offline, a replaced deployment).
    p.setPreviewEditable = (on: boolean) => (on ? Promise.reject(new Error('offline')) : undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    sw.checked = true;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    await tick();
    expect(sw.checked).toBe(false);
    expect(pressed()).toBe('false');
    // Rule L4's own toast stays; nothing else is added.
    expect(toasts().slice(before)).toEqual([PREVIEW_EDIT_T.loadFailed]);
  });
});

describe('dispose and the window offset', () => {
  /** Window / document listeners added from now on and not removed, as `target|type|capture:count`. */
  const track = (): (() => string[]) => {
    const seen = new Map<string, Set<unknown>>();
    const keyOf = (t: EventTarget, type: string, o: unknown): string => {
      const cap = typeof o === 'boolean' ? o : !!(o as { capture?: boolean } | undefined)?.capture;
      return `${t === window ? 'window' : 'document'}|${type}|${cap}`;
    };
    for (const target of [window, document] as EventTarget[]) {
      const add = target.addEventListener;
      const rem = target.removeEventListener;
      vi.spyOn(target, 'addEventListener').mockImplementation(function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        const k = keyOf(this, type, o);
        if (!seen.has(k)) seen.set(k, new Set());
        seen.get(k)!.add(fn);
        return add.call(this, type, fn as EventListener, o as AddEventListenerOptions);
      });
      vi.spyOn(target, 'removeEventListener').mockImplementation(function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        seen.get(keyOf(this, type, o))?.delete(fn);
        return rem.call(this, type, fn as EventListener, o as EventListenerOptions);
      });
    }
    return () => [...seen].filter(([, fns]) => fns.size > 0).map(([k, fns]) => `${k}:${fns.size}`).sort();
  };

  it('dispose with 设置 open and a tooltip on screen leaves no window / document listener behind', async () => {
    const left = track();
    const a = await start();
    a.registry.run('view.settings');
    expect(panel()).not.toBeNull();
    const gear = root.querySelector<HTMLElement>('.mdr-toolbar__btn[data-cmd="view.settings"]')!;
    gear.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    await new Promise((r) => setTimeout(r, 450));
    expect(document.querySelector('.mdr-tooltip:not([hidden])')).not.toBeNull();
    expect(left().length).toBeGreaterThan(0); // the panel's resize listener and the tooltip's are among them
    a.dispose();
    app = null;
    expect(left()).toEqual([]);
  });

  it('A+ twice, then Enter in 默认字号 without a change: this window keeps its 18 px', async () => {
    const a = await start();
    a.registry.run('view.fontLarger');
    a.registry.run('view.fontLarger');
    expect(a.typography.state()).toMatchObject({ size: 18, offset: 2 });
    a.registry.run('view.settings');
    const field = panel()!.querySelector<HTMLInputElement>('input.mdr-settings__number')!;
    field.focus();
    expect(field.value).toBe('16');
    press(field, { key: 'Enter' });
    change(field, '16');
    field.blur();
    press(panel()!, { key: 'Escape' });
    expect(a.typography.state()).toMatchObject({ size: 18, offset: 2 });
    expect(htmlSize()).toBe('18px');
    expect(sessionStorage.getItem('mdr.fontOffset')).toBe('2');
    expect(localStorage.getItem('mdr.fontSize')).toBeNull();
  });
});
