// bench/verify/fs-preview-relayout.mjs — CONTRACT §12.3 and §12.9 "Preview checks": the preview keeps the reader's place
// after a typography change and recalibrates its height estimates without ever mounting the whole document.
// Against the dev server (the tree), Chromium 1400×900:
//   A. medium.md and large.md in 预览 mode, read in the middle. Steps, each as App does it — requestPreviewRelayout(preview)
//      right BEFORE the write on documentElement.style (a default value removes the property): font size 16→22→12→16,
//      line height 1.5 / 2 / 1.75, a font family and back. Per step: the top line before / after (model topVisible and
//      the first visible [data-l] line; within ±1 line, also 2 frames after the write), the chunk drift DOM − model after
//      settling (0 ± 2 px), the far jump after it (±30000 lines, clamped; the target block on the top edge ±1 px, its
//      line 1 px under the edge — scrollTop is whole pixels), the mounted blocks and wrappers before / after (never the
//      whole document), the relayout frame callback's time.
//   B. large.md, the relayout's own time: a frame callback registered before the request forces the style and layout of
//      the new typography first, so the callbacks bracket relayoutNow alone; and the frames of a burst of 20 steps.
//   C. A change while the preview is hidden (编辑 mode), then 预览: the place (the editor's line) and the drift, the
//      longest frame — against the same switch without a change.
//   D. §12.9 exp13f: 120 paragraphs inserted into a live chunk that is skipped, then a jump: the target lands within 1 px
//      (on the frozen 0.2.0, test/fixtures/src-0.2.0 served by the same server, the same case lands ~6720 px off).
//   E. §12.9: a 200-block document, 编辑 mode, Enter Enter splitting a paragraph, then 预览: the `.md-block.is-pending`
//      count in the viewport in the first frame is no higher than on the frozen 0.2.0 (the unmodified code).
//   F. medium.md, the top read in 预览, then 编辑 with new paragraphs near the top (each one a structure update in the
//      hidden preview's live chunk 0): exactly ONE chunk element is inserted into the preview body per hidden period
//      (§12.3(b)'s re-home; the fresh element is never laid out under display:none, so later updates leave it alone —
//      re-homing on every update cost 0.3–1 ms each), and after 预览 at line 6000 (chunk 0 live, skipped) its height
//      is its --chunk-h and the drift 0 ± 2 px (0.2.1, which never re-homes, drifts ~1120 px there). Two hidden periods.
//   G. Fix round 4j, keep (v4i:final findings), large.md in 预览, 预览可编辑 off: a selection end in a chunk that is given
//      back and built again gets 0.2.1's answers. 0.2.1 keeps every chunk element and never writes the selection; the
//      tree keeps the element of a chunk with an end inside it, or between two chunks past the next one (§12.3 (a),
//      (b); fix round 4l), and never writes the selection either. Each case: the chunk built again is the SAME element,
//      the ends and their roles are where the
//      eviction left them (an end at (the chunk's element, 0)), the direction is unchanged, no selectionchange fires.
//      A caret clicked into chunk 0 (still a Caret, 'none'); a click + Shift+click range chunk 0 → 3; mouse ranges
//      chunk 1 → 4 dragged forwards and backwards ('none'), then Shift+← ×3 extends the start (end kept) and Shift+→
//      ×3 the end; a range made 'forward' with Shift+→ stays 'forward'; after a backward drag chunk 8 → 2 the focus
//      line stays where the drag left it (no focus:line event); Shift+click after a double-click drag (word) and a
//      triple-click drag (paragraph) moves the end / start where the same Shift+click without the far scroll does; a
//      press held in chunk 4 while the preview scrolls far and back (alone, and with a backward range into chunk 3)
//      goes on from the start of chunk 4 to the pointer. Rounds 4h / 4i (a Selection write after a fresh element)
//      fail these. With the selection outside the preview, then at (article, 0): a walk builds 20+ chunks, each in a
//      fresh element (inserted), no selectionchange. Article level (fix round 4l, position): an end between two chunks
//      — a caret at (article, 11), a range (article, 11)..(chunk 12, 0), (article, 8)..(article, 11), (chunk 9, 0)..
//      (article, 11), a caret at (article, 10), and v4j:final's real undo route (a paste, a click into it, ⌘Z) — then
//      a far scroll and back, or a re-home (edits inside chunks 9 and 10, or the route's second ⌘Z): Chromium's own
//      copy of the selection (getComposedRanges(), read only) must equal the API's Range, and toString(), ⌘C (the
//      page's clipboard), Shift+← ×3 and a Shift+click must answer as from the API's Range written back (0.2.1's
//      answers: its copy always equals the Range). Round 4j's file fails 30 G and I checks (27 article-level, I1 and
//      I2 twice). On 0.2.1's sources every G check passes except the two walks (0.2.1 never inserts a chunk element).
//   H. Fix round 4j, keep (§12.3 (a)): the paths that write a dormant chunk's --chunk-h and build it before the next
//      rendering update, large.md, each in a fresh page; after settling the drift (DOM − model) is 0 ± 2 px and the
//      place kept. H1: 预览 read at block 6000, 编辑, the editor at block 1300, the font 16 → 19 px while hidden, 预览
//      (setVisible's relayout in the switch's task, chunks built in the next frame before it is rendered). H2: 预览 at
//      block 6000, 编辑, 100 paragraphs pasted at line 3 in one change (chunk 0's --chunk-h written and chunks 0, 1
//      built in that task: a hidden pane's window is empty), the editor at block 1000, 预览. H3: from the top, a jump
//      to block 3000 and the font 16 → 19 px in one task (the jump's window update builds chunks in the relayout's
//      frame). A reused element keeps its old remembered size there: the reuse mutant drifts −9298 / −5600 / −4615 px
//      (0.2.1 has H2's −5600 px).
//   I. Fix round 4l, position (§12.3 (a), (b)): a stale chunk with an end right after it, at (article, 11), large.md in
//      预览, each case in a fresh page; after settling |DOM − model| ≤ 2 px, then a real TOC click and a jump below the
//      chunk each land within a line. I1: v4j:final's undo route with its first paste inside chunk 10 (the chunk right
//      before the end): chunk 10 re-homed (round 4j skipped it: +6720 px; 0.2.1, which never re-homes: +6720 px). I2: a
//      caret, or a range's start, at (article, 11), then a jump to block 3000 + the relayout + the font 16 → 19 px in
//      one task: chunk 10 built in a fresh element (round 4j reused it: −4926 px; needs the typography, so 0.2.1's
//      sources get an INFO line). INFO, not asserted (the accepted exposure): the same undo route with the first paste
//      inside chunk 9 — chunk 9 keeps its element for an end past chunk 10, and its stale size (+6720 px, as on 0.2.1);
//      and I2's task with a jump to block 2600, which builds chunk 9 in its kept element after the font write.
//   MDR_PORT=5321 node bench/verify/fs-preview-relayout.mjs      (PARTS=A,B,C,D,E,F,G,H,I  DOCS=medium,large to narrow
//   it; GSUB=base,mouse,focus,gran,held,article picks part G's groups, GCASES=caret-mat,undo-rehome,… its article cases)
// Writes nothing in the tree. Exit 0 when every check passes, 1 otherwise. Global timeout 2400 s.
import { chromium } from '@playwright/test';

const PORT = Number(process.env.MDR_PORT) || 5321;
const BASE = `http://localhost:${PORT}`;
const PARTS = new Set((process.env.PARTS || 'A,B,C,D,E,F,G,H,I').split(','));
const DOCS = (process.env.DOCS || 'medium,large').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
const killer = setTimeout(async () => { console.log('GLOBAL TIMEOUT'); try { await browser?.close(); } catch { /* */ } process.exit(3); }, 2_400_000);

let fails = 0;
const check = (ok, name, msg) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${msg}`); };
const r1 = (x) => Math.round(x * 10) / 10;

/** Page helpers: probes of the preview (window.__fs) and the request function of the module App will use. */
async function installProbes(page) {
  await page.evaluate(async () => {
    const { requestPreviewRelayout } = await import('/src/preview/relayout.ts');
    const p = () => window.__mdr.app.preview;
    const LAST = 0x7fffffff;
    /** Block index → its start line (binary search over lines through the public API). */
    const startOfIndex = (k) => {
      const pv = p();
      const last = pv.blockAtLine(LAST);
      let lo = 1, hi = last.startLine + last.lineCount - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pv.blockAtLine(mid).index >= k) hi = mid; else lo = mid + 1; }
      return lo;
    };
    window.__fs = {
      raf: () => new Promise((r) => requestAnimationFrame(() => r())),
      request: () => requestPreviewRelayout(p()),
      startOfIndex,
      /** The first visible element carrying data-l (or the wrapper): its source line and offset from the top edge. */
      visualTop() {
        const pv = p(), el = pv.el, er = el.getBoundingClientRect();
        const chunks = [...el.querySelectorAll('article > .md-chunk')];
        for (const c of chunks) {
          const cr = c.getBoundingClientRect();
          if (cr.bottom <= er.top + 1) continue;
          if (cr.top >= er.bottom) break;
          for (const w of c.querySelectorAll(':scope > section.md-block')) {
            const r = w.getBoundingClientRect();
            if (r.bottom <= er.top + 1 || r.height === 0) continue;
            const bi = pv.blockOfElement(w);
            let best = null;
            for (const d of w.querySelectorAll('[data-l]')) { const rd = d.getBoundingClientRect(); if (rd.bottom > er.top + 1 && rd.height > 0) { best = d; break; } }
            return { line: bi ? bi.startLine + (best ? Number(best.dataset.l) : 0) : null, offset: Math.round(((best ?? w).getBoundingClientRect().top - er.top) * 10) / 10, pending: w.classList.contains('is-pending') };
          }
        }
        return null;
      },
      /** Max |DOM top − model top| over the chunks (chunk 0 excluded: the bodyTop ramp of the model's mapping). */
      drift() {
        const pv = p(), el = pv.el, er = el.getBoundingClientRect();
        const chunks = [...el.querySelectorAll('article > .md-chunk')];
        let k = 0, max = 0, at = -1;
        for (let ci = 0; ci < chunks.length; ci++) {
          const c = chunks[ci];
          if (ci > 0) {
            const d = c.getBoundingClientRect().top - er.top + el.scrollTop - pv.lineToScrollTop(startOfIndex(k), 0);
            if (Math.abs(d) > Math.abs(max)) { max = d; at = ci; }
          }
          k += Number(c.dataset.n);
        }
        return { max: Math.round(max * 10) / 10, at, chunks: chunks.length };
      },
      state() {
        const pv = p(), el = pv.el;
        const tv = pv.topVisible();
        return {
          top: { line: tv.line, fraction: Math.round(tv.fraction * 1000) / 1000 }, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight,
          mounted: pv.mountedCount(), wrappers: el.querySelectorAll('.md-block').length, blocks: pv.blockCount(),
          live: el.querySelectorAll('article > .md-chunk:not(.is-dormant)').length,
          font: getComputedStyle(el).fontSize, lineHeight: getComputedStyle(el).lineHeight,
        };
      },
      /** The typography write as App does it: the request first, then the variable (removed at its default). */
      apply(prop, value, def) {
        window.__fs.request();
        if (value === def) document.documentElement.style.removeProperty(prop);
        else document.documentElement.style.setProperty(prop, value);
      },
      /** A frame recorder: rAF timestamps until stopped; max gap and the frames over 50 ms. */
      frames() {
        const ts = [];
        let on = true;
        const tick = (t) => { ts.push(t); if (on) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        return () => { on = false; const gaps = ts.slice(1).map((t, i) => t - ts[i]); return { n: gaps.length, max: Math.round(Math.max(0, ...gaps) * 10) / 10, over50: gaps.filter((g) => g > 50).length }; };
      },
    };
  });
}

async function openTree(query, { frozen = false, probes = true, clipboard = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  if (clipboard) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });   // the page's own clipboard
  await ctx.addInitScript(() => { try { localStorage.setItem('mdr.previewEdit', '0'); } catch { /* */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Vite's HMR socket is refused for a routed (fulfilled) page: dev-server noise, not the app's
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket connection|\[vite\]|to Vite server/.test(m.text())) errors.push(m.text()); });
  if (frozen) {
    // a predicate, not a glob: a glob's `*` stops at the `/` of `?doc=/test-data/…`
    await page.route((u) => u.origin === BASE && u.pathname === '/', async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, body: (await r.text()).replace('/src/main.ts', '/test/fixtures/src-0.2.0/main.ts') });
    });
  }
  await page.goto(`${BASE}/?${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__mdr?.app?.preview, null, { timeout: 120_000 });
  if (query.includes('doc=')) await page.waitForFunction(() => window.__mdr.app.preview.blockCount() > 0, null, { timeout: 120_000 });
  await idle(page);
  if (frozen) {
    const entry = await page.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/test/fixtures/src-0.2.0/main.ts')));
    if (!entry) errors.push('the frozen 0.2.0 entry did not load');
  } else if (probes) {
    await installProbes(page);   // imports src/preview/relayout.ts: the tree only
  }
  return { ctx, page, errors };
}
const idle = (page) => page.evaluate(() => Promise.race([window.__mdr.waitIdle(), new Promise((r) => setTimeout(r, 3000))]));
const settle = async (page, ms = 900) => { await sleep(ms); await idle(page); await sleep(250); };
const S = (page) => page.evaluate(() => ({ ...window.__fs.state(), vis: window.__fs.visualTop() }));

/** Puts `line` on the top edge, then a small wheel scroll so the reading position is a user's (anchor dropped). */
async function readAt(page, line) {
  await page.evaluate((l) => window.__mdr.app.preview.scrollToLine(l, 0), line);
  await settle(page, 700);
  const box = await page.evaluate(() => { const r = window.__mdr.app.preview.el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.wheel(0, 150);
  await settle(page, 500);
}

/** One step: write, measure the place 2 frames later and after settling, the drift, then a far jump. */
async function step(page, doc, label, prop, value, def, jumpDir) {
  const before = await S(page);
  const t = await page.evaluate(async ([pr, v, d]) => {
    let t0 = 0, t1 = 0;
    requestAnimationFrame(() => { t0 = performance.now(); });
    window.__fs.apply(pr, v, d);
    requestAnimationFrame(() => { t1 = performance.now(); });
    await window.__fs.raf(); await window.__fs.raf();
    return { relayoutCb: Math.round((t1 - t0) * 100) / 100, vis2: window.__fs.visualTop(), top2: window.__mdr.app.preview.topVisible() };
  }, [prop, value, def]);
  await settle(page, 1000);
  const after = await S(page);
  const drift = await page.evaluate(() => window.__fs.drift());
  const placeModel = after.top.line + after.top.fraction - (before.top.line + before.top.fraction);
  const placeVis = after.vis && before.vis ? after.vis.line - before.vis.line : NaN;
  const place2 = t.vis2 && before.vis ? t.vis2.line - before.vis.line : NaN;
  const name = `${doc} ${label}`;
  check(Math.abs(placeModel) <= 1 && Math.abs(placeVis) <= 1 && Math.abs(place2) <= 1, `${name} place`,
    `top ${before.top.line}+${before.top.fraction} → ${after.top.line}+${after.top.fraction} (2 frames: ${t.top2.line}); first visible line ${before.vis?.line} @${before.vis?.offset}px → ${t.vis2?.line} @${t.vis2?.offset}px (2 frames) → ${after.vis?.line} @${after.vis?.offset}px; font ${after.font}/${after.lineHeight}`);
  check(Math.abs(drift.max) <= 2, `${name} drift`, `max |DOM − model| ${drift.max} px over ${drift.chunks} chunks (at ${drift.at}); scrollHeight ${before.scrollHeight} → ${after.scrollHeight}`);
  check(after.mounted < after.blocks / 4 && after.wrappers <= 16 * 512, `${name} no full mount`,
    `mounted ${before.mounted} → ${after.mounted}, wrappers ${before.wrappers} → ${after.wrappers}, live chunks ${before.live} → ${after.live}, of ${after.blocks} blocks; relayout frame callback ${t.relayoutCb} ms`);
  // the far jump: a block start ±30000 lines away (clamped to the document)
  const jump = await page.evaluate(async (dir) => {
    const pv = window.__mdr.app.preview;
    const last = pv.blockAtLine(0x7fffffff);
    const lastLine = last.startLine + last.lineCount - 1;
    const from = pv.topVisible().line;
    const want = Math.max(50, Math.min(lastLine - 400, from + dir * 30000));
    const b = pv.blockAtLine(want);
    pv.scrollToLine(b.startLine, 0);
    return { target: b.startLine, id: b.id, from };
  }, jumpDir);
  await settle(page, 1200);
  const land = await page.evaluate((j) => {
    const pv = window.__mdr.app.preview, el = pv.el;
    const w = pv.elementOfBlock(j.id);
    const off = w ? w.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
    // the line 1 px under the top edge: scrollTop is whole pixels, the model's offsets are not (±0.5 px)
    const edge = pv.scrollTopToLine(el.scrollTop + 1).line;
    return { off: off === null ? null : Math.round(off * 10) / 10, top: pv.topVisible(), edge, pending: w ? w.classList.contains('is-pending') : null, drift: window.__fs.drift() };
  }, jump);
  check(land.off !== null && Math.abs(land.off) <= 1 && land.edge === jump.target && Math.abs(land.drift.max) <= 2, `${name} far jump`,
    `line ${jump.from} → ${jump.target}: target block at ${land.off} px from the top edge, line at the edge ${land.edge} (top ${land.top.line}+${r1(land.top.fraction)}), drift ${land.drift.max} px`);
  return { relayoutCb: t.relayoutCb };
}

async function partA() {
  for (const doc of DOCS) {
    const { ctx, page, errors } = await openTree(`doc=/test-data/${doc}.md&mode=preview`);
    const blocks = await page.evaluate(() => window.__mdr.app.preview.blockCount());
    const lastLine = await page.evaluate(() => { const b = window.__mdr.app.preview.blockAtLine(0x7fffffff); return b.startLine + b.lineCount - 1; });
    const mid = Math.round(lastLine / 2);
    console.log(`--- A. ${doc}.md: ${blocks} blocks, ${lastLine} lines, read at line ${mid} (预览 mode)`);
    const SIZE = '--mdr-content-font-size', LH = '--mdr-content-line-height', FONT = '--mdr-content-font';
    const steps = [
      ['size 16→22', SIZE, '22px', '16px'], ['size 22→12', SIZE, '12px', '16px'], ['size 12→16', SIZE, '16px', '16px'],
      ['line height 1.5', LH, '1.5', '1.75'], ['line height 2', LH, '2', '1.75'], ['line height 1.75', LH, '1.75', '1.75'],
      ['font 宋体 stack', FONT, 'Georgia, "Times New Roman", "Songti SC", STSong, "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif, var(--mdr-font-sans)', ''],
      ['font default', FONT, '', ''],
    ];
    const times = [];
    for (let i = 0; i < steps.length; i++) {
      const [label, prop, value, def] = steps[i];
      await readAt(page, mid);
      const r = await step(page, doc, label, prop, value, def, i % 2 === 0 ? 1 : -1);
      times.push(r.relayoutCb);
    }
    console.log(`    ${doc}: relayout frame callback (incl. the forced style + layout of the new typography) ms: ${times.join(', ')}`);
    check(errors.length === 0, `${doc} page errors`, errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
}

async function partB() {
  const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview');
  console.log('--- B. large.md: the relayout\'s own time (style + layout of the new typography forced first) and a burst');
  await readAt(page, 51000);
  const rows = [];
  for (const v of ['22px', '12px', '16px', '22px', '16px']) {
    const r = await page.evaluate(async (val) => {
      let t0 = 0, tf = 0, t1 = 0;
      requestAnimationFrame(() => {
        t0 = performance.now();
        void getComputedStyle(window.__mdr.app.preview.el).fontSize;   // style of the new typography
        void window.__mdr.app.preview.el.scrollHeight;                 // and its layout
        tf = performance.now();
      });
      window.__fs.apply('--mdr-content-font-size', val, '16px');
      requestAnimationFrame(() => { t1 = performance.now(); });
      const stop = window.__fs.frames();
      await new Promise((res) => setTimeout(res, 600));
      return { val, styleLayout: Math.round((tf - t0) * 100) / 100, relayoutNow: Math.round((t1 - tf) * 100) / 100, frames: stop() };
    }, v);
    rows.push(r);
    await settle(page, 300);
  }
  for (const r of rows) console.log(`    → ${r.val}: forced style+layout of the new size ${r.styleLayout} ms, then relayoutNow ${r.relayoutNow} ms; frames: max ${r.frames.max} ms, ${r.frames.over50} over 50 ms`);
  const worst = Math.max(...rows.map((r) => r.relayoutNow));
  check(worst < 16, 'large relayoutNow time', `relayoutNow alone ${rows.map((r) => r.relayoutNow).join(' / ')} ms (worst ${worst})`);
  // a burst: 20 steps, one per 40 ms (key repeat), alternating up and down
  await readAt(page, 51000);
  const before = await S(page);
  const burst = await page.evaluate(async () => {
    const stop = window.__fs.frames();
    for (let i = 0; i < 20; i++) {
      window.__fs.apply('--mdr-content-font-size', `${i % 2 === 0 ? 17 + (i % 6) : 16}px`, '16px');
      await new Promise((r) => setTimeout(r, 40));
    }
    window.__fs.apply('--mdr-content-font-size', '16px', '16px');
    await new Promise((r) => setTimeout(r, 800));
    return stop();
  });
  await settle(page, 600);
  const after = await S(page);
  const drift = await page.evaluate(() => window.__fs.drift());
  check(burst.over50 === 0 && Math.abs(after.top.line - before.top.line) <= 1 && Math.abs(drift.max) <= 2, 'large burst of 20 steps',
    `frames ${burst.n}, max ${burst.max} ms, ${burst.over50} over 50 ms; top ${before.top.line}+${before.top.fraction} → ${after.top.line}+${after.top.fraction}; drift ${drift.max} px`);
  check(errors.length === 0, 'B page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

async function partC() {
  for (const doc of DOCS) {
    const { ctx, page, errors } = await openTree(`doc=/test-data/${doc}.md&mode=preview`);
    const lastLine = await page.evaluate(() => { const b = window.__mdr.app.preview.blockAtLine(0x7fffffff); return b.startLine + b.lineCount - 1; });
    console.log(`--- C. ${doc}.md: a change while the preview is hidden (编辑), then 预览`);
    const run = async (withChange, size) => {
      await readAt(page, Math.round(lastLine / 2));
      await page.evaluate(() => window.__mdr.mode('edit'));
      await settle(page, 600);
      if (withChange) await page.evaluate((v) => window.__fs.apply('--mdr-content-font-size', v, '16px'), size);
      await sleep(300);
      const r = await page.evaluate(async () => {
        const ed = window.__mdr.app.editor.topVisible();
        const stop = window.__fs.frames();
        const t0 = performance.now();
        window.__mdr.mode('preview');
        const sync = performance.now() - t0;
        await window.__fs.raf();
        const first = window.__mdr.app.preview.topVisible();
        await new Promise((res) => setTimeout(res, 1200));
        return { ed, first, sync: Math.round(sync * 10) / 10, frames: stop() };
      });
      await settle(page, 400);
      const after = await S(page);
      const drift = await page.evaluate(() => window.__fs.drift());
      return { ...r, after, drift };
    };
    const base = await run(false);
    const ch = await run(true, '20px');
    check(Math.abs(ch.after.top.line - ch.ed.line) <= 1 && Math.abs(ch.first.line - ch.ed.line) <= 1 && Math.abs(ch.drift.max) <= 2, `${doc} hidden change → 预览 place`,
      `editor top ${ch.ed.line} → preview top ${ch.first.line} (first frame), ${ch.after.top.line}+${ch.after.top.fraction} (settled); drift ${ch.drift.max} px; font ${ch.after.font}`);
    check(ch.frames.over50 <= base.frames.over50 && ch.frames.max <= Math.max(50, base.frames.max * 1.5), `${doc} hidden change → 预览 frames`,
      `with the change: switch ${ch.sync} ms, longest frame ${ch.frames.max} ms (${ch.frames.over50} over 50); the same switch without a change: ${base.sync} ms, ${base.frames.max} ms (${base.frames.over50} over 50)`);
    await page.evaluate(() => window.__fs.apply('--mdr-content-font-size', '16px', '16px'));
    check(errors.length === 0, `C ${doc} page errors`, errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
}

/** exp13f of the investigation: 120 paragraphs inserted into the live, skipped chunk after the window, then a jump. */
async function exp13f(frozen) {
  const { ctx, page, errors } = await openTree('doc=/test-data/medium.md&mode=split', { frozen });
  const para = Array.from({ length: 120 }, (_, i) => `插入的段落 ${i}：这是一个用于测试的段落，长度足够换行。This paragraph is long enough to wrap in the preview pane.\n`).join('\n') + '\n';
  const indexLine = (k) => page.evaluate((kk) => {
    const p = window.__mdr.app.preview;
    let lo = 1, hi = 1e6;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (p.blockAtLine(mid).index >= kk) hi = mid; else lo = mid + 1; }
    return p.blockAtLine(lo).startLine;
  }, k);
  await page.evaluate(() => window.__mdr.app.preview.scrollToLine(12600, 0)); await settle(page, 500);
  await page.evaluate(() => window.__mdr.app.preview.scrollToLine(10000, 0)); await settle(page, 600);
  const at = await indexLine(3100);
  await page.evaluate(([line, text]) => {
    document.activeElement?.blur?.();
    const v = window.__mdr.app.editor.view;
    v.dispatch({ changes: { from: v.state.doc.line(line).from, insert: text } });
  }, [at, para]);
  await settle(page, 800);
  const target = await indexLine(3900);
  await page.evaluate((l) => window.__mdr.app.preview.scrollToLine(l, 0), target);
  await sleep(1200);
  const r = await page.evaluate((l) => {
    const p = window.__mdr.app.preview, el = p.el, top = el.getBoundingClientRect().top;
    const t = p.blockAtLine(l);
    const w = el.querySelector(`.md-block[data-id="${t.id}"]`);
    let first = null;
    for (const b of el.querySelectorAll('.md-block')) { const rb = b.getBoundingClientRect(); if (rb.bottom > top + 1 && rb.height > 0) { first = b; break; } }
    return { off: w ? Math.round((w.getBoundingClientRect().top - top) * 10) / 10 : null, firstId: first ? Number(first.dataset.id) : null, targetId: t.id };
  }, target);
  await ctx.close();
  return { ...r, errors };
}

async function partD() {
  console.log('--- D. §12.9 exp13f: an edit inside a live chunk that is skipped, then a jump (medium.md, 分栏)');
  const tree = await exp13f(false);
  const old = await exp13f(true);
  check(tree.off !== null && Math.abs(tree.off) <= 1 && tree.firstId === tree.targetId, 'exp13f jump lands',
    `tree: target block ${tree.targetId} at ${tree.off} px from the top edge, first visible block ${tree.firstId}; frozen 0.2.0: ${old.off} px, first visible ${old.firstId} (target ${old.targetId})`);
  const errs = [...tree.errors, ...old.errors.map((e) => `0.2.0: ${e}`)];
  check(errs.length === 0, 'D page errors', errs.length ? errs.slice(0, 3).join(' | ') : 'none');
}

/** 200 paragraphs, read in the middle in 预览; 编辑; Enter Enter splitting paragraph 100; 预览: pending in the viewport. */
async function enterCase(frozen) {
  const { ctx, page, errors } = await openTree('mode=preview', { frozen });
  const text = Array.from({ length: 200 }, (_, i) => `第 ${i + 1} 段：这一段用来测试切换模式时预览的内容是否保留。Paragraph ${i + 1} of the switch test.`).join('\n\n') + '\n';
  await page.evaluate((t) => window.__mdr.loadText(t, 'enter.md'), text);
  await settle(page, 600);
  await page.evaluate(() => window.__mdr.app.preview.scrollToLine(2 * 95 + 1, 0));
  await settle(page, 900);
  await page.evaluate(() => window.__mdr.mode('edit'));
  await settle(page, 500);
  await page.evaluate(() => {
    const v = window.__mdr.app.editor.view;
    v.focus();
    const L = v.state.doc.line(2 * 99 + 1);   // paragraph 100
    v.dispatch({ selection: { anchor: L.from + 12 } });
  });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await settle(page, 700);
  const r = await page.evaluate(async () => {
    const el = window.__mdr.app.preview.el;
    const count = () => {
      const er = el.getBoundingClientRect();
      let pending = 0, shown = 0;
      for (const w of el.querySelectorAll('.md-block')) {
        const rw = w.getBoundingClientRect();
        if (rw.bottom <= er.top || rw.top >= er.bottom || rw.height === 0) continue;
        shown++;
        if (w.classList.contains('is-pending')) pending++;
      }
      return { pending, shown };
    };
    window.__mdr.mode('preview');
    const out = {};
    await new Promise((res) => requestAnimationFrame(() => { out.first = count(); res(); }));
    for (let i = 0; i < 3; i++) await new Promise((res) => requestAnimationFrame(() => res()));
    out.fourth = count();
    return out;
  });
  await settle(page, 600);
  const later = await page.evaluate(() => {
    const el = window.__mdr.app.preview.el, er = el.getBoundingClientRect();
    let pending = 0;
    for (const w of el.querySelectorAll('.md-block')) { const rw = w.getBoundingClientRect(); if (rw.bottom > er.top && rw.top < er.bottom && rw.height > 0 && w.classList.contains('is-pending')) pending++; }
    return pending;
  });
  await ctx.close();
  return { ...r, later, errors };
}

async function partE() {
  console.log('--- E. §12.9: 200 blocks, 编辑, Enter Enter in paragraph 100, then 预览 (the first frame)');
  const tree = await enterCase(false);
  const old = await enterCase(true);
  check(tree.first.pending <= old.first.pending && tree.first.shown > 0, '编辑 Enter → 预览 pending',
    `first frame, in the viewport: tree ${tree.first.pending} pending of ${tree.first.shown} shown, frozen 0.2.0 ${old.first.pending} of ${old.first.shown}; 4th frame tree ${tree.fourth.pending} / frozen ${old.fourth.pending}; settled tree ${tree.later} / frozen ${old.later}`);
  const errs = [...tree.errors, ...old.errors.map((e) => `0.2.0: ${e}`)];
  check(errs.length === 0, 'E page errors', errs.length ? errs.slice(0, 3).join(' | ') : 'none');
}

/** One hidden period: 编辑, `n` new paragraphs near the top, the editor at `far`, 预览; insertions while hidden, drift. */
async function hiddenPeriod(page, n, far) {
  await page.evaluate(() => window.__mdr.mode('edit'));
  await settle(page, 400);
  const line = await page.evaluate(() => {
    const d = window.__mdr.app.editor.view.state.doc;
    for (let l = 30; l < d.lines; l++) { const t = d.line(l).text; if (t.trim() && !/^[#\-*>|`$ \d<[!]/.test(t) && d.line(l + 1).text === '') return l; }
    return 30;
  });
  await page.evaluate((l) => { const e = window.__mdr.app.editor; e.gotoLine(l, 100000); e.focus(); }, line);
  await page.evaluate(() => {
    const pv = window.__mdr.app.preview;
    const orig = { d: pv.applyStructureDelta, s: pv.applyStructure };
    const f = { inserted: 0, updates: 0 };
    pv.applyStructureDelta = (m) => { f.updates++; return orig.d(m); };
    pv.applyStructure = (m) => { f.updates++; return orig.s(m); };
    const mo = new MutationObserver((ms) => {
      for (const m of ms) for (const nd of m.addedNodes) if (nd.nodeType === 1 && nd.classList.contains('md-chunk')) f.inserted++;
    });
    mo.observe(pv.el.querySelector('article'), { childList: true });
    window.__fsF = { f, stop() { mo.disconnect(); pv.applyStructureDelta = orig.d; pv.applyStructure = orig.s; return { inserted: f.inserted, updates: f.updates }; } };
  });
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x');
    await sleep(40);
  }
  await idle(page);
  await sleep(300);
  const counts = await page.evaluate(() => window.__fsF.stop());
  await page.evaluate((l) => { const e = window.__mdr.app.editor; e.gotoLine(l, 0); e.scrollToLine(l, 0); }, far);
  await sleep(400);
  await page.evaluate(() => window.__mdr.mode('preview'));
  await settle(page, 1200);
  const r = await page.evaluate(() => {
    const c0 = window.__mdr.app.preview.el.querySelector('article > .md-chunk');
    return {
      drift: window.__fs.drift(), dormant: c0.classList.contains('is-dormant'),
      h: Math.round(c0.getBoundingClientRect().height * 10) / 10, chunkH: Math.round(parseFloat(c0.style.getPropertyValue('--chunk-h')) * 10) / 10,
    };
  });
  return { line, ...counts, ...r };
}

async function partF() {
  console.log('--- F. medium.md: 编辑 with new paragraphs near the top, then 预览 at line 6000 — one re-home per hidden period');
  const { ctx, page, errors } = await openTree('doc=/test-data/medium.md&mode=preview');
  const readTop = async () => {
    for (const l of [1, 120, 240, 360, 1]) { await page.evaluate((x) => window.__mdr.app.preview.scrollToLine(x, 0), l); await sleep(250); }
    await settle(page, 400);
  };
  const rounds = [];
  for (const n of [20, 10]) {
    await readTop();   // chunks 0-1 rendered: they remember a size
    rounds.push(await hiddenPeriod(page, n, 6000));
  }
  rounds.forEach((r, k) => {
    check(r.inserted === 1, `F hidden period ${k + 1}: one re-home`,
      `${r.updates} structure updates for new paragraphs after line ${r.line}: ${r.inserted} chunk element(s) inserted into the preview body`);
    check(Math.abs(r.drift.max) <= 2 && (r.dormant || Math.abs(r.h - r.chunkH) <= 1), `F hidden period ${k + 1}: no drift after 预览`,
      `chunk 0 ${r.dormant ? 'dormant' : 'live'}: height ${r.h} px, --chunk-h ${r.chunkH} px; max |DOM − model| ${r.drift.max} px over ${r.drift.chunks} chunks (at ${r.drift.at})`);
  });
  check(errors.length === 0, 'F page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

/** Part G's probes: selectionchange, 'focus:line' events and chunk-element insertions counted; the selection described. */
async function installSelProbes(page) {
  await page.evaluate(() => {
    const pv = window.__mdr.app.preview;
    const art = pv.el.querySelector('article');
    const chunks = () => Array.from(art.children).filter((c) => c.classList.contains('md-chunk'));
    const G = { n: 0, made: 0, fl: [], chunks, refs: {} };
    document.addEventListener('selectionchange', () => { G.n++; });
    window.__mdr.app.bus.on('focus:line', (e) => { G.fl.push(`${e.source}:${e.line}`); });
    new MutationObserver((ms) => {
      for (const m of ms) for (const nd of m.addedNodes) if (nd.nodeType === 1 && nd.classList.contains('md-chunk')) G.made++;
    }).observe(art, { childList: true });
    /** An end: in the article between chunks, on a chunk's own element, or in a block of a chunk (its id, and the
     *  characters from the block's start to the end); or elsewhere. `same` names the chunk element among G.refs. */
    G.end = (node, off) => {
      if (!node) return null;
      if (node === art) { const k = chunks().indexOf(art.childNodes[off]); return { at: 'article', off, before: k >= 0 ? `chunk ${k}` : 'end' }; }
      const el = node.nodeType === 1 ? node : node.parentElement;
      const c = el && art.contains(el) ? el.closest('.md-chunk') : null;
      if (!c) return { at: 'outside', off };
      const r = { chunk: chunks().indexOf(c), dormant: c.classList.contains('is-dormant'), at: node === c ? 'chunk element' : 'block', off };
      const blk = node === c ? null : el.closest('.md-block');
      if (blk) { const x = document.createRange(); x.setStart(blk, 0); x.setEnd(node, off); r.block = Number(blk.dataset.id); r.t = x.toString().length; }
      for (const [k, v] of Object.entries(G.refs)) if (v === c) r.same = k;
      return r;
    };
    /** The id of chunk k's first block. */
    G.firstBlock = (k) => Number(chunks()[k]?.querySelector('.md-block')?.dataset.id ?? -1);
    G.sel = () => {
      const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null;
      const focused = pv.el.querySelector('.is-focus');
      return {
        a: G.end(s.anchorNode, s.anchorOffset), f: G.end(s.focusNode, s.focusOffset),
        s: r && G.end(r.startContainer, r.startOffset), e: r && G.end(r.endContainer, r.endOffset),
        dir: s.direction, type: s.type, len: s.toString().length,
        tint: focused ? Number(focused.closest('.md-block')?.dataset.id ?? -1) : null,
      };
    };
    G.count = () => { const r = { n: G.n, made: G.made, fl: G.fl.slice() }; G.n = 0; G.made = 0; G.fl = []; return r; };
    G.live = () => chunks().map((c, k) => (c.classList.contains('is-dormant') ? -1 : k)).filter((k) => k >= 0);
    /** Block index `k` on the top edge: its start line found through blockAtLine (a binary search over the lines). */
    G.toBlock = (k) => {
      const last = pv.blockAtLine(0x7fffffff);
      let lo = 1, hi = last.startLine + last.lineCount - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pv.blockAtLine(mid).index >= k) hi = mid; else lo = mid + 1; }
      pv.el.scrollTop = pv.lineToScrollTop(lo, 0);
    };
    G.save = () => { const s = getSelection(); G.saved = s.rangeCount ? s.getRangeAt(0).cloneRange() : null; };
    /** The non-blank characters between two points, signed: > 0 when (c2, o2) is after (c1, o1). */
    const crossed = (c1, o1, c2, o2) => {
      const x = document.createRange();
      x.setStart(c1, o1);
      const later = x.comparePoint(c2, o2) >= 0;
      if (later) x.setEnd(c2, o2); else { x.setStart(c2, o2); x.setEnd(c1, o1); }
      const n = x.toString().replace(/\s/g, '').length;
      return later ? n : -n;
    };
    /** How far each end of the range moved since save(), in non-blank characters crossed (Chromium moves an end that
     *  sits on a chunk element into its first block — the same place on screen, no character crossed — when it
     *  extends the other end). */
    G.delta = () => {
      const s = getSelection();
      if (!s.rangeCount || !G.saved) return null;
      const r = s.getRangeAt(0), o = G.saved;
      return { startChars: crossed(o.startContainer, o.startOffset, r.startContainer, r.startOffset), endChars: crossed(o.endContainer, o.endOffset, r.endContainer, r.endOffset) };
    };
    window.__fsG = G;
  });
}

/** Scrolls to block index `k` and waits until the live chunks and scrollTop stay the same over two frames. */
async function gotoBlock(page, k) {
  await page.evaluate((x) => window.__fsG.toBlock(x), k);
  let prev = '';
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const now = await page.evaluate(() => `${window.__fsG.live()}@${Math.round(window.__mdr.app.preview.el.scrollTop)}`);
    if (now === prev && i > 3) break;
    prev = now;
    await sleep(60);
  }
}

/** A point 30 px into the first line of a paragraph well inside the viewport: the `nth` one; or chunk `k`'s last
 *  (`first` false) or first one; or block `id`'s first. Waits up to 4 s for one. */
async function paraPoint(page, { nth = 0, k = -1, first = false, id = -1 } = {}) {
  for (let i = 0; i < 40; i++) {
    const q = await page.evaluate(([nth, k, first, id]) => {
      const ch = window.__fsG.chunks();
      const ps = Array.from(window.__mdr.app.preview.el.querySelectorAll('article p')).filter((x) => {
        const r = x.getBoundingClientRect();
        return r.height > 0 && r.top > 60 && r.bottom < innerHeight - 60 && (x.textContent || '').trim().length > 8
          && (k < 0 || ch.indexOf(x.closest('.md-chunk')) === k) && (id < 0 || Number(x.closest('.md-block')?.dataset.id) === id);
      });
      const p = k >= 0 && !first ? ps[ps.length - 1] : ps[k >= 0 ? 0 : nth];
      if (!p) return null;
      const r = p.getBoundingClientRect();
      return { x: r.left + 30, y: r.top + Math.min(10, r.height / 2), block: Number(p.closest('.md-block')?.dataset.id ?? -1) };
    }, [nth, k, first, id]);
    if (q) return q;
    await sleep(100);
  }
  throw new Error(`G: no paragraph on screen (${JSON.stringify({ nth, k, first, id })})`);
}

/** Clicks into the text of the first paragraph well inside the viewport; with shift, extends the selection there. */
async function clickPara(page, shift = false) {
  const q = await paraPoint(page);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(q.x, q.y);
  if (shift) await page.keyboard.up('Shift');
  await sleep(150);
  return q;
}

/** A mouse drag from a paragraph on screen at block index `from` to one at `to`, the preview scrolled with the button
 *  held (the selection follows the pointer into the new content, as a reader's drag does). `clicks` 2 / 3: a double /
 *  triple click whose last press is held (word / paragraph granularity). */
async function drag(page, from, to, clicks = 1) {
  await gotoBlock(page, from);
  const p1 = await paraPoint(page);
  await page.mouse.move(p1.x, p1.y);
  for (let c = 1; c <= clicks; c++) {
    await page.mouse.down({ clickCount: c });
    if (c < clicks) { await page.mouse.up({ clickCount: c }); await sleep(40); }
  }
  await page.mouse.move(p1.x + 6, p1.y + 2, { steps: 3 });
  await gotoBlock(page, to);
  const p2 = await paraPoint(page);
  await page.mouse.move(p2.x, p2.y, { steps: 6 });
  await sleep(100);
  await page.mouse.up({ clickCount: clicks });
  await sleep(250);
  return { from: p1.block, to: p2.block };
}

/** A fresh page for part G (no typography probes: part G also runs on 0.2.1's sources). */
async function openG() {
  const o = await openTree('doc=/test-data/large.md&mode=preview', { probes: false });
  await installSelProbes(o.page);
  return {
    ...o,
    sel: () => o.page.evaluate(() => window.__fsG.sel()),
    count: () => o.page.evaluate(() => window.__fsG.count()),
    refs: (map) => o.page.evaluate((m) => { const ch = window.__fsG.chunks(); window.__fsG.refs = Object.fromEntries(Object.entries(m).map(([k, i]) => [k, ch[i]])); }, map),
  };
}
const J = (x) => JSON.stringify(x);
/** An end on chunk k's own element at offset 0 (where giving the chunk back puts every end it held); `same`: the element
 *  recorded under that name before (G.refs). */
const chunkEl = (e, k, dormant, same) => e?.at === 'chunk element' && e.chunk === k && e.off === 0
  && (dormant === undefined || e.dormant === dormant) && (same === undefined || e.same === same);
/** The ends in a short form: b<block>:<t>, C<chunk>[d]:<offset>, A:<offset>. */
const P = (e) => (!e ? '-' : e.at === 'block' ? `b${e.block}:${e.t}` : e.at === 'chunk element' ? `C${e.chunk}${e.dormant ? 'd' : ''}${e.same ? `=${e.same}` : ''}:${e.off}` : e.at === 'article' ? `A:${e.off}` : e.at);
const S2 = (s) => `${s.dir} ${s.type} ${P(s.a)}..${P(s.f)} (${s.len} chars, focus line ${s.tint})`;

/**
 * Part G (fix round 4j, keep; fix round 4l): a selection end in a chunk that is given back and built again gets
 * 0.2.1's answers. 0.2.1 keeps every chunk element and never writes the selection; the tree keeps the element of a
 * chunk with an end inside it, or between two chunks past the next one (fix round 4l: an end right after the chunk
 * stays after the fresh element), and never writes the selection either. Run on 0.2.1's sources, every check passes
 * except the two walks (0.2.1 inserts no chunk element).
 */
async function partG() {
  console.log('--- G. large.md 预览, 预览可编辑 off: a selection end in a chunk given back and built again (fix round 4j: 0.2.1\'s answers)');
  const sub = new Set((process.env.GSUB || 'base,mouse,focus,gran,held,article').split(','));
  if (sub.has('base')) {
    const { ctx, page, errors, sel, count, refs } = await openG();
    // a caret
    await gotoBlock(page, 0);
    await clickPara(page);
    const clicked = await sel();
    await refs({ c0: 0 });
    await gotoBlock(page, 3000);
    const evicted = await sel();
    await count();
    await gotoBlock(page, 0);
    const back = await sel();
    const backN = await count();
    check(clicked.a?.chunk === 0 && clicked.a.at === 'block' && chunkEl(evicted.a, 0, true, 'c0') && chunkEl(evicted.f, 0, true, 'c0'),
      'G caret: clicked in chunk 0, given back with it', `clicked ${S2(clicked)}; after the far scroll ${S2(evicted)}`);
    check(chunkEl(back.a, 0, false, 'c0') && chunkEl(back.f, 0, false, 'c0') && back.type === 'Caret' && back.dir === 'none' && backN.n === 0,
      'G caret: chunk 0 built again in the same element; the caret still at (it, 0), type Caret, direction none, no selectionchange (0.2.1)',
      `${S2(back)}; ${backN.n} selectionchange`);

    // a range from chunk 0 to chunk 3 (block 800 is in chunk 3), made with a click and a Shift+click
    await page.evaluate(() => getSelection().removeAllRanges());
    await gotoBlock(page, 0);
    await clickPara(page);
    await gotoBlock(page, 800);
    await clickPara(page, true);
    const made = await sel();
    await refs({ c0: 0, c3: 3 });
    await gotoBlock(page, 3000);
    const gone = await sel();
    await count();
    await gotoBlock(page, 800);
    const mid = await sel();
    const midN = await count();
    await gotoBlock(page, 0);
    const top = await sel();
    const topN = await count();
    check(made.a?.chunk === 0 && made.f?.chunk === 3 && chunkEl(gone.a, 0, true, 'c0') && chunkEl(gone.f, 3, true, 'c3'),
      'G range: chunk 0 → chunk 3, both given back', `made ${S2(made)}; after the far scroll ${S2(gone)}`);
    check(chunkEl(mid.a, 0, true, 'c0') && chunkEl(mid.f, 3, false, 'c3') && midN.n === 0,
      'G range: chunk 3 built again in the same element → the focus still at (it, 0), the anchor kept, no selectionchange (0.2.1)', `${S2(mid)}; ${midN.n} selectionchange`);
    check(chunkEl(top.a, 0, false, 'c0') && chunkEl(top.f, 3, false, 'c3') && top.dir === made.dir && topN.n === 0,
      'G range: chunk 0 built again in the same element → the anchor still at (it, 0), the focus kept, no selectionchange (0.2.1)', `${S2(top)}; ${topN.n} selectionchange`);

    // no end in or right after a chunk: a walk down large.md and back builds 20+ chunks, each in a fresh element
    // (§12.3 (a)); the selection is not touched (0.2.1 builds them in their old elements: no element inserted)
    const walk = async (where) => {
      await gotoBlock(page, 5);
      await page.evaluate((w) => {
        const s = getSelection();
        if (w === 'outside') {
          let p = document.getElementById('fs-g-outside');
          if (!p) { p = document.createElement('p'); p.id = 'fs-g-outside'; p.textContent = 'outside the preview'; p.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(p); }
          s.collapse(p.firstChild, 3);
        } else s.collapse(window.__mdr.app.preview.el.querySelector('article'), 0);
      }, where);
      const before = await page.evaluate(() => { const s = getSelection(); window.__fsG.refs = { a: s.anchorNode }; return s.anchorOffset; });
      await count();
      for (let k = 5; k <= 6400; k += 256) await gotoBlock(page, k);
      for (let k = 6400; k >= 5; k -= 256) await gotoBlock(page, k);
      const n = await count();
      const kept = await page.evaluate((o) => { const s = getSelection(); return s.anchorNode === window.__fsG.refs.a && s.anchorOffset === o && s.isCollapsed; }, before);
      check(n.made >= 20 && n.n === 0 && kept, `G walk, selection ${where === 'outside' ? 'outside the preview' : 'at (article, 0)'}: fresh chunk elements, no selectionchange`,
        `${n.made} chunk elements inserted over the walk, ${n.n} selectionchange, the selection ${kept ? 'where it was' : 'MOVED'}`);
    };
    await walk('outside');
    await walk('article');
    check(errors.length === 0, 'G page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
  if (sub.has('mouse')) await partGMouse();
  if (sub.has('focus')) await partGFocusLine();
  if (sub.has('gran')) await partGGranularity();
  if (sub.has('held')) await partGHeld();
  if (sub.has('article')) await partGArticle();
}

/** Part G: a mouse range chunk 1 → chunk 4 (blocks 262 and 1100), dragged forwards or backwards ('none' on macOS); a
 *  far scroll gives both chunks back, then chunk 4 is built again, then chunk 1; then Shift+← or Shift+→ ×3. Each case
 *  in a fresh page. On 0.2.1 the ends, their roles and 'none' stay, and the keys extend the range from its start
 *  (Shift+←) or its end (Shift+→). Rounds 4h / 4i put the ends back: 'forward' / 'backward' (4h), or the anchor at the
 *  earlier end (4i). */
async function partGMouse() {
  for (const [backward, key] of [[false, 'Shift+ArrowLeft'], [false, 'Shift+ArrowRight'], [true, 'Shift+ArrowLeft'], [true, 'Shift+ArrowRight']]) {
    const name = `G mouse range dragged ${backward ? 'backwards' : 'forwards'}, then ${key.replace('Shift+Arrow', 'Shift+')}`;
    const { ctx, page, errors, sel, count, refs } = await openG();
    if (backward) await drag(page, 1100, 262); else await drag(page, 262, 1100);
    const made = await sel();
    await refs({ c1: 1, c4: 4 });
    const [ka, kf] = backward ? [4, 1] : [1, 4];
    await gotoBlock(page, 4000);
    const gone = await sel();
    await count();
    await gotoBlock(page, 1100);
    const midN = await count();
    await gotoBlock(page, 262);
    const backN = await count();
    await sleep(1200);   // the far blocks emptied before the keys, as on every build
    const back = await sel();
    await page.evaluate(() => window.__fsG.save());
    for (let i = 0; i < 3; i++) { await page.keyboard.press(key); await sleep(80); }
    await sleep(250);
    const after = await sel();
    const d = await page.evaluate(() => window.__fsG.delta());
    check(made.dir === 'none' && made.a?.chunk === ka && made.f?.chunk === kf && chunkEl(gone.a, ka, true, `c${ka}`) && chunkEl(gone.f, kf, true, `c${kf}`),
      `${name}: made non-directional, both chunks given back`, `made ${S2(made)}; after the far scroll ${S2(gone)}`);
    check(back.dir === 'none' && back.type === 'Range' && chunkEl(back.a, ka, false, `c${ka}`) && chunkEl(back.f, kf, false, `c${kf}`) && midN.n === 0 && backN.n === 0,
      `${name}: chunks 4 and 1 built again in the same elements → anchor (chunk ${ka}, 0), focus (chunk ${kf}, 0), still 'none', no selectionchange (0.2.1)`,
      `${S2(back)}; selectionchange ${midN.n} + ${backN.n}`);
    const ok = key === 'Shift+ArrowLeft' ? d && d.startChars < 0 && d.endChars === 0 && after.dir === 'backward'
      : d && d.endChars > 0 && after.dir === 'forward';
    check(!!ok, `${name}: ${key === 'Shift+ArrowLeft' ? 'its start extended, its end kept' : 'its end extended'} (0.2.1's answer)`,
      `start ${d?.startChars} chars, end ${d?.endChars} chars against the range before the keys; now ${S2(after)}`);
    check(errors.length === 0, `${name}: page errors`, errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
}

/** Part G: a 'forward' range made with the keys keeps its direction; and the focus line after a backward drag. */
async function partGFocusLine() {
  const { ctx, page, errors, sel, count, refs } = await openG();
  // a mouse drag from chunk 1's last paragraph on screen to chunk 2's first, then Shift+→ ('forward'); both chunks
  // given back and built again: still 'forward', the anchor in chunk 1 and the focus in chunk 2
  await gotoBlock(page, 506);
  const p1 = await paraPoint(page, { k: 1 }), p2 = await paraPoint(page, { k: 2, first: true });
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move(p2.x, p2.y, { steps: 8 });
  await page.mouse.up();
  await sleep(150);
  await page.keyboard.press('Shift+ArrowRight');
  await sleep(150);
  const made = await sel();
  await refs({ c1: 1, c2: 2 });
  await gotoBlock(page, 4000);
  const gone = await sel();
  await count();
  await gotoBlock(page, 506);
  const backN = await count();
  const back = await sel();
  check(made.dir === 'forward' && made.a?.chunk === 1 && made.f?.chunk === 2 && chunkEl(gone.a, 1, true, 'c1') && chunkEl(gone.f, 2, true, 'c2'),
    'G Shift+arrows range chunk 1 → chunk 2: made \'forward\', both chunks given back', `made ${S2(made)}; after the far scroll ${S2(gone)}`);
  check(back.dir === 'forward' && chunkEl(back.a, 1, false, 'c1') && chunkEl(back.f, 2, false, 'c2') && backN.n === 0,
    'G Shift+arrows range: chunks 1 and 2 built again in the same elements → still \'forward\', anchor (chunk 1, 0), focus (chunk 2, 0), no selectionchange (0.2.1)',
    `${S2(back)}; ${backN.n} selectionchange`);

  // a backward drag from block 2100 (chunk 8) up to block 520 (chunk 2): the focus line is where the drag left it.
  // Up to block 400 chunk 8 is given back while chunk 2 is kept; back at block 2100 chunk 8 is built again. 0.2.1 moves
  // neither end nor the focus line (round 4i's put-back made the earlier end the anchor, and the focus line followed).
  await page.evaluate(() => getSelection().removeAllRanges());
  await drag(page, 2100, 520);
  await sleep(200);
  const dragged = await sel();
  await refs({ c8: 8, c2: 2 });
  await gotoBlock(page, 400);
  const far = await sel();
  await count();
  await gotoBlock(page, 2100);
  await sleep(300);
  const back2 = await sel();
  const n2 = await count();
  check(dragged.dir === 'none' && dragged.a?.chunk === 8 && dragged.f?.chunk === 2 && chunkEl(far.a, 8, true, 'c8') && far.f?.chunk === 2,
    'G backward drag chunk 8 → chunk 2: chunk 8 given back, chunk 2 kept', `dragged ${S2(dragged)}; at block 400 ${S2(far)}`);
  check(chunkEl(back2.a, 8, false, 'c8') && back2.f?.chunk === 2 && back2.dir === 'none' && n2.n === 0 && n2.fl.length === 0 && back2.tint === dragged.tint,
    'G backward drag: chunk 8 built again in the same element → the same ends, no selectionchange, the focus line where the drag left it (0.2.1)',
    `${S2(back2)}; ${n2.n} selectionchange, focus:line events ${J(n2.fl)}; the focus line was on block ${dragged.tint}`);
  check(errors.length === 0, 'G Shift+arrows range / backward drag: page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

/** Part G: Shift+click after a double-click drag (word granularity) and after a triple-click drag (paragraph
 *  granularity) across chunks 1 and 4: the same Shift+click first without the far scroll (the answer to compare with),
 *  then the drag again, a far scroll and back, the Shift+click on the same paragraph. 0.2.1 keeps the granularity (the
 *  selection is never written); a put-back dropped it. */
async function partGGranularity() {
  const { ctx, page, errors, sel, count, refs } = await openG();
  for (const [clicks, from, to, at, side] of [[2, 262, 1100, 1300, 'end'], [3, 1100, 262, 200, 'start']]) {
    const name = `G Shift+click ${side === 'end' ? 'after' : 'before'} a ${clicks === 2 ? 'double' : 'triple'}-click drag ${from === 262 ? 'forwards' : 'backwards'}`;
    const shiftClick = async (q) => {
      await page.keyboard.down('Shift');
      await page.mouse.click(q.x, q.y);
      await page.keyboard.up('Shift');
      await sleep(250);
    };
    await drag(page, from, to, clicks);
    const ctlMade = await sel();
    await gotoBlock(page, at);
    const q = await paraPoint(page);
    await shiftClick(q);
    const ctl = await sel();
    await page.mouse.click(q.x, q.y);   // a plain click: a caret, character granularity again
    await sleep(250);
    await drag(page, from, to, clicks);
    const made = await sel();
    await refs({ c1: 1, c4: 4 });
    const [ka, kf] = from === 262 ? [1, 4] : [4, 1];
    await gotoBlock(page, 4000);
    await count();
    await gotoBlock(page, 1100);
    await gotoBlock(page, 262);
    const back = await sel();
    const backN = await count();
    await gotoBlock(page, at);
    await shiftClick(await paraPoint(page, { id: q.block }));
    const after = await sel();
    check(chunkEl(back.a, ka, false, `c${ka}`) && chunkEl(back.f, kf, false, `c${kf}`) && back.dir === made.dir && backN.n === 0,
      `${name}: chunks 4 and 1 built again in the same elements, the same ends, no selectionchange (0.2.1)`, `made ${S2(made)}; built again ${S2(back)}; ${backN.n} selectionchange`);
    const got = P(side === 'end' ? after.e : after.s), want = P(side === 'end' ? ctl.e : ctl.s);
    check(after.type === 'Range' && got === want && got.startsWith(`b${q.block}:`),
      `${name}: the Shift+click on block ${q.block} moves the ${side} to ${want}, as without the far scroll (0.2.1's granularity)`,
      `${side} ${got}; the range ${P(after.s)}..${P(after.e)} (${after.len} chars); without the far scroll ${P(ctl.s)}..${P(ctl.e)} (${ctl.len} chars; drag ${S2(ctlMade)})`);
    await page.mouse.click(q.x, q.y);
    await sleep(250);
  }
  check(errors.length === 0, 'G granularity: page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

/** Part G: a press held while the preview scrolls far and back (v4i:final's hold-far-down and hold-range-bwd). The
 *  press is in chunk 4 (block 1100); held, a far scroll (block 4000) gives chunk 4 back — the press end goes to (its
 *  element, 0) — and the way back builds it again, still held; then a move and the release. On 0.2.1 the drag goes on
 *  from where the eviction left that end, chunk 4's first text (b1025:0..b1134:2, and with a backward range first
 *  dragged into chunk 3, b1025:0..b1004:2); a put-back made Chromium start the drag again at the pointer (a caret), or
 *  (4i) anchored the range at chunk 3's first text. */
async function partGHeld() {
  const { ctx, page, errors, sel, count, refs } = await openG();
  for (const [name, into, back] of [['G press held in chunk 4 while scrolling far and back', -1, 1130], ['G backward range chunk 4 → chunk 3 held while scrolling far and back', 1000, 1000]]) {
    await page.evaluate(() => getSelection().removeAllRanges());
    await gotoBlock(page, 1100);
    const p1 = await paraPoint(page);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p1.x + 6, p1.y + 2, { steps: 3 });
    if (into >= 0) {
      await gotoBlock(page, into);
      const p2 = await paraPoint(page);
      await page.mouse.move(p2.x, p2.y, { steps: 6 });
      await sleep(150);
    }
    await sleep(100);
    const held = await sel();
    await refs({ c3: 3, c4: 4 });
    await gotoBlock(page, 4000);
    await sleep(300);
    const far = await sel();
    await count();
    await gotoBlock(page, back);
    await sleep(300);
    const built = await sel();
    const n = await count();
    const p3 = await paraPoint(page, { nth: 1 });
    await page.mouse.move(p3.x, p3.y, { steps: 6 });
    await sleep(100);
    await page.mouse.up();
    await sleep(250);
    const after = await sel();
    const b4 = await page.evaluate(() => window.__fsG.firstBlock(4));
    check(chunkEl(far.a, 4, true, 'c4') && chunkEl(built.a, 4, false, 'c4') && n.n === 0,
      `${name}: chunk 4 given back and built again in the same element, the press end at (it, 0), no selectionchange (0.2.1)`,
      `pressed in block ${p1.block}: ${S2(held)}; far ${S2(far)}; built again ${S2(built)}; ${n.n} selectionchange`);
    check(after.type === 'Range' && (chunkEl(after.a, 4, false) || (after.a?.block === b4 && after.a.t === 0)) && after.f?.block === p3.block,
      `${name}: released in block ${p3.block}, the range runs from the start of chunk 4 (block ${b4}) to the pointer (0.2.1)`, S2(after));
    await page.mouse.click(p3.x, p3.y);
    await sleep(200);
  }
  check(errors.length === 0, 'G held press: page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

/**
 * Part G, article level (fix round 4l, position; fix round 4k's measurement): an end of the selection between two
 * chunks, at (article, i). Chromium keeps its own copy of the selection besides the live Range the Selection API
 * reports; the copy is what is painted, what Shift+click and Shift+arrows extend and what toString() and ⌘C read. At
 * article level it moves back one when an earlier child of the article is removed and never forward when one is
 * inserted, so a chunk element replaced before such an end would leave the copy one chunk short of the Range. The
 * tree keeps the element of every chunk j with an end inside it or at (article, i), i > j + 1, and swaps the others by
 * insert-then-remove; 0.2.1 never replaces a chunk element, so its copy always equals the Range. K = chunk 10.
 * Places: caret (article, 11); rstart (article, 11)..(chunk 12, 0); rart (article, 8)..(article, 11); rend
 * (chunk 9, 0)..(article, 11); before (article, 10) (all set by the probe); undo — v4j:final's real route: 120
 * paragraphs pasted inside chunk 10 (E1) and 300 where chunk 11 starts (E2: whole new chunks), a real click into E2's
 * text, a real ⌘Z: the caret at (article, 11). Paths: mat — a far scroll (block 5800) and back (block 2620: chunks 9..11
 * built again); rehome — the reader at block 3600 (chunks 9 and 10 live, off screen, outside the window band), then
 * an edit with 8 paragraphs inside chunk 9 and one with 12 inside chunk 10, each settled (each chunk stale in turn:
 * rehomeStale; small, so that 0.2.1's own drift — it never re-homes — keeps the place on screen mounted), or for undo
 * a real ⌘Z again (E1 undone inside chunk 10). Then right after (S0) and with the focus's place on screen (S1: the first
 * block of chunk 11, or 12 for rstart, 10 for before, centred): Chromium's copy, read through getComposedRanges() (no
 * write), must equal the API's Range node for node, and the API's ends must be where they were placed. Then the acts,
 * each measured from the state the app left and again from a reference: the probe writes the API's own Range back into
 * the selection (the copy then equals it, as on 0.2.1 always) and repeats the act in the same DOM (nothing scrolls in
 * between: the acts stay on screen). Two pages per case: toString(), ⌘C (the page's clipboard, a sentinel written
 * first; Chromium only) and Shift+← ×3; or a Shift+click on the first paragraph on screen of the centred chunk. The
 * selected text (its length and hash) must equal the reference's; the ends are printed (Chromium may name the same
 * place differently, e.g. (chunk 12, 0) or the start of its first block). On 0.2.1's sources every check passes.
 */
const GK = 10;
async function installArtProbes(page) {
  await page.evaluate((K) => {
    const G = window.__fsG, pv = window.__mdr.app.preview, art = pv.el.querySelector('article');
    const chunks = G.chunks;
    const h = (s) => { let x = 7; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return x; };
    const ci = (n) => (n && n.nodeType === 1 && n.classList.contains('md-chunk') ? String(chunks().indexOf(n)) : (n ? 'x' : '-'));
    /** An end: A:<offset>[<chunk before>|<chunk after>], C<k>[d]:<offset> (on chunk k's element), b<block id>:<chars>. */
    G.E = (node, off) => {
      if (!node) return '-';
      if (node === art) return `A:${off}[${ci(art.childNodes[off - 1])}|${ci(art.childNodes[off])}]`;
      const el = node.nodeType === 1 ? node : node.parentElement;
      const c = el && art.contains(el) ? el.closest('.md-chunk') : null;
      if (!c) return `out:${el ? el.tagName.toLowerCase() : '?'}:${off}`;
      const k = chunks().indexOf(c);
      if (node === c) return `C${k}${c.classList.contains('is-dormant') ? 'd' : ''}:${off}`;
      const blk = el.closest('.md-block');
      if (!blk) return `c${k}/?`;
      const r = document.createRange(); r.setStart(blk, 0); r.setEnd(node, off);
      return `b${blk.dataset.id}:${r.toString().length}`;
    };
    G.madeIdx = [];
    new MutationObserver((ms) => {
      for (const m of ms) for (const nd of m.addedNodes) if (nd.nodeType === 1 && nd.classList.contains('md-chunk')) G.madeIdx.push(chunks().indexOf(nd));
    }).observe(art, { childList: true });
    /** The chunk elements inserted since the last call (their indices), and the selectionchange count. */
    G.take = () => { const r = { made: G.madeIdx.join(','), n: G.n }; G.madeIdx = []; G.n = 0; return r; };
    G.chunkFirst = (k) => { const cs = chunks(); let f = 0; for (let j = 0; j < k; j++) f += Number(cs[j].dataset.n); return f; };
    G.startOfIndex = (k) => {
      const last = pv.blockAtLine(0x7fffffff);
      let lo = 1, hi = last.startLine + last.lineCount - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pv.blockAtLine(mid).index >= k) hi = mid; else lo = mid + 1; }
      return lo;
    };
    /** Centres chunk k's first block wrapper (through the DOM: a drifted chunk list does not matter). */
    G.centre = (k) => { const w = chunks()[k]?.querySelector(':scope > .md-block'); if (w) w.scrollIntoView({ block: 'center' }); return !!w; };
    /** The API's Range and Chromium's own copy (getComposedRanges(): a read, no write), compared node for node. */
    G.pair = () => {
      const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null;
      let c;
      try { c = s.getComposedRanges ? (s.getComposedRanges()[0] ?? null) : undefined; } catch { c = undefined; }
      return {
        api: r ? `${G.E(r.startContainer, r.startOffset)}..${G.E(r.endContainer, r.endOffset)}` : 'none',
        own: c === undefined ? 'n/a' : c ? `${G.E(c.startContainer, c.startOffset)}..${G.E(c.endContainer, c.endOffset)}` : 'none',
        same: !!r && !!c && r.startContainer === c.startContainer && r.startOffset === c.startOffset && r.endContainer === c.endContainer && r.endOffset === c.endOffset,
      };
    };
    /** The probe's own writes: the place of the end (K = chunk 10), and later the API's Range written back. */
    G.place = (place) => {
      const s = getSelection(), ch = chunks();
      if (place === 'caret') s.collapse(art, K + 1);
      else if (place === 'before') s.collapse(art, K);
      else if (place === 'rstart') s.setBaseAndExtent(art, K + 1, ch[K + 2], 0);
      else if (place === 'rart') s.setBaseAndExtent(art, K - 2, art, K + 1);
      else if (place === 'rend') s.setBaseAndExtent(ch[K - 1], 0, art, K + 1);
      return G.pair();
    };
    G.keep = () => {
      const s = getSelection(), r = s.getRangeAt(0);
      const back = !r.collapsed && s.focusNode === r.startContainer && s.focusOffset === r.startOffset;
      G.ref = { r: r.cloneRange(), back };
    };
    G.restore = () => {
      const { r, back } = G.ref, s = getSelection();
      if (back) s.setBaseAndExtent(r.endContainer, r.endOffset, r.startContainer, r.startOffset);
      else s.setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset);
    };
    /** The selection now: its Range (after a user action the API reads Chromium's copy again), toString()'s length and hash. */
    G.now = () => {
      const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null, t = s.toString();
      return { at: r ? `${G.E(r.startContainer, r.startOffset)}..${G.E(r.endContainer, r.endOffset)}` : 'none', len: t.length, hash: h(t) };
    };
    G.text = () => { const t = getSelection().toString(); return { len: t.length, hash: h(t) }; };
    G.hash = h;
    window.__fsG = G;
  }, GK);
}

const PARA = (tag, n, tail) => Array.from({ length: n }, (_, i) => `${tag} ${i}：这是一段用于测试的文字，长度足够在预览里换行。${tail}`).join('\n\n') + '\n\n';
/** Pastes (or, `paste` false, types as one edit) paragraphs through the hidden editor, all in ONE change: `at` is a list
 *  of [block index, paragraph count, tag]; each run goes in at the start line of that block. */
async function editAt(page, at, paste) {
  return page.evaluate(([at, paste]) => {
    const G = window.__fsG, v = window.__mdr.app.editor.view, doc = v.state.doc;
    const changes = at.map(([idx, text]) => ({ from: doc.line(G.startOfIndex(idx)).from, insert: text })).sort((a, b) => a.from - b.from);
    v.dispatch({ changes, ...(paste ? { userEvent: 'input.paste' } : {}) });
    return at.map(([idx]) => idx);
  }, [at.map(([idx, n, tag]) => [idx, PARA(tag, n, 'A paragraph long enough to wrap in the preview pane.')]), paste]);
}
/** ⌘C with the page's clipboard: a sentinel first; null when nothing was copied (the sentinel stayed). */
async function copied(page) {
  const sentinel = `SENTINEL-${Math.random()}`;
  await page.evaluate((t) => navigator.clipboard.writeText(t), sentinel);
  await page.keyboard.press('Meta+c');
  await sleep(400);
  return page.evaluate(async (snt) => { const t = await navigator.clipboard.readText(); return t === snt ? null : { len: t.length, hash: window.__fsG.hash(t) }; }, sentinel);
}
async function stableG(page) {
  let prev = '';
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const now = await page.evaluate(() => `${window.__fsG.live()}@${Math.round(window.__mdr.app.preview.el.scrollTop)}`);
    if (now === prev && i > 3) break;
    prev = now;
    await sleep(60);
  }
}
const strip = (x) => String(x).replace(/C(\d+)d:/g, 'C$1:');

/** One page of one case: the setup (place, path), S0 and S1, then the acts (`act` 'keys' or 'click'). */
async function gArticleCase(place, path, act) {
  const name = `G article ${place}-${path}`;
  const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview', { probes: false, clipboard: true });
  await installSelProbes(page);
  await installArtProbes(page);
  const E = (f, a) => page.evaluate(f, a);
  const go = async (k) => { await gotoBlock(page, k); await settle(page, 400); };
  /** S1 centres this chunk's first block: the focus is right before it, so Shift+← and the Shift+click stay on screen. */
  const focusK = place === 'rstart' ? GK + 2 : place === 'before' ? GK : GK + 1;
  const out = {};
  try {
    if (place === 'undo') {
      await go(GK * 256 + 60);
      await settle(page, 400);
      await editAt(page, [[GK * 256 + 128, 120, '先前插入的段落']], true);              // E1, inside chunk 10
      await settle(page, 1500);
      const first = await E((k) => window.__fsG.chunkFirst(k + 1), GK);
      await editAt(page, [[first, 300, '粘贴的段落']], true);                             // E2, where chunk 11 starts
      await settle(page, 2500);
      await go(first + 150);
      const q = await paraPoint(page);
      await page.mouse.click(q.x, q.y);
      await sleep(250);
      await page.keyboard.press('Meta+z');                                               // E2 undone: (article, 11)
      await settle(page, 2500);
      out.placed = await E(() => window.__fsG.pair());
      await E(() => window.__fsG.take());
      if (path === 'mat') {
        await go(5800);
        out.away = await E(() => window.__fsG.pair());
        await E(() => window.__fsG.take());
        await go(GK * 256 + 60);
      } else {
        await go(first + 900);
        out.away = await E(() => window.__fsG.pair());
        await E(() => window.__fsG.take());
        await page.keyboard.press('Meta+z');                                             // E1 undone inside chunk 10
        await settle(page, 2500);
      }
    } else {
      await go(GK * 256 + 60);
      await E((k) => window.__fsG.centre(k + 1), GK);
      await stableG(page);
      await settle(page, 600);
      out.placed = await E((p) => window.__fsG.place(p), place);
      await E(() => window.__fsG.take());
      if (path === 'mat') {
        await go(5800);
        out.away = await E(() => window.__fsG.pair());
        await E(() => window.__fsG.take());
        await go(GK * 256 + 60);
      } else {
        await go(3600);
        out.away = await E(() => window.__fsG.pair());
        await E(() => window.__fsG.take());
        // two edits, each settled: one change with both would reach the preview as one replacement across chunks 9
        // and 10, which inserts whole new chunk elements before the end (insertChunkRange) — the API's Range moves
        // past them and Chromium's copy does not, on 0.2.1 too
        await editAt(page, [[(GK - 1) * 256 + 128, 8, '插入的段落甲']], false);            // inside chunk 9
        await settle(page, 2000);
        out.edit9 = await E(() => window.__fsG.take());
        await editAt(page, [[(await E((k) => window.__fsG.chunkFirst(k), GK)) + 128, 12, '插入的段落乙']], false);    // inside chunk 10
        await settle(page, 2000);
        out.edit10 = await E(() => window.__fsG.take());
      }
    }
    await settle(page, 300);
    out.S0 = { ...(await E(() => window.__fsG.pair())), ...(await E(() => window.__fsG.take())) };
    // centred again while a chunk rendered on the way changes its height (0.2.1's stale remembered sizes, its own drift)
    for (let i = 0; i < 3; i++) {
      if (!(await E((k) => window.__fsG.centre(k), focusK))) await E((k) => window.__fsG.toBlock(window.__fsG.chunkFirst(k)), focusK);
      await stableG(page);
      await settle(page, 900);
      const top = await E((k) => { const w = window.__fsG.chunks()[k]?.querySelector(':scope > .md-block'); return w ? w.getBoundingClientRect().top : null; }, focusK);
      if (top !== null && top > 200 && top < 700) break;
    }
    out.S1 = { ...(await E(() => window.__fsG.pair())), ...(await E(() => window.__fsG.take())) };
    await E(() => window.__fsG.keep());
    const want = place === 'undo' ? 'A:11[10|11]..A:11[10|11]' : strip(out.placed.api);
    check(out.S0.same && out.S1.same && strip(out.S0.api) === want && strip(out.S1.api) === want,
      `${name} (${act} page): Chromium's copy (getComposedRanges) is the API's Range after the ${path === 'mat' ? 'build' : 're-home'} and on screen; the ends where they were placed (0.2.1)`,
      `placed ${out.placed.api}; S0 api ${out.S0.api} own ${out.S0.own}; S1 api ${out.S1.api} own ${out.S1.own}; chunk elements inserted${out.edit9 ? ` by the edit in chunk 9 [${out.edit9.made}], in chunk 10 [${out.edit10.made}],` : ''} at S0 [${out.S0.made}], S1 [${out.S1.made}]; selectionchange ${out.S0.n} + ${out.S1.n}`);
    if (act === 'keys') {
      const t1 = await E(() => window.__fsG.text());
      const c1 = await copied(page);
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+ArrowLeft'); await sleep(90); }
      await sleep(300);
      const k1 = await E(() => window.__fsG.now());
      await E(() => window.__fsG.restore());                                               // the reference: the API's Range written back
      await sleep(200);
      const t2 = await E(() => window.__fsG.text());
      const c2 = await copied(page);
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+ArrowLeft'); await sleep(90); }
      await sleep(300);
      const k2 = await E(() => window.__fsG.now());
      const C = (c) => (c ? `${c.len} chars #${c.hash}` : 'nothing copied');
      check(J(t1) === J(t2) && J(c1) === J(c2), `${name}: toString() and ⌘C as from the API's Range (0.2.1)`,
        `toString ${t1.len} chars #${t1.hash} (reference ${t2.len} #${t2.hash}); ⌘C ${C(c1)} (reference ${C(c2)})`);
      check(k1.len === k2.len && k1.hash === k2.hash, `${name}: Shift+← ×3 as from the API's Range (0.2.1)`,
        `${k1.at} ${k1.len} chars #${k1.hash}; reference ${k2.at} ${k2.len} chars #${k2.hash}`);
    } else {
      // every block on screen mounted first (the target is then the same paragraph on every build)
      for (let i = 0; i < 40 && await E(() => Array.from(window.__mdr.app.preview.el.querySelectorAll('.md-block.is-pending')).some((w) => { const r = w.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })); i++) await sleep(100);
      const q = await paraPoint(page, { k: focusK, first: true });
      const shiftClick = async () => { await page.keyboard.down('Shift'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Shift'); await sleep(300); };
      await shiftClick();
      const k1 = await E(() => window.__fsG.now());
      await E(() => window.__fsG.restore());
      await sleep(700);
      await shiftClick();
      const k2 = await E(() => window.__fsG.now());
      check(k1.len === k2.len && k1.hash === k2.hash, `${name}: Shift+click on chunk ${focusK}'s first paragraph on screen (block ${q.block}) as from the API's Range (0.2.1)`,
        `${k1.at} ${k1.len} chars #${k1.hash}; reference ${k2.at} ${k2.len} chars #${k2.hash}`);
    }
  } catch (e) {
    const where = await E((k) => {
      const G = window.__fsG, pv = window.__mdr.app.preview, w = G.chunks()[k]?.querySelector(':scope > .md-block');
      const on = Array.from(pv.el.querySelectorAll('article p')).filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
      return `live ${G.live()}, scrollTop ${Math.round(pv.el.scrollTop)}, model top ${JSON.stringify(pv.topVisible())}, chunk ${k}'s first block at ${w ? Math.round(w.getBoundingClientRect().top) : '-'} px (${w?.className}), paragraphs on screen ${on.length} (chunks ${[...new Set(on.map((x) => G.chunks().indexOf(x.closest('.md-chunk'))))]})`;
    }, focusK).catch(() => '?');
    check(false, `${name} (${act} page)`, `threw ${String(e && e.message).slice(0, 200)}; ${where}`);
  }
  check(errors.length === 0, `${name} (${act} page): page errors`, errors.length ? errors.slice(0, 3).join(' | ') : 'none');
  await ctx.close();
}

async function partGArticle() {
  const only = process.env.GCASES ? new Set(process.env.GCASES.split(',')) : null;
  for (const place of ['caret', 'rstart', 'rart', 'rend', 'before', 'undo']) {
    for (const path of ['mat', 'rehome']) {
      if (only && !only.has(`${place}-${path}`)) continue;
      for (const act of ['keys', 'click']) await gArticleCase(place, path, act);
    }
  }
}

/**
 * Part I (fix round 4l, position): a stale chunk with an end right after it, at (article, k + 1), is re-homed or built
 * in a fresh element by insert-then-remove (§12.3 (a), (b)); round 4j kept its element (the drift below), 0.2.1 has no
 * re-home (its own drift). K = chunk 10, large.md in 预览, each case in a fresh page; after settling, the drift
 * (DOM − model, chunk 0 excluded) and then a real TOC click and a jump (nav:gotoLine, 'toc') below the chunk: the
 * target block on the top edge within one line.
 *  I1  v4j:final's undo route, its first paste (E1, 120 paragraphs) in chunk 10, the chunk right before the end: E2 (300
 *      paragraphs where chunk 11 starts), a click into E2, ⌘Z (the caret at (article, 11)), the reader at E2's first
 *      block + 900 (chunk 10 live, off screen, outside the window), ⌘Z again (E1 undone inside chunk 10).
 *  I2  fix4j:keep's residual cases: a caret at (article, 11), or a range (article, 11)..(chunk 12, 0), set at block 5800
 *      (chunk 10 dormant), then in ONE task a jump to block 3000, the relayout request and the font 16 → 19 px (chunk
 *      10 built off screen above, in the relayout's frame, after its --chunk-h was written). Needs the typography
 *      (src/preview/relayout.ts): on 0.2.1's sources an INFO line instead.
 *  INFO, not asserted (the accepted exposure): the undo route with E1 in chunk 9, before the chunk right before the end:
 *      chunk 9 keeps its element (an end at (article, 11) is past chunk 10), so it keeps its stale size, as on 0.2.1.
 *      And the build path: a caret at (article, 11) set at block 5800, then in ONE task a jump to block 2600, the
 *      relayout request and the font 16 → 19 px (chunk 9 built off screen above in its kept element; chunk 10, right
 *      before the end, fresh); its TOC click and jump target blocks 3400 / 3300, within chunk 9's keep margin.
 */
async function installIProbes(page) {
  return page.evaluate(async () => {
    const pv = window.__mdr.app.preview, art = pv.el.querySelector('article');
    const chunks = () => Array.from(art.children).filter((c) => c.classList.contains('md-chunk'));
    const typo = !!window.__mdr.app.typography;
    const { requestPreviewRelayout } = typo ? await import('/src/preview/relayout.ts') : { requestPreviewRelayout: null };
    const startOfIndex = (k) => {
      const last = pv.blockAtLine(0x7fffffff);
      let lo = 1, hi = last.startLine + last.lineCount - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pv.blockAtLine(mid).index >= k) hi = mid; else lo = mid + 1; }
      return lo;
    };
    const I = { chunks, startOfIndex, typo };
    I.live = () => chunks().map((c, k) => (c.classList.contains('is-dormant') ? -1 : k)).filter((k) => k >= 0).join(',');
    I.toBlock = (k) => { pv.el.scrollTop = pv.lineToScrollTop(startOfIndex(k), 0); };
    I.chunkFirst = (k) => { const cs = chunks(); let f = 0; for (let j = 0; j < k; j++) f += Number(cs[j].dataset.n); return f; };
    /** max |DOM top − model top| over the chunks (chunk 0 excluded) and where. */
    I.drift = () => {
      const el = pv.el, er = el.getBoundingClientRect(), cs = chunks();
      let k = 0, max = 0, at = -1;
      for (let ci = 0; ci < cs.length; ci++) {
        if (ci > 0) {
          const d = cs[ci].getBoundingClientRect().top - er.top + el.scrollTop - pv.lineToScrollTop(startOfIndex(k), 0);
          if (Math.abs(d) > Math.abs(max)) { max = d; at = ci; }
        }
        k += Number(cs[ci].dataset.n);
      }
      return { max: Math.round(max * 10) / 10, at };
    };
    I.place = (place) => {
      const s = getSelection(), ch = chunks();
      if (place === 'caret') s.collapse(art, 11);
      else s.setBaseAndExtent(art, 11, ch[12], 0);
    };
    I.sel = () => {
      const s = getSelection();
      const w = (n, o) => (!n ? '-' : n === art ? `A:${o}` : n.nodeType === 1 && n.classList.contains('md-chunk') ? `C${chunks().indexOf(n)}:${o}` : 'text');
      return `${w(s.anchorNode, s.anchorOffset)}..${w(s.focusNode, s.focusOffset)}`;
    };
    /** In ONE task: a jump to block k, the relayout request, the font 16 → 19 px (as a TOC click and ⌘= in one frame). */
    I.go = (k) => {
      pv.scrollToLine(startOfIndex(k), 0);
      if (requestPreviewRelayout) requestPreviewRelayout(pv);
      document.documentElement.style.setProperty('--mdr-content-font-size', '19px');
    };
    I.jump = (k) => { const line = startOfIndex(k); window.__mdr.app.bus.emit('nav:gotoLine', { line, source: 'toc' }); return line; };
    /** Where the block holding `line` landed: its wrapper's top against the preview's top edge (null: not mounted). */
    I.land = (line) => {
      const b = pv.blockAtLine(line), w = pv.elementOfBlock(b.id);
      return { id: b.id, land: w ? Math.round((w.getBoundingClientRect().top - pv.el.getBoundingClientRect().top) * 10) / 10 : null };
    };
    I.lineH = () => parseFloat(getComputedStyle(art).lineHeight) || 28;
    window.__fsI = I;
    return typo;
  });
}
async function gotoI(page, k) {
  await page.evaluate((x) => window.__fsI.toBlock(x), k);
  let prev = '';
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const now = await page.evaluate(() => `${window.__fsI.live()}@${Math.round(window.__mdr.app.preview.el.scrollTop)}`);
    if (now === prev && i > 3) break;
    prev = now;
    await sleep(60);
  }
  await settle(page, 400);
}
/** A real click on the first TOC entry at or after the line of block `k` (the TOC shown first if it is not). */
async function tocClickI(page, k) {
  const shown = await page.evaluate(() => { const n = document.querySelector('.mdr-toc'); return !!n && !n.hidden && n.getBoundingClientRect().width > 0; });
  if (!shown) { await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc')); await sleep(600); }
  const line = await page.evaluate((k) => {
    const l = window.__fsI.startOfIndex(k);
    const a = Array.from(document.querySelectorAll('.mdr-toc a[data-line]')).find((x) => Number(x.dataset.line) >= l);
    if (!a) return null;
    a.scrollIntoView({ block: 'center' });
    return Number(a.dataset.line);
  }, k);
  if (line === null) return { error: 'no TOC entry' };
  await sleep(250);
  const p = await page.evaluate((l) => { const r = document.querySelector(`.mdr-toc a[data-line="${l}"]`).getBoundingClientRect(); return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 }; }, line);
  await page.mouse.click(p.x, p.y);
  await settle(page, 1500);
  return { line, ...(await page.evaluate((l) => window.__fsI.land(l), line)) };
}
/** After the case: the drift, then a real TOC click at block `toc` and a jump to block `bus`: |drift| ≤ 2, each ≤ 1 line. */
async function driftAndJumps(page, toc, bus) {
  await settle(page, 1500);
  const drift = await page.evaluate(() => window.__fsI.drift());
  const lineH = await page.evaluate(() => window.__fsI.lineH());
  const click = await tocClickI(page, toc);
  const line = await page.evaluate((k) => window.__fsI.jump(k), bus);
  await settle(page, 1500);
  const jump = { line, ...(await page.evaluate((l) => window.__fsI.land(l), line)) };
  const ok = Math.abs(drift.max) <= 2 && [click, jump].every((j) => j.land !== null && j.land !== undefined && Math.abs(j.land) <= lineH);
  return { drift, lineH, click, jump, ok, text: `drift ${drift.max} px (chunk ${drift.at}); TOC click → line ${click.line} block ${click.id} at ${click.land} px; jump → line ${jump.line} block ${jump.id} at ${jump.land} px (one line ${lineH} px)` };
}
/** v4j:final's undo route with its first paste (E1) in chunk `e1`: returns after the second ⌘Z. */
async function undoRouteI(page, e1) {
  const E = (f, a) => page.evaluate(f, a);
  await gotoI(page, e1 * 256 + 60);
  await page.evaluate(([idx, text]) => {
    const v = window.__mdr.app.editor.view, doc = v.state.doc;
    v.dispatch({ changes: { from: doc.line(window.__fsI.startOfIndex(idx)).from, insert: text }, userEvent: 'input.paste' });
  }, [e1 * 256 + 128, PARA('先前插入的段落', 120, 'An earlier paragraph long enough to wrap in the preview.')]);
  await settle(page, 1500);
  const first = await E(() => window.__fsI.chunkFirst(11));
  await page.evaluate(([idx, text]) => {
    const v = window.__mdr.app.editor.view, doc = v.state.doc;
    v.dispatch({ changes: { from: doc.line(window.__fsI.startOfIndex(idx)).from, insert: text }, userEvent: 'input.paste' });
  }, [first, PARA('粘贴的段落', 300, 'Pasted paragraph long enough to wrap in the preview.')]);
  await settle(page, 2500);
  await gotoI(page, first + 150);
  const q = await paraPoint(page);
  await page.mouse.click(q.x, q.y);
  await sleep(250);
  await page.keyboard.press('Meta+z');
  await settle(page, 2500);
  const afterUndo = await E(() => window.__fsI.sel());
  await gotoI(page, first + 900);
  await page.keyboard.press('Meta+z');
  return { first, afterUndo };
}

async function partI() {
  console.log('--- I. large.md 预览: a stale chunk with an end right after it, at (article, 11) (fix round 4l, position; §12.3 (a), (b))');
  // I1: the undo route, E1 in chunk 10
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview', { probes: false });
    await installSelProbes(page);
    await installIProbes(page);
    const r0 = await undoRouteI(page, 10);
    const r = await driftAndJumps(page, r0.first - 120 + 1200, r0.first - 120 + 700);
    check(r0.afterUndo === 'A:11..A:11' && r.ok, 'I1 the undo route, E1 in chunk 10 (right before the end): chunk 10 re-homed, no drift, both jumps within a line',
      `after the first ⌘Z ${r0.afterUndo}; ${r.text}`);
    check(errors.length === 0, 'I1 page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
  // I2: a caret / a range start at (article, 11), then a jump + relayout + font change in one task
  for (const place of ['caret', 'rstart']) {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview', { probes: false });
    await installSelProbes(page);
    const typo = await installIProbes(page);
    await gotoI(page, 2600);
    await page.evaluate(() => getSelection().removeAllRanges());
    await gotoI(page, 5800);
    await page.evaluate((p) => window.__fsI.place(p), place);
    const placed = await page.evaluate(() => window.__fsI.sel());
    await page.evaluate(() => window.__fsI.go(3000));
    const r = await driftAndJumps(page, 4400, 4000);
    const name = `I2 ${place === 'caret' ? 'a caret at (article, 11)' : 'a range (article, 11)..(chunk 12, 0)'}, then a jump to block 3000 + the relayout + the font 16 → 19 px in one task`;
    if (typo) check(r.ok, `${name}: chunk 10 built in a fresh element, no drift, both jumps within a line`, `placed ${placed}; ${r.text}`);
    else console.log(`INFO  ${name}: 0.2.1's sources (no typography; the font write is ignored) — placed ${placed}; ${r.text}`);
    check(errors.length === 0, `I2 ${place}: page errors`, errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
  // the accepted exposure, measured: the undo route, E1 in chunk 9
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview', { probes: false });
    await installSelProbes(page);
    await installIProbes(page);
    const r0 = await undoRouteI(page, 9);
    const r = await driftAndJumps(page, r0.first - 120 + 1200, r0.first - 120 + 700);
    console.log(`INFO  I exposure: the undo route, E1 in chunk 9 (before the chunk right before the end; not asserted) — after the first ⌘Z ${r0.afterUndo}; ${r.text}`);
    check(errors.length === 0, 'I exposure page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
  // the accepted exposure on the build path: chunk 9 rendered (block 2400), given back (block 5800), a caret put at
  // (article, 11), then the I2 task with a jump to block 2600: chunk 9 is built off screen above in its kept element
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview', { probes: false });
    await installSelProbes(page);
    const typo = await installIProbes(page);
    await gotoI(page, 2400);
    await page.evaluate(() => getSelection().removeAllRanges());
    await gotoI(page, 5800);
    await page.evaluate(() => window.__fsI.place('caret'));
    const placed = await page.evaluate(() => window.__fsI.sel());
    await page.evaluate(() => window.__fsI.go(2600));
    // targets within the keep margin of chunk 9 (blocks 3300–3600: chunks 12–14), so the jumps meet its size
    const r = await driftAndJumps(page, 3400, 3300);
    const live = await page.evaluate(() => window.__fsI.live());
    console.log(`INFO  I exposure (build): a caret at (article, 11), then a jump to block 2600 + the relayout + the font 16 → 19 px in one task (chunk 9 built off screen above; not asserted)${typo ? '' : "; 0.2.1's sources: no typography, the font write is ignored"} — placed ${placed}; ${r.text}; live at the end ${live}`);
    check(errors.length === 0, 'I exposure (build) page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
}

/**
 * Part H (fix round 4j, keep; §12.3 (a)): the paths that write a dormant chunk's --chunk-h and build the chunk before
 * the next rendering update. A chunk element shows the size the browser last recorded for it until it is rendered
 * again, so an element reused there would keep its old height (the reuse mutant drifts 4600–9300 px; 0.2.1 has H2's
 * −5600 px). Built in a fresh element, it has none. Each case in a fresh page, large.md; after settling, the drift.
 */
async function partH() {
  console.log('--- H. large.md: chunks built before the next rendering update after their --chunk-h was written (§12.3 (a))');
  const lineOfIndex = (page, k) => page.evaluate((x) => window.__fs.startOfIndex(x), k);
  const after = async (page) => {
    await settle(page, 1500);
    return { drift: await page.evaluate(() => window.__fs.drift()), st: await S(page) };
  };
  const report = (r) => `max |DOM − model| ${r.drift.max} px over ${r.drift.chunks} chunks (at ${r.drift.at}); preview top ${r.st.top.line}+${r.st.top.fraction}; font ${r.st.font}`;
  /** 预览 read at block 6000, then 编辑 (the preview hidden). */
  const readFarThenEdit = async (page) => {
    await page.evaluate((l) => window.__mdr.app.preview.scrollToLine(l, 0), await lineOfIndex(page, 6000));
    await settle(page, 800);
    await page.evaluate(() => window.__mdr.mode('edit'));
    await settle(page, 500);
  };
  const editorTo = async (page, k) => {
    const l = await lineOfIndex(page, k);
    await page.evaluate((x) => { const e = window.__mdr.app.editor; e.gotoLine(x, 0); e.scrollToLine(x, 0); e.focus(); }, l);
    await settle(page, 500);
    return page.evaluate(() => window.__mdr.app.editor.topVisible());
  };

  // H1: the editor moved where the preview's chunks are dormant, a font change while hidden, then 预览: setVisible(true)
  // runs the relayout (every dormant chunk's --chunk-h) in the mode-switch task, and the window's next frame builds the
  // chunks around the editor's line before that frame is rendered.
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview');
    await readFarThenEdit(page);
    const ed = await editorTo(page, 1300);
    await page.evaluate(() => window.__fs.apply('--mdr-content-font-size', '19px', '16px'));
    await settle(page, 500);
    await page.evaluate(() => window.__mdr.mode('preview'));
    const r = await after(page);
    check(Math.abs(r.drift.max) <= 2 && Math.abs(r.st.top.line - ed.line) <= 1, 'H1 编辑, the editor at block 1300, the font 16 → 19 px, then 预览: no drift',
      `editor top ${ed.line}; ${report(r)}`);
    check(errors.length === 0, 'H1 page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }

  // H2: a structure update while the pane is hidden: chunk 0 (dormant: read at block 6000) grows by 100 pasted
  // paragraphs; the update writes its --chunk-h and, with a hidden pane's empty window, builds chunks 0 and 1 in the
  // same task. Then the editor at block 1000 and 预览 (chunk 0 stays live, off screen).
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview');
    await readFarThenEdit(page);
    const text = Array.from({ length: 100 }, (_, i) => `插入的段落 ${i}：这是一段用于测试的文字，长度足够在预览里换行。This paragraph is long enough to wrap in the preview pane.`).join('\n\n') + '\n\n';
    await page.evaluate((t) => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.line(3).from, insert: t } }); }, text);
    await settle(page, 800);
    const ed = await editorTo(page, 1000);
    await page.evaluate(() => window.__mdr.mode('preview'));
    const r = await after(page);
    check(Math.abs(r.drift.max) <= 2 && Math.abs(r.st.top.line - ed.line) <= 1, 'H2 编辑, 100 paragraphs pasted at the top (chunk 0 built in the update\'s task), then 预览 at block 1000: no drift',
      `editor top ${ed.line}; ${report(r)}`);
    check(errors.length === 0, 'H2 page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }

  // H3: a jump and a font change in one task (a TOC click and ⌘= in one frame): the relayout runs in the frame's first
  // callback, and the jump's window update, later in the same frame, builds the chunks at block 3000.
  {
    const { ctx, page, errors } = await openTree('doc=/test-data/large.md&mode=preview');
    await settle(page, 500);
    const target = await lineOfIndex(page, 3000);
    await page.evaluate((l) => {
      window.__mdr.app.preview.scrollToLine(l, 0);
      window.__fs.apply('--mdr-content-font-size', '19px', '16px');
    }, target);
    const r = await after(page);
    check(Math.abs(r.drift.max) <= 2 && Math.abs(r.st.top.line - target) <= 1, 'H3 a jump to block 3000 and the font 16 → 19 px in one task: no drift',
      `target line ${target}; ${report(r)}`);
    check(errors.length === 0, 'H3 page errors', errors.length ? errors.slice(0, 3).join(' | ') : 'none');
    await ctx.close();
  }
}

try {
  browser = await chromium.launch({ headless: true });
  if (PARTS.has('A')) await partA();
  if (PARTS.has('B')) await partB();
  if (PARTS.has('C')) await partC();
  if (PARTS.has('D')) await partD();
  if (PARTS.has('E')) await partE();
  if (PARTS.has('F')) await partF();
  if (PARTS.has('G')) await partG();
  if (PARTS.has('H')) await partH();
  if (PARTS.has('I')) await partI();
} finally {
  clearTimeout(killer);
  await browser?.close();
}
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
