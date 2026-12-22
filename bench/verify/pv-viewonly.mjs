// bench/verify/pv-viewonly.mjs — CONTRACT §12.11 in real Chromium: 预览 is for reading. No editor command (加粗 …
// 正文, 切换任务项, 查找, 跳转到行) acts there from its key, the palette, the toolbar or the desktop's native menu (a fake
// window.mdrNative, as bench/verify/native-bridge.mjs injects one); undo / redo stay, in place. With 预览可编辑 on, a
// session keeps its own formatting (the toolbar's 加粗 goes to it) and nothing else acts, during it or after it. 分栏 is
// the control: its keys and menu items act as before. The session's link box (⌘K) leaves the focus where it went (the
// palette, 设置, a question, the editor pane), an overlay opened from it acts as from the session's block, and an input
// method composing in it keeps its own Enter and Escape, as in the palette, 查找 and the editor (G, in 分栏). The box opens
// wholly inside the pane (E14); no field of the app takes a text replacement from the system (G6, §12.13). Also records
// whether Chromium leaves the focus in the hidden editor after a switch to 预览 (the editor's keymap then consumes a
// refused key, src/editor/keymap.ts).
// Run: node bench/verify/pv-viewonly.mjs   (its own `vite --port 5347 --strictPort`; it never stops a server it did
// not start: a taken port is an error. MDR_PORT overrides the port, never 5173 / 5199. MDR_SHOTS=<dir> saves screenshots.)
import { chromium } from '@playwright/test';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.MDR_PORT) || 5347;
if (PORT === 5173 || PORT === 5199) throw new Error(`port ${PORT} belongs to someone else`);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.MDR_SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
let passes = 0;
const check = (name, ok, detail = '') => {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};
const note = (name, detail) => console.log(`NOTE  ${name}  — ${detail}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const diff = (a, b) => (same(a, b) ? '' : `${JSON.stringify(a)} → ${JSON.stringify(b)}`);

// ---- our own server: refuse a taken port, stop only our child
const listening = (port) => {
  try { return execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, { encoding: 'utf8' }).trim() !== ''; } catch { return false; }
};
if (listening(PORT)) {
  console.log(`FAIL  port ${PORT} is taken by another process; not touching it (set MDR_PORT)`);
  process.exit(2);
}
let server = null;
const stopServer = () => {
  if (!server) return;
  try { process.kill(-server.pid, 'SIGKILL'); } catch { /* gone */ }
  try { server.kill('SIGKILL'); } catch { /* gone */ }
  server = null;
};
process.on('exit', stopServer);
process.on('SIGINT', () => { stopServer(); process.exit(130); });
const killer = setTimeout(() => { console.log('FAIL  global timeout (4 min)'); stopServer(); process.exit(2); }, 4 * 60_000);

async function startServer() {
  server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, BROWSER: 'none' },
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`vite exited early:\n${log}`);
    try { if ((await fetch(`${BASE}/`)).ok) return; } catch { /* not yet */ }
    await sleep(150);
  }
  throw new Error(`vite not up on :${PORT}\n${log}`);
}

// ---- the page side
/** The desktop bridge (src/shared/native.ts), faked: the native menu is window.__fake.emitCommand(id). */
const FAKE = () => {
  const cmdCbs = [];
  window.__fake = { emitCommand: (id) => cmdCbs.slice().forEach((cb) => cb(id)) };
  window.mdrNative = {
    platform: 'darwin',
    version: '0.3.0',
    openDialog: async () => null,
    saveDialog: async () => null,
    readFile: async (path) => { throw { code: 'ENOENT', message: `${path} 不存在` }; },
    writeFile: async () => ({ lastModified: 2 }),
    pathForFile: () => null,
    onOpenFile: () => () => {},
    onCommand(cb) {
      cmdCbs.push(cb);
      return () => cmdCbs.splice(cmdCbs.indexOf(cb), 1);
    },
    resolveClose() {},
    setDocumentState() {},
    addRecent() {},
  };
  // Every keydown as it leaves the window (bubble phase): whether the app consumed it.
  window.__kd = [];
  window.addEventListener('keydown', (e) => window.__kd.push({ key: e.key, prevented: e.defaultPrevented }));
};

const TXT = '第一行文字\n\n第二段文字，用来编辑。\n\n- [ ] 任务\n';
const EDITOR_KEYS = [
  ['加粗', 'Meta+b'], ['斜体', 'Meta+i'], ['行内代码', 'Meta+e'], ['链接', 'Meta+k'],
  ['标题 1', 'Meta+1'], ['标题 6', 'Meta+6'], ['正文', 'Meta+0'], ['切换任务项', 'Meta+Shift+x'],
  ['查找', 'Meta+f'], ['跳转到行', 'Meta+Alt+g'],
];
const EDITOR_IDS = [
  'edit.bold', 'edit.italic', 'edit.code', 'edit.link', 'edit.heading1', 'edit.heading2', 'edit.heading3',
  'edit.heading4', 'edit.heading5', 'edit.heading6', 'edit.paragraph', 'edit.toggleTask', 'edit.find', 'edit.gotoLine',
];
const TOOLBAR_EDITOR_IDS = ['edit.bold', 'edit.italic', 'edit.code', 'edit.link', 'edit.heading1', 'edit.heading2', 'edit.heading3'];
const FORMAT_IDS = ['edit.bold', 'edit.italic', 'edit.code', 'edit.link'];

let browser = null;
const pageErrors = [];

/** A fresh context (its own storage) with the fake bridge, the app booted in `mode` with 预览可编辑 `edit`, TXT loaded. */
async function boot(mode, edit, from = browser) {
  const context = await from.newContext({ viewport: { width: 1280, height: 820 } });
  await context.addInitScript(FAKE);
  await context.addInitScript((on) => { try { localStorage.setItem('mdr.previewEdit', on ? '1' : '0'); } catch { /* */ } }, edit);
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e && e.stack ? e.stack : e)));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`console: ${m.text()}`); });
  await page.goto(`${BASE}/?mode=${mode}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__mdr, null, { timeout: 60_000 });
  await page.evaluate((t) => window.__mdr.loadText(t, 'doc.md'), TXT);
  await page.evaluate(() => window.__mdr.waitIdle());
  if (edit) {
    // The editing module is installed (the switch shows on only once it is).
    await page.waitForFunction(() => document.querySelector('.mdr-toolbar__btn[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 15_000 });
  }
  await sleep(200);
  return { context, page };
}

const state = (page) => page.evaluate(() => {
  const a = window.__mdr.app;
  const el = document.activeElement;
  const s = a.editor.view.state.selection.main;
  return {
    text: a.getText(),
    mode: a.layout.getMode(),
    sel: [s.anchor, s.head],
    panel: !!a.editor.view.dom.querySelector('.cm-panel'),
    focus: el ? `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join('.')}` : 'none',
    editorFocused: a.editor.hasFocus(),
    hints: [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent).filter((t) => t.includes('不可用')).length,
  };
});
const settle = async (page, ms = 120) => { await sleep(ms); await page.evaluate(() => window.__mdr.waitIdle()); };
const lastKey = (page) => page.evaluate(() => window.__kd.at(-1) ?? null);
const blurAll = (page) => page.evaluate(() => { document.activeElement?.blur?.(); });
const ariaDisabled = (page, ids) => page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
  const b = document.querySelector(`.mdr-toolbar__btn[data-cmd="${id}"]`);
  return [id, b ? { aria: b.getAttribute('aria-disabled') === 'true', disabled: b.disabled } : null];
})), ids);
/** A click point on the first character of `needle` in the preview (or in the pane `sel`). */
const textPoint = (page, needle, sel = '.mdr-preview') => page.evaluate(([needle, sel]) => {
  const pane = document.querySelector(sel);
  const w = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const i = n.data.indexOf(needle);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, i + 1);
    const rect = r.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return null;
}, [needle, sel]);
/** Selects `needle` inside the block being edited. */
const selectInSession = (page, needle) => page.evaluate((needle) => {
  const el = document.querySelector('.mdr-preview .is-editing');
  if (!el) return false;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const i = n.data.indexOf(needle);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, i + needle.length);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    return true;
  }
  return false;
}, needle);
const editing = (page) => page.evaluate(() => !!document.querySelector('.mdr-preview .is-editing[contenteditable]'));
async function startSession(page, needle) {
  const pt = await textPoint(page, needle);
  if (!pt) return false;
  await page.mouse.click(pt.x, pt.y);
  for (let i = 0; i < 40 && !(await editing(page)); i++) await sleep(50);
  return editing(page);
}

/** A real press on a toolbar button, whatever lies over it (page.click would wait 30 s under an open palette). */
async function pressButton(page, id) {
  const pt = await page.evaluate((id) => {
    const r = document.querySelector(`.mdr-toolbar__btn[data-cmd="${id}"]`).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, id);
  await page.mouse.click(pt.x, pt.y);
  await settle(page);
}
/** TXT again, nothing focused. */
async function reload(page, text = TXT) {
  await page.evaluate((t) => window.__mdr.loadText(t, 'doc.md'), text);
  await settle(page);
  await blurAll(page);
}
/** A session in the block of `word` (`typed` first), `word` selected in it, its link box open with the focus. */
async function openLinkBox(page, typed = '', word = '第二段') {
  if (!(await startSession(page, word))) return false;
  if (typed) await page.keyboard.type(typed);
  if (!(await selectInSession(page, word))) return false;
  await page.keyboard.press('Meta+k');
  await settle(page, 150);
  return page.evaluate(() => !!document.activeElement?.closest('.mdr-preview__link-input') && !!document.querySelector('.mdr-preview .is-editing[contenteditable]'));
}
/** Where a session, its link box and the palette stand now (one read, no wait). */
const READ_PALETTE = (ids) => ({
  open: !document.querySelector('.mdr-palette').hidden,
  field: document.activeElement === document.querySelector('.mdr-palette__input'),
  live: !!document.querySelector('.mdr-preview .is-editing[contenteditable]'),
  box: !!document.querySelector('.mdr-preview__link-input'),
  dimmed: ids.every((id) => !!document.querySelector(`.mdr-palette__item[data-cmd="${id}"]`)?.classList.contains('is-disabled')),
});
/** The block being edited: whether it has the focus, and what is selected in it. */
const inBlock = (page) => page.evaluate(() => {
  const el = document.querySelector('.mdr-preview .is-editing[contenteditable]');
  return { focus: !!el && document.activeElement === el, sel: getSelection().toString(), box: !!document.querySelector('.mdr-preview__link-input') };
});
/** An input method, by CDP: `compose` shows its letters in the focused field, `key` is a key it takes meanwhile, as
 *  Chromium on macOS sends it (keyCode 229); it resolves to what the page saw, [keyCode, isComposing]. */
async function inputMethod(page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    compose: (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
    commit: (text) => cdp.send('Input.insertText', { text }),
    async key(key) {
      const seen = page.evaluate((key) => new Promise((r) => addEventListener('keydown', (e) => { if (e.key === key) r([e.keyCode, e.isComposing]); }, { capture: true, once: true })), key);
      await settle(page, 50);
      for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: 229 });
      const got = await seen;
      await settle(page, 150);
      return got;
    },
    detach: () => cdp.detach(),
  };
}

async function main() {
  await startServer();
  browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  // ================================================================ 预览, 预览可编辑 off
  {
    const { context, page } = await boot('preview', false);
    check('A0 starts in 预览 with the switch off', (await state(page)).mode === 'preview');
    await blurAll(page);
    for (const [name, key] of EDITOR_KEYS) {
      const before = await state(page);
      await page.keyboard.press(key);
      await settle(page);
      const after = await state(page);
      const k = await lastKey(page);
      check(`A1 ${name} (${key}) at <body> in 预览: consumed, nothing changes`, !!k?.prevented && same(before, after), `${k?.prevented ? '' : 'not consumed; '}${diff(before, after)}`);
    }
    // The preview clicked (the reader's place): the same keys from there.
    const pt = await textPoint(page, '第二段');
    await page.mouse.click(pt.x, pt.y);
    for (const [name, key] of [EDITOR_KEYS[0], EDITOR_KEYS[4], EDITOR_KEYS[8]]) {
      const before = await state(page);
      await page.keyboard.press(key);
      await settle(page);
      check(`A2 ${name} after a click in the preview: nothing changes`, same(before, await state(page)), diff(before, await state(page)));
    }

    // The palette: runnable commands first, the editor commands dimmed at the end; none runs.
    await page.keyboard.press('Meta+Shift+p');
    await page.waitForSelector('.mdr-palette:not([hidden])');
    const items = await page.evaluate(() => [...document.querySelectorAll('.mdr-palette__item')].map((li) => ({ id: li.dataset.cmd, dim: li.classList.contains('is-disabled') })));
    const firstEdit = items.findIndex((i) => i.id.startsWith('edit.'));
    check('A3 palette: every editor command listed, dimmed, after every runnable one',
      firstEdit > 0 && items.slice(firstEdit).every((i) => i.id.startsWith('edit.') && i.dim) && items.slice(0, firstEdit).every((i) => !i.dim)
      && same(items.slice(firstEdit).map((i) => i.id).sort(), [...EDITOR_IDS].sort()),
      `first editor entry at ${firstEdit} of ${items.length}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pv-viewonly-palette.png` });
    const beforeP = await state(page);
    await page.keyboard.type('加粗');
    await page.keyboard.press('Enter');
    await settle(page);
    const open = await page.evaluate(() => !document.querySelector('.mdr-palette').hidden);
    const afterP = await state(page);
    check('A4 palette: 加粗 + Enter does nothing, the palette stays open', open && afterP.text === beforeP.text && afterP.mode === 'preview' && !afterP.panel);
    await page.keyboard.press('Escape');
    await settle(page);
    check('A5 palette: Escape closes it, the focus on <body>', (await state(page)).focus.startsWith('body'), (await state(page)).focus);

    // The toolbar: the editor buttons aria-disabled (still focusable), a click does nothing.
    const tb = await ariaDisabled(page, TOOLBAR_EDITOR_IDS);
    check('A6 toolbar: 加粗 … 标题 3 aria-disabled, not `disabled`', Object.values(tb).every((v) => v && v.aria && !v.disabled), JSON.stringify(tb));
    if (SHOTS) await page.locator('.mdr-toolbar').screenshot({ path: `${SHOTS}/pv-viewonly-toolbar-preview.png` });
    for (const id of ['edit.bold', 'edit.heading1']) {
      const before = await state(page);
      // force: Playwright waits for an aria-disabled element to become enabled; this is still a real mouse click.
      await page.click(`.mdr-toolbar__btn[data-cmd="${id}"]`, { force: true });
      await settle(page);
      check(`A7 toolbar ${id} click in 预览: nothing changes`, same(before, await state(page)), diff(before, await state(page)));
    }

    // The native menu (fake bridge): every editor item does nothing; with 设置 open too, which stays open.
    await blurAll(page);
    let menuOk = true;
    let menuDetail = '';
    for (const id of EDITOR_IDS) {
      const before = await state(page);
      await page.evaluate((id) => window.__fake.emitCommand(id), id);
      await settle(page, 60);
      const after = await state(page);
      if (!same(before, after)) { menuOk = false; menuDetail += `${id}: ${diff(before, after)}; `; }
    }
    check('A8 native menu: the 14 editor items do nothing in 预览', menuOk, menuDetail);
    await page.keyboard.press('Meta+,');
    await page.waitForSelector('.mdr-settings');
    for (const id of ['edit.heading1', 'edit.find', 'edit.bold']) await page.evaluate((id) => window.__fake.emitCommand(id), id);
    await settle(page);
    check('A9 native menu with 设置 open: 设置 stays open, nothing else happens',
      await page.evaluate(() => !!document.querySelector('.mdr-settings')) && (await state(page)).text === TXT && (await state(page)).mode === 'preview');
    await page.keyboard.press('Escape');
    await settle(page);

    // Controls: view, font-size and settings commands still work in 预览.
    const size = () => page.evaluate(() => window.__mdr.app.typography.state().size);
    const size0 = await size();
    await page.keyboard.press('Meta+=');
    await settle(page);
    const size1 = await size();
    check('A10 control: ⌘= still changes the font size in 预览', size1 === size0 + 1, `${size0} → ${size1}`);
    await page.keyboard.press('Meta+-');
    await settle(page);

    // Undo / redo: a change made in 分栏, undone and redone from 预览 — keys and menu, in place.
    await page.click('.mdr-toolbar__btn[data-cmd="view.mode.split"]');
    await settle(page);
    await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); });
    await page.keyboard.type('X');
    await settle(page, 400);   // past CodeMirror's history grouping
    const typed = (await state(page)).text;
    check('A11 setup: typed X in 分栏', typed === `${TXT}X`, JSON.stringify(typed.slice(-6)));
    await page.click('.mdr-toolbar__btn[data-cmd="view.mode.preview"]');
    await settle(page);
    const afterSwitch = await state(page);
    note('A12 Chromium after 分栏 → 预览 with the editor focused', `focus on ${afterSwitch.focus}, editor.hasFocus() = ${afterSwitch.editorFocused}`);
    // Whether or not the hidden editor kept the focus: ⌘F / ⌘I / ⌥⌘G do nothing there.
    for (const [name, key] of [EDITOR_KEYS[8], EDITOR_KEYS[1], EDITOR_KEYS[9], EDITOR_KEYS[0]]) {
      const before = await state(page);
      await page.keyboard.press(key);
      await settle(page);
      check(`A13 ${name} (${key}) right after the switch to 预览: nothing changes`, same(before, await state(page)), diff(before, await state(page)));
    }
    await blurAll(page);
    await page.keyboard.press('Meta+z');
    await settle(page);
    let s = await state(page);
    check('A14 ⌘Z in 预览 undoes in place', s.text === TXT && s.mode === 'preview' && !s.editorFocused, JSON.stringify({ mode: s.mode, editorFocused: s.editorFocused }));
    await page.evaluate(() => window.__fake.emitCommand('edit.redo'));
    await settle(page);
    s = await state(page);
    check('A15 编辑 → 重做 in 预览 redoes in place (no switch to 分栏, the editor not focused)', s.text === `${TXT}X` && s.mode === 'preview' && !s.editorFocused, JSON.stringify({ mode: s.mode, editorFocused: s.editorFocused }));
    await page.evaluate(() => window.__fake.emitCommand('edit.undo'));
    await settle(page);
    s = await state(page);
    check('A16 编辑 → 撤销 in 预览 undoes in place', s.text === TXT && s.mode === 'preview' && !s.editorFocused);
    await context.close();
  }

  // ================================================================ 预览, 预览可编辑 on
  {
    const { context, page } = await boot('preview', true);
    let s;
    await blurAll(page);
    const tb0 = await ariaDisabled(page, TOOLBAR_EDITOR_IDS);
    check('B0 switch on, no session: the seven editor buttons aria-disabled', Object.values(tb0).every((v) => v && v.aria));
    const started = await startSession(page, '第二段');
    check('B1 a click on the paragraph starts a session', started);
    const tb1 = await ariaDisabled(page, TOOLBAR_EDITOR_IDS);
    check('B2 during the session: 加粗 / 斜体 / 行内代码 / 链接 live, 标题 1–3 aria-disabled',
      FORMAT_IDS.every((id) => !tb1[id].aria) && ['edit.heading1', 'edit.heading2', 'edit.heading3'].every((id) => tb1[id].aria), JSON.stringify(tb1));
    if (SHOTS) await page.locator('.mdr-toolbar').screenshot({ path: `${SHOTS}/pv-viewonly-toolbar-session.png` });
    // The toolbar's 加粗 goes to the session.
    check('B3 setup: 第二段 selected in the block', await selectInSession(page, '第二段'));
    await page.click('.mdr-toolbar__btn[data-cmd="edit.bold"]');
    await sleep(150);
    check('B4 the toolbar\'s 加粗 formats the selection in the block (the session goes on)',
      await page.evaluate(() => !!document.querySelector('.mdr-preview .is-editing strong, .mdr-preview .is-editing b')) && await editing(page));
    // 标题 1 from the toolbar: nothing (aria-disabled), the session goes on.
    const beforeH = await state(page);
    await page.click('.mdr-toolbar__btn[data-cmd="edit.heading1"]', { force: true });
    await sleep(120);
    check('B5 the toolbar\'s 标题 1 during the session: nothing, the session goes on', await editing(page) && (await state(page)).mode === 'preview' && (await state(page)).text === beforeH.text);
    // ⌘1 inside the block: the hint for 预览.
    await page.keyboard.press('Meta+1');
    await sleep(120);
    const hint = await page.evaluate(() => [...document.querySelectorAll('.mdr-toast__text')].map((t) => t.textContent));
    check('B6 ⌘1 inside the session: 「标题 1：预览中不可用，请切换到编辑或分栏」, the session goes on',
      hint.includes('标题 1：预览中不可用，请切换到编辑或分栏') && await editing(page), JSON.stringify(hint));
    // The menu's 标题 1 during the session: nothing.
    await page.evaluate(() => window.__fake.emitCommand('edit.heading1'));
    await sleep(120);
    check('B7 the menu\'s 标题 1 during the session: nothing, the session goes on', await editing(page) && (await state(page)).mode === 'preview');
    // Esc ends the session: the bold is in the source.
    await page.keyboard.press('Escape');
    await settle(page, 250);
    const edited = (await state(page)).text;
    check('B8 Esc ends the session; the source has **第二段**', !(await editing(page)) && edited.includes('**第二段**'), JSON.stringify(edited));
    // Right after the session: nothing from the keys or the menu; ⌘Z and the menu's 撤销 / 重做 work in place.
    await blurAll(page);
    for (const [label, act] of [['⌘B', () => page.keyboard.press('Meta+b')], ['⌘1', () => page.keyboard.press('Meta+1')], ['menu 标题 1', () => page.evaluate(() => window.__fake.emitCommand('edit.heading1'))], ['menu 查找…', () => page.evaluate(() => window.__fake.emitCommand('edit.find'))]]) {
      const before = await state(page);
      await act();
      await settle(page);
      check(`B9 ${label} right after the session: nothing changes`, same(before, await state(page)), diff(before, await state(page)));
    }
    await page.keyboard.press('Meta+z');
    await settle(page);
    s = await state(page);
    check('B10 ⌘Z right after the session undoes its write, in place', s.text === TXT && s.mode === 'preview' && !s.editorFocused, JSON.stringify(s.text));
    await page.evaluate(() => window.__fake.emitCommand('edit.redo'));
    await settle(page);
    s = await state(page);
    check('B11 编辑 → 重做 redoes it, in place', s.text === edited && s.mode === 'preview' && !s.editorFocused);
    const tb2 = await ariaDisabled(page, TOOLBAR_EDITOR_IDS);
    check('B12 after the session: the seven editor buttons aria-disabled again', Object.values(tb2).every((v) => v && v.aria));
    await context.close();
  }

  // ================================================================ 预览, 预览可编辑 on: a split inside the session
  // Enter in the middle of the paragraph: inlineEdit's flush ends the session and starts one in the re-rendered block
  // once the worker has answered. The toolbar's 加粗 … 链接 must not blink grey in that gap (App shows a session's end
  // SESSION_END_REFRESH_MS later); the gap is reported (NOTE) to check that wait against.
  {
    const { context, page } = await boot('preview', true);
    await blurAll(page);
    check('D1 a click on the paragraph starts a session', await startSession(page, '第二段'));
    await page.evaluate((ids) => {
      window.__dims = [];
      window.__sess = [];
      const t0 = performance.now();
      window.__offSess = window.__mdr.app.bus.on('previewEdit:session', (e) => window.__sess.push([Math.round(performance.now() - t0), e.id]));
      window.__mo = new MutationObserver(() => {
        for (const id of ids) if (document.querySelector(`.mdr-toolbar__btn[data-cmd="${id}"]`).getAttribute('aria-disabled') === 'true') window.__dims.push(id);
      });
      for (const id of ids) window.__mo.observe(document.querySelector(`.mdr-toolbar__btn[data-cmd="${id}"]`), { attributes: true, attributeFilter: ['aria-disabled'] });
    }, FORMAT_IDS);
    // The caret right after 第二段 (the selection collapsed to its end), then Enter.
    check('D2 setup: 第二段 selected in the block', await selectInSession(page, '第二段'));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await settle(page, 900);
    const r = await page.evaluate(() => ({ dims: window.__dims, sess: window.__sess, editing: !!document.querySelector('.mdr-preview .is-editing[contenteditable]'), text: window.__mdr.app.getText() }));
    const split = r.text.includes('第二段\n\n文字') || r.text.includes('第二段\n\n，');
    check('D3 Enter split the paragraph and the session went on in the new block', split && r.editing && r.sess.length >= 2 && r.sess.at(-1)[1] !== null, JSON.stringify({ sess: r.sess, text: r.text }));
    check('D4 the toolbar\'s 加粗 … 链接 stayed live through the split (no blink)', r.dims.length === 0, JSON.stringify(r.dims));
    const gaps = [];
    for (let i = 1; i < r.sess.length; i++) if (r.sess[i - 1][1] === null && r.sess[i][1] !== null) gaps.push(r.sess[i][0] - r.sess[i - 1][0]);
    note('D resume gap (ms, session end → session in the new block)', `${JSON.stringify(gaps)}; App waits 300 ms before it shows an end`);
    // Esc: the session ends for good; the four are dimmed a moment later.
    await page.keyboard.press('Escape');
    await settle(page, 600);
    const tb = await ariaDisabled(page, FORMAT_IDS);
    check('D5 after Esc: 加粗 … 链接 aria-disabled again', !(await editing(page)) && Object.values(tb).every((v) => v && v.aria), JSON.stringify(tb));
    await page.evaluate(() => { window.__mo.disconnect(); window.__offSess(); });
    await context.close();
  }

  // ================================================================ 预览, 预览可编辑 on: the link box (⌘K) loses the focus
  // W7 step 6 of the check by hand (2026-12-21), a 0.3.0 defect: ⇧⌘P pressed in the session's link box opened the palette,
  // and a tick later the box gave the focus back to the paragraph, so Escape no longer reached the palette. The focus now
  // stays where it went and the session ends, as from the paragraph.
  {
    const { context, page } = await boot('preview', true);
    const palette = () => page.evaluate(READ_PALETTE, FORMAT_IDS);
    await blurAll(page);
    check('E1 setup: 第二段 selected in a session, its link box open with the focus', await openLinkBox(page));
    await page.keyboard.press('Meta+Shift+p');
    await settle(page, 300);
    let p = await palette();
    check('E2 ⇧⌘P in the link box: the palette has the focus and keeps it; the box is gone, the session over', p.open && p.field && !p.box && !p.live, JSON.stringify(p));
    let before = await state(page);
    await page.click('.mdr-palette__item[data-cmd="edit.bold"]');
    await settle(page);
    let s = await state(page);
    p = await palette();
    check('E3 加粗 … 链接 are dimmed there; a click on 加粗 changes nothing (nothing written at CodeMirror\'s caret)', p.dimmed && p.open && same(before, s), diff(before, s));
    await page.keyboard.press('Escape');
    await settle(page);
    s = await state(page);
    check('E4 one Escape closes the palette, the focus on <body>', !(await palette()).open && s.focus.startsWith('body'), s.focus);
    await pressButton(page, 'view.mode.split');
    s = await state(page);
    check('E5 one click on 分栏 switches; the source is as it was', s.mode === 'split' && s.text === TXT, JSON.stringify({ mode: s.mode, text: s.text }));

    // The same from the native menu, read in the same task: the session is still live then, and 加粗 … 链接 are dimmed
    // all the same (the palette would run them on the hidden editor). An entry chosen at once stays the chosen one when
    // the end of the session is shown 300 ms later.
    await pressButton(page, 'view.mode.preview');
    const chosen = () => page.evaluate(() => [document.querySelector('.mdr-palette__item.is-active')?.dataset.cmd ?? null, Math.round(performance.now() - window.__opened)]);
    let ready, first, under, atOnce, took, later;
    for (let tries = 1; ; tries++) {
      await reload(page);
      ready = await openLinkBox(page);
      const middle = await page.evaluate(() => ({ x: innerWidth / 2, y: innerHeight / 2 }));   // the list opens under the pointer
      await page.mouse.move(middle.x, middle.y);
      first = await page.evaluate(([read, ids]) => {
        window.__opened = performance.now();
        window.__fake.emitCommand('view.palette');
        return new Function(`return (${read})`)()(ids);
      }, [READ_PALETTE.toString(), FORMAT_IDS]);
      await settle(page, 100);
      under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.mdr-palette__item')?.dataset.cmd ?? null, middle);
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
      [atOnce, took] = await chosen();
      await settle(page, 600);
      p = await palette();
      [later] = await chosen();
      if (took < 300 || tries === 3) break;   // on a loaded machine ↓↓↓ can come after the 300 ms: E7 has nothing to see then
      await page.keyboard.press('Escape');
      await settle(page);
    }
    check('E6 the menu\'s 命令面板 from the link box: for the tick the session is still live, 加粗 … 链接 are dimmed too', ready && first.open && first.live && first.dimmed, JSON.stringify(first));
    if (took >= 300) note('E7', `not really tested: ↓↓↓ came ${took} ms after the palette opened, the session's end was already shown`);
    check('E7 then the palette has the focus, the session is over, and the entry chosen with ↓↓↓ is still chosen, not the one under the pointer', p.field && !p.live && !p.box && !!under && atOnce !== under && later === atOnce, JSON.stringify({ under, atOnce, later }));
    await page.keyboard.press('Escape');
    await settle(page);

    // 设置 and a question, from the link box: they keep the focus, one Escape closes them.
    await reload(page);
    ready = await openLinkBox(page);
    await page.keyboard.press('Meta+,');
    await settle(page, 300);
    const inside = (sel) => page.evaluate((sel) => !!document.activeElement?.closest(sel), sel);
    const hadIt = await inside('.mdr-settings');
    await page.keyboard.press('Escape');
    await settle(page);
    s = await state(page);
    check('E8 ⌘, in the link box: 设置 keeps the focus, one Escape closes it, the focus on <body>',
      ready && hadIt && !(await page.evaluate(() => !!document.querySelector('.mdr-settings'))) && s.focus.startsWith('body'), JSON.stringify({ ready, hadIt, focus: s.focus }));
    for (const id of ['file.new', 'file.open']) {
      await reload(page);
      ready = await openLinkBox(page, '改');
      await page.evaluate((id) => window.__fake.emitCommand(id), id);
      await settle(page, 300);
      const asked = await inside('.mdr-dialog');
      const text = (await state(page)).text;
      await page.keyboard.press('Escape');
      await settle(page);
      s = await state(page);
      check(`E9 the menu's ${id} from the link box, with an unsaved change: the question keeps the focus, one Escape answers 取消`,
        ready && asked && !(await page.evaluate(() => !!document.querySelector('.mdr-dialog'))) && text.includes('改') && s.text === text, JSON.stringify({ ready, asked, text }));
    }

    // Controls: what the box itself does. Enter, Escape and Tab give the paragraph the focus and the selection back; a
    // press in the paragraph goes on with the edit where it was made (0.3.0 put the old selection back there, and the
    // next letter replaced it).
    for (const key of ['Enter', 'Escape', 'Tab', 'Shift+Tab']) {
      await reload(page);
      ready = await openLinkBox(page);
      await page.keyboard.type('https://a.example/');
      await page.keyboard.press(key);
      await settle(page, 150);
      const at = await inBlock(page);
      const text = (await state(page)).text;
      check(`E10 ${key} in the link box: ${key === 'Enter' ? 'the link is made' : 'no link'}; the focus and the selection back in the paragraph`,
        ready && at.focus && !at.box && at.sel === '第二段' && text === (key === 'Enter' ? TXT.replace('第二段', '[第二段](https://a.example/)') : TXT), JSON.stringify({ ready, at, text }));
    }
    await reload(page);
    ready = await openLinkBox(page);
    await page.keyboard.type('https://a.example/');
    const pt = await textPoint(page, '用来');
    await page.mouse.click(pt.x - 6, pt.y);
    await settle(page, 150);
    const back = await inBlock(page);
    await page.keyboard.type('Z');
    await settle(page, 150);
    s = await state(page);
    check('E11 a press back in the paragraph: the edit goes on at that place, the word selected before stays', ready && back.focus && !back.box && back.sel === '' && s.text === TXT.replace('用来', 'Z用来'), JSON.stringify({ ready, back, text: s.text }));

    // An input method composing in the box owns its Enter and its Escape (CDP: a composition, then the key as Chromium
    // sends it meanwhile, keyCode 229). On 0.3.0 the Enter made a link of the letters typed so far, the Escape closed the box.
    const ime = await inputMethod(page);
    const inBox = () => page.evaluate(() => ({ field: !!document.activeElement?.closest('.mdr-preview__link-input'), value: document.querySelector('.mdr-preview__link-input input')?.value ?? null }));
    for (const [key, then] of [['Enter', 'www.example.com'], ['Escape', '']]) {
      await reload(page);
      ready = await openLinkBox(page);
      await ime.compose('www');
      const [code, composing] = await ime.key(key);
      const during = await inBox();
      const text = (await state(page)).text;
      await (then ? ime.commit(then) : ime.compose(''));   // what the input method then does: it takes the letters, or drops them
      await settle(page, 50);
      const after = await inBox();
      await page.keyboard.press(key);
      await settle(page, 150);
      s = await state(page);
      const end = await inBlock(page);
      check(`E12 ${key} while an input method composes in the link box is its own: the box stays, no link; the next ${key} ${then ? 'makes the link' : 'closes the box'}`,
        ready && code === 229 && composing && during.field && during.value === 'www' && text === TXT && after.field && after.value === then
          && end.focus && !end.box && s.text === (then ? TXT.replace('第二段', `[第二段](${then})`) : TXT), JSON.stringify({ ready, code, composing, during, after, text: s.text }));
    }
    await ime.detach();
    await context.close();
  }
  // A table (or code) wider than the pane has its own scrollbar, inside the block being edited: a press on it gives the
  // block the focus and places no caret, so the word selected before the link box is selected again (a control on 0.3.0).
  {
    const bars = await chromium.launch({ headless: process.env.HEADED !== '1', ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      const { context, page } = await boot('preview', true, bars);
      await page.addStyleTag({ content: '.mdr-preview ::-webkit-scrollbar { height: 14px; background: #ddd } .mdr-preview ::-webkit-scrollbar-thumb { background: #888 }' });
      const wide = `第一行文字\n\n| 单元格 | 乙 | 丙 | 丁 |\n| --- | --- | --- | --- |\n| 第二格 | ${['u', 'v', 'w'].map((c) => c.repeat(60)).join(' | ')} |\n`;
      await reload(page, wide);
      const ready = await openLinkBox(page, '', '第二格');
      const bar = await page.evaluate(() => {
        const t = document.querySelector('.mdr-preview .is-editing table');
        const r = t.getBoundingClientRect();
        return { x: r.left + r.width * 0.6, y: r.bottom - 6, height: t.offsetHeight - t.clientHeight };
      });
      await page.mouse.click(bar.x, bar.y);
      await settle(page, 200);
      const scrolled = await page.evaluate(() => document.querySelector('.mdr-preview .is-editing table')?.scrollLeft ?? 0);
      const at = await inBlock(page);
      await page.keyboard.type('Z');
      await settle(page, 200);
      const text = (await state(page)).text;
      check('E13 a press on the scrollbar of the table being edited: it scrolls, the box goes, the word selected before it is selected again and the next letter replaces it',
        ready && bar.height > 0 && scrolled > 0 && at.focus && !at.box && at.sel === '第二格' && text === wide.replace('第二格', 'Z'), JSON.stringify({ ready, bar: bar.height, scrolled, at, text }));
      await context.close();
    } finally {
      await bars.close();
    }
  }

  // The box opens wholly in the part of the pane that shows, and the pane gets no sideways scrollbar. Up to 0.3.1 it was
  // cut off at the pane's right edge and at its bottom.
  {
    const { context, page } = await boot('split', true);
    const long = Array.from({ length: 30 }, (_, i) => `第 ${i} 段的文字要够长，才能一直排到预览窗格的右边，再折到下一行去，所以在这里多写几句。`).join('\n\n');
    /** The character nearest the pane's right edge, or one on the last line that wholly shows. */
    const spot = (which) => page.evaluate((which) => {
      const root = document.querySelector('.mdr-preview');
      const top = root.getBoundingClientRect().top;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let best = null;
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!n.parentElement.closest('p')) continue;
        for (let i = 0; i < n.data.length; i++) {
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 1);
          const q = r.getBoundingClientRect();
          if (q.top < top || q.bottom > top + root.clientHeight - 4) continue;
          if (!best || q[which] > best[which] + 1) best = { right: q.right, bottom: q.bottom, x: q.left + q.width / 2, y: q.top + q.height / 2 };
        }
      }
      return best;
    }, which);
    for (const [where, width] of [['1280 px wide', 1280], ['700 px wide', 700]]) {
      await page.setViewportSize({ width, height: 700 });
      for (const [name, which] of [['at the right edge', 'right'], ['on the last line that shows', 'bottom']]) {
        await reload(page, long);
        await page.waitForFunction(() => document.querySelector('.mdr-preview').textContent.includes('第 5 段'));
        await settle(page, 200);
        const at = await spot(which);
        await page.mouse.click(at.x, at.y);
        for (let i = 0; i < 40 && !(await editing(page)); i++) await sleep(50);
        await page.mouse.dblclick(at.x, at.y);
        await page.keyboard.press('Meta+k');
        await settle(page, 150);
        const got = await page.evaluate(() => {
          const root = document.querySelector('.mdr-preview');
          const q = root.getBoundingClientRect();
          const b = document.querySelector('.mdr-preview__link-input')?.getBoundingClientRect();
          return { pane: [q.left, q.top, q.left + root.clientWidth, q.top + root.clientHeight].map(Math.round), box: b ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null, sideways: root.scrollWidth > root.clientWidth };
        });
        const inside = !!got.box && got.box[0] >= got.pane[0] && got.box[1] >= got.pane[1] && got.box[2] <= got.pane[2] && got.box[3] <= got.pane[3];
        check(`E14 the link box of a word ${name}, in a window ${where}: wholly inside the pane, no sideways scrollbar`, inside && !got.sideways, JSON.stringify(got));
      }
    }
    await context.close();
  }

  // ================================================================ 分栏, 预览可编辑 on: from the link box to the editor pane and the overlays
  // On 0.3.0 the press in the editor pane was undone (the next letter replaced the word selected in the preview), and an
  // editor command chosen from an overlay opened over the link box changed the line of CodeMirror's old caret: line 1.
  {
    const { context, page } = await boot('split', true);
    await blurAll(page);
    let ready = await openLinkBox(page);
    const pt = await textPoint(page, '第一行', '.cm-content');
    await page.mouse.click(pt.x, pt.y);
    await settle(page, 200);
    const focused = (await state(page)).editorFocused;
    await page.keyboard.type('Q');
    await settle(page, 200);
    let s = await state(page);
    check('F1 a press in the editor pane: the focus stays there and the next letter goes there', ready && focused && s.editorFocused && s.text.split('\n')[0].includes('Q') && s.text.replace('Q', '') === TXT, JSON.stringify({ ready, focused, text: s.text }));
    const HEADING = TXT.replace('第二段', '# 第二段');
    const caretOnLine1 = () => page.evaluate(() => window.__mdr.app.editor.view.dispatch({ selection: { anchor: 0 } }));
    for (const [name, key, act] of [
      ['标题 1 chosen in the palette', 'Meta+Shift+p', async () => { await page.keyboard.type('标题 1'); await page.keyboard.press('Enter'); }],
      ['the menu\'s 标题 1 with 设置 open', 'Meta+,', () => page.evaluate(() => window.__fake.emitCommand('edit.heading1'))],
    ]) {
      await reload(page);
      await caretOnLine1();
      ready = await openLinkBox(page);
      await page.keyboard.press(key);
      await settle(page, 300);
      await act();
      await settle(page, 200);
      s = await state(page);
      check(`F2 ${name}, opened from the link box: it acts on the paragraph that was being edited, not on line 1`, ready && s.text === HEADING, JSON.stringify({ ready, text: s.text }));
    }
    for (const [name, key] of [['the palette', 'Meta+Shift+p'], ['设置', 'Meta+,']]) {
      await reload(page);
      await caretOnLine1();
      ready = await openLinkBox(page);
      await page.keyboard.press(key);
      await settle(page, 300);
      await page.keyboard.press('Escape');
      await settle(page);
      s = await state(page);
      check(`F3 ${name} opened from the link box, then Escape: the focus on <body>, not at CodeMirror's old caret`, ready && s.focus.startsWith('body') && s.text === TXT, JSON.stringify({ ready, focus: s.focus }));
    }
    await context.close();
  }

  // ================================================================ 分栏: an input method composing in the other fields
  // Its keys are its own there too. On 0.3.0 Enter in the palette ran the highlighted command, Escape closed the palette,
  // 查找 and the narrow window's TOC overlay, ↓ moved the highlight.
  {
    const { context, page } = await boot('split', false);
    const ime = await inputMethod(page);
    const owned = ([code, composing]) => code === 229 && composing;
    const look = () => page.evaluate(() => ({
      palette: !document.querySelector('.mdr-palette').hidden,
      field: document.activeElement === document.querySelector('.mdr-palette__input'),
      value: document.querySelector('.mdr-palette__input').value,
      active: document.querySelector('.mdr-palette__item.is-active')?.dataset.cmd ?? null,
      find: !!document.querySelector('.cm-panel.cm-search'),
      inFind: !!document.activeElement?.closest('.cm-search'),
      toc: document.querySelector('.mdr-toolbar__btn[data-cmd="view.toggleToc"]').getAttribute('aria-pressed') === 'true',
      text: window.__mdr.app.getText(),
    }));
    const toc = (await look()).toc;
    await page.keyboard.press('Meta+Shift+p');
    await settle(page);
    await ime.compose('toc');
    let key = await ime.key('Enter');
    const during = await look();
    await ime.commit('toc');
    await settle(page, 50);
    await page.keyboard.press('Enter');
    await settle(page, 200);
    let after = await look();
    check('G1 Enter while an input method composes in the palette is its own: nothing runs; the next Enter runs the highlighted command (目录)',
      owned(key) && during.palette && during.field && during.value === 'toc' && during.active === 'view.toggleToc' && during.toc === toc && !after.palette && after.toc === !toc, JSON.stringify({ key, during, after }));

    await page.keyboard.press('Meta+Shift+p');
    await settle(page);
    await ime.compose('mo');
    await settle(page, 50);
    let before = await look();
    key = await ime.key('ArrowDown');
    after = await look();
    check('G2 ↓ while it composes there is its own: the highlight stays', owned(key) && before.palette && before.active !== null && after.active === before.active, JSON.stringify({ key, before: before.active, after: after.active }));
    key = await ime.key('Escape');
    after = await look();
    await ime.compose('');
    await page.keyboard.press('Escape');
    await settle(page);
    let end = await look();
    check('G3 Escape while it composes there is its own: the palette stays, with the focus; the next Escape closes it', owned(key) && after.palette && after.field && !end.palette, JSON.stringify({ key, after, end }));

    const at = await textPoint(page, '第一行', '.cm-content');
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press('Meta+f');
    await settle(page);
    await ime.compose('wen');
    key = await ime.key('Escape');
    after = await look();
    await ime.compose('');
    await page.keyboard.press('Escape');
    await settle(page);
    end = await look();
    check('G4 Escape while it composes in 查找 is its own: the panel stays, with the focus; the next Escape closes it', owned(key) && after.find && after.inFind && !end.find, JSON.stringify({ key, after, end }));

    await page.setViewportSize({ width: 820, height: 800 });
    await settle(page, 200);
    await page.mouse.click(at.x, at.y);
    if (!(await look()).toc) await page.keyboard.press('Meta+Shift+o');
    await settle(page);
    before = await look();
    await ime.compose('wen');
    key = await ime.key('Escape');
    after = await look();
    await ime.compose('');
    await page.keyboard.press('Escape');
    await settle(page);
    end = await look();
    check('G5 Escape while it composes in the editor of a narrow window is its own: the TOC over the text stays; the next Escape closes it', owned(key) && before.toc && after.toc && !end.toc && end.text === TXT, JSON.stringify({ key, before: before.toc, after: after.toc, end: end.toc, text: end.text }));
    await ime.detach();
    await context.close();
  }

  // ================================================================ 分栏: no field takes a text replacement from the system
  // macOS's own (系统设置 → 键盘 → 文本替换) needs real key presses, so its bubble never shows here. What does: whatever
  // has the focus says autocorrect="off", which keeps the bubble away (CONTRACT §12.13).
  {
    const { context, page } = await boot('split', true);
    const seen = [];
    const look = async (sel) => {
      await settle(page);
      seen.push([sel, await page.evaluate((sel) => (document.activeElement?.matches(sel) ? document.activeElement.getAttribute('autocorrect') : `focus on ${document.activeElement?.className}`), sel)]);
    };
    await page.click('.cm-line');
    await look('.cm-content');
    await page.keyboard.press('Meta+f');
    await look('.cm-search input[name=search]');
    await page.keyboard.press('Tab');
    for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement?.matches('.cm-search input[name=replace]'))); i++) await page.keyboard.press('Tab');
    await look('.cm-search input[name=replace]');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+Alt+g');
    await look('.cm-goto-line input');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+Shift+p');
    await look('.mdr-palette__input');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+,');
    await settle(page);
    await page.selectOption('.mdr-settings select', 'custom');
    await page.focus('.mdr-settings input[type=text]');
    await look('.mdr-settings input[type=text]');
    await page.focus('.mdr-settings input[type=number]');
    await look('.mdr-settings input[type=number]');
    await page.keyboard.press('Escape');
    await startSession(page, '第二段');
    await look('.mdr-preview .is-editing');
    await openLinkBox(page);
    await look('.mdr-preview__link-input input');
    check('G6 the editor, 查找, 替换, 跳转到行, the palette, the two fields of 设置, a paragraph being edited and its link box all turn the system\'s text replacement off',
      seen.length === 9 && seen.every(([, v]) => v === 'off'), JSON.stringify(seen.filter(([, v]) => v !== 'off')));
    await context.close();
  }

  // ================================================================ 分栏 (control)
  {
    const { context, page } = await boot('split', true);
    await blurAll(page);
    await page.keyboard.press('Meta+1');
    await settle(page);
    let c = await state(page);
    check('C1 分栏: ⌘1 from <body> focuses the editor and makes line 1 a heading', c.editorFocused && c.text.startsWith('# 第一行文字') && c.mode === 'split', JSON.stringify(c.text.slice(0, 12)));
    const tb = await ariaDisabled(page, TOOLBAR_EDITOR_IDS);
    check('C2 分栏: the toolbar\'s editor buttons are live', Object.values(tb).every((v) => v && !v.aria && !v.disabled));
    await blurAll(page);
    await page.evaluate(() => window.__fake.emitCommand('edit.find'));
    await settle(page);
    c = await state(page);
    check('C3 分栏: the menu\'s 查找… opens CodeMirror\'s search panel', c.panel && c.mode === 'split');
    await page.keyboard.press('Escape');
    await context.close();
  }

  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
}

try {
  await main();
} catch (err) {
  failures++;
  console.log(`FAIL  crashed: ${err && err.stack ? err.stack : err}`);
} finally {
  clearTimeout(killer);
  try { await browser?.close(); } catch { /* gone */ }
  stopServer();
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
