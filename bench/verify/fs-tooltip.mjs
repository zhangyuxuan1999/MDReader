// bench/verify/fs-tooltip.mjs — real-browser check of the toolbar tooltip and the toolbar tail (CONTRACT §12.4, §12.5).
//
// Run:  npx vite --port 5323 --strictPort   (in another shell)
//       MDR_BASE=http://localhost:5323 MDR_OUT=<scratch dir> node bench/verify/fs-tooltip.mjs
// Real mouse moves (Playwright Chromium). Times are taken inside the page (the pointerover event → the
// tooltip's own mutation), so they do not include Playwright's round trips. When App does not install
// the tooltip yet (before wave 2 of the font-settings round), the script installs it itself, exactly as
// App will: installTooltips(header.mdr-toolbar, .mdr-overlay).
// Checks: first show at ~400 ms (never before 350), a neighbour swap within 60 ms, hidden by a click and
// kept hidden while the pointer stays, hidden by a key and a wheel, no title attribute in the header,
// the tip inside the window (8 px margin) for the first and the last button at 640×420 and 1280×800, the
// elevated colours (= the toolbar's background) in light and dark, pointer-events none, no fade under
// reduced motion; the toolbar at 640 / 720 / 756 / 834 / 864 / 1280 px: height, lines, every
// .mdr-toolbar__btn visible and ≥ 20×20, the tail on one line, no horizontal overflow.
// A press that opens an overlay under a still pointer (the gear → 设置): closed again, no tip pops up by itself;
// moved meanwhile, or a real leave and return, and the tip comes back.
// Width sweeps in 1 px steps (MDR_SWEEP_STEP to thin them): 400 → 1300 px, 1300 → 400 px, and 400 → 1300 px again
// with a long file name (a wider chip). In each, no line of the wrapped toolbar starts or ends with a visible
// separator, every line's first item is aligned with line 1's, the height and the separator marks (is-line-start /
// is-line-end / is-pulled) are the same 1 frame and 10 frames after each resize, and every button is visible and
// ≥ 20×20; one line from ~850 px up (843 with small.md), the same width both ways; no ResizeObserver loop error.
// Screenshots (light and dark: toolbar, tooltip, the wrapped toolbar at 498, 520 and 700 px) go to MDR_OUT.
// Exit 0 = every check passed, 1 otherwise.
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = process.env.MDR_BASE ?? 'http://localhost:5323';
const OUT = process.env.MDR_OUT ?? '/tmp/mdr-fs-tooltip';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KILL = setTimeout(() => { console.log('GLOBAL TIMEOUT'); process.exit(3); }, 2_400_000); // three 1 px sweeps

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

const center = async (sel) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
};
const tipState = () => page.evaluate(() => {
  const el = document.querySelector('.mdr-overlay > .mdr-tooltip');
  if (!el || el.hidden) return null;
  const r = el.getBoundingClientRect();
  return { text: el.textContent, label: el.firstChild?.textContent ?? '', rect: { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width }, vw: innerWidth, vh: innerHeight };
});
/** Moves the pointer onto the document panes, away from the toolbar, and waits out any warm window. */
const rest = async () => {
  const vp = page.viewportSize();
  await page.mouse.move(Math.round(vp.width / 2), vp.height - 60, { steps: 3 });
  await sleep(750);
};

try {
  await page.goto(`${BASE}/?doc=/test-data/small.md&mode=split`);
  await page.waitForFunction(() => !!window.__mdr, null, { timeout: 30000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  await sleep(300);

  // ---- install (unless App already did) and instrument
  await rest();
  const probe = await center('[data-cmd="file.open"]');
  await page.mouse.move(probe.x, probe.y, { steps: 4 });
  await sleep(700);
  const appInstalled = (await tipState()) !== null;
  if (!appInstalled) {
    await page.evaluate(async () => {
      const m = await import('/src/app/tooltip.ts');
      window.__fsTip = m.installTooltips(document.querySelector('header.mdr-toolbar'), document.querySelector('.mdr-overlay'));
    });
  }
  console.log(`tooltip installed by ${appInstalled ? 'App' : 'this script (App does it in wave 2)'}`);
  await page.evaluate(() => {
    const log = (window.__tipLog = []);
    const now = () => performance.now();
    const tipOf = (n) => n?.closest?.('[data-tip]');
    document.addEventListener('pointerover', (e) => { const t = tipOf(e.target); if (t) log.push({ ev: 'over', tip: t.dataset.tip, t: now() }); }, true);
    document.addEventListener('pointerout', (e) => { const t = tipOf(e.target); if (t && !t.contains(e.relatedTarget)) log.push({ ev: 'out', tip: t.dataset.tip, t: now() }); }, true);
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
  await rest();
  await takeLog();

  // ---- no native title anywhere in the top bar
  const titled = await page.evaluate(() => [...document.querySelectorAll('header.mdr-toolbar [title], header.mdr-toolbar[title]')].map((e) => `${e.className || e.tagName}=${e.getAttribute('title')}`));
  check('no title attribute anywhere in header.mdr-toolbar', titled.length === 0, titled.length ? `found: ${titled.join(' | ')}` : '');

  // ---- first show: ~400 ms after the pointer arrives, never before 350
  const save = await center('[data-cmd="file.save"]');
  await page.mouse.move(save.x, save.y, { steps: 4 });
  await sleep(650);
  let log = await takeLog();
  const saveTip = await page.evaluate(() => document.querySelector('[data-cmd="file.save"]').dataset.tip);
  const over = log.find((x) => x.ev === 'over' && x.tip === saveTip);
  const shown = log.find((x) => x.ev === 'tip' && x.vis && x.text === saveTip);
  const firstMs = over && shown ? Math.round(shown.t - over.t) : null;
  check('first show at ~400 ms after entering (350–520 ms)', firstMs !== null && firstMs >= 350 && firstMs <= 520, `${firstMs} ms (${saveTip})`);
  const st = await tipState();
  check('the tip shows the title and the shortcut', !!st && st.label === saveTip && st.text.length > saveTip.length, JSON.stringify(st?.text));
  const fx = await page.evaluate(() => {
    const el = document.querySelector('.mdr-overlay > .mdr-tooltip');
    const cs = getComputedStyle(el);
    const bar = getComputedStyle(document.querySelector('header.mdr-toolbar'));
    return { pe: cs.pointerEvents, z: cs.zIndex, pos: cs.position, bg: cs.backgroundColor, barBg: bar.backgroundColor, color: cs.color, transition: cs.transitionDuration, font: `${cs.fontSize}/${cs.lineHeight}` };
  });
  check('pointer-events none (beats .mdr-overlay > *), fixed, z-index 1100', fx.pe === 'none' && fx.pos === 'fixed' && fx.z === '1100', JSON.stringify(fx));
  check('light: elevated surface (same background as the toolbar), 120 ms fade', fx.bg === fx.barBg && fx.transition === '0.12s', `${fx.bg} vs bar ${fx.barBg}; ${fx.transition}; ${fx.font}`);

  // ---- neighbour swap: immediate while one is visible
  const open = await center('[data-cmd="file.open"]');
  await page.mouse.move(open.x, open.y, { steps: 5 });
  await sleep(120);
  log = await takeLog();
  const openTip = await page.evaluate(() => document.querySelector('[data-cmd="file.open"]').dataset.tip);
  const over2 = log.find((x) => x.ev === 'over' && x.tip === openTip);
  const out2 = log.find((x) => x.ev === 'out' && x.tip === saveTip);
  const swap = log.find((x) => x.ev === 'tip' && x.vis && x.text === openTip);
  const swapMs = over2 && swap ? Math.round(swap.t - over2.t) : null;
  const sinceLeave = out2 && swap ? Math.round(swap.t - out2.t) : null;
  const hiddenBetween = log.some((x) => x.ev === 'tip' && !x.vis);
  check('a neighbour swaps within 60 ms, without hiding in between', swapMs !== null && swapMs < 60 && !hiddenBetween, `${swapMs} ms after entering, ${sinceLeave} ms after leaving 保存`);

  // ---- a click hides it and it stays hidden while the pointer stays
  await page.mouse.down();
  const afterDown = await tipState();
  await page.mouse.up();
  await sleep(700);
  const afterWait = await tipState();
  check('a press hides it; it stays hidden while the pointer stays on that button', afterDown === null && afterWait === null);
  await rest();

  // ---- a key and a wheel hide it
  await page.mouse.move(save.x, save.y, { steps: 4 });
  await sleep(550);
  const beforeKey = await tipState();
  await page.keyboard.press('Shift');
  const afterKey = await tipState();
  check('any key hides it', beforeKey !== null && afterKey === null);
  await rest();
  await page.mouse.move(save.x, save.y, { steps: 4 });
  await sleep(550);
  const beforeWheel = await tipState();
  await page.mouse.wheel(0, 60);
  await sleep(50);
  const afterWheel = await tipState();
  check('a wheel hides it', beforeWheel !== null && afterWheel === null);
  await rest();

  // ---- leave and come back inside the warm window: quick
  await page.mouse.move(save.x, save.y, { steps: 4 });
  await sleep(550);
  await page.mouse.move(save.x, 400, { steps: 2 });   // down into the editor
  await sleep(250);
  await takeLog();
  await page.mouse.move(save.x, save.y, { steps: 2 });
  await sleep(200);
  log = await takeLog();
  const over3 = log.find((x) => x.ev === 'over' && x.tip === saveTip);
  const shown3 = log.find((x) => x.ev === 'tip' && x.vis);
  const warmMs = over3 && shown3 ? Math.round(shown3.t - over3.t) : null;
  check('re-entering within 500 ms of the hide shows after ~50 ms', warmMs !== null && warmMs >= 40 && warmMs <= 120, `${warmMs} ms`);
  await rest();

  // ---- reduced motion: no fade
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const rm = await page.evaluate(() => getComputedStyle(document.querySelector('.mdr-overlay > .mdr-tooltip')).transitionDuration);
  check('no fade under prefers-reduced-motion', rm === '0s', rm);
  await page.emulateMedia({ reducedMotion: null });

  // ---- keyboard: a :focus-visible focus shows after 400 ms, Tab hides it and the next button shows its
  // own, focus leaving hides it
  await page.evaluate(() => document.querySelector('[data-cmd="file.new"]').focus({ focusVisible: true }));
  await sleep(250);
  const kf0 = await tipState();
  await sleep(250);
  const kf1 = await tipState();
  await page.keyboard.press('Tab');
  const kf2 = await tipState();
  const kfOn = await page.evaluate(() => ({ cmd: document.activeElement?.dataset?.cmd, fv: document.activeElement?.matches(':focus-visible') }));
  await sleep(500);
  const kf3 = await tipState();
  await page.evaluate(() => document.activeElement.blur());
  const kf4 = await tipState();
  const tipOfFocused = await page.evaluate((cmd) => document.querySelector(`[data-cmd="${cmd}"]`)?.dataset.tip, kfOn.cmd);
  check('keyboard focus: tip after 400 ms, Tab hides it and the next one shows its own, blur hides',
    kf0 === null && kf1?.label === '新建' && kf2 === null && kfOn.fv === true && kf3?.label === tipOfFocused && kf4 === null,
    `250 ms ${kf0?.label ?? '-'}, 500 ms ${kf1?.label ?? '-'}, after Tab ${kf2?.label ?? '-'} → ${kfOn.cmd} (focus-visible ${kfOn.fv}) ${kf3?.label ?? '-'}, after blur ${kf4?.label ?? '-'}`);
  await rest();

  // ---- inside the window: first and last button at 640×420 and 1280×800
  for (const [w, h] of [[640, 420], [1280, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(250);
    for (const which of ['first', 'last']) {
      const sel = await page.evaluate((which) => {
        const all = [...document.querySelectorAll('header.mdr-toolbar .mdr-toolbar__btn')];
        return `[data-cmd="${(which === 'first' ? all[0] : all[all.length - 1]).dataset.cmd}"]`;
      }, which);
      await rest();
      const c = await center(sel);
      await page.mouse.move(c.x, c.y, { steps: 4 });
      await sleep(550);
      const s = await tipState();
      const ok = !!s && s.rect.l >= 7.5 && s.rect.r <= s.vw - 7.5 && s.rect.t >= c.b.y + c.b.height + 5 && s.rect.b <= s.vh;
      check(`${w}×${h}: the tip of the ${which} button (${sel}) is below it and inside the window`, ok,
        s ? `tip [${s.rect.l.toFixed(1)}, ${s.rect.r.toFixed(1)}] × [${s.rect.t.toFixed(1)}, ${s.rect.b.toFixed(1)}] in ${s.vw}×${s.vh}; button bottom ${(c.b.y + c.b.height).toFixed(1)}; ${JSON.stringify(s.text)}` : 'not shown');
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await rest();

  // ---- screenshots, light and dark (toolbar; a tooltip)
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => window.__mdr.app.theme.set(t), theme);
    await sleep(200);
    const bar = await page.locator('header.mdr-toolbar').boundingBox();
    await page.screenshot({ path: `${OUT}/toolbar-${theme}.png`, clip: { x: 0, y: 0, width: bar.width, height: bar.height } });
    const c = await center('[data-cmd="view.toggleToc"]');
    await page.mouse.move(c.x, c.y, { steps: 4 });
    await sleep(600);
    const s = await tipState();
    const colours = await page.evaluate(() => {
      const el = document.querySelector('.mdr-overlay > .mdr-tooltip');
      return { bg: getComputedStyle(el).backgroundColor, barBg: getComputedStyle(document.querySelector('header.mdr-toolbar')).backgroundColor, fg: getComputedStyle(el).color };
    });
    check(`${theme}: the tip uses the elevated surface (not inverted)`, !!s && colours.bg === colours.barBg, JSON.stringify(colours));
    await page.screenshot({ path: `${OUT}/tooltip-${theme}.png`, clip: { x: Math.max(0, c.x - 220), y: 0, width: 440, height: bar.height + 50 } });
    // The tail with the tip of the size button.
    const v = await center('.mdr-toolbar__value');
    await page.mouse.move(v.x, v.y, { steps: 4 });
    await sleep(150);
    await page.screenshot({ path: `${OUT}/tail-tip-${theme}.png`, clip: { x: Math.max(0, v.x - 260), y: 0, width: 520, height: bar.height + 50 } });
    await rest();
  }
  await page.evaluate(() => window.__mdr.app.theme.set('system'));

  // ---- the toolbar across widths
  const rows = [];
  for (const w of [640, 720, 756, 834, 864, 1280]) {
    await page.setViewportSize({ width: w, height: 800 });
    await sleep(250);
    const m = await page.evaluate(() => {
      const bar = document.querySelector('header.mdr-toolbar');
      const vw = document.documentElement.clientWidth;
      const items = [...bar.children].filter((c) => c.getBoundingClientRect().width > 0);
      const centres = items.map((c) => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2; }).sort((a, b) => a - b);
      let lines = 0, last = -1e9;
      for (const y of centres) { if (y - last > 8) lines++; last = y; }
      const tail = bar.querySelector('.mdr-toolbar__tail');
      const tailTops = [...tail.children].map((c) => { const r = c.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); });
      const btns = [...bar.querySelectorAll('.mdr-toolbar__btn')].map((b) => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return { cmd: b.dataset.cmd, ok: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width >= 20 && r.height >= 20 && r.left >= 0 && r.right <= vw + 0.5 }; });
      const wrapped = items.filter((c) => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2 - centres[0] > 8; }).map((c) => c.dataset.cmd || c.className.replace('mdr-toolbar__', ''));
      return { h: Math.round(bar.getBoundingClientRect().height), lines, tailOneLine: Math.max(...tailTops) - Math.min(...tailTops) <= 1, bad: btns.filter((b) => !b.ok).map((b) => b.cmd), overflowX: document.documentElement.scrollWidth > vw, line2: wrapped };
    });
    rows.push({ w, ...m });
    check(`${w} px: every .mdr-toolbar__btn visible and ≥ 20×20, the tail on one line, no horizontal overflow`, m.bad.length === 0 && m.tailOneLine && !m.overflowX, `height ${m.h} px, ${m.lines} line(s)${m.line2.length ? `; below line 1: ${m.line2.join(', ')}` : ''}${m.bad.length ? `; bad: ${m.bad.join(',')}` : ''}`);
  }
  console.log('toolbar: ' + rows.map((r) => `${r.w}px → ${r.h} px / ${r.lines} line(s)`).join(' · '));

  // ---- a press that opens an overlay under a still pointer: no tip by itself once it closes
  await page.setViewportSize({ width: 1280, height: 800 });
  await rest();
  const gear = await center('[data-cmd="view.settings"]');
  const gearTip = await page.evaluate(() => document.querySelector('[data-cmd="view.settings"]').dataset.tip);
  const pressGear = async () => {
    await page.mouse.move(gear.x, gear.y, { steps: 4 });
    await sleep(550);
    await page.mouse.down();
    await page.mouse.up();
    await sleep(300);
    return page.evaluate(() => !!document.querySelector('.mdr-settings'));
  };
  const opened1 = await pressGear();
  await page.keyboard.press('Escape');
  await sleep(1000);
  const still = await tipState();
  check('the gear pressed (设置 opens under the pointer) and Escape: no tip pops up by itself', opened1 && still === null, still ? JSON.stringify(still.text) : '');
  await rest();
  const opened2 = await pressGear();
  await page.mouse.move(gear.x + 7, gear.y, { steps: 2 }); // over the backdrop, still above the gear
  await sleep(200);
  await page.keyboard.press('Escape');
  await sleep(150);
  const early = await tipState();
  await sleep(650);
  const moved = await tipState();
  check('…moved 7 px while it was open: the tip comes back (after the full delay)', opened2 && early === null && moved?.label === gearTip, `${early?.label ?? '-'} at 150 ms, ${moved?.label ?? '-'} at 800 ms`);
  await rest();
  const opened3 = await pressGear();
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.mouse.move(gear.x, gear.y + 60, { steps: 2 }); // a real leave…
  await sleep(100);
  await page.mouse.move(gear.x, gear.y, { steps: 2 }); // …and back, at the press point
  await sleep(650);
  const back = await tipState();
  check('…a real leave and return, at the press point: the tip', opened3 && back?.label === gearTip, back?.label ?? '-');
  await rest();

  // ---- the wrapped toolbar: width sweeps, upward and downward, and upward again with a long file name (a wider chip)
  const armRo = () => page.evaluate(() => {
    window.__roErrors = [];
    window.addEventListener('error', (e) => { if (/ResizeObserver/.test(e.message ?? '')) window.__roErrors.push(e.message); });
  });
  await armRo();
  const roErrors = [];
  const takeRo = async () => { roErrors.push(...((await page.evaluate(() => window.__roErrors?.splice(0))) ?? [])); };
  /** The toolbar after a resize: its height 1 frame and 10 frames after it, and the separator marks of markLineStarts
   *  after the first frame's ResizeObserver delivery and 10 frames after it (a decision that undid itself would differ),
   *  then the lines as drawn: which visible item starts and which ends each line. A frame runs its requestAnimationFrame
   *  callbacks before layout and the ResizeObserver delivery, and paints after them: the marks read in the first
   *  callback are still the previous width's (never painted at this width), so they are read in the second. */
  const measure = () => page.evaluate(() => new Promise((res) => {
    const bar = document.querySelector('header.mdr-toolbar');
    const height = () => Math.round(bar.getBoundingClientRect().height * 10) / 10;
    const MARKS = ['is-line-start', 'is-line-end', 'is-pulled'];
    const marks = () => [...bar.querySelectorAll('.is-line-start, .is-line-end, .is-pulled')]
      .map((el) => `${el.dataset.cmd || el.className.split(' ')[0]}:${MARKS.filter((c) => el.classList.contains(c)).join('+')}`).join(' ');
    let n = 0;
    let h1 = 0;
    let m0 = '';
    let m1 = '';
    const frame = () => {
      n++;
      if (n === 1) { h1 = height(); m0 = marks(); }
      if (n === 2) m1 = marks();
      if (n < 10) { requestAnimationFrame(frame); return; }
      const vw = document.documentElement.clientWidth;
      const items = [];
      const walk = (el) => {
        for (const c of el.children) {
          if (c.classList.contains('mdr-toolbar__tail') || c.classList.contains('mdr-toolbar__group')) { walk(c); continue; }
          const r = c.getBoundingClientRect();
          const cs = getComputedStyle(c);
          if (r.width === 0 || cs.display === 'none') continue;
          items.push({ sep: c.classList.contains('mdr-toolbar__sep'), chip: c.classList.contains('mdr-toolbar__file'), vis: cs.visibility !== 'hidden', left: r.left, mid: (r.top + r.bottom) / 2 });
        }
      };
      walk(bar);
      const rows = [];
      for (const it of items) {
        let row = rows.find((x) => Math.abs(x.mid - it.mid) < 8);
        if (!row) rows.push((row = { mid: it.mid, items: [] }));
        row.items.push(it);
      }
      rows.sort((a, b) => a.mid - b.mid);
      // The first and the last visible item of each line (App's chip, right-aligned by its auto margin, is neither).
      const drawn = rows.map((row) => row.items.filter((i) => i.vis && !i.chip).sort((a, b) => a.left - b.left)).filter((r) => r.length);
      const firsts = drawn.map((r) => r[0]);
      const lasts = drawn.map((r) => r[r.length - 1]);
      const bad = [...bar.querySelectorAll('.mdr-toolbar__btn')].filter((b) => {
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return !(cs.display !== 'none' && cs.visibility !== 'hidden' && r.width >= 20 && r.height >= 20 && r.left >= 0 && r.right <= vw + 0.5);
      }).map((b) => b.dataset.cmd);
      res({
        h1, h10: height(), m1, m10: marks(), early: m0 !== m1, lines: rows.length,
        sepFirst: firsts.filter((f) => f.sep).length, sepLast: lasts.filter((f) => f.sep).length,
        misaligned: firsts.filter((f) => Math.abs(f.left - firsts[0].left) > 1).length, bad,
      });
    };
    requestAnimationFrame(frame);
  }));
  const step = Number(process.env.MDR_SWEEP_STEP ?? 1);
  const ranges = (ws) => {
    const out = [];
    for (const w of ws) {
      const last = out[out.length - 1];
      if (last && w === last[1] + step) last[1] = w;
      else out.push([w, w]);
    }
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ') || 'none';
  };
  /** One sweep from `from` to `to` px in steps of MDR_SWEEP_STEP; `again` restores the page's state after a reload. */
  const runSweep = async (label, from, to, again = async () => {}) => {
    const dir = from <= to ? step : -step;
    const sweep = [];
    for (let w = from; dir > 0 ? w <= to : w >= to; w += dir) {
      await page.setViewportSize({ width: w, height: 800 });
      let m = null;
      for (let attempt = 0; attempt < 3 && !m; attempt++) {
        try {
          m = await measure();
        } catch (e) {
          // A dev server reload (another file changed): wait for the app and measure this width again.
          console.log(`  ${w} px: ${String(e).slice(0, 80)} — retrying`);
          await page.waitForFunction(() => !!window.__mdr?.app, null, { timeout: 60000 });
          await sleep(1000);
          await armRo();
          await again();
        }
      }
      sweep.push({ w, ...m });
    }
    await takeRo();
    sweep.sort((a, b) => a.w - b.w);
    const at = (pred) => sweep.filter(pred).map((m) => m.w);
    const sepFirst = at((m) => m.sepFirst > 0);
    const sepLast = at((m) => m.sepLast > 0);
    const misaligned = at((m) => m.misaligned > 0);
    const unstable = sweep.filter((m) => m.h1 !== m.h10 || m.m1 !== m.m10).map((m) => `${m.w}:${m.h1}→${m.h10}${m.m1 === m.m10 ? '' : ` [${m.m1}] → [${m.m10}]`}`);
    const badBtns = sweep.filter((m) => m.bad.length).map((m) => `${m.w}:${m.bad.join('/')}`);
    let oneLineFrom = null;
    for (let i = sweep.length - 1; i >= 0 && sweep[i].lines === 1; i--) oneLineFrom = sweep[i].w;
    const heights = [];
    for (const m of sweep) if (!heights.length || heights[heights.length - 1].h !== m.h10) heights.push({ w: m.w, h: m.h10, lines: m.lines });
    const early = at((m) => m.early);
    console.log(`sweep ${label}, ${from}→${to} px (step ${step}): ${sweep.length} widths; height changes ${heights.map((x) => `${x.w}→${x.h}/${x.lines}`).join(' ')}; one line from ${oneLineFrom} px; marks changed by the first frame's ResizeObserver delivery at ${ranges(early)}`);
    check(`sweep ${label}: no line of the toolbar starts with a visible separator`, sepFirst.length === 0, `at ${ranges(sepFirst)}`);
    check(`sweep ${label}: no line of the toolbar ends with a visible separator`, sepLast.length === 0, `at ${ranges(sepLast)}`);
    check(`sweep ${label}: every line starts where line 1 does (±1 px)`, misaligned.length === 0, `misaligned at ${ranges(misaligned)}`);
    check(`sweep ${label}: the height (1 frame after each resize) and the separator marks (after that frame's ResizeObserver delivery) are the same 10 frames after it`, unstable.length === 0, unstable.slice(0, 6).join(' '));
    check(`sweep ${label}: every .mdr-toolbar__btn visible, ≥ 20×20 and inside the window at every width`, badBtns.length === 0, badBtns.slice(0, 5).join(' '));
    return { oneLineFrom };
  };
  const up = await runSweep('upward', 400, 1300);
  check('sweep upward: one line from ~850 px up (843 px since the separator fix, with small.md)', up.oneLineFrom !== null && up.oneLineFrom <= 850, `one line from ${up.oneLineFrom} px`);
  const down = await runSweep('downward', 1300, 400);
  check('sweep downward: one line down to the same width as upward (no hysteresis)', down.oneLineFrom === up.oneLineFrom, `${down.oneLineFrom} px downward, ${up.oneLineFrom} px upward`);
  // The wrapped toolbar as drawn: 498 px (a separator would start line 2), 520 px (one would end line 1), 700 px (the
  // tail starts line 2).
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => window.__mdr.app.theme.set(t), theme);
    for (const w of [498, 520, 700]) {
      await page.setViewportSize({ width: w, height: 400 });
      await sleep(300);
      const bar = await page.locator('header.mdr-toolbar').boundingBox();
      await page.screenshot({ path: `${OUT}/toolbar-wrapped-${theme}-${w}.png`, clip: { x: 0, y: 0, width: w, height: bar.height } });
    }
  }
  await page.evaluate(() => window.__mdr.app.theme.set('system'));
  const LONG_NAME = '二〇二六年十二月读书笔记-a-really-long-document-name.md';
  const loadLong = () => page.evaluate(async (name) => {
    const r = await fetch('/test-data/small.md');
    await window.__mdr.loadText(await r.text(), name);
  }, LONG_NAME);
  await loadLong();
  await sleep(500);
  const chip = await page.evaluate(() => document.querySelector('.mdr-toolbar__file')?.textContent ?? '');
  check('long file name: the chip shows it', chip.includes(LONG_NAME), JSON.stringify(chip));
  const long = await runSweep('with a long file name', 400, 1300, async () => { await loadLong(); await sleep(500); });
  console.log(`  with ${JSON.stringify(LONG_NAME)}: one line from ${long.oneLineFrom} px`);
  check('sweeps: no ResizeObserver loop error', roErrors.length === 0 && !errors.some((e) => /ResizeObserver/.test(e)), roErrors.slice(0, 2).join(' | '));
  check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('script ran to the end', false, e instanceof Error ? e.stack : String(e));
} finally {
  clearTimeout(KILL);
  await browser.close();
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
