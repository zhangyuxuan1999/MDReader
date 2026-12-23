/// <reference types="wicg-file-system-access" />
// src/files/fileService.ts — FileService over the FSA or legacy backend (SPEC §8 "Files").
// docId rules: handles reuse the recent entry's id (isSameEntry) else crypto.randomUUID();
// legacy files are 'legacy:' + name; the new document is 'untitled'.
import type { FileService, OpenedFile, RecentStore, SaveResult } from '../shared/types';
import { T } from '../shared/i18n';
import { getNative } from '../shared/native';
import { createFsaBackend, ensurePermission, type FileBackend } from './fsaBackend';
import { createLegacyBackend, legacyDocId } from './legacyBackend';
import { createNativeFileService } from './nativeBackend';

export const UNTITLED_ID = 'untitled';

/** Extensions the picker offers (SPEC §8) — drag & drop accepts exactly the same set. */
export const MARKDOWN_EXT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;

/** True for files MDReader can open as Markdown source: a Markdown/text extension or a `text/*` type.
 *  Anything else (images, PDFs, archives, office documents) would land in the editor as binary garbage. */
export function isMarkdownFile(name: string, type?: string): boolean {
  if (MARKDOWN_EXT_RE.test(name)) return true;
  if (/\.[0-9a-z]+$/i.test(name)) return false; // a different, known extension wins over a vague type
  return !!type && /^text\//i.test(type);
}

/** A folder is dropped as a File too, and may be named like a document (notes.md). */
const isFolder = (i: DataTransferItem): boolean => i.webkitGetAsEntry?.()?.isDirectory === true;
const fileItems = (dt: DataTransfer): DataTransferItem[] => Array.from(dt.items ?? []).filter((i) => i.kind === 'file');

/** The file a drop opens: the first Markdown file among the dropped ones, wherever it stands (J24: up to 0.3.2 only the
 *  very first file was looked at, so a picture before it kept the document from opening). A folder with such a name only
 *  when there is no file: it does not open, and the desktop says why. Synchronous, as DataTransfer is only readable
 *  inside the event. */
export function droppedMarkdown(dt: DataTransfer): File | undefined {
  const items = fileItems(dt);
  const files = dt.files?.length ? Array.from(dt.files) : items.map((i) => i.getAsFile?.() ?? null);
  const paired = items.length === files.length;   // both list the dropped files in the same order (HTML standard)
  let folder: File | undefined;
  for (const [i, f] of files.entries()) {
    if (!f || !isMarkdownFile(f.name, f.type)) continue;
    if (!paired || !isFolder(items[i])) return f;
    folder ??= f;
  }
  return folder;
}

/** Synchronous check on a drop payload. A drop that lists no File (handles only) goes by its items' MIME types. */
export function isMarkdownDrop(dt: DataTransfer): boolean {
  if (dt.files?.length) return !!droppedMarkdown(dt);
  return fileItems(dt).some((i) => isMarkdownFile('', i.type));
}

export function hasFsa(): boolean {
  return typeof window !== 'undefined' && 'showOpenFilePicker' in window && typeof window.showOpenFilePicker === 'function';
}

export function newDocId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `id:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
}

function isFileHandle(h: FileSystemHandle | null): h is FileSystemFileHandle {
  return !!h && h.kind === 'file';
}

/** Files whose bytes are not valid UTF-8, the only encoding the web version reads: file.text() put U+FFFD where the
 *  bytes made no sense, and a save writes that instead of them. App says so when one is opened. */
const damaged = new WeakSet<OpenedFile>();
export const lostBytes = (f: OpenedFile): boolean => damaged.has(f);

/** `text` is what file.text() gave. A U+FFFD in it may also be the document's own, so only then are the bytes read again. */
async function notUtf8(file: File, text: string): Promise<boolean> {
  if (!text.includes(String.fromCharCode(0xfffd))) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    return false;
  } catch {
    return true;
  }
}

/** Exported for tests: build the service over an explicit backend. */
export function createFileServiceWith(backend: FileBackend, recent: RecentStore): FileService {
  const docIdFor = async (h: FileSystemFileHandle | undefined, name: string, hint?: string): Promise<string> => {
    if (hint) return hint;
    if (!h) return legacyDocId(name);
    return (await recent.findByHandle(h))?.docId ?? newDocId();
  };

  const fromFile = async (file: File, handle?: FileSystemFileHandle, docId?: string): Promise<OpenedFile> => {
    const opened: OpenedFile = {
      docId: await docIdFor(handle, file.name, docId),
      name: file.name,
      text: await file.text(),
      handle,
      lastModified: file.lastModified,
      source: handle ? 'fsa' : 'legacy',
    };
    if (await notUtf8(file, opened.text)) damaged.add(opened);
    return opened;
  };

  /** After a save-as the file may be new: keep an existing document id, mint one for untitled docs. */
  const withDocId = async (r: SaveResult, previous: OpenedFile | null): Promise<SaveResult> => {
    if (!r.ok) return r;
    const keep = previous && previous.docId !== UNTITLED_ID && previous.source !== 'new' ? previous.docId : undefined;
    const docId = r.file.docId || (await docIdFor(r.file.handle, r.file.name, keep));
    return { ...r, file: { ...r.file, docId } };
  };

  return {
    canSaveInPlace: backend.canSaveInPlace,
    newFile: () => ({ docId: UNTITLED_ID, name: T.untitled, text: '', lastModified: 0, source: 'new' }),
    async open() {
      const picked = await backend.pick();
      return picked ? fromFile(picked.file, picked.handle) : null;
    },
    async openHandle(h, docId) {
      if (!(await ensurePermission(h, 'read'))) throw new DOMException(T.needReauth, 'NotAllowedError');
      return fromFile(await h.getFile(), h, docId);
    },
    async fromDrop(dt) {
      // Second line of defence behind App's synchronous isMarkdownDrop check: never hand a binary
      // file to the editor (the name is only known after the handle/file has been resolved).
      // Items and files are read before the first await: afterwards the DataTransfer is empty.
      const items = fileItems(dt);
      const named = items.filter((i) => !isFolder(i)).map((i) => ({ item: i, file: i.getAsFile?.() ?? null }));
      if (items.length && !named.length) return null;   // folders only
      const pick = named.find(({ item, file }) => (file ? isMarkdownFile(file.name, file.type) : isMarkdownFile('', item.type))) ?? named[0];
      const loose = droppedMarkdown(dt);
      if (pick) {
        const handle = pick.item.getAsFileSystemHandle ? await pick.item.getAsFileSystemHandle().catch(() => null) : null;
        if (isFileHandle(handle)) {
          const f = await handle.getFile();
          return isMarkdownFile(f.name, f.type) ? fromFile(f, handle) : null;
        }
        if (pick.file) return isMarkdownFile(pick.file.name, pick.file.type) ? fromFile(pick.file) : null;
      }
      return loose ? fromFile(loose) : null;
    },
    async save(file, text) {
      const r = await backend.save(file, text);
      return withDocId(r, file);
    },
    async saveAs(text, suggestedName) {
      const r = await backend.saveAs(text, suggestedName);
      return withDocId(r, null);
    },
  };
}

/** Desktop build first (CONTRACT §10): with the Electron bridge present, files are addressed by absolute
 *  path so 保存 writes back to the file the user double-clicked. Otherwise: FSA, else the legacy backend. */
export function createFileService(recent: RecentStore): FileService {
  const native = getNative();
  if (native) return createNativeFileService(native);
  return createFileServiceWith(hasFsa() ? createFsaBackend() : createLegacyBackend(), recent);
}
