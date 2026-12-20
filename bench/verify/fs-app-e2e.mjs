// bench/verify/fs-app-e2e.mjs — CONTRACT §12.2–§12.7 through App, end to end: the real app on the dev page in Chromium
// (medium.md, 1400×900), driven by real mouse and keyboard input. What App adds to the wave-1 modules is checked here:
//   A  the reading place across size changes, per mode — 编辑, 分栏 with the preview as the scroll-sync master (the
//      reader scrolled the preview last), a shorter 分栏 run with the editor as master, 预览. Read in the middle, then
//      A+ ×6, A− ×12 (the last two at the 12 px bound: no-ops), a click on the size number (back to the 设置 size);
//      ⌘= ×3, ⌘- ×3, ⇧⌘= ×2 (⌘+ on a US layout), ⌘- ×2; ⌘= held down for a second of key repeat (up to the 32 px
//      bound), the size number again. After every step (frames + settle): the reference pane's top line within ±1
//      of where it was before the step and of where the run started (App's model position and the first line drawn
//      at the pane's top edge); in 分栏 the other pane within ±1 of it (synced); the variable on <html>, the size
//      number, localStorage untouched and this tab's sessionStorage offset. Long animation frames per run.
//   B  the toolbar tooltips App installs: the gear's tip ~400 ms after the pointer arrives, a swap to A+ within 60 ms,
//      the size number's tip following a menu-path change while shown, hidden by a key and by a press; the file chip:
//      最近文件, no tip while its list is open (aria-expanded); no title attribute in the top bar.
//   C  ⌘, opens 设置 anchored under the toolbar (分栏: over the editor pane); with the keyboard only (Tab, arrows,
//      type-ahead, typing): 主题 深色, 正文字体 宋体, 代码字体 Courier New, 默认字号 20, 行高 宽松 — each visible behind
//      it at once (computed styles of the panes, persisted in localStorage); Escape closes it and the focus is back in
//      the editor.
//   D  a reload keeps the 设置 size and this tab's offset; a NEW tab of the same browser starts from the 设置 size; the
//      new tab's 设置 change (size and theme) reaches the first tab live, which keeps its offset and its reading place.
//   E  (review fix round) a size step and a mode switch before the next frame, reading line 9220: step + switch in one
//      task from 编辑 and from 分栏 to each other mode, switch + step in one task from 预览 to 编辑 and to 分栏, and real
//      keys (CDP, as a keyboard sends them) ⌘= then ⌘/ and ⌘/ then ⌘= queued behind a 60 ms busy task from each mode.
//      After it every pane on screen has the line read on top (±1, App's model), the line drawn at its top edge is that
//      line (±1) and the editor draws text right at its top edge (no blank band). fix2 round: after every race that ends
//      in 分栏, a wheel on the editor moves the preview with it (scroll sync is on again).
//   F  (review fix round) 分栏: a size change keeps what is on screen in BOTH panes — a TOC jump (the editor centres the
//      heading, the preview has it on top), then ⌘= then A+, and A+ then ⌘=: the heading stays at the preview's top
//      edge (±2 px) and the editor's top line stays (±1); the reader scrolled the editor or the preview last, then 6
//      steps one per frame, 6 in one task, ⌘- ×3: both panes keep their top lines (±1).
//   G  (fix2 round) the reader's own caret move right after a size step wins over the restore, in 编辑 and 分栏 (the
//      caret clicked into the editor at 45 % of medium.md): (1) a real ⌘= then, N = 1–4 frames later, ⌘↓ or PageDown —
//      the key's own scroll survives (⌘↓: the editor at its end; PageDown: about a page down), the caret on screen, in
//      分栏 the preview with the editor (±2) showing the caret line, and a wheel afterwards still moves both; (2) the same
//      frame: a 60 ms busy task, then ⌘= and ⌘↓ / ⌘↑ / PageDown queued behind it (the trace shows no frame between
//      them), and ⌘= alone (control: both panes keep their lines ±1); (3) the same frame, a caret move that stays on
//      the restored screen (→, End, typing a letter): the reading place stays (±1) and the caret too; after every 分栏
//      case of (2) and (3) a wheel still moves both panes; (4) huge.md in 分栏, ⌘= then ⌘↓ 50 ms later: both panes at
//      the end (timing-dependent; the frame-count cases are the reliable ones). fix3 round: (5) the same frame, ⇧⌘↓
//      (the head goes to the end, the anchor stays where the caret was): the editor at its end, the head on screen, the
//      anchor kept; (6) the caret on the last line drawn whole, then ⌘= and ↓ in one frame (the step pushes that line
//      down, the head lands a little below the restored screen): the head on the next line and on screen, the editor
//      only a few lines lower; in 分栏 the preview with the editor, and a wheel still moves both; (7) INFO lines, not
//      counted: a TOC click in the same frame as ⌘=, kept in 编辑 / 分栏 (分栏: the preview on the editor's line, not
//      the heading on top) and undone in 预览 (CONTRACT §12.10), printed so that a change shows in the log.
// Run: MDR_PORT=5325 node bench/verify/fs-app-e2e.mjs [A B C D E F G]   (a dev server on that port). Screenshots go to
// MDR_OUT (default <os tmpdir>/mdr-fs-app-e2e); nothing is written in the tree. Exit 0 = every check passed, 1 otherwise.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.MDR_PORT || '5325';
const PAGE = `http://localhost:${PORT}/?doc=/test-data/medium.md&mode=split`;
const OUT = process.env.MDR_OUT ?? join(tmpdir(), 'mdr-fs-app-e2e');
mkdirSync(OUT, { recursive: true });
const PARTS = new Set(process.argv.length > 2 ? process.argv.slice(2) : ['A', 'B', 'C', 'D', 'E', 'F', 'G']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const killer = setTimeout(async () => {
  console.log('GLOBAL TIMEOUT');
  try { await browser?.close(); } catch { /* exiting anyway */ }
  process.exit(3);
}, 20 * 60_000);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  return ok;
};
const measured = {};

// In-page probes (an init script: every page and reload has them before the app starts).
const PROBES = `
window.__frames = (n) => new Promise((r) => { const step = (k) => (k ? requestAnimationFrame(() => step(k - 1)) : r()); step(n); });
window.__loaf = [];
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__loaf.push(Math.round(e.duration)); })
    .observe({ type: 'long-animation-frame' });
} catch { /* no LoAF: reported as none */ }
/** The first editor line drawn at the editor pane's top edge (null while the pane is hidden). */
window.__edVisual = () => {
  const v = window.__mdr.app.editor.view, sr = v.scrollDOM.getBoundingClientRect();
  if (sr.height === 0) return null;
  for (const el of v.contentDOM.querySelectorAll('.cm-line')) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > sr.top + 0.5) return v.state.doc.lineAt(v.posAtDOM(el, 0)).number;
  }
  return null;
};
/** The first source line drawn at the preview's top edge: the first [data-l] element (else its block) crossing it. */
window.__pvVisual = () => {
  const pv = window.__mdr.app.preview, el = pv.el, er = el.getBoundingClientRect();
  if (er.height === 0) return null;
  for (const c of el.querySelectorAll('article > .md-chunk')) {
    const cr = c.getBoundingClientRect();
    if (cr.bottom <= er.top + 1) continue;
    if (cr.top >= er.bottom) break;
    for (const w of c.querySelectorAll(':scope > section.md-block')) {
      const r = w.getBoundingClientRect();
      if (r.bottom <= er.top + 1 || r.height === 0) continue;
      const bi = pv.blockOfElement(w);
      let best = null;
      for (const d of w.querySelectorAll('[data-l]')) {
        const rd = d.getBoundingClientRect();
        if (rd.bottom > er.top + 1 && rd.height > 0) { best = d; break; }
      }
      return bi ? bi.startLine + (best ? Number(best.dataset.l) : 0) : null;
    }
  }
  return null;
};
/** Blank px between the editor's top edge and the first line drawn across it (null while the pane is hidden). */
window.__edGap = () => {
  const v = window.__mdr.app.editor.view, sr = v.scrollDOM.getBoundingClientRect();
  if (sr.height === 0) return null;
  for (const el of v.contentDOM.querySelectorAll('.cm-line')) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > sr.top + 0.5) return Math.max(0, Math.round(r.top - sr.top));
  }
  return null;
};
/** Both panes as App and the screen have them: topVisible (null = hidden), the line drawn at the top edge, the gap. */
window.__panes = () => {
  const a = window.__mdr.app, mode = a.layout.getMode();
  const r = (p) => ({ line: p.line, fraction: Math.round(p.fraction * 100) / 100 });
  return {
    mode, size: a.typography.state().size,
    ed: mode === 'preview' ? null : r(a.editor.topVisible()), edVis: window.__edVisual(), edGap: window.__edGap(),
    pv: mode === 'edit' ? null : r(a.preview.topVisible()), pvVis: window.__pvVisual(),
  };
};
/** The editor's caret: its line, whether it is drawn inside the editor pane, whether the preview shows its line (null in
 *  编辑), the document's line count, and the line of the main selection's anchor. */
window.__caret = () => {
  const a = window.__mdr.app, v = a.editor.view, mode = a.layout.getMode();
  const head = v.state.selection.main.head, line = v.state.doc.lineAt(head).number;
  const cr = v.coordsAtPos(head), sr = v.scrollDOM.getBoundingClientRect();
  return {
    line, anchor: v.state.doc.lineAt(v.state.selection.main.anchor).number,
    onScreen: !!cr && sr.height > 0 && cr.top >= sr.top - 1 && cr.bottom <= sr.bottom + 1,
    inPv: mode === 'edit' ? null : a.preview.isLineVisible(line), lines: v.state.doc.lines,
  };
};
window.__look = () => {
  const a = window.__mdr.app, mode = a.layout.getMode();
  const r = (p) => ({ line: p.line, fraction: Math.round(p.fraction * 1000) / 1000 });
  const value = document.querySelector('.mdr-toolbar__value');
  let off = null;
  try { off = sessionStorage.getItem('mdr.fontOffset'); } catch { /* none */ }
  return {
    mode,
    ed: mode === 'preview' ? null : r(a.editor.topVisible()),
    pv: mode === 'edit' ? null : r(a.preview.topVisible()),
    edVis: window.__edVisual(), pvVis: window.__pvVisual(),
    css: document.documentElement.style.getPropertyValue('--mdr-content-font-size'),
    num: value ? value.textContent : null, tip: value ? value.dataset.tip : null,
    modified: value ? value.classList.contains('is-modified') : null,
    ls: localStorage.getItem('mdr.fontSize'), off, size: a.typography.state().size,
    pvFont: getComputedStyle(a.preview.el.querySelector('.mdr-preview__body')).fontSize,
    edFont: getComputedStyle(a.editor.view.scrollDOM).fontSize,
  };
};
`;

const open = async (page) => {
  await page.goto(PAGE);
  await page.waitForFunction(() => !!window.__mdr, null, { timeout: 30_000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  await sleep(200);
};
const newPage = async (context, errors) => {
  const page = await context.newPage();
  await page.addInitScript(PROBES);
  page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
};
const look = (page) => page.evaluate(() => window.__look());
const settle = async (page) => {
  await page.evaluate(() => window.__frames(4));
  await sleep(150);
};
const center = async (page, sel) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const clickAt = async (page, sel) => {
  const c = await center(page, sel);
  await page.mouse.click(c.x, c.y);
};
/** A keyboard event for a character no US key produces (type-ahead in a <select> on a CJK label). */
const pressChar = async (page, ch) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  await cdp.detach();
};
const active = (page) => page.evaluate(() => {
  const a = document.activeElement;
  if (!a || a === document.body) return 'body';
  if (a.classList.contains('cm-content')) return 'editor';
  if (a.classList.contains('mdr-settings')) return 'panel';
  return `${a.tagName.toLowerCase()}.${[...a.classList].join('.')}${a.type ? `[${a.type}=${a.value}]` : ''}`;
});
/** Tab (Shift-Tab with back) until the focused element matches `sel`, at most 16 presses. */
const tabTo = async (page, sel, back = false) => {
  for (let i = 0; i < 16; i++) {
    if (await page.evaluate((s) => !!document.activeElement?.matches(s), sel)) return true;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  return page.evaluate((s) => !!document.activeElement?.matches(s), sel);
};
const errorsOf = (list) => list.filter((e) => !/favicon/i.test(e));

// ---------------------------------------------------------------------------------------------- A: the reading place
/** Puts the reader in the middle of the document in `mode`, `master` being the pane scrolled last (a real wheel). */
const readMiddle = async (page, mode, master) => {
  await page.evaluate((m) => window.__mdr.mode(m), mode);
  await settle(page);
  await page.evaluate((p) => {
    const a = window.__mdr.app;
    const line = Math.round(a.editor.view.state.doc.lines * 0.45);
    (p === 'editor' ? a.editor : a.preview).scrollToLine(line, 0.3);
  }, master);
  await settle(page);
  const box = await page.evaluate((p) => {
    const a = window.__mdr.app;
    const r = (p === 'editor' ? a.editor.view.scrollDOM : a.preview.el).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, master);
  await page.mouse.move(box.x, box.y);
  await page.mouse.wheel(0, 90);
  await sleep(450);
  await settle(page);
};

const runPlace = async (page, label, mode, master, short) => {
  await readMiddle(page, mode, master);
  // Keyboard steps: the reader's focus — the editor when it is the reference, nothing (the page) otherwise.
  await page.evaluate((p) => {
    if (p === 'editor') window.__mdr.app.editor.focus();
    else document.activeElement?.blur?.();
  }, master);
  const ref = master;
  const other = mode === 'split' ? (ref === 'editor' ? 'preview' : 'editor') : null;
  const refOf = (o) => (ref === 'editor' ? o.ed : o.pv);
  const visOf = (o) => (ref === 'editor' ? o.edVis : o.pvVis);
  const otherOf = (o) => (other === 'editor' ? o.ed : other === 'preview' ? o.pv : null);
  const start = await look(page);
  const sync0 = other ? otherOf(start).line - refOf(start).line : 0;
  await page.evaluate(() => { window.__loaf.length = 0; });
  const rows = [];
  let expect = 16;
  const bad = [];
  const step = async (name, act, dir) => {
    const before = await look(page);
    await act();
    await settle(page);
    const after = await look(page);
    if (dir === 'reset') expect = 16;
    else if (dir === 'max') expect = 32;
    else if (dir) expect = Math.min(32, Math.max(12, expect + dir));
    const d = refOf(after).line - refOf(before).line;
    const dv = visOf(after) - visOf(before);
    const dStart = refOf(after).line - refOf(start).line;
    const syncD = other ? otherOf(after).line - refOf(after).line : 0;
    const row = { name, size: after.size, d, dv, dStart, syncD };
    rows.push(row);
    const sizeOk = after.size === expect && after.css === (expect === 16 ? '' : `${expect}px`) && after.num === String(expect)
      && after.pvFont === `${expect}px` && (mode === 'preview' || after.edFont === `${expect - 1}px`);
    const storeOk = after.ls === null && after.off === (expect === 16 ? null : String(expect - 16));
    const placeOk = Math.abs(d) <= 1 && Math.abs(dv) <= 1 && Math.abs(dStart) <= 1;
    const syncOk = !other || Math.abs(syncD) <= Math.max(1, Math.abs(sync0));
    if (!(sizeOk && storeOk && placeOk && syncOk)) bad.push({ ...row, sizeOk, storeOk, placeOk, syncOk, after: { css: after.css, num: after.num, pvFont: after.pvFont, edFont: after.edFont, ls: after.ls, off: after.off } });
  };
  const plus = () => clickAt(page, '.mdr-toolbar__btn[data-cmd="view.fontLarger"]');
  const minus = () => clickAt(page, '.mdr-toolbar__btn[data-cmd="view.fontSmaller"]');
  const number = () => clickAt(page, '.mdr-toolbar__value');
  const key = (k) => () => page.keyboard.press(k);
  const n = short ? 3 : 6;
  for (let i = 0; i < n; i++) await step(`A+ ${i + 1}`, plus, 1);
  for (let i = 0; i < 2 * n; i++) await step(`A− ${i + 1}`, minus, -1);
  if (!short) {
    const bound = await page.evaluate(() => document.querySelector('.mdr-toolbar__btn[data-cmd="view.fontSmaller"]').getAttribute('aria-disabled'));
    check(`${label}: A− at 12 px is aria-disabled and the extra clicks change nothing`, bound === 'true' && expect === 12, `aria-disabled=${bound}`);
  }
  await step('number', number, 'reset');
  for (let i = 0; i < 3; i++) await step(`⌘= ${i + 1}`, key('Meta+Equal'), 1);
  for (let i = 0; i < 3; i++) await step(`⌘- ${i + 1}`, key('Meta+Minus'), -1);
  for (let i = 0; i < 2; i++) await step(`⇧⌘= ${i + 1}`, key('Meta+Shift+Equal'), 1);
  for (let i = 0; i < 2; i++) await step(`⌘- again ${i + 1}`, key('Meta+Minus'), -1);
  if (!short) {
    // ⌘= held down: the key repeats about every 33 ms after a 250 ms delay, for a second.
    let downs = 0;
    await step('⌘= held 1 s', async () => {
      await page.keyboard.down('Meta');
      await page.keyboard.down('Equal');
      downs++;
      await sleep(250);
      for (let i = 0; i < 24; i++) {
        await page.keyboard.down('Equal');
        downs++;
        await sleep(33);
      }
      await page.keyboard.up('Equal');
      await page.keyboard.up('Meta');
    }, 'max');
    measured[`${label} key repeat`] = `${downs} keydowns → ${rows[rows.length - 1].size} px`;
    await step('number after repeat', number, 'reset');
  }
  const loaf = await page.evaluate(() => window.__loaf.slice());
  const worst = (k) => Math.max(...rows.map((r) => Math.abs(r[k])));
  measured[label] = {
    steps: rows.length, maxStepLines: worst('d'), maxDrawnLines: worst('dv'), maxFromStart: worst('dStart'),
    ...(other ? { maxSyncLines: worst('syncD'), syncAtStart: sync0 } : {}),
    longFrames: loaf.length, longestFrameMs: loaf.length ? Math.max(...loaf) : 0,
    start: { ref: refOf(start), drawn: visOf(start) },
  };
  check(`${label}: ${rows.length} steps — size, number, storage, place ±1 (model and drawn, per step and from the start)${other ? ', other pane synced' : ''}`,
    bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 4)) : JSON.stringify(measured[label]));
};

// ---------------------------------------------------------------------------------------------- B: tooltips
const partB = async (page) => {
  await page.evaluate(() => {
    const log = (window.__tipLog = []);
    const now = () => performance.now();
    const tipOf = (n) => n?.closest?.('[data-tip]');
    document.addEventListener('pointerover', (e) => { const t = tipOf(e.target); if (t) log.push({ ev: 'over', tip: t.dataset.tip, t: now() }); }, true);
    const seen = () => {
      const el = document.querySelector('.mdr-overlay > .mdr-tooltip');
      const vis = !!el && !el.hidden && el.classList.contains('is-visible');
      const text = vis ? el.firstChild?.textContent ?? '' : '';
      const last = log.filter((x) => x.ev === 'tip').pop();
      if (!last || last.vis !== vis || last.text !== text) log.push({ ev: 'tip', vis, text, t: now() });
    };
    new MutationObserver(seen).observe(document.querySelector('.mdr-overlay'), { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const takeLog = () => page.evaluate(() => window.__tipLog.splice(0));
  const tip = () => page.evaluate(() => {
    const el = document.querySelector('.mdr-overlay > .mdr-tooltip');
    return el && !el.hidden ? el.textContent : null;
  });
  const rest = async () => {
    await page.mouse.move(700, 700, { steps: 3 });
    await sleep(750);
    await takeLog();
  };
  await rest();
  const titled = await page.evaluate(() => document.querySelectorAll('header.mdr-toolbar [title], header.mdr-toolbar[title]').length);
  check('no title attribute in the top bar', titled === 0, `${titled}`);

  const gear = await center(page, '.mdr-toolbar__btn[data-cmd="view.settings"]');
  await page.mouse.move(gear.x, gear.y, { steps: 4 });
  await sleep(650);
  let log = await takeLog();
  const over = log.find((x) => x.ev === 'over' && x.tip === '设置…');
  const shown = log.find((x) => x.ev === 'tip' && x.vis && x.text === '设置…');
  const firstMs = over && shown ? Math.round(shown.t - over.t) : null;
  measured['tooltip first show ms'] = firstMs;
  check('the gear\'s tip appears ~400 ms after the pointer arrives (350–520 ms), with ⌘,', firstMs !== null && firstMs >= 350 && firstMs <= 520 && (await tip()) === '设置…⌘,', `${firstMs} ms, ${JSON.stringify(await tip())}`);

  const plus = await center(page, '.mdr-toolbar__btn[data-cmd="view.fontLarger"]');
  await page.mouse.move(plus.x, plus.y, { steps: 5 });
  await sleep(150);
  log = await takeLog();
  const over2 = log.find((x) => x.ev === 'over' && x.tip === '增大字号');
  const swap = log.find((x) => x.ev === 'tip' && x.vis && x.text === '增大字号');
  const swapMs = over2 && swap ? Math.round(swap.t - over2.t) : null;
  const hidden = log.some((x) => x.ev === 'tip' && !x.vis);
  measured['tooltip swap ms'] = swapMs;
  check('moving to A+ swaps the tip within 60 ms without hiding it', swapMs !== null && swapMs < 60 && !hidden, `${swapMs} ms`);

  const value = await center(page, '.mdr-toolbar__value');
  await page.mouse.move(value.x, value.y, { steps: 3 });
  await sleep(150);
  check('the size number\'s tip: 字号 16（默认）', (await tip()) === '字号 16（默认）', JSON.stringify(await tip()));
  // 视图 → 增大字号 (the desktop menu; no key reaches the page): the shown tip follows.
  await page.evaluate(() => window.__mdr.app.registry.run('view.fontLarger'));
  await sleep(60);
  check('a menu-path change while it is shown rewrites it', (await tip()) === '当前窗口临时字号 17 · 点按恢复为 16', JSON.stringify(await tip()));
  await page.screenshot({ path: join(OUT, 'tooltip-size.png'), clip: { x: 0, y: 0, width: 1400, height: 110 } });
  await page.keyboard.press('Meta+Equal');
  await sleep(60);
  const afterKey = await tip();
  await page.mouse.down();
  const afterDown = await tip();
  await page.mouse.up();
  await sleep(700);
  const s = await look(page);
  check('⌘= hides it; a press on the number hides it, resets the size and the tip stays away while the pointer stays',
    afterKey === null && afterDown === null && (await tip()) === null && s.size === 16 && !s.modified, `${afterKey} / ${afterDown} / size ${s.size}`);

  await rest();
  const chip = await center(page, '.mdr-toolbar__file');
  await page.mouse.move(chip.x, chip.y, { steps: 3 });
  await sleep(650);
  const chipTip = await tip();
  const attrs0 = await page.evaluate(() => { const c = document.querySelector('.mdr-toolbar__file'); return `${c.getAttribute('aria-haspopup')}/${c.getAttribute('aria-expanded')}`; });
  await page.mouse.click(chip.x, chip.y);
  await sleep(300);
  const attrs1 = await page.evaluate(() => { const c = document.querySelector('.mdr-toolbar__file'); return `${!!c.querySelector('.mdr-recent')}/${c.getAttribute('aria-expanded')}`; });
  await page.mouse.move(chip.x - 30, chip.y + 300, { steps: 3 });
  await sleep(200);
  await page.mouse.move(chip.x, chip.y, { steps: 3 });
  await sleep(650);
  const tipWhileOpen = await tip();
  await page.keyboard.press('Escape');
  await sleep(100);
  const attrs2 = await page.evaluate(() => { const c = document.querySelector('.mdr-toolbar__file'); return `${!!c.querySelector('.mdr-recent')}/${c.getAttribute('aria-expanded')}`; });
  check('the file chip: tip 最近文件, aria-haspopup menu; its list open → aria-expanded true and no tip; Escape → closed',
    chipTip === '最近文件' && attrs0 === 'menu/false' && attrs1 === 'true/true' && tipWhileOpen === null && attrs2 === 'false/false',
    `${chipTip} ${attrs0} → ${attrs1}, tip while open ${tipWhileOpen}, → ${attrs2}`);
  // What a screen reader gets (the native title gave it the description in 0.2.1; data-tip reaches only the pointer).
  const axChip = async () => {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Accessibility.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.mdr-toolbar__file' });
      const { node } = await cdp.send('DOM.describeNode', { nodeId });
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const n = nodes.find((x) => x.backendDOMNodeId === node.backendNodeId);
      const prop = (k) => n?.properties?.find((p) => p.name === k)?.value?.value;
      return n ? { role: n.role?.value, name: n.name?.value, description: n.description?.value ?? null, hasPopup: prop('hasPopup'), expanded: prop('expanded') } : null;
    } finally {
      await cdp.detach();
    }
  };
  const ax0 = await axChip();
  await page.mouse.click(chip.x, chip.y);
  await sleep(300);
  const ax1 = await axChip();
  await page.keyboard.press('Escape');
  await sleep(100);
  measured['file chip AX'] = { closed: ax0, open: ax1 };
  check('the file chip in the accessibility tree: description 最近文件, hasPopup menu, expanded false → true while its list is open',
    ax0?.description === '最近文件' && ax0.hasPopup === 'menu' && ax0.expanded === false && ax1?.description === '最近文件' && ax1.expanded === true,
    JSON.stringify({ closed: ax0, open: ax1 }));
  await rest();
};

// ---------------------------------------------------------------------------------------------- C: 设置 by keyboard
const partC = async (page) => {
  await page.evaluate(() => window.__mdr.mode('split'));
  await settle(page);
  await page.evaluate(() => window.__mdr.app.editor.focus());
  const bg0 = await page.evaluate(() => getComputedStyle(window.__mdr.app.preview.el).backgroundColor);
  await page.keyboard.press('Meta+Comma');
  await sleep(150);
  const geo = await page.evaluate(() => {
    const p = document.querySelector('.mdr-settings');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const t = document.querySelector('header.mdr-toolbar').getBoundingClientRect();
    const ed = document.querySelector('.mdr-pane--editor').getBoundingClientRect();
    return { top: Math.round(r.top - t.bottom), fromEditor: Math.round(r.left - ed.left), width: Math.round(r.width), focused: document.activeElement === p };
  });
  measured['settings placement'] = geo;
  // 分栏 (review fix round): it hangs over the editor pane, so the rendered preview it changes stays in view.
  check('⌘, opens 设置 focused, 8 px under the toolbar, in 分栏 12 px in from the editor pane\'s left edge, 400 px wide',
    !!geo && geo.focused && Math.abs(geo.top - 8) <= 1 && Math.abs(geo.fromEditor - 12) <= 1 && geo.width === 400, JSON.stringify(geo));

  const live = () => page.evaluate(() => {
    const a = window.__mdr.app, cs = (el) => getComputedStyle(el), html = document.documentElement.style;
    const body = a.preview.el.querySelector('.mdr-preview__body');
    const code = body.querySelector('code');
    return {
      theme: document.documentElement.dataset.theme, bg: cs(a.preview.el).backgroundColor,
      pvFamily: cs(body).fontFamily.split(',')[0], pvSize: cs(body).fontSize, pvLine: cs(body).lineHeight,
      codeFamily: code ? cs(code).fontFamily.split(',')[0] : null, mono: html.getPropertyValue('--mdr-content-font-mono').split(',')[0],
      edSize: cs(a.editor.view.scrollDOM).fontSize, edLine: cs(a.editor.view.scrollDOM).lineHeight, edFamily: cs(a.editor.view.scrollDOM).fontFamily.split(',')[0],
      open: !!document.querySelector('.mdr-settings'),
      ls: { size: localStorage.getItem('mdr.fontSize'), lh: localStorage.getItem('mdr.lineHeight'), body: localStorage.getItem('mdr.fontBody'), code: localStorage.getItem('mdr.fontCode'), theme: localStorage.getItem('mdr.theme') },
    };
  });
  // 主题: Tab onto the group, arrows to 深色.
  let ok = await tabTo(page, '.mdr-settings input[type="radio"][name$="-theme"]');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await sleep(100);
  let s = await live();
  check('主题 → 深色 by the arrow keys: the panes behind turn dark at once', ok && s.open && s.theme === 'dark' && s.bg !== bg0 && s.ls.theme === 'dark', `${bg0} → ${s.bg}`);
  // 正文字体: type-ahead on the focused select.
  ok = await tabTo(page, '.mdr-settings select[id$="-bodyFont"]');
  await pressChar(page, '宋');
  await sleep(100);
  s = await live();
  check('正文字体 → 宋体 (type-ahead): the preview and the editor text use it', ok && s.pvFamily === 'Georgia' && s.edFamily === 'Georgia' && s.ls.body === 'serif', `${s.pvFamily} / ${s.edFamily}`);
  ok = await tabTo(page, '.mdr-settings select[id$="-codeFont"]');
  await page.keyboard.press('c');
  await sleep(100);
  s = await live();
  check('代码字体 → Courier New (type-ahead): code in the preview uses it', ok && s.mono === '"Courier New"' && (s.codeFamily === null || s.codeFamily === '"Courier New"') && s.ls.code === 'courier', `${s.mono} / ${s.codeFamily}`);
  ok = await tabTo(page, '.mdr-settings input.mdr-settings__number');
  await page.keyboard.press('Meta+A');
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await settle(page);
  s = await live();
  check('默认字号 20 (typed, Enter): preview 20 px, editor 19 px, persisted', ok && s.pvSize === '20px' && s.edSize === '19px' && s.ls.size === '20', `${s.pvSize} / ${s.edSize}`);
  ok = await tabTo(page, '.mdr-settings input[type="radio"][name$="-lh"]');
  await page.keyboard.press('ArrowRight');
  await settle(page);
  s = await live();
  check('行高 → 宽松 by the arrow keys: line height 2 in both panes', ok && s.pvLine === '40px' && s.edLine === '38px' && s.ls.lh === '2', `${s.pvLine} / ${s.edLine}`);
  measured['settings live'] = s;
  await page.screenshot({ path: join(OUT, 'settings-dark-1400.png') });
  await page.keyboard.press('Escape');
  await sleep(150);
  const after = await active(page);
  check('Escape closes it and the focus is back in the editor', !(await live()).open && after === 'editor', after);
};

// ---------------------------------------------------------------------------------------------- D: windows and tabs
/** 设置 → 默认字号 with the keyboard only; resolves to the time Enter was pressed (0 when the field was not reached). */
const setDefaultSize = async (page, px) => {
  await page.evaluate(() => window.__mdr.app.editor.focus());
  await page.keyboard.press('Meta+Comma');
  await sleep(150);
  const ok = await tabTo(page, '.mdr-settings input.mdr-settings__number');
  await page.keyboard.press('Meta+A');
  await page.keyboard.type(String(px));
  const at = Date.now();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await settle(page);
  return ok ? at : 0;
};
const partD = async (context, page, errors) => {
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await open(page);
  const typed = await setDefaultSize(page, 18);
  await clickAt(page, '.mdr-toolbar__btn[data-cmd="view.fontLarger"]');
  await clickAt(page, '.mdr-toolbar__btn[data-cmd="view.fontLarger"]');
  await settle(page);
  let s = await look(page);
  check('设置 18, then A+ ×2: 20 px, localStorage 18, this tab\'s offset 2', typed && s.size === 20 && s.ls === '18' && s.off === '2' && s.css === '20px', JSON.stringify({ size: s.size, ls: s.ls, off: s.off }));
  await page.reload();
  await page.waitForFunction(() => !!window.__mdr, null, { timeout: 30_000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  s = await look(page);
  check('a reload keeps the 设置 size and the tab\'s offset (20 px, marked, tip names 18)',
    s.size === 20 && s.css === '20px' && s.num === '20' && s.modified && s.tip === '当前窗口临时字号 20 · 点按恢复为 18', JSON.stringify({ size: s.size, num: s.num, tip: s.tip }));

  const page2 = await newPage(context, errors);
  await open(page2);
  const s2 = await look(page2);
  check('a new tab starts from the 设置 size (18 px, not marked, no offset)', s2.size === 18 && s2.css === '18px' && !s2.modified && s2.off === null, JSON.stringify({ size: s2.size, off: s2.off }));

  // The first tab reads the middle in 预览; the second one changes 设置 (默认字号 22, 主题 深色).
  await page.bringToFront();
  await readMiddle(page, 'preview', 'preview');
  const before = await look(page);
  await page.evaluate(() => {
    window.__changedAt = 0;
    new MutationObserver(() => { if (!window.__changedAt) window.__changedAt = Date.now(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  });
  await page2.bringToFront();
  const typed2 = await setDefaultSize(page2, 22);
  await page2.evaluate(() => window.__mdr.app.theme.set('dark'));
  await page.bringToFront();
  await settle(page);
  const after = await look(page);
  const changedAt = await page.evaluate(() => window.__changedAt);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  measured['other tab → this tab ms'] = changedAt && typed2 ? changedAt - typed2 : null;
  check('the other tab\'s 设置 reaches this tab live: 22 + its offset 2 = 24 px, the tip names 22, the theme follows',
    typed2 && after.size === 24 && after.css === '24px' && after.off === '2' && after.tip === '当前窗口临时字号 24 · 点按恢复为 22' && theme === 'dark',
    JSON.stringify({ size: after.size, off: after.off, tip: after.tip, theme }));
  const d = after.pv.line - before.pv.line;
  const dv = after.pvVis - before.pvVis;
  check('…and its reading place stays (preview top line ±1, model and drawn)', Math.abs(d) <= 1 && Math.abs(dv) <= 1, `model ${before.pv.line}→${after.pv.line}, drawn ${before.pvVis}→${after.pvVis}`);
  await page2.close();
};

// ---------------------------------------------------------------------------------------------- E: a step and a switch at once
const RACE_LINE = 9220;
/** A fresh tab (no offset, no stored 设置) in `mode` with RACE_LINE + 0.3 on top of the pane read — the editor, focused
 *  (scroll sync's master), unless 预览. Resolves to that pane's place. */
const raceStart = async (page, mode) => {
  await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
  await open(page);
  await page.evaluate((m) => window.__mdr.mode(m), mode);
  await settle(page);
  await page.evaluate(([m, l]) => { const a = window.__mdr.app; (m === 'preview' ? a.preview : a.editor).scrollToLine(l, 0.3); }, [mode, RACE_LINE]);
  await settle(page);
  if (mode !== 'preview') {
    await page.evaluate(() => window.__mdr.app.editor.focus());
    await settle(page);
  }
  const p = await page.evaluate(() => window.__panes());
  return mode === 'preview' ? p.pv : p.ed;
};
/** After a step and a switch: the mode, the size, each pane on screen on the line read and drawing it at its edge. */
const raceCheck = async (page, name, before, to, extra = '') => {
  await page.evaluate(() => window.__frames(12));
  await sleep(700);
  const p = await page.evaluate(() => window.__panes());
  const bad = [];
  if (p.mode !== to) bad.push(`mode ${p.mode}`);
  if (p.size !== 17) bad.push(`size ${p.size}`);
  for (const [k, vis] of [['ed', 'edVis'], ['pv', 'pvVis']]) {
    if (!p[k]) continue;
    if (Math.abs(p[k].line - before.line) > 1) bad.push(`${k} ${p[k].line}`);
    if (p[vis] === null || Math.abs(p[vis] - p[k].line) > 1) bad.push(`${k} drawn ${p[vis]}`);
  }
  if (p.ed && !(p.edGap !== null && p.edGap <= 1)) bad.push(`editor blank band ${p.edGap} px`);
  const row = `read ${before.line}+${before.fraction} → ${p.ed ? `editor ${p.ed.line}+${p.ed.fraction} (drawn ${p.edVis}, gap ${p.edGap})` : ''}${p.ed && p.pv ? ', ' : ''}${p.pv ? `preview ${p.pv.line}+${p.pv.fraction} (drawn ${p.pvVis})` : ''}${extra}`;
  check(`${name}: the line read on top of every pane on screen (±1), drawn there, no blank band`, bad.length === 0, bad.length ? `${bad.join(', ')} — ${row}` : row);
  // fix2 round (v:quality N1, mutant R-burstOff): a race that ends in 分栏 leaves scroll sync on.
  if (to === 'split') await syncWorks(page, name);
};
/** 分栏: a wheel of about two screens on the editor (up in the second half of the document) moves the preview with it —
 *  scroll sync is on. */
const syncWorks = async (page, name) => {
  const s0 = await page.evaluate(() => window.__panes());
  const box = await page.evaluate(() => {
    const a = window.__mdr.app, r = a.editor.view.scrollDOM.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, up: a.editor.topVisible().line > a.editor.view.state.doc.lines / 2 };
  });
  const dir = box.up ? -1 : 1;
  await page.mouse.move(box.x, box.y);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, dir * Math.round(box.h / 2));
    await sleep(40);
  }
  await page.evaluate(() => window.__frames(20));
  await sleep(900);
  const s1 = await page.evaluate(() => window.__panes());
  // The editor moved and the preview is with it (with sync off it stays where it was, the panes far apart).
  const ok = s1.mode === 'split' && dir * (s1.ed.line - s0.ed.line) > 20 && Math.abs(s1.pv.line - s1.ed.line) <= 2;
  check(`${name}: scroll sync works afterwards — a wheel on the editor moves the preview with it (±2)`, ok,
    `editor ${s0.ed?.line} → ${s1.ed?.line}, preview ${s0.pv?.line} → ${s1.pv?.line}`);
};
const partE = async (page) => {
  // One task: a step, then a switch (the size change's frame has not run when the switch reads the place).
  for (const [from, to] of [['edit', 'preview'], ['edit', 'split'], ['split', 'preview'], ['split', 'edit']]) {
    const before = await raceStart(page, from);
    await page.evaluate((m) => { window.__mdr.app.registry.run('view.fontLarger'); window.__mdr.mode(m); }, to);
    await raceCheck(page, `step + switch in one task, ${from} → ${to}`, before, to);
  }
  // One task: a switch, then a step (the pane just shown has not measured when the step reads the place).
  for (const to of ['edit', 'split']) {
    const before = await raceStart(page, 'preview');
    await page.evaluate((m) => { window.__mdr.mode(m); window.__mdr.app.registry.run('view.fontLarger'); }, to);
    await raceCheck(page, `switch + step in one task, preview → ${to}`, before, to);
  }
  // Real keys behind a 60 ms busy task: both keydowns run back to back; the trace says whether a frame ran between.
  const NEXT = { edit: 'split', split: 'preview', preview: 'edit' };
  const key = (cdp, type, k, code, vk) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers: 4 });
  for (const [order, froms] of [['⌘= ⌘/', ['edit', 'split', 'preview']], ['⌘/ ⌘=', ['preview', 'edit', 'split']]]) {
    for (const from of froms) {
      const before = await raceStart(page, from);
      const cdp = await page.context().newCDPSession(page);
      await page.evaluate(() => {
        const t = (window.__trace = []);
        window.__mdr.app.typography.onChange(() => t.push('size'));
        window.__mdr.app.bus.on('mode:changed', () => t.push('mode'));
        const tick = () => { t.push('frame'); if (t.length < 40) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await page.evaluate(() => { setTimeout(() => { const t0 = performance.now(); while (performance.now() - t0 < 60) { /* busy */ } }, 0); });
      await sleep(5);
      // Sent in this order without waiting between them (cdp.send goes out when it is called).
      const size = [['keyDown', '=', 'Equal', 187], ['keyUp', '=', 'Equal', 187]];
      const mode = [['keyDown', '/', 'Slash', 191], ['keyUp', '/', 'Slash', 191]];
      await Promise.all((order === '⌘= ⌘/' ? [...size, ...mode] : [...mode, ...size]).map((k) => key(cdp, ...k)));
      await page.evaluate(() => window.__frames(2));
      const trace = await page.evaluate(() => window.__trace.join(' ').replace(/^(frame )+/, '').split(' ').slice(0, 5).join(' '));
      await cdp.detach();
      const raced = trace.startsWith(order === '⌘= ⌘/' ? 'size mode' : 'mode size');
      await raceCheck(page, `keys ${order} behind a 60 ms task, ${from} → ${NEXT[from]}`, before, NEXT[from], `; trace ${trace}`);
      check(`keys ${order}, ${from}: in that order, no frame between them (the race was exercised)`, raced, trace);
    }
  }
};

// ---------------------------------------------------------------------------------------------- F: 分栏, both panes
const partF = async (page) => {
  const steps = { key: (p) => p.keyboard.press('Meta+Equal'), click: (p) => clickAt(p, '.mdr-toolbar__btn[data-cmd="view.fontLarger"]') };
  for (const order of [['key', 'click'], ['click', 'key']]) {
    await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
    await open(page);
    await page.waitForFunction(() => document.querySelectorAll('.mdr-toc [data-line]').length > 50, null, { timeout: 30_000 });
    const target = await page.evaluate(() => {
      const a = [...document.querySelectorAll('.mdr-toc [data-line]')].find((x) => Number(x.dataset.line) > 4000);
      a.scrollIntoView({ block: 'center' });
      return Number(a.dataset.line);
    });
    await settle(page);
    await page.click(`.mdr-toc [data-line="${target}"]`);
    await page.evaluate(() => window.__frames(20));
    await sleep(1200);
    const at = () => page.evaluate((t) => {
      const a = window.__mdr.app, pv = a.preview, w = pv.elementOfBlock(pv.blockAtLine(t).id);
      const p = window.__panes();
      return { ...p, y: w ? Math.round((w.getBoundingClientRect().top - pv.el.getBoundingClientRect().top) * 10) / 10 : null };
    }, target);
    const s0 = await at();
    const rows = [];
    let ok = s0.y !== null && Math.abs(s0.y) <= 2;
    for (const how of order) {
      await steps[how](page);
      await page.evaluate(() => window.__frames(12));
      await sleep(900);
      const s = await at();
      rows.push(`${how}: y ${s.y}, editor ${s.ed.line}+${s.ed.fraction} (drawn ${s.edVis}, gap ${s.edGap}), size ${s.size}`);
      ok = ok && s.y !== null && Math.abs(s.y - s0.y) <= 2 && Math.abs(s.ed.line - s0.ed.line) <= 1 && Math.abs(s.edVis - s.ed.line) <= 1 && s.edGap <= 1;
    }
    check(`分栏 TOC jump to ${target}, then ${order.map((h) => (h === 'key' ? '⌘=' : 'A+')).join(' then ')}: the heading stays at the preview's top edge (±2 px), the editor's top line stays (±1)`,
      ok, `start: y ${s0.y}, editor ${s0.ed.line}+${s0.ed.fraction}; ${rows.join('; ')}`);
  }
  for (const who of ['editor', 'preview']) {
    await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
    await open(page);
    await page.evaluate(() => { const a = window.__mdr.app; a.editor.scrollToLine(Math.round(a.editor.view.state.doc.lines * 0.4), 0); });
    await settle(page);
    const box = await page.evaluate((w) => {
      const a = window.__mdr.app, r = (w === 'editor' ? a.editor.view.scrollDOM : a.preview.el).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, who);
    await page.mouse.move(box.x, box.y);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, 300);
      await sleep(40);
    }
    await page.evaluate(() => window.__frames(12));
    await sleep(900);
    const s0 = await page.evaluate(() => window.__panes());
    const phases = [
      ['6 steps, one per frame', 22, async () => { for (let i = 0; i < 6; i++) await page.evaluate(async () => { window.__mdr.app.registry.run('view.fontLarger'); await window.__frames(1); }); }],
      ['6 steps in one task', 28, () => page.evaluate(() => { for (let i = 0; i < 6; i++) window.__mdr.app.registry.run('view.fontLarger'); })],
      ['⌘- ×3, 40 ms apart', 25, async () => { for (let i = 0; i < 3; i++) { await page.keyboard.press('Meta+Minus'); await sleep(40); } }],
    ];
    for (const [name, size, act] of phases) {
      await act();
      await page.evaluate(() => window.__frames(12));
      await sleep(800);
      const s = await page.evaluate(() => window.__panes());
      const ok = s.size === size && Math.abs(s.ed.line - s0.ed.line) <= 1 && Math.abs(s.pv.line - s0.pv.line) <= 1
        && Math.abs(s.edVis - s.ed.line) <= 1 && Math.abs(s.pvVis - s.pv.line) <= 1 && s.edGap <= 1;
      check(`分栏, the ${who} scrolled last, ${name}: both panes keep their top lines (±1), drawn there`, ok,
        `editor ${s0.ed.line}+${s0.ed.fraction} → ${s.ed.line}+${s.ed.fraction} (drawn ${s.edVis}), preview ${s0.pv.line}+${s0.pv.fraction} → ${s.pv.line}+${s.pv.fraction} (drawn ${s.pvVis}), size ${s.size}`);
    }
  }
};

// ---------------------------------------------------------------------------------------------- G: the reader's caret wins
/** Keys as a keyboard sends them (CDP rawKeyDown + keyUp; modifiers 4 = ⌘). `commands`: the editing command the browser
 *  would run if the page left the key alone (CodeMirror handles all of these itself). */
const G_KEYS = {
  size: { key: '=', code: 'Equal', windowsVirtualKeyCode: 187, modifiers: 4, commands: [] },
  end: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 4, commands: ['moveToEndOfDocument'] },
  start: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, modifiers: 4, commands: ['moveToBeginningOfDocument'] },
  pgdn: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34, modifiers: 0, commands: ['scrollPageDown'] },
  right: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 0, commands: ['moveRight'] },
  lineEnd: { key: 'End', code: 'End', windowsVirtualKeyCode: 35, modifiers: 0, commands: ['moveToEndOfLine'] },
  letter: { key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, modifiers: 0, text: 'x', unmodifiedText: 'x' },
  // fix3 round (modifiers 8 = ⇧)
  selEnd: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 4 | 8, commands: ['moveToEndOfDocumentAndModifySelection'] },
  down: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 0, commands: ['moveDown'] },
};
const G_NAMES = { end: '⌘↓', start: '⌘↑', pgdn: 'PageDown', right: '→', lineEnd: 'End', letter: 'typing x', selEnd: '⇧⌘↓', down: '↓' };
/** The two CDP messages of one key press (sent when called, so several calls in a row go out back to back). */
const gKey = (cdp, k) => {
  const { commands, ...d } = G_KEYS[k];
  return [
    cdp.send('Input.dispatchKeyEvent', { type: d.text ? 'keyDown' : 'rawKeyDown', ...d, ...(commands ? { commands } : {}) }),
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...d, text: undefined, unmodifiedText: undefined }),
  ];
};
/** A fresh tab (no offset, nothing stored) on `doc` in `mode`, the editor's top line at 45 % of the document and the
 *  caret clicked into the middle of the editor pane. Resolves to the panes, the caret and the click point. */
const gStart = async (page, mode, doc = 'medium') => {
  await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
  await page.goto(`http://localhost:${PORT}/?doc=/test-data/${doc}.md&mode=${mode}`);
  await page.waitForFunction(() => !!window.__mdr?.app && window.__mdr.app.preview.blockCount() > 0, null, { timeout: 120_000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  await page.evaluate(() => window.__frames(8));
  await sleep(300);
  await page.evaluate(() => { const a = window.__mdr.app; a.editor.scrollToLine(Math.round(a.editor.view.state.doc.lines * 0.45), 0.3); });
  await page.evaluate(() => window.__frames(8));
  await sleep(400);
  const at = await page.evaluate(() => { const r = window.__mdr.app.editor.view.scrollDOM.getBoundingClientRect(); return { x: r.left + 200, y: r.top + r.height / 2 }; });
  await page.mouse.click(at.x, at.y);
  await page.evaluate(() => window.__frames(8));
  await sleep(500);
  return { ...(await page.evaluate(() => ({ panes: window.__panes(), caret: window.__caret() }))), at };
};
/** After the step and the key: what the key alone does must still be on screen. */
const gAfter = async (page) => {
  await page.evaluate(() => window.__frames(30));
  await sleep(1200);
  return page.evaluate(() => ({ panes: window.__panes(), caret: window.__caret() }));
};
const gVerdict = (mode, key, s0, s1) => {
  const bad = [];
  const { panes: p, caret: c } = s1;
  if (p.size !== 17) bad.push(`size ${p.size}`);
  if (!c.onScreen) bad.push('caret off screen');
  const top0 = s0.panes.ed.line;
  if ((key === 'end' || key === 'selEnd') && !(c.line === c.lines && c.onScreen && p.ed.line > c.lines - 60)) bad.push('editor not at its end');
  // fix3 round: ⇧⌘↓ grows the selection — the anchor stays on the line the caret was on.
  if (key === 'selEnd' && c.anchor !== s0.caret.anchor) bad.push(`the anchor moved ${s0.caret.anchor} → ${c.anchor}`);
  // fix3 round: ↓ from the last line drawn whole — the head on the next line; CodeMirror scrolls only to show it.
  if (key === 'down' && c.line !== s0.caret.line + 1) bad.push(`the head on line ${c.line}, not ${s0.caret.line + 1}`);
  if (key === 'down' && !(p.ed.line - top0 >= 0 && p.ed.line - top0 <= 6)) bad.push(`the editor moved ${p.ed.line - top0} lines (0–6 expected)`);
  if (key === 'start' && !(p.ed.line === 1 && c.line === 1)) bad.push('editor not at its start');
  if (key === 'pgdn' && !(p.ed.line - top0 >= 15 && p.ed.line - top0 <= 45)) bad.push(`PageDown moved the top ${p.ed.line - top0} lines`);
  if ((key === null || key === 'right' || key === 'lineEnd' || key === 'letter') && Math.abs(p.ed.line - top0) > 1) bad.push(`the reading place moved ${p.ed.line - top0} lines`);
  if (mode === 'split') {
    if (key === null || key === 'right' || key === 'lineEnd' || key === 'letter') {
      if (Math.abs(p.pv.line - s0.panes.pv.line) > 1) bad.push(`preview moved ${p.pv.line - s0.panes.pv.line} lines`);
    } else if (Math.abs(p.pv.line - p.ed.line) > 2) bad.push(`preview ${p.pv.line} not with the editor ${p.ed.line}`);
    if (!c.inPv) bad.push('caret line not in the preview');
  }
  const row = `start ${top0}${s0.panes.pv ? `/${s0.panes.pv.line}` : ''} caret ${s0.caret.line} → top ${p.ed.line}${p.pv ? `/${p.pv.line}` : ''}, caret ${c.line} ${c.onScreen ? 'on screen' : 'OFF SCREEN'}${key === 'selEnd' ? ` (anchor ${c.anchor})` : ''}${mode === 'split' ? `, in preview ${c.inPv}` : ''}`;
  return { bad, row };
};
const partG = async (page) => {
  // (1) ⌘=, then N frames later the key.
  for (const mode of ['edit', 'split']) {
    for (const key of ['end', 'pgdn']) {
      for (let n = 1; n <= 4; n++) {
        const s0 = await gStart(page, mode);
        const cdp = await page.context().newCDPSession(page);
        await Promise.all(gKey(cdp, 'size'));
        await page.evaluate((k) => window.__frames(k), n);
        await Promise.all(gKey(cdp, key));
        await cdp.detach();
        const s1 = await gAfter(page);
        const { bad, row } = gVerdict(mode, key, s0, s1);
        const name = `G ${mode === 'edit' ? '编辑' : '分栏'}: ⌘= then ${G_NAMES[key]} ${n} frame${n > 1 ? 's' : ''} later`;
        check(`${name}: the key's own scroll survives, the caret on screen${mode === 'split' ? ', the preview with the editor showing the caret line' : ''}`, bad.length === 0, bad.length ? `${bad.join(', ')} — ${row}` : row);
        if (mode === 'split') await syncWorks(page, name);
      }
    }
  }
  // (2) and (3): the same frame — both keys queued behind a busy task.
  for (const mode of ['edit', 'split']) {
    for (const key of [null, 'end', 'start', 'pgdn', 'right', 'lineEnd', 'letter']) {
      const s0 = await gStart(page, mode);
      const cdp = await page.context().newCDPSession(page);
      await page.evaluate(() => {
        const t = (window.__trace = []);
        window.__mdr.app.typography.onChange(() => t.push('size'));
        window.addEventListener('keydown', (e) => t.push(`key:${e.key}`), true);
        const tick = () => { t.push('frame'); if (t.length < 40) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await page.evaluate(() => { setTimeout(() => { const t0 = performance.now(); while (performance.now() - t0 < 60) { /* busy */ } }, 0); });
      await sleep(5);
      await Promise.all([...gKey(cdp, 'size'), ...(key ? gKey(cdp, key) : [])]);
      const s1 = await gAfter(page);
      await cdp.detach();
      const trace = await page.evaluate(() => window.__trace.join(' ').replace(/^(frame )+/, '').split(' ').slice(0, 4).join(' '));
      const { bad, row } = gVerdict(mode, key, s0, s1);
      const raced = !key || new RegExp(`^size key:= key:${G_KEYS[key].key}`).test(trace);
      if (!raced) bad.push(`not in one frame: ${trace}`);
      const name = `G ${mode === 'edit' ? '编辑' : '分栏'}: ${key ? `⌘= and ${G_NAMES[key]} in one frame` : '⌘= alone (control)'}`;
      const what = key === null ? 'every pane keeps its line (±1), the caret on screen'
        : ['right', 'lineEnd', 'letter'].includes(key) ? 'the caret stays on the restored screen: the reading place stays (±1), the caret on screen'
          : `the key's own scroll survives, the caret on screen${mode === 'split' ? ', the preview with the editor' : ''}`;
      check(`${name}: ${what}`, bad.length === 0, `${bad.length ? `${bad.join(', ')} — ` : ''}${row}; trace ${trace}`);
      if (mode === 'split') await syncWorks(page, name);
    }
  }
  // (4) huge.md, 分栏: ⌘↓ 50 ms after ⌘= (a real gap: where it lands depends on the load).
  const s0 = await gStart(page, 'split', 'huge');
  const cdp = await page.context().newCDPSession(page);
  await Promise.all(gKey(cdp, 'size'));
  await sleep(50);
  await Promise.all(gKey(cdp, 'end'));
  await cdp.detach();
  const s1 = await gAfter(page);
  const { bad, row } = gVerdict('split', 'end', s0, s1);
  check('G 分栏 huge.md: ⌘= then ⌘↓ 50 ms later: both panes at the end, the caret on screen and in the preview', bad.length === 0, bad.length ? `${bad.join(', ')} — ${row}` : row);
  await syncWorks(page, 'G 分栏 huge.md');
  await partGEdges(page);
};

// (5)–(7), fix3 round (v2:position finding 3): two details of case 2 (CONTRACT §12.3 App) that no check above pinned —
// mutant S-anchor (the burst frame compares the selection's anchor, not its head) and mutant S-lenient (the on-screen
// test allows ±200 px, not ±1) passed them all — and the documented outcome of a TOC click in the same frame as ⌘=.
/** ⌘= and a second input (`second()` sends its CDP messages) queued behind one 60 ms busy task, so that both run before
 *  the next frame. window.__trace records size changes, keydowns, navigations and frames (gTrace reads it). */
const gSameFrame = async (page, cdp, second) => {
  await page.evaluate(() => {
    const t = (window.__trace = []);
    window.__mdr.app.typography.onChange(() => t.push('size'));
    window.__mdr.app.bus.on('nav:gotoLine', () => t.push('nav'));
    window.addEventListener('keydown', (e) => t.push(`key:${e.key}`), true);
    const tick = () => { t.push('frame'); if (t.length < 40) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.evaluate(() => { setTimeout(() => { const t0 = performance.now(); while (performance.now() - t0 < 60) { /* busy */ } }, 0); });
  await sleep(5);
  await Promise.all([...gKey(cdp, 'size'), ...second()]);
};
const gTrace = (page) => page.evaluate(() => window.__trace.join(' ').replace(/^(frame )+/, '').split(' ').slice(0, 4).join(' '));
const G_MODE = { edit: '编辑', split: '分栏', preview: '预览' };
const partGEdges = async (page) => {
  // (5) ⇧⌘↓ in the same frame as ⌘=: the selection grows to the end of the document — its head moves, its anchor stays
  // on the line the caret was on. The burst frame must look at the head: S-anchor saw no move and put the editor back
  // on its capture, the head 11 000 lines below, off screen.
  for (const mode of ['edit', 'split']) {
    const s0 = await gStart(page, mode);
    const cdp = await page.context().newCDPSession(page);
    await gSameFrame(page, cdp, () => gKey(cdp, 'selEnd'));
    const s1 = await gAfter(page);
    await cdp.detach();
    const trace = await gTrace(page);
    const { bad, row } = gVerdict(mode, 'selEnd', s0, s1);
    if (!/^size key:= key:ArrowDown/.test(trace)) bad.push(`not in one frame: ${trace}`);
    const name = `G ${G_MODE[mode]}: ⌘= and ⇧⌘↓ in one frame (the head moves, the anchor stays)`;
    check(`${name}: the key's own scroll survives — the editor at its end, the head on screen, the anchor kept${mode === 'split' ? ', the preview with the editor' : ''}`,
      bad.length === 0, `${bad.length ? `${bad.join(', ')} — ` : ''}${row}; trace ${trace}`);
    if (mode === 'split') await syncWorks(page, name);
  }
  // (6) The caret on the last line drawn whole, then ⌘= and ↓ in one frame. The step pushes that line down (the text
  // grows, the top line stays) and ↓ puts the head on the next one: with the editor back on its capture the head would
  // sit a line or two below the screen, which S-lenient counted as on screen (the editor put back, the head out of
  // sight). It must end on screen: the editor stays where CodeMirror scrolled the head into view, a few lines lower.
  for (const mode of ['edit', 'split']) {
    const s0 = await gStart(page, mode);
    // The caret to the END of that line (its last row when it wraps, so that ↓ leaves the line), without a scroll.
    const last = await page.evaluate(() => {
      const v = window.__mdr.app.editor.view, sr = v.scrollDOM.getBoundingClientRect();
      let best = null;
      for (const el of v.contentDOM.querySelectorAll('.cm-line')) {
        const r = el.getBoundingClientRect();
        if (r.height > 0 && r.top >= sr.top && r.bottom <= sr.bottom - 1) best = el;
      }
      if (!best) return null;
      const line = v.state.doc.lineAt(v.posAtDOM(best, 0));
      v.dispatch({ selection: { anchor: line.to } });
      return line.number;
    });
    await page.evaluate(() => window.__frames(6));
    await sleep(300);
    const sL = { ...s0, ...(await page.evaluate(() => ({ panes: window.__panes(), caret: window.__caret() }))) };
    const cdp = await page.context().newCDPSession(page);
    await gSameFrame(page, cdp, () => gKey(cdp, 'down'));
    const s1 = await gAfter(page);
    await cdp.detach();
    const trace = await gTrace(page);
    const { bad, row } = gVerdict(mode, 'down', sL, s1);
    if (!(last !== null && sL.caret.line === last && sL.caret.onScreen && sL.panes.ed.line === s0.panes.ed.line)) {
      bad.push(`set-up: the caret not on the last line drawn whole (${last}): caret ${sL.caret.line} ${sL.caret.onScreen ? 'on' : 'off'} screen, top ${s0.panes.ed.line} → ${sL.panes.ed.line}`);
    }
    if (!/^size key:= key:ArrowDown/.test(trace)) bad.push(`not in one frame: ${trace}`);
    const name = `G ${G_MODE[mode]}: the caret on the last line drawn whole, ⌘= and ↓ in one frame`;
    check(`${name}: the head on the next line and on screen, the editor 0–6 lines lower${mode === 'split' ? ', the preview with the editor' : ''}`,
      bad.length === 0, `${bad.length ? `${bad.join(', ')} — ` : ''}${row}; trace ${trace}`);
    if (mode === 'split') await syncWorks(page, name);
  }
  // (7) INFO, not counted (CONTRACT §12.10): a TOC click in the same frame as ⌘=. Documented: in 编辑 and 分栏 the
  // navigation is kept — it moves the focused editor's head off the restored screen (case 2) — and in 分栏 the preview
  // then follows the editor's line instead of putting the heading on top (about 370 px lower); in 预览 the burst frame's
  // restore undoes it. Printed so that a change of this outcome shows in the log.
  for (const mode of ['edit', 'split', 'preview']) {
    const name = `G ${G_MODE[mode]}: ⌘= and a TOC click in one frame`;
    try {
      let s0;
      if (mode === 'preview') {
        await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
        await page.goto(`http://localhost:${PORT}/?doc=/test-data/medium.md&mode=preview`);
        await page.waitForFunction(() => !!window.__mdr?.app && window.__mdr.app.preview.blockCount() > 0, null, { timeout: 120_000 });
        await page.evaluate(() => window.__mdr.waitIdle());
        await page.evaluate(() => window.__frames(8));
        await sleep(300);
        await page.evaluate(() => { const a = window.__mdr.app; a.preview.scrollToLine(Math.round(a.editor.view.state.doc.lines * 0.45), 0.3); });
        await page.evaluate(() => window.__frames(8));
        await sleep(400);
        s0 = await page.evaluate(() => ({ panes: window.__panes() }));
      } else s0 = await gStart(page, mode);   // the reader's caret clicked into the editor: it has the focus
      await page.waitForFunction(() => document.querySelectorAll('.mdr-toc [data-line]').length > 50, null, { timeout: 30_000 });
      const t = await page.evaluate(() => {
        const items = [...document.querySelectorAll('.mdr-toc [data-line]')];
        const a = items[Math.floor(items.length * 0.8)];
        a.scrollIntoView({ block: 'center' });
        return Number(a.dataset.line);
      });
      await page.evaluate(() => window.__frames(4));
      await sleep(200);
      const pt = await page.evaluate((l) => {
        const r = document.querySelector(`.mdr-toc [data-line="${l}"]`).getBoundingClientRect();
        return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 };
      }, t);
      const mouse = (cdp, type) => cdp.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      const cdp = await page.context().newCDPSession(page);
      await gSameFrame(page, cdp, () => [mouse(cdp, 'mousePressed'), mouse(cdp, 'mouseReleased')]);
      await page.evaluate(() => window.__frames(40));
      await sleep(1500);
      await cdp.detach();
      const trace = await gTrace(page);
      const s = await page.evaluate((l) => {
        const a = window.__mdr.app, m = a.layout.getMode(), v = a.editor.view;
        const sr = v.scrollDOM.getBoundingClientRect(), er = a.preview.el.getBoundingClientRect();
        const c = m === 'preview' ? null : v.coordsAtPos(v.state.doc.line(l).from);
        const w = m === 'edit' ? null : a.preview.elementOfBlock(a.preview.blockAtLine(l).id);
        return {
          ed: m === 'preview' ? null : a.editor.topVisible().line, pv: m === 'edit' ? null : a.preview.topVisible().line,
          edY: c ? Math.round(c.top - sr.top) : null, edH: Math.round(sr.height),
          pvY: w ? Math.round(w.getBoundingClientRect().top - er.top) : null, size: a.typography.state().size,
          caret: v.state.doc.lineAt(v.state.selection.main.head).number,
        };
      }, t);
      const edShows = s.edY !== null && s.edY >= 0 && s.edY < s.edH && s.caret === t;
      const seen = mode === 'preview'
        ? (Math.abs(s.pv - s0.panes.pv.line) <= 1 ? 'undone' : s.pvY !== null && Math.abs(s.pvY) <= 2 ? 'kept' : 'neither')
        : edShows ? 'kept' : Math.abs(s.ed - s0.panes.ed.line) <= 1 ? 'undone' : 'neither';
      const follows = mode === 'split' && Math.abs(s.pv - s.ed) <= 2 && !(s.pvY !== null && Math.abs(s.pvY) <= 2);
      const documented = mode === 'preview' ? seen === 'undone' : seen === 'kept' && (mode === 'edit' || follows);
      const where = [
        s.ed !== null ? `editor ${s0.panes.ed.line} → ${s.ed}, the heading at y${s.edY} of ${s.edH}, caret ${s.caret}` : '',
        s.pv !== null ? `preview ${s0.panes.pv.line} → ${s.pv}, the heading ${s.pvY === null ? 'not drawn' : `at y${s.pvY}`}` : '',
      ].filter(Boolean).join('; ');
      const raced = /^size key:= nav/.test(trace);
      console.log(`INFO  ${name} (TOC line ${t}; not counted)  — documented (CONTRACT §12.10): ${mode === 'preview' ? 'undone' : mode === 'split' ? 'kept, the preview on the editor\'s line (the heading not on top)' : 'kept'}; seen: ${seen}${mode === 'split' && seen === 'kept' ? (follows ? ', the preview on the editor\'s line' : ', the preview NOT on the editor\'s line') : ''} — ${!raced ? 'NOT IN ONE FRAME, no reading' : documented ? 'as documented' : 'DIFFERS from §12.10'}; ${where}; size ${s.size}; trace ${trace}`);
    } catch (e) {
      console.log(`INFO  ${name} (not counted)  — could not run: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
};

// ---------------------------------------------------------------------------------------------- run
try {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  const page = await newPage(context, errors);
  await open(page);
  console.log(`dev page ${PAGE}; screenshots in ${OUT}`);
  if (PARTS.has('A')) {
    await runPlace(page, '编辑', 'edit', 'editor', false);
    await runPlace(page, '分栏 (preview master)', 'split', 'preview', false);
    await runPlace(page, '分栏 (editor master)', 'split', 'editor', true);
    await runPlace(page, '预览', 'preview', 'preview', false);
    // Control: the same 16→22 px change written straight onto <html>, around App, does move the reading line — the
    // zero drift above is App's doing (the model is not recalibrated then, so only the drawn line shows the move).
    await readMiddle(page, 'preview', 'preview');
    const c0 = await look(page);
    await page.evaluate(() => document.documentElement.style.setProperty('--mdr-content-font-size', '22px'));
    await settle(page);
    const c1 = await look(page);
    measured['control: 16→22 px around App, 预览 drawn top line moved by'] = c1.pvVis - c0.pvVis;
    measured['long-animation-frame observed'] = await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'));
    await page.evaluate(() => document.documentElement.style.removeProperty('--mdr-content-font-size'));
    await open(page);
  }
  if (PARTS.has('B')) await partB(page);
  if (PARTS.has('C')) {
    await page.evaluate(() => localStorage.clear());
    await open(page);
    await partC(page);
  }
  if (PARTS.has('D')) await partD(context, page, errors);
  if (PARTS.has('E')) await partE(page);
  if (PARTS.has('F')) await partF(page);
  if (PARTS.has('G')) await partG(page);
  check('no page errors', errorsOf(errors).length === 0, errorsOf(errors).slice(0, 3).join(' | '));
  console.log(JSON.stringify(measured, null, 1));
  await browser.close();
} catch (e) {
  failures++;
  console.log('FAIL  crashed —', e?.stack ?? e);
  try { await browser?.close(); } catch { /* exiting anyway */ }
}
clearTimeout(killer);
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
