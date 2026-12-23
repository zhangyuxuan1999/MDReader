// @vitest-environment jsdom
// test/limits-033.test.ts — 0.3.3: small known limits that are gone, at the app's level with the real file services:
// what a drop of several files opens (J24), what the app says of a file whose encoding was not read right, and that a
// save on the web leaves the draft another tab keeps for a document of the same name.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installLayoutStubs } from './editor.helpers';
import type { App } from '../src/app/App';
import type { MdrNative } from '../src/shared/native';

installLayoutStubs();

const h = vi.hoisted(() => ({ drafts: new Map<string, { docId: string; version: number; text: string; at: number }>() }));
vi.mock('../src/app/workerClient', () => ({
  createWorkerClient: () => ({ setDoc() {}, edit() {}, viewport() {}, need() {}, setOptions() {}, draft() {}, exportHtml: async () => '', resync() {}, dispose() {} }),
}));
vi.mock('../src/files/drafts', async (orig) => ({
  ...(await orig<typeof import('../src/files/drafts')>()),
  createDraftStore: () => ({ get: async (id: string) => h.drafts.get(id), del: async (id: string) => { h.drafts.delete(id); } }),
}));

let app: App | null = null;
let root: HTMLElement;
afterEach(() => {
  app?.dispose();
  app = null;
  root.remove();
  h.drafts.clear();
  localStorage.clear();
  delete window.mdrNative;
});
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const start = async (native?: MdrNative): Promise<App> => {
  if (native) window.mdrNative = native;
  root = document.body.appendChild(document.createElement('div'));
  const { createApp } = await import('../src/app/App');
  app = await createApp(root);
  await settle();
  return app;
};
const toasts = (): string[] => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent ?? '');
/** A drop from the Finder on a browser without file handles: an item and a File per dropped file. */
const drop = async (...files: File[]): Promise<void> => {
  const e = new Event('drop', { bubbles: true, cancelable: true });
  const items = files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f }));
  Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], items, files } });
  (root.firstElementChild ?? root).dispatchEvent(e);
  await settle();
};

const PNG = new File([new Uint8Array([0x89, 0x50])], 'pic.png', { type: 'image/png' });
/** "中文" in GBK: not valid UTF-8. */
const GBK = new Uint8Array([0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4, 0x0a]);
const FFFD = String.fromCharCode(0xfffd);

describe('J24: several files dropped at once', () => {
  it('a picture first, then two documents: the first document opens', async () => {
    const a = await start();
    await drop(PNG, new File(['# one\n'], 'one.md'), new File(['# two\n'], 'two.md'));
    expect(a.getText()).toBe('# one\n');
    expect(document.title).toBe('one.md');
    expect(toasts()).toEqual([]);
  });

  it('no document among them: refused, as before', async () => {
    const a = await start();
    await drop(PNG, new File([], 'folder'));
    expect(a.getText()).toBe('');
    expect(toasts().join()).toContain('仅支持打开 Markdown 文本文件');
  });

  it('the one that opens is the one named when it cannot be read', async () => {
    const a = await start();
    const bad = new File(['x'], 'bad.md');
    bad.text = () => Promise.reject(new DOMException('gone', 'NotFoundError'));
    await drop(PNG, bad);
    expect(a.getText()).toBe('');
    expect(toasts().join()).toContain('bad.md');
    expect(toasts().join()).not.toContain('pic.png');
  });
});

describe('a file whose encoding was not read right', () => {
  it('web: bytes that are not UTF-8 are lost by a save, so the app says so; a document that holds the character itself is fine', async () => {
    const a = await start();
    await drop(new File([GBK], 'gbk.md'));
    expect(a.getText()).toContain(FFFD);
    expect(toasts()).toEqual([`该文件不是有效的 UTF-8，读不出的字显示为 ${FFFD}；保存会丢失这些字，请先用其他程序转成 UTF-8`]);
    await drop(new File([`# a ${FFFD} b\n`], 'own.md'));
    expect(a.getText()).toBe(`# a ${FFFD} b\n`);
    expect(toasts()).toEqual([]); // the notice belonged to the other document
  });

  it('desktop: a file that looks like another encoding than the one it was read in gets the warning instead of the note', async () => {
    const files: Record<string, object> = {
      '/d/big5.md': { encoding: 'gbk', suspected: 'big5' },
      '/d/gbk.md': { encoding: 'gbk' },
      '/d/utf8.md': { encoding: 'utf-8' },
      '/d/utf16.md': { encoding: 'utf-8', suspected: 'utf-16le' },
    };
    let open: (p: string) => void = () => {};
    await start({
      platform: 'darwin', version: '0', openDialog: async () => null, saveDialog: async () => null,
      readFile: async (p: string) => ({ path: p, name: p.split('/').pop()!, text: `# ${p}\n`, lastModified: 1, ...files[p] }),
      writeFile: async () => ({ lastModified: 1 }), pathForFile: () => null,
      onOpenFile: (cb: (p: string) => void) => { open = cb; return () => {}; }, onCommand: () => () => {},
      resolveClose() {}, setDocumentState() {}, addRecent() {},
    } as unknown as MdrNative);
    const says = async (p: string): Promise<string[]> => { open(p); await settle(); return toasts(); };
    const WARN = (read: string, other: string): string => `该文件可能是 ${other} 编码，现在按 ${read} 读取，文字可能是乱码；请先用其他程序转成 UTF-8 再编辑`;
    expect(await says('/d/big5.md')).toEqual([WARN('GBK', 'BIG5')]);
    expect(await says('/d/gbk.md')).toEqual(['该文件是 GBK 编码，已按原编码读取，保存时也写回 GBK']);
    expect(await says('/d/utf8.md')).toEqual([]);
    expect(await says('/d/utf16.md')).toEqual([WARN('UTF-8', 'UTF-16LE')]);
    files['/d/big5.md'] = { encoding: 'utf-8' }; // converted since: nothing left to say
    expect(await says('/d/big5.md')).toEqual([]);
  });
});

describe('two tabs on the web without file handles', () => {
  it('saving an untitled document leaves the draft another tab wrote under legacy:<name>', async () => {
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = () => {};
    const a = await start();
    a.editor.view.dispatch({ changes: { from: 0, insert: 'tab A' }, userEvent: 'input.type' });
    const other = { docId: 'legacy:未命名.md', version: 7, text: 'tab B', at: Date.now() };
    h.drafts.set(other.docId, other);
    a.registry.run('file.save');
    await settle();
    expect(document.body.textContent).toContain('已下载 未命名.md');
    expect(h.drafts.get(other.docId)).toEqual(other);
  });
});
