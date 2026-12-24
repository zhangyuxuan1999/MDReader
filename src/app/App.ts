// src/app/App.ts — composition root (SPEC §8 "Startup"). The only file importing across module
// directories. Owns the session: current file, saved/draft versions, open/save/draft flows, mode,
// TOC, theme, global commands, drag & drop, export, test hooks (window.__mdr) and the ?perf=1 overlay.
import {
  BLOCK_STRIDE,
  LS_MODE,
  LS_PREVIEW_EDIT,
  LS_TOC,
  type BlockInfo,
  type CommandId,
  type CommandRegistry,
  type DocStats,
  type DraftRecord,
  type EditorApi,
  type EventBus,
  type FileState,
  type LayoutApi,
  type Mode,
  type OpenedFile,
  type PaletteApi,
  type PreviewApi,
  type RecentEntry,
  type ResolvedTheme,
  type ScrollSyncApi,
  type ThemeApi,
  type ThemePref,
  type ToastSpec,
  type TocApi,
  type ToolbarApi,
  type WorkerClientApi,
} from '../shared/types';
import { isolateHistory, redo, undo } from '@codemirror/commands';
import { createBus } from '../shared/bus';
import { T } from '../shared/i18n';
import { createEditor, disposeEditor, type DisposableEditorApi } from '../editor/createEditor';
import { createToolbar, disposeToolbar, setToolbarEditorRouter, setToolbarFontSize, setToolbarPreviewEdit, setToolbarTheme, setToolbarTipKey } from '../editor/toolbar';
import { createPalette, disposePalette, setPaletteFocusFallback } from '../editor/palette';
import { createPreview } from '../preview/createPreview';
import { createScrollSync } from '../preview/scrollSync';
// CONTRACT §12.3: the preview's relayout request lives in its own module. App must never need a new export of
// createPreview.ts or scrollSync.ts: the full-App test files factory-mock both (a missing export throws).
import { requestPreviewRelayout } from '../preview/relayout';
import { COPY_NOTE_EVENT, type CopyNote } from '../preview/wholeCopy';
// `disposeToc` is the preview module's teardown hook for the frozen TocApi (side-table pattern, like
// disposeToolbar / disposeTheme).
import { createToc, disposeToc } from '../preview/toc';
import { sanitizeHtmlString } from '../preview/sanitize';
import { createCommandRegistry } from './registry';
import { createLayout, disposeLayout, installSplitResize } from './layout';
import { createTheme, disposeTheme } from './theme';
import { createTypography, FONT_SIZE, type TypographyApi, type TypographyState } from './typography';
import { installTooltips } from './tooltip';
import { createSettingsPanel } from './settingsPanel';
import { createStatusBar, disposeStatusBar, setStatusPreviewEditing } from './statusbar';
import { installScrollKeys } from './scrollKeys';
import { installShortcuts } from './shortcuts';
import { createWorkerClient } from './workerClient';
import { loadGuard, NOT_LOADED } from './loadGuard';
import { createToasts } from './toast';
import { wireFocusLine } from './focusLine';
import { createChangeShower, type Change, type SourcePlace } from './showChange';
import { createPreviewEdit, createSourceAccess, parsePreviewEditPref, PREVIEW_EDIT_T, previewWriteGate, SESSION_FORMAT_COMMANDS, shortcutKeyEvent } from './previewEdit';
import { loadInlineEdit } from '../preview/inlineEditLoader';
import { confirmDialog, createDocumentGuard, createQuestionGate } from './dialogs';
import { createNativeOpener, installNative, installUnloadGuard, OPEN_FAIL_T, openFailureToast, type NativeWiring } from './native';
import { createPerfOverlay, type PerfOverlayApi } from './perfOverlay';
import { getNative } from '../shared/native';
import { createFileService, droppedMarkdown, isMarkdownDrop, lostBytes, UNTITLED_ID } from '../files/fileService';
import {
  encodingOf,
  isLegacyEncoding,
  isNativeFileService,
  openPath as readNativePath,
  saveProblem,
  suspectedEncodingOf,
} from '../files/nativeBackend';
import { createDraftStore, putDraft } from '../files/drafts';
import { createRecentStore } from '../files/recent';
import { downloadText } from '../files/legacyBackend';

export interface AppHandle {
  editor: EditorApi; preview: PreviewApi; bus: EventBus; registry: CommandRegistry; worker: WorkerClientApi;
  layout: LayoutApi; theme: ThemeApi;
  /** The reading typography of this window (CONTRACT §12.7; a test hook for scripts). */
  typography: TypographyApi;
  loadText(text: string, name?: string): Promise<void>;
  getText(): string;
  dispose(): void;
}

export interface PerfSample { name: string; ms: number; at: number }
/** Test hooks installed on window.__mdr in dev and with ?perf=1 (CONTRACT §4). */
export interface MdrHooks {
  app: AppHandle;
  loadText(text: string, name?: string): Promise<void>;
  loadUrl(url: string): Promise<void>;
  marks(): PerformanceEntry[];
  samples(): PerfSample[];
  waitIdle(): Promise<void>;
  mode(m: Mode): void;
  version(): number;
}
declare global {
  interface Window { __mdr?: MdrHooks }
}

const MODES: Mode[] = ['edit', 'split', 'preview'];
const PROGRESS_MIN_BLOCKS = 100;
const MAX_SAMPLES = 200;
const OPEN_FILE_LABEL = '打开文件…';
const NO_RECENT_LABEL = '暂无最近文件';
/** The file chip's tooltip (CONTRACT §12.4: data-tip, never a native title in the top bar). */
const RECENT_TIP = '最近文件';
/** zh-CN titles of the reading-typography commands (CONTRACT §12.7; src/shared/i18n.ts is frozen). The native menu
 *  (electron/menu.mjs) and the toolbar's fallback titles say the same. */
const TYPO_T = { settings: '设置…', larger: '增大字号', smaller: '减小字号', reset: '恢复默认字号' } as const;
const UNSUPPORTED_FILE = '仅支持打开 Markdown 文本文件（.md / .markdown / .txt）';
/** Desktop-only zh-CN strings (src/shared/i18n.ts is frozen). */
const LEGACY_ENCODING_TOAST = (label: string): string =>
  `该文件是 ${label.toUpperCase()} 编码，已按原编码读取，保存时也写回 ${label.toUpperCase()}`;
/** The bytes look like another encoding than the one the shell read them in (S4 (f): the reading itself stays). */
const SUSPECT_ENCODING_TOAST = (read: string, other: string): string =>
  `该文件可能是 ${other.toUpperCase()} 编码，现在按 ${read.toUpperCase()} 读取，文字可能是乱码；请先用其他程序转成 UTF-8 再编辑`;
/** Web only: it reads and writes UTF-8 (the desktop version keeps a file's own encoding). */
const NOT_UTF8_TOAST = '该文件不是有效的 UTF-8，读不出的字显示为 �；保存会丢失这些字，请先用其他程序转成 UTF-8';
/** Two sentences to read, not one. */
const ENCODING_WARNING_MS = 10_000;
const CONFLICT_TOAST = '文件已被其他程序修改';
const OVERWRITE_LABEL = '覆盖保存';
const RELOAD_LABEL = '重新载入';
const SAVE_AS_LABEL = '另存为…';
const DRAFT_OTHER_DOC = '该草稿属于其他文档，已忽略';
/** R4: 恢复 after the document changed while the offer was up (the restore replaces that text). */
const DRAFT_RESTORE_OVER = '草稿提示出现后文档又有改动，恢复草稿将替换当前内容，是否继续？';
const REMOTE_BLOCKED_TOAST = '已阻止该文档载入远程内容（桌面版隐私保护）';
/** How long the scratch buffer waits for the shell's launch document before offering its draft.
 *  The document a user double-clicked must be the only thing on screen; the queued path arrives one
 *  IPC hop after `onOpenFile` is subscribed, which is far inside this window. */
const LAUNCH_SETTLE_MS = 400;
/** R7 (b): how long a replacement of the document waits for that document's own save to settle (`ms`). On the web,
 *  打开… and a recent entry need the user's gesture after the wait (the file panel, the permission request), and a
 *  browser keeps a gesture for 5 s: they wait at most `gestureMs`, then ask as before. Tests shorten both. */
export const SAVE_WAIT = { ms: 10_000, gestureMs: 4_000 };
/** Said while a replacement waits for a save, once the wait is longer than SAVE_WAIT_HINT_MS. */
const SAVE_WAIT_HINT = '正在等待上一次保存完成…';
const SAVE_WAIT_HINT_MS = 400;
/** What a copy of blocks the preview had not mounted says (wholeCopy.ts, CONTRACT §12.14); the first only once it has
 *  taken longer than COPY_WAIT_HINT_MS. */
const COPY_WAIT_HINT = '正在准备拷贝选中的内容…';
const COPY_WAIT_HINT_MS = 400;
const COPY_AGAIN = '已拷贝 Markdown 源文；要带格式，请再拷贝一次';
const COPY_SOURCE = '已拷贝选中段落的 Markdown 源文（没有带格式）';
/** Below this width layout.css gives the TOC no column and floats an open one over the editor pane
 *  instead (see the media query there and `createTocVisibility` below). */
const NARROW_QUERY = '(max-width: 900px)';
/** Frames on which a mode switch re-checks that the newly shown pane still sits on the captured line. */
const MODE_SETTLE_PASSES = 3;
const MODE_SETTLE_FRACTION = 0.25;
/** 分栏 after a size change: scroll sync comes back once neither pane has moved for this many frames after the restore's
 *  last settle pass (a scroll event reaches the sync a frame after its write), and at the latest after
 *  SYNC_RESUME_FRAMES frames. */
const SYNC_QUIET_FRAMES = 2;
const SYNC_RESUME_FRAMES = 20;
/** CONTRACT §12.11: how long the toolbar waits before it shows that a preview-edit session in 预览 ended — a session
 *  that resumes within this (inlineEdit's split, merge or undo inside it: teardown, the worker's answer, the new block
 *  mounted) never blinks 加粗 … 链接 grey. */
const SESSION_END_REFRESH_MS = 300;
/** Input that ends a size change's restore chain at once, in every mode (its passes and, in 分栏, that wait; scroll sync
 *  follows as usual from there): the reader scrolls or touches a pane, or presses any key that is not a bare modifier —
 *  a chord too: ⌘↓, ⌘G, ⌘Z or a pasted ⌘V scroll the editor as much as PageDown or typing (fix2 round: the preview never
 *  followed a ⌘↓ during the wait). The next ⌘= is no exception to worry about: the shortcut listener (window, capture)
 *  runs before this one (document, capture), and that step's before() has already replaced the chain with its own burst.
 *  A bare modifier is not input: the ⌘ of that ⌘= arrives first. A mode switch's passes are not ended by input. */
const PANE_INPUT_EVENTS = ['wheel', 'pointerdown', 'touchstart'] as const;
const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'AltGraph', 'Shift', 'CapsLock', 'Fn']);
/** Installed KaTeX version (node_modules/katex); its fonts are referenced from the CDN by the export. */
const KATEX_VERSION = '0.18.5';
const KATEX_FONT_CDN = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/fonts/`;
/** `url(<vite path>/KaTeX_Main-Regular[-hash].woff2)` as Vite rewrites it in dev and build. */
const KATEX_FONT_URL_RE = /url\((['"]?)[^)'"]*?(KaTeX_[A-Za-z0-9]+-[A-Za-z]+)(?:-[A-Za-z0-9_-]+)?\.(woff2|woff|ttf)\1\)/g;

const isMode = (v: string | null): v is Mode => v !== null && (MODES as string[]).includes(v);

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* no persistence */
  }
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface ProgressTracker {
  /** A new structure arrived: forget the old ids; `active` gates the indicator (big passes only). */
  reset(active: boolean): void;
  /** Preview → worker `need`: these blocks are now in flight. */
  requested(ids: readonly number[]): void;
  /** Worker → preview HTML: delivered blocks count on both sides (the window is pushed unrequested). */
  delivered(ids: ArrayLike<number>): void;
}

/** SPEC §8 「渲染中 37%」. The worker renders lazily: only the blocks the preview asks for (plus the
 *  auto-pushed viewport window) are rendered before it goes idle, so "every block of the document" is
 *  a denominator that can never be reached — measuring against it pinned the indicator at 「渲染中 0%」
 *  for the few hundred ms it was visible. Progress is the share of the blocks actually in flight that
 *  have arrived (requested ∪ delivered as the total, delivered as the numerator); it grows with every
 *  batch and reaches 100% with the last one before `idle` hides it. */
export function createProgressTracker(set: (fraction: number | null) => void): ProgressTracker {
  let active = false;
  const wanted = new Set<number>();
  const got = new Set<number>();
  const update = (): void => {
    if (!active || wanted.size === 0) return;
    set(got.size / wanted.size);
  };
  return {
    reset(on) {
      active = on;
      wanted.clear();
      got.clear();
      set(null);
    },
    requested(ids) {
      if (!active) return;
      let added = false;
      for (const id of ids) {
        if (got.has(id) || wanted.has(id)) continue;
        wanted.add(id);
        added = true;
      }
      if (added) update();
    },
    delivered(ids) {
      if (!active) return;
      for (let i = 0; i < ids.length; i++) {
        wanted.add(ids[i]);
        got.add(ids[i]);
      }
      update();
    },
  };
}

/**
 * 视图 → 切换主题 as a cycle instead of a switch (fix round 2). The old toggle always wrote an
 * explicit light/dark preference, so after one ⇧⌘L the window stopped following the macOS
 * appearance for good and nothing in the app could hand it back. Rules:
 *   - following the system → pin the opposite of what is on screen (a visible flip);
 *   - pinned → flip, unless that would land on the system's own appearance, in which case follow
 *     the system again (same pixels as the flip would give, and dark mode follows the OS from then on).
 * Every press therefore changes what the user sees, and every second press returns to 跟随系统.
 */
export function nextThemePref(pref: ThemePref, resolved: ResolvedTheme, system: ResolvedTheme): ThemePref {
  if (pref === 'system') return resolved === 'dark' ? 'light' : 'dark';
  const flipped: ThemePref = pref === 'dark' ? 'light' : 'dark';
  return flipped === system ? 'system' : flipped;
}

export interface TocVisibility {
  /** Whether the TOC is on screen right now (what the toolbar button must report). */
  shown(): boolean;
  /** The 显示/隐藏目录 command. Narrow: opens/closes the overlay only. Wide: sets and persists the preference. */
  set(on: boolean): void;
  /** Esc / outside click / a TOC navigation. Only the narrow overlay closes; the wide preference is untouched. */
  closeOverlay(): void;
  /** Whether the narrow overlay is currently up — a free check for the document-level dismiss listeners. */
  overlayOpen(): boolean;
  /** Startup: apply the stored preference without writing it back, overlay closed. */
  restore(pref: boolean): void;
  /** The (max-width: 900px) media query flipped. */
  breakpointChanged(): void;
}

/**
 * TOC visibility policy. Below 900 px there is no room for a third column, so layout.css floats an open
 * TOC over the editor pane (an overlay panel) instead of giving it one. Two separate states keep that
 * honest: `pref` is the persisted wide-layout preference, `overlay` is the session-only state of the
 * narrow panel. A narrow-screen toggle therefore has a visible effect AND leaves the stored preference
 * alone — it used to do neither (it silently wrote `mdr.toc=closed`, and the TOC was then missing the
 * next time the window was wide).
 */
export function createTocVisibility(o: { isNarrow(): boolean; apply(shown: boolean): void; persist(on: boolean): void }): TocVisibility {
  let pref = true;
  let overlay = false;
  const shown = (): boolean => (o.isNarrow() ? overlay : pref);
  const push = (): void => o.apply(shown());
  return {
    shown,
    // `overlay` is only ever set while narrow (and cleared by breakpointChanged), so this needs no
    // media query — it runs on every pointerdown in the app.
    overlayOpen: () => overlay,
    set(on) {
      if (o.isNarrow()) {
        overlay = on;
        push();
        return;
      }
      pref = on;
      overlay = false;
      push();
      o.persist(on);
    },
    closeOverlay() {
      if (!overlay || !o.isNarrow()) return;
      overlay = false;
      push();
    },
    restore(next) {
      pref = next;
      overlay = false;
      push();
    },
    // Leaving the breakpoint drops the overlay and restores the stored preference; entering it starts
    // closed — a persisted `open` must not cover the editor with a panel the user did not ask for.
    breakpointChanged() {
      overlay = false;
      push();
    },
  };
}

/** Which pane's reading position a mode switch preserves (`master`, the pane visible before the switch)
 *  and which pane must be positioned from it afterwards (`follower`, the pane the user will look at). */
export function planModeSwitch(prev: Mode, next: Mode): { master: 'editor' | 'preview'; follower: 'editor' | 'preview' } {
  const master = prev === 'preview' ? 'preview' : 'editor';
  const follower = next === 'preview' ? 'preview' : next === 'edit' ? 'editor' : master === 'preview' ? 'editor' : 'preview';
  return { master, follower };
}

export const hasMath = (html: string): boolean => html.includes('class="katex');

/** Standalone export document: same DOM shape as the live preview so preview.css applies. The body is
 *  sanitized with the preview's DOMPurify configuration (markdown-it runs with html:true) and every
 *  stylesheet is inlined — no external resource is required to read the file. */
export function buildExportDocument(o: { title: string; html: string; css: string; theme: ResolvedTheme }): string {
  const overrides =
    'html,body{height:auto;overflow:auto}body{padding:32px 16px}' +
    '.mdr-preview{height:auto;overflow:visible}.mdr-preview__body{max-width:860px;margin:0 auto}';
  return (
    `<!doctype html><html lang="zh-CN" data-theme="${o.theme}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(o.title)}</title><style>${o.css}\n${overrides}</style></head>` +
    `<body><div class="mdr-preview"><article class="mdr-preview__body markdown-body">${exportBody(o.html)}</article></div></body></html>`
  );
}

/** The export's body: the whole document sanitized at once, as always. Rule SAN for the export (round 7, Checkpoint I):
 *  when the sanitizer throws on the document (DOMPurify on a processing instruction named form), the document is cut into
 *  its top-level nodes (an inert template parse) and each is sanitized on its own; a node whose sanitization throws is
 *  exported as the preview shows such a block — the render-error box, the notice and the node's HTML as TEXT. Nothing
 *  reaches the output that did not pass the sanitizer or escapeHtml. */
function exportBody(html: string): string {
  try { return sanitizeHtmlString(html, true); } catch { /* one block cannot be sanitized: piece by piece */ }
  const t = document.createElement('template');
  t.innerHTML = html;
  let out = '';
  for (const n of Array.from(t.content.childNodes)) {
    const one = document.createElement('template');           // (inert, as `t`: no node is adopted by the live document)
    one.content.append(n);
    const piece = one.innerHTML;
    try { out += sanitizeHtmlString(piece); } catch (err) {
      let message = '';
      try { message = err instanceof Error ? err.message : String(err); } catch { /* an error that cannot be printed */ }
      out += `<div class="md-error"><p>${escapeHtml(`${T.renderError}：${message}`)}</p><pre>${escapeHtml(piece)}</pre></div>`;
    }
  }
  return out;
}

/** KaTeX's stylesheet for the export: font faces point at the CDN (the woff2 set is ~1 MB, too large
 *  to embed); without network the page still reads fine with the system fallback fonts. */
export const relocateKatexFonts = (css: string): string => css.replace(KATEX_FONT_URL_RE, `url(${KATEX_FONT_CDN}$2.$3)`);

async function loadExportCss(withMath: boolean): Promise<string> {
  const [tokens, preview, hljs, katex] = await Promise.all([
    import('../styles/tokens.css?inline'),
    import('../styles/preview.css?inline'),
    import('../styles/hljs.css?inline'),
    withMath ? import('katex/dist/katex.min.css?inline') : Promise.resolve(null),
  ]);
  const parts = [tokens.default, preview.default, hljs.default];
  if (katex) parts.push(relocateKatexFonts(katex.default));
  return parts.join('\n');
}

/** 设置's suggestions for a custom font, desktop app only (CONTRACT §12.6): the installed families from Chromium's Local
 *  Font Access, each once, sorted. Without the API the list is empty; the panel ignores a rejection. */
async function listLocalFonts(): Promise<string[]> {
  const query = (window as Window & { queryLocalFonts?: () => Promise<ReadonlyArray<{ family: string }>> }).queryLocalFonts;
  if (typeof query !== 'function') return [];
  const fonts = await query.call(window);
  return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
}

/** Right-aligned file name + dirty dot in the toolbar; click opens the recent-files list. Its tooltip is the toolbar's
 *  fast one (data-tip, src/app/tooltip.ts), which stays away while the list it opens is up (aria-expanded). */
function createFileMenu(
  toolbar: HTMLElement,
  o: { listRecent(): Promise<RecentEntry[]>; openRecent(e: RecentEntry): void; openPicker(): void },
): { setName(n: string): void; setDirty(d: boolean): void; dispose(): void } {
  const doc = toolbar.ownerDocument;
  const host = doc.createElement('span');
  host.className = 'mdr-toolbar__file';
  host.setAttribute('role', 'button');
  host.tabIndex = 0;
  host.dataset.tip = RECENT_TIP;
  // The native title gave screen readers this description too (VoiceOver: "small.md，最近文件，菜单按钮"); data-tip
  // reaches only the pointer.
  host.setAttribute('aria-description', RECENT_TIP);
  host.setAttribute('aria-haspopup', 'menu');
  host.setAttribute('aria-expanded', 'false');
  const dot = doc.createElement('span');
  dot.className = 'mdr-toolbar__dot';
  dot.hidden = true;
  const name = doc.createElement('span');
  name.className = 'mdr-toolbar__name';
  host.append(dot, name);
  toolbar.appendChild(host);

  let list: HTMLUListElement | null = null;
  /** The last press was the mouse's: the focus it gives the name goes when the list does. (In 预览 the keys that scroll
   *  would do nothing there, and 空格 would open the list again.) */
  let pressed = false;
  const close = (): void => {
    list?.remove();
    list = null;
    host.setAttribute('aria-expanded', 'false');
    if (pressed) host.blur();
    pressed = false;   // (Escape on the name, reached with Tab since, with no list open)
  };
  const item = (label: string, cls: string, run?: () => void): HTMLLIElement => {
    const li = doc.createElement('li');
    li.className = cls;
    li.textContent = label;
    if (run) li.addEventListener('click', () => { pressed = true; close(); run(); });
    return li;
  };
  const open = async (): Promise<void> => {
    if (list) return close();
    const ul = doc.createElement('ul');
    ul.className = 'mdr-recent';
    ul.setAttribute('role', 'menu');
    ul.appendChild(item(OPEN_FILE_LABEL, 'mdr-recent__item', o.openPicker));
    // Desktop entries carry a path instead of a handle (CONTRACT §10); both are reopenable.
    const entries = (await o.listRecent()).filter((e) => !!e.handle || !!e.path);
    if (entries.length === 0) ul.appendChild(item(NO_RECENT_LABEL, 'mdr-recent__empty'));
    for (const e of entries) ul.appendChild(item(e.name, 'mdr-recent__item', () => o.openRecent(e)));
    if (list) return;
    list = ul;
    host.appendChild(ul);
    host.setAttribute('aria-expanded', 'true');
  };
  host.addEventListener('click', (e) => {
    if ((e.target as Element).closest('.mdr-recent')) return;
    pressed = e.detail > 0;
    void open();
  });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pressed = false; void open(); }
    if (e.key === 'Escape') close();
  });
  const onDocDown = (e: MouseEvent): void => {
    if (list && !host.contains(e.target as Node)) close();
  };
  doc.addEventListener('mousedown', onDocDown);

  return {
    setName(n) { name.textContent = n; },
    setDirty(d) { dot.hidden = !d; },
    dispose() { doc.removeEventListener('mousedown', onDocDown); host.remove(); },
  };
}

export async function createApp(root: HTMLElement): Promise<AppHandle> {
  const params = new URLSearchParams(location.search);
  const perfMode = params.get('perf') === '1';
  const hooksEnabled = import.meta.env.DEV || perfMode;
  // Rule L5 (RL-3): where the test hooks are installed and 预览可编辑 starts on, the editing chunk is asked for HERE and
  // awaited just before createPreviewEdit, so the editor and the preview are built while it is on its way and every
  // test script (they wait for the hooks) meets the editing module from the first moment, as before rule L. A user's
  // boot never waits for it (createPreviewEdit asks for it after the first idle). A failure here is swallowed: the
  // controller's own load fails again and reports it.
  const editChunk = hooksEnabled && parsePreviewEditPref(readLocal(LS_PREVIEW_EDIT), true)
    ? loadInlineEdit().then(() => {}, () => {})
    : null;

  // ---- construction order: bus, registry, theme, typography, layout → editor → preview → toc, sync, statusbar, toolbar,
  // palette → worker
  const bus = createBus();
  // CONTRACT §12.11: every command's enabled() asks editorCommandHere (below) too, so the palette dims an editor command
  // in 预览, the toolbar marks its button aria-disabled and registry.run refuses it; App's own routes (its key outside
  // the editor, the native menu, the toolbar during a session) ask the rule first.
  const registry = createCommandRegistry({ available: (c) => c.scope !== 'editor' || editorCommandHere(c.id) });
  const theme = createTheme();
  // CONTRACT §12.2: the stored reading typography is on <html> before anything is laid out — the preview reads its
  // metrics when it is created, CodeMirror measures its first lines with them.
  const typography = createTypography();
  const layout = createLayout(root);
  const { els } = layout;
  /** Whether a preview-edit session is live and can be reached: previewEdit's answer once it exists (it is created
   *  further down), and not while the palette is open (set below). */
  let sessionLive = (): boolean => false;
  /** CONTRACT §12.11: whether editor command `id` may act now. 编辑 and 分栏: always. 预览 is for reading: never, from
   *  any path — except 加粗 / 斜体 / 行内代码 / 链接 while a preview-edit session is live, which go to the session (its
   *  own formatting, on screen, as its ⌘B … do: the experimental 预览可编辑 keeps working as it did), and not while the
   *  palette is open. Asked on every enabled(); registry.changed() (applyMode, onSession) has the toolbar and the keys
   *  read it again. */
  const editorCommandHere = (id: CommandId): boolean =>
    layout.getMode() !== 'preview' || (SESSION_FORMAT_COMMANDS.has(id) && sessionLive());
  /** In 预览 the toolbar's 加粗 … 链接 follow the session. A session that ends only to resume at once (Enter splitting
   *  its block, a merge, a pasted paragraph, ⌘Z inside it: inlineEdit's teardown, then a session in the re-rendered
   *  block once the worker has answered) would blink them grey for that gap, so a session's end is shown
   *  SESSION_END_REFRESH_MS later, and not at all when a session starts meanwhile. Only the showing waits: enabled()
   *  answers at once, so nothing runs in the gap (CONTRACT §12.11, review fix). */
  let sessionEndRefresh: ReturnType<typeof setTimeout> | null = null;
  const cancelSessionEndRefresh = (): void => {
    if (sessionEndRefresh !== null) clearTimeout(sessionEndRefresh);
    sessionEndRefresh = null;
  };

  const editor: EditorApi = createEditor({ parent: els.editor, bus, registry, theme: theme.resolved() });
  let worker: WorkerClientApi | null = null; // assigned below; the preview only calls these from rAF callbacks
  const previewWrites = previewWriteGate();
  /** U2 as amended (RVS-3): the mark of a history step run from outside the editor (historyOutside); the same one-shot
   *  gate as previewWrites, consumed by the cursor notification that step causes. */
  const historySteps = previewWriteGate();
  // CONTRACT §11: in-preview editing reads and writes the source through CodeMirror.
  const source = createSourceAccess(editor, previewWrites.note);
  const preview: PreviewApi = createPreview({
    parent: els.preview,
    bus,
    request: (ids) => {
      noteRequested(ids);
      worker?.need(ids);
    },
    viewport: (first, last) => worker?.viewport(first, last),
    // CONTRACT §8: the preview rejected a `structureDelta` it cannot apply. Ask the worker for a full
    // `structure` for the current version instead of letting the two sides drift apart silently.
    resync: () => worker?.resync(),
    source,
  });
  const toc: TocApi = createToc(els.toc, bus);
  const sync: ScrollSyncApi = createScrollSync(editor, preview, bus);
  const statusbar = createStatusBar(els.statusbar);
  const toolbar: ToolbarApi = createToolbar(els.toolbar, registry);
  setToolbarTheme(toolbar, theme.resolved());
  // The 字号 group: this window's size, and the 设置 size its number returns to (CONTRACT §12.4).
  const showFontSize = (s: TypographyState): void =>
    setToolbarFontSize(toolbar, { size: s.size, base: s.prefs.fontSize, min: FONT_SIZE.min, max: FONT_SIZE.max });
  showFontSize(typography.state());
  const offFontSize = typography.onChange(showFontSize);
  const palette: PaletteApi = createPalette(els.overlay, registry);
  const toasts = createToasts(els.overlay);
  const toast = (spec: ToastSpec): void => { toasts.show(spec); };
  let copyHint = 0;
  let hideCopyHint: (() => void) | null = null;
  els.preview.addEventListener(COPY_NOTE_EVENT, (e) => {
    const note = (e as CustomEvent<CopyNote>).detail;
    window.clearTimeout(copyHint);
    hideCopyHint?.();
    hideCopyHint = null;
    if (note === 'wait') copyHint = window.setTimeout(() => { hideCopyHint = toasts.show({ text: COPY_WAIT_HINT, timeoutMs: 0 }); }, COPY_WAIT_HINT_MS);
    else if (note !== 'over') toast({ text: note === 'again' ? COPY_AGAIN : COPY_SOURCE });
  });
  /** G34: a failed open, one toast per file (`key`: its path, else 'name:' + its name); a successful open of
   *  that file removes it (openFile). */
  const openFailed = (key: string, spec: ToastSpec): void => toasts.failure(key, spec);
  const nameKey = (name: string): string => `name:${name}`;
  // 「预览可编辑」 (CONTRACT §11): the toggle (persisted; off by default for a user, on where the test hooks
  // are installed: createPreviewEdit's defaultOn) and the live session flag. Every
  // flow that reads or replaces the whole document — mode switch, open/new/close guards, export — calls
  // `previewEdit.commit()` first, so the session's last serialization is in CodeMirror by then; save only
  // `previewEdit.flush()`es (same guarantee, the session and its caret survive ⌘S).
  // Rule L8: a user's stored 预览可编辑 asks for the editing chunk after the worker's first idle (the start document is
  // rendered), never in competition with the worker script; 4 s at the latest (a worker that never becomes idle).
  let afterFirstIdle: Array<() => void> | null = [];
  let firstIdleTimer = 0;
  const drainFirstIdle = (): void => {
    if (firstIdleTimer) { clearTimeout(firstIdleTimer); firstIdleTimer = 0; }
    const q = afterFirstIdle;
    afterFirstIdle = null;
    if (q) for (const f of q) f();
  };
  const whenFirstIdle = (run: () => void): void => {
    if (!afterFirstIdle) { run(); return; }
    afterFirstIdle.push(run);
    if (!firstIdleTimer) firstIdleTimer = window.setTimeout(drainFirstIdle, 4000);
  };
  // Rule L3 (RL-2): while a load of the editing chunk for a wish of on is on its way, the toolbar button is aria-busy;
  // 300 ms after the user's press without the module, PREVIEW_EDIT_T.loading (once per load). Neither touches
  // aria-pressed or the stored value; both end when the load settles or the wish is withdrawn.
  let loadingTimer = 0;
  let loadingToast: (() => void) | null = null;
  const onEditLoading = (busy: boolean, byUser: boolean): void => {
    const btn = els.toolbar.querySelector('[data-cmd="view.togglePreviewEdit"]');
    if (busy) {
      btn?.setAttribute('aria-busy', 'true');
      if (byUser && !loadingTimer && !loadingToast) {
        loadingTimer = window.setTimeout(() => {
          loadingTimer = 0;
          loadingToast = toasts.show({ text: PREVIEW_EDIT_T.loading });
        }, 300);
      }
      return;
    }
    btn?.removeAttribute('aria-busy');
    if (loadingTimer) { clearTimeout(loadingTimer); loadingTimer = 0; }
    const dismiss = loadingToast;
    loadingToast = null;
    dismiss?.();
  };
  // Rule L5 (RL-3): the chunk asked for at the top of createApp (test hooks, switch on at start) is here before the
  // controller applies the start state, so it installs the module at once.
  if (editChunk) await editChunk;
  const previewEdit = createPreviewEdit({
    bus,
    preview,
    read: readLocal,
    write: writeLocal,
    onToggle: (on) => setToolbarPreviewEdit(toolbar, on),
    onSession: (active) => {
      setStatusPreviewEditing(statusbar, active, PREVIEW_EDIT_T.editing);
      // In 预览 a session decides whether 加粗 … 链接 may act (editorCommandHere): the toolbar and the keys read it again
      // — a session's start at once, its end a moment later (sessionEndRefresh).
      cancelSessionEndRefresh();
      if (layout.getMode() !== 'preview') return;
      if (active) registry.changed();
      else sessionEndRefresh = setTimeout(() => { sessionEndRefresh = null; registry.changed(); }, SESSION_END_REFRESH_MS);
    },
    defaultOn: hooksEnabled,
    // Rule L4: the editing code could not be loaded (offline, a new deployment replaced the chunk): the switch stays off.
    onUnavailable: () => toast({ text: PREVIEW_EDIT_T.loadFailed, kind: 'error', timeoutMs: 6000 }),
    onLoading: onEditLoading,
    ...(hooksEnabled ? {} : { deferStart: whenFirstIdle }),
  });
  // The palette has no route to a session: it runs a command with registry.run, on the hidden CodeMirror. So while it is
  // open, 加粗 … 链接 are not available in 预览 either (listed dimmed, never run; the native menu's do nothing). A
  // session can be live under it: for the tick before the block's focusout ends the session, and while the window has no
  // focus (CONTRACT §12.11, review fix).
  sessionLive = () => previewEdit.sessionActive() && !palette.isOpen();

  const recent = createRecentStore();
  const drafts = createDraftStore();
  const files = createFileService(recent);
  // Desktop shell (CONTRACT §10). Absent in the web build, where everything below is a no-op.
  const native = getNative();
  // §12.4: on the desktop 新建 runs by ⌘N through the native menu's accelerator (electron/menu.mjs registers that one
  // natively; the window binds no key for it, so 0.2.1's title showed none). Its tip names the key, display only.
  if (native) setToolbarTipKey(toolbar, 'file.new', 'Mod-n');
  let nativeWiring: NativeWiring | null = null;
  /** Lets the native 另存为 dialog start in the current file's folder. */
  const noteOpened = isNativeFileService(files) ? (f: OpenedFile | null) => files.noteOpened(f) : () => {};
  const addNativeRecent = (path: string | undefined): void => {
    if (!native || !path) return;
    try {
      native.addRecent(path);
    } catch {
      /* the shell went away */
    }
  };

  // ---- session state
  let file: OpenedFile = files.newFile();
  /** R6 (J4): bumped whenever another document (or a restored draft) replaces the open one; a save
   *  that completes after a bump changes nothing of the open document. */
  let docEpoch = 0;
  /** R7: the saves in flight — the epoch and docId each was started for, whether it wrote, and the moment after
   *  which a replacement no longer waits for it (set by the first wait: SAVE_WAIT.ms later). */
  interface PendingSave { epoch: number; docId: string; wrote: boolean; done: Promise<boolean>; waitEnd: number }
  const pendingSaves = new Set<PendingSave>();
  /** R7 (a): successful writes so far; a file read before one of them settled may be read again. */
  let writes = 0;
  let savedVersion = 0;
  let draftVersion = -1;
  /** R4: the editor version at which the document needs no draft — it was loaded, restored or saved
   *  then. The visibility flush writes only for text changed since (an unanswered crash-recovery offer
   *  must not be overwritten by the clean document). */
  let draftBase = 0;
  /** R4: the last draft write of THIS tab the worker confirmed; a discard deletes only that one. */
  let ownDraft: { docId: string; version: number; at: number } | null = null;
  /** The restore offer on screen (G36: one offer, not one per 新建). */
  let draftOffer: (() => void) | null = null;
  /** R5 (H5): the recovery offer of `docId` is unanswered (neither 恢复 nor 丢弃 ran for this document);
   *  `base` is the text the document was loaded with (or last saved as). */
  let r5: { docId: string; base: string } | null = null;
  /** R5: the worker's drafts are paused because the text is back to `r5.base`. */
  let r5Paused = false;
  let dirty = false;
  let lastTitle = '';
  let workerIdle = true;
  let idleWaiters: Array<() => void> = [];
  /** Two animation frames (or 100 ms in a hidden tab, where rAF does not run). */
  const framesSettled = (): Promise<void> =>
    new Promise<void>((resolve) => {
      let done = false;
      const fin = (): void => { if (!done) { done = true; resolve(); } };
      requestAnimationFrame(() => requestAnimationFrame(fin));
      setTimeout(fin, 100);
    });
  const samples: PerfSample[] = [];
  let perf: PerfOverlayApi | null = null;
  /** With the desktop shell present the launch document (the file the user double-clicked) is still
   *  on its way while the empty scratch buffer opens — the shell flushes it one IPC hop after
   *  `onOpenFile` is subscribed, which happens at the very end of createApp. Anything that would
   *  talk about the scratch buffer waits this out first. */
  let launchPending = !!native;
  const launchSettled: Promise<void> = launchPending
    ? new Promise<void>((resolve) => {
        setTimeout(() => {
          launchPending = false;
          resolve();
        }, LAUNCH_SETTLE_MS);
      })
    : Promise.resolve();
  /** Toasts that only make sense for one document (a draft offer, a save conflict, a blocked remote
   *  image): when another document takes the screen they go with it. */
  let docToasts: Array<{ docId: string; dismiss(): void }> = [];
  const showDocToast = (spec: ToastSpec): void => {
    docToasts.push({ docId: file.docId, dismiss: toasts.show(spec) });
  };
  const dropDocToasts = (keepDocId: string): void => {
    const keep: typeof docToasts = [];
    for (const t of docToasts) {
      if (t.docId === keepDocId) keep.push(t);
      else t.dismiss();
    }
    docToasts = keep;
  };
  let remoteBlockedShown = false;

  const isDirty = (): boolean => editor.version !== savedVersion;
  const fileState = (): FileState => {
    if (!dirty) return file.source === 'new' ? 'untitled' : 'saved';
    return draftVersion === editor.version ? 'draft' : 'dirty';
  };

  const fileMenu = createFileMenu(els.toolbar, {
    listRecent: () => recent.list(),
    openRecent: (e) => void openRecent(e),
    openPicker: () => void openViaPicker(),
  });
  // CONTRACT §12.5: one delegated listener set for every [data-tip] of the top bar, the file chip included.
  const tooltips = installTooltips(els.toolbar, els.overlay);

  // Status refresh is rAF-coalesced: onChanges runs inside CM's update listener and must not touch the DOM.
  let statusFrame = 0;
  const refreshStatus = (): void => {
    statusFrame = 0;
    const d = isDirty();
    if (d !== dirty) {
      dirty = d;
      toolbar.setDirty(d);
      fileMenu.setDirty(d);
      bus.emit('file:dirty', d);
    }
    const title = (d ? '● ' : '') + file.name;
    if (title !== lastTitle) {
      lastTitle = title;
      document.title = title;
    }
    statusbar.setFile(file.name, fileState());
    fileMenu.setName(file.name);
    reportNative();
  };
  /** Check item 7: the shell asks the close / quit question only while ITS copy of the dirty flag is set
   *  (electron/main.mjs). That copy must not lag behind a keystroke: an editor change reports it at once
   *  (onChanges), and input in a preview session — not in CodeMirror until the session's next frame — reports
   *  "dirty" right away (`sessionInput`); the close question itself then commits the session and asks the
   *  real isDirty(). The window title, the macOS "edited" dot and the shell's close/quit guard all follow it. */
  let sessionInput = false;
  const reportNative = (): void => {
    nativeWiring?.setDocumentState({ path: file.path ?? null, name: file.name, dirty: isDirty() || sessionInput });
  };
  const scheduleStatus = (): void => {
    if (!statusFrame) statusFrame = requestAnimationFrame(refreshStatus);
  };

  const progress = createProgressTracker((f) => statusbar.setProgress(f));
  const noteRequested = (ids: number[]): void => progress.requested(ids);

  // Shared by the full `structure` and the per-edit `structureDelta` (CONTRACT §7): both carry the
  // document's stats and both restart the progress counters. Only a big pass (a load, a paste, an
  // option change) gets an indicator; a keystroke must not flash one. `pending` is the number of blocks
  // this message put in play — for a delta that is the replaced range, never the whole document.
  const afterStructure = (stats: DocStats, pending: number): void => {
    statusbar.setStats(stats);
    bus.emit('stats:changed', stats);
    workerIdle = false;
    progress.reset(pending >= PROGRESS_MIN_BLOCKS);
  };

  /** 预览 (CONTRACT §12.11): what an undo or redo from outside the editor changed, to be shown once the preview has the
   *  structure of that version (before that, the preview's lines are the old document's). */
  let stepToShow: { version: number; changes: Change[] } | null = null;
  const changeShower = createChangeShower(preview, (first, last) => {
    const doc = editor.view.state.doc;
    return first > doc.lines ? '' : doc.sliceString(doc.line(first).from, doc.line(Math.min(last, doc.lines)).to);
  });
  /** Scrolls the preview to that change when no part of it is on screen. The focus stays where it is. */
  const showStep = (version: number): void => {
    const s = stepToShow;
    if (!s || version < s.version) return;
    stepToShow = null;
    // (not when the text was changed again, or another document loaded, since)
    changeShower.show(s.changes, () => editor.version === s.version && layout.getMode() === 'preview');
  };
  /** The place the preview begins at in the document opened last (openFile), until it has that document's structure:
   *  before that it still shows the one before. `moved`: the reader has gone on in the editor since, which has the new text
   *  at once (the structure of a file of several MB takes a second). */
  let opened: { version: number; pos: Place; moved: boolean } | null = null;
  /** The version of the document opened last, and of the structure the preview has. */
  let loadedVersion = 0;
  let shownVersion = 0;
  const showOpened = (version: number): void => {
    const o = opened;
    if (!o || version < o.version) return;
    opened = null;
    const mode = layout.getMode();
    if (mode === 'split' && (o.moved || editor.version !== o.version)) sync.syncNow('editor');
    else if (mode !== 'edit') preview.scrollToLine(o.pos.line, o.pos.fraction);
    if (!typoBurst && !syncResume) sync.setEnabled(syncOn());   // (a size change in progress turns it on at its end)
  };

  /** The word that the preview did not load stays until there is one: takes it away. */
  let hideNotLoaded: (() => void) | null = null;
  /** Another renderer has taken over, and has not answered yet. */
  let renewed = false;
  worker = createWorkerClient({
    onStructure(m) {
      hideNotLoaded?.();
      hideNotLoaded = null;
      if (renewed) {
        renewed = false;
        // It counts its blocks from 1 again: those of a document loaded meanwhile would pass for the ones still shown.
        if (shownVersion < loadedVersion) preview.applyStructure({ ...m, blocks: new Int32Array(0), changed: new Int32Array(0) });
        // What was typed while there was none is in no draft, and the new one writes only after the next change.
        if (editor.version !== draftBase) w.draft('flush');
      }
      preview.applyStructure(m);
      shownVersion = m.version;
      showOpened(m.version);
      showStep(m.version);
      // The counters restart with every structure: block ids may have been reset.
      afterStructure(m.stats, m.changed.length || m.blocks.length / BLOCK_STRIDE);
    },
    onStructureDelta(m) {
      preview.applyStructureDelta(m);
      showStep(m.version);
      afterStructure(m.stats, m.changed.length || m.inserted.length / BLOCK_STRIDE);
    },
    onOutline(items) {
      preview.applyOutline(items);
      toc.setOutline(items);
      bus.emit('outline:changed', items);
    },
    onHtml(m) {
      preview.applyHtml(m);
      progress.delivered(m.batch.ids);
    },
    onIdle() {
      workerIdle = true;
      // (an idle period after it: the first blocks mount before the chunk is asked for)
      if (afterFirstIdle) { if (typeof requestIdleCallback === 'function') requestIdleCallback(drainFirstIdle, { timeout: 1000 }); else queueMicrotask(drainFirstIdle); }
      performance.mark('mdr:idle');
      progress.reset(false);
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const w of waiters) w();
    },
    onDraftSaved(docId, version, at) {
      ownDraft = { docId, version, at };
      if (docId !== file.docId) return;
      draftVersion = version;
      scheduleStatus();
    },
    onError(message, fatal) {
      if (fatal) progress.reset(false);   // (nothing is being rendered any more)
      const lasting = message === NOT_LOADED;
      const hide = toasts.show({ text: message, kind: fatal ? 'error' : 'info', timeoutMs: lasting ? 0 : undefined });
      if (lasting) hideNotLoaded = hide;
    },
    onRestart: () => {
      renewed = true;
      return { docId: file.docId, version: editor.version, text: editor.getText() };
    },
  });
  const w: WorkerClientApi = worker;

  // ---- editor / bus wiring
  const offChanges = editor.onChanges((v, ch) => {
    // The window survived a 不保存 (the shell kept it after all): the next edit is worth a draft again.
    if (draftsSuspended) {
      draftsSuspended = false;
      w.draft('enable');
    }
    r5Check();
    // An edit in flight means the worker is not idle: waitIdle() must resolve at the idle that follows
    // this version, not immediately (the structure for it has not arrived yet).
    workerIdle = false;
    w.edit(v, ch);
    perf?.markKeystroke();
    // The session's pending input (if any) is in the document now.
    sessionInput = false;
    reportNative();
    scheduleStatus();
  });
  // The ONE place that knows where a cursor notification came from (finding high 1, CONTRACT §11): a write
  // from an in-preview editing session moves CodeMirror's caret to the edited block (createSourceAccess) and
  // the editor reports that rAF-late, coalesced, as `typing`. It is the preview's edit, not typing in the
  // editor: it is announced with `typing: false`, so nothing that follows editor typing (scroll sync's
  // cursor-follow, the focus line) moves; the status bar and the TOC still follow its line — the edited
  // block. `previewWrites.consume()` runs for every notification, so a write's mark never outlives the
  // notification it caused.
  // U2 as amended (CONTRACT §11, Checkpoint-C decisions, RVS-3): the notification a history step from outside the editor
  // causes (historyOutside's mark, consumed here for EVERY notification as well) is that step's — not a preview write
  // even when the step's own commit of a live session wrote in the same frame — and it carries `follow`: the preview
  // follows it although the editor has no focus.
  let cursorFromPreview = false;
  const offCursor = editor.onCursor((line, col, typing) => {
    const step = historySteps.consume();
    cursorFromPreview = previewWrites.consume() && !step;
    try {
      bus.emit('doc:cursor', { line, col, typing: typing && !cursorFromPreview, ...(step ? { follow: true } : {}) });
    } finally {
      cursorFromPreview = false;
    }
  });
  // Focus line (CONTRACT §9): caret/selection in one pane → the same subtle tint on the matching line
  // in the other. Subscribes to 'doc:cursor' and 'focus:line' itself.
  const focusLine = wireFocusLine(bus, editor, preview, {
    previewWrite: () => cursorFromPreview,
    previewEditing: () => previewEdit.sessionActive(),
  });
  const unsub = [
    offFontSize,
    bus.on('doc:cursor', (e) => {
      toc.setActiveLine(e.line);
      statusbar.setCursor(e.line, e.col);
    }),
    bus.on('source:edit', (e) => editor.applySourceEdit(e)),
    // A narrow-screen TOC overlay covers the editor: navigating from it is the end of its job.
    bus.on('nav:gotoLine', (e) => { if (e.source === 'toc') tocVis.closeOverlay(); }),
    bus.on('toast', toast),
    theme.onChange((t) => {
      editor.setTheme(t);
      setToolbarTheme(toolbar, t);
      bus.emit('theme:changed', t);
    }),
  ];
  // Check item 7: text typed in a preview session counts for the shell's close guard before the session's
  // frame writes it into CodeMirror (see reportNative).
  const onPreviewInput = (e: Event): void => {
    if (!nativeWiring || sessionInput) return;
    // The session's editing host (contenteditable="true"): not a task checkbox, not the link input.
    const t = e.target as Element | null;
    if (!t || typeof t.closest !== 'function' || !t.closest('[contenteditable="true"]')) return;
    sessionInput = true;
    reportNative();
  };
  els.preview.addEventListener('input', onPreviewInput, true);
  unsub.push(
    () => els.preview.removeEventListener('input', onPreviewInput, true),
    // The session ended: whatever it had is written (onChanges cleared the hint) or there was nothing.
    bus.on('previewEdit:session', (e) => {
      if (e && e.id === null && sessionInput) {
        sessionInput = false;
        reportNative(); // at once, as the hint was set (integrator: the rAF path made the clear lag a frame)
      }
    }),
  );
  if (hooksEnabled) {
    unsub.push(
      bus.on('perf:sample', (s) => {
        samples.push({ name: s.name, ms: s.ms, at: performance.now() });
        if (samples.length > MAX_SAMPLES) samples.shift();
      }),
    );
  }

  // ---- mode / toc / theme
  type Pane = 'editor' | 'preview';
  type Place = { line: number; fraction: number };
  const panes = { editor, preview } as const;
  const shownPanes = (mode: Mode): Pane[] => (mode === 'preview' ? ['preview'] : mode === 'edit' ? ['editor'] : ['editor', 'preview']);
  /** The settle chain in flight: restorePosition's passes, then — 分栏 after a size change — the wait before scroll sync
   *  comes back. One at a time; a new chain, a size change starting (before()), a navigation, the reader's input during
   *  a chain that gives way to it (yields) and dispose cancel it. */
  let modeSettleRaf = 0;
  /** While the passes of a mode switch or a load run: the place it puts on top and the panes it puts it on (a switch: the
   *  follower; in 分栏 the other pane too, which scroll sync lines up with it). What starts meanwhile takes this place
   *  instead of reading those panes: a pane just shown, or given another document, has not measured yet and its height
   *  map does not hold the place being read (预览 → 编辑, then ⌘= before the next frame, read 9220 as 5750 on
   *  medium.md). Cleared after the last pass. */
  let settleTarget: { panes: readonly Pane[]; pos: Place } | null = null;
  /** 分栏 after a size change: scroll sync is off until the chain is over (resumeSyncWhenQuiet). */
  let syncResume = false;
  /** The chain in flight gives way to the reader, in any mode: it puts a size change's capture back (the burst frame's
   *  restorePosition) or the editor at the start of another document, and the reader's own scroll, press or key ends it
   *  (onPaneInput / onKeyInput) — what the reader does right after either wins over the restore. A mode switch's chain,
   *  and that of a document read again, is not this: input does not end its passes. */
  let yields = false;
  const cancelSettle = (): void => {
    if (modeSettleRaf) cancelAnimationFrame(modeSettleRaf);
    modeSettleRaf = 0;
    settleTarget = null;
    syncResume = false;
    yields = false;
  };
  /** Scroll sync works in 分栏, but not while the preview still shows the document before (opened): a late scroll event
   *  of it took the editor to the old place (⌘= and at once another file). */
  const syncOn = (): boolean => layout.getMode() === 'split' && !opened;
  /** Where the reader is in the document that is open. */
  const placeIn = (pane: Pane): Place => {
    if (opened && pane === 'preview') return opened.pos;
    const t = modeSettleRaf ? settleTarget : null;
    return t?.panes.includes(pane) ? t.pos : panes[pane].topVisible();
  };
  /** Ends the chain in flight, whichever it is, for whatever positions the panes now; scroll sync is back at once. */
  const endSettle = (): void => {
    const resume = syncResume;
    cancelSettle();
    if (resume) sync.setEnabled(syncOn());
  };
  /** Scroll sync back on once neither pane has moved for SYNC_QUIET_FRAMES frames (at the latest after
   *  SYNC_RESUME_FRAMES). A pane's scroll event — the restore's own last write, CodeMirror's re-measure — reaches the
   *  sync a frame after the write, and an enabled sync would then put the other pane on this one's top line: after a
   *  TOC jump the editor centres the heading and the preview has it on top, and ⌘= slid it 12 lines down the preview. */
  const resumeSyncWhenQuiet = (): void => {
    const tops = (): string => `${editor.view.scrollDOM.scrollTop}/${preview.el.scrollTop}`;
    let last = tops();
    let quiet = 0;
    let left = SYNC_RESUME_FRAMES;
    const wait = (): void => {
      modeSettleRaf = 0;
      const now = tops();
      quiet = now === last ? quiet + 1 : 0;
      last = now;
      if (quiet < SYNC_QUIET_FRAMES && --left > 0) {
        modeSettleRaf = requestAnimationFrame(wait);
        return;
      }
      syncResume = false;
      yields = false;
      sync.setEnabled(syncOn());
    };
    modeSettleRaf = requestAnimationFrame(wait);
  };
  /** Puts each pane of `targets` on its captured line and re-checks on the next frames: a pane that has just become
   *  visible measures afterwards (CodeMirror line heights, preview block mounts), which can shift its top line away
   *  from where scrollToLine put it. `follow` (a mode switch into split mode): the other pane follows through the sync.
   *  `settle`: settleTarget holds the place until the last pass. `resumeSync`: scroll sync comes back after it.
   *  `yields`: the reader's input ends it (a size change's restore, the start of another document). */
  const restorePosition = (
    targets: ReadonlyArray<{ pane: Pane; pos: Place }>,
    o: { follow?: boolean; settle?: boolean; resumeSync?: boolean; yields?: boolean } = {},
  ): void => {
    const apply = (t: { pane: Pane; pos: Place }): void => {
      panes[t.pane].scrollToLine(t.pos.line, t.pos.fraction);
      if (o.follow) sync.syncNow(t.pane);
    };
    cancelSettle();
    for (const t of targets) apply(t);
    if (o.settle && targets.length) {
      settleTarget = { panes: o.follow ? ['editor', 'preview'] : targets.map((t) => t.pane), pos: targets[0].pos };
    }
    syncResume = !!o.resumeSync;
    yields = !!o.yields;
    let passes = 0;
    const check = (): void => {
      modeSettleRaf = 0;
      for (const t of targets) {
        const got = panes[t.pane].topVisible();
        if (got.line !== t.pos.line || Math.abs(got.fraction - t.pos.fraction) > MODE_SETTLE_FRACTION) apply(t);
      }
      if (++passes < MODE_SETTLE_PASSES) {
        modeSettleRaf = requestAnimationFrame(check);
        return;
      }
      settleTarget = null;
      if (syncResume) resumeSyncWhenQuiet();
      else yields = false;
    };
    modeSettleRaf = requestAnimationFrame(check);
  };
  /** The reader's own input during a chain that gives way to it, in any mode: the chain ends (no pass pulls a pane back)
   *  and, in 分栏, scroll sync is back at once. A mode switch's chain goes on (input does not end its passes). */
  const onPaneInput = (): void => {
    if (yields) endSettle();
  };
  const onEditorInput = (): void => {
    if (opened) opened.moved = true;
    onPaneInput();
  };
  const onKeyInput = (e: KeyboardEvent): void => {
    if (MODIFIER_KEYS.has(e.key)) return;
    if (editorFocused()) onEditorInput(); else onPaneInput();
  };
  for (const ev of PANE_INPUT_EVENTS) {
    editor.view.scrollDOM.addEventListener(ev, onEditorInput, { passive: true, capture: true });
    preview.el.addEventListener(ev, onPaneInput, { passive: true, capture: true });
  }
  document.addEventListener('keydown', onKeyInput, true);
  unsub.push(installScrollKeys(preview.el, () => layout.getMode() === 'preview' && !overlayUp()));
  // A navigation (TOC, a link, the preview) positions both panes itself, as scroll sync's own follow chain is dropped
  // for it: no pass may pull a pane back, and sync is back at once (its navigation suppression covers the settling).
  unsub.push(bus.on('nav:gotoLine', (e) => {
    endSettle();
    if (opened) { opened.pos = { line: e.line, fraction: e.fraction ?? 0 }; opened.moved = false; }
  }));

  // CONTRACT §12.3, the one choke point of the reading typography: A− / A+, ⌘= / ⌘-, 设置 and another window's 设置 (a
  // storage event) all change the --mdr-content-* variables through these hooks. Neither pane notices a variable by
  // itself — CodeMirror keeps its measured line heights, the preview its height estimates, and the preview's em-based
  // margins defeat the browser's scroll anchoring (the reading line moved 1420 px for 16→22 px) — so the place read is
  // taken from the old layout before the write and put back once both panes have measured the new one. A burst (key
  // repeat, quick clicks) is captured at its first change and restored once, in the frame after it. Every pane on
  // screen keeps its own place: in 分栏 both, whichever one scroll sync follows (review fix round, lead: a size change
  // keeps what is on screen in both panes; re-syncing them moved the preview by however far the panes disagreed). What
  // the reader does right after the change wins over the restore (fix2 round): a caret move in the focused editor before
  // the burst frame that took the caret off the screen being restored keeps the editor where CodeMirror scrolled it, and
  // input during the chain ends it (yields).
  let typoFrame = 0;
  /** The burst being captured: its mode, each pane's place, and the editor's main selection head at the capture. */
  let typoBurst: { mode: Mode; at: Array<{ pane: Pane; pos: Place }>; head: number } | null = null;
  /** The focus is in the editor pane: its text, or one of its own panels (查找, 跳转到行) — not the preview, where an
   *  in-preview edit session's writes move the editor's head too. */
  const editorFocused = (): boolean => editor.hasFocus() || editor.view.dom.contains(document.activeElement);
  /** Burst frame, after CodeMirror's measure laid the new size out: would the editor's selection head be on screen with
   *  the editor put back on `cap`? The caret as drawn when CodeMirror has it rendered, else its whole line. */
  const headOnScreenAt = (cap: Place): boolean => {
    const v = editor.view;
    const height = v.scrollDOM.clientHeight;
    if (!(height > 0)) return false;
    const doc = v.state.doc;
    const capBlock = v.lineBlockAt(doc.line(Math.min(Math.max(1, Math.round(cap.line)), doc.lines)).from);
    const top = capBlock.top + Math.min(1, Math.max(0, cap.fraction)) * capBlock.height;
    const head = v.state.selection.main.head;
    const drawn = v.coordsAtPos(head);
    const docTop = drawn ? v.documentTop : 0;
    const at = drawn ? { top: drawn.top - docTop, bottom: drawn.bottom - docTop } : v.lineBlockAt(head);
    return at.top >= top - 1 && at.bottom <= top + height + 1;
  };
  typography.setHooks({
    before() {
      if (typoFrame) return;
      const mode = layout.getMode();
      // A hidden pane is left to the next mode switch.
      typoBurst = {
        mode,
        at: shownPanes(mode).map((pane) => ({ pane, pos: placeIn(pane) })),
        head: editor.view.state.selection.main.head,
      };
      // The burst frame restores the panes: an older chain must not pull one back meanwhile, nor resume scroll sync, nor a
      // change that is kept in its place.
      cancelSettle();
      changeShower.stop();
      (editor as DisposableEditorApi).beforeTypography();
      requestPreviewRelayout(preview);
      // Neither pane may follow the other's intermediate measures (nor, below, the restore of the other).
      if (mode === 'split') sync.setEnabled(false);
    },
    after() {
      (editor as DisposableEditorApi).afterTypography();
      if (typoFrame) return;
      // Requested after CodeMirror's measure and the preview's relayout frame, so it runs last in that frame.
      typoFrame = requestAnimationFrame(() => {
        typoFrame = 0;
        const b = typoBurst;
        typoBurst = null;
        const m = layout.getMode();
        // A mode switch in between has positioned the panes itself (and set scroll sync for its mode).
        const restore = !!b && b.mode === m;
        // The reader moved the caret in the editor since the capture (a caret key such as ⌘↓ or PageDown, find next,
        // typing) and the editor's capture would leave it off screen: CodeMirror has already scrolled the head into
        // view in the new layout, in the frame's measure that ran before this one. The editor stays there and, in 分栏,
        // the preview follows it instead of going back to its own capture. A caret that stays on the restored screen
        // (an arrow within the line, typing) is restored as before: the reading place and the caret both stay. Only
        // with the focus in the editor: an in-preview edit session's writes move the editor's head too, and there each
        // pane keeps its place (the preview the reader types in must not jump).
        const edCap = b && restore && m !== 'preview' ? b.at.find((t) => t.pane === 'editor') : undefined;
        if (b && edCap && editorFocused() && editor.view.state.selection.main.head !== b.head && !headOnScreenAt(edCap.pos)) {
          cancelSettle();   // a mode switch's chain started in between (分栏 → 编辑 → 分栏) would drag the panes back
          sync.setEnabled(syncOn());
          if (m === 'split') sync.syncNow('editor');
          return;
        }
        // In 分栏 sync stays off until both panes have settled on their own lines.
        sync.setEnabled(syncOn() && !restore);
        if (b && restore) restorePosition(b.at, { resumeSync: m === 'split', yields: true });
      });
    },
  });

  const applyMode = (m: Mode, initial: boolean): void => {
    const prev = layout.getMode();
    if (!initial && prev === m) return;
    if (!initial) previewEdit.commit();
    // Capture the reading position BEFORE any pane is hidden: a display:none scroller reads scrollTop 0.
    const plan = initial ? null : planModeSwitch(prev, m);
    const pos = plan ? placeIn(plan.master) : null;
    // The preview shows the document before still: what it is given now is for the new structure.
    if (pos && m !== 'edit' && shownVersion < loadedVersion) opened = { version: loadedVersion, pos, moved: m === 'split' };
    layout.setMode(m);
    editor.setVisible(m !== 'preview');
    preview.setVisible(m !== 'edit');
    sync.setEnabled(syncOn());
    // Focus before positioning: the focusin elects the editor as scroll master; positioning below
    // re-elects the follower explicitly through syncNow. Never behind an overlay: runShellCommand closes 设置 and the
    // palette first, and changes no mode under a question.
    if (!initial && m !== 'preview' && !overlayUp()) editor.focus();
    // That focus() is ours, not the user's: its `focusin` just made the editor drop the preview's
    // mirror. Put the remembered focus line back so both panes keep tinting the same line (CONTRACT §9).
    if (!initial) focusLine.reassert();
    if (plan && pos) restorePosition([{ pane: plan.follower, pos }], { follow: m === 'split', settle: true });
    // CONTRACT §12.11: whether an editor command may act depends on the mode — the toolbar's buttons, the palette (when
    // open) and the keys read it again, now (a session's end waiting to be shown is shown with it).
    cancelSessionEndRefresh();
    registry.changed();
    toolbar.setMode(m);
    statusbar.setMode(m);
    bus.emit('mode:changed', m);
    writeLocal(LS_MODE, m);
  };
  const setMode = (m: Mode): void => applyMode(m, false);
  const nextMode = (): Mode => MODES[(MODES.indexOf(layout.getMode()) + 1) % MODES.length];
  const cycleMode = (): void => setMode(nextMode());

  const narrowMq: MediaQueryList | null = typeof matchMedia === 'function' ? matchMedia(NARROW_QUERY) : null;
  const tocVis = createTocVisibility({
    isNarrow: () => !!narrowMq?.matches,
    apply: (shown) => {
      layout.setTocVisible(shown);
      toc.setVisible(shown);
      toolbar.setTocVisible(shown);
    },
    persist: (on) => writeLocal(LS_TOC, on ? 'open' : 'closed'),
  });
  const onNarrowChange = (): void => tocVis.breakpointChanged();
  narrowMq?.addEventListener('change', onNarrowChange);
  // Overlay dismissal. Both listeners are cheap no-ops while the overlay is closed.
  const onDocKeydown = (e: KeyboardEvent): void => {
    // Not an input method's Escape, which drops the letters being composed wherever they are typed (229 alone: Safari).
    if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) tocVis.closeOverlay();
  };
  const onDocPointerDown = (e: Event): void => {
    if (!tocVis.overlayOpen()) return;
    const t = e.target as Node | null;
    // The toolbar is excluded so a pointerdown on 显示/隐藏目录 does not close the panel a moment
    // before its own click would toggle it back open.
    if (t && (els.toc.contains(t) || els.toolbar.contains(t))) return;
    tocVis.closeOverlay();
  };
  document.addEventListener('keydown', onDocKeydown);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  /** 跟随系统 → 浅色/深色 → 跟随系统 (see `nextThemePref`). */
  const themeLabel = (p: ThemePref): string => (p === 'system' ? '跟随系统' : p === 'dark' ? '深色' : '浅色');
  const systemTheme = (): ResolvedTheme =>
    typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const toggleTheme = (): void => {
    const next = nextThemePref(theme.get(), theme.resolved(), systemTheme());
    theme.set(next);
    toast({ text: `${T.toggleTheme}：${themeLabel(next)}`, timeoutMs: 1600 });
  };

  // ---- open / draft / save flows
  // R1 (CONTRACT §11): ONE modal question at a time, and no request is dropped. Every operation that
  // replaces the document (新建, 打开…, a recent entry, a drop, a document the OS sends) runs through
  // `docGuard.run`, one after another; each asks 取消 / 丢弃 only if the document it finds is dirty. The
  // gate is shared with the desktop close question (native.ts): neither stacks on the other. A second
  // open used to be refused while the question was up — and the double-clicked file vanished (F4).
  const questions = createQuestionGate();
  const docGuard = createDocumentGuard({
    gate: questions,
    isDirty: () => {
      previewEdit.commit();
      return isDirty();
    },
    ask: () => confirmDialog(els.overlay, { text: T.discardChanges, ok: T.discard, danger: true }),
  });
  /** R7 (a), (b): while the open document has unsaved changes and a save of it (this epoch, R6) is in flight, waits
   *  for that save to settle — at most `boundMs`, and never past the save's own `waitEnd`, so a save that never
   *  settles holds back only the first replacement. True when such a save wrote meanwhile. */
  const ownSaveSettled = async (boundMs: number = SAVE_WAIT.ms): Promise<boolean> => {
    const end = Date.now() + boundMs;
    let wrote = false;
    let hint = 0;
    let hideHint = (): void => {};
    for (;;) {
      const now = Date.now();
      const mine = isDirty() ? [...pendingSaves].filter((s) => s.epoch === docEpoch && (!s.waitEnd || s.waitEnd > now)) : [];
      if (!mine.length || now >= end) {
        clearTimeout(hint);
        hideHint();
        return wrote;
      }
      if (!hint) hint = window.setTimeout(() => { hideHint = toasts.show({ text: SAVE_WAIT_HINT, timeoutMs: 0 }); }, SAVE_WAIT_HINT_MS);
      for (const s of mine) if (!s.waitEnd) s.waitEnd = now + SAVE_WAIT.ms;
      let timer = 0;
      await Promise.race([
        ...mine.map((s) => s.done),
        new Promise<void>((resolve) => { timer = window.setTimeout(resolve, Math.min(end, ...mine.map((s) => s.waitEnd)) - now); }),
      ]);
      clearTimeout(timer);
      for (const s of mine) if (s.wrote && !pendingSaves.has(s)) wrote = true;
    }
  };
  const confirmDiscard = async (boundMs?: number): Promise<boolean> => {
    await ownSaveSettled(boundMs);
    return docGuard.confirmDiscard();
  };
  /** R7 (a): the web's 打开… and recent entries need the user's gesture after the wait. */
  const gestureBound = (): number => (native ? SAVE_WAIT.ms : Math.min(SAVE_WAIT.ms, SAVE_WAIT.gestureMs));

  // R2: 不保存 / 丢弃 mean discard — the thrown-away document's draft must not come back as
  // 「发现未保存的草稿，是否恢复？」. `openFile` deletes the draft of a dirty document it replaces; the
  // desktop close flow (不保存) calls `discardDraftForClose`, after which nothing writes a draft for the
  // dying page (visibilitychange → flush would otherwise re-create it) until the user edits again.
  let draftsSuspended = false;
  /** R4: deletes the stored draft of `docId` only if this tab wrote it: the last write the worker
   *  confirmed (`ownDraft`), or a record holding exactly `text` — the text being thrown away, written by a
   *  write whose confirmation is still on its way. A draft another tab (same untitled key, same file)
   *  wrote since is left alone (G30). */
  const sameDraft = (d: DraftRecord, s: { docId: string; version: number; at: number } | null): boolean =>
    s !== null && d.docId === s.docId && d.version === s.version && d.at === s.at;
  const delDraftIf = async (docId: string, owned: (d: DraftRecord) => boolean): Promise<void> => {
    const d = await drafts.get(docId);
    if (d && owned(d)) await drafts.del(docId);
  };
  const delOwnDraft = (docId: string, text: string): Promise<void> =>
    delDraftIf(docId, (d) => sameDraft(d, ownDraft) || d.text === text);
  /** R5: while a recovery offer is unanswered, text that is back to the loaded (or saved) text writes no
   *  draft — the stored record is the offered one and must stay — and taking typing back deletes only a
   *  draft this tab wrote (the worker's clear() checks its own stamp). Runs before the edit is posted, so
   *  the worker's debounce never fires for that text; any other text re-enables the writes as before. */
  const r5Check = (): void => {
    const back = r5 !== null && r5.docId === file.docId && editor.view.state.doc.length === r5.base.length && editor.getText() === r5.base;
    if (back) {
      if (!r5Paused) w.draft('clear');
      r5Paused = true;
      w.draft('disable');
    } else if (r5Paused) {
      r5Paused = false;
      w.draft('enable');
    }
  };
  /** R5: the offer was answered (or its document left): drafts are written as R4 says again. */
  const endR5 = (): void => {
    r5 = null;
    if (!r5Paused) return;
    r5Paused = false;
    if (!draftsSuspended) w.draft('enable');
  };
  /** R7 (c): the saves of `docId` still in flight. */
  const savesOf = (docId: string): PendingSave[] => [...pendingSaves].filter((s) => s.docId === docId);
  /** R7 (c): `docId` is thrown away (丢弃, 不保存) while saves of it are in flight: its draft is not deleted now. The
   *  text thrown away is written as its draft (this thread: the worker has moved on), and only when every one of
   *  those saves wrote is that draft — or the one this tab wrote before — deleted, as R2 says; a failed save or one
   *  that never settles leaves it, so the text can be recovered. */
  const keepDraftWhileSaving = async (docId: string, text: string, version: number, saves: PendingSave[], untilSettled = false): Promise<void> => {
    const before = ownDraft && ownDraft.docId === docId ? ownDraft : null;
    const kept: DraftRecord = { docId, version, text, at: Date.now() };
    const put = putDraft(kept);
    const settled = Promise.all([put, ...saves.map((s) => s.done)]).then(([, ...wrote]) =>
      wrote.every(Boolean) ? delDraftIf(docId, (d) => sameDraft(d, kept) || sameDraft(d, before) || d.text === text) : undefined,
    );
    await (untilSettled ? settled : put);
  };
  const discardDraftForClose = async (): Promise<void> => {
    draftsSuspended = true;
    w.draft('disable');
    const saving = savesOf(file.docId);
    if (saving.length) return keepDraftWhileSaving(file.docId, editor.getText(), editor.version, saving, true);
    w.draft('clear');
    await delOwnDraft(file.docId, editor.getText());
  };

  /** The draft's text as ONE undoable step (R4): Cmd-Z brings back what the editor held. Only the
   *  differing middle is replaced, isolated in the history so neither earlier nor later typing joins it. */
  const replaceTextUndoable = (text: string): void => {
    const view = editor.view;
    const old = view.state.doc.toString();
    const next = text.replace(/\r\n?/g, '\n');
    const max = Math.min(old.length, next.length);
    let pre = 0;
    while (pre < max && old.charCodeAt(pre) === next.charCodeAt(pre)) pre++;
    let suf = 0;
    while (suf < max - pre && old.charCodeAt(old.length - 1 - suf) === next.charCodeAt(next.length - 1 - suf)) suf++;
    if (pre === old.length && pre === next.length) return;
    view.dispatch({
      changes: { from: pre, to: old.length - suf, insert: next.slice(pre, next.length - suf) },
      userEvent: 'input.replace.draft',
      annotations: isolateHistory.of('full'),
    });
  };

  /** `offeredAt`: the editor version when the offer appeared. Text changed since is the user's newer
   *  work: 恢复 asks first (through the shared question gate) and replaces it as one undoable step (R4). */
  const restoreDraft = (d: DraftRecord, offeredAt: number): Promise<void> =>
    docGuard.run(async () => {
      // R7 (a): a save of this document in flight is waited for first; one that wrote and left it clean leaves
      // nothing for the question below to protect.
      const saved = await ownSaveSettled();
      // A draft belongs to one document. The toast is dropped when another document opens, so this is
      // only reachable in a race — say so instead of leaving a 恢复 button that silently does nothing.
      if (d.docId !== file.docId) {
        toast({ text: DRAFT_OTHER_DOC, kind: 'error' });
        return;
      }
      previewEdit.commit();
      const changed = editor.version !== offeredAt;
      if (changed && !(saved && !isDirty())) {
        const yes = await questions.ask(() => confirmDialog(els.overlay, { text: DRAFT_RESTORE_OVER, ok: T.restore, danger: true }));
        // 取消 keeps the offer: the stored record may already hold the newer text, so this one is the
        // only copy of the crash draft.
        if (!yes) {
          if (d.docId === file.docId) offerDraft(d, offeredAt);
          return;
        }
        if (d.docId !== file.docId) {
          toast({ text: DRAFT_OTHER_DOC, kind: 'error' });
          return;
        }
        previewEdit.commit();
      }
      endR5();
      docEpoch++;
      replaceTextUndoable(d.text);
      draftBase = editor.version;
      // Unchanged since the offer: the stored record is this text. Otherwise the worker's next write
      // (the restore is an edit) confirms it through onDraftSaved.
      if (!changed) draftVersion = editor.version;
      refreshStatus();
    });
  const offerDraft = (d: DraftRecord, offeredAt = editor.version): void => {
    draftOffer?.();
    // R5: a re-offer (取消 on the restore question) keeps the base of the first one.
    if (!r5 || r5.docId !== file.docId) r5 = { docId: file.docId, base: file.text.replace(/\r\n?/g, '\n') };
    const dismiss = toasts.show({
      text: T.draftFound,
      actions: [
        { label: T.restore, run: () => void restoreDraft(d, offeredAt) },
        // Only that record: a draft this tab wrote over it since (typing after the offer) stays.
        {
          label: T.discard,
          run: () => {
            if (r5?.docId === d.docId) endR5();
            void delDraftIf(d.docId, (s) => sameDraft(s, d));
          },
        },
      ],
    });
    docToasts.push({ docId: file.docId, dismiss });
    draftOffer = dismiss;
  };

  /** Who started a load (CONTRACT §12.6, fix round 4). 'reader': a drop, 打开…, 新建, a recent file of the toolbar's
   *  list, 重新载入 in the conflict toast, and the shell's open-file (Finder, 打开方式, 文件 → 打开最近, the Dock, the
   *  launch document). 'app', by itself: the R7 (a) re-read after its own save, the first document, the test hooks
   *  (__mdr.loadText / loadUrl, ?doc=). */
  type LoadBy = 'reader' | 'app';
  const questionUp = (): boolean => !!els.overlay.querySelector('.mdr-dialog');
  /** 设置, the command palette or a question is on screen: a load does not take the keyboard from it. */
  const overlayUp = (): boolean => settings.isOpen() || palette.isOpen() || questionUp();

  /** Where the caret is, by line and column, for a text that takes the place of this one. */
  const caretPlace = (): { line: number; col: number } => {
    const { doc, selection } = editor.view.state;
    const line = doc.lineAt(selection.main.head);
    return { line: line.number, col: selection.main.head - line.from };
  };
  /** Puts it there, or as near as the text allows. Nothing scrolls. */
  const putCaret = (c: { line: number; col: number }): void => {
    const { doc } = editor.view.state;
    const line = doc.line(Math.min(c.line, doc.lines));
    let col = Math.min(c.col, line.length);
    if (col > 0 && (line.text.charCodeAt(col) & 0xfc00) === 0xdc00) col--;   // (not between the two halves of a character)
    editor.view.dispatch({ selection: { anchor: line.from + col } });
  };

  /** `decidedDuring` (R7 (c)): saves that were in flight when the replacement was decided without a question
   *  (重新载入); they count for the discarded draft as if still in flight. */
  const openFile = async (f: OpenedFile, by: LoadBy, decidedDuring: PendingSave[] = []): Promise<void> => {
    // §12.6: a load the reader started closes 设置 and the palette before the new document is shown. Its 保存 / 丢弃
    // question came first, above them (取消 never gets here: the overlay and its focus stay as they were); a read that
    // failed never gets here either. Each closes as it always does (pending fields of 设置 are applied, the focus goes
    // back where it was before it opened); the editor then takes the focus below, as for any load.
    if (by === 'reader') {
      if (palette.isOpen()) palette.close();
      settings.close();
    }
    performance.mark('mdr:open');
    // A different document: nothing is focused until the user interacts with it again.
    focusLine.reset();
    // A session left open across setDoc would write its block into the NEW document.
    previewEdit.commit();
    sessionInput = false;
    // Replacing a document that has unsaved changes is a discard (the guard asked, or the user chose
    // 重新载入): its draft goes too (R2). The worker deletes it under the OLD docId — `clear` is posted
    // before setDoc — and so does this thread, awaited below before the new document's draft is read
    // (新建 after 丢弃 reads the same untitled key). A clean document keeps its draft: an unanswered
    // restore offer from a crash is still the user's.
    const discardedId = isDirty() ? file.docId : null;
    const discardedText = discardedId !== null ? editor.getText() : '';
    // R7 (c): while a save of the discarded document is in flight its draft stays (keepDraftWhileSaving below).
    const discardedSaves = discardedId !== null ? [...new Set([...savesOf(discardedId), ...decidedDuring.filter((s) => s.docId === discardedId)])] : [];
    const discardedVersion = editor.version;
    if (discardedId !== null && !discardedSaves.length) w.draft('clear');
    if (draftsSuspended) draftsSuspended = false;
    // R5: another document: its own offer (if any) starts afresh; `enable` below resumes the writes.
    r5 = null;
    r5Paused = false;
    // Another document begins at its start. The one that is open already (重新载入, the read after its own save) goes on
    // at the line being read, and the caret where it was: what is typed next goes there, not to the top of the file, out
    // of sight. Left alone, the panes keep their scroll offsets, which are some other place in the new text: CodeMirror
    // takes its own for a line before it has measured one.
    const same = f.docId === file.docId && f.docId !== UNTITLED_ID;
    const places = shownPanes(layout.getMode()).map((pane) => ({ pane, pos: same ? placeIn(pane) : { line: 1, fraction: 0 } }));
    const editorMoves = editor.view.scrollDOM.scrollTop > 0 || !!settleTarget;
    const caret = same ? caretPlace() : null;
    const first = loadedVersion === 0;
    const v = loadedVersion = editor.setDoc(f.text);
    if (caret) putCaret(caret);
    if (!first) {
      endSettle();
      if (!same) typoBurst = null;   // a size change in this very frame: its place is one of the old document
      opened = null;
      for (const t of places) {
        // (the preview even when it is at the top: it keeps to the line it was last sent to for a moment, which a short
        // text could not show, and would go there in this one)
        if (t.pane === 'preview') opened = { version: v, pos: t.pos, moved: false };
        else if (editorMoves) restorePosition([t], { settle: true, yields: !same });   // (⌘↓ at once: stays at the end)
      }
      sync.setEnabled(syncOn());
    }
    file = f;
    docEpoch++;
    // R7 (a): opened while a save of this very file is still in flight (its wait ran out): once that save wrote,
    // the file is read again unless it was changed meanwhile, so what the disk no longer holds is not shown as saved.
    const writing = f.path || f.handle ? savesOf(f.docId) : [];
    if (writing.length) {
      const epochAtOpen = docEpoch;
      void Promise.all(writing.map((s) => s.done)).then((wrote) => {
        if (!wrote.some(Boolean)) return;
        void docGuard.run(async () => {
          // (not while a preview session is open: its keystrokes may not be in CodeMirror yet)
          if (docEpoch !== epochAtOpen || editor.version !== v || previewEdit.sessionActive()) return;
          try {
            await openFile(await readAgain(f, f.docId), 'app');
          } catch {
            /* the file stays as it was read */
          }
        });
      });
    }
    dropDocToasts(f.docId);
    // G34: this file opened — an earlier failure to open it is no longer true.
    if (f.path) toasts.clearFailure(f.path);
    toasts.clearFailure(nameKey(f.name));
    toasts.clearFailure('picker');
    remoteBlockedShown = false;
    noteFileEncoding(f);
    savedVersion = v;
    draftVersion = -1;
    draftBase = v;
    workerIdle = false;
    w.setDoc(f.docId, v, f.text);
    w.draft('enable');
    bus.emit('doc:loaded', { docId: f.docId, name: f.name });
    refreshStatus();
    // The block of the session an overlay's opening ended was the replaced document's: a menu command after an app's
    // load under the overlay runs at CodeMirror's caret (runShellCommand).
    settingsSession = paletteSession = null;
    // The editor takes the keyboard, except in 预览 (hidden) and while 设置, the palette or a question is on screen: only
    // a load the app started by itself gets here with one up (the R7 (a) re-read runs while the reader is in any of them).
    if (layout.getMode() !== 'preview' && !overlayUp()) editor.focus();
    noteOpened(f);
    if (f.handle || f.path) void recent.push({ docId: f.docId, name: f.name, handle: f.handle, path: f.path, openedAt: Date.now() });
    addNativeRecent(f.path);
    if (discardedId !== null) {
      if (discardedSaves.length) await keepDraftWhileSaving(discardedId, discardedText, discardedVersion, discardedSaves);
      else await delOwnDraft(discardedId, discardedText);
    }
    const draft = await drafts.get(f.docId);
    if (!draft || file.docId !== f.docId || draft.at <= f.lastModified || draft.text === f.text) return;
    // The empty scratch buffer is opened before the shell can deliver the document the user
    // double-clicked: its leftover draft must not pop a restore offer over that document. Waiting is
    // deliberately NOT awaited here — createApp subscribes to the bridge as soon as this promise
    // resolves, and a menu command that arrives before that subscription is lost.
    if (f.docId === UNTITLED_ID && launchPending) {
      void launchSettled.then(() => {
        if (file.docId === f.docId) offerDraft(draft);
      });
      return;
    }
    offerDraft(draft);
  };

  /** R7 (a): `f` was read while a write could still be on its way to it (`writesAtRead`: the count when the read
   *  began). When a write settled since and `f` is the open document's own file, it is read again, so it shows what
   *  was saved. */
  const readAfterSave = async (f: OpenedFile, writesAtRead: number): Promise<OpenedFile> => {
    if (writes === writesAtRead) return f;
    let same = false;
    if (f.path || file.path) same = !!f.path && f.path === file.path;
    else if (f.handle && file.handle) {
      try {
        same = await f.handle.isSameEntry(file.handle);
      } catch {
        same = false;
      }
    }
    return same ? readAgain(f, file.docId) : f;
  };
  /** Reads the file `f` came from once more (a file without a path or handle cannot be: `f` itself). */
  const readAgain = async (f: OpenedFile, docId: string): Promise<OpenedFile> => {
    if (native && f.path) return readNativePath(f.path, native);
    return f.handle ? files.openHandle(f.handle, docId) : f;
  };

  /** 打开… commands that have not come to an end: their panel is up, or the file is on its way in. */
  let opening = 0;
  /** 打开…: the question first (in the guard), then the panel OUTSIDE the guard — an open panel can stay
   *  up indefinitely and must not hold back a document the OS sends meanwhile — then the load, guarded
   *  again. That last step asks once more only if the document changed while the panel was up: the
   *  user's 丢弃 was about the document they saw. */
  const openViaPicker = async (): Promise<void> => {
    opening++;
    await pickAndOpen().finally(() => { opening--; });
  };
  const pickAndOpen = async (): Promise<void> => {
    const asked = await docGuard.run(async () => ((await confirmDiscard(gestureBound())) ? { doc: file, version: editor.version } : null));
    if (!asked) return;
    const writesAtPanel = writes;
    let f: OpenedFile | null;
    try {
      f = await files.open();
    } catch (err) {
      // G33: on the web this is the panel itself refusing (already open, no user activation).
      openFailed('picker', openFailureToast(err, { name: '', desktop: !!native, picker: true }));
      return;
    }
    if (!f) return;
    const picked = f;
    await docGuard.run(async () => {
      const unchanged = file === asked.doc && editor.version === asked.version;
      if (!unchanged && !(await confirmDiscard())) return;
      try {
        await openFile(await readAfterSave(picked, writesAtPanel), 'reader');
      } catch (err) {
        openFailed(picked.path ?? nameKey(picked.name), openFailureToast(err, { name: picked.name, desktop: !!native }));
      }
    });
  };

  /** Open an absolute path: the OS `open-file` event and desktop recent entries (CONTRACT §10). */
  const nativeOpener = createNativeOpener({
    confirmDiscard,
    readPath: (p) => readNativePath(p, native),
    // Every path here is one the reader opened: Finder, 打开方式, 文件 → 打开最近, the Dock, the launch document, the
    // toolbar's recent list.
    load: (f) => openFile(f, 'reader'),
    forgetRecent: async (path, docId) => {
      const id = docId ?? (await recent.findByPath(path))?.docId;
      if (!id) return false;
      await recent.remove(id);
      return true;
    },
    toast,
    fail: openFailed,
  });
  const openNativePath = (path: string, docId?: string): Promise<void> => docGuard.run(() => nativeOpener(path, docId));

  const openRecent = async (e: RecentEntry): Promise<void> => {
    if (native && e.path) return openNativePath(e.path, e.docId);
    const h = e.handle;
    if (!h) return;
    return docGuard.run(async () => {
      if (!(await confirmDiscard(gestureBound()))) return;
      try {
        await openFile(await files.openHandle(h, e.docId), 'reader');
      } catch (err) {
        const missing = err instanceof DOMException && err.name === 'NotFoundError';
        if (missing) await recent.remove(e.docId);
        openFailed(e.path ?? nameKey(e.name), openFailureToast(err, { name: e.name, desktop: !!native, forgotRecent: missing }));
      }
    });
  };

  const newFile = (): Promise<void> =>
    docGuard.run(async () => {
      if (!(await confirmDiscard())) return;
      await openFile(files.newFile(), 'reader');
    });

  /** The shell decodes a file with its real encoding (GBK, Big5, UTF-16 …) and writes it back the
   *  same way; say so once, so 「为什么文件还是 GBK」 never becomes a surprise. A file that looks like another encoding
   *  than the one it was read in, and on the web a file whose bytes were lost, get a warning instead. */
  const noteFileEncoding = (f: OpenedFile): void => {
    if (lostBytes(f)) showDocToast({ text: NOT_UTF8_TOAST, kind: 'error', timeoutMs: ENCODING_WARNING_MS });
    if (!native || !f.path) return;
    const enc = encodingOf(f.path);
    const other = suspectedEncodingOf(f.path);
    if (enc && other) showDocToast({ text: SUSPECT_ENCODING_TOAST(enc, other), kind: 'error', timeoutMs: ENCODING_WARNING_MS });
    else if (isLegacyEncoding(enc)) showDocToast({ text: LEGACY_ENCODING_TOAST(enc!) });
  };

  /** Re-read the document from disk, discarding what is in the editor. Only reachable from an
   *  explicit 重新载入 button, so it does NOT ask the dirty guard again. */
  const reloadFromDisk = (path: string): Promise<void> =>
    docGuard.run(async () => {
      // R7 (a): the file is read after a save of it in flight (覆盖保存) has settled; (c): the click was a discard
      // decided during that save, so a failed one leaves the draft.
      const during = savesOf(file.docId);
      await ownSaveSettled();
      try {
        await openFile(await readNativePath(path, native), 'reader', during);
      } catch (err) {
        openFailed(path, openFailureToast(err, { name: file.name, desktop: !!native }));
      }
    });

  /** Another program wrote to the file after MDReader opened it. The shell refused the write and
   *  remembered the new mtime, so 覆盖保存 is literally "ask once more" and then goes through. */
  const offerConflict = (): void => {
    const path = file.path;
    showDocToast({
      text: `${CONFLICT_TOAST}：${file.name}`,
      kind: 'error',
      actions: [
        { label: OVERWRITE_LABEL, run: () => { void save(false); } },
        ...(path ? [{ label: RELOAD_LABEL, run: () => { void reloadFromDisk(path); } }] : []),
        { label: SAVE_AS_LABEL, run: () => { void save(true); } },
      ],
    });
  };

  /** Resolves true when the document is on disk afterwards (the desktop close guard needs to know). R7: noted in
   *  `pendingSaves` while it is in flight; its `done` settles after the save has applied its result. */
  const save = (as: boolean): Promise<boolean> => {
    const ps: PendingSave = { epoch: docEpoch, docId: file.docId, wrote: false, done: Promise.resolve(false), waitEnd: 0 };
    const p = saveNow(as, ps);
    pendingSaves.add(ps);
    ps.done = p.then(() => ps.wrote, () => false).then((wrote) => {
      pendingSaves.delete(ps);
      if (wrote) writes++;
      return wrote;
    });
    return p;
  };
  const saveNow = async (as: boolean, ps: PendingSave): Promise<boolean> => {
    // ⌘S while typing in the preview: the last keystrokes may still be waiting for their frame. Flush them
    // into CodeMirror but keep the session (and the caret) so typing continues right after saving.
    previewEdit.flush();
    const text = editor.getText();
    const version = editor.version;
    // R6 (J4): which document this save is for, taken before the first await.
    const epoch = docEpoch;
    const savingName = file.name;
    const r = as ? await files.saveAs(text, file.name) : await files.save(file, text);
    ps.wrote = r.ok;
    if (epoch !== docEpoch) {
      // Another document (or a restored draft) replaced the one saved: the bytes written stay, and
      // nothing of the open document changes — not its file, saved version, title, draft or recent
      // entry. Only a toast that names the saved file. False: the OPEN document was not saved.
      noteOpened(file); // the native service noted the saved file's folder for 另存为
      if (r.ok) toast({ text: files.canSaveInPlace ? `${T.saved_ok}：${r.file.name}` : `已下载 ${r.file.name}` });
      else {
        const why =
          saveProblem(r) === 'conflict' ? CONFLICT_TOAST
          : r.reason === 'permission' ? T.needReauth
          : r.reason === 'error' ? r.message ?? ''
          : null; // cancelled: nothing to say
        if (why !== null) toast({ text: `${T.saveFailed}：${savingName}：${why}`, kind: 'error' });
      }
      return false;
    }
    if (!r.ok) {
      const problem = saveProblem(r);
      if (problem === 'conflict') offerConflict();
      else if (problem === 'encoding') {
        // The document now holds a character the file's own encoding cannot represent: the only
        // lossless way out is a new UTF-8 file.
        showDocToast({
          text: `${T.saveFailed}：${r.message ?? ''}`,
          kind: 'error',
          actions: [{ label: SAVE_AS_LABEL, run: () => { void save(true); } }],
        });
      } else if (r.reason === 'permission') toast({ text: `${T.saveFailed}：${T.needReauth}`, kind: 'error' });
      else if (r.reason === 'error') toast({ text: `${T.saveFailed}：${r.message ?? ''}`, kind: 'error' });
      return false;
    }
    const prevDocId = file.docId;
    file = r.file;
    savedVersion = version;
    draftVersion = -1;
    draftBase = version;
    // Text typed while the save was in flight is not on disk: its (pending) draft stays. The old
    // document's draft goes only when the saved text is still the document's text, or when the
    // document moves to a new docId (its draft is re-written there below).
    const savedCurrent = editor.version === version;
    // R5: an unanswered offer now guards against the saved text; a new docId leaves the offer behind.
    if (r5) {
      if (file.docId !== prevDocId) endR5();
      else r5.base = text;
    }
    if (savedCurrent || file.docId !== prevDocId) {
      w.draft('clear');
      void delOwnDraft(prevDocId, text);
    }
    if (file.docId !== prevDocId) {
      // The worker keys drafts by docId: re-seed it under the new identity.
      // Not a legacy id: that is only a name, and another tab's document of the same name may own the draft.
      if (file.source !== 'legacy') void drafts.del(file.docId);
      w.setDoc(file.docId, editor.version, editor.getText());
      if (!draftsSuspended) {
        w.draft('enable');
        if (!savedCurrent) w.draft('flush');
      }
    }
    if (file.handle || file.path) void recent.push({ docId: file.docId, name: file.name, handle: file.handle, path: file.path, openedAt: Date.now() });
    if (file.docId !== prevDocId) addNativeRecent(file.path);
    refreshStatus();
    toast({ text: files.canSaveInPlace ? T.saved_ok : `已下载 ${file.name}` });
    return true;
  };

  const exportHtml = async (): Promise<void> => {
    previewEdit.commit();
    try {
      const html = await w.exportHtml();
      const css = await loadExportCss(hasMath(html));
      const base = file.name.replace(/\.(md|markdown|txt)$/i, '') || 'document';
      downloadText(`${base}.html`, buildExportDocument({ title: base, html, css, theme: theme.resolved() }), 'text/html');
    } catch (err) {
      toast({ text: `${T.fileExportHtml}失败：${errorMessage(err)}`, kind: 'error' });
    }
  };

  /** The `section.md-block` of the preview that `el` is or sits in, whether or not it is still in the document: the block of
   *  a preview-edit session that the opening of 设置 or the palette ended (re-rendered while the overlay was open, it has
   *  left the document: `closest` still finds it there, preview.blockOfElement does not). Null for anything else. */
  const previewBlockOf = (el: Element | null): HTMLElement | null => {
    const block = el?.closest?.<HTMLElement>('section.md-block') ?? null;
    return block && (!block.isConnected || els.preview.contains(block)) ? block : null;
  };
  /** That block's source lines: its own while the preview still shows it, else those of the block the preview now shows
   *  under its data-id (re-rendered meanwhile); null when it shows none. */
  const blockInfoOf = (block: HTMLElement): BlockInfo | null => {
    const info = preview.blockOfElement(block);
    if (info) return info;
    const now = block.dataset.id ? preview.elementOfBlock(Number(block.dataset.id)) : null;
    return now && now !== block ? preview.blockOfElement(now) : null;
  };
  /** §11's placement for an editor command that leaves a preview-edit session for the editor (routeToSession, and after an
   *  overlay ended the session, CONTRACT §12.6): CodeMirror's caret to the start of the block's first line (clamped to the
   *  last line) unless its head is in the block's lines already. Selection only, no scrollIntoView: nothing scrolls. */
  const caretIntoBlock = (info: BlockInfo): void => {
    const { state } = editor.view;
    const line = state.doc.lineAt(state.selection.main.head).number;
    if (line < info.startLine || line >= info.startLine + info.lineCount) {
      editor.view.dispatch({ selection: { anchor: state.doc.line(Math.min(info.startLine, state.doc.lines)).from } });
    }
  };
  /** The block of the preview-edit session that the opening of 设置 / the palette ended (previewBlockOf the element focused
   *  then), recorded as the overlay opens — view.settings before its commit, view.palette before palette.open() — and
   *  only when a session was live at that moment: a link or task box focused in the preview without a session is not
   *  one. An open overlay keeps its record; the next open replaces it. An editor command after the overlay acts on that
   *  block: chosen in the palette (overlayFocusFallback) or in the native menu while the overlay is open
   *  (runShellCommand, which uses it once). */
  let settingsSession: HTMLElement | null = null;
  let paletteSession: HTMLElement | null = null;
  /** The element focused as 设置 or the palette opens. In the link box of a session (⌘K, inlineEdit.ts), which sits beside
   *  the session's block and goes away with the session, the block takes the focus first: the overlay then opens, records
   *  and closes as from the block. */
  const focusBeforeOverlay = (): Element | null => {
    if (document.activeElement?.closest('.mdr-preview__link-input')) editingBlock()?.focus({ preventScroll: true });
    return document.activeElement;
  };

  /** Where the keyboard goes when 设置 or the command palette closes and the element focused before it opened cannot take
   *  it back (CONTRACT §12.6 (c); both refocus a focusable one themselves and leave a <body> focus on <body>). Mostly that
   *  is the block of a preview-edit session the opening ended: still in the document but no longer editable, or
   *  re-rendered meanwhile. For any element in a block of the preview, in the document or not, the focus stays on
   *  <body>, whether or not the session typed — nothing is selected and nothing scrolls; Space pages the preview and a
   *  typed letter does nothing until the reader clicks the paragraph again. CodeMirror's caret is not the reader's place
   *  there: a session that wrote leaves it at the end of the written block (in a long list a hundred lines below the
   *  edit, both panes jumping there with the next key), one that wrote nothing leaves it where it was (line 1 after
   *  opening a file, or by chance in that block). Any other element (one that left the document) gives the editor the
   *  keyboard at its own caret. `editorCommand` (an editor command chosen in the palette — 标题, 加粗, 查找 … — runs
   *  next): the editor takes the focus, and when the palette's opening ended that block's session (paletteSession) §11's
   *  placement comes first (caretIntoBlock; a block re-rendered meanwhile is looked up by its data-id, and the command
   *  runs at the caret as before when the preview no longer shows it), so the command acts on that block and not at an
   *  old caret off screen. 预览 hides the editor and runs no editor command (CONTRACT §12.11: the palette lists them
   *  dimmed and never runs one): nothing is focused and nothing moves. */
  const overlayFocusFallback = (prev: Element, editorCommand = false): void => {
    const hidden = layout.getMode() === 'preview';
    const block = previewBlockOf(prev);
    if (block) {
      if (!editorCommand || hidden) return;
      const info = block === paletteSession ? blockInfoOf(block) : null;
      if (info) caretIntoBlock(info);
    }
    if (!hidden) editor.focus();
  };
  setPaletteFocusFallback(palette, overlayFocusFallback);

  // ---- 设置 (⌘,, CONTRACT §12.6). Its DOM is built on every open: creating it here costs nothing at startup.
  const editSwitchListeners = new Set<(on: boolean) => void>();
  const settings = createSettingsPanel({
    overlay: els.overlay,
    theme,
    typography,
    // The controller ⌘⇧E drives, without its toast (the switch shows the state, and the panel raises none). An enable
    // that ends off (the editing code could not be loaded) announces nothing on the bus, so the switch is told the
    // true state after every outcome.
    previewEdit: {
      isOn: () => previewEdit.isOn(),
      set: (on) =>
        previewEdit.set(on, () => {
          const now = previewEdit.isOn();
          for (const fn of Array.from(editSwitchListeners)) fn(now);
        }),
      onChange: (fn) => {
        editSwitchListeners.add(fn);
        const off = bus.on('previewEdit:changed', fn);
        return () => {
          editSwitchListeners.delete(fn);
          off();
        };
      },
    },
    listFonts: native ? listLocalFonts : undefined,
    anchor: () => els.toolbar.getBoundingClientRect(),
    // 分栏: the panel hangs over the editor pane, so the rendered preview it changes stays in view.
    align: () => (layout.getMode() === 'split' ? { left: els.editor.getBoundingClientRect().left } : null),
    // The panel itself refocuses what had the focus before it opened and leaves a <body> focus on <body>, as the
    // palette does. Only when that element cannot take it back (it left the document, or it is the block of the
    // preview-edit session ⌘, committed) does this run, with that element.
    restoreFocus: (prev) => overlayFocusFallback(prev),
  });
  /** While 设置 or the palette is open: the block of the preview-edit session its opening ended, else null. */
  const overlaySessionBlock = (): HTMLElement | null =>
    settings.isOpen() ? settingsSession : palette.isOpen() ? paletteSession : null;

  // ---- global commands (editor-scope commands are registered by createEditor)
  const reg = (id: Parameters<CommandRegistry['get']>[0], title: string, shortcut: string | undefined, run: () => void | Promise<void>): void =>
    registry.register({ id, title, shortcut, scope: 'global', run });
  reg('file.new', T.fileNew, undefined, newFile);
  reg('file.open', T.fileOpen, 'Mod-o', openViaPicker);
  reg('file.save', files.canSaveInPlace ? T.fileSave : T.fileDownload, 'Mod-s', () => { void save(false); });
  reg('file.saveAs', T.fileSaveAs, 'Mod-Shift-s', () => { void save(true); });
  reg('file.exportHtml', T.fileExportHtml, undefined, exportHtml);
  reg('view.cycleMode', T.cycleMode, 'Mod-/', cycleMode);
  reg('view.mode.edit', T.modeEdit, undefined, () => setMode('edit'));
  reg('view.mode.split', T.modeSplit, undefined, () => setMode('split'));
  reg('view.mode.preview', T.modePreview, undefined, () => setMode('preview'));
  reg('view.toggleToc', T.toggleToc, 'Mod-Shift-o', () => tocVis.set(!tocVis.shown()));
  reg('view.toggleTheme', T.toggleTheme, 'Mod-Shift-l', toggleTheme);
  reg('view.palette', T.palette, 'Mod-Shift-p', () => {
    // Before the palette takes the focus, which ends a live session (an open palette keeps its record).
    if (!palette.isOpen()) {
      const focused = focusBeforeOverlay();
      paletteSession = previewEdit.sessionActive() ? previewBlockOf(focused) : null;
    }
    palette.open();
  });
  reg('view.mountAll', T.mountAll, undefined, () => preview.mountAll());
  reg('view.togglePreviewEdit', PREVIEW_EDIT_T.toggle, 'Mod-Shift-e', () => {
    // Rule L3: the toast says what is true once it is (on: when the editing code is installed); a failure has its own.
    previewEdit.toggle((r) => {
      if (r !== 'failed') toast({ text: r === 'on' ? PREVIEW_EDIT_T.on : PREVIEW_EDIT_T.off, timeoutMs: 1600 });
    });
  });
  reg('view.settings', TYPO_T.settings, 'Mod-,', () => {
    // From the native menu the palette may still be up, and the panel would open underneath it.
    if (palette.isOpen()) palette.close();
    // The panel takes the focus, and its 行高 / 字体 relayout the preview: a live session's text goes to the source first.
    // The commit takes the focus from the session's block (Chromium drops the focus of an element the moment it stops
    // being editable), so the panel is told where the keyboard was (settingsPanel.ts open(focusBefore)).
    const focused = focusBeforeOverlay();
    const live = previewEdit.sessionActive();
    previewEdit.commit();
    // An open panel keeps its first record and only takes the focus.
    if (!settings.isOpen()) settingsSession = live ? previewBlockOf(focused) : null;
    settings.open(focused);
  });
  // This window only (CONTRACT §12.2): the offset in sessionStorage; 设置 changes the size every new window starts with.
  reg('view.fontLarger', TYPO_T.larger, 'Mod-=', () => typography.step(1));
  reg('view.fontSmaller', TYPO_T.smaller, 'Mod--', () => typography.step(-1));
  // No shortcut: ⌘0 is 正文. The toolbar's number does the same.
  reg('view.fontReset', TYPO_T.reset, undefined, () => typography.resetWindow());
  /** An editor-scope command that arrived from outside the editor — a native menu item, its shortcut pressed while the
   *  focus is elsewhere (the preview, the TOC, the toolbar, <body>), a toolbar button during a session. Those commands
   *  live in CodeMirror's keymap and act on the view, so the editor is focused first. (Mod-f works this way: the
   *  preview evicts far-away blocks, so the browser's find would miss most of the document — SPEC §13.)
   *  CONTRACT §12.11: in 预览 none of them acts (editorCommandHere; up to 0.3.0 it switched 预览 → 分栏 and acted
   *  there), except 加粗 / 斜体 / 行内代码 / 链接 during a preview-edit session, which go to the session. */
  const runEditorCommand = (id: CommandId): void => {
    if (!editorCommandHere(id)) return;
    if (previewEdit.sessionActive() && routeToSession(id)) return;
    editor.focus();
    registry.run(id);
  };
  const editingBlock = (): HTMLElement | null => els.preview.querySelector<HTMLElement>('section.md-block.is-editing');
  /** While a block is being edited in the preview (CONTRACT §11) an editor command that reached App — a
   *  native menu item, a toolbar button, its key pressed outside the contenteditable — must not yank the
   *  user into the editor mid-sentence. ⌘B / ⌘I / ⌘E / ⌘K are the session's own keys: hand it the same
   *  keydown (true = handled). Anything else (标题, 查找, 跳转到行 …) lives in the editor: commit the
   *  session, put CodeMirror's caret into the block that was being edited (unless it already is), and let
   *  the normal path run (false) — in 分栏 only: in 预览 such a command never gets here (CONTRACT §12.11). */
  let forwarding = false;
  const routeToSession = (id: CommandId): boolean => {
    const el = editingBlock();
    if (SESSION_FORMAT_COMMANDS.has(id)) {
      const shortcut = registry.get(id)?.shortcut;
      const active = document.activeElement;
      const target = active instanceof HTMLElement && els.preview.contains(active) ? active : el;
      // Guarded: the synthetic keydown bubbles through the window-level shortcut listener again, which
      // must not bounce it back here when the target is not recognised as an editable host.
      if (shortcut && target && !forwarding) {
        forwarding = true;
        try {
          target.dispatchEvent(shortcutKeyEvent(shortcut));
        } finally {
          forwarding = false;
        }
      }
      return true;
    }
    const info = el ? preview.blockOfElement(el) : null;
    previewEdit.commit();
    if (info) caretIntoBlock(info);
    return false;
  };
  setToolbarEditorRouter(toolbar, (id) => {
    if (!previewEdit.sessionActive()) return false;
    runEditorCommand(id);
    return true;
  });
  /** A command id from the native menu: editor-scope ones go through `runEditorCommand`. A menu click bypasses the
   *  panel's hold on the keyboard, so 设置 is closed first: the command acts on what is on screen, never behind the
   *  panel (设置… itself only focuses an open one). An editor command that arrives while 设置 or the palette is open
   *  after its opening ended a preview-edit session (settingsSession / paletteSession) acts on that session's block, as
   *  one chosen in the palette does (CONTRACT §12.6, fix round 3): §11's placement first (caretIntoBlock, the block
   *  looked up by its data-id when it was re-rendered meanwhile), as routeToSession places it for a live session. Before,
   *  the panel's close left the focus on <body>, runEditorCommand found no session, and the command ran at CodeMirror's
   *  old caret — line 1 after opening a file — scrolling both panes to the top. That is 分栏 and 编辑: an editor command
   *  that may not act now (预览, CONTRACT §12.11) does nothing at all — 设置 stays open, no record is used.
   *  What gives the editor the keyboard (such a command, 编辑, 分栏) closes the palette too: up to 0.3.2 it stayed open in
   *  front, and the Enter meant for it wrote a line into the document. While a question is up neither these nor 预览 do
   *  anything, nor does the palette open, which would run its commands behind the question (CONTRACT §12.14 (a)). */
  const runShellCommand = (id: CommandId): void => {
    const editorScope = registry.get(id)?.scope === 'editor';
    if (editorScope && !editorCommandHere(id)) return;
    const mode = id === 'view.cycleMode' ? nextMode() : MODES.find((m) => id === `view.mode.${m}`);
    if ((editorScope || mode || id === 'view.palette') && questionUp()) return;
    const ended = editorScope && !previewEdit.sessionActive() ? overlaySessionBlock() : null;
    if (id !== 'view.settings') settings.close();
    const fromPalette = (editorScope || (!!mode && mode !== 'preview')) && palette.isOpen();
    if (fromPalette) palette.close();
    if (!editorScope) {
      registry.run(id);
      if (fromPalette) editor.focus();   // (setMode does it too, but not for the mode that is on already)
      return;
    }
    if (ended) {
      // Once: the reader may move the caret before the next one.
      settingsSession = paletteSession = null;
      const info = blockInfoOf(ended);
      if (info) caretIntoBlock(info);
    }
    runEditorCommand(id);
  };
  /** CodeMirror's own history, for 编辑 → 撤销 / 重做 (electron/menu.mjs: Chromium's Redo command
   *  cannot reach it, so the menu items are ours). 设置 closes first, as for runShellCommand. In 预览 (CONTRACT §12.11,
   *  decided) the items do what ⌘Z / ⇧⌘Z do there (historyOutside: no switch to 分栏, no focus, the quiet route with
   *  预览可编辑 on); up to 0.3.0 they switched to 分栏 and focused the editor. */
  const runHistory = (cmd: typeof undo): void => {
    if (questionUp()) return;
    settings.close();
    // Inside a preview session the menu items do what ⌘Z / ⇧⌘Z do there (decision U1: the session flushes,
    // steps the source's history and shows the result): hand the session the same keydown, instead of
    // undoing CodeMirror underneath it.
    if (previewEdit.sessionActive()) {
      const el = editingBlock();
      const active = document.activeElement;
      const target = active instanceof HTMLElement && els.preview.contains(active) ? active : el;
      if (target) {
        target.dispatchEvent(shortcutKeyEvent(cmd === undo ? 'Mod-z' : 'Mod-Shift-z'));
        return;
      }
      previewEdit.commit();
    }
    if (layout.getMode() === 'preview') {
      historyOutside(cmd === redo);
      return;
    }
    editor.focus();
    cmd(editor.view);
  };
  /** Decision U2 as amended (CONTRACT §11, OFFD-1, RVS-3): ⌘Z / ⇧⌘Z pressed outside the editor and outside a session
   *  (the preview after Esc, the toolbar, the TOC, nothing focused) run CodeMirror's own undo / redo on the editor
   *  view — what 0.1.1 reached through the browser's undo stack: the editor scrolls to its caret, and the cursor
   *  notification is announced as editor typing, so the focus line moves and (through the mark, which only a step
   *  that changed the document sets) the preview follows although the editor has no focus. No mode switch, no
   *  focus change. A session that is still live while the focus is elsewhere is committed first.
   *  Narrowed to the switch OFF (Checkpoint-D decisions): with 预览可编辑 on, the experimental feature keeps its quiet
   *  route (source.history: the place rule, no scroll, no mark) — CodeMirror's undo would put the caret where it stood
   *  before a session and throw both panes there. */
  const historyOutside = (redoIt: boolean): void => {
    previewEdit.commit();
    const before = editor.view.state.doc;
    // Where the step changed the document, in the new one: scroll sync is off in 预览, so it is shown there by showStep
    // (up to 0.3.2 an undo of something off screen looked like a dead key).
    const steps: Change[] = [];
    const off = editor.onChanges((_version, changes) => {
      const doc = editor.view.state.doc;
      const place = (pos: number): SourcePlace => {
        const l = doc.lineAt(pos);
        return { line: l.number, at: l.length ? (pos - l.from) / l.length : 0 };
      };
      let shift = 0;
      for (const c of changes) {
        const from = c.from + shift;
        steps.push({ from: place(from), to: place(from + Math.max(0, c.insert.length - 1)) });
        shift += c.insert.length - (c.to - c.from);
      }
    });
    try {
      if (previewEdit.isOn()) source.history?.(redoIt);
      else {
        (redoIt ? redo : undo)(editor.view);
        if (editor.view.state.doc !== before) historySteps.note();
      }
    } finally {
      off();
    }
    if (steps.length && layout.getMode() === 'preview') stepToShow = { version: editor.version, changes: steps };
  };
  /** Low finding: the editor-only shortcuts (标题 ⌘1–⌘6, 正文 ⌘0, 任务 ⌘⇧X, 查找 ⌘F, 跳转到行) pressed inside a
   *  preview session were silent no-ops. They stay editor-only — a session does not implement them — but
   *  now say so: a short toast naming the command and how to get it — in 分栏: Esc, then the key works on the source;
   *  in 预览, which runs no editor command (CONTRACT §12.11): switch to 编辑 or 分栏.
   *  ⌘B / ⌘I / ⌘E / ⌘K are the session's own keys and are left to it. */
  const editableCommand = (id: CommandId, el: Element): boolean => {
    if (!previewEdit.sessionActive() || !els.preview.contains(el) || SESSION_FORMAT_COMMANDS.has(id)) return false;
    const title = registry.get(id)?.title ?? '';
    const why = layout.getMode() === 'preview' ? PREVIEW_EDIT_T.editorOnlyPreview : PREVIEW_EDIT_T.editorOnly;
    toast({ text: `${title}${why}`, timeoutMs: 2400 });
    return true;
  };
  const offShortcuts = installShortcuts(registry, window, { editorCommand: runEditorCommand, history: historyOutside, editableCommand });

  // ---- window-level guards
  // With the desktop shell present this installs nothing: Electron would silently block the close
  // instead of prompting, and the shell runs its own guard through 'app.closeRequested' (CONTRACT §10).
  const isDirtyCommitted = (): boolean => {
    previewEdit.commit();
    return isDirty();
  };
  const offUnloadGuard = installUnloadGuard(window, isDirtyCommitted, native);
  const onVisibility = (): void => {
    // R4: only text changed since the document was loaded, restored or saved is worth a draft.
    if (document.visibilityState === 'hidden' && editor.version !== draftBase) w.draft('flush');
  };
  document.addEventListener('visibilitychange', onVisibility);
  // The desktop shell serves the renderer with a Content-Security-Policy that keeps a document off
  // the network (electron/protocol.mjs): a tracking pixel in someone else's Markdown must not be
  // able to report that it was read. Say once per document why an image stayed blank.
  const onCspViolation = (e: SecurityPolicyViolationEvent): void => {
    if (remoteBlockedShown || !/^https?:/i.test(e.blockedURI)) return;
    remoteBlockedShown = true;
    showDocToast({ text: REMOTE_BLOCKED_TOAST });
  };
  document.addEventListener('securitypolicyviolation', onCspViolation);

  // ---- drag & drop onto the app
  let dragDepth = 0;
  const hasFiles = (dt: DataTransfer | null): dt is DataTransfer => !!dt && Array.from(dt.types).includes('Files');
  /** The dropped file's absolute path (desktop), the key of its failure toast (G34). */
  const dropPath = (f: File | undefined): string | null => {
    if (!native || !f) return null;
    try {
      return native.pathForFile(f) || null;
    } catch {
      return null;
    }
  };
  const onDragEnter = (e: DragEvent): void => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth++;
    root.classList.add('is-dragover');
  };
  const onDragOver = (e: DragEvent): void => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (): void => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      root.classList.remove('is-dragover');
    }
  };
  const onDrop = (e: DragEvent): void => {
    dragDepth = 0;
    root.classList.remove('is-dragover');
    if (!hasFiles(e.dataTransfer)) return;
    // U17: cancelled here, synchronously, before any element sees it (CodeMirror inserted the file's text).
    e.preventDefault();
    e.stopPropagation();
    // Refuse binaries before anything is read: opening a .png replaced the document with garbage.
    if (!isMarkdownDrop(e.dataTransfer)) {
      toast({ text: UNSUPPORTED_FILE, kind: 'error' });
      return;
    }
    // DataTransfer items are only readable synchronously inside the event: start reading now, confirm later.
    const pending = files.fromDrop(e.dataTransfer);
    const writesAtDrop = writes;
    // The one of the dropped files that opens (the first Markdown file), named when it cannot be read.
    const dropped = droppedMarkdown(e.dataTransfer);
    const dropName = dropped?.name ?? '';
    const dropKey = dropPath(dropped) ?? nameKey(dropName);
    // Swallow a rejection now: it is reported when this drop's turn comes (it may wait for a question).
    pending.catch(() => undefined);
    // J25: the browser's NotReadableError text is English; say it in the app's own words.
    const dropFailure = (err: unknown): ToastSpec => {
      const spec = openFailureToast(err, { name: dropName, desktop: !!native });
      const unreadable = !native && err instanceof DOMException && err.name === 'NotReadableError';
      return unreadable ? { ...spec, text: `${OPEN_FAIL_T.title(dropName)}：${OPEN_FAIL_T.denied}` } : spec;
    };
    void docGuard.run(async () => {
      // G31: a file the shell refused (or nothing usable) is reported before any discard question — the
      // current document stays, whatever the answer would have been.
      let f: OpenedFile | null;
      try {
        f = await pending;
      } catch (err) {
        openFailed(dropKey, dropFailure(err));
        return;
      }
      if (!f) {
        toast({ text: UNSUPPORTED_FILE, kind: 'error' });
        return;
      }
      if (!(await confirmDiscard())) return;
      try {
        await openFile(await readAfterSave(f, writesAtDrop), 'reader');
      } catch (err) {
        openFailed(dropKey, dropFailure(err));
      }
    });
  };
  root.addEventListener('dragenter', onDragEnter);
  // U17 (H2): a drop that carries files belongs to the app wherever in the window it lands. The window's
  // capture phase runs before every element's own handler, so CodeMirror's file drop (it reads the file and
  // inserts its text) and a contenteditable's default never see it; the matching dragover is cancelled the
  // same way, or the drop would not be allowed. A drag of text is left alone (hasFiles is false for it).
  window.addEventListener('dragover', onDragOver, true);
  root.addEventListener('dragleave', onDragLeave);
  window.addEventListener('drop', onDrop, true);

  // ---- restore persisted UI state
  const modeParam = params.get('mode');
  const savedMode = readLocal(LS_MODE);
  applyMode(isMode(modeParam) ? modeParam : isMode(savedMode) ? savedMode : 'split', true);
  tocVis.restore(readLocal(LS_TOC) !== 'closed');
  const offSplit = installSplitResize(root, els, () => sync.syncNow('editor'));

  // ---- hooks / overlay
  // A document loaded by name (?doc=…, __mdr.loadText) is a named, unmodified document: 'legacy' makes
  // fileState() report 「已保存」 instead of 「未命名」 (which is reserved for the empty scratch buffer).
  // A load of the app's own (LoadBy): an open 设置 or palette stays, with the keyboard.
  const loadText = async (text: string, name: string = T.untitled): Promise<void> =>
    openFile({
      docId: `text:${name}`,
      name,
      text,
      lastModified: Date.now(),
      source: name === T.untitled ? 'new' : 'legacy',
    }, 'app');
  const loadUrl = async (url: string): Promise<void> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
    const name = decodeURIComponent(url.split('?')[0].split('/').pop() || '') || T.untitled;
    await loadText(await res.text(), name);
  };

  const handle: AppHandle = {
    editor, preview, bus, registry, worker: w, layout, theme, typography,
    loadText,
    getText: () => editor.getText(),
    dispose() {
      offChanges();
      offCursor();
      focusLine.off();
      previewEdit.off();
      cancelSessionEndRefresh();
      if (firstIdleTimer) clearTimeout(firstIdleTimer);
      afterFirstIdle = null;
      setToolbarEditorRouter(toolbar, null);
      setPaletteFocusFallback(palette, null);
      settingsSession = null;
      paletteSession = null;
      for (const off of unsub) off();
      offShortcuts();
      offSplit();
      offUnloadGuard();
      nativeWiring?.dispose();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('securitypolicyviolation', onCspViolation);
      narrowMq?.removeEventListener('change', onNarrowChange);
      document.removeEventListener('keydown', onDocKeydown);
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      root.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver, true);
      root.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop, true);
      if (statusFrame) cancelAnimationFrame(statusFrame);
      // The settle chain: its passes, and in 分栏 the wait that would turn scroll sync back on.
      cancelSettle();
      for (const ev of PANE_INPUT_EVENTS) {
        editor.view.scrollDOM.removeEventListener(ev, onEditorInput, { capture: true });
        preview.el.removeEventListener(ev, onPaneInput, { capture: true });
      }
      document.removeEventListener('keydown', onKeyInput, true);
      // The panes go below while the typography still lives (it is disposed after them): no change may reach them now.
      if (typoFrame) cancelAnimationFrame(typoFrame);
      typography.setHooks(null);
      settings.dispose();
      tooltips.dispose();
      perf?.dispose();
      fileMenu.dispose();
      toasts.dispose();
      sync.dispose();
      changeShower.stop();
      preview.dispose();
      disposeEditor(editor);
      disposeToc(toc);
      disposeToolbar(toolbar);
      disposePalette(palette);
      disposeStatusBar(statusbar);
      // Its storage listener and the --mdr-content-* properties on <html> go (no hooks, no listeners).
      typography.dispose();
      disposeTheme(theme);
      w.dispose();
      // Last: every module has released what it mounted INTO the layout, so the shell itself can go.
      // Without this the next createApp(root) builds a second toolbar / main / statusbar / overlay.
      disposeLayout(layout);
      if (window.__mdr?.app === handle) delete window.__mdr;
    },
  };

  if (hooksEnabled) {
    window.__mdr = {
      app: handle,
      loadText,
      loadUrl,
      marks: () => performance.getEntriesByType('mark').filter((e) => e.name.startsWith('mdr:')),
      samples: () => samples.slice(),
      // Resolves at the worker's idle, then lets two animation frames pass: CodeMirror measures and scrolls
      // the cursor into view a frame after the last keystroke, which can land after a fast worker round
      // trip — a script acting on "idle" must not race that scroll (the editor is the sync master then).
      waitIdle: () => (workerIdle ? Promise.resolve() : new Promise<void>((resolve) => idleWaiters.push(resolve))).then(framesSettled),
      mode: setMode,
      version: () => editor.version,
    };
  }
  if (perfMode) perf = createPerfOverlay({ parent: els.overlay, bus, preview, workerIdle: () => workerIdle });

  // CONTRACT §12.15: may the page be loaded anew by itself? Only as the empty document it began with (version 1, no file), and not
  // under a dialog or while a file is being chosen, opened or saved. Told before anything is waited for: the editor takes keys now.
  const guard = loadGuard();
  if (guard) guard.untouched = () => editor.version <= 1 && editor.view.state.doc.length === 0 && file.source === 'new'
    && !opening && !docGuard.busy() && !pendingSaves.size && !overlayUp();

  // ---- initial document
  const docParam = params.get('doc');
  if (docParam && import.meta.env.DEV) {
    try {
      await loadUrl(docParam);
    } catch (err) {
      toast({ text: `${T.fileOpen}失败：${errorMessage(err)}`, kind: 'error' });
      await openFile(files.newFile(), 'app');
    }
  } else {
    await openFile(files.newFile(), 'app');
  }

  // ---- desktop shell (CONTRACT §10)
  // Subscribed LAST on purpose: the bridge delivers the launch document (the file that was
  // double-clicked) as soon as `onOpenFile` has a listener, and the empty scratch buffer above
  // would otherwise overwrite it a moment later.
  if (native) {
    nativeWiring = installNative(native, {
      overlay: els.overlay,
      registry,
      docName: () => file.name,
      // The shell's close/quit guard: a session's pending keystrokes count as changes.
      isDirty: isDirtyCommitted,
      openPath: (p) => openNativePath(p),
      save: () => save(false),
      questions,
      discardDecided: () => docGuard.discardDecided(),
      discardDraft: discardDraftForClose,
      runCommand: runShellCommand,
      undo: () => runHistory(undo),
      redo: () => runHistory(redo),
    });
    refreshStatus(); // seed the shell with the current document state
  }
  return handle;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
