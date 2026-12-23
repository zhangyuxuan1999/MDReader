// @vitest-environment jsdom
// test/open-place.test.ts — CONTRACT §12.14 (l): where the panes begin when a document takes the place of another. The
// real App and editor; the preview, scroll sync and the worker are fakes, so the moment the new structure comes is ours.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installLayoutStubs } from './editor.helpers';
import { LS_MODE, type Mode, type PreviewApi, type PreviewOptions } from '../src/shared/types';
import type { App } from '../src/app/App';
import type { MdrNative } from '../src/shared/native';

installLayoutStubs();

type Place = { line: number; fraction: number };
const h = vi.hoisted(() => ({
  preview: null as unknown as PreviewApi & { top: { line: number; fraction: number }; went: string[] },
  worker: null as unknown as { onStructure(m: unknown): void },
  version: 0,
  syncOn: false,
  synced: [] as string[],
}));
vi.mock('../src/preview/createPreview', () => ({
  createPreview: (o: PreviewOptions) => {
    const el = o.parent.appendChild(document.createElement('div'));
    el.className = 'mdr-preview';
    const p = {
      el, top: { line: 1, fraction: 0 }, went: [] as string[],
      applyStructure() { p.went.push('structure'); }, applyStructureDelta() {}, applyHtml() {}, applyOutline() {},
      blockCount: () => 1, blockAtLine: (line: number) => ({ index: 0, id: 1, startLine: line, lineCount: 1, kind: 0 as const }),
      blockOfElement: () => null, elementOfBlock: () => null,
      setPreviewEditable() {}, isPreviewEditable: () => false, endEditSession() {}, flushEditSession() {},
      lineToScrollTop: () => 0, scrollTopToLine: () => ({ line: 1, fraction: 0 }), topVisible: () => p.top, isLineVisible: () => true,
      scrollToLine(line: number, fraction = 0) { p.went.push(`${line} ${fraction}`); },
      onScroll: () => () => {}, setFocusLine() {}, setVisible() {}, mountAll: async () => {}, dispose() {},
    };
    h.preview = p as unknown as typeof h.preview;
    return p;
  },
}));
vi.mock('../src/preview/scrollSync', () => ({ createScrollSync: () => ({ setEnabled(on: boolean) { h.syncOn = on; }, syncNow(from: string) { h.synced.push(from); }, dispose() {} }) }));
vi.mock('../src/app/workerClient', () => ({
  createWorkerClient: (handlers: typeof h.worker) => {
    h.worker = handlers;
    return { setDoc(_id: string, v: number) { h.version = v; }, edit() {}, viewport() {}, need() {}, setOptions() {}, draft() {}, exportHtml: async () => '', resync() {}, dispose() {} };
  },
}));
vi.mock('../src/files/drafts', async (orig) => ({
  ...(await orig<typeof import('../src/files/drafts')>()),
  createDraftStore: () => ({ get: async () => undefined, del: async () => {} }),
}));

let app: App | null = null;
let root: HTMLElement;
let openFile: (path: string) => void;
let command: (id: string) => void;
afterEach(() => {
  app?.dispose();
  app = null;
  root.remove();
  localStorage.clear();
  delete window.mdrNative;
});
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const frames = async (n: number): Promise<void> => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); };
const TEXT = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n');
/** What the disk has, where it is not the path and TEXT. */
const disk = new Map<string, string>();
afterEach(() => disk.clear());
/** The worker's structure of the document it was given last. */
const structure = (): void => h.worker.onStructure({ version: h.version, stats: { chars: 1, charsNoSpace: 1, cjk: 0, latinWords: 1, lines: 1, readingMinutes: 1 }, changed: [], blocks: [] });
/** The desktop app with /d/a.md open, read down to these places. */
const reading = async (mode: Mode, at: { editor?: Place; preview?: Place }): Promise<{ a: App; editor: string[]; preview: string[] }> => {
  localStorage.setItem(LS_MODE, mode);
  window.mdrNative = {
    platform: 'darwin', version: '0', openDialog: async () => null, saveDialog: async () => null,
    readFile: async (p: string) => ({ path: p, name: p.split('/').pop()!, text: disk.get(p) ?? `${p}\n${TEXT}`, lastModified: 1, encoding: 'utf-8' }),
    writeFile: async () => ({ lastModified: 1 }), pathForFile: () => null,
    onOpenFile: (cb: (p: string) => void) => { openFile = cb; return () => {}; }, onCommand: (cb: (id: string) => void) => { command = cb; return () => {}; },
    resolveClose() {}, setDocumentState() {}, addRecent() {},
  } as unknown as MdrNative;
  root = document.body.appendChild(document.createElement('div'));
  const { createApp } = await import('../src/app/App');
  const a = app = await createApp(root);
  const editor: string[] = [];
  const real = a.editor.scrollToLine.bind(a.editor);
  a.editor.scrollToLine = (line, fraction = 0) => { editor.push(`${line} ${fraction}`); real(line, fraction); };
  openFile('/d/a.md');
  await settle();
  structure();
  await frames(5);
  expect(editor, 'the first document: the editor is at its start').toEqual([]);
  expect(h.preview.went, 'and so is the preview').toEqual(mode === 'edit' ? ['structure'] : ['structure', '1 0']);
  if (at.editor) { const e = at.editor; a.editor.topVisible = () => e; a.editor.view.scrollDOM.scrollTop = 4000; }
  if (at.preview) { h.preview.top = at.preview; h.preview.el.scrollTop = 5000; }
  h.preview.went.length = 0;
  return { a, editor, preview: h.preview.went };
};

describe('a document that takes the place of another', () => {
  it('预览: another file begins at its start, once the preview has its structure; the same file goes on at the line being read', async () => {
    const { a, preview, editor } = await reading('preview', { preview: { line: 120, fraction: 0.4 } });
    openFile('/d/b.md');
    await settle();
    expect(a.getText().startsWith('/d/b.md')).toBe(true);
    expect(preview, 'until then it shows the old document: it is left alone').toEqual([]);
    structure();
    expect(preview).toEqual(['structure', '1 0']);
    preview.length = 0;
    structure();   // a worker that was restarted sends it again
    expect(preview).toEqual(['structure']);
    preview.length = 0;
    openFile('/d/b.md');
    await settle();
    structure();
    expect(preview).toEqual(['structure', '120 0.4']);
    expect(editor, 'the hidden pane is not touched').toEqual([]);
  });

  it('编辑: the editor has the new text at once, and its line in the same task', async () => {
    const { editor, preview } = await reading('edit', { editor: { line: 80, fraction: 0.2 } });
    openFile('/d/a.md');
    await settle();
    expect(editor[0]).toBe('80 0.2');
    editor.length = 0;
    openFile('/d/b.md');
    await settle();
    expect(editor[0]).toBe('1 0');
    structure();
    await frames(5);
    expect(preview.filter((x) => x !== 'structure')).toEqual([]);
  });

  it('分栏: each pane its own line', async () => {
    const { editor, preview } = await reading('split', { editor: { line: 80, fraction: 0.2 }, preview: { line: 81, fraction: 0 } });
    openFile('/d/a.md');
    await settle();
    structure();
    expect([editor[0], ...preview]).toEqual(['80 0.2', 'structure', '81 0']);
    editor.length = preview.length = 0;
    openFile('/d/b.md');
    await settle();
    structure();
    expect([editor[0], ...preview]).toEqual(['1 0', 'structure', '1 0']);
  });

  // Before the preview has the new structure its scroll events tell of the old document: ⌘= and at once another file had
  // the editor follow it to the old line.
  it('分栏: scroll sync rests until the preview has the structure, whatever else runs', async () => {
    const at = { line: 80, fraction: 0 };
    const { a } = await reading('split', { editor: at, preview: at });
    expect(h.syncOn).toBe(true);
    openFile('/d/b.md');
    await settle();
    expect(h.syncOn, 'the preview shows /d/a.md').toBe(false);
    await frames(12);
    expect(h.syncOn).toBe(false);
    structure();
    expect(h.syncOn).toBe(true);

    a.registry.run('view.fontLarger');   // off for the size change, and on again at its end
    expect(h.syncOn).toBe(false);
    await frames(2);
    openFile('/d/a.md');
    await settle();
    expect(h.syncOn, 'the load ends the size change, not the pause').toBe(false);
    a.registry.run('view.mode.edit');
    a.registry.run('view.mode.split');
    expect(h.syncOn, 'a mode switch').toBe(false);
    a.registry.run('view.fontSmaller');
    await frames(25);
    expect(h.syncOn, 'a size change').toBe(false);
    a.registry.run('view.fontLarger');
    await frames(2);
    structure();
    expect(h.syncOn, 'the structure does not end a size change').toBe(false);
    await frames(25);
    expect(h.syncOn).toBe(true);
  });

  // The structure of a file of several MB takes a second, and the editor has the new text at once.
  it('分栏: what the reader does in the editor before the structure is there wins: the preview goes to the editor\'s line', async () => {
    const key = (k: string) => (a: App): void => { a.editor.view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); };
    const on = (what: string, inEditor = true) => (a: App): void => { (inEditor ? a.editor.view.scrollDOM : h.preview.el).dispatchEvent(new Event(what)); };
    for (const [what, act, moved] of [
      ['nothing', () => {}, false],
      ['a wheel', on('wheel'), true],
      ['a press', on('pointerdown'), true],
      ['a key', key('PageDown'), true],
      ['⌘ alone', key('Meta'), false],
      ['a wheel over the old document', on('wheel', false), false],
      ['text from the menu', (a: App) => a.editor.view.dispatch({ changes: { from: 0, insert: 'x' } }), true],
    ] as const) {
      const { a, preview } = await reading('split', { editor: { line: 80, fraction: 0 }, preview: { line: 81, fraction: 0 } });
      openFile('/d/a.md');
      await settle();
      h.synced.length = 0;
      act(a);
      structure();
      expect([...preview, ...h.synced], what).toEqual(moved ? ['structure', 'editor'] : ['structure', '81 0']);
      expect(h.syncOn, what).toBe(true);
      app!.dispose();
      root.remove();
      localStorage.clear();
    }
  });

  // Three frames settle the editor at the start of another document: ⌘↓ within them (50 ms) was pulled back to line 1.
  it('编辑: what the reader does right after another file opened ends the frames that settle its start; those of the same file go on', async () => {
    for (const [file, input, times] of [['/d/b.md', '', 4], ['/d/b.md', 'wheel', 1], ['/d/b.md', 'keydown', 1], ['/d/a.md', 'wheel', 4]] as const) {
      const { a, editor } = await reading('edit', { editor: { line: 80, fraction: 0.2 } });
      if (file === '/d/b.md') a.editor.topVisible = () => ({ line: 300, fraction: 0 });   // (never where the passes want it)
      else { let n = 0; a.editor.topVisible = () => (n++ ? { line: 300, fraction: 0 } : { line: 80, fraction: 0.2 }); }
      const went = a.editor.scrollToLine;
      a.editor.scrollToLine = (line, fraction) => {
        went(line, fraction);
        if (input && editor.length === 1) queueMicrotask(() => a.editor.view.contentDOM.dispatchEvent(input === 'wheel' ? new Event('wheel', { bubbles: true }) : new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
      };
      openFile(file);
      await settle();
      await frames(6);
      expect(editor, `${file} ${input}`).toEqual(Array.from({ length: times }, () => (file === '/d/b.md' ? '1 0' : '80 0.2')));
      app!.dispose();
      root.remove();
      localStorage.clear();
    }
  });

  it('编辑, and to 预览 or 分栏 before the structure is there: the preview begins at the editor\'s line, in the new document', async () => {
    for (const to of ['preview', 'split'] as const) {
      const { a, preview } = await reading('edit', { editor: { line: 80, fraction: 0.2 } });
      openFile('/d/b.md');
      await settle();
      await frames(8);   // the editor's own passes are over
      a.editor.topVisible = () => ({ line: 30, fraction: 0.5 });   // (the reader has gone on in it)
      a.registry.run(`view.mode.${to}`);
      expect(h.syncOn, `${to}: the preview shows nothing of it yet`).toBe(false);
      await frames(8);   // the passes after a mode switch are over
      preview.length = h.synced.length = 0;
      structure();
      expect([...preview, ...h.synced], to).toEqual(to === 'split' ? ['structure', 'editor'] : ['structure', '30 0.5']);
      expect(h.syncOn, to).toBe(to === 'split');
      // With the structure there a switch is what it was.
      a.registry.run('view.mode.edit');
      a.registry.run('view.mode.split');
      expect(h.syncOn, to).toBe(true);
      app!.dispose();
      root.remove();
      localStorage.clear();
    }
  });

  it('分栏: a file opened before the one before it is on screen: begins at its start, and scroll sync is on at the end', async () => {
    const at = { line: 80, fraction: 0 };
    const { a, preview } = await reading('split', { editor: at, preview: at });
    openFile('/d/b.md');
    await settle();
    await frames(8);
    a.editor.view.scrollDOM.scrollTop = h.preview.el.scrollTop = 0;
    openFile('/d/c.md');
    await settle();
    preview.length = 0;
    structure();
    expect(preview).toEqual(['structure', '1 0']);
    expect(h.syncOn).toBe(true);
  });

  it('the same file is short or empty for a moment: its old line does not reach the document opened next', async () => {
    for (const mode of ['preview', 'split', 'edit'] as const) {
      const at = { line: 120, fraction: 0.4 };
      const { a, editor, preview } = await reading(mode, mode === 'preview' ? { preview: at } : mode === 'edit' ? { editor: at } : { editor: at, preview: at });
      const queue: FrameRequestCallback[] = [];
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => queue.push(f));
      disk.set('/d/a.md', '');
      openFile('/d/a.md');
      await settle();
      structure();
      h.preview.el.scrollTop = a.editor.view.scrollDOM.scrollTop = 0;   // (there is nothing to scroll)
      editor.length = preview.length = 0;
      openFile('/d/b.md');
      await settle();
      structure();
      raf.mockRestore();
      for (const f of queue) f(performance.now());
      if (mode !== 'edit') expect(preview, mode).toEqual(['structure', '1 0']);
      if (mode !== 'preview') expect(editor[0], mode).toBe('1 0');
      expect(editor.every((x) => x === '1 0'), mode).toBe(true);
      app!.dispose();
      root.remove();
      localStorage.clear();
      disk.clear();
    }
  });

  it('重新载入: the caret stays on its line and column, as near as the new text allows; another document has it at its start', async () => {
    const { a } = await reading('edit', {});
    const { view } = a.editor;
    const caret = (): string => { const { doc, selection: { main } } = view.state; const l = doc.lineAt(main.head); return `${l.number}:${main.head - l.from}${main.empty ? '' : ' (a range)'}`; };
    const put = (line: number, col: number): void => { const l = view.state.doc.line(line); view.dispatch({ selection: { anchor: l.from, head: l.from + col } }); };
    for (const [text, want] of [
      [undefined, '120:5'],                                                    // the same text
      [`new first line\n${TEXT}`, '120:5'],
      [Array.from({ length: 119 }, () => 'x').join('\n') + '\nab\nc', '120:2'],  // a shorter line
      ['one\ntwo', '2:3'],                                                     // no such line
      ['', '1:0'],
      [Array.from({ length: 119 }, () => 'x').join('\n') + `\nabcd${String.fromCodePoint(0x1f600)}`, '120:4'],   // not into the middle of a character
    ] as const) {
      disk.delete('/d/a.md');
      openFile('/d/a.md');
      await settle();
      put(120, 5);
      if (text !== undefined) disk.set('/d/a.md', text);
      openFile('/d/a.md');
      await settle();
      expect(caret(), String(text).slice(-12)).toBe(want);
    }
    openFile('/d/b.md');
    await settle();
    expect(caret()).toBe('1:0');
  });

  it('a jump before the structure is there: the preview begins at its target', async () => {
    const { a, preview } = await reading('preview', { preview: { line: 120, fraction: 0.4 } });
    openFile('/d/b.md');
    await settle();
    a.bus.emit('nav:gotoLine', { line: 40, source: 'toc' });
    structure();
    expect(preview).toEqual(['structure', '40 0']);
    a.registry.run('view.mode.split');
    await frames(5);
    preview.length = h.synced.length = 0;
    openFile('/d/a.md');
    await settle();
    a.editor.view.scrollDOM.dispatchEvent(new Event('wheel'));
    a.bus.emit('nav:gotoLine', { line: 50, source: 'toc' });   // (it takes the editor there too, but to the middle of the pane)
    structure();
    expect([...h.synced, ...preview]).toEqual(['structure', '50 0']);
  });

  it('新建 over a text without a file is another document', async () => {
    const { preview } = await reading('preview', { preview: { line: 120, fraction: 0 } });
    for (let i = 0; i < 2; i++) {
      preview.length = 0;
      command('file.new');
      await settle();
      structure();
      expect(preview, `${i}`).toEqual(['structure', '1 0']);
    }
  });

  it('a mode chosen before the structure is there: the editor begins where the preview would have', async () => {
    const { a, editor, preview } = await reading('preview', { preview: { line: 120, fraction: 0.4 } });
    openFile('/d/b.md');
    await settle();
    a.registry.run('view.mode.edit');
    expect(editor[0]).toBe('1 0');
    structure();
    expect(preview, 'hidden by now').toEqual(['structure']);
    a.registry.run('view.mode.preview');
    await frames(5);
    editor.length = 0;
    openFile('/d/b.md');
    await settle();
    a.registry.run('view.mode.split');
    expect(editor[0]).toBe('120 0.4');
  });

  // A key that was pressed while the window was busy is handled right before the file that comes in.
  it('a mode switch or a size change just before the load, whose frames have not run yet', async () => {
    const at = { line: 120, fraction: 0.4 };
    for (const [id, file, ed, pv] of [
      ['view.mode.edit', '/d/a.md', ['120 0.4', '120 0.4'], []],   // the editor, only just shown, has measured nothing yet
      ['view.mode.edit', '/d/b.md', ['120 0.4', '1 0'], []],
      ['view.fontLarger', '/d/a.md', [], ['120 0.4', '120 0.4']],
      ['view.fontLarger', '/d/b.md', [], ['1 0']],                 // the place the size change put aside is one of the old document
    ] as const) {
      const { a, editor, preview } = await reading('preview', { preview: at });
      a.editor.topVisible = () => ({ line: 7, fraction: 0 });
      const queue: FrameRequestCallback[] = [];
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => queue.push(f));
      a.registry.run(id);
      openFile(file);
      await settle();
      structure();
      raf.mockRestore();
      const what = `${id}, ${file}`;
      if (ed.length) expect(editor.slice(0, 2), what).toEqual(ed);
      for (const f of queue) f(performance.now());
      expect(preview.filter((x) => x !== 'structure'), what).toEqual(pv);
      app!.dispose();
      root.remove();
      localStorage.clear();
    }
  });
});
