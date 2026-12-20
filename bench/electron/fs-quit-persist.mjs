// bench/electron/fs-quit-persist.mjs — CONTRACT §12.7: a localStorage write survives an orderly quit; and (the window
// part, below) the window's own size against 设置's, across windows and a quit (§12.2).
//
// 设置's default font size (mdr.fontSize) must outlive quitting the app. Every relaunch check before this
// one flushed by hand (session.flushStorageData()) and left through app.exit(0), which skips before-quit:
// the path of a real ⌘Q / 退出 / the Dock's 退出 / a logout — app.quit() — was never shown to keep a value
// written just before it. Each round: launch the dev shell the way dev-shell.mjs does, with an explicit
// profile; write mdr.fontSize in the window; app.quit() from the main process after 0 / 50 / 200 ms, with NO
// manual flush; wait for the process to end (exit code 0, no signal); relaunch with the same profile, read the
// key back, quit that instance the same way. Also: no renderer crash, no new crash report (macOS
// DiagnosticReports, the profile's Crashpad directory). Each round also prints when the write reached the
// profile's local-storage log during the quit (`committed +N ms` after the quit call).
//
// The window part (fix round 4g; CONTRACT §12.2, §12.6): the user's rule for the size, with the real controls, on its own
// profile (<profile>-window). The size the window itself is set to (the toolbar's A− / A+, ⌘= / ⌘-, 视图 → 增大字号) is
// for that window only and a new window starts at 设置's 默认字号; 设置 (默认字号, 行高, 正文字体, 代码字体, 主题)
// survives quitting the app. MDReader → 设置… (the native menu item) sets 默认字号 19, 行高 宽松, 宋体, Monaco and the
// theme 跟随系统 would not give in the window (by the page's prefers-color-scheme, which Playwright's launch emulates as
// light: 深色); 视图 → 增大字号 ×3 (the native menu item) puts window 1 at 22, its offset in sessionStorage only. Then:
//   - a second window opened beside window 1 starts at 19, offset 0, with 行高, the fonts and the theme as set; a step in
//     one window (window 2's toolbar A+, the menu's 增大字号 in window 1) leaves the other one alone. The shell itself
//     never shows two windows (one window, CONTRACT §10a / §12.2: open-file, 新建 and the Dock reuse or recreate it), so
//     this window is opened and closed by the script in the main process: a BrowserWindow with createWindow()'s
//     webPreferences (the preload, context isolation, the sandbox) on window 1's session and page, standing for any
//     second window (on the web a second tab; test/fs-app-font.test.ts);
//   - in window 1, 文件 → 新建 and the shell's open-file keep the window's size: a new document is not a new window;
//   - with window 1 closed, each way the shell brings a window up again starts at 19, offset 0: the Dock (the app's
//     'activate'), 文件 → 新建 and MDReader → 设置… with no window (the panel then shows 19), and open-file with no
//     window (Finder). Each window is stepped before it closes (the Dock's by ⌘=, the renderer's own shortcut; the others
//     by 视图 → 增大字号), so none can pass on an offset left from the one before;
//   - app.quit() at 22 (19 + 3), no manual flush, and a relaunch on the same profile: 19, offset 0, and 行高, both
//     fonts and the theme as set — in localStorage (mdr.fontSize, mdr.lineHeight, mdr.fontBody, mdr.fontCode,
//     mdr.theme; never a mdr.fontOffset), in the typography state, on screen (computed font-size and line-height of
//     the preview and of the editor, which is 1 px smaller; their font-family; an inline code span's family in both
//     panes; <html data-theme>; the toolbar's number and its 已修改 mark) and in 设置 opened again;
//   - no renderer crash, no page error, no fatal line in either process; the crash-report check covers its profile.
//
//   MDR_BASE=http://localhost:5324 node bench/electron/fs-quit-persist.mjs   # reuse a running vite
//   node bench/electron/fs-quit-persist.mjs                                  # own vite on :MDR_PORT (5257)
//
//   MDR_FS_PARTS=<list>   the parts to run, comma-separated: rounds (the quit rounds), window (the window part).
//                         Default: rounds,window.
//   MDR_FS_PROFILE=<dir>  the profile: a missing or empty directory, or one this script made before (it is
//                         wiped first, and removed at the end unless MDR_FS_KEEP=1). Default: a fresh temp
//                         directory under MDR_FS_TMP (default os.tmpdir()). The window part uses <dir>-window, and
//                         a scratch directory for its two documents under MDR_FS_TMP (removed at the end).
//   MDR_FS_CONTROL=1      afterwards runs the same rounds on a scratch copy of electron/ (under MDR_FS_TMP,
//                         removed at the end) whose before-quit handler has no flushStorageData(), with its
//                         own profile (<profile>-noflush): shows whether that line is what keeps the value.
//                         Reported only; never a failure. Measured on Electron 44.4.3 (2026-12-11): the copy
//                         kept every value too — Chromium commits pending DOM storage on an orderly quit by
//                         itself, about 150 ms into the shutdown; the flush moves that commit to the quit's first
//                         instant (it matters only if the process dies during the shutdown).
//
// Launch only through ./_electron.mjs. No full screen. Global timeout 600 s. Exit code 0 when every check passed.
import { electron } from './_electron.mjs'; // forces the profile we pass, stubs addRecentDocument
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.MDR_PORT || 5257);
const OWN_SERVER = !process.env.MDR_BASE;
const BASE = (process.env.MDR_BASE || `http://localhost:${PORT}`).replace(/\/$/, '');
const TMP = fs.realpathSync(process.env.MDR_FS_TMP || os.tmpdir());
const KEEP = process.env.MDR_FS_KEEP === '1';
const CONTROL = process.env.MDR_FS_CONTROL === '1';
const PARTS = new Set((process.env.MDR_FS_PARTS || 'rounds,window').split(',').map((s) => s.trim()).filter(Boolean));
const KEY = 'mdr.fontSize';
const DELAYS = [0, 50, 200]; // ms between the write and app.quit()
const MARKER = '.fs-quit-persist'; // a profile this script made may be wiped
const START = Date.now();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};
const note = (s) => console.log(`note  ${s}`);

/** A profile directory we may use (and later remove): missing, empty, or marked as ours. */
function claimProfile(dir) {
  if (fs.existsSync(dir)) {
    const entries = fs.readdirSync(dir);
    if (entries.length && !entries.includes(MARKER)) {
      console.error(`refusing to use ${dir}: not empty and not made by this script`);
      process.exit(64);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), '');
  return dir;
}

const PROFILE = claimProfile(process.env.MDR_FS_PROFILE
  ? path.resolve(process.env.MDR_FS_PROFILE)
  : fs.mkdtempSync(path.join(TMP, 'fs-quit-persist-')));
const cleanup = [];
if (!KEEP) cleanup.push(PROFILE);

const live = new Set(); // launched handles not yet known to have exited
async function hardKill(h) {
  live.delete(h);
  try { h.proc.kill('SIGKILL'); } catch { /* gone */ }
  await Promise.race([h.app.close().catch(() => {}), sleep(3000)]);
}
let vite = null;
async function teardown() {
  for (const h of [...live]) await hardKill(h);
  if (vite) {
    try { process.kill(-vite.pid, 'SIGTERM'); } catch { /* gone */ }
    await sleep(300);
    try { process.kill(-vite.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  for (const d of cleanup) fs.rmSync(d, { recursive: true, force: true });
}
const KILL = setTimeout(async () => {
  console.log('GLOBAL TIMEOUT');
  await teardown();
  process.exit(3);
}, 600_000);

async function waitForServer(url, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 404) return true;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  return false;
}

/** The dev shell of `appDir` on BASE with `profile`; the exit promise is armed before anything else. */
async function launch(appDir, profile) {
  const app = await electron.launch({
    args: [appDir, `--user-data-dir=${profile}`],
    cwd: ROOT,
    env: { ...process.env, MDR_DEV_URL: BASE },
    timeout: 30000,
  });
  const proc = app.process();
  const h = { app, proc, stderr: [], crashed: false };
  h.exited = new Promise((resolve) => proc.once('exit', (code, signal) => resolve({ code, signal, at: Date.now() })));
  h.exited.then(() => live.delete(h));
  proc.stderr?.on('data', (d) => h.stderr.push(String(d)));
  live.add(h);
  h.page = await app.firstWindow();
  h.page.on('crash', () => { h.crashed = true; });
  await h.page.waitForLoadState('domcontentloaded');
  // The real renderer; a page of the origin is enough for localStorage if a work-in-progress module breaks it.
  h.mounted = await h.page.waitForSelector('.mdr-app', { timeout: 20000 }).then(() => true, () => false);
  return h;
}

/** Sizes of the profile's local-storage write-ahead logs: they grow when Chromium commits a write. */
const storageLog = (profile) => {
  const dir = path.join(profile, 'Local Storage', 'leveldb');
  try {
    return fs.readdirSync(dir).filter((n) => n.endsWith('.log')).map((n) => `${n}:${fs.statSync(path.join(dir, n)).size}`).join(',');
  } catch {
    return '';
  }
};

/**
 * app.quit() from the main process (what ⌘Q does), `delay` ms from now; resolves once the process ended.
 * With `profile`, also when the pending write reached disk: `committed` = ms after the quit call at which
 * the log first grew (Chromium's own commit comes about 3 s after a write, so a commit inside a shorter
 * shutdown is the shutdown's doing), or null when nothing was left to write.
 */
async function realQuit(h, delay, profile = null) {
  const t0 = Date.now();
  const log0 = profile ? storageLog(profile) : '';
  let committed = null;
  // Not awaited: with a short delay the process can be gone before the evaluation answers.
  h.app.evaluate(({ app: a }, d) => { setTimeout(() => a.quit(), d); }, delay).catch(() => {});
  let r = null;
  while (!r && Date.now() - t0 < 20000) {
    r = await Promise.race([h.exited, sleep(25).then(() => null)]);
    if (profile && committed === null && storageLog(profile) !== log0) committed = Date.now() - t0;
  }
  if (!r) {
    await hardKill(h);
    return { timeout: true };
  }
  await Promise.race([h.app.close().catch(() => {}), sleep(3000)]);
  return { code: r.code, signal: r.signal, ms: r.at - t0, ...(profile ? { committed } : {}) };
}

const fatal = (h) => h.stderr.join('').split('\n').filter((l) => /FATAL|Check failed|Received signal|crash/i.test(l));

/** Every round of one app directory; returns [{delay, value, read, qa, qb}] (qa / qb: the writer's and the
 *  reader's realQuit results). `strict` rounds are checks; the control's are only printed. */
async function rounds(label, appDir, profile, strict) {
  const main = fs.readFileSync(path.join(appDir, 'electron', 'main.mjs'), 'utf8');
  console.log(`\n=== ${label}: ${appDir} (before-quit ${/flushStorageData\(\)/.test(main) ? 'flushes' : 'does NOT flush'}), profile ${profile}`);
  const out = [];
  const record = strict ? check : (name, ok, detail = '') => console.log(`${ok ? 'ok  ' : 'LOST'}  ${name}${detail ? `  — ${detail}` : ''}`);
  for (const [i, delay] of DELAYS.entries()) {
    const value = String(20 + i);
    const a = await launch(appDir, profile);
    if (!a.mounted) note(`${label}: .mdr-app did not mount in the first instance (writing on the bare page)`);
    const wrote = await a.page.evaluate(([k, v]) => {
      localStorage.setItem(k, v);
      return localStorage.getItem(k);
    }, [KEY, value]);
    const qa = await realQuit(a, delay, profile);
    const b = await launch(appDir, profile);
    const read = await b.page.evaluate((k) => localStorage.getItem(k), KEY);
    const qb = await realQuit(b, 0);
    out.push({ delay, value, read, qa, qb });
    const when = qa.committed == null ? 'no commit seen during the quit' : `committed +${qa.committed} ms, exit +${qa.ms} ms`;
    record(`${label}: '${value}' written, app.quit() after ${delay} ms, relaunch reads '${read}'`, wrote === value && read === value, when);
    if (strict) {
      for (const [n, q, h] of [['writer', qa, a], ['reader', qb, b]]) {
        check(`${label} round ${i + 1}: the ${n} exits by itself, code 0, no signal`,
          !q.timeout && q.code === 0 && q.signal === null, JSON.stringify(q));
        check(`${label} round ${i + 1}: the ${n}'s renderer did not crash`, !h.crashed);
        const lines = fatal(h);
        check(`${label} round ${i + 1}: the ${n} logged no fatal / crash line`, lines.length === 0, lines.slice(0, 3).join(' | '));
      }
    }
  }
  return out;
}

/** Crash reports written since START: macOS DiagnosticReports (names only) and the profiles' Crashpad. */
function newCrashReports(profiles) {
  const found = [];
  const dirs = [path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports')];
  for (const p of profiles) for (const sub of ['completed', 'pending', 'new']) dirs.push(path.join(p, 'Crashpad', sub));
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      if (d.includes('DiagnosticReports') && !/^(Electron|MDReader)/i.test(n)) continue;
      try { if (fs.statSync(path.join(d, n)).mtimeMs >= START) found.push(path.join(d, n)); } catch { /* raced */ }
    }
  }
  return found;
}

/** A scratch copy of package.json + electron/ whose before-quit no longer flushes (the control). */
function noFlushCopy() {
  const dir = fs.mkdtempSync(path.join(TMP, 'fs-quit-persist-noflush-app-'));
  cleanup.push(dir);
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(dir, 'package.json'));
  fs.cpSync(path.join(ROOT, 'electron'), path.join(dir, 'electron'), { recursive: true });
  const file = path.join(dir, 'electron', 'main.mjs');
  const src = fs.readFileSync(file, 'utf8');
  const cut = src.replace(/if \(app\.isReady\(\)\) \{\s*try \{\s*session\.defaultSession\.flushStorageData\(\);\s*\} catch \{[^}]*\}\s*\}/, '');
  if (cut === src || /flushStorageData/.test(cut)) return null;
  fs.writeFileSync(file, cut);
  return dir;
}

// ------------------------------------------------------------------ the window part (fix round 4g)
/** 设置 as the window part sets it: 默认字号 19, 行高 宽松, 正文字体 宋体, 代码字体 Monaco (the theme: THEME). */
const SET = { fontSize: 19, lineHeight: 2, bodyFont: 'serif', codeFont: 'monaco' };
const STEPS = 3; // 视图 → 增大字号 ×3 in window 1
/** The theme 跟随系统 would not give in the window, so a theme that was not kept cannot pass by following the system. */
let THEME = null;
/** A document with inline code: its span in either pane shows the code font. */
const CODE_DOC = '# 字号\n\n正文与 `mono_probe` 行内代码。\n';

/** The app is up in `page`: the test hook, the editor, the worker idle, two frames. */
async function ready(page) {
  await page.waitForFunction(() => !!window.__mdr?.app && !!document.querySelector('.cm-content'), null, { timeout: 60000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  await sleep(150);
}

/** A native menu item clicked in the main process (what a click in the menu bar does); its label, or null. */
const menuClick = (app, id) => app.evaluate(({ Menu }, itemId) => {
  const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
  if (!item) return null;
  item.click();
  return item.label;
}, id);

const windowCount = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

/** What a window holds and shows: the typography state, the storages, computed styles, the theme, the toolbar's number,
 *  设置's controls when it is open, and the document's first characters. */
const look = (page) => page.evaluate(() => {
  const t = window.__mdr.app.typography.state();
  const pane = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    return { fontSize: s.fontSize, lineHeight: s.lineHeight, fontFamily: s.fontFamily };
  };
  /** The computed family of the deepest element holding `text` under `root` (null when there is none). */
  const familyOf = (root, text) => {
    let deepest = null;
    for (const el of root ? root.querySelectorAll('*') : []) if (el.textContent.includes(text)) deepest = el;
    return deepest ? getComputedStyle(deepest).fontFamily : null;
  };
  const ls = (k) => localStorage.getItem(k);
  const value = document.querySelector('.mdr-toolbar__value');
  const panel = document.querySelector('.mdr-settings');
  const checked = (suffix) => panel?.querySelector(`input[type="radio"][name$="${suffix}"]:checked`)?.value ?? null;
  const selects = panel ? panel.querySelectorAll('select.mdr-settings__select') : [];
  return {
    desktop: typeof window.mdrNative === 'object' && window.mdrNative !== null,
    size: t.size,
    offset: t.offset,
    prefs: t.prefs,
    ls: { size: ls('mdr.fontSize'), line: ls('mdr.lineHeight'), body: ls('mdr.fontBody'), code: ls('mdr.fontCode'), theme: ls('mdr.theme'), offset: ls('mdr.fontOffset') },
    ss: sessionStorage.getItem('mdr.fontOffset'),
    preview: pane(document.querySelector('.mdr-preview__body')),
    editor: pane(document.querySelector('.cm-scroller')),
    mono: getComputedStyle(document.documentElement).getPropertyValue('--mdr-content-font-mono').trim(),
    previewCode: familyOf(document.querySelector('.mdr-preview__body'), 'mono_probe'),
    editorCode: familyOf(document.querySelector('.cm-content'), 'mono_probe'),
    theme: document.documentElement.dataset.theme ?? null,
    toolbar: value ? { text: value.textContent, modified: value.classList.contains('is-modified') } : null,
    settings: panel ? {
      size: panel.querySelector('.mdr-settings__number')?.value ?? null,
      line: checked('-lh'),
      body: selects[0]?.value ?? null,
      code: selects[1]?.value ?? null,
      theme: checked('-theme'),
    } : null,
    text: window.__mdr.app.getText().slice(0, 40),
  };
});

const px = (n) => `${n}px`;
const first = (family) => (family === null ? null : String(family).split(',')[0]);
const brief = (st) => `size ${st.size} (offset ${st.offset}): preview ${st.preview?.fontSize} / ${st.preview?.lineHeight}, editor ${st.editor?.fontSize} / ${st.editor?.lineHeight}, ${first(st.preview?.fontFamily ?? null)} / ${first(st.mono)}${st.previewCode === null ? '' : `, code ${first(st.previewCode)} / ${first(st.editorCode)}`}, data-theme ${st.theme}, toolbar ${st.toolbar?.text}${st.toolbar?.modified ? ' (modified)' : ''}`;

/** How `st` differs from 设置 as set, the window at `size` with `offset` (empty: as expected). Storage and state first,
 *  then what is on screen; a code span is judged only where the document has one. */
function differences(st, size, offset) {
  const d = [];
  const eq = (name, got, want) => {
    if (got !== want) d.push(`${name} ${JSON.stringify(got)} (want ${JSON.stringify(want)})`);
  };
  const starts = (name, got, family) => {
    if (typeof got !== 'string' || !got.startsWith(`${family},`)) d.push(`${name} ${JSON.stringify(got)} (want ${family}, …)`);
  };
  eq('size', st.size, size);
  eq('offset', st.offset, offset);
  for (const k of ['fontSize', 'lineHeight', 'bodyFont', 'codeFont']) eq(`state ${k}`, st.prefs[k], SET[k]);
  eq('mdr.fontSize', st.ls.size, String(SET.fontSize));
  eq('mdr.lineHeight', st.ls.line, String(SET.lineHeight));
  eq('mdr.fontBody', st.ls.body, SET.bodyFont);
  eq('mdr.fontCode', st.ls.code, SET.codeFont);
  eq('mdr.theme', st.ls.theme, THEME);
  eq('localStorage mdr.fontOffset', st.ls.offset, null);
  eq('sessionStorage mdr.fontOffset', st.ss, offset ? String(offset) : null);
  eq('preview font-size', st.preview?.fontSize, px(size));
  eq('preview line-height', st.preview?.lineHeight, px(size * SET.lineHeight));
  eq('editor font-size', st.editor?.fontSize, px(size - 1));
  eq('editor line-height', st.editor?.lineHeight, px((size - 1) * SET.lineHeight));
  starts('preview font-family', st.preview?.fontFamily, 'Georgia');
  starts('editor font-family', st.editor?.fontFamily, 'Georgia');
  starts('--mdr-content-font-mono', st.mono, 'Monaco');
  if (st.previewCode !== null) starts('preview code font-family', st.previewCode, 'Monaco');
  if (st.editorCode !== null) starts('editor code font-family', st.editorCode, 'Monaco');
  eq('data-theme', st.theme, THEME);
  eq('toolbar number', st.toolbar?.text, String(size));
  eq('toolbar 已修改 mark', st.toolbar?.modified, offset !== 0);
  return d;
}

/** One check over one or more windows: [label, look(), size, offset] each; every window runs the desktop renderer. */
function expectWindows(name, ...wins) {
  const bad = [];
  const good = [];
  for (const [label, st, size, offset] of wins) {
    const d = differences(st, size, offset);
    if (!st.desktop) d.push('no window.mdrNative: not the desktop renderer');
    if (d.length) bad.push(`${label}: ${d.join('; ')}`);
    else good.push(`${label} ${brief(st)}`);
  }
  check(`window: ${name}`, bad.length === 0, (bad.length ? bad : good).join(' | '));
}

async function windowPart(profile) {
  console.log(`\n=== window part: the window's own size and 设置, profile ${profile}`);
  const docs = fs.mkdtempSync(path.join(TMP, 'fs-quit-persist-docs-'));
  cleanup.push(docs);
  const docA = path.join(docs, 'alpha.md');
  const docB = path.join(docs, 'beta.md');
  fs.writeFileSync(docA, '# Alpha\n\naaa alpha text\n');
  fs.writeFileSync(docB, '# Beta\n\nbbb beta text\n');
  const pageErrors = [];
  const crashed = [];
  const watch = (page, label) => {
    page.on('pageerror', (e) => pageErrors.push(`${label}: ${String(e?.message ?? e).slice(0, 200)}`));
    page.on('crash', () => crashed.push(label));
  };
  const sizeOf = (page) => page.evaluate(() => window.__mdr.app.typography.state().size);
  /** Waits (up to 5 s) for the window's size to become `want`; a mutant may never get there: the next check says so. */
  const sizeBecomes = (page, want) => page.waitForFunction((n) => window.__mdr.app.typography.state().size === n, want, { timeout: 5000 }).catch(() => {});
  /** 视图 → 增大字号 ×n, the native menu item (the shell sends it to its one window, `page`). */
  const stepMenu = async (app, page, n) => {
    const from = await sizeOf(page);
    for (let i = 0; i < n; i++) if ((await menuClick(app, 'view.fontLarger')) === null) throw new Error('no menu item view.fontLarger');
    await sizeBecomes(page, from + n);
  };
  /** ⌘= ×n, the renderer's own shortcut (a key event sent to the page; the menu's key equivalent never sees it). */
  const stepKeys = async (page, n) => {
    const from = await sizeOf(page);
    for (let i = 0; i < n; i++) await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Equal`);
    await sizeBecomes(page, from + n);
  };
  /** The one window the shell shows is closed (its document is clean: no question); resolves when none is left. */
  const closeAll = async (app) => {
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close(); });
    for (let i = 0; i < 100; i++) {
      if ((await windowCount(app)) === 0) return true;
      await sleep(100);
    }
    return false;
  };
  /** A window the shell brings up after `trigger` (the main process's 'window' event), watched and ready. */
  const nextWindow = async (app, label, trigger) => {
    const [page] = await Promise.all([app.waitForEvent('window', { timeout: 30000 }), trigger()]);
    watch(page, label);
    await ready(page);
    return page;
  };
  const textHas = (page, s) => page.waitForFunction((t) => window.__mdr.app.getText().includes(t), s, { timeout: 15000 }).then(() => true, () => false);
  const settingsShow = (s) => !!s && s.size === String(SET.fontSize) && s.line === String(SET.lineHeight) && s.body === SET.bodyFont && s.code === SET.codeFont && s.theme === THEME;
  const top = SET.fontSize + STEPS;

  // ---- window 1: 设置, then the window's own size
  const h = await launch(ROOT, profile);
  watch(h.page, 'window 1');
  await ready(h.page);
  const w1 = h.page;
  const fresh = await look(w1);
  const dark = await w1.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  THEME = dark ? 'light' : 'dark';
  check('window: a fresh profile starts at 16, offset 0, with no stored typography or theme',
    fresh.desktop && fresh.size === 16 && fresh.offset === 0 && Object.values(fresh.ls).every((v) => v === null) && fresh.ss === null,
    `${brief(fresh)}; stored ${JSON.stringify(fresh.ls)}; prefers-color-scheme ${dark ? 'dark' : 'light'} in the page: 设置 sets ${THEME}`);

  const settingsItem = await menuClick(h.app, 'view.settings');
  await w1.waitForSelector('.mdr-settings', { timeout: 10000 });
  await w1.fill('.mdr-settings__number', String(SET.fontSize));
  await w1.keyboard.press('Enter');
  await sizeBecomes(w1, SET.fontSize);
  await w1.click(`.mdr-settings label:has(input[name$="-lh"][value="${SET.lineHeight}"])`);
  await w1.selectOption('.mdr-settings select.mdr-settings__select >> nth=0', SET.bodyFont);
  await w1.selectOption('.mdr-settings select.mdr-settings__select >> nth=1', SET.codeFont);
  await w1.click(`.mdr-settings label:has(input[name$="-theme"][value="${THEME}"])`);
  await w1.click('.mdr-settings button[data-act="done"]');
  await w1.waitForSelector('.mdr-settings', { state: 'detached', timeout: 5000 });
  // An app load (the test hook): a document with inline code, so the code font shows in both panes.
  await w1.evaluate((t) => window.__mdr.loadText(t), CODE_DOC);
  await ready(w1);
  expectWindows(`MDReader → ${settingsItem} sets 默认字号 ${SET.fontSize}, 行高 宽松, 宋体, Monaco, ${THEME}: stored, and window 1 shows ${SET.fontSize}`,
    ['window 1', await look(w1), SET.fontSize, 0]);

  await stepMenu(h.app, w1, STEPS);
  expectWindows(`视图 → 增大字号 ×${STEPS} puts window 1 at ${top} (offset ${STEPS}, in sessionStorage only); 设置 unchanged`,
    ['window 1', await look(w1), top, STEPS]);

  // ---- a second window beside window 1 (opened by the script: the shell shows one window). createWindow()'s
  // webPreferences, on window 1's own session (whatever partition the shell gives it).
  const [w2, w2id] = await Promise.all([
    h.app.waitForEvent('window', { timeout: 30000 }),
    h.app.evaluate(({ BrowserWindow }, o) => {
      const first = BrowserWindow.getAllWindows()[0];
      const w = new BrowserWindow({
        width: 1100, height: 760, show: true,
        webPreferences: {
          session: first.webContents.session,
          preload: o.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webviewTag: false,
        },
      });
      w.loadURL(o.url).catch(() => {});
      return w.id;
    }, { url: BASE, preload: path.join(ROOT, 'electron', 'preload.cjs') }),
  ]);
  watch(w2, 'window 2');
  await ready(w2);
  expectWindows(`a second window opened while window 1 is at ${top} starts at ${SET.fontSize}, offset 0, 行高 / fonts / theme as set; window 1 keeps ${top}`,
    ['window 2', await look(w2), SET.fontSize, 0], ['window 1', await look(w1), top, STEPS]);
  const w2from = await sizeOf(w2);
  await w2.click('[data-cmd="view.fontLarger"]');
  await sizeBecomes(w2, w2from + 1);
  expectWindows(`window 2's toolbar A+ moves window 2 only (${SET.fontSize + 1}); window 1 stays at ${top}`,
    ['window 2', await look(w2), SET.fontSize + 1, 1], ['window 1', await look(w1), top, STEPS]);
  await stepMenu(h.app, w1, 1);
  expectWindows(`视图 → 增大字号 (window 1) moves window 1 only (${top + 1}); window 2 stays at ${SET.fontSize + 1}`,
    ['window 1', await look(w1), top + 1, STEPS + 1], ['window 2', await look(w2), SET.fontSize + 1, 1]);
  await h.app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.fromId(id)?.close(); }, w2id);
  for (let i = 0; i < 100 && !w2.isClosed(); i++) await sleep(100);
  check('window: the second window closed; window 1 is the one window left', w2.isClosed() && (await windowCount(h.app)) === 1);

  // ---- a new document is not a new window: 文件 → 新建 and the shell's open-file keep window 1's size
  await menuClick(h.app, 'file.new');
  const blank = await w1.waitForFunction(() => window.__mdr.app.getText() === '', null, { timeout: 15000 }).then(() => true, () => false);
  await ready(w1);
  const afterNew = await look(w1);
  await h.app.evaluate(({ app: a }, p) => { a.emit('open-file', { preventDefault() {} }, p); }, docA);
  const shownA = await textHas(w1, 'aaa alpha');
  await ready(w1);
  const afterOpen = await look(w1);
  if (!blank || !shownA) check('window: 文件 → 新建 and open-file alpha.md loaded in window 1', false, `新建 ${blank}, alpha ${shownA}, text ${JSON.stringify(afterOpen.text)}`);
  expectWindows(`文件 → 新建 and the shell's open-file (alpha.md) keep window 1 at ${top + 1}`,
    ['after 新建', afterNew, top + 1, STEPS + 1], ['after open-file', afterOpen, top + 1, STEPS + 1]);

  // ---- window 1 closed: every way the shell brings a window up again starts at 设置's size
  // [how, trigger, steps before it closes, how they are made, text the document shows]
  const reopenings = [
    ['the Dock (activate)', () => h.app.evaluate(({ app: a }) => { a.emit('activate'); }), 2, '⌘=', null],
    ['文件 → 新建 with no window', () => menuClick(h.app, 'file.new'), 1, '增大字号', null],
    ['open-file (Finder) with no window, beta.md', () => h.app.evaluate(({ app: a }, p) => { a.emit('open-file', { preventDefault() {} }, p); }, docB), 1, '增大字号', 'bbb beta'],
  ];
  let closed = await closeAll(h.app);
  for (const [label, trigger, steps, by, text] of reopenings) {
    if (!closed) break;
    const page = await nextWindow(h.app, label, trigger);
    const shown = text ? await textHas(page, text) : true;
    const at = await look(page);
    if (by === '⌘=') await stepKeys(page, steps);
    else await stepMenu(h.app, page, steps);
    const stepped = await look(page);
    const d = differences(at, SET.fontSize, 0);
    if (!at.desktop) d.push('no window.mdrNative: not the desktop renderer');
    if (!shown) d.push(`document not shown: ${JSON.stringify(at.text)}`);
    check(`window: ${label}: the new window starts at ${SET.fontSize}, offset 0, 设置 as set (then ${by} ×${steps} → ${SET.fontSize + steps} before it closes)`,
      d.length === 0 && stepped.size === SET.fontSize + steps && stepped.offset === steps,
      `${d.join('; ') || brief(at)}; stepped: size ${stepped.size} (offset ${stepped.offset})`);
    closed = await closeAll(h.app);
  }
  if (!closed) throw new Error(`a window did not close (${await windowCount(h.app)} left)`);
  const w5 = await nextWindow(h.app, '设置… with no window', () => menuClick(h.app, 'view.settings'));
  const panel = await w5.waitForSelector('.mdr-settings', { timeout: 10000 }).then(() => true, () => false);
  const viaSettings = await look(w5);
  const d5 = differences(viaSettings, SET.fontSize, 0);
  check(`window: MDReader → 设置… with no window: a window with 设置 open, at ${SET.fontSize}, offset 0; 设置 shows ${SET.fontSize}, 宽松, 宋体, Monaco, ${THEME}`,
    panel && settingsShow(viaSettings.settings) && viaSettings.desktop && d5.length === 0,
    `${d5.join('; ') || brief(viaSettings)}; 设置 ${JSON.stringify(viaSettings.settings)}`);
  await w5.keyboard.press('Escape');
  await w5.waitForSelector('.mdr-settings', { state: 'detached', timeout: 5000 }).catch(() => {});
  await stepMenu(h.app, w5, STEPS);
  const beforeQuit = await look(w5);

  // ---- app.quit() (what ⌘Q does) with the window at 22, no manual flush; relaunch on the same profile
  const q = await realQuit(h, 0, profile);
  check(`window: app.quit() with the window at ${top} (offset ${STEPS}): the app exits by itself, code 0, no signal`,
    beforeQuit.size === top && beforeQuit.offset === STEPS && !q.timeout && q.code === 0 && q.signal === null,
    `the window was at ${beforeQuit.size} (offset ${beforeQuit.offset}); ${JSON.stringify(q)}`);
  const r = await launch(ROOT, profile);
  watch(r.page, 'relaunch');
  await ready(r.page);
  expectWindows(`relaunched on the same profile: ${SET.fontSize}, offset 0; 默认字号, 行高, 宋体, Monaco and ${THEME} kept in storage and on screen`,
    ['relaunch', await look(r.page), SET.fontSize, 0]);
  await menuClick(r.app, 'view.settings');
  const panel2 = await r.page.waitForSelector('.mdr-settings', { timeout: 10000 }).then(() => true, () => false);
  const s2 = (await look(r.page)).settings;
  check(`window: after the relaunch 设置 shows 默认字号 ${SET.fontSize}, 行高 宽松, 宋体, Monaco, ${THEME}`, panel2 && settingsShow(s2), JSON.stringify(s2));
  await r.page.keyboard.press('Escape');
  await r.page.waitForSelector('.mdr-settings', { state: 'detached', timeout: 5000 }).catch(() => {});
  await r.page.evaluate((t) => window.__mdr.loadText(t), CODE_DOC);
  await ready(r.page);
  const code = await look(r.page);
  const dc = differences(code, SET.fontSize, 0);
  if (code.previewCode === null || code.editorCode === null) dc.push(`code span not found (preview ${code.previewCode}, editor ${code.editorCode})`);
  check(`window: after the relaunch a document with inline code: the code in Monaco in both panes, body in 宋体, at ${SET.fontSize}`,
    dc.length === 0, dc.join('; ') || `${brief(code)}; preview code ${JSON.stringify(code.previewCode)}; editor code ${JSON.stringify(code.editorCode)}`);
  const q2 = await realQuit(r, 0);
  check('window: the relaunched app quits by itself, code 0, no signal', !q2.timeout && q2.code === 0 && q2.signal === null, JSON.stringify(q2));

  check('window: no renderer crashed (every window)', crashed.length === 0 && !h.crashed && !r.crashed, crashed.join(', '));
  check('window: no page error (every window)', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  const lines = [...fatal(h), ...fatal(r)];
  check('window: neither process logged a fatal / crash line', lines.length === 0, lines.slice(0, 3).join(' | '));
}

let exitCode = 1;
try {
  if (OWN_SERVER) {
    console.log(`starting vite on :${PORT}`);
    vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  }
  if (!(await waitForServer(BASE))) throw new Error(`no dev server at ${BASE}`);
  const electronVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  console.log(`dev server ${BASE}, Electron ${electronVersion}, rounds after ${DELAYS.join(' / ')} ms`);

  const profiles = [PROFILE];
  if (PARTS.has('rounds')) await rounds('tree', ROOT, PROFILE, true);

  if (CONTROL && PARTS.has('rounds')) {
    const app = noFlushCopy();
    if (!app) note('control skipped: the before-quit flush statement was not found in electron/main.mjs');
    else {
      const prof = claimProfile(`${PROFILE}-noflush`);
      if (!KEEP) cleanup.push(prof);
      profiles.push(prof);
      const res = await rounds('control (no flush)', app, prof, false);
      const lost = res.filter((r) => r.read !== r.value).length;
      note(`control without flushStorageData(): ${lost} of ${res.length} values lost (${lost ? 'the flush is what keeps them' : 'Chromium commits on an orderly quit by itself; the flush is insurance'})`);
    }
  }

  if (PARTS.has('window')) {
    const prof = claimProfile(`${PROFILE}-window`);
    if (!KEEP) cleanup.push(prof);
    profiles.push(prof);
    try {
      await windowPart(prof);
    } catch (err) {
      check('window: the window part ran to the end', false, String(err && err.stack ? err.stack : err).slice(0, 600));
    }
  }

  const reports = newCrashReports(profiles);
  check('no new crash report (DiagnosticReports Electron*/MDReader*, profile Crashpad)', reports.length === 0, reports.join(', '));
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  check('run completed', false, String(err && err.stack ? err.stack : err).slice(0, 400));
} finally {
  clearTimeout(KILL);
  await teardown();
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAILED: ${f}`);
process.exit(exitCode);
