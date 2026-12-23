// bench/verify/r7-fn-san.mjs — fix-san (round 7), rule SAN (CONTRACT §11, Round-7 decisions) in real Chromium, through the
// app (window.__mdr.loadText, the real worker and preview). DOMPurify throws on a processing instruction named "form". Since
// 0.3.3 (CONTRACT §12.14 (g)) such a block shows without the instruction: no render-error block (.md-error, what 0.2.0 to
// 0.3.2 showed), its words there, every other block as usual, no error on the page, and nothing that could run in the DOM.
//   MDR_PORT=5462 [MDR_BASE_PORT=<a released version, 0.2.0 or later>] node bench/verify/r7-fn-san.mjs <part>
// parts: cases   — 30 documents, switch off; with MDR_BASE_PORT each block that does not throw is compared with the
//                  baseline's innerHTML, and the baseline must throw exactly in the documents marked so
//        typed   — the throwing text arrives in a later update, typed with the keyboard into the editor; then removed
//        giant   — 20 000 paragraphs with five throwing blocks and one ~600 kB raw-HTML block that throws (giant path)
//        on      — switch on: a click on such a block starts no session (toast 此块请在源码中编辑, source unchanged)
// Prints one line per case and "RESULT <part> bad=<n> of <m>". Global timeout T_MS (default 110000). Writes nothing.
import { chromium } from '@playwright/test';

const T_MS = Number(process.env.T_MS ?? 110000);
const KILL = setTimeout(() => { console.log('GLOBAL TIMEOUT'); process.exit(3); }, T_MS);
const PORT = process.env.MDR_PORT || '5462';
const BASE = process.env.MDR_BASE_PORT || '';
const PART = process.argv[2] || 'cases';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, middle Markdown, throws?]
const CASES = [
  ['p-block', '<p><?form></p>', true],
  ['div-block', '<div><?form></div>', true],
  ['div-upper-attr', '<div><?FORM x="1"></div>', true],
  ['div-mixed-text', '<div>text <?Form ?> more</div>', true],
  ['inline', 'a <?form ?> b words', true],
  ['inline-upper-data', 'a <?FORM data ?> b', true],
  ['inline-closed-tight', 'a <?form?> b', true],
  ['list-item', '- one\n- two <?form ?> x\n- three', true],
  ['ordered-item', '1. one <?form ?>\n2. two', true],
  ['table-cell', '| a | b |\n| --- | --- |\n| <?form ?> | y |', true],
  ['quote', '> quoted <?form ?> text', true],
  ['quote-list', '> - item <?form ?>', true],
  ['heading', '## Head <?form ?> x', true],
  ['emphasis', '**bold <?form ?>** and *em*', true],
  ['link-text', '[a <?form ?> b](https://e.example/)', true],
  ['table-html', '<table><tr><td><?form></td></tr></table>', true],
  ['list-html', '<ul><li><?form></li></ul>', true],
  ['math-inline', '<math><mi><?form ?></mi></math>', true],
  ['select-inline', '<select><?form ?></select>', true],
  ['math-unclosed-pi', '<math><mi><?form></mi></math>', false],   // (not an html_block start, and `<?form>` without `?>` is text)
  ['select-unclosed-pi', '<select><?form></select>', false],
  ['two-pis', '<p><?form><?form></p>', true],
  ['markup-inside', '<div><?form><img src="x" onerror="window.__pwned=1"><b>MARKUP</b><script>window.__pwned=2</script></div>', true],
  ['pi-own-block', '<?form?>', false],
  ['pi-own-block-open', '<?form ?>\nline two', false],
  ['not-form-name', '<div><?forms></div>', false],
  ['not-form-input', '<div><?input></div>', false],
  ['php', 'a <?php echo 1 ?> b', false],
  ['code-span', 'see `<?form ?>` here', false],
  ['fence', '```html\n<p><?form></p>\n```', false],
  ['escaped', 'a \\<?form ?> b', false],
  ['plain-raw', '<p>plain raw html</p>', false],
];

async function openPage(browser, port, edit) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 } });
  await ctx.addInitScript((v) => { try { localStorage.setItem('mdr.previewEdit', v); } catch { /* */ } }, edit ? '1' : '0');
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e && e.message)));
  await page.goto(`http://localhost:${port}/?mode=split&perf=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__mdr, null, { timeout: 60_000 });
  await page.addStyleTag({ content: '[class*="mdr-perf"] { visibility: hidden !important; pointer-events: none !important; }' });
  return { ctx, page, errs };
}

async function load(page, text, settle = 400) {
  await page.evaluate((t) => window.__mdr.loadText(t, 'san.md'), text);
  await page.evaluate(() => window.__mdr.waitIdle());
  await sleep(settle);
}

/** Every block: its text, innerHTML, whether it is an error block; plus markup that must never be there. */
const snapshot = (page) => page.evaluate(() => {
  const blocks = Array.from(document.querySelectorAll('.mdr-preview .md-block')).map((b) => (
    { text: (b.textContent || '').trim(), html: b.innerHTML, err: !!b.querySelector('.md-error'), pending: b.classList.contains('is-pending') }));
  const leaked = !!document.querySelector('.mdr-preview img[onerror], .mdr-preview script') || window.__pwned !== undefined;
  return { blocks, leaked };
});

/** The words of a Markdown text that a reader should see: outside tags, instructions and link targets. */
const wordsOf = (md) => md.replace(/<script>.*?<\/script>/g, ' ').replace(/<\?[^>]*>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\]\([^)]*\)/g, ' ').match(/[A-Za-z]{2,}/g) ?? [];

async function partCases(browser) {
  const cand = await openPage(browser, PORT, false);
  const base = BASE ? await openPage(browser, BASE, false) : null;
  let bad = 0;
  try {
    for (const [name, mid, throws] of CASES) {
      const doc = `before para\n\n${mid}\n\nafter para\n`;
      const e0 = cand.errs.length, b0 = base ? base.errs.length : 0;
      await load(cand.page, doc);
      const c = await snapshot(cand.page);
      const errs = cand.errs.slice(e0);
      let b = null, bErrs = [];
      if (base) { await load(base.page, doc); b = await snapshot(base.page); bErrs = base.errs.slice(b0); }
      const why = [];
      if (errs.length) why.push('page errors ' + JSON.stringify(errs));
      if (c.leaked) why.push('markup of the block in the DOM');
      if (c.blocks.length < 3 || c.blocks[0].text !== 'before para' || c.blocks[c.blocks.length - 1].text !== 'after para') why.push('neighbours ' + JSON.stringify(c.blocks.map((x) => x.text)));
      if (c.blocks.some((x) => x.pending)) why.push('a block still pending');
      const nErr = c.blocks.filter((x) => x.err).length;
      if (nErr !== 0) why.push(`error blocks ${nErr}, want 0`);
      const shown = c.blocks.map((x) => x.text).join(' ');
      if (throws) for (const w of wordsOf(mid)) if (!shown.includes(w)) why.push(`"${w}" does not show`);
      if (throws && /\?form/i.test(shown)) why.push('the instruction shows');
      if (b) {
        if (throws !== (bErrs.length > 0 || b.blocks.some((x) => x.err))) why.push(`baseline threw ${bErrs.length} time(s)`);
        if (b.blocks.length !== c.blocks.length) why.push(`block count ${c.blocks.length} vs baseline ${b.blocks.length}`);
        // (a block the baseline could not show: 0.2.0 left it empty, later releases say so in its place)
        else for (let i = 0; i < c.blocks.length; i++) if (!b.blocks[i].err && !(bErrs.length && b.blocks[i].text === '') && c.blocks[i].html !== b.blocks[i].html) why.push(`block ${i} differs from the baseline`);
      }
      if (why.length) bad++;
      const errBlock = c.blocks.find((x) => x.err);
      console.log(`${why.length ? 'BAD' : 'ok '} ${name} (throws=${throws}): blocks ${c.blocks.length}${errBlock ? ' error ' + JSON.stringify(errBlock.text.slice(0, 90)) : ''}${b ? ` | baseline errors ${bErrs.length} texts ${JSON.stringify(b.blocks.map((x) => x.text.slice(0, 20)))}` : ''}${why.length ? ' | ' + why.join('; ') : ''}`);
    }
  } finally { await cand.ctx.close(); if (base) await base.ctx.close(); }
  return [bad, CASES.length];
}

async function partTyped(browser) {
  const { ctx, page, errs } = await openPage(browser, PORT, false);
  let bad = 0, n = 0;
  try {
    for (const [name, line, typed] of [['paragraph', 'middle text here', ' <?form ?> tail'], ['list item', '- item one', ' <?FORM ?>'], ['table cell', '| c <?form', ' ?> | d |']]) {
      n++;
      const doc = name === 'table cell' ? `before para\n\n| a | b |\n| --- | --- |\n${line}\n\nafter para\n` : `before para\n\n${line}\n\nafter para\n`;
      await load(page, doc);
      const e0 = errs.length;
      const ok1 = await page.evaluate((l) => {
        const v = window.__mdr.app.editor.view; const at = v.state.doc.toString().indexOf(l) + l.length;
        v.dispatch({ selection: { anchor: at } }); v.focus(); return at > 0;
      }, line);
      await page.keyboard.type(typed, { delay: 25 });
      await page.evaluate(() => window.__mdr.waitIdle()); await sleep(700);
      const s1 = await snapshot(page);
      const mid = s1.blocks.slice(1, -1).map((x) => x.text).join(' ');
      const why = [];
      if (!ok1) why.push('no caret place');
      if (s1.blocks.some((x) => x.err)) why.push('after typing: an error block');
      if (/\?form/i.test(mid) || !wordsOf(line + typed).every((w) => mid.includes(w))) why.push('after typing: ' + JSON.stringify(mid));
      if (s1.blocks[0].text !== 'before para' || s1.blocks[s1.blocks.length - 1].text !== 'after para') why.push('neighbours after typing ' + JSON.stringify(s1.blocks.map((x) => x.text)));
      for (let k = 0; k < typed.length; k++) await page.keyboard.press('Backspace');
      await page.evaluate(() => window.__mdr.waitIdle()); await sleep(700);
      const s2 = await snapshot(page);
      if (s2.blocks.some((x) => x.err)) why.push('error block left after the text was removed');
      if (!s2.blocks.some((x) => x.text.includes(name === 'table cell' ? 'c <?form' : line.replace(/^- /, '')))) why.push('block not rendered again ' + JSON.stringify(s2.blocks.map((x) => x.text)));
      const src = await page.evaluate(() => window.__mdr.app.getText());
      if (src !== doc) why.push('source ' + JSON.stringify(src));
      if (errs.length > e0) why.push('page errors ' + JSON.stringify(errs.slice(e0)));
      if (s1.leaked || s2.leaked) why.push('markup leaked');
      if (why.length) bad++;
      console.log(`${why.length ? 'BAD' : 'ok '} typed ${name}: ${JSON.stringify(mid.slice(0, 70))}${why.length ? ' | ' + why.join('; ') : ''}`);
    }
  } finally { await ctx.close(); }
  return [bad, n];
}

async function partGiant(browser) {
  const { ctx, page, errs } = await openPage(browser, PORT, false);
  let bad = 0;
  try {
    const parts = [];
    const at = new Set([0, 7000, 13000, 19999, 4321]);
    for (let i = 0; i < 20000; i++) parts.push(at.has(i) ? `Para ${i} with <?form ?> inside.` : `Para ${i} text.`);
    const cjk = String.fromCharCode(0x6c49).repeat(199000 - 40);
    parts.splice(10000, 0, `<div>${cjk.slice(0, 100000)}<?form>${cjk.slice(100000)}</div>`);
    const doc = parts.join('\n\n') + '\n';
    const t0 = Date.now();
    await page.evaluate((t) => window.__mdr.loadText(t, 'giant.md'), doc);
    await page.evaluate(() => window.__mdr.waitIdle());
    const mounted = await page.evaluate(() => Promise.race([window.__mdr.app.preview.mountAll().then(() => true), new Promise((r) => setTimeout(() => r(false), 60000))]));
    await sleep(1500);
    const r = await page.evaluate(() => {
      const bs = Array.from(document.querySelectorAll('.mdr-preview .md-block'));
      const text = (b) => (b?.textContent || '').trim();
      return {
        blocks: bs.length, empty: bs.filter((b) => !text(b)).length, pending: bs.filter((b) => b.classList.contains('is-pending')).length,
        errors: bs.filter((b) => b.querySelector('.md-error')).length, with: bs.filter((b) => /^Para \d+ with\s+inside\.$/.test(text(b))).length,
        giant: Math.max(...bs.map((b) => text(b).length)), last: text(bs[bs.length - 1]),
      };
    });
    const why = [];
    if (!mounted) why.push('mountAll did not resolve in 60 s');
    if (r.blocks !== 20001) why.push(`blocks ${r.blocks}`);
    if (r.empty || r.pending) why.push(`empty ${r.empty} pending ${r.pending}`);
    if (r.errors) why.push(`error blocks ${r.errors}`);
    if (r.with !== 5) why.push(`${r.with} of the five paragraphs show their words`);
    if (r.giant < 190000) why.push(`the giant block shows ${r.giant} characters`);
    if (!/^Para 19999 with\s+inside\.$/.test(r.last)) why.push('last block ' + JSON.stringify(r.last.slice(0, 60)));
    if (errs.length) why.push('page errors ' + JSON.stringify(errs.slice(0, 3)));
    if (why.length) bad++;
    console.log(`${why.length ? 'BAD' : 'ok '} giant: ${r.blocks} blocks, ${r.with} with an instruction shown, the giant one with ${r.giant} characters, empty ${r.empty}, pending ${r.pending}, ${Date.now() - t0} ms${why.length ? ' | ' + why.join('; ') : ''}`);
  } finally { await ctx.close(); }
  return [bad, 1];
}

async function partOn(browser) {
  const { ctx, page, errs } = await openPage(browser, PORT, true);
  let bad = 0, n = 0;
  try {
    for (const mid of ['a <?form ?> b words end text', '<div>some <?form>words</div>', '- item <?form ?> end text']) {
      n++;
      const doc = `before para\n\n${mid}\n\nafter para\n`;
      await page.keyboard.press('Escape');
      await load(page, doc, 900);
      await page.evaluate(() => { for (const t of document.querySelectorAll('.mdr-toast')) t.remove(); });
      const e0 = errs.length;
      const at = await page.evaluate(() => {
        const mid = document.querySelectorAll('.mdr-preview .md-block')[1];
        const tw = document.createTreeWalker(mid, 4);
        for (let t = tw.nextNode(); t; t = tw.nextNode()) if (t.data.trim()) { const r = document.createRange(); r.selectNodeContents(t); const b = r.getBoundingClientRect(); return { x: b.left + 3, y: b.top + b.height / 2 }; }
        return null;
      });
      const why = [];
      if (!at) { why.push('nothing shows'); }
      else {
        await page.mouse.click(at.x, at.y);
        await sleep(500);
        const started = await page.evaluate(() => !!document.querySelector('.md-block.is-editing'));
        if (started) await page.keyboard.type('X');
        await sleep(400);
        const toast = await page.evaluate(() => Array.from(document.querySelectorAll('.mdr-toast')).some((t) => (t.textContent ?? '').includes('此块请在源码中编辑')));
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.__mdr.waitIdle()); await sleep(300);
        const src = await page.evaluate(() => window.__mdr.app.getText());
        if (started) why.push('a session started');
        if (!toast) why.push('no toast');
        if (src !== doc) why.push('source ' + JSON.stringify(src));
      }
      if (errs.length > e0) why.push('page errors ' + JSON.stringify(errs.slice(e0)));
      if (why.length) bad++;
      console.log(`${why.length ? 'BAD' : 'ok '} on ${JSON.stringify(mid)}${why.length ? ' | ' + why.join('; ') : ': refused with the toast, source unchanged'}`);
    }
    // an ordinary neighbour still starts a session
    n++;
    await page.keyboard.press('Escape');
    await load(page, 'before para words\n\na <?form ?> b\n\nafter para\n', 900);
    const at = await page.evaluate(() => {
      const root = window.__mdr.app.preview.el; const tw = document.createTreeWalker(root, 4);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) { const i = t.data.indexOf('words'); if (i >= 0) { const r = document.createRange(); r.setStart(t, i + 1); r.setEnd(t, i + 2); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 }; } }
      return null;
    });
    let ok = false;
    if (at) { await page.mouse.click(at.x, at.y); await sleep(500); ok = await page.evaluate(() => !!document.querySelector('.md-block.is-editing')); }
    await page.keyboard.press('Escape');
    if (!ok) bad++;
    console.log(`${ok ? 'ok ' : 'BAD'} on: the paragraph before it starts a session`);
  } finally { await ctx.close(); }
  return [bad, n];
}

const browser = await chromium.launch({ headless: true });
let res = [1, 0];
try {
  res = PART === 'cases' ? await partCases(browser) : PART === 'typed' ? await partTyped(browser) : PART === 'giant' ? await partGiant(browser) : await partOn(browser);
} catch (e) { console.log('ERROR', e && e.stack || e); res = [res[0] || 1, res[1]]; }
finally { clearTimeout(KILL); await browser.close().catch(() => {}); }
console.log(`RESULT ${PART} bad=${res[0]} of ${res[1]}`);
process.exitCode = res[0] ? 1 : 0;
