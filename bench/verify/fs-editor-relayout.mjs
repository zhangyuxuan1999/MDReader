// bench/verify/fs-editor-relayout.mjs — CONTRACT §12.3 (Editor) and §12.2 in Chromium: the editor's relayout after a
// change of --mdr-content-font-size, driven exactly as App's typography hooks drive it (editor.beforeTypography() →
// write the variable on <html> → editor.afterTypography()), WITHOUT App's (line, fraction) restore (App adds it in
// wave 2: here only CodeMirror's own measure with the snapshot positions the editor). Cases:
//   A  medium.md, 编辑 mode, middle of the document: 16→22→12→16 px. After the next frame view.defaultLineHeight
//      follows the size ((px − 1) × 1.75), the line numbers stay on their lines, the top visible line drift is reported.
//   B  a 10-line document (shorter than the pane): the line numbers stay on their lines (getBoundingClientRect tops
//      and heights); control: view.requestMeasure() alone leaves them off (the case the theme swap exists for).
//   C  medium.md at 22 px, shrinking to 12 px 4000 px above the end, 400 px above it and at the very end: no
//      'Measure loop restarted' warning and a rendered line at the top edge in the first frame; 4000 px above the end
//      the top line is kept; nearer than that the text below the top line no longer fills the pane at 12 px, so the
//      pane ends at the document end and its top moves back by less than one pane of lines (never thousands).
//   D  预览 mode (editor hidden): the change does nothing to the editor (no measure, no scroll target); switching to
//      编辑 mode lines the editor up with the preview's top line within two frames.
//   E  createTypography on the live page (App's instance when App has one, else a fresh one with a fresh
//      sessionStorage offset, hooks → the editor): step ×20 up and ×20 down, one step per frame and as one burst;
//      the time of each call, the frame after it, long animation frames.
//   F  the line numbers in the UI family (review fix round): at the defaults the editor renders byte-identical to the
//      old rule (the numbers inheriting the content family; injected as a control style), and identical to itself
//      (a determinism control); with 宋体, 楷体 and a custom font (Hoefler Text, Georgia) the numbers' computed family is
//      the UI stack, their digits are lining (canvas ink of 0–9 in that font: one ascent, no descent) where the old
//      rule draws old-style ones (the control: the measurement sees them), and every visible number's row top and
//      height match its line's within 1 px.
// Run: MDR_PORT=5322 node bench/verify/fs-editor-relayout.mjs [A|B|C|D|E|F ...]   (a dev server on that port)
import { chromium } from '@playwright/test';

const PORT = process.env.MDR_PORT || '5322';
const BASE = `http://localhost:${PORT}/`;
const only = process.argv.slice(2);
const killer = setTimeout(() => {
  console.log('GLOBAL TIMEOUT');
  process.exit(3);
}, 8 * 60 * 1000);

const PROBES = `
window.__frames = (n) => new Promise((r) => { const step = (k) => (k ? requestAnimationFrame(() => step(k - 1)) : r()); step(n); });
/** Resolves in a task after the next frame has been rendered (its rAF callbacks, style, layout and paint). */
window.__afterFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
window.__font = (px) => {
  const s = document.documentElement.style;
  if (px === 16) s.removeProperty('--mdr-content-font-size'); else s.setProperty('--mdr-content-font-size', px + 'px');
};
/** What the editor paints at its top edge: the first .cm-line crossing it; gap = blank px above that line. */
window.__edTop = () => {
  const v = window.__mdr.app.editor.view, sr = v.scrollDOM.getBoundingClientRect();
  for (const el of v.contentDOM.querySelectorAll('.cm-line')) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > sr.top + 0.5) {
      const line = v.state.doc.lineAt(v.posAtDOM(el, 0)).number;
      return { line, fraction: +Math.max(0, (sr.top - r.top) / r.height).toFixed(3), gap: +Math.max(0, r.top - sr.top).toFixed(1) };
    }
  }
  return null;
};
/** Largest |top| or |height| difference between a visible line number and its line. */
window.__gutter = () => {
  const v = window.__mdr.app.editor.view, sr = v.scrollDOM.getBoundingClientRect();
  let maxOff = 0, checked = 0;
  for (const g of v.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')) {
    if (g.style.visibility === 'hidden' || !/^\\d+$/.test(g.textContent)) continue;
    const n = +g.textContent;
    if (n < 1 || n > v.state.doc.lines) continue;
    const gr = g.getBoundingClientRect();
    if (gr.bottom < sr.top || gr.top > sr.bottom) continue;
    const at = v.domAtPos(v.state.doc.line(n).from);
    const node = at.node.nodeType === 1 ? at.node : at.node.parentElement;
    const lineEl = node && node.closest('.cm-line');
    if (!lineEl) continue;
    const lr = lineEl.getBoundingClientRect();
    maxOff = Math.max(maxOff, Math.abs(gr.top - lr.top), Math.abs(gr.height - lr.height));
    checked++;
  }
  return { checked, maxOff: +maxOff.toFixed(2) };
};
window.__look = () => {
  const ed = window.__mdr.app.editor, v = ed.view;
  const tv = ed.topVisible();
  return { tv: { line: tv.line, fraction: +tv.fraction.toFixed(3) }, dom: window.__edTop(), lh: +v.defaultLineHeight.toFixed(2), gutter: window.__gutter() };
};
window.__loaf = [];
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__loaf.push({ start: e.startTime, dur: e.duration }); }).observe({ type: 'long-animation-frame' });
} catch {}
`;

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`);
};
const lhFor = (px) => (px - 1) * 1.75;

async function open(browser, query) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addInitScript(PROBES);
  const page = await context.newPage();
  const log = { warnings: [], errors: [] };
  page.on('console', (m) => {
    if (m.type() === 'warning') log.warnings.push(m.text());
    else if (m.type() === 'error') log.errors.push(m.text());
  });
  page.on('pageerror', (e) => log.errors.push(String(e)));
  await page.goto(BASE + query, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__mdr && !!window.__mdr.app, null, { timeout: 60000 });
  if (query.includes('doc=')) await page.waitForFunction(() => window.__mdr.version() > 0, null, { timeout: 120000 });
  await page.evaluate(() => window.__mdr.waitIdle());
  await page.evaluate(() => window.__frames(10));
  return { context, page, log };
}
const measureWarnings = (log) => log.warnings.filter((w) => w.includes('Measure loop restarted')).length;

const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
try {
  // ---- A: middle of medium.md, 编辑 mode.
  if (!only.length || only.includes('A')) {
    const { context, page, log } = await open(browser, '?doc=/test-data/medium.md&mode=edit');
    const steps = await page.evaluate(async () => {
      const ed = window.__mdr.app.editor;
      ed.scrollToLine(Math.floor(ed.lineCount() / 2), 0.4);
      await window.__frames(6);
      const out = [];
      for (const px of [22, 12, 16]) {
        const before = window.__look();
        const t0 = performance.now();
        ed.beforeTypography();
        window.__font(px);
        ed.afterTypography();
        const ms = performance.now() - t0;
        await window.__frames(1);
        const f1 = window.__look();
        await window.__frames(3);
        out.push({ px, ms: +ms.toFixed(2), before, f1, f4: window.__look() });
      }
      return out;
    });
    for (const s of steps) {
      console.log(`A ${s.px}px  sync ${s.ms} ms  before ${JSON.stringify(s.before.tv)} lh ${s.before.lh}  frame1 ${JSON.stringify(s.f1.tv)} dom ${JSON.stringify(s.f1.dom)} lh ${s.f1.lh} gutter ${JSON.stringify(s.f1.gutter)}  frame4 ${JSON.stringify(s.f4.tv)}`);
      check(`A ${s.px}px: defaultLineHeight follows after the next frame`, Math.abs(s.f1.lh - lhFor(s.px)) < 0.5, `${s.f1.lh} (expected ${lhFor(s.px)})`);
      check(`A ${s.px}px: line numbers on their lines`, s.f1.gutter.checked > 10 && s.f1.gutter.maxOff < 1, s.f1.gutter);
      check(`A ${s.px}px: top line kept by the snapshot (drift reported)`, s.f1.tv.line === s.before.tv.line && s.f1.dom?.gap === 0,
        `line ${s.before.tv.line}→${s.f1.tv.line}, fraction ${s.before.tv.fraction}→${s.f1.tv.fraction} (App restores the fraction in wave 2)`);
    }
    check('A: no measure-loop warnings, no page errors', measureWarnings(log) === 0 && !log.errors.length, { warnings: measureWarnings(log), errors: log.errors.slice(0, 3) });
    await context.close();
  }

  // ---- B: a document shorter than the pane.
  if (!only.length || only.includes('B')) {
    const { context, page, log } = await open(browser, '?mode=edit');
    const SHORT = '# 短文档\n\n' + Array.from({ length: 8 }, (_, i) => `第 ${i + 1} 行 short line with \`code\``).join('\n');
    const r = await page.evaluate(async (text) => {
      window.__mdr.loadText(text, 'short.md');
      await window.__mdr.waitIdle();
      await window.__frames(6);
      const ed = window.__mdr.app.editor, v = ed.view;
      const out = { lines: v.state.doc.lines, steps: [] };
      for (const px of [24, 12, 32, 16]) {
        ed.beforeTypography();
        window.__font(px);
        ed.afterTypography();
        await window.__frames(1);
        out.steps.push({ px, ...window.__look() });
      }
      // Control: the same change with view.requestMeasure() only.
      window.__font(24);
      v.requestMeasure();
      await window.__frames(2);
      out.control = { px: 24, ...window.__look() };
      ed.afterTypography();
      await window.__frames(1);
      out.repaired = window.__look();
      window.__font(16);
      ed.afterTypography();
      await window.__frames(1);
      return out;
    }, SHORT);
    check('B: the document has 10 lines', r.lines === 10, r.lines);
    for (const s of r.steps) {
      check(`B ${s.px}px: every line number on its line after the next frame`, s.gutter.checked === 10 && s.gutter.maxOff < 1, s.gutter);
      check(`B ${s.px}px: defaultLineHeight follows`, Math.abs(s.lh - lhFor(s.px)) < 0.5, `${s.lh} (expected ${lhFor(s.px)})`);
    }
    console.log(`B control (requestMeasure only, 24px): gutter ${JSON.stringify(r.control.gutter)} lh ${r.control.lh}; then afterTypography(): gutter ${JSON.stringify(r.repaired.gutter)} lh ${r.repaired.lh}`);
    check('B control: requestMeasure alone leaves the line numbers off (why the theme swap exists)', r.control.gutter.maxOff >= 1, r.control.gutter);
    check('B control: afterTypography() then aligns them', r.repaired.gutter.maxOff < 1, r.repaired.gutter);
    check('B: no page errors', !log.errors.length, log.errors.slice(0, 3));
    await context.close();
  }

  // ---- C: shrinking at the end of the document.
  if (!only.length || only.includes('C')) {
    for (const [where, fromEnd] of [['4000px above the end', 4000], ['400px above the end', 400], ['the very end', 0]]) {
      const { context, page, log } = await open(browser, '?doc=/test-data/medium.md&mode=edit');
      const r = await page.evaluate(async (fromEnd) => {
        const ed = window.__mdr.app.editor, s = ed.view.scrollDOM;
        ed.beforeTypography();
        window.__font(22);
        ed.afterTypography();
        await window.__frames(4);
        for (let i = 0; i < 3; i++) {
          s.scrollTop = 1e9;
          await window.__frames(4);
        }
        s.scrollTop = s.scrollHeight - s.clientHeight - fromEnd;
        await window.__frames(6);
        const before = { ...window.__look(), toEnd: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop) };
        ed.beforeTypography();
        window.__font(12);
        ed.afterTypography();
        await window.__frames(1);
        const f1 = { ...window.__look(), toEnd: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop) };
        await window.__frames(4);
        const f5 = { ...window.__look(), toEnd: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop), lines: ed.lineCount() };
        return { before, f1, f5, pane: s.clientHeight };
      }, fromEnd);
      console.log(`C ${where}: before ${JSON.stringify(r.before.tv)} toEnd ${r.before.toEnd}  frame1 ${JSON.stringify(r.f1.tv)} dom ${JSON.stringify(r.f1.dom)} toEnd ${r.f1.toEnd}  frame5 ${JSON.stringify(r.f5.tv)} toEnd ${r.f5.toEnd} (doc ${r.f5.lines} lines, pane ${r.pane} px)`);
      check(`C ${where}: no 'Measure loop restarted' warning`, measureWarnings(log) === 0, measureWarnings(log));
      check(`C ${where}: frame 1 paints a line at the top edge`, !!r.f1.dom && r.f1.dom.gap === 0, r.f1.dom);
      if (fromEnd >= 4000) {
        check(`C ${where}: top line kept in frame 1`, r.f1.tv.line === r.before.tv.line && r.f5.tv.line === r.before.tv.line,
          `line ${r.before.tv.line}→${r.f1.tv.line} fraction ${r.before.tv.fraction}→${r.f1.tv.fraction}`);
      } else {
        // The text below the top line no longer fills the pane at 12 px: the pane ends at the document end and the top
        // moves back by less than the lines one pane holds at 12 px (pane / 19.25 px), never thousands of lines.
        const paneLines = Math.ceil(r.pane / lhFor(12));
        check(`C ${where}: ends at the document end, no jump`, r.f1.toEnd <= 1 && r.f1.tv.line <= r.before.tv.line && r.before.tv.line - r.f1.tv.line < paneLines,
          `line ${r.before.tv.line}→${r.f1.tv.line} (< ${paneLines} lines back)`);
      }
      check(`C ${where}: line numbers on their lines`, r.f1.gutter.maxOff < 1, r.f1.gutter);
      check(`C ${where}: no page errors`, !log.errors.length, log.errors.slice(0, 3));
      await context.close();
    }
  }

  // ---- D: the editor hidden (预览 mode), then shown.
  if (!only.length || only.includes('D')) {
    const { context, page, log } = await open(browser, '?doc=/test-data/medium.md&mode=preview');
    const r = await page.evaluate(async () => {
      const app = window.__mdr.app, ed = app.editor, v = ed.view;
      app.preview.scrollToLine(Math.floor(ed.lineCount() / 2), 0.3);
      await window.__frames(20);
      const before = { lh: v.defaultLineHeight, scrollTop: v.scrollDOM.scrollTop, clientHeight: v.scrollDOM.clientHeight };
      const snapshot = v.scrollSnapshot;
      let snapshots = 0;
      v.scrollSnapshot = function () {
        snapshots++;
        return snapshot.call(this);
      };
      ed.beforeTypography();
      window.__font(22);
      ed.afterTypography();
      const targetAfterDispatch = !!v.viewState.scrollTarget;
      await window.__frames(3);
      v.scrollSnapshot = snapshot;
      const hidden = { lh: v.defaultLineHeight, scrollTop: v.scrollDOM.scrollTop, snapshots, targetAfterDispatch, target: !!v.viewState.scrollTarget };
      const pv = app.preview.topVisible();
      window.__mdr.mode('edit');
      const frames = [];
      for (let i = 1; i <= 3; i++) {
        await window.__frames(1);
        frames.push(window.__look());
      }
      return { before, hidden, pv: { line: pv.line, fraction: +pv.fraction.toFixed(3) }, frames };
    });
    console.log(`D hidden: before ${JSON.stringify(r.before)} after ${JSON.stringify(r.hidden)}; preview top ${JSON.stringify(r.pv)}`);
    r.frames.forEach((f, i) => console.log(`D frame ${i + 1} after switching to 编辑: ${JSON.stringify(f.tv)} dom ${JSON.stringify(f.dom)} lh ${f.lh} gutter ${JSON.stringify(f.gutter)}`));
    check('D: hidden editor — no snapshot, no scroll target, no measure, scrollTop untouched',
      r.before.clientHeight === 0 && r.hidden.snapshots === 0 && !r.hidden.targetAfterDispatch && !r.hidden.target && r.hidden.lh === r.before.lh && r.hidden.scrollTop === r.before.scrollTop, r.hidden);
    const f2 = r.frames[1];
    check('D: 编辑 mode lined up with the preview within two frames', Math.abs(f2.tv.line - r.pv.line) <= 1 && f2.dom?.line !== undefined && Math.abs(f2.dom.line - r.pv.line) <= 1,
      `preview ${r.pv.line} editor ${f2.tv.line} (dom ${f2.dom?.line})`);
    check('D: frame 2 at the new size with line numbers on their lines', Math.abs(f2.lh - lhFor(22)) < 0.5 && f2.gutter.maxOff < 1, { lh: f2.lh, gutter: f2.gutter });
    check('D: no measure-loop warnings, no page errors', measureWarnings(log) === 0 && !log.errors.length, { warnings: measureWarnings(log), errors: log.errors.slice(0, 3) });
    await context.close();
  }

  // ---- E: createTypography on the live page.
  if (!only.length || only.includes('E')) {
    // 编辑 mode measures the editor alone; 分栏 adds the preview, which only App's wiring (wave 2) relays out.
    for (const [doc, mode] of [['medium', 'edit'], ['large', 'edit'], ['medium', 'split'], ['large', 'split']]) {
      const { context, page, log } = await open(browser, `?doc=/test-data/${doc}.md&mode=${mode}`);
      const r = await page.evaluate(async () => {
        const app = window.__mdr.app, ed = app.editor;
        const styleBefore = document.documentElement.getAttribute('style');
        let typo = app.typography;
        const own = !typo;
        let burst = 0;
        if (own) {
          sessionStorage.removeItem('mdr.fontOffset');
          const { createTypography } = await import('/src/app/typography.ts');
          typo = createTypography();
          // As App's choke point (CONTRACT §12.3): the snapshot only for the first change of a burst.
          typo.setHooks({
            before: () => {
              if (burst) return;
              ed.beforeTypography();
              burst = requestAnimationFrame(() => {
                burst = 0;
              });
            },
            after: () => ed.afterTypography(),
          });
        } else {
          typo.resetWindow();
        }
        const styleAtDefaults = document.documentElement.getAttribute('style');
        ed.scrollToLine(Math.floor(ed.lineCount() / 2), 0.3);
        await window.__frames(10);
        const run = async (dir, perFrame) => {
          const calls = [], frames = [];
          if (perFrame) {
            for (let i = 0; i < 20; i++) {
              const t0 = performance.now();
              typo.step(dir);
              calls.push(performance.now() - t0);
              await window.__afterFrame();
              frames.push(performance.now() - t0);
            }
          } else {
            const t0 = performance.now();
            for (let i = 0; i < 20; i++) {
              const t = performance.now();
              typo.step(dir);
              calls.push(performance.now() - t);
            }
            await window.__afterFrame();
            frames.push(performance.now() - t0);
          }
          return { calls, frames, size: typo.state().size, session: sessionStorage.getItem('mdr.fontOffset') };
        };
        window.__loaf.length = 0;
        const up = await run(1, true);
        const down = await run(-1, true);
        const loafPerFrame = window.__loaf.map((e) => +e.dur.toFixed(1));
        await window.__frames(10);
        window.__loaf.length = 0;
        const burstUp = await run(1, false);
        await window.__frames(10);
        const burstDown = await run(-1, false);
        await window.__frames(10);
        const loafBurst = window.__loaf.map((e) => +e.dur.toFixed(1));
        typo.resetWindow();
        await window.__frames(4);
        const styleReset = document.documentElement.style.getPropertyValue('--mdr-content-font-size');
        if (own) {
          cancelAnimationFrame(burst);
          typo.dispose();
        }
        return { own, styleBefore, styleAtDefaults, styleReset, styleAfterDispose: document.documentElement.getAttribute('style'), up, down, burstUp, burstDown, loafPerFrame, loafBurst };
      });
      const stat = (a) => {
        const s = [...a].sort((x, y) => x - y);
        return { n: s.length, p50: +s[Math.floor(s.length / 2)].toFixed(2), max: +s[s.length - 1].toFixed(2) };
      };
      console.log(`E ${doc}.md ${mode} (${r.own ? 'own createTypography, hooks → editor only' : "App's typography"}):`);
      console.log(`  step(+1) ×20, one per frame: call ${JSON.stringify(stat(r.up.calls))} ms, call→frame done ${JSON.stringify(stat(r.up.frames))} ms, size ${r.up.size}, session ${r.up.session}`);
      console.log(`  step(−1) ×20, one per frame: call ${JSON.stringify(stat(r.down.calls))} ms, call→frame done ${JSON.stringify(stat(r.down.frames))} ms, size ${r.down.size}, session ${r.down.session}`);
      console.log(`  step(+1) ×20 in one task: call ${JSON.stringify(stat(r.burstUp.calls))} ms, burst→frame done ${r.burstUp.frames[0].toFixed(1)} ms, size ${r.burstUp.size}`);
      console.log(`  step(−1) ×20 in one task: call ${JSON.stringify(stat(r.burstDown.calls))} ms, burst→frame done ${r.burstDown.frames[0].toFixed(1)} ms, size ${r.burstDown.size}`);
      console.log(`  long animation frames (≥ 50 ms): one per frame ${JSON.stringify(r.loafPerFrame)}, bursts ${JSON.stringify(r.loafBurst)}`);
      check(`E ${doc} ${mode}: construction at defaults writes nothing on <html>`, r.styleAtDefaults === r.styleBefore, { before: r.styleBefore, after: r.styleAtDefaults });
      check(`E ${doc} ${mode}: up stops at 32, down at 12; the offset is in sessionStorage`, r.up.size === 32 && r.up.session === '16' && r.down.size === 12 && r.down.session === '-4' && r.burstUp.size === 32 && r.burstDown.size === 12,
        { up: r.up.size, down: r.down.size });
      check(`E ${doc} ${mode}: resetWindow back to the default removes the property${r.own ? '; dispose leaves no inline style' : ''}`, r.styleReset === '' && (!r.own || !r.styleAfterDispose), { reset: r.styleReset, afterDispose: r.styleAfterDispose });
      check(`E ${doc} ${mode}: no page errors`, !log.errors.length, log.errors.slice(0, 3));
      await context.close();
    }
  }

  // ---- F: the line numbers in the UI family.
  if (!only.length || only.includes('F')) {
    const { context, page, log } = await open(browser, '?doc=/test-data/medium.md&mode=edit');
    // The rule before the fix: the numbers inherit the content family from the scroller.
    const OLD_RULE = '.cm-lineNumbers .cm-gutterElement { font-family: inherit !important; }';
    const variant = async (bodyFont, oldRule) => {
      const info = await page.evaluate(async ([bodyFont, rule]) => {
        const a = window.__mdr.app, v = a.editor.view;
        a.typography.setPrefs({ bodyFont });
        let st = document.getElementById('fs-old-gutter');
        if (!st) {
          st = document.createElement('style');
          st.id = 'fs-old-gutter';
          document.head.appendChild(st);
        }
        st.textContent = rule;
        a.editor.afterTypography();   // a family change outside App's hooks: re-measure as App would
        await window.__frames(4);
        a.editor.scrollToLine(Math.max(1, v.state.doc.lines - 400), 0);
        await window.__frames(6);
        const g = v.dom.querySelector('.cm-lineNumbers .cm-gutterElement:not([style*="hidden"])');
        const cs = getComputedStyle(v.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')[1]);
        const cv = document.createElement('canvas').getContext('2d');
        cv.font = `${cs.fontSize} ${cs.fontFamily}`;
        const accepted = cv.font.startsWith(cs.fontSize);
        const ink = [...'0123456789'].map((d) => { const m = cv.measureText(d); return { a: m.actualBoundingBoxAscent, d: m.actualBoundingBoxDescent }; });
        const asc = ink.map((x) => x.a), desc = ink.map((x) => x.d);
        const sr = v.scrollDOM.getBoundingClientRect(), gr = v.dom.querySelector('.cm-gutters').getBoundingClientRect();
        return {
          family: cs.fontFamily.split(',')[0].trim(), content: getComputedStyle(v.contentDOM).fontFamily.split(',')[0].trim(),
          accepted, ascSpread: +(Math.max(...asc) - Math.min(...asc)).toFixed(2), maxDescent: +Math.max(...desc).toFixed(2),
          gutter: window.__gutter(), sample: g ? g.textContent : null,
          clip: { x: Math.floor(gr.left), y: Math.floor(sr.top), width: Math.ceil(gr.width) + 300, height: 400 },
        };
      }, [bodyFont, oldRule ? OLD_RULE : '']);
      // Two equal screenshots in a row: CodeMirror highlights the end of a long document in the background.
      let shot = await page.screenshot({ clip: info.clip });
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const again = await page.screenshot({ clip: info.clip });
        if (Buffer.compare(shot, again) === 0) break;
        shot = again;
      }
      return { ...info, shot };
    };
    // Warm-up: the first scroll near the end lands a few lines off (CodeMirror's height map still holds estimates there).
    await variant('default', false);
    const def1 = await variant('default', false);
    const defOld = await variant('default', true);
    const def2 = await variant('default', false);
    console.log(`F default: numbers ${def1.family}, content ${def1.content}; gutter ${JSON.stringify(def1.gutter)}`);
    check('F default: identical to itself (determinism control)', Buffer.compare(def1.shot, def2.shot) === 0);
    check('F default: byte-identical to the old rule (the content family is the UI family there)', Buffer.compare(def1.shot, defOld.shot) === 0, { new: def1.family, old: defOld.family });
    for (const [label, font] of [['宋体', 'serif'], ['楷体', 'kai'], ['custom Hoefler Text, Georgia', 'custom:"Hoefler Text", "Georgia"']]) {
      const now = await variant(font, false);
      const old = await variant(font, true);
      const row = (x) => ({ family: x.family, accepted: x.accepted, ascSpread: x.ascSpread, maxDescent: x.maxDescent, gutter: x.gutter });
      console.log(`F ${label}: content ${now.content}; new ${JSON.stringify(row(now))}; old rule ${JSON.stringify(row(old))}`);
      check(`F ${label}: the numbers use the UI stack, the text keeps the chosen font`, now.family === '-apple-system' && now.content !== '-apple-system' && old.family === now.content, { numbers: now.family, content: now.content, old: old.family });
      check(`F ${label}: control — the old rule's digits measure old-style (ascents differ by ≥ 1 px or descend ≥ 1 px)`, old.accepted && (old.ascSpread >= 1 || old.maxDescent >= 1), row(old));
      check(`F ${label}: the digits are lining (one ascent ±0.75 px, no descent beyond 0.75 px)`, now.accepted && now.ascSpread <= 0.75 && now.maxDescent <= 0.75, row(now));
      check(`F ${label}: every visible number's row top and height match its line within 1 px`, now.gutter.checked > 10 && now.gutter.maxOff < 1, now.gutter);
    }
    await page.evaluate(() => {
      window.__mdr.app.typography.setPrefs({ bodyFont: 'default' });
      document.getElementById('fs-old-gutter')?.remove();
    });
    check('F: no page errors', !log.errors.length, log.errors.slice(0, 3));
    await context.close();
  }
} finally {
  clearTimeout(killer);
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`summary ${results.length - failed.length}/${results.length} passed${failed.length ? ' — failed: ' + failed.map((r) => r.name).join(' | ') : ''}`);
  process.exit(failed.length ? 1 : 0);
}
