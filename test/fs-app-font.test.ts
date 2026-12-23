// @vitest-environment jsdom
// test/fs-app-font.test.ts — CONTRACT §12.2–§12.5 and §12.7, the App half: the reading font size wired into the real
// App — the stored 设置 size at start, this window's A− / A+ offset (sessionStorage), the shortcuts, the toolbar's 字号
// group, the typography choke point (one capture per burst before the write, the panes told, one restore in the next
// frame; in 分栏 each pane back on its own place and scroll sync back only after the settle chain; a step while a mode
// switch settles takes that switch's place; fix2 round: the reader's own input wins — any key but a bare modifier, a
// wheel or a press ends a size change's chain in every mode, never a mode switch's, and a caret move in the focused
// editor before the burst frame that leaves the restored screen keeps the editor where CodeMirror put it, the preview
// following it in 分栏 — fix3 round: judged by the selection's head, not its anchor, with the ±1 px edges; a switch
// into 分栏 before the burst frame leaves scroll sync on), the file chip's tooltip
// and screen-reader attributes, 恢复默认字号 with stored 设置 values, and dispose. The preview, scroll sync, the
// worker and the stores are fakes (the seams of test/app.previewEdit.test.ts); the relayout request is recorded with
// the CSS size <html> had when App made it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchQuery, findNext, openSearchPanel, setSearchQuery } from '@codemirror/search';
import { selectDocEnd } from '@codemirror/commands';
import { LS_MODE, type OpenedFile, type PreviewApi, type PreviewOptions, type SaveResult } from '../src/shared/types';
import type { DisposableEditorApi } from '../src/editor/createEditor';
import { formatShortcut } from '../src/shared/keys';
import { installLayoutStubs } from './editor.helpers';
import { loadInlineEdit } from '../src/preview/inlineEditLoader';
// Rule L: the editing module is a chunk of its own; loaded first so App's start installs it at once.
await loadInlineEdit();

installLayoutStubs();

const hoisted = vi.hoisted(() => ({
  preview: null as (PreviewApi & { calls: string[]; top: { line: number; fraction: number } }) | null,
  /** `master`: what the fake scroll sync reports; null = a fake without master() (as the other full-App files). */
  sync: { calls: [] as string[], master: 'editor' as 'editor' | 'preview' | null },
  /** One entry per requestPreviewRelayout: the content font size on <html> at that moment ('' = the default). */
  relayouts: [] as string[],
}));

const htmlSize = (): string => document.documentElement.style.getPropertyValue('--mdr-content-font-size');

vi.mock('../src/preview/relayout', () => ({
  requestPreviewRelayout: () => {
    hoisted.relayouts.push(document.documentElement.style.getPropertyValue('--mdr-content-font-size'));
  },
  registerPreviewRelayout: () => () => {},
}));
vi.mock('../src/preview/createPreview', () => ({
  createPreview: (o: PreviewOptions) => {
    const el = document.createElement('div');
    el.className = 'mdr-preview';
    o.parent.appendChild(el);
    const calls: string[] = [];
    const size = () => document.documentElement.style.getPropertyValue('--mdr-content-font-size');
    const p = {
      el, calls, top: { line: 1, fraction: 0 },
      applyStructure() {}, applyStructureDelta() {}, applyHtml() {}, applyOutline() {},
      blockCount: () => 1,
      blockAtLine: (line: number) => ({ index: 0, id: 1, startLine: line, lineCount: 1, kind: 0 as const }),
      blockOfElement: () => null,
      elementOfBlock: () => null,
      setPreviewEditable() {}, isPreviewEditable: () => false, endEditSession() {}, flushEditSession() {},
      lineToScrollTop: () => 0,
      scrollTopToLine: () => ({ line: 1, fraction: 0 }),
      topVisible: () => {
        calls.push(`topVisible@${size()}`);
        return p.top;
      },
      isLineVisible: () => true,
      scrollToLine(line: number, fraction = 0) { calls.push(`scrollToLine:${line}:${fraction}`); },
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
  createScrollSync: () => ({
    setEnabled(on: boolean) { hoisted.sync.calls.push(`setEnabled:${on}`); },
    syncNow(from: string) { hoisted.sync.calls.push(`syncNow:${from}`); },
    dispose() {},
    ...(hoisted.sync.master ? { master: () => hoisted.sync.master } : {}),
  }),
}));
vi.mock('../src/app/workerClient', () => ({
  // It answers a document with its structure, as the real one does: until then a switch into 分栏 leaves scroll sync off.
  createWorkerClient: (on: { onStructure(m: unknown): void }) => ({
    setDoc(_id: string, version: number) {
      const stats = { chars: 1, charsNoSpace: 1, cjk: 0, latinWords: 1, lines: 1, readingMinutes: 1 };
      queueMicrotask(() => on.onStructure({ version, stats, changed: [], blocks: [] }));
    },
    edit() {}, viewport() {}, need() {}, setOptions() {}, draft() {},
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
      open: async () => null,
      openHandle: async () => { throw new Error('unused'); },
      fromDrop: async () => null,
      save: async (file: OpenedFile, text: string): Promise<SaveResult> => ({ ok: true, savedAt: Date.now(), file: { ...file, text } }),
      saveAs: async (text: string, name: string): Promise<SaveResult> =>
        ({ ok: true, savedAt: Date.now(), file: { docId: 'x', name, text, lastModified: 0, source: 'fsa' } }),
    }),
  };
});

type App = Awaited<ReturnType<typeof import('../src/app/App').createApp>>;
let root: HTMLElement;
let app: App | null = null;

/** A window: `local` is what 设置 stored, `session` this window's sessionStorage (kept = a reload of the window). */
const start = async (local: Record<string, string> = {}, session: Record<string, string> = {}): Promise<App> => {
  for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(session)) sessionStorage.setItem(k, v);
  root = document.createElement('div');
  document.body.appendChild(root);
  const { createApp } = await import('../src/app/App');
  app = await createApp(root);
  return app;
};
const stop = (): void => {
  app?.dispose();
  app = null;
  root?.remove();
};
const btn = (cmd: string) => root.querySelector<HTMLButtonElement>(`.mdr-toolbar__btn[data-cmd="${cmd}"]`)!;
const value = () => root.querySelector<HTMLButtonElement>('.mdr-toolbar__value')!;
const press = (init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const frames = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await frame();
};
const offset = (): string | null => sessionStorage.getItem('mdr.fontOffset');

beforeEach(() => {
  document.body.replaceChildren();
  hoisted.sync.calls.length = 0;
  hoisted.sync.master = 'editor';
  hoisted.relayouts.length = 0;
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('style');
  localStorage.clear();
  sessionStorage.clear();
});

describe('the 设置 size and this window\'s offset', () => {
  it('a stored 设置 size is on <html> before the app is built; the toolbar shows it, not modified', async () => {
    const a = await start({ 'mdr.fontSize': '18' });
    expect(htmlSize()).toBe('18px');
    expect(a.typography.state()).toMatchObject({ offset: 0, size: 18, prefs: { fontSize: 18 } });
    expect(value().textContent).toBe('18');
    expect(value().classList.contains('is-modified')).toBe(false);
    expect(value().dataset.tip).toBe('字号 18（默认）');
    expect(value().getAttribute('aria-label')).toBe('字号 18（默认）');
  });

  it('nothing stored: no inline property at all (the tokens.css defaults render as before)', async () => {
    await start();
    expect(document.documentElement.getAttribute('style') ?? '').not.toMatch(/--mdr-content-/);
    expect(value().textContent).toBe('16');
  });

  it('A+ changes this window only: localStorage untouched, sessionStorage offset 1, the number marked with its way back', async () => {
    await start({ 'mdr.fontSize': '18' });
    btn('view.fontLarger').click();
    expect(htmlSize()).toBe('19px');
    expect(localStorage.getItem('mdr.fontSize')).toBe('18');
    expect(offset()).toBe('1');
    expect(value().textContent).toBe('19');
    expect(value().classList.contains('is-modified')).toBe(true);
    expect(value().dataset.tip).toBe('当前窗口临时字号 19 · 点按恢复为 18');
    expect(value().getAttribute('aria-label')).toBe('当前窗口临时字号 19 · 点按恢复为 18');
    btn('view.fontSmaller').click();
    btn('view.fontSmaller').click();
    expect(htmlSize()).toBe('17px');
    expect(offset()).toBe('-1');
    expect(localStorage.getItem('mdr.fontSize')).toBe('18');
  });

  it('a new window starts from the 设置 size; a reload of the same window keeps its offset', async () => {
    await start({ 'mdr.fontSize': '18' });
    btn('view.fontLarger').click();
    expect(htmlSize()).toBe('19px');
    stop();
    // dispose took its properties off <html>.
    expect(htmlSize()).toBe('');
    // A reload of the same window: its sessionStorage is still there.
    await start();
    expect(htmlSize()).toBe('19px');
    expect(value().textContent).toBe('19');
    expect(value().classList.contains('is-modified')).toBe(true);
    stop();
    // A new window (or a restart): an empty sessionStorage.
    sessionStorage.clear();
    await start();
    expect(htmlSize()).toBe('18px');
    expect(value().classList.contains('is-modified')).toBe(false);
  });

  it('the number: a click while modified goes back to the 设置 size (view.fontReset); at the 设置 size it does nothing', async () => {
    const a = await start();
    const run = vi.spyOn(a.registry, 'run');
    value().click();
    expect(run).not.toHaveBeenCalled();
    btn('view.fontLarger').click();
    btn('view.fontLarger').click();
    expect(value().dataset.tip).toBe('当前窗口临时字号 18 · 点按恢复为 16');
    run.mockClear();
    value().click();
    expect(run).toHaveBeenCalledWith('view.fontReset');
    expect(htmlSize()).toBe('');
    expect(offset()).toBeNull();
    expect(value().dataset.tip).toBe('字号 16（默认）');
    expect(value().classList.contains('is-modified')).toBe(false);
  });

  it('恢复默认字号 (the number, view.fontReset) with stored 设置 values drops only this window\'s offset; size, line height and font stay stored', async () => {
    const a = await start({ 'mdr.fontSize': '18', 'mdr.lineHeight': '2', 'mdr.fontBody': 'serif' });
    expect(htmlSize()).toBe('18px');
    btn('view.fontLarger').click();
    btn('view.fontLarger').click();
    expect(htmlSize()).toBe('20px');
    value().click();                                   // the toolbar number
    expect(htmlSize()).toBe('18px');
    expect(offset()).toBeNull();
    expect(localStorage.getItem('mdr.fontSize')).toBe('18');
    expect(localStorage.getItem('mdr.lineHeight')).toBe('2');
    expect(localStorage.getItem('mdr.fontBody')).toBe('serif');
    expect(a.typography.state().prefs).toMatchObject({ fontSize: 18, lineHeight: 2, bodyFont: 'serif' });
    btn('view.fontSmaller').click();
    expect(htmlSize()).toBe('17px');
    a.registry.run('view.fontReset');                  // 视图 → 恢复默认字号
    expect(htmlSize()).toBe('18px');
    expect(document.documentElement.style.getPropertyValue('--mdr-content-line-height')).toBe('2');
    expect(localStorage.getItem('mdr.fontSize')).toBe('18');
    expect(localStorage.getItem('mdr.lineHeight')).toBe('2');
    expect(localStorage.getItem('mdr.fontBody')).toBe('serif');
  });

  it('bounds: at 32 A+ is aria-disabled and ⌘= changes nothing; at 12 the same for A−', async () => {
    const a = await start({ 'mdr.fontSize': '31' });
    btn('view.fontLarger').click();
    expect(htmlSize()).toBe('32px');
    expect(btn('view.fontLarger').getAttribute('aria-disabled')).toBe('true');
    expect(btn('view.fontLarger').disabled).toBe(false);   // never `disabled` for a bound
    const run = vi.spyOn(a.registry, 'run');
    btn('view.fontLarger').click();
    expect(run).not.toHaveBeenCalled();
    press({ key: '=', code: 'Equal', ctrlKey: true });
    expect(htmlSize()).toBe('32px');
    expect(offset()).toBe('1');
    expect(btn('view.fontSmaller').hasAttribute('aria-disabled')).toBe(false);
    stop();
    sessionStorage.clear();
    localStorage.clear();
    await start({ 'mdr.fontSize': '13' });
    press({ key: '-', code: 'Minus', ctrlKey: true });
    expect(htmlSize()).toBe('12px');
    expect(btn('view.fontSmaller').getAttribute('aria-disabled')).toBe('true');
    press({ key: '-', code: 'Minus', ctrlKey: true });
    expect(htmlSize()).toBe('12px');
    expect(offset()).toBe('-1');
  });

  it('another window\'s 设置 change (storage event) reaches this one at once and keeps this window\'s offset', async () => {
    const a = await start();
    btn('view.fontLarger').click();
    btn('view.fontLarger').click();
    expect(htmlSize()).toBe('18px');
    await frame();   // that burst is over
    localStorage.setItem('mdr.fontSize', '20');
    window.dispatchEvent(new StorageEvent('storage', { key: 'mdr.fontSize', oldValue: null, newValue: '20' }));
    expect(a.typography.state()).toMatchObject({ offset: 2, size: 22, prefs: { fontSize: 20 } });
    expect(htmlSize()).toBe('22px');
    expect(value().dataset.tip).toBe('当前窗口临时字号 22 · 点按恢复为 20');
    // It went through the choke point like any other change.
    expect(hoisted.relayouts).toEqual(['', '18px']);
  });
});

describe('commands and shortcuts (CONTRACT §12.7)', () => {
  it('registered right after 预览可编辑 as global commands with their zh-CN titles; the toolbar buttons are live', async () => {
    const a = await start();
    const ids = a.registry.list().map((c) => c.id);
    const at = ids.indexOf('view.togglePreviewEdit');
    expect(ids.slice(at + 1, at + 5)).toEqual(['view.settings', 'view.fontLarger', 'view.fontSmaller', 'view.fontReset']);
    expect(a.registry.get('view.settings')).toMatchObject({ title: '设置…', shortcut: 'Mod-,', scope: 'global' });
    expect(a.registry.get('view.fontLarger')).toMatchObject({ title: '增大字号', shortcut: 'Mod-=', scope: 'global' });
    expect(a.registry.get('view.fontSmaller')).toMatchObject({ title: '减小字号', shortcut: 'Mod--', scope: 'global' });
    expect(a.registry.get('view.fontReset')).toMatchObject({ title: '恢复默认字号', scope: 'global' });
    expect(a.registry.get('view.fontReset')!.shortcut).toBeUndefined();
    for (const [cmd, tip, key] of [
      ['view.fontSmaller', '减小字号', 'Mod--'],
      ['view.fontLarger', '增大字号', 'Mod-='],
      ['view.settings', '设置…', 'Mod-,'],
    ] as const) {
      expect(btn(cmd).disabled).toBe(false);
      expect(btn(cmd).dataset.tip).toBe(tip);
      expect(btn(cmd).dataset.tipKey).toBe(formatShortcut(key));
    }
  });

  it('⌘= / ⌘- / ⇧⌘= (the + of a US layout) / numpad ⌘+ / a German ⌘- step the size; ⌘/ still cycles the mode', async () => {
    const a = await start();
    const steps: Array<[KeyboardEventInit, string]> = [
      [{ key: '=', code: 'Equal', ctrlKey: true }, '17px'],
      [{ key: '-', code: 'Minus', ctrlKey: true }, ''],
      [{ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, '17px'],
      [{ key: '+', code: 'NumpadAdd', ctrlKey: true }, '18px'],
      // German layout: '-' is on the US '/' key, which used to reach 切换模式 by its position.
      [{ key: '-', code: 'Slash', ctrlKey: true }, '17px'],
      [{ key: '-', code: 'NumpadSubtract', ctrlKey: true }, ''],
    ];
    const mode0 = a.layout.getMode();
    for (const [init, want] of steps) {
      const e = press(init, a.editor.view.contentDOM);
      expect(e.defaultPrevented).toBe(true);
      expect(htmlSize(), JSON.stringify(init)).toBe(want);
    }
    expect(a.layout.getMode()).toBe(mode0);
    expect(localStorage.getItem('mdr.fontSize')).toBeNull();
    press({ key: '/', code: 'Slash', ctrlKey: true });
    expect(a.layout.getMode()).not.toBe(mode0);
    expect(htmlSize()).toBe('');
  });
});

describe('the choke point (CONTRACT §12.3)', () => {
  const spies = (a: App) => {
    const ed = a.editor as DisposableEditorApi;
    return { before: vi.spyOn(ed, 'beforeTypography'), after: vi.spyOn(ed, 'afterTypography') };
  };

  it('预览: a burst is captured once from the old layout, every change re-measures the editor, one restore in the next frame', async () => {
    const a = await start({ [LS_MODE]: 'preview' });
    const p = hoisted.preview!;
    p.top = { line: 40, fraction: 0.25 };
    const s = spies(a);
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    a.registry.run('view.fontLarger');
    a.registry.run('view.fontLarger');
    a.registry.run('view.fontLarger');
    expect(htmlSize()).toBe('19px');
    // First change only, and before its write: the preview was told and read while <html> still had the old size.
    expect(hoisted.relayouts).toEqual(['']);
    expect(p.calls).toEqual(['topVisible@']);
    expect(s.before).toHaveBeenCalledTimes(1);
    expect(s.after).toHaveBeenCalledTimes(3);
    await frames(2);
    expect(p.calls.filter((c) => c.startsWith('scrollToLine'))).toEqual(['scrollToLine:40:0.25']);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false']);
    // The next burst is captured afresh.
    p.calls.length = 0;
    a.registry.run('view.fontSmaller');
    expect(hoisted.relayouts).toEqual(['', '19px']);
    expect(p.calls).toEqual(['topVisible@19px']);
    expect(s.before).toHaveBeenCalledTimes(2);
  });

  // 分栏 (review fix round, lead): a size change keeps what is on screen in BOTH panes, whichever one scroll sync follows.
  // After a TOC jump the editor centres the heading and the preview has it on top; re-syncing them slid the heading 12
  // lines down the preview. App's settle chain: the burst frame, MODE_SETTLE_PASSES (3) passes, then scroll sync comes
  // back once neither pane has moved for 2 frames.
  /** 分栏 with the panes on different lines: the editor (spied) on 4 + 0.75, the preview (fake) on 12 + 0.5. */
  const splitApart = async () => {
    const a = await start();
    expect(a.layout.getMode()).toBe('split');
    const p = hoisted.preview!;
    p.top = { line: 12, fraction: 0.5 };
    const edTop = vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 4, fraction: 0.75 });
    const edScroll = vi.spyOn(a.editor, 'scrollToLine');
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    const pvScrolls = () => p.calls.filter((c) => c.startsWith('scrollToLine'));
    const resumes = () => hoisted.sync.calls.filter((c) => c === 'setEnabled:true').length;
    return { a, p, edTop, edScroll, pvScrolls, resumes };
  };

  for (const master of ['editor', 'preview', null] as const) {
    it(`分栏 (sync master ${master ?? 'not reported'}): both panes captured once before the write, each restored to its own place, no syncNow; sync back on only after the settle chain`, async () => {
      hoisted.sync.master = master;
      const { p, edTop, edScroll, pvScrolls, resumes } = await splitApart();
      btn('view.fontLarger').click();
      btn('view.fontLarger').click();
      // The first change only, both panes, from the old layout; neither may follow the other from now on.
      expect(edTop).toHaveBeenCalledTimes(1);
      expect(p.calls).toEqual(['topVisible@']);
      expect(hoisted.sync.calls).toEqual(['setEnabled:false']);
      await frames(1);
      // The burst frame: each pane back on its own line.
      expect(edScroll.mock.calls).toEqual([[4, 0.75]]);
      expect(pvScrolls()).toEqual(['scrollToLine:12:0.5']);
      expect(hoisted.sync.calls).toEqual(['setEnabled:false', 'setEnabled:false']);
      // The 3 settle passes: still off (a scroll event of the restore reaching the sync would re-sync the panes).
      await frames(3);
      expect(resumes()).toBe(0);
      await frames(4);
      expect(resumes()).toBe(1);
      expect(hoisted.sync.calls.at(-1)).toBe('setEnabled:true');
      expect(hoisted.sync.calls.filter((c) => c.startsWith('syncNow'))).toEqual([]);
      // Nothing pulled either pane anywhere else.
      expect(new Set(edScroll.mock.calls.map((c) => c.join(':')))).toEqual(new Set(['4:0.75']));
      expect(new Set(pvScrolls())).toEqual(new Set(['scrollToLine:12:0.5']));
    });
  }

  it('分栏: a pane that still moves keeps scroll sync off until neither has moved for 2 frames — at most 20 frames', async () => {
    const { p, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(4);   // the burst frame and the 3 settle passes
    // The preview keeps moving (its own re-anchoring, CodeMirror re-measuring): a write every frame.
    for (let i = 1; i <= 5; i++) {
      p.el.scrollTop = i * 10;
      await frames(1);
    }
    expect(resumes()).toBe(0);
    await frames(1);
    expect(resumes()).toBe(0);   // still for one frame
    await frames(1);
    expect(resumes()).toBe(1);   // for two
    // Movement that never stops: back on after 20 frames anyway.
    btn('view.fontLarger').click();
    await frames(4);
    for (let i = 1; i <= 19; i++) {
      p.el.scrollTop = 1000 + i * 10;
      await frames(1);
    }
    expect(resumes()).toBe(1);
    p.el.scrollTop = 2000;
    await frames(1);
    expect(resumes()).toBe(2);
  });

  it('分栏: the reader wheeling or pressing a pane during that wait gets scroll sync back at once, and no pane is pulled back', async () => {
    for (const [pane, type] of [['preview', 'wheel'], ['editor', 'pointerdown'], ['preview', 'touchstart']] as const) {
      const { a, p, edScroll, pvScrolls, resumes } = await splitApart();
      btn('view.fontLarger').click();
      await frames(1);
      expect(resumes()).toBe(0);
      const el = pane === 'preview' ? p.el : a.editor.view.scrollDOM;
      el.dispatchEvent(new Event(type, { bubbles: true }));
      expect(resumes(), `${pane} ${type}`).toBe(1);
      // The pane moved away from its capture: the passes that are left do not pull it back.
      p.top = { line: 200, fraction: 0 };
      edScroll.mockClear();
      const before = pvScrolls().length;
      await frames(8);
      expect(edScroll).not.toHaveBeenCalled();
      expect(pvScrolls()).toHaveLength(before);
      expect(resumes()).toBe(1);
      stop();
    }
  });

  it('分栏: a key that may scroll (PageDown) ends that wait at once; a bare modifier (the ⌘ of the next ⌘=) does not', async () => {
    const { a, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(2);
    press({ key: 'Meta', metaKey: true }, a.editor.view.contentDOM);
    press({ key: 'Shift', shiftKey: true }, a.editor.view.contentDOM);
    expect(resumes()).toBe(0);
    press({ key: 'PageDown' }, a.editor.view.contentDOM);
    expect(resumes()).toBe(1);
    await frames(10);
    expect(resumes()).toBe(1);
    // Outside the wait a key changes nothing.
    press({ key: 'PageDown' }, a.editor.view.contentDOM);
    expect(resumes()).toBe(1);
  });

  // fix2 round (v:position N1, v:quality N2): a ⌘ / Ctrl / ⌥ chord scrolls the editor as much as PageDown — ⌘↓, ⌘G, ⌘Z,
  // a pasted ⌘V — and the preview never followed it (sync came back on later without re-syncing).
  it('分栏: ANY key but a bare modifier ends that wait — a ⌘ / Ctrl / ⌥ chord too; a bare ⌘ / ⌥ / ⇧ / Ctrl / CapsLock does not (in the passes and in the quiet wait)', async () => {
    const bare: KeyboardEventInit[] = [
      { key: 'Meta', metaKey: true }, { key: 'Alt', altKey: true }, { key: 'Shift', shiftKey: true },
      { key: 'Control', ctrlKey: true }, { key: 'CapsLock' },
    ];
    const chords: KeyboardEventInit[] = [
      { key: 'ArrowDown', metaKey: true }, { key: 'End', ctrlKey: true }, { key: 'ArrowDown', altKey: true },
      { key: 'v', metaKey: true }, { key: 'Dead', altKey: true },
    ];
    for (const phase of ['passes', 'wait'] as const) {
      for (const chord of chords) {
        const { a, p, resumes } = await splitApart();
        btn('view.fontLarger').click();
        if (phase === 'passes') await frames(2);
        else {
          await frames(4);          // the burst frame and the 3 passes: the quiet wait has begun
          p.el.scrollTop = 10;      // a pane still moving keeps it waiting
          await frames(1);
        }
        for (const k of bare) press(k, a.editor.view.contentDOM);
        expect(resumes(), `${phase}: bare modifiers`).toBe(0);
        press(chord, a.editor.view.contentDOM);
        expect(resumes(), `${phase}: ${JSON.stringify(chord)}`).toBe(1);
        stop();
      }
    }
  });

  it('分栏: ⌘= during that wait starts a clean new burst — its before() runs first (the shortcut listener is on window), sync stays off until its own chain is over', async () => {
    const { a, p, edTop, edScroll, pvScrolls, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(4);
    p.el.scrollTop = 10;
    await frames(1);   // in the quiet wait
    expect(resumes()).toBe(0);
    // The reader is elsewhere by the next step.
    p.top = { line: 30, fraction: 0.25 };
    edTop.mockReturnValue({ line: 9, fraction: 0.5 });
    edScroll.mockClear();
    const k = hoisted.sync.calls.length;
    press({ key: 'Control', ctrlKey: true }, a.editor.view.contentDOM);   // the chord's modifier comes first
    const e = press({ key: '=', code: 'Equal', ctrlKey: true }, a.editor.view.contentDOM);
    expect(e.defaultPrevented).toBe(true);
    expect(htmlSize()).toBe('18px');
    // Only the new burst's before(): the keydown did not turn scroll sync on in between.
    expect(hoisted.sync.calls.slice(k)).toEqual(['setEnabled:false']);
    await frames(1);
    expect(edScroll.mock.calls).toEqual([[9, 0.5]]);
    expect(pvScrolls().at(-1)).toBe('scrollToLine:30:0.25');
    await frames(3);
    expect(resumes()).toBe(0);
    await frames(4);
    expect(resumes()).toBe(1);
    expect(hoisted.sync.calls.slice(k).filter((c) => c === 'setEnabled:true')).toHaveLength(1);
  });

  // fix2 round (v:position N2): in 编辑 / 预览 no input ended the restore's passes, so a caret key 1–3 frames after a step
  // was pulled back. Every mode now: the reader's own wheel, press or key ends a SIZE change's chain.
  it('编辑 / 预览: the reader\'s key, chord, wheel or press during a size change\'s chain ends it — no pass pulls the pane back, scroll sync untouched; a bare modifier does not', async () => {
    for (const mode of ['edit', 'preview'] as const) {
      for (const input of ['none', 'bare', 'key', 'chord', 'wheel', 'pointerdown'] as const) {
        const a = await start({ [LS_MODE]: mode });
        const p = hoisted.preview!;
        const edTop = vi.spyOn(a.editor, 'topVisible');
        const edScroll = vi.spyOn(a.editor, 'scrollToLine');
        const setTop = (t: { line: number; fraction: number }): void => {
          if (mode === 'edit') edTop.mockReturnValue(t);
          else p.top = t;
        };
        const scrolls = (): string[] => (mode === 'edit'
          ? edScroll.mock.calls.map((c) => `${c[0]}:${c[1]}`)
          : p.calls.filter((c) => c.startsWith('scrollToLine')).map((c) => c.slice('scrollToLine:'.length)));
        const pane = mode === 'edit' ? a.editor.view.scrollDOM : p.el;
        const keyTarget = mode === 'edit' ? a.editor.view.contentDOM : document.body;
        setTop({ line: 40, fraction: 0.25 });
        edScroll.mockClear();
        p.calls.length = 0;
        hoisted.sync.calls.length = 0;
        a.registry.run('view.fontLarger');
        await frames(1);
        expect(scrolls(), `${mode} ${input}: the burst frame`).toEqual(['40:0.25']);
        // The pane is elsewhere now (the reader's own scroll, or a late measure): a pass would put it back.
        setTop({ line: 300, fraction: 0 });
        if (input === 'bare') press({ key: 'Meta', metaKey: true }, keyTarget);
        else if (input === 'key') press({ key: 'PageDown' }, keyTarget);
        else if (input === 'chord') press({ key: 'ArrowDown', metaKey: true }, keyTarget);
        else if (input !== 'none') pane.dispatchEvent(new Event(input, { bubbles: true }));
        await frames(6);
        if (input === 'none' || input === 'bare') {
          expect(scrolls().length, `${mode} ${input}: the passes went on`).toBeGreaterThan(1);
          expect(new Set(scrolls())).toEqual(new Set(['40:0.25']));
        } else {
          expect(scrolls(), `${mode} ${input}: no pass after the input`).toEqual(['40:0.25']);
        }
        expect(hoisted.sync.calls, `${mode} ${input}`).toEqual(['setEnabled:false']);
        stop();
      }
    }
  });

  it('a mode switch\'s passes are not ended by the reader\'s input (预览 → 编辑, then a key, a chord or a wheel: the shown editor is still put back on the place)', async () => {
    for (const input of ['key', 'chord', 'wheel'] as const) {
      const a = await start({ [LS_MODE]: 'preview' });
      const p = hoisted.preview!;
      p.top = { line: 40, fraction: 0.25 };
      // Just shown: the editor has not measured, its top line is not the place yet.
      vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 7, fraction: 0 });
      const scroll = vi.spyOn(a.editor, 'scrollToLine');
      a.registry.run('view.mode.edit');
      expect(scroll.mock.calls).toEqual([[40, 0.25]]);
      if (input === 'key') press({ key: 'PageDown' }, a.editor.view.contentDOM);
      else if (input === 'chord') press({ key: 'ArrowDown', metaKey: true }, a.editor.view.contentDOM);
      else a.editor.view.scrollDOM.dispatchEvent(new Event('wheel', { bubbles: true }));
      await frames(3);
      expect(scroll.mock.calls.length, input).toBeGreaterThan(1);
      expect(scroll.mock.calls.every(([l, f]) => l === 40 && f === 0.25)).toBe(true);
      stop();
    }
  });

  // v:quality N1 (mutant R-burstOff): CONTRACT §12.3 — a mode switch in between positions the panes and sets scroll sync
  // for its mode; the burst frame must not turn it off again.
  it('a step and a switch into 分栏 before the burst frame (编辑 → 分栏, 预览 → 分栏): scroll sync ends on — the burst frame keeps what the switch set', async () => {
    for (const from of ['edit', 'preview'] as const) {
      const a = await start({ [LS_MODE]: from });
      hoisted.sync.calls.length = 0;
      a.registry.run('view.fontLarger');
      a.registry.run('view.mode.split');
      const on = hoisted.sync.calls.lastIndexOf('setEnabled:true');
      expect(on, from).toBeGreaterThanOrEqual(0);   // the switch turned it on
      await frames(12);
      const after = hoisted.sync.calls.slice(on + 1).filter((c) => c.startsWith('setEnabled'));
      expect(after, from).not.toContain('setEnabled:false');
      expect(hoisted.sync.calls.filter((c) => c.startsWith('setEnabled')).at(-1), from).toBe('setEnabled:true');
      stop();
    }
  });

  // fix2 round (v:position N2, the first frame): a caret key handled before the burst frame — ⌘= then ⌘↓ / PageDown
  // queued behind one task — was undone by the restore, the caret left off screen. CodeMirror has already scrolled the
  // head into view in the new layout by then (its measure runs first in that frame).
  /** The editor holds 400 lines, its caret at the start of line 200. */
  const caretAt200 = (a: App): void => {
    const v = a.editor.view;
    v.dispatch({ changes: { from: 0, insert: Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n') } });
    v.dispatch({ selection: { anchor: v.state.doc.line(200).from } });
  };
  /** A caret key that scrolls: the head to the end of the document, scrolled into view (as ⌘↓ does). */
  const docEnd = (a: App): void => {
    const v = a.editor.view;
    v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true, userEvent: 'select' });
  };

  it('编辑: a caret move in the focused editor before the burst frame that leaves the restored screen (⌘↓) is kept — the editor is not put back', async () => {
    const a = await start({ [LS_MODE]: 'edit' });
    caretAt200(a);
    a.editor.focus();
    expect(a.editor.hasFocus()).toBe(true);
    vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 190, fraction: 0.5 });
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    hoisted.sync.calls.length = 0;
    a.registry.run('view.fontLarger');
    docEnd(a);
    await frames(6);
    expect(scroll).not.toHaveBeenCalled();
    expect(hoisted.sync.calls).toEqual(['setEnabled:false']);   // the burst frame's, as in any 编辑 burst
    // Control: the same step without the caret move puts the editor back.
    a.registry.run('view.fontLarger');
    await frames(1);
    expect(scroll.mock.calls).toEqual([[190, 0.5]]);
  });

  it('编辑: the focus in one of the editor\'s own panels counts as the editor\'s — 查找, find next before the burst frame is kept', async () => {
    const a = await start({ [LS_MODE]: 'edit' });
    caretAt200(a);
    const v = a.editor.view;
    openSearchPanel(v);
    const field = v.dom.querySelector<HTMLInputElement>('.cm-search input[name=search]')!;
    field.focus();
    expect(document.activeElement).toBe(field);
    expect(a.editor.hasFocus()).toBe(false);
    v.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'line 390' })) });
    vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 190, fraction: 0.5 });
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    a.registry.run('view.fontLarger');
    findNext(v);
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(390);
    await frames(6);
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  it('分栏: … the editor stays where CodeMirror scrolled it and the preview follows it (sync on, syncNow from the editor) instead of going back to its own capture; no chain', async () => {
    const { a, edScroll, pvScrolls } = await splitApart();
    caretAt200(a);
    a.editor.focus();
    btn('view.fontLarger').click();
    docEnd(a);
    await frames(1);
    expect(edScroll).not.toHaveBeenCalled();
    expect(pvScrolls()).toEqual([]);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false', 'setEnabled:true', 'syncNow:editor']);
    await frames(10);
    expect(edScroll).not.toHaveBeenCalled();
    expect(pvScrolls()).toEqual([]);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false', 'setEnabled:true', 'syncNow:editor']);
  });

  it('分栏: … also when the burst frame comes after 分栏 → 编辑 → 分栏: that switch\'s passes do not drag the panes back to its place', async () => {
    const { a, pvScrolls } = await splitApart();
    caretAt200(a);
    a.editor.focus();
    btn('view.fontLarger').click();
    a.registry.run('view.mode.edit');
    a.registry.run('view.mode.split');
    docEnd(a);
    const k = pvScrolls().length;
    hoisted.sync.calls.length = 0;
    await frames(6);
    expect(hoisted.sync.calls).toEqual(['setEnabled:true', 'syncNow:editor']);
    expect(pvScrolls()).toHaveLength(k);
  });

  it('the head moved without the focus in the editor (an in-preview edit session writing the source): each pane is put back on its own place as before', async () => {
    const { a, edScroll, pvScrolls } = await splitApart();
    caretAt200(a);
    // The focus is in the preview (a session's editing host), not in the editor.
    const host = document.createElement('div');
    host.setAttribute('contenteditable', 'true');
    hoisted.preview!.el.appendChild(host);
    host.focus();
    expect(document.activeElement).toBe(host);
    expect(a.editor.hasFocus()).toBe(false);
    btn('view.fontLarger').click();
    const head0 = a.editor.view.state.selection.main.head;
    a.editor.view.dispatch({ changes: { from: 0, insert: 'session write\n' } });   // before the caret: the head moves
    expect(a.editor.view.state.selection.main.head).not.toBe(head0);
    await frames(1);
    expect(edScroll.mock.calls).toEqual([[4, 0.75]]);
    expect(pvScrolls()).toEqual(['scrollToLine:12:0.5']);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false', 'setEnabled:false']);
  });

  it('a caret move that stays on the restored screen (an arrow within the page, typing) is restored as before: the reading place and the caret both stay', async () => {
    const a = await start({ [LS_MODE]: 'edit' });
    caretAt200(a);
    a.editor.focus();
    const v = a.editor.view;
    // A laid-out editor 600 px tall (jsdom lays nothing out): the captured screen starts at line 190.
    Object.defineProperty(v.scrollDOM, 'clientHeight', { configurable: true, get: () => 600 });
    const lineTop = (n: number): number => v.lineBlockAt(v.state.doc.line(n).from).top;
    const perLine = lineTop(3) - lineTop(2);
    expect(perLine).toBeGreaterThan(0);
    expect(600 / perLine).toBeGreaterThan(15);   // line 200 and 201 are on the screen from 190; line 400 is not
    vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 190, fraction: 0 });
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    a.registry.run('view.fontLarger');
    v.dispatch({ selection: { anchor: v.state.doc.line(201).from + 2 }, scrollIntoView: true, userEvent: 'select' });
    await frames(1);
    expect(scroll.mock.calls).toEqual([[190, 0]]);
    await frames(4);
    a.registry.run('view.fontLarger');
    docEnd(a);
    scroll.mockClear();
    await frames(4);
    expect(scroll).not.toHaveBeenCalled();
  });

  // fix3 round (v2:position finding 3): two details of that rule were pinned by no test — mutant S-anchor (the burst frame
  // compares the selection's ANCHOR with the capture) and mutant S-lenient (the on-screen test allows ±200 px, not ±1)
  // passed this file and fs-app-e2e G. jsdom lays nothing out and draws no caret (coordsAtPos is null), so App judges the
  // head by its line block: `laidOut` gives the editor that layout in the burst frame — 600 px tall, every line 20 px —
  // the reader on line 190 (lines 190–219 fill the restored screen exactly), the caret on line 200, the editor focused;
  // in 分栏 the preview reads line 12 + 0.5.
  const LINE_PX = 20;
  const laidOut = async (mode: 'edit' | 'split') => {
    const a = await start({ [LS_MODE]: mode });
    expect(a.layout.getMode()).toBe(mode);
    const p = hoisted.preview!;
    p.top = { line: 12, fraction: 0.5 };
    caretAt200(a);
    a.editor.focus();
    expect(a.editor.hasFocus()).toBe(true);
    const v = a.editor.view;
    Object.defineProperty(v.scrollDOM, 'clientHeight', { configurable: true, get: () => 600 });
    const real = v.lineBlockAt.bind(v);
    vi.spyOn(v, 'lineBlockAt').mockImplementation((pos: number) => {
      const b = real(pos);
      const top = (v.state.doc.lineAt(b.from).number - 1) * LINE_PX;
      return Object.assign(Object.create(Object.getPrototypeOf(b)), b, { top, height: LINE_PX });
    });
    vi.spyOn(a.editor, 'topVisible').mockReturnValue({ line: 190, fraction: 0 });
    const edScroll = vi.spyOn(a.editor, 'scrollToLine');
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    const line = (n: number) => v.state.doc.line(n);
    /** What the burst frame did: the panes put back (scrollToLine) and scroll sync's calls. */
    const done = () => ({
      editor: edScroll.mock.calls.map((c) => `${c[0]}:${c[1]}`),
      preview: p.calls.filter((c) => c.startsWith('scrollToLine')),
      sync: [...hoisted.sync.calls],
    });
    return { a, v, line, done };
  };
  /** Case 2: the editor stays where CodeMirror scrolled the head, in 分栏 the preview follows it (sync on, syncNow from
   *  the editor). Case 3: each pane back on its own place, scroll sync off in 分栏 until the chain is over. */
  const KEPT = {
    edit: { editor: [], preview: [], sync: ['setEnabled:false'] },
    split: { editor: [], preview: [], sync: ['setEnabled:false', 'setEnabled:true', 'syncNow:editor'] },
  };
  const RESTORED = {
    edit: { editor: ['190:0'], preview: [], sync: ['setEnabled:false'] },
    split: { editor: ['190:0'], preview: ['scrollToLine:12:0.5'], sync: ['setEnabled:false', 'setEnabled:false'] },
  };

  for (const mode of ['edit', 'split'] as const) {
    const M = mode === 'edit' ? '编辑' : '分栏';

    it(`${M}: ⇧⌘↓ in the same frame as the step — the head goes to the end, the anchor stays — is kept like ⌘↓: the burst frame looks at the head, not the anchor`, async () => {
      const { a, v, line, done } = await laidOut(mode);
      a.registry.run('view.fontLarger');
      selectDocEnd(v);   // ⇧⌘↓ (CodeMirror's own command: the selection grows to the end, scrolled into view)
      expect(v.state.selection.main.anchor).toBe(line(200).from);
      expect(v.state.selection.main.head).toBe(v.state.doc.length);
      await frames(1);
      expect(done()).toEqual(KEPT[mode]);
      await frames(6);
      expect(done()).toEqual(KEPT[mode]);   // no chain after it
      // The reader's selection is left as it is.
      expect(v.state.selection.main.anchor).toBe(line(200).from);
      expect(v.state.selection.main.head).toBe(v.state.doc.length);
    });

    it(`${M}: the head one line past an edge of the restored screen (↓ on its last line, ↑ on its first, in the step's frame) is off it, by the ±1 px rule — kept; → on those lines stays on it — restored`, async () => {
      // [the caret's line, the key, what the burst frame does]. Lines 190 and 219 are whole on the restored screen
      // (their edges on its edges); 189 and 220 are 20 px outside it.
      const cases = [[219, '↓', KEPT], [219, '→', RESTORED], [190, '↑', KEPT], [190, '→', RESTORED]] as const;
      const got = [];
      for (const [on, key] of cases) {
        const { a, v, line, done } = await laidOut(mode);
        const top = v.lineBlockAt(line(190).from).top;
        expect(v.lineBlockAt(line(219).from).bottom).toBe(top + 600);
        v.dispatch({ selection: { anchor: line(on).from } });
        a.registry.run('view.fontLarger');
        // What the key does from the start of that line (CodeMirror's cursorLineDown / Up / CharRight).
        const head = key === '↓' ? line(on + 1).from : key === '↑' ? line(on - 1).from : line(on).from + 1;
        v.dispatch({ selection: { anchor: head }, scrollIntoView: true, userEvent: 'select' });
        await frames(1);
        got.push({ case: `line ${on}, ${key}`, ...done() });
        stop();
      }
      expect(got).toEqual(cases.map(([on, key, want]) => ({ case: `line ${on}, ${key}`, ...want[mode] })));
    });
  }

  it('分栏: a navigation (TOC) during the settle chain ends it: no pass pulls a pane back, scroll sync is back at once', async () => {
    const { a, p, edScroll, pvScrolls, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(1);
    const k = pvScrolls().length;
    edScroll.mockClear();
    // Where the jump puts them (the fakes report it): a pass would put them back on 12 / 4.
    p.top = { line: 300, fraction: 0 };
    vi.mocked(a.editor.topVisible).mockReturnValue({ line: 290, fraction: 0.5 });
    a.bus.emit('nav:gotoLine', { line: 300, source: 'toc' });
    expect(resumes()).toBe(1);
    const afterJump = pvScrolls().length;   // scroll sync's own handler is a fake: nothing moved the preview
    await frames(8);
    expect(pvScrolls().slice(k)).toHaveLength(afterJump - k);
    expect(edScroll.mock.calls.filter(([l]) => l === 4)).toEqual([]);
    expect(resumes()).toBe(1);
  });

  it('分栏: a mode switch during the settle chain sets scroll sync for its mode, and the chain does not touch it again', async () => {
    const { a, pvScrolls, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(2);
    a.registry.run('view.mode.edit');
    expect(hoisted.sync.calls.at(-1)).toBe('setEnabled:false');
    const n = hoisted.sync.calls.length;
    const k = pvScrolls().length;
    await frames(12);
    expect(hoisted.sync.calls.slice(n)).toEqual([]);
    expect(pvScrolls()).toHaveLength(k);
    a.registry.run('view.mode.split');
    expect(hoisted.sync.calls.slice(n)).toContain('setEnabled:true');
    expect(resumes()).toBe(1);
  });

  it('分栏: a burst whose frame comes after 分栏 → 编辑 → 分栏 still restores both panes and turns scroll sync back on at the end', async () => {
    const { a, edScroll, pvScrolls, resumes } = await splitApart();
    btn('view.fontLarger').click();
    a.registry.run('view.mode.edit');
    a.registry.run('view.mode.split');   // turns sync on: the burst frame must turn it off for its own chain
    edScroll.mockClear();
    hoisted.sync.calls.length = 0;
    const k = pvScrolls().length;
    await frames(1);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false']);
    expect(edScroll.mock.calls[0]).toEqual([4, 0.75]);
    expect(pvScrolls().slice(k)).toEqual(['scrollToLine:12:0.5']);
    await frames(10);
    expect(resumes()).toBe(1);
    expect(hoisted.sync.calls.at(-1)).toBe('setEnabled:true');
  });

  it('分栏: dispose in the middle of the settle chain cancels it — no pass, scroll sync not touched', async () => {
    const { p, edScroll, pvScrolls } = await splitApart();
    btn('view.fontLarger').click();
    await frames(2);
    p.top = { line: 99, fraction: 0 };   // a pass would pull the preview back to 12
    edScroll.mockClear();
    const k = pvScrolls().length;
    hoisted.sync.calls.length = 0;
    stop();
    await frames(10);
    expect(hoisted.sync.calls).toEqual([]);
    expect(pvScrolls()).toHaveLength(k);
    expect(edScroll).not.toHaveBeenCalled();
  });

  it('分栏: a new burst during the settle chain replaces it: no pass of the old one, sync back on once, after the new chain', async () => {
    const { p, edTop, edScroll, pvScrolls, resumes } = await splitApart();
    btn('view.fontLarger').click();
    await frames(1);
    expect(pvScrolls()).toEqual(['scrollToLine:12:0.5']);
    // The reader is elsewhere by the next step; the old chain's passes would pull both panes back to 12 / 4.
    p.top = { line: 30, fraction: 0.25 };
    edTop.mockReturnValue({ line: 9, fraction: 0.5 });
    edScroll.mockClear();
    btn('view.fontLarger').click();
    await frames(12);
    expect(pvScrolls()).toEqual(['scrollToLine:12:0.5', 'scrollToLine:30:0.25']);
    expect(new Set(edScroll.mock.calls.map((c) => c.join(':')))).toEqual(new Set(['9:0.5']));
    expect(resumes()).toBe(1);
    expect(hoisted.sync.calls.at(-1)).toBe('setEnabled:true');
  });

  it('a size step while a mode switch still settles takes the place that switch puts on top (预览 → 编辑, then ⌘= at once)', async () => {
    const a = await start({ [LS_MODE]: 'preview' });
    const p = hoisted.preview!;
    p.top = { line: 40, fraction: 0.25 };
    const top = vi.spyOn(a.editor, 'topVisible');
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    a.registry.run('view.mode.edit');
    expect(scroll).toHaveBeenLastCalledWith(40, 0.25);
    top.mockClear();
    scroll.mockClear();
    // Same task: the editor has not measured since it was shown, its height map does not hold line 40 at its scrollTop.
    a.registry.run('view.fontLarger');
    expect(top).not.toHaveBeenCalled();
    await frames(1);
    expect(scroll.mock.calls[0]).toEqual([40, 0.25]);
    await frames(4);
    expect(scroll.mock.calls.every(([l, f]) => l === 40 && f === 0.25)).toBe(true);
    // That restore is a size change's, not a mode switch's: the next burst reads the editor again.
    top.mockClear();
    a.registry.run('view.fontLarger');
    expect(top).toHaveBeenCalledTimes(1);
  });

  it('… and into 分栏 it covers both panes (scroll sync puts the other one on the same line)', async () => {
    const a = await start({ [LS_MODE]: 'preview' });
    const p = hoisted.preview!;
    p.top = { line: 40, fraction: 0.25 };
    const top = vi.spyOn(a.editor, 'topVisible');
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    a.registry.run('view.mode.split');
    top.mockClear();
    scroll.mockClear();
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    a.registry.run('view.fontLarger');
    expect(top).not.toHaveBeenCalled();
    expect(p.calls).toEqual([]);
    await frames(1);
    expect(scroll.mock.calls[0]).toEqual([40, 0.25]);
    expect(p.calls.filter((c) => c.startsWith('scrollToLine'))).toEqual(['scrollToLine:40:0.25']);
    expect(hoisted.sync.calls.filter((c) => c.startsWith('syncNow'))).toEqual([]);
  });

  it('编辑: only the editor is captured and restored; the hidden preview is only told (it relays out when shown)', async () => {
    const a = await start({ [LS_MODE]: 'edit' });
    const p = hoisted.preview!;
    const scroll = vi.spyOn(a.editor, 'scrollToLine');
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    a.registry.run('view.fontLarger');
    expect(hoisted.relayouts).toEqual(['']);
    expect(p.calls).toEqual([]);
    await frames(2);
    expect(scroll).toHaveBeenCalled();
    expect(p.calls).toEqual([]);
    expect(hoisted.sync.calls).toEqual(['setEnabled:false']);
  });

  it('a mode switch before the frame: no restore of the old capture (the switch positioned both panes)', async () => {
    const a = await start({ [LS_MODE]: 'preview' });
    const p = hoisted.preview!;
    p.top = { line: 40, fraction: 0.25 };
    a.registry.run('view.fontLarger');
    a.registry.run('view.mode.split');
    p.calls.length = 0;
    await frames(3);
    expect(p.calls.filter((c) => c.startsWith('scrollToLine'))).toEqual([]);
    expect(hoisted.sync.calls).not.toContain('syncNow:preview');
  });

  it('a change that leaves the CSS as it was (设为默认) calls no hook; the toolbar still follows', async () => {
    const a = await start();
    const s = spies(a);
    a.registry.run('view.fontLarger');
    expect(s.before).toHaveBeenCalledTimes(1);
    a.typography.setPrefs({ fontSize: a.typography.state().size });
    expect(s.before).toHaveBeenCalledTimes(1);
    expect(s.after).toHaveBeenCalledTimes(1);
    expect(htmlSize()).toBe('17px');
    expect(value().classList.contains('is-modified')).toBe(false);
    expect(value().dataset.tip).toBe('字号 17（默认）');
  });
});

describe('the top bar and dispose', () => {
  it('the file chip: data-tip and aria-description 最近文件, aria-haspopup menu, aria-expanded while its list is open; no title in the top bar', async () => {
    await start();
    const chip = root.querySelector<HTMLElement>('.mdr-toolbar__file')!;
    expect(chip.dataset.tip).toBe('最近文件');
    // What the native title told screen readers in 0.2.1 (data-tip reaches only the pointer).
    expect(chip.getAttribute('aria-description')).toBe('最近文件');
    expect(chip.getAttribute('aria-haspopup')).toBe('menu');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelectorAll('header.mdr-toolbar [title], header.mdr-toolbar[title]')).toHaveLength(0);
    chip.click();
    await vi.waitFor(() => expect(root.querySelector('.mdr-recent')).not.toBeNull());
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    chip.click();
    expect(root.querySelector('.mdr-recent')).toBeNull();
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    chip.click();
    await vi.waitFor(() => expect(chip.getAttribute('aria-expanded')).toBe('true'));
    chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(chip.getAttribute('aria-expanded')).toBe('false');
  });

  it('the file chip: the focus a press gives it goes when its list does (预览: the keys that scroll are for the text then); Return on it keeps it', async () => {
    await start();
    const chip = root.querySelector<HTMLElement>('.mdr-toolbar__file')!;
    const press = (on: Element = chip): void => {
      chip.focus();                                        // (what a mouse does, on an entry too)
      on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    };
    const key = (k: string): void => { chip.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
    const open = (yes: boolean): Promise<void> => vi.waitFor(() => expect(chip.getAttribute('aria-expanded')).toBe(String(yes)));
    for (const shut of [() => key('Escape'), () => press(), () => press(root.querySelector('.mdr-recent__item')!)]) {
      press();
      await open(true);
      expect(document.activeElement).toBe(chip);
      shut();
      await open(false);
      expect(document.activeElement).toBe(document.body);
      chip.focus();                                        // (with Tab: Escape has no list to close)
      key('Escape');
      expect(document.activeElement).toBe(chip);
    }
    chip.focus();
    for (const k of ['Escape', 'Enter']) {
      key('Enter');
      await open(true);
      key(k);
      await open(false);
      expect(document.activeElement).toBe(chip);
    }
    key('Enter');                                          // (an entry can only be pressed)
    await open(true);
    press(root.querySelector('.mdr-recent__item')!);
    await open(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('the toolbar\'s tooltips are installed: the gear shows 设置… with ⌘, after the delay, in the overlay', async () => {
    await start();
    btn('view.settings').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    expect(root.querySelector('.mdr-tooltip')).toBeNull();
    await new Promise((r) => setTimeout(r, 450));
    const tip = root.querySelector<HTMLElement>('.mdr-overlay > .mdr-tooltip')!;
    expect(tip).not.toBeNull();
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe('设置…' + formatShortcut('Mod-,'));
  });

  it('dispose: inline properties off <html>, no storage listener, a pending burst frame cancelled, the tooltip gone', async () => {
    const a = await start({ 'mdr.fontSize': '18', 'mdr.lineHeight': '2' });
    expect(htmlSize()).toBe('18px');
    expect(document.documentElement.style.getPropertyValue('--mdr-content-line-height')).toBe('2');
    btn('view.settings').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    await new Promise((r) => setTimeout(r, 450));
    expect(document.querySelector('.mdr-tooltip')).not.toBeNull();
    const p = hoisted.preview!;
    const setHooks = vi.spyOn(a.typography, 'setHooks');
    a.registry.run('view.fontLarger');   // a burst frame is pending
    p.calls.length = 0;
    hoisted.sync.calls.length = 0;
    stop();
    expect(setHooks).toHaveBeenCalledWith(null);
    expect(document.documentElement.getAttribute('style') ?? '').not.toMatch(/--mdr-content-/);
    expect(document.querySelector('.mdr-tooltip')).toBeNull();
    await frames(2);
    expect(p.calls).toEqual([]);
    expect(hoisted.sync.calls).toEqual([]);
    // Another window's change no longer reaches this (gone) one.
    localStorage.setItem('mdr.fontSize', '24');
    window.dispatchEvent(new StorageEvent('storage', { key: 'mdr.fontSize', oldValue: '18', newValue: '24' }));
    expect(htmlSize()).toBe('');
    expect(a.typography.state().size).toBe(19);
  });
});
