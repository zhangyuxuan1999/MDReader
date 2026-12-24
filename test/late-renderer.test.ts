// @vitest-environment jsdom
// CONTRACT §12.15 in the app: the word that the preview did not load, a renderer that comes late, and what keeps the page from being
// loaded anew by itself. The real App, editor and file service; the preview and the worker's client are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../src/app/App';
import { type LoadGuard, NOT_LOADED } from '../src/app/loadGuard';
import { installLayoutStubs } from './editor.helpers';

installLayoutStubs();

const h = vi.hoisted(() => ({
  worker: null as unknown as { onStructure(m: unknown): void; onHtml(m: unknown): void; onError(text: string, fatal: boolean): void; onRestart(): { version: number } },
  version: 0,
  shown: [] as string[],
  drafts: [] as string[],
  /** The browser's storage has answered. */
  storage: Promise.resolve(),
  /** Answers the browser's question about the recent file. */
  permit: (_: string): void => {},
}));
vi.mock('../src/files/recent', () => ({
  createRecentStore: () => ({
    list: async () => [{ docId: 'r', name: 'recent.md', openedAt: 1, handle: { kind: 'file', name: 'recent.md', queryPermission: async () => 'prompt', requestPermission: () => new Promise((k) => { h.permit = k; }) } }],
    push: async () => {}, remove: async () => {}, findByPath: async () => undefined, findByHandle: async () => undefined,
  }),
}));
vi.mock('../src/preview/createPreview', () => ({
  createPreview: (o: { parent: HTMLElement }) => ({
    el: o.parent.appendChild(Object.assign(document.createElement('div'), { className: 'mdr-preview' })),
    applyStructure(m: { version: number; blocks: ArrayLike<number> }) { h.shown.push(`${m.version}: ${m.blocks.length}`); },
    applyStructureDelta() {}, applyHtml() {}, applyOutline() {}, blockCount: () => 1,
    blockAtLine: (line: number) => ({ index: 0, id: 1, startLine: line, lineCount: 1, kind: 0 as const }), blockOfElement: () => null, elementOfBlock: () => null,
    setPreviewEditable() {}, isPreviewEditable: () => false, endEditSession() {}, flushEditSession() {},
    lineToScrollTop: () => 0, scrollTopToLine: () => ({ line: 1, fraction: 0 }), topVisible: () => ({ line: 1, fraction: 0 }), isLineVisible: () => true,
    scrollToLine() {}, onScroll: () => () => {}, setFocusLine() {}, setVisible() {}, mountAll: async () => {}, dispose() {},
  }),
}));
vi.mock('../src/preview/scrollSync', () => ({ createScrollSync: () => ({ setEnabled() {}, syncNow() {}, dispose() {} }) }));
vi.mock('../src/app/workerClient', () => ({
  createWorkerClient: (handlers: typeof h.worker) => {
    h.worker = handlers;
    return {
      setDoc(_id: string, v: number) { h.version = v; }, edit(m: { version: number }) { h.version = m.version; },
      viewport() {}, need() {}, setOptions() {}, draft(action: string) { h.drafts.push(action); }, exportHtml: async () => '', resync() {}, dispose() {},
    };
  },
}));
vi.mock('../src/files/drafts', async (orig) => ({
  ...(await orig<typeof import('../src/files/drafts')>()),
  createDraftStore: () => ({ get: () => h.storage.then(() => undefined), del: async () => {} }),
}));

const guard: LoadGuard = { nextTry: () => 0, reload: () => {} };
/** Closes the browser's file panel. */
let cancel = (): void => {};
let app: App;
let root: HTMLElement;
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
beforeEach(async () => {
  delete guard.untouched;
  vi.stubGlobal('mdrGuard', guard);
  vi.stubGlobal('showOpenFilePicker', () => new Promise((_, no) => { cancel = () => no(new DOMException('', 'AbortError')); }));
  root = document.body.appendChild(document.createElement('div'));
  app = await (await import('../src/app/App')).createApp(root) as App;
  await settle();
});
afterEach(() => {
  vi.useRealTimers();
  app.dispose();
  root.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});
const type = (insert: string): void => { app.editor.view.dispatch({ changes: { from: 0, insert }, userEvent: 'input.type' }); };
/** The renderer's first word on the document it was given last, with `n` blocks. */
const structure = (n = 1): void => {
  h.shown = [];
  h.drafts = [];
  h.worker.onStructure({ version: h.version, stats: { chars: 1, charsNoSpace: 1, cjk: 0, latinWords: 1, lines: 1, readingMinutes: 1 }, changed: new Int32Array(0), blocks: new Int32Array(n) });
};
const toasts = (): string[] => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent!);

describe('a renderer that comes late', () => {
  it('the word that the preview did not load stays until there is one', async () => {
    vi.useFakeTimers();
    h.worker.onError('another word', true);
    h.worker.onError(NOT_LOADED, true);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(toasts()).toEqual([NOT_LOADED]);
    vi.useRealTimers();
    h.worker.onRestart();
    expect(toasts()).toEqual([NOT_LOADED]);
    structure();
    expect(toasts()).toEqual([]);
  });

  it('nothing is being rendered while there is none', () => {
    const bar = (): string => root.querySelector<HTMLElement>('[data-stat="progress"]:not([hidden])')?.textContent ?? '';
    structure(4 * 200);
    h.worker.onHtml({ batch: { ids: [1, 2] } });
    expect(bar()).toBe('渲染中 100%');
    h.worker.onError(NOT_LOADED, true);
    expect(bar()).toBe('');
  });

  it('takes the blocks of another document away first: its own begin with the same numbers', async () => {
    structure(4);
    expect(h.shown).toEqual([`${h.version}: 4`]);
    h.worker.onRestart();                                  // the same document: nothing to take away
    structure(4);
    expect(h.shown).toEqual([`${h.version}: 4`]);
    await app.loadText('# other', 'other.md');
    h.worker.onRestart();
    structure(8);
    expect(h.shown).toEqual([`${h.version}: 0`, `${h.version}: 8`]);
    structure(8);
    expect(h.shown).toEqual([`${h.version}: 8`]);
  });

  it('writes what was typed meanwhile into the draft; an untouched document has none', () => {
    h.worker.onRestart();
    structure();
    expect(h.drafts).toEqual([]);
    type('a');
    h.worker.onRestart();
    structure();
    expect(h.drafts).toEqual(['flush']);
    structure();
    expect(h.drafts).toEqual([]);
  });
});

describe('may the page be loaded anew by itself', () => {
  const may = (): boolean => guard.untouched!();
  it('not once something was typed, nor when it was taken back', () => {
    expect(may()).toBe(true);
    type('a');
    expect(may()).toBe(false);
    app.editor.view.dispatch({ changes: { from: 0, to: 1 } });
    expect(may()).toBe(false);
  });

  it('not with an opened file, be it empty', async () => {
    await app.loadText('', 'empty.md');
    expect(may()).toBe(false);
  });

  it('not under a dialog', async () => {
    app.registry.run('view.settings');
    await settle();
    expect(may()).toBe(false);
  });

  it('not while a file is being chosen', async () => {
    app.registry.run('file.open');
    await settle();
    expect(may()).toBe(false);
    cancel();
    await settle();
    expect(may()).toBe(true);
  });

  it('not while the browser asks whether a recent file may be read', async () => {
    root.querySelector<HTMLElement>('.mdr-toolbar__file')!.click();
    await settle();
    [...document.querySelectorAll<HTMLElement>('.mdr-recent li')].find((l) => l.textContent === 'recent.md')!.click();
    await settle();
    expect(may()).toBe(false);
    h.permit('denied');
    await settle();
    expect(may()).toBe(true);
  });

  it('not while a dropped file is being read', async () => {
    let read = (_text: string): void => {};
    const file = Object.assign(new File([], 'report.md'), { text: () => new Promise<string>((ok) => { read = ok; }) });
    window.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { types: ['Files'], files: [file], items: [] } }));
    await settle();
    expect(app.editor.version).toBe(1);
    expect(may()).toBe(false);
    read('');
    await settle();
    expect(app.editor.version).toBe(2);
  });

  it('not while a place to save is being chosen, nor once it is saved', async () => {
    let choose = (_handle: unknown): void => {};
    let close = (): void => {};
    vi.stubGlobal('showSaveFilePicker', () => new Promise((ok, no) => { choose = ok; close = () => no(new DOMException('', 'AbortError')); }));
    app.registry.run('file.save');
    await settle();
    expect(may()).toBe(false);
    close();
    await settle();
    expect(may()).toBe(true);
    app.registry.run('file.save');
    await settle();
    choose({ kind: 'file', name: 'notes.md', createWritable: async () => ({ write: async () => {}, close: async () => {} }) });
    await settle();
    expect(app.editor.version).toBe(1);
    expect(may()).toBe(false);
  });

  it('the guard knows before the storage of the browser has answered', async () => {
    app.dispose();
    delete guard.untouched;
    let answer = (): void => {};
    h.storage = new Promise((ok) => { answer = ok; });
    const starting = (await import('../src/app/App')).createApp(root) as Promise<App>;
    await settle();
    expect(may()).toBe(true);
    answer();
    app = await starting;
  });
});
