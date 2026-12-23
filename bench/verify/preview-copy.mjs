// bench/verify/preview-copy.mjs — CONTRACT §12.14 in Chromium: a copy from the preview holds the whole selection, also
// where it reaches blocks the preview had not mounted. Real keys and the (headless, in-memory) clipboard.
//   node bench/verify/preview-copy.mjs            its own Vite on 5423
//   MDR_BASE=http://localhost:5421 node …         a page that is already served
// ONLY=<substring> runs the groups whose name contains it. About 25 s.
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5423;
let base = process.env.MDR_BASE ?? '';
let vite = null;
if (!base) {
  let taken = '';
  try { taken = execSync(`lsof -ti tcp:${PORT} -sTCP:LISTEN`, { encoding: 'utf8' }).trim(); } catch { /* free */ }
  if (taken) {
    console.log(`FAIL port ${PORT} is taken by another process; not touching it (MDR_BASE=<address>: a page that is already served)`);
    process.exit(2);
  }
  vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  base = `http://localhost:${PORT}`;
  for (let i = 0; i < 60; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
}
const stop = () => { if (vite) { try { process.kill(-vite.pid); } catch { /* gone */ } vite = null; } };
process.on('exit', stop);

let ok = 0, bad = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` — ${extra}`}`); };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const paras = (n) => Array.from({ length: n }, (_, i) => `Para ${i + 1} with a **few** words of text in it.`).join('\n\n') + '\n';
const nums = (t) => [...t.matchAll(/Para (\d+) /g)].map((m) => +m[1]);
const whole = (t, from, to) => { const n = nums(t); return n.length === to - from + 1 && n.every((v, i) => v === from + i); };
const say = (t) => { const n = nums(t); return `${n.length} paragraphs (${n[0]}..${n.at(-1)}), starts ${JSON.stringify(t.slice(0, 40))}`; };

async function page(browser, { edit = '0', mode = 'preview', doc = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript((v) => {
    localStorage.setItem('mdr.previewEdit', v);
    window.__copies = [];
    document.addEventListener('mdr:copy-note', (e) => window.__copies.push(e.detail), true);
  }, edit);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => check('no page error', false, e.message));
  await p.goto(`${base}/${doc ? `?doc=/test-data/${doc}` : ''}`);
  await p.waitForFunction(() => window.__mdr);
  p.load = async (text, line = 1) => {
    await p.evaluate((t) => window.__mdr.loadText(t, 'copy.md'), text);
    await p.evaluate((m) => window.__mdr.app.registry.run(`view.mode.${m}`), mode);
    await p.evaluate(() => window.__mdr.waitIdle());
    if (line > 1) await p.evaluate((l) => window.__mdr.app.preview.scrollToLine(l, 0), line);
    await p.waitForTimeout(500);
    await p.evaluate(() => { window.__copies.length = 0; });
  };
  p.clip = () => p.evaluate(() => navigator.clipboard.readText());
  p.html = () => p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return i.types.includes('text/html') ? (await (await i.getType('text/html')).text()) : ''; });
  /** A click into a paragraph that shows (the `k`-th), at its left. */
  p.into = async (k, opt = {}) => {
    const box = await p.evaluate((n) => {
      const pane = document.querySelector('.mdr-preview').getBoundingClientRect();
      const r = [...document.querySelectorAll('.mdr-preview__body p')].map((x) => x.getBoundingClientRect()).filter((x) => x.top > pane.top && x.bottom < pane.bottom)[n];
      return { x: r.left, y: r.top + r.height / 2, w: r.width };
    }, k);
    await p.mouse.click(box.x + (opt.x ?? 2), box.y);
  };
  /** Waits until the copy has nothing left to do; its notes. */
  p.copied = async (ms = 8000) => { await p.waitForTimeout(60); await p.waitForFunction(() => window.__copies.at(-1) !== 'wait', null, { timeout: ms }).catch(() => {}); return p.evaluate(() => window.__copies.join(' ')); };
  return p;
}

async function selectAll(browser, edit, mode) {
  const p = await page(browser, { edit, mode });
  for (const n of [100, 3000]) {
    const text = paras(n);
    await p.load(text, n);   // the middle of the document
    await p.into(3);
    await p.keyboard.press(`${MOD}+a`);
    if (edit === '1') await p.keyboard.press(`${MOD}+a`);   // the first selects the block of the session
    const before = await p.evaluate(() => { const s = getSelection(); window.__sel = [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset]; return window.__mdr.app.preview.topVisible(); });
    const t0 = Date.now();
    await p.keyboard.press(`${MOD}+c`);
    const now = await p.clip();
    const notes = await p.copied();
    const ms = Date.now() - t0;
    const t = await p.clip();
    const tag = `${n} paragraphs, ${mode}, editing ${edit === '1' ? 'on' : 'off'}`;
    check(`⌘A ⌘C, ${tag} (${ms} ms): every paragraph is on the clipboard, once`, whole(t, 1, n), `${say(t)}; notes ${notes}`);
    check('   … as rendered text with HTML, and nothing of the page around it', !t.includes('**') && (await p.html()).includes('<strong') && /^\s*Para 1 /.test(t) && /in it\.\s*$/.test(t), JSON.stringify([t.slice(0, 60), t.slice(-60)]));
    check('   … and it was whole from the first moment', whole(now, 1, n), say(now));
    const after = await p.evaluate((b) => { const s = getSelection(); const q = window.__mdr.app.preview.topVisible(); return { same: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset].every((v, i) => v === window.__sel[i]), moved: Math.abs(q.line + q.fraction - b.line - b.fraction) }; }, before);
    check('   … the selection and the reading place are as before', after.same && after.moved < 0.5, JSON.stringify(after));
    if (n > 1000) {
      // it keeps 20 screens above and below (EVICT_SCREENS)
      const count = () => p.evaluate(() => document.querySelectorAll('.md-block:not(.is-pending)').length);
      for (let i = 0; i < 40 && (await count()) > 800; i++) await p.waitForTimeout(200);
      const left = await count();
      check('   … and the preview gives the far blocks back, with no scroll', left <= 800, `${left} of ${n} still mounted`);
    }
  }
  await p.context().close();
}

async function fromHereToThere(b, edit) {
  const p = await page(b, { edit });
  const n = 1500;
  await p.load(paras(n));
  await p.into(1);
  await p.evaluate((l) => window.__mdr.app.preview.scrollToLine(l, 0), 2 * 1200 - 1);
  await p.waitForTimeout(700);
  await p.keyboard.down('Shift');
  await p.into(4, { x: 40 });
  await p.keyboard.up('Shift');
  // editing on: the click ended the session, whose block is rendered anew, and the selection's end goes with it
  await p.evaluate(() => window.__mdr.waitIdle());
  await p.waitForTimeout(500);
  const ends = await p.evaluate(() => { const s = getSelection(); return [s.anchorNode.data, s.anchorOffset, s.focusNode.data, s.focusOffset]; });
  await p.keyboard.press(`${MOD}+c`);
  const notes = await p.copied();
  const t = await p.clip();
  const n0 = nums(t);
  const last = +/Para (\d+)/.exec(ends[2])[1];
  check(`a click, a far scroll, Shift-click, ⌘C, editing ${edit === '1' ? 'on' : 'off'}: the middle is there`, n0.at(-1) >= last - 1 && n0.every((v, i) => i === 0 || v === n0[i - 1] + 1) && n0.length >= last - 3, `${say(t)}; ends ${JSON.stringify(ends)}; notes ${notes}`);
  check('   … cut at the two ends, not whole paragraphs', t.trim().startsWith(ends[0].slice(ends[1]).trim()) && !/in it\.\s*$/.test(t), `${JSON.stringify([t.slice(0, 40), t.slice(-40)])}; notes ${notes}`);
  await p.context().close();
}

const groups = {
  async 'select all, reading'(b) { await selectAll(b, '0', 'preview'); },
  async 'select all, split'(b) { await selectAll(b, '0', 'split'); },
  async 'select all, editing on'(b) { await selectAll(b, '1', 'preview'); },
  async 'the same as when everything is mounted'(b) {
    const p = await page(b, { doc: 'small.md' });   // headings, lists, tables, code, formulas, task lists, quotes
    await p.evaluate(() => window.__mdr.app.registry.run('view.mode.preview'));
    await p.evaluate(() => window.__mdr.waitIdle());
    await p.waitForTimeout(400);
    const both = async () => { await p.keyboard.press(`${MOD}+a`); await p.keyboard.press(`${MOD}+c`); const notes = await p.copied(); return { notes, text: await p.clip(), html: (await p.html()).replace(/--est-h: [\d.]+px/g, '') }; };   // the height the model has for a block that is not mounted
    await p.into(1);
    const got = await both();
    await p.evaluate(() => window.__mdr.app.preview.mountAll());
    const want = await both();
    check('small.md, 302 blocks: text and HTML are what a copy gives with every block mounted', got.notes === 'wait over' && want.notes === got.notes && got.text === want.text && got.html === want.html && got.text.length > 10_000,
      `notes ${got.notes} / ${want.notes}; text ${got.text.length} / ${want.text.length}; html ${got.html.length} / ${want.html.length}`);
    await p.context().close();
  },
  async 'from here to there'(b) { await fromHereToThere(b, '0'); },
  async 'from here to there, editing on'(b) { await fromHereToThere(b, '1'); },
  // Chromium takes an end in a chunk that content-visibility skips for the nearest text it has laid out, and it renders
  // the chunks a drag has selected only when something was skipped at that moment: in large.md nothing is
  async 'dragged over many screens'(b) {
    const p = await page(b, { doc: 'large.md' });
    await p.waitForFunction(() => window.__mdr.app.preview.blockCount() > 2000);
    await p.evaluate(() => window.__mdr.app.registry.run('view.mode.preview'));
    await p.evaluate(() => window.__mdr.waitIdle());
    const go = async (k) => {   // block k (of the same id) on the top edge
      await p.evaluate((x) => {
        const v = window.__mdr.app.preview, last = v.blockAtLine(0x7fffffff);
        let lo = 1, hi = last.startLine + last.lineCount - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (v.blockAtLine(mid).index >= x) hi = mid; else lo = mid + 1; }
        v.scrollToLine(lo, 0);
      }, k);
      await p.waitForFunction((x) => { const w = [...document.querySelectorAll('.md-block:not(.is-pending)')].find((y) => y.dataset.id === String(x + 1)); return w && Math.abs(w.getBoundingClientRect().top) < 200; }, k, { timeout: 8000 });
      await p.waitForTimeout(400);
    };
    const place = () => p.evaluate(() => { for (const x of document.querySelectorAll('.mdr-preview__body p')) { const r = x.getBoundingClientRect(); if (r.top > 150 && r.bottom < innerHeight - 60 && x.textContent.trim().length > 20) return { x: r.left + 30, y: r.top + 10 }; } return null; });
    const ends = () => p.evaluate(() => { const s = getSelection(); const e = (n, o) => `${n.parentElement.closest('.md-block')?.dataset.id}:${n.data?.slice(o, o + 6)}:${o}`; return [e(s.anchorNode, s.anchorOffset), e(s.focusNode, s.focusOffset)]; });
    for (const [from, to] of [[262, 1100], [1100, 262]]) {
      await p.evaluate(() => getSelection().removeAllRanges());
      await go(from);
      let q = await place();
      await p.mouse.move(q.x, q.y); await p.mouse.down(); await p.mouse.move(q.x + 6, q.y + 2, { steps: 3 });
      await go(to);
      q = await place();
      await p.mouse.move(q.x, q.y, { steps: 6 }); await p.waitForTimeout(100); await p.mouse.up();
      await p.waitForTimeout(200);
      const made = await ends();
      await go(from);
      const tag = `dragged from block ${from} to ${to}, back at ${from}`;
      await p.evaluate(() => { window.__copies.length = 0; });
      await p.keyboard.press(`${MOD}+c`);
      const notes = await p.copied();
      const got = await p.clip();
      const style = await p.addStyleTag({ content: '.md-chunk { content-visibility: visible !important; contain: layout style paint; }' });
      await p.evaluate(() => navigator.clipboard.writeText('-'));
      await p.keyboard.press(`${MOD}+c`);
      await p.copied();
      const want = await p.clip();
      await style.evaluate((x) => x.remove());
      check(`${tag}, ⌘C: both ends are whole`, got === want && got.length > 40000 && notes === 'wait over', `${got.length} of ${want.length} characters; notes ${notes}`);
      for (let i = 0; i < 3; i++) await p.keyboard.press('Shift+ArrowRight');
      await p.waitForTimeout(200);
      const now = await ends();
      const [first, last] = from < to ? made : [made[1], made[0]];
      check('   … ⇧→ three times: the end goes on by three characters, the start stays', now[0] === first && now[1].split(':')[0] === last.split(':')[0] && +now[1].split(':')[2] === +last.split(':')[2] + 3, JSON.stringify({ made, now }));
    }
    await p.context().close();
  },
  // A block over 200 KB is drawn in pieces, and one that was never shown has an estimated height. A frame drawn while a
  // copy has everything laid out made those heights real, and the text on screen went up to 290 000 px away.
  async 'one word below a giant code block'(b) {
    const code = Array.from({ length: 4500 }, (_, i) => `export const item${i} = make(${i}, "${'abc '.repeat(i % 20)}");`).join('\n');
    const text = `${paras(40)}\n\`\`\`js\n${code}\n\`\`\`\n\n## After the code\n\n${paras(40)}`;
    for (const mode of ['preview', 'split']) {
      const p = await page(b, { mode });
      await p.load(text);
      await p.locator('.mdr-toc').getByText('After the code').click();   // both panes go there, past pieces never shown
      const look = () => p.evaluate(() => { const v = window.__mdr.app; return { y: window.__h.getBoundingClientRect().top, top: v.preview.topVisible().line, ed: v.editor.view.scrollDOM.scrollTop, high: v.preview.el.scrollHeight }; });
      await p.waitForFunction(() => { window.__h = [...document.querySelectorAll('.mdr-preview__body h2')].find((h) => h.textContent === 'After the code'); return !!window.__h?.closest('.md-block').nextElementSibling?.querySelector('p'); });
      for (let last = '', n = 0, i = 0; n < 6 && i < 80; i++) { const s = JSON.stringify(await look()); n = s === last ? n + 1 : 0; last = s; await p.waitForTimeout(100); }
      const word = await p.evaluate(() => { const r = document.createRange(), t = [...document.querySelectorAll('.mdr-preview__body p')].find((x) => x.getBoundingClientRect().top > window.__h.getBoundingClientRect().bottom).firstChild; r.setStart(t, 0); r.setEnd(t, 4); const q = r.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
      await p.mouse.dblclick(word.x, word.y);
      const before = await look();
      await p.keyboard.press(`${MOD}+c`);
      await p.waitForTimeout(1000);
      const after = await look();
      check(`${mode}, one word copied below a 350 KB code block: it is copied, and nothing moves`, (await p.clip()).trim() === 'Para' && JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ clip: (await p.clip()).slice(0, 20), before, after }));
      await p.context().close();
    }
  },
  async 'short and long'(b) {
    const p = await page(b);
    // everything is there: the browser's own copy, one event, no note
    await p.load(paras(12));
    await p.evaluate(() => { window.__n = 0; document.addEventListener('copy', () => window.__n++, true); });
    await p.into(1);
    await p.keyboard.press(`${MOD}+a`);
    await p.keyboard.press(`${MOD}+c`);
    await p.waitForTimeout(300);
    const t = await p.clip();
    check('a short document: one copy, the browser\'s own', whole(t, 1, 12) && !t.includes('**') && (await p.evaluate(() => window.__n === 1 && window.__copies.length === 0)), `${say(t)} ${await p.evaluate(() => `${window.__n} ${window.__copies}`)}`);
    // too long to mount: the source, at once
    const n = 5200, text = paras(n);
    await p.load(text, 4000);
    await p.into(1);
    await p.keyboard.press(`${MOD}+a`);
    await p.keyboard.press(`${MOD}+c`);
    const notes = await p.copied(2000);
    const s = await p.clip();
    check('5 200 paragraphs: the Markdown source of all of them, and a toast says so', s === text.trimEnd() && notes === 'source' && (await p.locator('.mdr-toast', { hasText: '源文' }).count()) === 1, `${say(s)}; notes ${notes}`);
    await p.context().close();
  },
  async 'something in between'(b) {
    const p = await page(b);
    const n = 3000;
    await p.load(paras(n));
    await p.into(1);
    await p.keyboard.press(`${MOD}+a`);
    await p.keyboard.press(`${MOD}+c`);
    await p.into(2);   // the selection goes while the blocks are being mounted
    const notes = await p.copied();
    await p.waitForTimeout(600);
    const s = await p.clip();
    check('a click during the wait: the whole source stays, and the toast says so', whole(s, 1, n) && s.includes('**few**') && notes === 'wait source', `${say(s)}; notes ${notes}`);
    // a newer copy wins
    await p.load(paras(n));
    await p.into(1);
    await p.keyboard.press(`${MOD}+a`);
    await p.keyboard.press(`${MOD}+c`);
    await p.evaluate(() => { const w = document.querySelector('.mdr-preview__body p').firstChild; getSelection().setBaseAndExtent(w, 0, w, 6); });
    await p.keyboard.press(`${MOD}+c`);
    await p.waitForTimeout(1800);
    const t = await p.clip();
    check('a newer copy during the wait is not replaced', t === 'Para 1', `${JSON.stringify(t.slice(0, 60))}; notes ${await p.evaluate(() => window.__copies.join(' '))}`);
    // the browser refuses: the blocks stay, the next ⌘C gets them
    await p.load(paras(600));
    await p.evaluate(() => { const own = document.execCommand.bind(document); window.__own = own; document.execCommand = (c, ...a) => (c === 'copy' ? false : own(c, ...a)); });
    await p.into(1);
    await p.keyboard.press(`${MOD}+a`);
    await p.keyboard.press(`${MOD}+c`);
    const first = await p.copied();
    const src = await p.clip();
    check('the browser refuses the second copy: the source, and the toast says how to go on', first === 'wait again' && whole(src, 1, 600) && (await p.locator('.mdr-toast', { hasText: '再拷贝一次' }).count()) === 1, `${first}; ${say(src)}`);
    await p.keyboard.press(`${MOD}+c`);
    await p.waitForTimeout(200);
    const again = await p.clip();
    check('   … another ⌘C then copies it with its formatting, at once', whole(again, 1, 600) && !again.includes('**'), say(again));
    await p.context().close();
  },
  async 'a click or a scroll at the same moment'(b) {
    // The browser takes some 30 ms for these 350 KB, and handles a click that waits before it tells the page to go on.
    // Sent without waiting for each other (and ⌘ is up again by the click, which would add a caret).
    const p = await page(b, { mode: 'split' });
    const text = `${paras(12)}\n\`\`\`js\n${Array.from({ length: 4500 }, (_, i) => `export const item${i} = make(${i}, "${'abc '.repeat(i % 20)}");`).join('\n')}\n\`\`\`\n`;
    await p.load(text);
    const cdp = await p.context().newCDPSession(p);
    const mod = MOD === 'Meta' ? { key: 'Meta', code: 'MetaLeft', windowsVirtualKeyCode: 91, bit: 4 } : { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, bit: 2 };
    const key = (type, { bit, ...k }, modifiers, more = {}) => cdp.send('Input.dispatchKeyEvent', { type, ...k, modifiers, ...more });
    const c = { key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67 };
    for (const wait of [5, 20]) {
      await p.into(1);
      await p.keyboard.press(`${MOD}+a`);
      await p.waitForTimeout(300);
      const at = await p.evaluate(() => { const r = document.querySelectorAll('.cm-line')[4].getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; });
      const was = await p.evaluate(() => window.__mdr.app.getText().length);
      const sent = [key('rawKeyDown', mod, mod.bit), key('rawKeyDown', c, mod.bit, { commands: ['copy'] }), key('keyUp', c, mod.bit), key('keyUp', mod, 0)];
      await new Promise((r) => setTimeout(r, wait));
      for (const type of ['mousePressed', 'mouseReleased']) sent.push(cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }));
      await Promise.all(sent);
      await p.waitForTimeout(500);
      await p.keyboard.type('ZZ');
      await p.waitForTimeout(200);
      const now = await p.evaluate(() => ({ n: window.__mdr.app.getText().length, line: window.__mdr.app.editor.view.state.selection.main.head }));
      const clip = await p.clip();
      check(`a click in the editor ${wait} ms after ⌘A ⌘C: what is typed goes there, and the copy is whole`, now.n === was + 2 && now.line < 300 && clip.includes('item4499') && clip.startsWith('Para 1 '), JSON.stringify({ was, now, clip: clip.length }));
    }
    // A scroll that is still running when ⌘C comes goes on to its end.
    await p.evaluate(() => window.__mdr.app.registry.run('view.mode.preview'));
    await p.load(paras(200));
    for (let l = 1; l < 400; l += 40) { await p.evaluate((n) => window.__mdr.app.preview.scrollToLine(n, 0), l); await p.waitForTimeout(60); }   // all mounted
    const ends = [];
    for (const wait of [0, 30, 60, 90]) {
      await p.evaluate(() => window.__mdr.app.preview.scrollToLine(21, 0));
      await p.waitForTimeout(700);
      await p.into(1);
      await p.keyboard.press(`${MOD}+a`);
      await p.waitForTimeout(100);
      await p.keyboard.press('PageDown');
      if (wait) { await p.waitForTimeout(wait); await p.keyboard.press(`${MOD}+c`); }
      await p.waitForTimeout(900);
      ends.push(await p.evaluate(() => Math.round(window.__mdr.app.preview.el.scrollTop)));
    }
    check('PageDown, and ⌘C while the pane is still scrolling: it goes as far as without the copy', ends.every((y) => Math.abs(y - ends[0]) <= 1), JSON.stringify(ends));
    await p.context().close();
  },
};
try {
  // each group has a browser of its own: the headless clipboard is the browser's
  const names = Object.keys(groups).filter((g) => !process.env.ONLY || g.includes(process.env.ONLY));
  const run = async (g) => { const b = await chromium.launch(); try { await groups[g](b); } catch (e) { check(g, false, String(e.message).split('\n')[0]); } finally { await b.close(); } };
  const lanes = [0, 1, 2].map(async (k) => { for (let i = k; i < names.length; i += 3) await run(names[i]); });
  await Promise.all(lanes);
} finally {
  stop();
}
console.log(`preview-copy: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
