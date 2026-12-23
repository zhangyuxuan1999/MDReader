// @vitest-environment jsdom
// test/fs-load-pins.test.ts — CONTRACT §12.7's load rule (fix round 4): three of its markings that no other committed
// test catches (fix round 4e, v4:check finding 4; its mutants M-recent, M-reload and M-records passed every committed
// unit test). Each `it` names the mutant it pins, or says it is a control:
//   [M-recent]  a recent file of the toolbar's list (App's openRecent, the web's handle path) is a load the reader
//               started: 设置 or the palette opened while the file is read is closed before the file is shown, and in
//               分栏 the editor then has the keyboard (where a typed key lands in the new document), in 预览 nothing;
//   [M-reload]  so is 重新载入 in the desktop's conflict toast (reloadFromDisk): 设置 open at the click, or 设置 / the
//               palette opened while the file is read, is closed before the disk's text is shown;
//   [M-records] every load clears the session records of 设置 and the palette (openFile): after a load of the app's own
//               under an overlay that recorded a preview-edit session's block, the menu's 标题 1 — and the palette's —
//               acts at CodeMirror's caret, not in that block of the replaced document.
// Next to each, the rule's other half as a control: a read that fails leaves the overlay open with its focus; with no
// load in between, the record is used (the command lands in the block). A reader load's end state is checked before the
// order (the overlay already closed at doc:loaded), so a load marked 'app' fails on the end state and a close moved after
// the new text is shown (v4:check's M-closelate) fails on the order alone. Nothing here presses Tab, presses a backdrop
// or sends a key to an element outside an overlay (fix round 4e changes how the overlays take those): an overlay is
// opened through the registry, as its key and its menu item do, and closed only by the load or command under test.
// Fakes for the preview, scroll sync, the worker and the stores as in test/fs-app-settings.test.ts. On the web a fake
// file service whose openHandle (a recent entry's read) can be held; on the desktop the real native file service over a
// fake bridge whose readFile can be held and whose writeFile refuses a save the way the shell does when another program
// changed the file (CONFLICT_MARK, as in test/r7-fs-desk.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LS_MODE, type Mode, type OpenedFile, type PreviewApi, type PreviewOptions, type RecentEntry, type SaveResult } from '../src/shared/types';
import type { MdrNative } from '../src/shared/native';
import { CONFLICT_MARK } from '../src/files/nativeBackend';
import { installLayoutStubs } from './editor.helpers';
import { loadInlineEdit } from '../src/preview/inlineEditLoader';
// Rule L: the editing module is a chunk of its own; loaded first so App's start installs it at once.
await loadInlineEdit();

installLayoutStubs();
// jsdom has no canvas: say so quietly (isFontAvailable then counts every font as installed, as it does in jsdom anyway).
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const hoisted = vi.hoisted(() => ({
  preview: null as (PreviewApi & { calls: string[]; editable: boolean }) | null,
  /** What the recent store lists: the toolbar's recent menu (the file chip). */
  recent: [] as RecentEntry[],
  /** What a recent entry's handle reads (the web file service's openHandle); null: the file is gone (NotFoundError). */
  handleFile: null as OpenedFile | null,
  /** While set, the web file service's openHandle and the bridge's readFile wait for it: a read still in flight. */
  readGate: null as Promise<void> | null,
  /** Every read started: 'handle:<name>' (openHandle), 'path:<path>' (the bridge's readFile). */
  reads: [] as string[],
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
      // createPreview's answer: a section.md-block it shows is the block of source lines data-line for data-lines (1);
      // anything else, or a block no longer in it, is none.
      blockOfElement: (node: Element) => {
        const w = node.closest?.<HTMLElement>('section.md-block') ?? null;
        if (!w || !el.contains(w)) return null;
        return { index: 0, id: Number(w.dataset.id ?? 1), startLine: Number(w.dataset.line ?? 1), lineCount: Number(w.dataset.lines ?? 1), kind: 0 as const };
      },
      // The section.md-block it shows under that data-id (a block re-rendered in place gets a new element, same id).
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
    list: async () => hoisted.recent.slice(), push: async () => {}, remove: async () => {},
    findByHandle: async () => undefined, findByPath: async () => undefined,
  }),
}));
vi.mock('../src/files/fileService', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/files/fileService')>();
  return {
    ...orig,
    // The desktop (window.mdrNative set): the real native service, which reads and writes through the fake bridge.
    // The web: a fake whose openHandle reads hoisted.handleFile, held while hoisted.readGate is set.
    createFileService: (recent: Parameters<typeof orig.createFileService>[0]) =>
      window.mdrNative ? orig.createFileService(recent) : {
        canSaveInPlace: true,
        newFile: (): OpenedFile => ({ docId: orig.UNTITLED_ID, name: '未命名.md', text: '', lastModified: 0, source: 'new' }),
        open: async () => null,
        openHandle: async (h: FileSystemFileHandle, docId?: string): Promise<OpenedFile> => {
          hoisted.reads.push(`handle:${h.name}`);
          if (hoisted.readGate) await hoisted.readGate;
          const f = hoisted.handleFile;
          if (!f) throw new DOMException('找不到这个文件', 'NotFoundError');
          return { ...f, docId: docId ?? f.docId, handle: h };
        },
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

/** The desktop bridge (src/shared/native.ts) as test/fs-app-settings.test.ts fakes it: a native menu command
 *  (`emitCommand`, which App's installNative hands to runShellCommand) and the shell's open-file (`emitOpen`), which reads
 *  `files` (path → text). Its readFile waits while hoisted.readGate is set; its writeFile refuses the next save as the
 *  shell does for a file another program changed since it was read (`conflictNext`: electron/fileIO.mjs's message). */
type Bridge = MdrNative & { emitCommand(id: string): void; emitOpen(path: string): void; files: Map<string, string>; conflictNext: boolean };
let bridge: Bridge | null = null;
const fakeBridge = (): Bridge => {
  const cmds: Array<(id: string) => void> = [];
  const opens: Array<(path: string) => void> = [];
  const files = new Map<string, string>();
  const b: Bridge = {
    platform: 'darwin',
    version: '0.2.1',
    files,
    conflictNext: false,
    openDialog: async () => null,
    saveDialog: async () => null,
    readFile: async (p: string) => {
      hoisted.reads.push(`path:${p}`);
      if (hoisted.readGate) await hoisted.readGate;
      const text = files.get(p);
      if (text === undefined) throw { code: 'ENOENT', message: '文件不存在或已被移动' };
      return { path: p, name: p.split('/').pop()!, text, lastModified: 1 };
    },
    writeFile: async (p: string, text: string) => {
      if (b.conflictNext) {
        b.conflictNext = false;
        throw { code: 'EIO', message: CONFLICT_MARK };
      }
      files.set(p, text);
      return { lastModified: 2 };
    },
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
  return b;
};

/** `desktop`: with the fake bridge (window.mdrNative), so App wires the native menu and uses the native file service. */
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
/** Disposes the running app and resets the fakes and the storages (after each test). */
const stop = (): void => {
  app?.dispose();
  app = null;
  root?.remove();
  delete window.mdrNative;
  bridge = null;
  hoisted.recent = [];
  hoisted.handleFile = null;
  hoisted.readGate = null;
  hoisted.reads = [];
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
const settle = async (n = 10): Promise<void> => { for (let i = 0; i < n; i++) await tick(); };
const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('.mdr-settings');
const paletteEl = (): HTMLElement => root.querySelector<HTMLElement>('.mdr-palette')!;
const paletteOpen = (): boolean => !paletteEl().hidden;
const paletteInput = (): HTMLInputElement => root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
const content = (a: App): HTMLElement => a.editor.view.contentDOM;
const toasts = (): string[] => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent ?? '');
const dialogUp = (): boolean => document.querySelector('.mdr-dialog') !== null;

type Overlay = 'settings' | 'palette';
const overlayOpen = (o: Overlay): boolean => (o === 'settings' ? panel() !== null : paletteOpen());
/** The element that has the focus inside the open overlay (设置's root, the palette's input), or null. */
const focusInOverlay = (o: Overlay): Element | null => {
  const box = o === 'settings' ? panel() : paletteOpen() ? paletteEl() : null;
  return box && box.contains(document.activeElement) ? document.activeElement : null;
};
/** 设置 or the palette opened through the registry, as ⌘, / ⇧⌘P and their menu items run it (no key is sent). */
const openOverlay = (a: App, o: Overlay): Element => {
  a.registry.run(o === 'settings' ? 'view.settings' : 'view.palette');
  const at = focusInOverlay(o);
  expect(at, `${o} opened with the focus in it`).not.toBeNull();
  return at!;
};
/** Where the keyboard is before the reader's action: the editor in 分栏 and 编辑; in 预览 nothing (<body>: the reader had
 *  clicked the preview). */
const focusForMode = (a: App, mode: Mode): void => {
  if (mode === 'preview') (document.activeElement as HTMLElement | null)?.blur?.();
  else a.editor.focus();
};
/** Holds every read (openHandle, the bridge's readFile) until the returned function runs. */
const holdReads = (): (() => void) => {
  let release: () => void = () => {};
  hoisted.readGate = new Promise<void>((r) => { release = r; });
  return () => {
    hoisted.readGate = null;
    release();
  };
};
/** What was on screen at each `doc:loaded` (App emits it right after the new text is in the editor): whether 设置 and the
 *  palette were still open, and the text shown. */
type AtLoad = { settings: boolean; palette: boolean; text: string };
const watchLoads = (a: App): AtLoad[] => {
  const seen: AtLoad[] = [];
  a.bus.on('doc:loaded', () => { seen.push({ settings: panel() !== null, palette: paletteOpen(), text: a.getText() }); });
  return seen;
};

const TEXT = '# Title\n\nhello world\n';
const OVERLAYS: Overlay[] = ['settings', 'palette'];
const NAME: Record<Overlay, string> = { settings: '设置', palette: 'the palette' };
const MODES = ['split', 'preview'] as const;

/** What a load the reader started leaves (CONTRACT §12.7): `want` shown; 设置 and the palette closed; the keyboard the
 *  editor's in 分栏 (where a typed key lands in the new document) and nobody's in 预览 (the close hands <body> back); the
 *  window's mode and temporary size (17) kept — and, checked last, the overlay already closed when the new text was
 *  shown. So a load marked 'app' fails on the end state, and a close moved after the load fails on the order alone. */
const expectReaderLoad = (a: App, mode: Mode, want: string, atLoad: AtLoad[]): void => {
  expect(a.getText()).toBe(want);
  expect(panel(), '设置 closed').toBeNull();
  expect(paletteOpen(), 'the palette closed').toBe(false);
  expect(document.activeElement, 'the focus').toBe(mode === 'preview' ? document.body : content(a));
  expect(a.editor.view.hasFocus, 'the editor has the focus').toBe(mode !== 'preview');
  expect(a.layout.getMode(), 'the mode').toBe(mode);
  expect(a.typography.state().size, 'the temporary size').toBe(17);
  // openFile closes them FIRST for a load the reader started: nothing of the new document is shown under them.
  expect(atLoad, 'at doc:loaded').toEqual([{ settings: false, palette: false, text: want }]);
};

// ---------------------------------------------------------------------------------------------------- M-recent (web)
describe('a recent file of the toolbar\'s list is the reader\'s load (web: openRecent, CONTRACT §12.7)', () => {
  const ALPHA: OpenedFile = { docId: 'fsa:alpha', name: 'alpha.md', text: '# Alpha\n\nalpha body\n', lastModified: 1, source: 'fsa' };
  const entry = (): RecentEntry => ({
    docId: ALPHA.docId, name: ALPHA.name, openedAt: 1,
    handle: { kind: 'file', name: ALPHA.name } as unknown as FileSystemFileHandle,
  });
  /** a.md shown in `mode`, this window's temporary size at +1 (17), alpha.md in the recent list (a file the reader opened
   *  before through 打开…). */
  const ready = async (mode: Mode): Promise<App> => {
    const a = await start({ [LS_MODE]: mode });
    await a.loadText(TEXT, 'a.md');
    a.registry.run('view.fontLarger'); // this window's temporary size (CONTRACT §12.2)
    expect(a.typography.state().size).toBe(17);
    hoisted.recent = [entry()];
    return a;
  };
  /** The reader opens the file chip's menu and clicks the entry `name`. */
  const clickRecent = async (name: string): Promise<void> => {
    root.querySelector<HTMLElement>('.mdr-toolbar__file')!.click();
    await settle();
    const li = [...root.querySelectorAll<HTMLElement>('.mdr-recent .mdr-recent__item')].find((x) => x.textContent === name);
    if (!li) throw new Error(`no recent entry ${name}`);
    li.click();
    await settle();
  };
  const discard = (): void => {
    const b = [...document.querySelectorAll<HTMLButtonElement>('.mdr-dialog__btn')].find((x) => x.textContent === '丢弃');
    if (!b) throw new Error('no 丢弃 button');
    b.click();
  };

  // v4:check's webrecent.mjs as unit tests. On the web the recent menu and the toolbar cannot be reached while an overlay
  // is up, so the overlay is one the reader opened while the file was being read (⌘, or ⇧⌘P after the click).
  for (const o of OVERLAYS) {
    for (const mode of MODES) {
      it(`[M-recent] ${NAME[o]} opened while the entry's file is read, ${mode}: closed before the file is shown; ${mode === 'split' ? 'the editor has the keyboard' : 'nothing is focused'}; mode and temporary size kept`, async () => {
        const a = await ready(mode);
        focusForMode(a, mode);
        hoisted.handleFile = ALPHA;
        const release = holdReads();
        await clickRecent('alpha.md');
        expect(hoisted.reads).toEqual(['handle:alpha.md']); // the read is in flight
        expect(a.getText()).toBe(TEXT);
        openOverlay(a, o);
        const atLoad = watchLoads(a);
        release();
        await settle();
        expectReaderLoad(a, mode, ALPHA.text, atLoad);
      });
    }
  }

  for (const o of OVERLAYS) {
    it(`[M-recent] a dirty document, ${NAME[o]}: the 丢弃 question comes first; ${NAME[o]} opened while the file is then read is closed before it is shown, the editor has the keyboard (分栏)`, async () => {
      const a = await ready('split');
      a.editor.view.dispatch({ changes: { from: a.editor.view.state.doc.length, insert: 'DIRTY' } });
      a.editor.focus();
      hoisted.handleFile = ALPHA;
      const release = holdReads();
      await clickRecent('alpha.md');
      expect(dialogUp()).toBe(true);
      expect(hoisted.reads).toEqual([]); // nothing is read before the answer
      discard();
      await settle();
      expect(dialogUp()).toBe(false);
      expect(hoisted.reads).toEqual(['handle:alpha.md']);
      openOverlay(a, o);
      const atLoad = watchLoads(a);
      release();
      await settle();
      expectReaderLoad(a, 'split', ALPHA.text, atLoad);
    });
  }

  for (const o of OVERLAYS) {
    it(`control: the entry's file is gone (the read fails), ${NAME[o]} opened during the read: it stays open with its focus, the document stays, an error toast names the file`, async () => {
      const a = await ready('split');
      a.editor.focus();
      hoisted.handleFile = null;
      const release = holdReads();
      await clickRecent('alpha.md');
      const focused = openOverlay(a, o);
      release();
      await settle();
      expect(toasts().some((t) => t.includes('alpha.md'))).toBe(true);
      expect(a.getText()).toBe(TEXT);
      expect(overlayOpen(o)).toBe(true);
      expect(document.activeElement).toBe(focused);
    });
  }
});

// ---------------------------------------------------------------------------------------------------- M-reload (desktop)
describe('重新载入 in the conflict toast is the reader\'s load (desktop: reloadFromDisk, CONTRACT §12.7)', () => {
  const PATH = '/d/a.md';
  const A_TEXT = '# A document\n\nfirst paragraph a\n';
  const DISK = '# A document\n\nchanged on disk by another program\n';
  const reloadButton = (): HTMLButtonElement | null =>
    [...document.querySelectorAll<HTMLButtonElement>('.mdr-toast__btn')].find((b) => b.textContent === '重新载入') ?? null;
  /** a.md opened from the shell in `mode` (it has a path), this window's temporary size at +1 (17), edited, and its 保存
   *  refused because another program changed the file: the toast with 覆盖保存 / 重新载入 / 另存为… is up, and the disk
   *  holds DISK. */
  const conflict = async (mode: Mode): Promise<App> => {
    const a = await start({ [LS_MODE]: mode }, { desktop: true });
    bridge!.files.set(PATH, A_TEXT);
    bridge!.emitOpen(PATH);
    await settle();
    expect(a.getText()).toBe(A_TEXT);
    a.registry.run('view.fontLarger'); // this window's temporary size (CONTRACT §12.2)
    a.editor.view.dispatch({ changes: { from: a.editor.view.state.doc.length, insert: 'typed' } });
    bridge!.files.set(PATH, DISK); // another program writes the file
    bridge!.conflictNext = true;
    a.registry.run('file.save');
    await settle();
    expect(reloadButton()).not.toBeNull();
    expect(a.getText()).toBe(`${A_TEXT}typed`);
    hoisted.reads = [];
    return a;
  };

  // v4:check's desk-r4.mjs CF as unit tests. The toast is drawn above 设置 (its host follows the panel's backdrop) and takes
  // the click while the panel keeps the keyboard; the palette covers the toasts, so only an overlay opened while the
  // file is read can be the palette.
  for (const mode of MODES) {
    it(`[M-reload] 重新载入 clicked with 设置 open, ${mode}: 设置 is closed before the disk's text is shown; ${mode === 'split' ? 'the editor has the keyboard' : 'nothing is focused'}; mode and temporary size kept`, async () => {
      const a = await conflict(mode);
      focusForMode(a, mode);
      openOverlay(a, 'settings');
      const atLoad = watchLoads(a);
      reloadButton()!.click();
      await settle();
      expect(hoisted.reads).toEqual([`path:${PATH}`]);
      expectReaderLoad(a, mode, DISK, atLoad);
    });
  }

  for (const o of OVERLAYS) {
    it(`[M-reload] ${NAME[o]} opened while 重新载入 reads the file (分栏): closed before the disk's text is shown, the editor has the keyboard`, async () => {
      const a = await conflict('split');
      a.editor.focus();
      const release = holdReads();
      reloadButton()!.click();
      await settle();
      expect(hoisted.reads).toEqual([`path:${PATH}`]); // the read is in flight
      openOverlay(a, o);
      const atLoad = watchLoads(a);
      release();
      await settle();
      expectReaderLoad(a, 'split', DISK, atLoad);
    });
  }

  it('control: 重新载入 of a file that is gone meanwhile, 设置 open: it stays open with its focus, the edited text stays, an error toast names the file', async () => {
    const a = await conflict('split');
    a.editor.focus();
    const focused = openOverlay(a, 'settings');
    bridge!.files.delete(PATH);
    expect(toasts().filter((t) => t.includes(CONFLICT_MARK))).toHaveLength(1);
    reloadButton()!.click();
    await settle();
    expect(hoisted.reads).toEqual([`path:${PATH}`]);
    // The conflict toast went with the click; the failure's is up and names the file.
    const now = toasts();
    expect(now).toHaveLength(1);
    expect(now[0]).toContain('a.md');
    expect(now[0]).not.toContain(CONFLICT_MARK);
    expect(a.getText()).toBe(`${A_TEXT}typed`);
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(focused);
  });
});

// ---------------------------------------------------------------------------------------------------- M-records
describe('every load clears the session records of 设置 and the palette (openFile, CONTRACT §12.6 / §12.7)', () => {
  /** rc.md: line 1 "first para", line 3 "second para", line 5 "third para here". */
  const TXT = 'first para\n\nsecond para\n\nthird para here\n';
  /** 标题 1 at CodeMirror's caret after a load of the same file (it stays where it was: line 1). */
  const AT_CARET = '# first para\n\nsecond para\n\nthird para here\n';
  /** 标题 1 in the session's block (line 5). */
  const IN_BLOCK = 'first para\n\nsecond para\n\n# third para here\n';
  type Then = 'no load' | 'an app load, the block kept' | 'an app load, the block re-rendered under its data-id';
  const THENS: Then[] = ['no load', 'an app load, the block kept', 'an app load, the block re-rendered under its data-id'];
  const tag = (then: Then): string => (then === 'no load' ? 'control:' : '[M-records]');

  /** 分栏 on the desktop: rc.md loaded, CodeMirror's caret on line 1, a preview-edit session live in the block of line 5
   *  (data-id 7, holding the focus), then `o` opened through the registry: its opening ends the session — 设置's commit,
   *  or the palette's input taking the focus, which ends it on its focusout (inlineEdit.ts) — and records that block.
   *  Returns with the overlay open and the focus in it. */
  const overSession = async (o: Overlay): Promise<{ a: App; block: HTMLElement; focused: Element }> => {
    const a = await start({ [LS_MODE]: 'split' }, { desktop: true });
    await a.loadText(TXT, 'rc.md');
    a.editor.view.dispatch({ selection: { anchor: 2 } });
    const block = document.createElement('section');
    block.className = 'md-block';
    block.dataset.id = '7';
    block.dataset.line = '5';
    block.setAttribute('contenteditable', 'true');
    root.querySelector('.mdr-preview')!.appendChild(block);
    block.focus();
    expect(document.activeElement).toBe(block);
    const p = hoisted.preview!;
    const end = (): void => {
      // jsdom keeps the focus on an element that stops being editable: blurred first, to the state Chromium leaves.
      if (document.activeElement === block) block.blur();
      block.removeAttribute('contenteditable');
      a.bus.emit('previewEdit:session', { id: null });
    };
    p.endEditSession = () => {
      p.calls.push('end');
      end();
    };
    a.bus.emit('previewEdit:session', { id: 3 });
    const focused = openOverlay(a, o);
    if (o === 'palette') end();
    expect(block.isConnected && !block.hasAttribute('contenteditable')).toBe(true);
    return { a, block, focused };
  };
  /** After `then`: nothing; or the app's own load of rc.md again (the test hook standing in for the R7 (a) re-read after
   *  the app's save; it leaves the overlay open with its keyboard) — byte-identical text keeps the worker's block ids
   *  (core.ts setDoc's re-seed), so the preview shows line 5 under data-id 7 again: the same element, or a new one
   *  rendered in its place. */
  const after = async (a: App, o: Overlay, block: HTMLElement, focused: Element, then: Then): Promise<void> => {
    if (then === 'no load') return;
    await a.loadText(TXT, 'rc.md');
    expect(a.getText()).toBe(TXT);
    expect(overlayOpen(o)).toBe(true);
    expect(document.activeElement).toBe(focused);
    expect(a.editor.view.state.selection.main.head).toBe(2); // CodeMirror's caret: where it was, line 1
    if (then === 'an app load, the block re-rendered under its data-id') {
      const now = document.createElement('section');
      now.className = 'md-block';
      now.dataset.id = '7';
      now.dataset.line = '5';
      block.replaceWith(now);
    }
  };

  // v4:check's desk-r4.mjs RC as unit tests (its mutant put the heading on "third para here").
  for (const o of OVERLAYS) {
    for (const then of THENS) {
      it(`${tag(then)} the menu's 标题 1 with ${NAME[o]} open over a session's block, ${then}: ${then === 'no load' ? 'in the block (the record is used)' : 'at CodeMirror\'s caret, line 1 (the load cleared the record)'}`, async () => {
        const { a, block, focused } = await overSession(o);
        await after(a, o, block, focused, then);
        bridge!.emitCommand('edit.heading1');
        expect(a.getText()).toBe(then === 'no load' ? IN_BLOCK : AT_CARET);
        expect(document.activeElement).toBe(content(a));
        expect(panel()).toBeNull(); // a menu command closes 设置, and an editor command the palette (since 0.3.3)
        expect(paletteOpen()).toBe(false);
      });
    }
  }

  for (const then of THENS) {
    it(`${tag(then)} the palette's own 标题 1 over a session's block, ${then}: ${then === 'no load' ? 'in the block' : 'at CodeMirror\'s caret, line 1'}, the editor focused`, async () => {
      const { a, block, focused } = await overSession('palette');
      await after(a, 'palette', block, focused, then);
      const input = paletteInput();
      input.value = '标题 1';
      input.dispatchEvent(new Event('input'));
      expect(root.querySelector<HTMLElement>('.mdr-palette__item.is-active')?.dataset.cmd).toBe('edit.heading1');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      expect(paletteOpen()).toBe(false);
      expect(a.getText()).toBe(then === 'no load' ? IN_BLOCK : AT_CARET);
      expect(document.activeElement).toBe(content(a));
    });
  }
});
