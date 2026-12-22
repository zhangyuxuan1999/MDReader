// bench/electron/fs-desk-session.mjs — CONTRACT §12.6 (editor command after an overlay ended a session), on the desktop.
//
// A native MENU item clicked while 设置 (or the command palette) is open reaches the renderer's runShellCommand, which
// closes 设置 first. When the overlay's opening ended a preview-edit session, an editor command (格式 → 加粗 / 标题 1) must
// act on that session's block — §11's placement: CodeMirror's caret to the block's first line unless it is in the block
// already, without a scroll — as the same command chosen in the palette does. Until fix round 3 it ran at CodeMirror's
// old caret (line 1 after opening a file) and threw the reader to the top: 加粗 both panes, 标题 1 the preview (about
// 3000 px from block 109, 18000 px from block 653; measured with that placement taken out, 2026-12-12).
//
// Each case: medium.md loaded afresh, 1400×900, 预览可编辑 on; the preview wheeled so that block AT (a paragraph: 109, or
// the far 653) sits near its top; a real click 40 px into that paragraph (a session starts there); nothing typed, or one
// letter typed (the session writes it: CodeMirror's caret goes to the end of the written block); ⌘, (or ⇧⌘P) as a CDP key
// (the renderer's shortcut: view.settings commits the session, the palette's input takes the focus); then the menu item
// clicked in the main process (Menu.getApplicationMenu().getMenuItemById(id).click()). Checks:
//   - 分栏, 设置: 加粗 and 标题 1, nothing typed and typed, at block 109 and at block 653: exactly one line changes and it is in
//     the session's block (its first line); neither pane moves by more than 40 px; the editor has the focus; 设置 closed.
//   - 分栏, the palette open instead (block 109): the same.
//   - 预览, 设置 (block 109, nothing typed): the command shows the editor (预览 → 分栏, as every editor command from the menu)
//     and the change lands in the block; the block stays on screen in both panes.
//   - Control, 视图 → 切换主题 while 设置 is open after a session (nothing typed / typed): as built — the theme flips, nothing
//     is edited, the focus stays on <body>, neither pane moves.
//   - Control, no overlay (the session still live, nothing typed, block 109; CONTRACT §11 routeToSession, unchanged):
//     标题 1 lands in the block with the editor focused; 加粗 goes to the session (its own ⌘B: with nothing selected it
//     writes nothing) and the session keeps the focus; neither pane moves.
//   - Fix round 4, the shell's open-file (what Finder's double-click, 打开方式 and 文件 → 打开最近 send: app.emit('open-file')
//     in the main process) of another document while 设置 or the palette is open, this window's temporary size at +1: a
//     clean document (分栏 and 预览) → the overlay closes and the file is shown, the editor focused in 分栏, nothing in 预览;
//     a dirty one → the 丢弃 question first with the overlay still open; 丢弃 closes it and shows the file, 取消 leaves the
//     overlay open with the focus inside it and the document as it was (Escape then closes it). Mode and size kept.
//   - Fix round 4b, a question raised while the palette is open is drawn above it: the dirty open-file cases are answered
//     with the mouse (page.mouse.click at the centre of 丢弃 / 取消; elementFromPoint there must give back that button);
//     the click runs no command (the registry is watched) and changes nothing in the document; after 取消 with the palette
//     its input has the focus and the text and the editor's version are unchanged, and ⌘Z after Escape removes only the
//     edit made before the open-file (the undo history is unchanged). The window's close request
//     (BrowserWindow.close(), as the other desktop scripts raise it) with unsaved changes while the palette (and, as a
//     control, 设置) is open: elementFromPoint finds 不保存 / 取消 / 保存; a mouse click on 取消 keeps the window open with
//     the overlay open and its focus back (the palette's input), and the document as it was. Before the round the click
//     landed on a palette item, ran it, and the question stayed up.
//   - Fix round 4d, the same close question and a real mouse click on its BACKDROP, outside its box, over the palette's
//     list and over its input (and, as a control, over 设置's 跟随系统 and its title), against Escape in the same state.
//     Since the outside-press round (CONTRACT §12.7) the click does nothing: the question stays up with the keyboard on
//     保存, one window, the document as it was; Escape then answers 取消 (no command run) and the focus ends where Escape
//     alone leaves it, the palette's input (设置's root); the next key lands there (a letter in the palette's input, Tab
//     inside 设置) and Escape then closes the overlay. Before fix round 4d the backdrop's mousedown was not
//     default-prevented: Chromium then focused what lay under the pointer, body here, and the open overlay lost the keys;
//     until the outside-press round the click answered 取消.
//   - Fix round 4e, the same close question (the palette or 设置 open under it) and a right press or a ⌃-left press
//     (page.mouse, Control held) on its backdrop over the editor's text, against Escape: the press does nothing (the
//     question stays up with the keyboard on 保存, one window, the document as it was) and the main process is asked for
//     no context menu (webContents 'context-menu' counted); Escape then answers 取消 (the overlay still open, no command
//     run), the focus ends where Escape alone leaves it and the editor's selection and the page's selection are
//     unchanged; the next key lands in the overlay. A right press on 设置's own backdrop over the editor's text does
//     nothing either (设置 stays open with the keyboard, no context menu); Escape then closes it as Escape alone does: the
//     focus in the editor, its caret where it was, and a letter typed next is inserted there (nothing replaced). Tab
//     ×1..4 and Shift-Tab ×1..4 in the close question (the palette open) cycle 不保存 / 取消 / 保存 from 保存; ⌘B, ⌘= and
//     ⌘Z then change nothing behind it; Escape answers 取消.
//     Before the round a context-menu press answered on its mousedown and the contextmenu went, hit-tested again, to what
//     lay under the pointer (the word there selected and the keyboard taken), and Tab left the question.
// No page errors.
//
//   MDR_BASE=http://localhost:5381 node bench/electron/fs-desk-session.mjs   # reuse a running vite (the tree to check)
//   node bench/electron/fs-desk-session.mjs                                  # own vite on :MDR_PORT (5259)
//
//   MDR_FS_PROFILE=<dir>  the profile: a missing or empty directory, or one this script made before (wiped first, removed
//                         at the end unless MDR_FS_KEEP=1). Default: a fresh directory under MDR_FS_TMP (default os.tmpdir()).
//   MDR_FS_ONLY=<regex>   only the cases whose name matches.
//
// Launch only through ./_electron.mjs, with that explicit profile. Ends the app with app.exit(0) (the document is edited:
// a window close would ask about it). Global timeout 900 s. Exit code 0 when every check passed, 1 otherwise.
import { electron } from './_electron.mjs'; // forces the profile we pass, stubs addRecentDocument
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.MDR_PORT || 5259);
const OWN_SERVER = !process.env.MDR_BASE;
const BASE = (process.env.MDR_BASE || `http://localhost:${PORT}`).replace(/\/$/, '');
const TMP = fs.realpathSync(process.env.MDR_FS_TMP || os.tmpdir());
const KEEP = process.env.MDR_FS_KEEP === '1';
const ONLY = process.env.MDR_FS_ONLY ? new RegExp(process.env.MDR_FS_ONLY) : null;
const MARKER = '.fs-desk-session';
const JUMP = 40; // px a pane may move (a re-rendered block); the old fault moved them by thousands

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const failures = [];
const check = (name, ok, detail) => {
  if (ok) pass++;
  else failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `  — ${JSON.stringify(detail)}`}`);
};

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
  : fs.mkdtempSync(path.join(TMP, 'fs-desk-session-')));

let vite = null;
let app = null;
let exited = null;
async function teardown() {
  if (app) {
    // The document is edited: app.exit(0) ends the process without the close question.
    app.evaluate(({ app: a }) => { setTimeout(() => a.exit(0), 0); }).catch(() => {});
    const ex = await Promise.race([exited, sleep(10000).then(() => null)]);
    if (!ex) {
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    await Promise.race([app.close().catch(() => {}), sleep(3000)]);
    console.log(`app exit ${JSON.stringify(ex ?? 'killed after 10 s')}`);
    app = null;
  }
  if (vite) {
    try { process.kill(-vite.pid, 'SIGTERM'); } catch { /* gone */ }
    await sleep(300);
    try { process.kill(-vite.pid, 'SIGKILL'); } catch { /* gone */ }
    vite = null;
  }
  if (!KEEP) fs.rmSync(PROFILE, { recursive: true, force: true });
}
const KILL = setTimeout(async () => {
  console.log('GLOBAL TIMEOUT');
  await teardown();
  process.exit(3);
}, 900_000);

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

// [name, mode, overlay, typed, at (block start line), menu item id, kind]
const CASES = [];
for (const at of [109, 653]) {
  for (const typed of [false, true]) {
    for (const id of ['edit.bold', 'edit.heading1']) CASES.push({ mode: 'split', overlay: 'settings', typed, at, id, kind: 'editor' });
  }
}
for (const typed of [false, true]) {
  for (const id of ['edit.bold', 'edit.heading1']) CASES.push({ mode: 'split', overlay: 'palette', typed, at: 109, id, kind: 'editor' });
}
for (const id of ['edit.bold', 'edit.heading1']) CASES.push({ mode: 'preview', overlay: 'settings', typed: false, at: 109, id, kind: 'editor' });
for (const typed of [false, true]) CASES.push({ mode: 'split', overlay: 'settings', typed, at: 109, id: 'view.toggleTheme', kind: 'global' });
for (const id of ['edit.heading1', 'edit.bold']) CASES.push({ mode: 'split', overlay: 'none', typed: false, at: 109, id, kind: 'live' });
for (const c of CASES) {
  const where = c.mode === 'split' ? '分栏' : '预览';
  const what = `at block ${c.at} that ${c.typed ? 'wrote a letter' : 'wrote nothing'}, menu ${c.id}`;
  c.name = c.overlay === 'none'
    ? `${where} no overlay, the session still live ${what}`
    : `${where} ${c.overlay === 'settings' ? '设置' : 'the palette'} open after a session ${what}`;
}

try {
  if (OWN_SERVER) {
    vite = spawn(path.join(ROOT, 'node_modules', '.bin', 'vite'), ['--port', String(PORT), '--strictPort'], {
      cwd: ROOT, stdio: 'ignore', detached: true,
    });
    if (!(await waitForServer(BASE))) throw new Error(`vite did not come up on ${BASE}`);
  }
  console.log(`fs-desk-session: ${BASE}, profile ${PROFILE}`);
  app = await electron.launch({ args: [ROOT, `--user-data-dir=${PROFILE}`], cwd: ROOT, env: { ...process.env, MDR_DEV_URL: BASE }, timeout: 60000 });
  exited = new Promise((res) => app.process().once('exit', (code, signal) => res({ code, signal })));
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
  await page.waitForFunction(() => !!window.__mdr?.app && !!document.querySelector('.cm-content'), null, { timeout: 60000 });
  await page.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
  console.log(`electron ${await app.evaluate(() => process.versions.electron)}, platform ${await page.evaluate(() => window.mdrNative?.platform)}`);
  const menuClick = (id) => app.evaluate(({ Menu }, id) => {
    const it = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!it) return null;
    it.click();
    return it.label;
  }, id);
  const editOn = () => page.evaluate(() => document.querySelector('[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true');
  if (!(await editOn())) {
    await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit'));
    await page.waitForFunction(() => document.querySelector('[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 30000 });
  }
  const state = () => page.evaluate(() => {
    const v = window.__mdr.app.editor.view;
    const h = v.state.selection.main.head;
    const a = document.activeElement;
    return {
      line: v.state.doc.lineAt(h).number,
      pv: Math.round(document.querySelector('.mdr-preview').scrollTop),
      ed: Math.round(v.scrollDOM.scrollTop),
      focus: !a || a === document.body ? 'body' : a.classList.contains('cm-content') ? 'editor' : (a.className || a.tagName),
      settings: !!document.querySelector('.mdr-settings'),
      palette: !!document.querySelector('.mdr-palette:not([hidden])'),
      mode: window.__mdr.app.layout.getMode(),
      theme: window.__mdr.app.theme.resolved(),
    };
  });
  /** The block starting on line `at`, a paragraph, in view near the preview's top: wheeled there from the top. */
  const findBlock = (at) => page.evaluate((at) => {
    const box = document.querySelector('.mdr-preview').getBoundingClientRect();
    const sec = [...document.querySelectorAll('.mdr-preview section.md-block')].find((s) => window.__mdr.app.preview.blockOfElement(s)?.startLine === at);
    const p = sec?.querySelector('p');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    return { top: r.top - box.top, inView: r.top > box.top + 20 && r.top + 20 < box.bottom - 60, x: r.left + 40, y: r.top + Math.min(8, r.height / 2) };
  }, at);
  const putInView = async (at) => {
    const pane = await page.locator('.mdr-preview').boundingBox();
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height * 0.8);
    for (let i = 0; i < 10 && (await page.evaluate(() => document.querySelector('.mdr-preview').scrollTop)) > 0; i++) {
      await page.mouse.wheel(0, -20000);
      await sleep(150);
    }
    await sleep(300);
    const want = await page.evaluate((l) => Math.max(0, window.__mdr.app.preview.lineToScrollTop(l, 0) - 80), at);
    for (let left = want; left > 0; left -= 10000) {
      await page.mouse.wheel(0, Math.min(10000, left));
      await sleep(150);
    }
    await sleep(700);
    // Estimates settle as blocks mount: nudge the paragraph to about 100 px below the pane's top.
    for (let i = 0; i < 4; i++) {
      const b = await findBlock(at);
      if (b?.inView) return b;
      const delta = b ? Math.round(b.top - 100) : 600;
      await page.mouse.wheel(0, delta);
      await sleep(500);
    }
    return findBlock(at);
  };
  /** The lines (1-based, at most 4) that differ from `before`. */
  const changedLines = (before) => page.evaluate((b) => {
    const n = window.__mdr.app.getText().split('\n');
    const out = [];
    for (let i = 0; i < Math.max(b.length, n.length) && out.length < 4; i++) if (b[i] !== n[i]) out.push(i + 1);
    return out;
  }, before);
  /** Whether the block starting on `at` is on screen in the preview, and CodeMirror's head line in the editor. */
  const onScreen = (at) => page.evaluate((at) => {
    const pv = document.querySelector('.mdr-preview').getBoundingClientRect();
    const sec = [...document.querySelectorAll('.mdr-preview section.md-block')].find((s) => window.__mdr.app.preview.blockOfElement(s)?.startLine === at);
    const r = sec?.getBoundingClientRect();
    const v = window.__mdr.app.editor.view;
    const c = v.coordsAtPos(v.state.selection.main.head);
    const sr = v.scrollDOM.getBoundingClientRect();
    return {
      preview: !!r && r.bottom > pv.top && r.top < pv.bottom,
      editor: !!c && c.bottom > sr.top && c.top < sr.bottom,
    };
  }, at);

  for (const c of CASES) {
    if (ONLY && !ONLY.test(c.name)) continue;
    await page.evaluate(async () => {
      const r = await fetch('/test-data/medium.md');
      await window.__mdr.loadText(await r.text(), 'medium.md');
    });
    await sleep(1200);
    await page.evaluate((m) => window.__mdr.mode(m), c.mode);
    await sleep(600);
    for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    // CodeMirror's caret where opening a file leaves it: line 1.
    await page.evaluate(() => window.__mdr.app.editor.view.dispatch({ selection: { anchor: 0 } }));
    const b = await putInView(c.at);
    if (!b?.inView) {
      check(`${c.name}: setup (block ${c.at} in view)`, false, b);
      continue;
    }
    await page.mouse.click(b.x, b.y);
    await sleep(700);
    const sess = await page.evaluate(() => {
      const a = document.activeElement;
      const info = a ? window.__mdr.app.preview.blockOfElement(a) : null;
      return { editable: !!a?.isContentEditable, startLine: info?.startLine ?? -1, lineCount: info?.lineCount ?? 0 };
    });
    if (c.typed) {
      await page.keyboard.type('Q');
      await sleep(500);
    }
    const before = await page.evaluate(() => window.__mdr.app.getText().split('\n'));
    const caret0 = (await state()).line;
    const pref0 = await page.evaluate(() => window.__mdr.app.theme.get());
    if (c.overlay !== 'none') {
      await page.keyboard.press(c.overlay === 'settings' ? 'Meta+Comma' : 'Meta+Shift+P');
      await sleep(500);
    }
    const s0 = await state();
    const opened = c.overlay === 'settings' ? s0.settings : c.overlay === 'palette' ? s0.palette : !s0.settings && !s0.palette;
    const ended = await page.evaluate(() => !document.querySelector('.mdr-preview section.md-block[contenteditable="true"]'));
    const label = await menuClick(c.id);
    await sleep(900);
    const s1 = await state();
    const lines = await changedLines(before);
    const inBlock = (l) => l >= sess.startLine && l < sess.startLine + sess.lineCount;
    const setup = sess.editable && sess.startLine === c.at && opened && ended === (c.overlay !== 'none') && !!label && (c.typed ? inBlock(caret0) : caret0 === 1);
    const moved = { ed: s1.ed - s0.ed, pv: s1.pv - s0.pv };
    const still = Math.abs(moved.ed) <= JUMP && Math.abs(moved.pv) <= JUMP;
    const detail = { label, session: sess, caret: `${caret0}→${s1.line}`, changedLines: lines, focus: s1.focus, settings: s1.settings, palette: s1.palette, mode: `${s0.mode}→${s1.mode}`, moved, theme: `${s0.theme}→${s1.theme}` };
    if (c.kind === 'global') {
      check(`${c.name}: as built — the theme flips, nothing edited, the focus on <body>, neither pane moves`,
        setup && s1.theme !== s0.theme && lines.length === 0 && s1.focus === 'body' && !s1.settings && still, detail);
      await page.evaluate((p) => window.__mdr.app.theme.set(p), pref0);
    } else if (c.kind === 'live' && c.id === 'edit.bold') {
      check(`${c.name}: the session's own ⌘B — nothing written with nothing selected, the session keeps the focus, neither pane moves`,
        setup && lines.length === 0 && /is-editing/.test(s1.focus) && still, detail);
    } else if (c.mode === 'preview') {
      const seen = await onScreen(sess.startLine);
      check(`${c.name}: 分栏 shown, the change lands in the block (line ${c.at}), the block on screen in both panes, the editor focused`,
        setup && s1.mode === 'split' && lines.length === 1 && inBlock(lines[0]) && s1.focus === 'editor' && !s1.settings && seen.preview && seen.editor,
        { ...detail, onScreen: seen });
    } else {
      check(`${c.name}: the change lands in the block (line ${c.at}), not line 1; the editor focused; neither pane moves`,
        setup && lines.length === 1 && inBlock(lines[0]) && s1.focus === 'editor' && !s1.settings && s1.mode === c.mode && still, detail);
    }
    // A session still live ends (its focus goes); whatever is still open goes (the palette stays up under a menu
    // command, as in 0.2.1).
    await page.evaluate(() => { if (document.activeElement?.isContentEditable) document.activeElement.blur(); });
    if (await page.evaluate(() => !!document.querySelector('.mdr-palette:not([hidden])'))) {
      await page.evaluate(() => document.querySelector('.mdr-palette').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
      await sleep(200);
    }
    if (await page.evaluate(() => !!document.querySelector('.mdr-settings'))) {
      await page.keyboard.press('Escape');
      await sleep(200);
    }
  }

  // ---- Fix round 4: the shell's open-file while 设置 or the palette is open (CONTRACT §12.6). The files are written into
  // a folder of the profile directory (removed with it).
  const DOCS = path.join(PROFILE, 'open-file-docs');
  fs.mkdirSync(DOCS, { recursive: true });
  const OPEN_CASES = [
    { mode: 'split', overlay: 'settings', dirty: 'clean' },
    { mode: 'preview', overlay: 'settings', dirty: 'clean' },
    { mode: 'split', overlay: 'settings', dirty: '丢弃' },
    { mode: 'split', overlay: 'settings', dirty: '取消' },
    { mode: 'preview', overlay: 'settings', dirty: '丢弃' },
    { mode: 'split', overlay: 'palette', dirty: 'clean' },
    { mode: 'split', overlay: 'palette', dirty: '丢弃' },
    { mode: 'split', overlay: 'palette', dirty: '取消' },
  ];
  const ostate = () => page.evaluate(() => {
    const s = document.querySelector('.mdr-settings');
    const pal = document.querySelector('.mdr-palette');
    const a = document.activeElement;
    return {
      title: document.title,
      text: window.__mdr.app.getText().slice(0, 16),
      settings: !!s,
      palette: !!pal && !pal.hidden,
      inOverlay: (!!s && s.contains(a)) || (!!pal && !pal.hidden && pal.contains(a)),
      paletteInput: !!pal && !pal.hidden && !!a?.classList.contains('mdr-palette__input'),
      focus: !a || a === document.body ? 'body' : a.classList.contains('cm-content') ? 'editor' : (a.className || a.tagName),
      dialog: document.querySelector('.mdr-dialog')?.textContent ?? null,
      mode: window.__mdr.app.layout.getMode(),
      size: window.__mdr.app.typography.state().size,
    };
  });
  /** Fix round 4b: the question's buttons — label, centre, and whether elementFromPoint there gives that button back
   *  (before the round the palette, z-index 1000, was drawn above the question and a palette item was hit). */
  const questionButtons = () => page.evaluate(() => [...document.querySelectorAll('.mdr-dialog__btn')].map((b) => {
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const el = document.elementFromPoint(x, y);
    const item = el?.closest('.mdr-palette__item');
    return { label: b.textContent, x, y, hit: !!el && (el === b || b.contains(el)), at: item ? `palette item ${item.textContent}` : el ? `${el.tagName}.${String(el.className).split(' ')[0]}` : null };
  }));
  /** A real mouse click (page.mouse, at the centre) on the question's button `label`, then `waitMs`. Returns the buttons
   *  as questionButtons() saw them and what happened meanwhile: every command the registry ran (the palette runs its
   *  items through it) and every change of the document (a load, setDoc, is not one); the text and the editor's version
   *  compared with the moment of the click. */
  const mouseAnswer = async (label, waitMs) => {
    const buttons = await questionButtons();
    await page.evaluate(() => {
      const a = window.__mdr.app;
      const run = a.registry.run;
      const fx = { ran: [], changes: 0, version: a.editor.version, text: a.getText(), run };
      a.registry.run = function (id, ...rest) {
        fx.ran.push(id);
        return run.call(this, id, ...rest);
      };
      fx.off = a.editor.onChanges(() => { fx.changes++; });
      window.__fsMouse = fx;
    });
    const b = buttons.find((x) => x.label === label);
    if (b) await page.mouse.click(b.x, b.y);
    await sleep(waitMs);
    const spy = await page.evaluate(() => {
      const a = window.__mdr.app;
      const fx = window.__fsMouse;
      fx.off();
      a.registry.run = fx.run;
      delete window.__fsMouse;
      return { ran: fx.ran, changes: fx.changes, versionSame: a.editor.version === fx.version, textSame: a.getText() === fx.text };
    });
    return { buttons, clicked: !!b, spy };
  };
  let n = 0;
  for (const c of OPEN_CASES) {
    c.name = `${c.mode === 'split' ? '分栏' : '预览'} ${c.overlay === 'settings' ? '设置' : 'the palette'} open, the shell's open-file of another document, ${c.dirty === 'clean' ? 'clean' : `dirty → ${c.dirty}`}`;
    if (ONLY && !ONLY.test(c.name)) continue;
    n++;
    const B = path.join(DOCS, `b${n}.md`);
    fs.writeFileSync(B, `# B${n} document\n\nsecond paragraph\n`);
    // Whatever a failed case before left open goes first (each case starts with no overlay and no question).
    for (let i = 0; i < 3; i++) {
      const left = await ostate();
      if (!left.settings && !left.palette && !left.dialog) break;
      // A question left up answers Escape only while it has the focus (a palette item that ran under it took the focus).
      if (left.dialog) await page.evaluate(() => document.querySelector('.mdr-dialog')?.focus());
      await page.keyboard.press('Escape');
      await sleep(200);
    }
    await page.evaluate((t) => window.__mdr.loadText(t, 'a.md'), `# A${n} document\n\nfirst paragraph\n`);
    await page.evaluate((m) => window.__mdr.mode(m), c.mode);
    await page.evaluate(() => { window.__mdr.app.typography.resetWindow(); window.__mdr.app.registry.run('view.fontLarger'); });
    await sleep(500);
    for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    if (c.dirty !== 'clean') await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'more' } }); });
    if (c.mode === 'split') await page.evaluate(() => window.__mdr.app.editor.view.focus());
    else await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press(c.overlay === 'settings' ? 'Meta+Comma' : 'Meta+Shift+P');
    await sleep(500);
    const s0 = await ostate();
    if (!(s0.settings || s0.palette) || !s0.inOverlay) {
      check(`${c.name}: setup (the overlay open with the focus inside it)`, false, s0);
      continue;
    }
    await app.evaluate(({ app: a }, p) => { a.emit('open-file', { preventDefault() {} }, p); }, B);
    await sleep(1500);
    let s1 = await ostate();
    if (c.dirty !== 'clean') {
      check(`${c.name}: the 丢弃 question first, the overlay still open under it, the document as it was`,
        !!s1.dialog && (s1.settings || s1.palette) && s1.text.startsWith(`# A${n}`), s1);
      // Fix round 4b: answered with the mouse. Until then a click here landed on the palette (z-index 1000; the question
      // had none) and ran the palette item beneath, while the question stayed up.
      const ans = await mouseAnswer(c.dirty, 1500);
      check(`${c.name}: elementFromPoint at the centre of 取消 and of 丢弃 returns that button`,
        ans.buttons.length === 2 && ans.buttons.every((b) => b.hit), ans.buttons);
      check(`${c.name}: the mouse click on ${c.dirty} ran no command and changed nothing in the document${c.dirty === '丢弃' ? ' before the load' : ''}`,
        ans.clicked && ans.spy.ran.length === 0 && ans.spy.changes === 0, ans.spy);
      s1 = await ostate();
      if (c.dirty === '取消') {
        check(`${c.name}: after 取消 the text and the editor's version are unchanged${c.overlay === 'palette' ? '; the palette\'s input has the focus' : ''}`,
          ans.spy.textSame && ans.spy.versionSame && (c.overlay !== 'palette' || s1.paletteInput), { spy: ans.spy, after: s1 });
      }
    }
    if (c.dirty === '取消') {
      check(`${c.name}: 取消 leaves the overlay open with the focus inside it and the document as it was`,
        (s1.settings || s1.palette) && s1.inOverlay && !s1.dialog && s1.text.startsWith(`# A${n}`) && /^● /.test(s1.title), s1);
      await page.keyboard.press('Escape');
      await sleep(300);
      const s2 = await ostate();
      check(`${c.name}: Escape then closes it`, !s2.settings && !s2.palette, s2);
      // Fix round 4b: the undo history is the one from before the question — ⌘Z in the editor removes the edit made
      // before the open-file and nothing else (a palette item run under the question would be undone first).
      if (s2.focus === 'editor') {
        await page.keyboard.press('Meta+z');
        await sleep(200);
        const u1 = await page.evaluate(() => window.__mdr.app.getText());
        await page.keyboard.press('Meta+z');
        await sleep(200);
        const u2 = await page.evaluate(() => window.__mdr.app.getText());
        check(`${c.name}: the undo history is unchanged (⌘Z removes only the edit made before the open-file)`,
          u1 === `# A${n} document\n\nfirst paragraph\n` && u2 === u1, { u1, u2 });
      } else check(`${c.name}: the undo history is unchanged (setup: the editor has the focus after Escape)`, false, s2);
      continue;
    }
    const focusOk = c.mode === 'split' ? s1.focus === 'editor' : s1.focus !== 'editor' && !s1.inOverlay;
    check(`${c.name}: the overlay closed and b${n}.md shown; ${c.mode === 'split' ? 'the editor has' : 'nothing has'} the focus; mode and size ${s0.size} kept`,
      s1.title === `b${n}.md` && s1.text.startsWith(`# B${n}`) && !s1.settings && !s1.palette && !s1.dialog && focusOk && s1.mode === c.mode && s1.size === s0.size,
      { before: s0, after: s1 });
  }
  await page.evaluate(() => { window.__mdr.app.typography.resetWindow(); window.__mdr.mode('split'); });

  // ---- Fix round 4b: the window's close request with unsaved changes while the palette (or, as a control, 设置) is open.
  // The question (保存 / 不保存 / 取消) must be drawn above the overlay; a mouse click on 取消 keeps the window.
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
  for (const overlay of ['palette', 'settings']) {
    const name = `分栏 ${overlay === 'settings' ? '设置' : 'the palette'} open, the window's close request with unsaved changes, 取消 by mouse`;
    if (ONLY && !ONLY.test(name)) continue;
    for (let i = 0; i < 3; i++) {
      const left = await ostate();
      if (!left.settings && !left.palette && !left.dialog) break;
      // A question left up answers Escape only while it has the focus (a palette item that ran under it took the focus).
      if (left.dialog) await page.evaluate(() => document.querySelector('.mdr-dialog')?.focus());
      await page.keyboard.press('Escape');
      await sleep(200);
    }
    await page.evaluate(() => window.__mdr.loadText('# C document\n\nclose paragraph\n', 'c.md'));
    await page.evaluate(() => window.__mdr.mode('split'));
    await sleep(500);
    for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'more' } }); });
    // The shell asks only while it knows the document is dirty (the renderer reports it).
    await page.waitForFunction(() => document.title.startsWith('●'), null, { timeout: 8000 }).catch(() => {});
    await sleep(300);
    await page.evaluate(() => window.__mdr.app.editor.view.focus());
    await page.keyboard.press(overlay === 'settings' ? 'Meta+Comma' : 'Meta+Shift+P');
    await sleep(500);
    const s0 = await ostate();
    const text0 = await page.evaluate(() => window.__mdr.app.getText());
    if (!(s0.settings || s0.palette) || !s0.inOverlay) {
      check(`${name}: setup (the overlay open with the focus inside it)`, false, s0);
      continue;
    }
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
    await page.waitForSelector('.mdr-dialog', { timeout: 8000 }).catch(() => {});
    await sleep(300);
    const q = await ostate();
    check(`${name}: the close question is up, the overlay still open under it`,
      !!q.dialog && q.dialog.includes('有未保存的更改') && (overlay === 'settings' ? q.settings : q.palette), q);
    const ans = await mouseAnswer('取消', 1500);
    check(`${name}: elementFromPoint at the centre of 不保存, 取消 and 保存 returns that button`,
      ans.buttons.length === 3 && ans.buttons.every((b) => b.hit), ans.buttons);
    check(`${name}: the mouse click on 取消 ran no command and changed nothing in the document`,
      ans.clicked && ans.spy.ran.length === 0 && ans.spy.changes === 0 && ans.spy.textSame && ans.spy.versionSame, ans.spy);
    const s1 = await ostate();
    const n1 = await windows();
    const text1 = await page.evaluate(() => window.__mdr.app.getText());
    check(`${name}: the window stays open, the question is gone, ${overlay === 'settings' ? '设置 open with the focus inside it' : 'the palette open with its input focused'}, the document as it was`,
      n1 === 1 && !s1.dialog && (overlay === 'settings' ? s1.settings && s1.inOverlay : s1.palette && s1.paletteInput) && text1 === text0 && /^● /.test(s1.title),
      { windows: n1, after: s1 });
    await page.keyboard.press('Escape');
    await sleep(300);
  }

  // ---- Fix round 4d: the close question answered by a mouse click on its backdrop, outside its box, against Escape.
  /** The focused element, named. */
  const focusName = () => page.evaluate(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return 'body';
    if (e.classList.contains('cm-content')) return 'the editor';
    if (e.classList.contains('mdr-palette__input')) return "the palette's input";
    if (e.closest('.mdr-palette')) return `the palette: ${String(e.className).split(' ')[0] || e.tagName}`;
    if (e.classList.contains('mdr-settings')) return '设置 (its root)';
    if (e.closest('.mdr-settings')) return `设置: ${e.tagName.toLowerCase()}${e.type ? `[${e.type}]` : ''}`;
    if (e.closest('.mdr-dialog-backdrop')) return `the question: ${e.textContent}`;
    return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`;
  });
  /** A point of the first visible element of `sel` outside the question's box, and whether its backdrop is hit there. */
  const backdropPoint = (sel) => page.evaluate((sel) => {
    const box = document.querySelector('.mdr-dialog').getBoundingClientRect();
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const x = r.left + Math.min(r.width / 2, 40);
      const y = r.top + r.height / 2;
      if (!(x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2)) continue;
      const at = document.elementFromPoint(x, y);
      return { x: Math.round(x), y: Math.round(y), label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 16), onBackdrop: !!at && at.classList.contains('mdr-dialog-backdrop') };
    }
    return null;
  }, sel);
  const paletteValue = () => page.evaluate(() => {
    const pal = document.querySelector('.mdr-palette');
    return pal && !pal.hidden ? document.querySelector('.mdr-palette__input').value : null;
  });
  // [overlay, how the question is answered: 'Escape' or the element the backdrop click is over, its selector]
  const CLOSE_4D = [
    ['palette', 'Escape', null],
    ['palette', 'its list', '.mdr-palette__item'],
    ['palette', 'its input', '.mdr-palette__input'],
    ['settings', 'Escape', null],
    ['settings', '跟随系统', '.mdr-settings__seg-item'],
    ['settings', 'its title', '.mdr-settings__title'],
  ];
  const afterEscape = {};
  for (const [overlay, how, sel] of CLOSE_4D) {
    const name = `分栏 ${overlay === 'settings' ? '设置' : 'the palette'} open, the window's close request with unsaved changes, ${how === 'Escape' ? 'Escape' : `a mouse click on the question's backdrop over ${how}`}`;
    if (ONLY && !ONLY.test(name)) continue;
    for (let i = 0; i < 3; i++) {
      const left = await ostate();
      if (!left.settings && !left.palette && !left.dialog) break;
      // Whatever is left up answers Escape only while it has the focus (before the round a backdrop click left the
      // palette or 设置 open with the focus on body).
      await page.evaluate(() => (document.querySelector('.mdr-dialog') ?? document.querySelector('.mdr-palette:not([hidden]) .mdr-palette__input') ?? document.querySelector('.mdr-settings'))?.focus());
      await page.keyboard.press('Escape');
      await sleep(200);
    }
    await page.evaluate(() => window.__mdr.loadText('# D document\n\nclose paragraph\n', 'd.md'));
    await page.evaluate(() => window.__mdr.mode('split'));
    await sleep(500);
    for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'more' } }); });
    await page.waitForFunction(() => document.title.startsWith('●'), null, { timeout: 8000 }).catch(() => {});
    await sleep(300);
    await page.evaluate(() => window.__mdr.app.editor.view.focus());
    await page.keyboard.press(overlay === 'settings' ? 'Meta+Comma' : 'Meta+Shift+P');
    await sleep(500);
    const s0 = await ostate();
    const f0 = await focusName();
    const text0 = await page.evaluate(() => window.__mdr.app.getText());
    if (!(s0.settings || s0.palette) || !s0.inOverlay) {
      check(`${name}: setup (the overlay open with the focus inside it)`, false, s0);
      continue;
    }
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
    await page.waitForSelector('.mdr-dialog', { timeout: 8000 }).catch(() => {});
    await sleep(300);
    const q = await ostate();
    if (!q.dialog?.includes('有未保存的更改')) {
      check(`${name}: setup (the close question is up)`, false, q);
      continue;
    }
    await page.evaluate(() => {
      const a = window.__mdr.app;
      const fx = { ran: [], run: a.registry.run };
      a.registry.run = function (id, ...rest) {
        fx.ran.push(id);
        return fx.run.call(this, id, ...rest);
      };
      window.__fs4d = fx;
    });
    let pt = null;
    let mid = null;
    if (how === 'Escape') await page.keyboard.press('Escape'); // the question's 保存 has the focus
    else {
      pt = await backdropPoint(sel);
      if (pt?.onBackdrop) {
        // The click does nothing (CONTRACT §12.7, since the outside-press round); Escape then answers, as in the other run.
        await page.mouse.click(pt.x, pt.y);
        await sleep(800);
        mid = { state: await ostate(), focus: await focusName(), windows: await windows(), text: await page.evaluate(() => window.__mdr.app.getText()) };
        await page.keyboard.press('Escape');
      }
    }
    await sleep(1500);
    const ran = await page.evaluate(() => {
      const fx = window.__fs4d;
      window.__mdr.app.registry.run = fx.run;
      delete window.__fs4d;
      return fx.ran;
    });
    const s1 = await ostate();
    const f1 = await focusName();
    const n1 = await windows();
    const text1 = await page.evaluate(() => window.__mdr.app.getText());
    if (how !== 'Escape' && !pt?.onBackdrop) {
      check(`${name}: setup (a point of ${how} outside the question's box, with the backdrop on top there)`, false, pt);
      continue;
    }
    if (how !== 'Escape') {
      check(`${name}: the click does nothing — the question stays up with the keyboard on 保存, one window, the document as it was`,
        !!mid && mid.windows === 1 && !!mid.state.dialog?.includes('有未保存的更改') && mid.focus === 'the question: 保存' && mid.text === text0, { pt, mid });
    }
    check(`${name}: ${how === 'Escape' ? 'answers' : 'Escape then answers'} 取消 — the window stays open, the question is gone, ${overlay === 'settings' ? '设置' : 'the palette'} still open, the document as it was, no command run`,
      n1 === 1 && !s1.dialog && (overlay === 'settings' ? s1.settings : s1.palette) && text1 === text0 && /^● /.test(s1.title) && ran.length === 0,
      { pt, windows: n1, after: s1, ran });
    if (how === 'Escape') afterEscape[overlay] = f1;
    check(`${name}: the focus ends where Escape leaves it, on the element focused before the question (${f0})`,
      f1 === f0 && (how === 'Escape' || f1 === afterEscape[overlay]), { before: f0, after: f1, escape: afterEscape[overlay] ?? null });
    // The next key lands in the overlay (the palette's input, 设置's Tab trap), whose Escape then closes it.
    let lands;
    if (overlay === 'palette') {
      const v0 = await paletteValue();
      await page.keyboard.type('k');
      await sleep(250);
      const v1 = await paletteValue();
      lands = v0 === '' && v1 === 'k';
    } else {
      await page.keyboard.press('Tab');
      await sleep(250);
      lands = (await focusName()).startsWith('设置: ');
    }
    await page.keyboard.press('Escape');
    await sleep(300);
    const s2 = await ostate();
    check(`${name}: the next key lands in ${overlay === 'settings' ? '设置 (Tab: its trap)' : "the palette's input (a letter)"}, and Escape then closes it`,
      lands && !s2.settings && !s2.palette, { lands, after: s2 });
  }

  // ---- Fix round 4e: presses with the other buttons, and the keyboard in the close question.
  // The main process counts the context menus the page asks for (a contextmenu event nobody prevented): none may come.
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.__fs4eMenus = 0;
    BrowserWindow.getAllWindows()[0].webContents.on('context-menu', () => { globalThis.__fs4eMenus++; });
  });
  const menus = () => app.evaluate(() => globalThis.__fs4eMenus);
  /** A real press at `pt`: the right button, or ⌃ with the left one (page.mouse; Control held). */
  const press4e = async (how, pt) => {
    await page.mouse.move(pt.x, pt.y);
    if (how === 'ctrl-left') await page.keyboard.down('Control');
    await page.mouse.down({ button: how === 'right' ? 'right' : 'left' });
    await sleep(60);
    await page.mouse.up({ button: how === 'right' ? 'right' : 'left' });
    if (how === 'ctrl-left') await page.keyboard.up('Control');
  };
  /** A point over the editor's text — inside a glyph row of a line of 8 characters or more (the line's text rects, not
   *  its box, which runs on past the text) — outside `boxSel`, where `backdropCls` is what is hit. */
  const textPoint = (boxSel, backdropCls) => page.evaluate(([boxSel, backdropCls]) => {
    const box = document.querySelector(boxSel).getBoundingClientRect();
    for (const el of document.querySelectorAll('.cm-line')) {
      if (el.textContent.trim().length < 8) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const r of range.getClientRects()) {
        if (r.width < 30 || r.height < 4 || r.bottom > innerHeight - 30) continue;
        const y = r.top + r.height / 2;
        for (const x of [r.left + 20, box.right + 30, (r.left + r.right) / 2]) {
          if (x < r.left + 10 || x > r.right - 10) continue;
          if (!(x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2)) continue;
          const at = document.elementFromPoint(x, y);
          if (!at?.classList.contains(backdropCls)) continue;
          return { x: Math.round(x), y: Math.round(y), label: el.textContent.trim().slice(0, 12), onBackdrop: true };
        }
      }
    }
    return null;
  }, [boxSel, backdropCls]);
  const editorSel = () => page.evaluate(() => { const s = window.__mdr.app.editor.view.state.selection.main; return [s.anchor, s.head, String(getSelection())]; });
  /** Whatever is left up closed with Escape (the focus put inside it first). */
  const closeLeft = async () => {
    for (let i = 0; i < 3; i++) {
      const left = await ostate();
      if (!left.settings && !left.palette && !left.dialog) break;
      await page.evaluate(() => (document.querySelector('.mdr-dialog') ?? document.querySelector('.mdr-palette:not([hidden]) .mdr-palette__input') ?? document.querySelector('.mdr-settings'))?.focus());
      await page.keyboard.press('Escape');
      await sleep(200);
    }
  };
  /** A dirty document E, 分栏, the editor's caret on line 3 column 2, then `overlay` opened from the keyboard. */
  const setup4e = async (overlay) => {
    await closeLeft();
    // 40 long lines: text below 设置's box and to its right, under every backdrop.
    await page.evaluate(() => window.__mdr.loadText(['# E document', ...Array.from({ length: 40 }, (_, i) => `close paragraph ${i + 1}, long enough to run under the panel and on beyond its right edge`)].join('\n\n') + '\n', 'e.md'));
    await page.evaluate(() => window.__mdr.mode('split'));
    await sleep(500);
    for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'more' } }); });
    await page.waitForFunction(() => document.title.startsWith('●'), null, { timeout: 8000 }).catch(() => {});
    await sleep(300);
    await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(3).from + 2 } }); });
    if (overlay !== 'none') {
      await page.keyboard.press(overlay === 'settings' ? 'Meta+Comma' : 'Meta+Shift+P');
      await sleep(500);
    }
  };
  const afterEscape4e = {};
  // [overlay under the close question, how the question is answered]
  for (const [overlay, how] of [['palette', 'Escape'], ['palette', 'right'], ['palette', 'ctrl-left'], ['settings', 'Escape'], ['settings', 'right'], ['settings', 'ctrl-left']]) {
    const name = `分栏 ${overlay === 'settings' ? '设置' : 'the palette'} open, the window's close request with unsaved changes, ${how === 'Escape' ? 'Escape (round 4e)' : `${how === 'right' ? 'a right press' : 'a ⌃-left press'} on the question's backdrop over the editor's text`}`;
    if (ONLY && !ONLY.test(name)) continue;
    await setup4e(overlay);
    const s0 = await ostate();
    const f0 = await focusName();
    const sel0 = await editorSel();
    const text0 = await page.evaluate(() => window.__mdr.app.getText());
    if (!(s0.settings || s0.palette) || !s0.inOverlay) {
      check(`${name}: setup (the overlay open with the focus inside it)`, false, s0);
      continue;
    }
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
    await page.waitForSelector('.mdr-dialog', { timeout: 8000 }).catch(() => {});
    await sleep(300);
    if (!(await ostate()).dialog?.includes('有未保存的更改')) {
      check(`${name}: setup (the close question is up)`, false, await ostate());
      continue;
    }
    const m0 = await menus();
    await page.evaluate(() => {
      const a = window.__mdr.app;
      const fx = { ran: [], run: a.registry.run };
      a.registry.run = function (id, ...rest) {
        fx.ran.push(id);
        return fx.run.call(this, id, ...rest);
      };
      window.__fs4e = fx;
    });
    let pt = null;
    let mid = null;
    if (how === 'Escape') await page.keyboard.press('Escape');
    else {
      pt = await textPoint('.mdr-dialog', 'mdr-dialog-backdrop');
      if (pt?.onBackdrop) {
        // The press does nothing (CONTRACT §12.7, since the outside-press round); Escape then answers, as in the other run.
        await press4e(how, pt);
        await sleep(800);
        mid = { state: await ostate(), focus: await focusName(), windows: await windows(), sel: await editorSel(), menus: (await menus()) - m0 };
        await page.keyboard.press('Escape');
      }
    }
    await sleep(1500);
    const ran = await page.evaluate(() => {
      const fx = window.__fs4e;
      window.__mdr.app.registry.run = fx.run;
      delete window.__fs4e;
      return fx.ran;
    });
    if (how !== 'Escape' && !pt?.onBackdrop) {
      check(`${name}: setup (a point of the editor's text outside the question's box, with its backdrop on top there)`, false, pt);
      continue;
    }
    const s1 = await ostate();
    const f1 = await focusName();
    const sel1 = await editorSel();
    const n1 = await windows();
    const text1 = await page.evaluate(() => window.__mdr.app.getText());
    const m1 = await menus();
    if (how !== 'Escape') {
      check(`${name}: the press does nothing — the question stays up with the keyboard on 保存, one window, the editor's and the page's selection unchanged, no context menu asked for`,
        !!mid && mid.windows === 1 && !!mid.state.dialog?.includes('有未保存的更改') && mid.focus === 'the question: 保存' && JSON.stringify(mid.sel) === JSON.stringify(sel0) && mid.menus === 0, { pt, mid });
    }
    check(`${name}: ${how === 'Escape' ? 'answers' : 'Escape then answers'} 取消 — the window stays open, the question is gone, ${overlay === 'settings' ? '设置' : 'the palette'} still open, the document as it was, no command run, no context menu asked for`,
      n1 === 1 && !s1.dialog && (overlay === 'settings' ? s1.settings : s1.palette) && text1 === text0 && /^● /.test(s1.title) && ran.length === 0 && m1 === m0,
      { pt, windows: n1, after: s1, ran, menus: m1 - m0 });
    if (how === 'Escape') afterEscape4e[overlay] = f1;
    check(`${name}: the focus ends where Escape leaves it (${f0}); the editor's selection and the page's selection unchanged`,
      f1 === f0 && (how === 'Escape' || f1 === afterEscape4e[overlay]) && JSON.stringify(sel1) === JSON.stringify(sel0),
      { before: f0, after: f1, escape: afterEscape4e[overlay] ?? null, sel: [sel0, sel1] });
    let lands;
    if (overlay === 'palette') {
      const v0 = await paletteValue();
      await page.keyboard.type('k');
      await sleep(250);
      lands = v0 === '' && (await paletteValue()) === 'k';
    } else {
      await page.keyboard.press('Tab');
      await sleep(250);
      lands = (await focusName()).startsWith('设置: ');
    }
    await page.keyboard.press('Escape');
    await sleep(300);
    const s2 = await ostate();
    check(`${name}: the next key lands in ${overlay === 'settings' ? '设置 (Tab: its trap)' : "the palette's input (a letter)"}, and Escape then closes it`,
      lands && !s2.settings && !s2.palette && (await page.evaluate(() => window.__mdr.app.getText())) === text0, { lands, after: s2 });
  }
  // 设置's own backdrop: a right press over the editor's text does nothing (CONTRACT §12.7, since the outside-press round:
  // 设置 stays open with the keyboard, no context menu); Escape then closes it as Escape alone does — the focus back in
  // the editor with its caret where it was (no word selected under the pointer), and a letter typed next lands there.
  const settingsRuns = {};
  for (const how of ['Escape', 'right']) {
    const name = `分栏 设置 open, ${how === 'Escape' ? 'Escape (round 4e)' : "a right press on its backdrop over the editor's text"}`;
    if (ONLY && !ONLY.test(name)) continue;
    await setup4e('settings');
    const s0 = await ostate();
    if (!s0.settings || !s0.inOverlay) {
      check(`${name}: setup (设置 open with the focus inside it)`, false, s0);
      continue;
    }
    const m0 = await menus();
    let pt = null;
    let mid = null;
    if (how === 'Escape') await page.keyboard.press('Escape');
    else {
      pt = await textPoint('.mdr-settings', 'mdr-settings-backdrop');
      if (pt?.onBackdrop) {
        await press4e('right', pt);
        await sleep(600);
        mid = { open: (await ostate()).settings, focus: await focusName(), menus: (await menus()) - m0 };
        await page.keyboard.press('Escape');
      }
    }
    await sleep(600);
    if (how !== 'Escape' && !pt?.onBackdrop) {
      check(`${name}: setup (a point of the editor's text outside 设置, with its backdrop on top there)`, false, pt);
      continue;
    }
    const s1 = await ostate();
    const f1 = await focusName();
    const sel1 = await editorSel();
    const m1 = await menus();
    const t1 = await page.evaluate(() => window.__mdr.app.getText());
    await page.keyboard.type('k');
    await sleep(250);
    const t2 = await page.evaluate(() => window.__mdr.app.getText());
    let at = 0;
    while (at < t1.length && t1[at] === t2[at]) at++;
    settingsRuns[how] = { mid, closed: !s1.settings, focus: f1, sel: sel1, menus: m1 - m0, typed: t2.length - t1.length, at };
    if (how === 'Escape') continue;
    const e = settingsRuns.Escape;
    const r = settingsRuns.right;
    check(`${name}: does nothing — 设置 stays open with the keyboard in it, no context menu asked for`,
      !!r.mid && r.mid.open === true && r.mid.focus.startsWith('设置') && r.mid.menus === 0, { pt, mid: r.mid });
    check(`${name}: Escape then closes it as Escape alone does — the focus in ${e?.focus}, the editor's caret and the page's selection as after Escape, no context menu asked for; a letter typed next lands where it does after Escape (inserted, nothing replaced)`,
      !!e && r.closed && e.closed && r.focus === e.focus && JSON.stringify(r.sel) === JSON.stringify(e.sel) && r.menus === 0 && r.typed === 1 && e.typed === 1 && r.at === e.at,
      { pt, escape: e, right: r });
  }
  // Tab and Shift-Tab ×1..4 in the close question cycle its buttons (保存 focused first; DOM order 不保存 取消 保存); the app's
  // keys then change nothing behind it, and Escape answers 取消.
  for (const shift of [false, true]) {
    const name = `分栏 the palette open, the window's close request with unsaved changes, ${shift ? 'Shift-Tab' : 'Tab'} ×1..4 in the question`;
    if (ONLY && !ONLY.test(name)) continue;
    await setup4e('palette');
    const text0 = await page.evaluate(() => window.__mdr.app.getText());
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
    await page.waitForSelector('.mdr-dialog', { timeout: 8000 }).catch(() => {});
    await sleep(300);
    const path0 = await focusName();
    const path = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab');
      await sleep(80);
      path.push(await focusName());
    }
    const expected = (shift ? ['取消', '不保存', '保存', '取消'] : ['不保存', '取消', '保存', '不保存']).map((l) => `the question: ${l}`);
    check(`${name}: from 保存 the focus cycles the question's buttons, round`, path0 === 'the question: 保存' && JSON.stringify(path) === JSON.stringify(expected), { from: path0, path, expected });
    const size0 = await page.evaluate(() => window.__mdr.app.typography.state().size);
    for (const k of ['Meta+KeyB', 'Meta+Equal', 'Meta+KeyZ']) {
      await page.keyboard.press(k);
      await sleep(150);
    }
    const s1 = await ostate();
    const after = await page.evaluate(() => ({ text: window.__mdr.app.getText(), size: window.__mdr.app.typography.state().size }));
    check(`${name}: then ⌘B, ⌘= and ⌘Z change nothing behind it (the document, the size), the question still up with the focus on ${expected[3].slice(14)}`,
      !!s1.dialog && after.text === text0 && after.size === size0 && (await focusName()) === expected[3], { after, size0, dialog: !!s1.dialog, focus: await focusName() });
    await page.keyboard.press('Escape');
    await sleep(1000);
    const s2 = await ostate();
    check(`${name}: Escape then answers 取消 — one window, the palette open with its input focused`, (await windows()) === 1 && !s2.dialog && s2.palette && s2.paletteInput, s2);
    await page.keyboard.press('Escape');
    await sleep(300);
  }

  check('no page errors', errors.length === 0, errors);
} catch (err) {
  failures.push(String(err?.stack ?? err));
  console.log('FAIL ', err);
} finally {
  clearTimeout(KILL);
  await teardown();
}
console.log(`fs-desk-session: ${pass} PASS, ${failures.length} FAIL${failures.length ? '' : ' — ALL PASSED'}`);
process.exit(failures.length ? 1 : 0);
