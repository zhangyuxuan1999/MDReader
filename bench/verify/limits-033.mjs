// bench/verify/limits-033.mjs — CONTRACT §12.14 (a), (e), (f) and (l) to (p) in Chromium, with real keys and presses, and a
// stand-in for the desktop shell's menu.
//   undo   预览: what ⌘Z / ⇧⌘Z / the menu change is brought on screen when it is off it; a change on screen moves nothing
//   place  the same in one block of short and long lines, in code with < and >, in a formula of many rows, for a tick that is
//          taken back, and with pictures around it that load a moment later
//   keys   分栏: after a tick, PageDown, Space, ↓ and End scroll both panes
//   menu   the native menu with the palette or a question open
//   open   where a document begins that takes the place of another, and where the caret is in one that is read again
//   slow   what the reader does while the structure of a large file is on its way
//   scroll 预览: the keys that scroll, with nothing pressed in the text yet, End to the very end, and Home right after a jump,
//          and where Tab goes behind such a key; 分栏: ⌘↓ in the editor
//   tags   a tag that is written out in a text takes no text with it, in the preview and in an exported file; the outline has
//          the headings as they are drawn, and links to them work
//   code   code typed in an item or a quote stays in there
//   lists  Tab and ⇧Tab move an item by one level and number the items anew; Enter leaves an empty one
//   node bench/verify/limits-033.mjs [part …]      its own Vite on 5428
//   MDR_BASE=http://localhost:5421 node …          a page that is already served
// About a minute.
import { execSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5428;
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
const check = (name, cond, got) => { cond ? ok++ : bad++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` — ${JSON.stringify(got)}`}`); };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** To the end of the text: ⌘↓. */
const TO_END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';

/** The shell's bridge, as far as the page needs it: the menu sends its commands through it. */
const SHELL = () => {
  const subs = [];
  window.__menu = (id) => subs.slice().forEach((f) => f(id));
  window.mdrNative = {
    platform: 'darwin', version: '0.3.3', openDialog: async () => null, saveDialog: async () => null,
    readFile: async (p) => { throw { code: 'ENOENT', message: p }; }, writeFile: async () => ({ lastModified: 2 }), pathForFile: () => null,
    onOpenFile: () => () => {}, onCommand(f) { subs.push(f); return () => {}; }, resolveClose() {}, setDocumentState() {}, addRecent() {},
  };
};
/** `lag`: for so many ms after a document was opened nothing comes from the worker, as with a file of several MB. */
async function open(browser, mode, text, edit = '0', lag = 0) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(SHELL);
  if (lag) {
    await ctx.addInitScript((ms) => {
      window.Worker = class extends Worker {
        until = 0;
        queue = [];
        postMessage(m) { if (m.type === 'setDoc') this.until = performance.now() + ms; super.postMessage(m); }
        set onmessage(f) {
          const pass = () => { if (performance.now() < this.until) setTimeout(pass, 20); else while (this.queue.length) f?.(this.queue.shift()); };
          super.onmessage = (e) => { this.queue.push(e); pass(); };
        }
      };
    }, lag);
  }
  await ctx.addInitScript((v) => localStorage.setItem('mdr.previewEdit', v), edit);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => check('no page error', false, e.message));
  await p.goto(`${base}/?mode=${mode}`);
  await p.waitForFunction(() => !!window.__mdr);
  await p.evaluate((t) => window.__mdr.loadText(t, 'a.md'), text);
  p.menu = (id) => p.evaluate((i) => window.__menu(i), id);
  /** Until nothing scrolls and nothing is being rendered. */
  p.still = async () => {
    for (let last = '', n = 0, i = 0; n < 5 && i < 60; i++) {
      const s = await p.evaluate(async () => { await window.__mdr.waitIdle(); const a = window.__mdr.app; return `${a.preview.el.scrollTop}/${a.preview.el.scrollHeight}/${a.editor.view.scrollDOM.scrollTop}`; });
      n = s === last ? n + 1 : 0;
      last = s;
      await p.waitForTimeout(60);
    }
  };
  await p.still();
  return p;
}
/** The checkbox of item n: where it is in the pane, and its state. */
const box = (p, n) => p.evaluate((k) => {
  const li = [...document.querySelectorAll('.mdr-preview__body li')].find((x) => x.textContent.trim().startsWith(`item ${k}.`));
  if (!li) return null;
  const i = li.querySelector('input'), q = i.getBoundingClientRect(), pane = window.__mdr.app.preview.el.getBoundingClientRect();
  return { x: q.x + q.width / 2, y: q.y + q.height / 2, down: Math.round(q.top - pane.top), pane: Math.round(pane.height), on: i.checked, top: Math.round(window.__mdr.app.preview.el.scrollTop) };
}, n);
const wheelTo = async (p, n) => {
  await p.mouse.move(700, 400);
  for (let i = 0; i < 60; i++) {
    const q = await box(p, n);
    if (q && q.down > 250 && q.down < 450) return q;
    await p.mouse.wheel(0, q ? Math.max(-500, Math.min(500, q.down - 350)) : 400);
    await p.still();
  }
  throw new Error(`item ${n} not reached`);
};

const doc = (name) => Array.from({ length: 600 }, (_, i) => `${name} ${i} ${'several words that make this line rather long in the pane. '.repeat(i % 7)}`).join('\n\n') + '\n';
const dropOn = (p, name, text) => p.evaluate(([n, t]) => {
  const dt = new DataTransfer();
  dt.items.add(new File([t], n, { type: 'text/markdown' }));
  for (const e of ['dragenter', 'dragover', 'drop']) document.querySelector('.cm-content, .mdr-preview').dispatchEvent(new DragEvent(e, { dataTransfer: dt, bubbles: true, cancelable: true }));
}, [name, text]);
const placeOf = (p) => p.evaluate(() => {
  const a = window.__mdr.app, l = (x) => Math.round(x.topVisible().line), left = (e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop);
  // `down` / `left`: px from the preview's start and to its end; `editorLeft`: to the editor's end.
  return { preview: l(a.preview), editor: l(a.editor), text: a.getText().slice(0, 12).split(' ')[0], down: Math.round(a.preview.el.scrollTop), left: left(a.preview.el), editorLeft: left(a.editor.view.scrollDOM) };
});
const wheelDown = async (p, x, n = 20) => {
  await p.mouse.move(x, 400);
  for (let i = 0; i < n; i++) { await p.mouse.wheel(0, 500); await p.waitForTimeout(16); }
  if (n > 10) await p.still();
};

/** For the parts that type in lists: what stands below the text, real keys, an input method, and what comes of them. */
const F = '```', rest = '\n## Settings\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
async function typing(b) {
  const q = await open(b, 'split', rest), ime = await q.context().newCDPSession(q);
  const start = async (text) => { await q.evaluate((t) => window.__mdr.loadText(t, 'n.md'), text); await q.still(); await q.click('.cm-line >> nth=0'); };
  const keys = async (...list) => {
    for (const k of list) {
      if (/^((Shift\+)?(Enter|Tab|Backspace|Home|End|ArrowUp|ArrowDown|ArrowRight)|(Shift\+)?(Meta|Control)\+[xz])$/.test(k)) await q.keyboard.press(k); else await q.keyboard.type(k);
      await q.waitForTimeout(30);
    }
  };
  /** What stands above `rest`, the code blocks that are in an innermost item, and what the preview made of `rest`. */
  const seen = async () => {
    await q.still();
    return q.evaluate((r) => {
      const all = (s) => [...document.querySelectorAll(`.mdr-preview__body ${s}`)], text = window.__mdr.app.getText();
      return { source: text.endsWith(r) ? text.slice(0, -r.length) : text, code: all('li:not(:has(li)) pre code').map((e) => e.textContent.trimEnd()), blocks: all('pre').length, heads: all(':is(h1, h2)').map((e) => e.textContent), tables: all('table').length };
    }, rest);
  };
  return { q, ime, start, keys, seen };
}

const parts = {
  // One list of 30 short items and 30 long ones: the height model spreads its height evenly over the lines, so by the
  // model item 28 is a screen away from where it is.
  async undo(b) {
    const items = Array.from({ length: 60 }, (_, i) => `- [ ] item ${i + 1}. ${i < 30 ? 'short' : 'a longer text that takes several lines of the pane. '.repeat(14)}`);
    const text = `Intro\n\n${items.join('\n')}\n\n${Array.from({ length: 60 }, (_, i) => `After ${i}`).join('\n\n')}\n`;
    for (const edit of ['0', '1']) {
      const p = await open(b, 'preview', text, edit);
      const tag = `预览可编辑 ${edit === '1' ? 'on' : 'off'}`;
      for (const n of [28, 45]) {
        const q = await wheelTo(p, n);
        await p.mouse.click(q.x, q.y);
        await p.still();
        const ticked = await box(p, n);
        await p.keyboard.press(`${MOD}+z`);
        await p.still();
        const undone = await box(p, n);
        check(`[undo] ${tag}, item ${n} ticked, ⌘Z: it is unticked, and nothing moves`, ticked.on && !undone.on && undone.top === ticked.top && undone.down === ticked.down, { ticked, undone });
        await p.keyboard.press(`Shift+${MOD}+z`);
        await p.still();
      }
      // Both ticks are there; the reader is at the end of the document.
      await p.evaluate(() => { const e = window.__mdr.app.preview.el; e.scrollTop = e.scrollHeight; });
      await p.still();
      for (const [n, how, act] of [[45, '⌘Z', () => p.keyboard.press(`${MOD}+z`)], [28, '撤销 in the menu', () => p.menu('edit.undo')], [28, '重做 in the menu', async () => { await p.evaluate(() => { window.__mdr.app.preview.el.scrollTop = 1e7; }); await p.still(); await p.menu('edit.redo'); }]]) {
        await act();
        await p.still();
        const q = await box(p, n);
        check(`[undo] ${tag}, ${how} of the tick of item ${n}, far away: the item is on screen, near a quarter down the pane`, !!q && q.down > 0.1 * q.pane && q.down < 0.5 * q.pane && q.on === how.startsWith('重做'), q);
      }
      check(`[undo] ${tag}: still 预览, and the editor has not the focus`, await p.evaluate(() => window.__mdr.app.layout.getMode() === 'preview' && !window.__mdr.app.editor.hasFocus()), null);
      await p.context().close();
    }
    // The end of one source line that fills several screens.
    const p = await open(b, 'edit', `Intro\n\n${'A sentence of the long paragraph. '.repeat(700)}\n\n${Array.from({ length: 40 }, (_, i) => `After ${i}`).join('\n\n')}\n`);
    await p.evaluate(() => { const v = window.__mdr.app.editor.view, l = v.state.doc.line(3); v.dispatch({ changes: { from: l.to, insert: 'MARK' }, userEvent: 'input.type' }); });
    await p.menu('view.mode.preview');
    await p.evaluate(() => { window.__mdr.app.preview.el.scrollTop = 0; });
    await p.still();
    await p.menu('edit.undo');
    await p.still();
    await p.menu('edit.redo');
    await p.still();
    const mark = await p.evaluate(() => {
      const t = [...document.querySelectorAll('.mdr-preview__body p')].find((x) => x.textContent.includes('MARK')).lastChild, r = document.createRange(), pane = window.__mdr.app.preview.el.getBoundingClientRect();
      r.setStart(t, t.data.indexOf('MARK')); r.setEnd(t, t.data.indexOf('MARK') + 4);
      return { down: Math.round(r.getBoundingClientRect().top - pane.top), pane: pane.height };
    });
    check('[undo] the end of a source line that fills several screens is brought on screen', mark.down > 0 && mark.down < mark.pane - 20, mark);
    await p.context().close();
  },

  async place(b) {
    /** Where `word` is in the pane. */
    const find = (p, word) => p.evaluate((w) => {
      const pane = window.__mdr.app.preview.el, it = document.createTreeWalker(document.querySelector('.mdr-preview__body'), 4);
      for (let n; (n = it.nextNode());) {
        const i = n.data.indexOf(w);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + w.length);
        return { down: Math.round(r.getBoundingClientRect().top - pane.getBoundingClientRect().top), top: Math.round(pane.scrollTop), pane: pane.clientHeight };
      }
      return { down: null, top: Math.round(pane.scrollTop), pane: pane.clientHeight };
    }, word);
    const type = async (p, behind) => {
      await p.evaluate((w) => { const v = window.__mdr.app.editor.view, at = v.state.doc.toString().indexOf(w) + w.length; v.dispatch({ changes: { from: at, insert: ' new' }, userEvent: 'input.type' }); }, behind);
      await p.still();
    };
    const scroll = async (p, y) => { await p.evaluate((v) => { window.__mdr.app.preview.el.scrollTop = v; }, y); await p.still(); };
    const quarter = (q) => q.down !== null && q.down > 0.15 * q.pane && q.down < 0.35 * q.pane;
    const some = (n, t) => Array.from({ length: n }, (_, i) => `${t} ${i} with a few words.`).join('\n\n');
    const LONG = 'several words that make this line rather long in the pane. '.repeat(9);
    const rows = (f) => Array.from({ length: 24 }, (_, i) => f(i, i < 14 ? 'short' : LONG)).join('\n');
    const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
    // (what is typed behind; the words there are all over the code)
    const blocks = {
      'a paragraph with a sentence a line, short and long': [rows((i, t) => `${t} V${i}V.`)],
      'an HTML list of terms, short and long': [`<dl>\n${rows((i, t) => `<dt>Term ${i}</dt>\n<dd>${t} V${i}V</dd>`)}\n</dl>`],
      'an HTML table, short and long': [`<table>\n${rows((i, t) => `<tr>\n<td>Option ${i}</td>\n<td>${t}</td>\n<td>value V${i}V</td>\n</tr>`)}\n</table>`],
      'C++, templates and then none': ['```cpp\n' + lines(70, (i) => `template <typename A, typename B> std::map<A, std::vector<B>> make_${i}(const std::vector<std::pair<A, B>>& all);`)
        + '\n' + lines(60, (i) => `int plain_${i}(int a) {\n  // V${i}V\n  return a;\n}`) + '\n```', '// V16V\n  return a'],
      'HTML in a fence, styles and then elements': ['```html\n<style>\n' + lines(80, (i) => `.row-${i} { color: red; margin: 0 }`) + '\n</style>\n'
        + lines(100, (i) => `<div class="row">V${i}V <b>text</b></div>`) + '\n```', 'V16V <b>text'],
    };
    for (const [name, [block, behind = 'V16V']] of Object.entries(blocks)) {
      const p = await open(b, 'preview', `# T\n\n${some(10, 'Before')}\n\n${block}\n\n${some(40, 'After')}\n`);
      await type(p, behind);
      for (let i = 0, q; i < 3 && Math.abs((q = await find(p, 'V16V')).down - 350) > 2; i++) await scroll(p, q.top + q.down - 350);
      const was = await find(p, 'V16V');
      await p.keyboard.press(`${MOD}+z`);
      await p.still();
      const now = await find(p, 'V16V');
      check(`[place] ${name}: ⌘Z of a change in sight moves nothing`, Math.abs(was.down - 350) <= 2 && now.top === was.top, { was, now });
      await scroll(p, 0);
      await p.keyboard.press(`Shift+${MOD}+z`);
      await p.still();
      const q = await find(p, 'V16V');
      check('[place]    … and ⇧⌘Z from far away puts it a quarter down the pane', quarter(q), q);
      await p.context().close();
    }
    // A long item whose text has the letter of [x] near its end, its box low in the pane: the tick is not looked for there.
    {
      const item = (i) => `- [x] item ${i}. ${'words of a long task that takes several lines of the pane, '.repeat(12)}and the next one`;
      const p = await open(b, 'preview', `# T\n\n${lines(40, item)}\n\n${some(40, 'After')}\n`);
      let q;
      for (let i = 0; i < 40 && !((q = await box(p, 20)) && Math.abs(q.down - q.pane + 60) <= 2); i++) await scroll(p, q ? q.top + q.down - q.pane + 60 : (await find(p, 'item')).top + 500);
      await p.mouse.click(q.x, q.y);
      await p.still();
      const was = await box(p, 20);
      await p.keyboard.press(`${MOD}+z`);
      await p.still();
      const now = await box(p, 20);
      check('[place] a tick taken away low in the pane, and ⌘Z: it is back, and nothing moves', !was.on && now.on && was.top === q.top && now.top === was.top && now.down === was.down, { q, was, now });
      await p.context().close();
    }
    // A list whose long items come first: where the model takes the pane from far away, the change is on screen, but low.
    {
      const p = await open(b, 'preview', `# T\n\n${some(40, 'Before')}\n\n${lines(40, (i) => `- V${i}V. ${i < 4 ? LONG : 'short'}`)}\n\n${some(40, 'After')}\n`);
      const got = [];
      for (const i of [9, 15, 33]) {
        await type(p, `V${i}V`);
        await scroll(p, 0);
        await p.keyboard.press(`${MOD}+z`);
        await p.still();
        const q = await find(p, `V${i}V`);
        got.push([quarter(q), q.down]);
      }
      check('[place] a list whose long items come first: ⌘Z from far away puts each change a quarter down the pane', got.every((g) => g[0]), got);
      await p.context().close();
    }
    // A formula of many rows with the same signs in each. (Its text is there twice more, hidden at its top.)
    {
      const row = (i) => `S_{${i}} &= \\frac{n (n + ${i})}{2} + n + V_{${i}} \\\\`;
      const p = await open(b, 'preview', `# T\n\n${some(10, 'Before')}\n\n$$\n\\begin{aligned}\n${lines(14, row)}\n\\end{aligned}\n$$\n\n${some(40, 'After')}\n`);
      const at = () => p.evaluate(() => {
        const pane = window.__mdr.app.preview.el, r = document.querySelector('.md-math--block').getBoundingClientRect();
        return { down: Math.round(r.top + (11.5 / 14) * r.height - pane.getBoundingClientRect().top), top: Math.round(pane.scrollTop), pane: pane.clientHeight };
      });
      await type(p, 'S_{11}');
      for (let i = 0, q; i < 3 && Math.abs((q = await at()).down - 250) > 2; i++) await scroll(p, q.top + q.down - 250);
      const was = await at();
      await p.keyboard.press(`${MOD}+z`);
      await p.still();
      const now = await at();
      check('[place] a formula of 14 rows: ⌘Z of a change in a row in sight moves nothing', Math.abs(was.down - 250) <= 2 && now.top === was.top, { was, now });
      await scroll(p, 0);
      await p.keyboard.press(`Shift+${MOD}+z`);
      await p.still();
      const q = await at();
      check('[place]    … and ⇧⌘Z from far away puts that row a quarter down the pane', quarter(q), q);
      await p.context().close();
    }
    // Many < and no > behind them: the time to find the place grew with the square of the length (11 s for this one).
    {
      const p = await open(b, 'preview', '# T\n\n```c\n' + lines(4500, (i) => `for (i = 0; i < n; i++) if (a[i] < b[i]) s++;  /* V${i}V */`) + '\n```\n');
      await type(p, 'V2700V');
      await scroll(p, 0);
      await p.evaluate(() => { window.__long = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long = Math.max(window.__long, e.duration); }).observe({ entryTypes: ['longtask'] }); });
      await p.keyboard.press(`${MOD}+z`);
      await p.waitForTimeout(1500);                             // (a block of this size is drawn anew in pieces, half a second later)
      await p.still();
      const q = await find(p, 'V2700V');
      const long = await p.evaluate(() => Math.round(window.__long));
      check('[place] a long code block with many < and no >: ⌘Z shows the change, and nothing hangs', quarter(q) && long < 1500, { q, long });
      await p.context().close();
    }
    // Pictures that are asked for only when the change comes on screen, and arrive a moment later. (Each is higher than
    // what it takes before it is there.) Looked at in every frame. (Twice: the second ⌘Z finds the
    // change in sight, and the pictures come after it.)
    const para = (i) => `Step V${i}V.\n\n![x](https://pictures.test/${i}.svg)`;
    for (const [name, item, times, late] of [['paragraphs', para, 1, 250], ['one list', (i) => `- Step V${i}V.\n\n  ![x](https://pictures.test/${i}.svg)`, 1, 250], ['paragraphs', para, 2, 600]]) {
      const p = await open(b, 'preview', 'start\n');
      let served = 0;
      await p.route('https://pictures.test/**', async (r) => {
        await new Promise((f) => setTimeout(f, late));
        served++;
        const h = 60 + (Number(/(\d+)\.svg/.exec(r.request().url())[1]) * 137) % 500;
        await r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="${h}"/>` }).catch(() => { /* closed */ });
      });
      await p.evaluate((t) => window.__mdr.loadText(t, 'pictures.md'), `# T\n\n${Array.from({ length: 100 }, (_, i) => item(i)).join('\n\n')}\n\n${some(20, 'After')}\n`);
      await p.still();
      for (let i = 0; i < times; i++) { await type(p, 'V70V'); await p.waitForTimeout(600); }   // (one step of the history each)
      await scroll(p, 0);
      await p.waitForTimeout(late + 350);
      const before = served;
      await p.evaluate(() => {
        const pane = window.__mdr.app.preview.el, seen = window.__seen = [], probes = [document.body.appendChild(document.createElement('i'))];
        probes[0].style.cssText = 'position: fixed; width: 3px; height: 3px';
        for (let i = 1; i < 12; i++) { probes.push(probes[i - 1].appendChild(document.createElement('i'))); probes[i].style.cssText = 'display: block; height: 3px'; }
        const look = () => {
          const el = [...document.querySelectorAll('.mdr-preview__body p')].find((x) => x.textContent.includes('V70V'));
          if (el) seen.push(Math.round(el.getBoundingClientRect().top - pane.getBoundingClientRect().top));
        };
        // (right before the frame is drawn, after all that the page itself does then: each observer is made by the one before,
        // for an element further inside, and so called a round later; in a task after the frame a picture may have come already
        // that the frame did not have)
        const last = (i) => { const o = new ResizeObserver(() => { o.disconnect(); if (i + 1 < probes.length) last(i + 1); else look(); }); o.observe(probes[i]); };
        const frame = () => { requestAnimationFrame(frame); last(0); };
        requestAnimationFrame(frame);
      });
      for (let i = 0; i < times; i++) { if (i) await p.waitForTimeout(200); await p.menu('edit.undo'); }
      await p.waitForTimeout(1250 + late);
      await p.still();
      const q = await find(p, 'V70V');
      const seen = await p.evaluate(() => window.__seen);
      const shown = seen.slice(seen.findIndex((y) => y >= 0 && y < 700));
      check(`[place] ${name}, each with a picture that loads later: ⌘Z${times > 1 ? ' ⌘Z' : ''} shows the change, and it stays where it is`, served > before + 3 && q.down > 0 && q.down < q.pane - 20 && Math.max(...shown) - Math.min(...shown) <= 2, { pictures: served - before, q, from: Math.min(...shown), to: Math.max(...shown) });
      await p.context().close();
    }
  },

  async keys(b) {
    const text = Array.from({ length: 300 }, (_, i) => (i % 3 ? `Paragraph ${i} with some words in it.` : `- [ ] item ${i}. a task`)).join('\n\n') + '\n';
    const p = await open(b, 'split', text);
    const tops = () => p.evaluate(() => { const a = window.__mdr.app; return { preview: Math.round(a.preview.topVisible().line), editor: Math.round(a.editor.topVisible().line), focus: document.activeElement.tagName }; });
    for (const key of ['PageDown', 'Space', 'ArrowDown', 'End']) {
      await p.evaluate(() => window.__mdr.app.bus.emit('nav:gotoLine', { line: 100 }));
      await p.still();
      await p.mouse.move(400, 400);
      await p.mouse.wheel(0, 200);                            // the editor leads
      await p.still();
      const q = await p.evaluate(() => { const pane = window.__mdr.app.preview.el.getBoundingClientRect(); const i = [...document.querySelectorAll('.mdr-preview__body input')].map((x) => x.getBoundingClientRect()).find((r) => r.top > pane.top + 150); return { x: i.x + i.width / 2, y: i.y + i.height / 2 }; });
      await p.mouse.click(q.x, q.y);
      await p.still();
      const from = await tops();
      await p.keyboard.press(key);
      await p.keyboard.press(key);
      await p.waitForTimeout(400);
      await p.still();
      const to = await tops();
      // (at the very end the editor cannot scroll far enough to have the same line on its top edge)
      check(`[keys] a tick in 分栏, then ${key} twice: both panes scroll, together`, from.focus === 'BODY' && to.preview > from.preview && to.editor > from.editor && Math.abs(to.preview - to.editor) <= (key === 'End' ? 40 : 2), { from, to });
    }
    await p.context().close();
  },

  async open(b) {
    await Promise.all([['preview', 1000], ['edit', 400], ['split', 400], ['split', 1000]].map(async ([mode, x]) => {
      const p = await open(b, mode, 'start\n');
      const drop = async (name, text) => { await dropOn(p, name, text); await p.waitForTimeout(300); await p.still(); };
      const at = () => placeOf(p);
      await drop('a.md', doc('First'));
      await wheelDown(p, x);
      const was = await at();
      await drop('a.md', `${doc('First')}\nchanged by another program\n`);
      const again = await at();
      await drop('b.md', doc('Other'));
      const other = await at();
      const tag = `${mode === 'preview' ? '预览' : mode === 'edit' ? '编辑' : `分栏, scrolled in the ${x > 640 ? 'preview' : 'editor'}`}`;
      check(`[open] ${tag}: the same file opened again goes on at the line being read`, Math.max(was.preview, was.editor) > 50 && Math.abs(again.preview - was.preview) <= 1 && Math.abs(again.editor - was.editor) <= 1, { was, again });
      check(`[open] ${tag}: another file begins at its start`, other.text === 'Other' && other.preview === 1 && other.editor === 1, other);
      // In the frame of a size change, whose own restore still has the place in the old document.
      await wheelDown(p, x);
      const far = await at();
      await Promise.all([p.menu('view.fontLarger'), dropOn(p, 'a.md', doc('First'))]);
      await p.waitForTimeout(700);
      await p.still();
      const sized = await at();
      check(`[open] ${tag}: … at once after 增大字号 too`, Math.max(far.preview, far.editor) > 50 && sized.text === 'First' && sized.preview === 1 && sized.editor === 1, { far, sized });
      // The file is empty for a moment (another program writes it), and another one is opened.
      await wheelDown(p, x);
      await dropOn(p, 'a.md', '');
      await p.waitForTimeout(250);
      await drop('b.md', doc('Other'));
      const after = await at();
      check(`[open] ${tag}: … and after one that was read again while it was empty`, after.text === 'Other' && after.preview === 1 && after.editor === 1, after);
      await p.context().close();
      if (mode === 'preview') return;
      // The caret of a file that is read again, and what is typed next.
      const c = await open(b, mode, 'start\n');
      await dropOn(c, 'a.md', doc('First'));
      await c.waitForTimeout(300);
      await wheelDown(c, x);
      await c.mouse.click(300, 420);
      await c.still();
      const caret = () => c.evaluate(() => { const v = window.__mdr.app.editor.view, h = v.state.selection.main.head, l = v.state.doc.lineAt(h), q = v.coordsAtPos(h); return { line: l.number, col: h - l.from, text: l.text.slice(0, 60), y: q && Math.round(q.top) }; });
      const put = await caret();
      await dropOn(c, 'a.md', `Changed${doc('First').slice(5)}`);
      await c.waitForTimeout(300);
      await c.still();
      await c.keyboard.type('zz');
      await c.still();
      const now = await caret();
      check(`[open] ${tag}: the same file opened again: what is typed next goes to where the caret was, on screen`, put.line > 50 && now.line === put.line && now.col === put.col + 2 && now.y !== null && now.y > 40 && now.y < 780, { put, now });
      await c.context().close();
    }));
  },

  async slow(b) {
    for (const [how, act] of [
      ['a wheel', (p) => wheelDown(p, 400, 6)],
      ['PageDown three times', async (p) => { for (let i = 0; i < 3; i++) await p.keyboard.press('PageDown'); }],
      ['⌘↓', (p) => p.keyboard.press(TO_END)],
      ['a click and a few words', async (p) => { await p.mouse.click(300, 300); await p.keyboard.type('hello '); }],
      ['预览 in the menu, after a wheel', async (p) => { await wheelDown(p, 400, 6); await p.menu('view.mode.preview'); }],
    ]) {
      const p = await open(b, 'split', 'start\n', '0', 900);
      await dropOn(p, 'a.md', doc('First'));
      await p.waitForTimeout(1500);
      await p.still();
      await wheelDown(p, 400);
      const was = await placeOf(p);
      await dropOn(p, 'b.md', doc('Other'));
      await p.waitForTimeout(150);
      await act(p);
      // (On a busy computer the wheel's scroll goes on for some frames: the editor's own place is where it comes to rest.)
      for (let last = -1, n = 0, i = 0; n < 4 && i < 30; i++) {
        const y = await p.evaluate(() => window.__mdr.app.editor.view.scrollDOM.scrollTop);
        n = y === last ? n + 1 : 0;
        last = y;
        await p.waitForTimeout(16);
      }
      const own = await placeOf(p);                           // (the editor has the new text; the preview shows the old one)
      await p.waitForTimeout(1500);
      await p.still();
      const now = await placeOf(p);
      check(`[slow] 分栏, a file whose structure takes a second, ${how} meanwhile: the preview then has the editor's line`, was.editor > 50 && now.text.includes('Other') && Math.abs(now.editor - own.editor) <= 1 && Math.abs(now.preview - now.editor) <= 1, { was, own, now });
      await p.context().close();
    }
  },

  // The paragraphs are up to four times as tall as they are estimated to be before they are drawn.
  async scroll(b) {
    const text = doc('First').replaceAll(/^First (\d*0) /gm, '## Section $1\n\nFirst $1 ');
    const focus = (p) => p.evaluate(() => `${document.activeElement.tagName}${document.querySelector('.mdr-preview').hasAttribute('tabindex') ? ' (the pane can be focused)' : ''}`);
    const ways = [
      ['just opened', () => {}],
      ['an entry of 目录 clicked', async (p) => { await p.locator('.mdr-toc__item').nth(5).click(); await p.waitForTimeout(700); }],
      ['设置 opened and closed', async (p) => { await p.menu('view.settings'); await p.waitForSelector('.mdr-settings'); await p.keyboard.press('Escape'); }],
      ['the list at the file name opened and closed', async (p) => { await p.locator('.mdr-toolbar__file').click(); await p.waitForSelector('.mdr-recent'); await p.keyboard.press('Escape'); }],
      ['打开文件… chosen in that list, and no file', async (p) => { await p.locator('.mdr-toolbar__file').click(); await p.locator('.mdr-recent__item').first().click(); await p.still(); }],
      ['「预览」 chosen in the toolbar', async (p) => { await p.menu('view.mode.split'); await p.locator('.mdr-toolbar [data-cmd="view.mode.preview"]').click(); await p.still(); }],
    ];
    await Promise.all(ways.map(async ([how, act]) => {
      const p = await open(b, 'preview', text);
      await act(p);
      const moved = [];
      for (const key of ['Space', 'PageDown', 'ArrowDown', 'Shift+Space']) {
        const was = await placeOf(p);
        await p.keyboard.press(key);
        await p.waitForTimeout(450);
        moved.push((await placeOf(p)).down - was.down);
      }
      check(`[scroll] 预览, ${how}: 空格, PageDown, ↓ and ⇧空格 scroll the text`, moved[0] > 400 && moved[1] > 400 && moved[2] > 20 && moved[3] < -400, moved);
      await p.waitForTimeout(600);
      check(`[scroll]    … and nothing has the focus, as before`, await focus(p) === 'BODY', await focus(p));
      await p.keyboard.press('End');
      await p.waitForTimeout(900);
      const end = await placeOf(p);
      check(`[scroll]    … End, once, goes to the very end`, end.left <= 2 && end.down > 5000, end);
      await p.context().close();
    }));
    const q = await open(b, 'preview', `<!--\n${'licence\n'.repeat(25)}-->\n# Title\n\n${text}`);
    const inEditor = () => q.evaluate(() => window.__mdr.app.editor.topVisible().line);
    await q.menu('view.mode.split');
    await q.still();
    const tops = [await inEditor()];
    await q.mouse.move(1000, 400);
    for (const by of [2500, -4000]) { await q.mouse.wheel(0, by); await q.waitForTimeout(300); await q.still(); tops.push(await inEditor()); }
    check('[scroll] a file that begins with a comment: at the top of 预览 its first line is on top in 分栏 too, and when the preview is scrolled back there', tops[0] === 1 && tops[1] > 40 && tops[2] === 1, tops);
    await q.context().close();
    const p = await open(b, 'preview', text);
    await p.mouse.click(900, 400);
    await p.keyboard.press(TO_END);
    await p.waitForTimeout(900);
    const end = await placeOf(p);
    await p.keyboard.press('Home');
    await p.waitForTimeout(900);
    const top = await placeOf(p);
    check('[scroll] 预览, the text pressed first: ⌘↓, once, goes to the very end; Home back to the top', end.left <= 2 && end.down > 5000 && top.down === 0, { end, top });
    await p.keyboard.press('End');
    await p.waitForTimeout(400);
    await p.mouse.wheel(0, -300);
    await p.waitForTimeout(1200);
    const wheel = await placeOf(p);
    check('[scroll]    … End, and the wheel right after it: the pane stays where the wheel took it', wheel.left > 250 && wheel.left < 350, wheel);
    for (let i = 0; i < 12; i++) { await p.keyboard.down('ArrowUp'); await p.waitForTimeout(35); }
    await p.keyboard.up('ArrowUp');
    await p.waitForTimeout(400);
    const held = await placeOf(p);
    check('[scroll]    … ↑ held down scrolls on', wheel.down - held.down > 300, { wheel, held });
    for (const ms of [150, 300, 500]) {
      await p.evaluate(([t, n]) => window.__mdr.loadText(t, n), [text, `home-${ms}.md`]);   // (nothing below is drawn yet)
      await p.still();
      await p.waitForTimeout(700);
      await p.keyboard.press('End');
      await p.waitForTimeout(ms);
      await p.keyboard.press('Home');
      await p.waitForTimeout(1200);
      const home = await placeOf(p);
      check(`[scroll]    … End, and ${ms} ms later Home: the pane is at the top`, home.down === 0, home);
    }
    for (const [how, act] of [
      ['an entry of 目录 clicked', () => p.locator('.mdr-toc__item').nth(40).click()],
      ['the text made larger', async () => { await p.evaluate(() => window.__mdr.app.preview.scrollToLine(500)); await p.still(); await p.waitForTimeout(700); await p.menu('view.fontLarger'); }],
    ]) {
      await p.evaluate(([t, n]) => window.__mdr.loadText(t, n), [text, `home-${how}.md`]);
      await p.still();
      await p.waitForTimeout(700);
      await act();
      await p.waitForTimeout(200);
      const from = await placeOf(p);
      await p.keyboard.press('Home');
      await p.waitForTimeout(1200);
      const home = await placeOf(p);
      check(`[scroll]    … ${how}, and 200 ms later Home: the pane is at the top`, from.down > 3000 && home.down === 0, { from, home });
    }
    await p.context().close();
    // Behind a press in the text Tab goes on from there. (A pane that had been lent the focus would send it to its first link.)
    const t = await open(b, 'preview', Array.from({ length: 30 }, (_, i) => `## Part ${i}\n\nWords of part ${i}.\n\n[link ${i}](#part-0)\n\n- [ ] task ${i}a\n- [ ] task ${i}b\n`).join('\n'));
    for (const [how, on, press] of [
      ['the text pressed', 'link 15', () => t.locator('.mdr-preview__body p', { hasText: 'Words of part 15.' }).click()],
      ['a task ticked', 'task 15a', () => t.locator('.mdr-preview__body li', { hasText: 'task 15b' }).locator('input').click()],
    ]) {
      await t.evaluate(() => window.__mdr.app.preview.scrollToLine(9 * 15 - 8));
      await t.still();
      await t.waitForTimeout(700);
      await press();
      await t.still();
      const from = (await placeOf(t)).down;
      await t.keyboard.press('ArrowDown', { delay: 60 });
      await t.waitForTimeout(400);
      const keyed = (await placeOf(t)).down;
      await t.keyboard.press('Tab');
      await t.waitForTimeout(400);
      const got = { on: await t.evaluate(() => (document.activeElement.closest('li') ?? document.activeElement).textContent.trim()), key: keyed - from, tab: (await placeOf(t)).down - keyed };
      check(`[scroll] 预览, ${how}, ↓ and then Tab: the focus is on the next one there, and Tab moves nothing`, got.on === on && got.key > 20 && got.tab === 0, got);
    }
    await t.context().close();
    // … and the keys scroll on when what was pressed is no longer drawn, or when something else was pressed that is hidden now.
    // (The preview is drawn in chunks of 256 blocks: the press is in the first one, the place read on to in the second.)
    const to = async (p, line) => { await p.evaluate((l) => window.__mdr.app.preview.scrollToLine(l), line); await p.still(); await p.waitForTimeout(700); };
    const away = async (p, n) => { for (let i = 0; i < n; i++) { await p.keyboard.press(`${MOD}+/`); await p.waitForTimeout(500); } };
    for (const [how, act] of [
      ['read on far from it, 编辑, 分栏 and back', async (p) => { await to(p, 640); await away(p, 3); }],
      ['分栏, its divider moved, and back', async (p) => { await away(p, 2); const g = await p.locator('.mdr-gutter').boundingBox(); await p.mouse.move(g.x + g.width / 2, 400); await p.mouse.down(); await p.mouse.move(g.x + 80, 400, { steps: 4 }); await p.mouse.up(); await away(p, 1); }],
    ]) {
      const p = await open(b, 'preview', text);
      await to(p, 440);
      await p.mouse.click(700, 400);
      await act(p);
      await p.still();
      await p.waitForTimeout(700);
      const moved = [];
      for (const key of ['Space', 'ArrowDown', 'PageUp']) {
        const was = await placeOf(p);
        await p.keyboard.press(key, { delay: 60 });
        await p.waitForTimeout(450);
        moved.push((await placeOf(p)).down - was.down);
      }
      check(`[scroll] 预览, the text pressed, ${how}: 空格, ↓ and PageUp scroll`, moved[0] > 400 && moved[1] > 20 && moved[2] < -400, moved);
      await p.context().close();
    }
    const m = await open(b, 'split', text);
    for (const [key, there] of [['Home', (q) => q.down === 0], ['End', (q) => q.left <= 2]]) {
      await m.menu('view.mode.split');
      await m.evaluate(() => window.__mdr.app.editor.scrollToLine(500));
      await m.still();
      await m.menu('view.mode.preview');
      await m.waitForTimeout(100);
      await m.keyboard.press(key);
      await m.waitForTimeout(1200);
      const q = await placeOf(m);
      check(`[scroll] 分栏 → 预览, and at once ${key}: the pane is at the ${key === 'Home' ? 'top' : 'very end'}`, there(q), q);
    }
    await m.context().close();
    for (const [how, act] of [
      ['⌘↓ in the editor', async (q) => { await q.mouse.click(400, 300); await q.keyboard.press(TO_END); }],
      ['the editor\'s scrollbar taken to the end', (q) => q.evaluate(() => { const d = window.__mdr.app.editor.view.scrollDOM; d.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); d.scrollTop = 1e7; })],
      ['End in the preview', async (q) => { await q.mouse.click(1000, 400); await q.keyboard.press('End'); }],
    ]) {
      const q = await open(b, 'split', doc('First'));
      await act(q);
      await q.waitForTimeout(1200);
      const to = await placeOf(q);
      check(`[scroll] 分栏, ${how}: both panes are at the end of the text`, to.editorLeft < 20 && to.editor > 1100 && to.left < 600 && (how.startsWith('End') ? to.left <= 2 : Math.abs(to.preview - to.editor) <= 1), to);
      await q.context().close();
    }
    const e = await open(b, 'edit', 'start\n');
    await dropOn(e, 'a.md', text);
    await e.waitForTimeout(300);
    await wheelDown(e, 400);
    await e.evaluate(() => window.__mdr.app.editor.focus());
    await dropOn(e, 'b.md', doc('Other'));
    await e.waitForFunction(() => window.__mdr.app.getText().startsWith('Other'), null, { polling: 'raf' });
    await e.keyboard.press(TO_END);
    await e.waitForTimeout(500);
    const kept = await placeOf(e);
    check('[scroll] 编辑, another file opened and at once ⌘↓: the editor stays at its end', kept.text === 'Other' && kept.editorLeft < 20 && kept.editor > 600, kept);
    await e.context().close();
  },

  async tags(b) {
    // Shown as they are written, all of them; then the names that SVG has and HTML does not, which show nothing.
    const shown = ['title', 'script', 'style', 'iframe', 'textarea', 'template', 'xmp', 'plaintext', 'video', 'svg', 'dialog', 'progress', 'details', 'rp', 'frameset'];
    const unknown = ['path', 'text', 'symbol', 'desc', 'metadata'];
    const all = [...shown, ...unknown];
    const text = [
      ...all.map((x, i) => `- item ${i} has <${x}> in it, and end${i}`), '',
      ...all.flatMap((x, i) => [`Paragraph with <${x}> in it, and stop${i}`, '']),
      '| a | b |', '|---|---|', ...all.map((x, i) => `| <${x}> cell${i} | next${i} |`), '',
      '<video src="none.mp4" controls>', '', 'Behind the video.', '',
    ].join('\n');
    const p = await open(b, 'preview', text);
    const read = (q) => q.evaluate(() => document.querySelector('.mdr-preview__body').innerText);
    const lost = (t) => all.flatMap((x, i) => [`end${i}`, `stop${i}`, `cell${i}`, `next${i}`].filter((w) => !new RegExp(`${w}(?!\\d)`).test(t)).map((w) => `<${x}> ${w}`));
    await p.evaluate(() => window.__mdr.app.preview.mountAll());
    const view = await read(p);
    check(`[tags] ${all.length} tags written out in a list, in paragraphs and in a table: all the text after them is there`, !lost(view).length && view.includes('Behind the video.'), lost(view));
    const asWritten = (t) => shown.filter((x) => t.split(`<${x}>`).length !== 4);
    check('[tags]    … and the ones that would hide it are shown as they are written', !asWritten(view).length, asWritten(view));
    const exported = async () => {
      const download = p.waitForEvent('download');
      await p.evaluate(() => window.__mdr.app.registry.run('file.exportHtml'));
      const page = await p.context().newPage();
      await page.setContent(readFileSync(await (await download).path(), 'utf8'));
      return page;
    };
    const file = await exported();
    const out = await read(file);
    check('[tags]    … and an exported file has the same text', !lost(out).length && !asWritten(out).length && out.includes('Behind the video.'), [...lost(out), ...asWritten(out)]);
    await file.close();
    await p.evaluate(() => window.__mdr.loadText('one <title>two</title> <style>p { color: red }</style> <video><b>three</b></video> four\n\n<path><img src="none.png" onerror="window.__ran = true"><text onclick="window.__ran = true">five</text></path>\n', 'b.md'));
    await p.still();
    await p.evaluate(() => document.querySelectorAll('.mdr-preview__body *').forEach((e) => e.click?.()));
    const kept = await p.evaluate(() => ({ text: document.querySelector('.mdr-preview__body').innerText.replace(/\s+/g, ' ').trim(), ran: !!window.__ran, handlers: document.querySelectorAll('.mdr-preview__body [onerror], .mdr-preview__body [onclick]').length }));
    check('[tags] closed ones show nothing, as before, and what an unknown tag holds is cleaned as ever', kept.text === 'one four five' && !kept.ran && !kept.handlers, kept);

    // Chromium puts a copy of the chosen <option> into <selectedcontent> at every change of it; a form has its fields as properties.
    await p.evaluate(() => { window.__mdr.loadText('<card>\n<select>\n<button><selectedcontent></selectedcontent></button>\n<option><icon>*</icon> One</option>\n</select>\n</card>\n\nMiddle\n\n<form id=f><input name=nodeType><input name=firstChild form=f></form>\n\nBehind\n', 'g.md'); });
    const alive = await Promise.race([p.waitForTimeout(600).then(() => read(p)), new Promise((r) => setTimeout(() => r('no answer in 10 s'), 10_000))]);
    check('[tags]    … and a <select> or a <form> with unusual content does not stop the page', /Middle[^]*Behind/.test(alive), alive);
    if (!/Behind/.test(alive)) return;

    // <details> can be closed far below. Without a <summary> and an end it is a tag that somebody is writing.
    await p.evaluate(() => window.__mdr.loadText('Before.\n\n<details>\n\nAfter one.\n\n- After two\n\nAfter three.\n', 'd.md'));
    await p.still();
    const typed = [await read(p)];
    const page = await exported();
    typed.push(await read(page));
    check('[tags] <details> alone at the start of a line folds nothing away, in an exported file neither', typed.every((t) => ['Before', 'After one', 'After two', 'After three'].every((w) => t.includes(w))), typed);
    await page.close();
    await p.evaluate(() => window.__mdr.loadText('<details>\n<summary>Sum</summary>\n\nInside **it**.\n\n- Item\n\n</details>\n\n<details><summary>Open on</summary>\n\nTo the end.\n', 'e.md'));
    await p.still();
    const fold = [await read(p)];
    await p.click('.mdr-preview__body summary');
    await p.still();
    fold.push(await read(p));
    check('[tags]    … a real one is folded, and unfolds with a press', !/Inside|Item|To the end/.test(fold[0]) && /Sum[^]*Open on/.test(fold[0]) && /Inside it[^]*Item[^]*Open on$/.test(fold[1].trim()), fold);

    // HTML that other programs write, or that is written by hand: what is closed further on is no text, and nothing after it is lost.
    const raw = [
      '<div>\n<style scoped>\n    .dataframe tbody tr th {\n        vertical-align: top;\n    }\n\n    .dataframe thead th {\n        text-align: right;\n    }\n</style>\n<table border="1" class="dataframe">\n<tr><td>North</td></tr>\n</table>\n</div>',
      '<div id="chart">Chart</div>\n<script>\nlet a = 1;\n\ndraw(a);\n</script>',
      '<div>            <div id="plotly">Plot</div>            <script type="text/javascript">                draw({"x":[1]}).then(function(){\n\nif (a) {{\n    b();\n}}\n\n                        })            </script>        </div>',
      '<div><span>Map</span><iframe srcdoc="&lt;html&gt;\n    \n    &lt;p a=&quot;b&quot;&gt;\n    \n&lt;/html&gt;" style="width:100%"></iframe></div>',
      '<div>\n<script>\nw(\'<script src="none.js"><\\/script>\');\n\nb();\n</script>\n<!-- old\n\nolder -->\nWords 0\n</div>', '<iframe src="none.html">\n\n</iframe>',
      '<!-- replace the <iframe with a link -->', 'Words 1', '<p>Words 2 <img src="none.png" alt="where the <script goes"></p>',
      "<script>window.jQuery || document.write('<script src=\"none.js\"><\\/script>')</script>", 'Words 3',
      '1. Step one\n\n   <video src="none.mp4" controls>\n\n   Then this', '- Step two <video src="none.mp4" controls>\n  - and that',
      '<svg>\n  <rect width="9" height="9"/>\n\n  <rect width="5" height="5"/>\n</svg>', 'An old <plaintext class="x" /> tag', 'The end',
    ];
    await p.evaluate((t) => window.__mdr.loadText(t, 'h.md'), `${raw.join('\n\n')}\n`);
    await p.still();
    const html = await exported();
    const both = (await Promise.all([p, html].map(read))).map((t) => t.replace(/\s+/g, ' ').trim());
    const rects = await html.evaluate(() => document.querySelectorAll('svg > rect').length);
    const words = 'North Chart Plot Map Words 0 Words 1 Words 2 Words 3 Step one Then this Step two and that An old <plaintext class="x" /> tag The end';
    check('[tags] a table, a chart and a map from a notebook, scripts, comments, a video in a list, a drawing: nothing of their code is shown, no text lost', both.every((t) => t === words) && rects === 2, { both, rects });
    await html.close();

    const heads = [['⚙\uFE0F Settings', '\uFE0F-settings'], ['हिन्दी', 'हिन्दी'], ['Read [the docs][d] first', 'read-the-docs-first'], ['Links', 'links'], ['max_tokens', 'max_tokens'], ['The `user_id` field', 'the-user_id-field'], ['`<Button>` and `Vec<T>`', 'button-and-vect'], ['The <title> tag', 'the-title-tag'], ['2 * 3 is not *six*', '2--3-is-not-six'], ['A `*` b', 'a--b']];
    await p.evaluate((t) => window.__mdr.loadText(t, 'c.md'), `${heads.map(([, a]) => `[to ${a}](#${a})`).join('\n\n')}\n\n[as others write it](#Links) [and](#-settings)\n\n<form><input name="getAttribute"></form>\n\n${heads.map(([h]) => `## ${h}\n\n${'text\n\n'.repeat(40)}`).join('')}[d]: https://a.test/\n`);
    await p.still();
    await p.evaluate(() => window.__mdr.app.preview.mountAll());
    const names = await p.evaluate(() => [[...document.querySelectorAll('.mdr-toc__item')].map((e) => e.textContent), [...document.querySelectorAll('.mdr-preview__body h2')].map((e) => e.textContent)]);
    check('[tags] the outline has the headings as they are drawn: `code`, snake_case, <title>, a lone *', names[0].length === heads.length && JSON.stringify(names[0]) === JSON.stringify(names[1]), names);
    const missed = [];
    for (const [, a] of heads) {
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
      await p.still();
      await p.locator(`.mdr-preview__body a[href="#${encodeURI(a)}"]`).click();
      await p.still();
      const at = await p.evaluate((n) => Math.round([...document.querySelectorAll('.mdr-preview__body h2')][n].getBoundingClientRect().top - window.__mdr.app.preview.el.getBoundingClientRect().top), heads.findIndex((h) => h[1] === a));
      if (at < -5 || at > 700 || (await placeOf(p)).down === 0) missed.push([a, at]);
    }
    check('[tags]    … and a link to each of them, with the anchor that GitHub gives it, goes there', !missed.length, missed);
    const saved = await exported();
    const dead = await saved.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map((a) => decodeURIComponent(a.hash.slice(1))).filter((id) => !document.getElementById(id)));
    check('[tags]    … in an exported file too', !dead.length, dead);
    await saved.close();
    // A heading that stands right below something, and lines of dashes that make none.
    const wait = 'text\n\n'.repeat(40);
    await p.evaluate((t) => window.__mdr.loadText(t, 'g.md'), `\nMy project\n==========\n\n[c](#below-a-comment) [i](#behind-an-item) [y](#under-the-yaml)\n\n${wait}<!-- toc -->\n## Below a comment\n\n${wait}1. ${F}bash\n   npm i\n   ${F}\n\n## Behind an item\n\n${wait}Settings:\n${F}yaml\n---\na: 1\n---\n${F}\n\nUnder the yaml\n---\n\n${wait}`);
    await p.still();
    await p.evaluate(() => window.__mdr.app.preview.mountAll());
    const below = await p.evaluate(() => [[...document.querySelectorAll('.mdr-toc__item')].map((e) => e.textContent), [...document.querySelectorAll('.mdr-preview__body :is(h1, h2)')].map((e) => e.textContent)]);
    const off = [];
    for (const h of ['below-a-comment', 'behind-an-item', 'under-the-yaml']) {
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
      await p.still();
      await p.locator(`.mdr-preview__body a[href="#${h}"]`).click();
      await p.still();
      const at = await p.evaluate((s) => Math.round([...document.querySelectorAll('.mdr-preview__body h2')].find((e) => e.textContent.toLowerCase().replaceAll(' ', '-') === s).getBoundingClientRect().top - window.__mdr.app.preview.el.getBoundingClientRect().top), h);
      if (at < -5 || at > 120) off.push([h, at]);
    }
    check('[tags] so it has one right below a comment, behind code in a list or after an empty first line, and no line of a code block', JSON.stringify(below) === JSON.stringify(Array(2).fill(['My project', 'Below a comment', 'Behind an item', 'Under the yaml'])) && !off.length, [below, off]);
    await p.evaluate(() => window.__mdr.loadText(`[a](#my-place) [b](#in-p) [c](#top)\n\n${'text\n\n'.repeat(60)}<a name="my-place"></a>\n\nHere A\n\n${'text\n\n'.repeat(60)}<p id="in-p">Here B</p>\n\n${'text\n\n'.repeat(60)}[c again](#top)\n`, 'f.md'));
    await p.still();
    const went = [];
    for (const [link, place] of [['a', 'Here A'], ['b', 'Here B']]) {
      await p.evaluate(() => { window.__mdr.app.preview.el.scrollTop = 0; });
      await p.still();
      await p.locator('.mdr-preview__body a', { hasText: new RegExp(`^${link}$`) }).click();
      await p.still();
      went.push(await p.evaluate((t) => { const e = [...document.querySelectorAll('.mdr-preview__body p')].find((x) => x.textContent === t); return e ? Math.round(e.getBoundingClientRect().top - window.__mdr.app.preview.el.getBoundingClientRect().top) : null; }, place));
    }
    await p.evaluate(() => { const { el } = window.__mdr.app.preview; el.scrollTop = el.scrollHeight; });
    await p.still();
    const low = (await placeOf(p)).down;
    await p.locator('.mdr-preview__body a', { hasText: 'c again' }).click();
    await p.still();
    check('[tags] a link to a place that the document names itself, <a name="…"> or id="…", goes there, and #top to the top', went.every((y) => y !== null && y > -5 && y < 120) && low > 1000 && (await placeOf(p)).down === 0, { went, low, top: (await placeOf(p)).down });
    await p.context().close();
  },

  async code(b) {
    const { q, ime, start, keys, seen } = await typing(b);
    // Code typed right behind the marker of an item: Enter goes to the item's text, so the code stays in it, and its end too.
    const whole = (s, code) => s.code.join('|') === code && s.blocks === 1 && s.heads.join() === 'Settings' && s.tables === 1;
    const wrong = [];
    for (const [first, column, fence, lang = 'bash'] of [
      [['- '], 2, F], [['* '], 2, '~~~'], [['+ '], 2, F], [['1. '], 3, '~~~'], [['10) '], 4, F], [['- a', 'Enter', 'Tab'], 4, F], [['1. a', 'Enter', 'Backspace', '   1. '], 6, '~~~'],
      [['1. '], 3, '~~~', 'swift'],   // (CodeMirror would indent the lines of its code from column 0)
    ]) {
      await start(rest);
      await keys(...first, `${fence}${lang}`);
      if (lang !== 'bash') await q.waitForTimeout(600);   // (its highlighter is loaded now)
      await keys('Enter', '# b', 'Enter', 'npm i', 'Enter', fence);
      const s = await seen(), [head, ...lines] = s.source.split('\n').slice(first.length > 1 ? 1 : 0);
      if (!whole(s, '# b\nnpm i') || !head.endsWith(`${fence}${lang}`) || JSON.stringify(lines) !== JSON.stringify(['# b', 'npm i', fence].map((l) => ' '.repeat(column) + l))) wrong.push([first.join(' '), s]);
    }
    check('[code] a code block typed right behind the marker of an item, or of an item in an item: Enter goes to the text of the item, so the code and its end stay in it, and what follows stays what it is', !wrong.length, wrong);
    await start(rest);
    await keys(`- ${F}bash`, 'Enter');
    const once = (await seen()).source;
    await keys('a', 'Enter', `${MOD}+z`, `${MOD}+z`, `${MOD}+z`);
    const undone = (await seen()).source;
    check('[code]    … each Enter is one step to undo', once === `- ${F}bash\n  ` && undone === `- ${F}bash`, [once, undone]);
    await start(rest);
    await keys(`- ${F}bash`, 'Enter');
    await ime.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
    for (const type of ['rawKeyDown', 'keyUp']) await ime.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    const composing = (await seen()).source;
    await ime.send('Input.insertText', { text: '你' });
    await keys('Enter');
    const composed = (await seen()).source;
    check('[code]    … an Enter that an input method takes adds no line, the next one does', composing === `- ${F}bash\n  ni` && composed === `- ${F}bash\n  你\n  `, [composing, composed]);
    await start(rest);
    await keys('- a', 'Enter', 'b', 'Enter', 'Enter', '1. c', 'Enter', 'd', 'Enter', 'Enter', '- [ ] e', 'Enter', 'f', 'Enter', 'Enter', '> g', 'Enter', 'h', 'Enter', 'Enter', 'Enter', F, 'Enter', '  i', 'Enter', 'j');
    const others = (await seen()).source;
    check('[code]    … lists, tasks, quotes and code in no list go on as before', others === `- a\n- b\n1. c\n2. d\n- [ ] e\n- [ ] f\n> g\n> h\n\n${F}\n  i\n  j`, others);

    // The same for a fence on a line of its own in an item, in languages that count their indent from column 0, and in a quote.
    const left = [];
    for (const [first, begin, lang, fence = F] of [
      [['1. a', 'Enter', 'Backspace', '   '], '   ', 'ruby'], [['1. a', 'Enter', 'Backspace', '   '], '   ', 'swift', '~~~'], [['- a', 'Enter', 'Backspace', '  '], '  ', 'lua'],
      [['> '], '> ', 'bash'], [['> '], '> ', 'ruby'], [['> - '], '>   ', 'bash'], [['> 1. '], '>    ', 'swift', '~~~'], [['- > '], '  > ', 'bash'],
    ]) {
      await start(rest);
      await keys(...first, `${fence}${lang}`);
      if (lang !== 'bash') await q.waitForTimeout(600);
      await keys('Enter', 'a = 1', 'Enter', 'Enter', 'b = 2', 'Enter', fence);
      const s = await seen(), lines = s.source.split('\n').slice(first.length > 1 ? 2 : 1);
      const code = await q.evaluate(() => [...document.querySelectorAll('.mdr-preview__body :is(li, blockquote) pre code')].map((e) => e.textContent.trimEnd()));
      if (code.join('|') !== 'a = 1\n\nb = 2' || s.blocks !== 1 || s.heads.join() !== 'Settings' || s.tables !== 1 || JSON.stringify(lines.map((l) => l.trimEnd())) !== JSON.stringify(['a = 1', '', 'b = 2', fence].map((l) => (begin + l).trimEnd()))) left.push([first.join(' ') + lang, s]);
    }
    check('[code] code whose fence stands on a line of its own in an item, and code in a quote: every line that Enter begins stays in there, an empty one too', !left.length, left);
    await start(rest);
    await keys(`> ${F}bash`, 'Enter');
    await ime.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
    for (const type of ['rawKeyDown', 'keyUp']) await ime.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    const quoted = [(await seen()).source];
    await ime.send('Input.insertText', { text: '你' });
    await keys('Enter');
    quoted.push((await seen()).source);
    await keys(`${MOD}+z`);
    quoted.push((await seen()).source);
    check('[code]    … with an input method, and in one step to undo', JSON.stringify(quoted) === JSON.stringify([`> ${F}bash\n> ni`, `> ${F}bash\n> 你\n> `, `> ${F}bash\n> 你`]), quoted);

    // A text in which it stands only as far in as the outer item (up to 0.3.3 Enter indented it so): that ends the inner item, but
    // not the list.
    const short = [];
    for (const how of ['opened', 'pasted']) {
      const text = `- a\n  - ${F}bash\n  # b\n  npm i\n  ${F}`;
      await start(how === 'opened' ? text + rest : rest);
      if (how === 'pasted') await q.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, text);
      const s = await seen();
      if (s.source !== text || s.heads.join() !== 'b,Settings' || s.blocks !== 2 || s.tables !== 1) short.push([how, s]);
    }
    check('[code]    … code that stands less far in, opened or pasted: the heading and the table below it stay what they are', !short.length, short);
    await q.context().close();
  },

  async lists(b) {
    const { q, ime, start, keys, seen } = await typing(b);
    // Tab and Shift-Tab on numbered items. A list can begin right below a text only with 1; with another number it is a part of that text.
    /** The numbered items as the preview counts them: "1 a, 1.1 b". */
    const numbered = async () => {
      await q.still();
      return q.evaluate(() => [...document.querySelectorAll('.mdr-preview__body ol > li')].map((li) => {
        const at = [];
        for (let e = li; e; e = e.parentElement.closest('li')) at.unshift(e.parentElement.start + [...e.parentElement.children].indexOf(e));
        return `${at.join('.')} ${li.innerText.trim().split('\n')[0]}`;
      }).join(', '));
    };
    await start(rest);
    await keys('1. a', 'Enter', 'Tab', 'b', 'Enter', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Shift+Tab', 'e', 'Enter', 'Shift+Tab', 'f', 'Enter', 'g');
    const outline = [(await seen()).source, await numbered()];
    check('[lists] a numbered list typed with Tab and ⇧Tab: each list in it begins with 1 and goes on counting, in the text as in the preview', outline[0] === '1. a\n   1. b\n   2. c\n      1. d\n   3. e\n2. f\n3. g' && outline[1] === '1 a, 1.1 b, 1.2 c, 1.2.1 d, 1.3 e, 2 f, 3 g', outline);
    const ten = '8. a\n9. b\n10. c\n    - x\n11. d', moved = [];
    await start(ten + rest);
    for (const list of [['ArrowDown', 'Tab'], [`${MOD}+z`], ['Shift+ArrowDown', 'Shift+ArrowDown', 'Tab'], ['Shift+Tab'], [`${MOD}+z`]]) {
      await keys(...list);
      moved.push([(await seen()).source, await numbered()]);
    }
    for (const [text, ...list] of [
      ['1. a\n   1. b\n   2. c\n2. d', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+Tab'],   // (from the end of the first line: "a" cannot go out)
      [ten, 'ArrowDown', 'Home', 'Tab', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'x'],   // (in front of the marker, and still there behind the Tab)
    ]) {
      await start(text + rest);
      await keys(...list);
      moved.push([(await seen()).source, await numbered()]);
    }
    const flat = ['1. a\n2. b\n3. c\n4. d', '1 a, 2 b, 3 c, 4 d'], front = ['8. a\n   1. xb\n9. c\n   - x\n10. d', '8 a, 8.1 xb, 9 c, 10 d'];
    const one = ['8. a\n   1. b\n9. c\n   - x\n10. d', '8 a, 8.1 b, 9 c, 10 d'], two = ['8. a\n   1. b\n   2. c\n      - x\n9. d', '8 a, 8.1 b, 8.2 c, 9 d'], none = [ten, '8 a, 9 b, 10 c, 11 d'];
    check('[lists]    … those behind it are numbered anew, what is in them moves with a number that gets shorter or longer, several go together, and each key is one step to undo', JSON.stringify(moved) === JSON.stringify([one, none, two, none, two, flat, front]), moved);

    // On bullets and tasks. (Up to 0.3.3 the third level stood too far in, and the fourth was a part of its text.)
    /** Every item as the preview shows it, with its level, and the paragraphs that are in none: "1 a, 2 b, – c". */
    const levels = async () => {
      await q.still();
      return q.evaluate(() => [...document.querySelectorAll('.mdr-preview__body :is(li, p:not(li p))')].map((e) => {
        let n = 0;
        for (let li = e.closest('li'); li; li = li.parentElement.closest('li')) n++;
        return `${n || '–'} ${e.innerText.trim().split('\n')[0]}`;
      }).join(', '));
    };
    const deep = [];
    for (const [mark, quote = ''] of [['- '], ['* '], ['- [ ] '], ['- ', '> ']]) {
      await start(rest);
      await keys(`${quote}${mark}a`, 'Enter', 'Tab', 'b', 'Enter', 'Tab', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Tab', 'e', 'Enter', 'Shift+Tab', 'f', 'Enter', 'Shift+Tab', 'Shift+Tab', 'g', 'Enter', 'Shift+Tab', 'h');
      const source = ['a', '  b', '    c', '      d', '        e', '      f', '  g', 'h'].map((l) => quote + l.replace(/(?=\w)/, mark)).join('\n');
      const got = [(await seen()).source, await levels()];
      if (got[0] !== source || got[1] !== '1 a, 2 b, 3 c, 4 d, 5 e, 4 f, 2 g, 1 h') deep.push(got);
    }
    check('[lists] bullets and tasks typed with Tab and ⇧Tab, in a quote too: each key is one level, the fourth and the fifth too, in the text as in the preview', !deep.length, deep);
    const kinds = [];
    for (const [text, ...list] of [
      ['', '1. a', 'Enter', 'Backspace', '- ', 'Tab', 'b', 'Enter', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Enter', 'Enter', 'e'],   // (below a number, moved in before it has a text)
      ['- a\n- b\n- c\n  - d\n- e', 'ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Tab'],
      ['- a\n- b\n- c\n  - d\n- e', 'ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Tab', 'Shift+Tab', `${MOD}+z`],
      ['- a\n- b\n- c\n  - d\n- e', 'ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Tab', 'Shift+Tab', `${MOD}+z`, `${MOD}+z`],
    ]) {
      await start(text + rest);
      await keys(...list);
      kinds.push([(await seen()).source, await levels()]);
    }
    const inside = ['- a\n  - b\n  - c\n    - d\n- e', '1 a, 2 b, 2 c, 3 d, 1 e'];
    check('[lists]    … a bullet goes to the text of a numbered item, several go together, and each key is one step to undo', JSON.stringify(kinds) === JSON.stringify([['1. a\n   - b\n   - c\n     - d\n2. e', '1 a, 2 b, 2 c, 3 d, 1 e'], inside, inside, ['- a\n- b\n- c\n  - d\n- e', '1 a, 1 b, 1 c, 2 d, 1 e']]), kinds);
    // Between numbered items: `2. c` right below `- b` is an item in the preview, not a part of that text.
    const between = '1. a\n   - b\n2. c\n   - d\n3. e\n   - f', there = [];
    await start(between + rest);
    await keys('ArrowDown');
    for (const key of ['Shift+Tab', 'Tab']) {
      await keys(key);
      there.push((await seen()).source, await levels());
    }
    check('[lists]    … a bullet goes out between numbered items and in again, and what these hold stays where it is', JSON.stringify(there) === JSON.stringify(['1. a\n- b\n2. c\n   - d\n3. e\n   - f', '1 a, 1 b, 1 c, 2 d, 1 e, 2 f', between, '1 a, 2 b, 1 c, 2 d, 1 e, 2 f']), there);
    await start(rest);
    await keys('- a', 'Enter', 'Tab');
    const written = [];
    for (const [letters, word, taken, ...then] of [['bi', '比', 'Enter', 'Enter', 'Tab'], ['ci', '词', 'Tab', 'Enter', 'Tab'], ['di', '第', 'Enter', 'Shift+Tab', 'Enter', 'Enter']]) {
      await ime.send('Input.imeSetComposition', { text: letters, selectionStart: 2, selectionEnd: 2 });
      for (const type of ['rawKeyDown', 'keyUp']) await ime.send('Input.dispatchKeyEvent', { type, key: taken, code: taken, windowsVirtualKeyCode: 229 });
      written.push((await seen()).source.split('\n').pop());
      await ime.send('Input.insertText', { text: word });
      await keys(...then);
    }
    written.push((await seen()).source);
    check('[lists]    … with an input method: a Tab or an Enter that it takes moves nothing, the next one does', JSON.stringify(written) === JSON.stringify(['  - bi', '    - ci', '      - di', '- a\n  - 比\n    - 词\n    - 第\n  - ']), written);
    // Enter on an empty item. (Up to 0.3.3 it put an empty line above the second one of a list first.)
    const ends = [];
    for (const [mark, quote = ''] of [['- '], ['1. '], ['- [ ] '], ['- ', '> ']]) {
      await start(rest);
      await keys(`${quote}${mark}a`, 'Enter', 'Enter');
      const got = [(await seen()).source];
      await keys(`${MOD}+z`);
      got.push((await seen()).source);
      await keys('Enter', 'Enter', 'b');
      got.push((await seen()).source, await levels());
      if (JSON.stringify(got) !== JSON.stringify([`${quote}${mark}a\n${quote}`, `${quote}${mark}a\n${quote}${mark.replace('1', '2')}`, `${quote}${mark}a\n${quote.trim()}\n${quote}b`, '1 a, – b'])) ends.push(got);
    }
    await start(rest);
    await keys('- a', 'Enter', 'Tab', 'b', 'Enter', 'Tab', 'c', 'Enter', 'Enter', 'd', 'Enter', 'Enter', 'e', 'Enter', 'Enter', 'Enter', 'f');
    ends.push((await seen()).source, await levels());
    await start(rest);
    await keys('1. [ ] a', 'Enter', '[ ] ', 'Enter', 'Enter', 'b');
    ends.push((await seen()).source);
    await start(rest);
    await keys('Todo:', 'Enter', '1. [ ] ', 'Enter', 'b');
    ends.push((await seen()).source);
    await start('- a\n\t- b\n\t\t- c' + rest);
    await keys('ArrowDown', 'ArrowDown', 'End', 'Enter', 'Enter', 'd', 'Enter', 'Enter', 'e');
    ends.push((await seen()).source, await levels());
    check('[lists] Enter on an empty item leaves its list at once, the second one of a bulleted, numbered or task list and in a quote too; in an item it goes on in the outer list, by one level with tabs too', JSON.stringify(ends) === JSON.stringify(['- a\n  - b\n    - c\n  - d\n- e\n\nf', '1 a, 2 b, 3 c, 2 d, 1 e, – f', '1. [ ] a\n\nb', 'Todo:\nb', '- a\n\t- b\n\t\t- c\n\t- d\n- e', '1 a, 2 b, 3 c, 2 d, 1 e']), ends);
    // In the middle of a numbered list in an item: what is behind it is in the next item then, right below a text, so it begins with 1.
    const middle = [];
    await start('1. a\n   1. b\n   2. c\n2. d' + rest);
    await keys('ArrowDown', 'End', 'Enter', 'Enter', 'x');
    middle.push((await seen()).source, await levels());
    await start(rest);
    await keys('1. a', 'Enter', 'Backspace', '- ', 'Tab', 'Enter', 'b');   // (right below a text)
    middle.push((await seen()).source, await levels());
    check('[lists]    … in the middle of a numbered list too, and right below a text of another kind of item', JSON.stringify(middle) === JSON.stringify(['1. a\n   1. b\n2. x\n   1. c\n3. d', '1 a, 2 b, 1 x, 2 c, 1 d', '1. a\n2. b', '1 a, 1 b']), middle);
    // What only looks like an empty item, or like an item at all; and an Enter that does not leave one.
    const wide = String.fromCharCode(0x3000).repeat(2), kept = [];
    for (const [text, ...list] of [
      ['', '- born in', 'Enter', 'Backspace', '1999.', 'Enter', 'x'],
      ['', '- born in', 'Enter', 'Backspace', '  1999. ', 'Enter', 'x'],
      ['1. a\n   1. b\n   2. c\n   3. d\n2. e', 'ArrowDown', 'End', 'Enter', `Shift+${MOD}+x`, 'Enter'],   // (the box of the command stands behind the cursor)
      [`1. a\n${wide}- x\n2. b\n3. c`, 'ArrowDown', 'ArrowDown', 'Tab'],
    ]) {
      await start(text + rest);
      await keys(...list);
      kept.push((await seen()).source);
    }
    check('[lists]    … but a number that ends a sentence stays, and so do the numbers behind an item that is not left; a line of a text that begins with full-width spaces is no item', JSON.stringify(kept) === JSON.stringify(['- born in\n1999.\n  x', '- born in\n  1999.\n  x', '1. a\n   1. b\n   2.\n   3. [ ] \n   4. c\n   5. d\n2. e', `1. a\n${wide}- x\n   1. b\n2. c`]), kept);
    await q.context().close();
  },

  async menu(b) {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}`).join('\n\n') + '\n';
    const state = (p) => p.evaluate(() => { const a = window.__mdr.app; return { mode: a.layout.getMode(), palette: !!document.querySelector('.mdr-palette__input')?.offsetParent, question: !!document.querySelector('.mdr-dialog'), editor: a.editor.hasFocus(), text: a.getText() }; });
    for (const to of ['edit', 'split']) {
      const p = await open(b, 'preview', text);
      await p.keyboard.press(`Shift+${MOD}+p`);
      const before = await state(p);
      await p.menu(`view.mode.${to}`);
      await p.still();
      const after = await state(p);
      check(`[menu] the palette open, ${to === 'edit' ? '编辑' : '分栏'} in the menu: the palette closes, the editor has the keyboard`, before.palette && after.mode === to && !after.palette && after.editor && after.text === text, { before: before.palette, ...after, text: after.text === text });
      await p.context().close();
    }
    // The mode that is on already, with the focus in the preview or on a button before.
    const q = await open(b, 'split', text);
    for (const [where, press] of [['the preview', () => q.mouse.click(1000, 400)], ['a button', () => q.focus('.mdr-toolbar__btn')]]) {
      await press();
      await q.menu('view.palette');
      const before = await state(q);
      await q.menu('view.mode.split');
      await q.waitForTimeout(100);
      await q.keyboard.type('k');
      const after = await state(q);
      check(`[menu] the palette open in 分栏 from ${where}, 分栏 in the menu: the palette closes, what is typed goes into the text`, before.palette && !before.editor && !after.palette && after.editor && after.text.length === before.text.length + 1, { before: before.palette, palette: after.palette, editor: after.editor });
    }
    await q.context().close();
    const p = await open(b, 'split', text);
    await p.click('.cm-content');
    await p.keyboard.type('zz');
    await p.menu('file.new');                                 // 新建 asks about the change
    await p.waitForSelector('.mdr-dialog');
    const asked = await state(p);
    for (const id of ['view.mode.edit', 'view.mode.preview', 'view.palette', 'edit.bold', 'edit.undo']) await p.menu(id);
    await p.waitForTimeout(300);
    const after = await state(p);
    check('[menu] a question open: a mode, 命令面板, 加粗 and 撤销 in the menu do nothing', asked.question && JSON.stringify(after) === JSON.stringify(asked), { asked, after });
    await p.keyboard.press('Escape');
    await p.keyboard.type('y');
    const back = await state(p);
    check('[menu]    … and after 取消 the editor has the keyboard again', !back.question && back.mode === 'split' && back.text.length === asked.text.length + 1, back);
    await p.context().close();
  },
};

const wanted = process.argv.slice(2);
const b = await chromium.launch();
try {
  await Promise.all(Object.entries(parts).filter(([n]) => !wanted.length || wanted.includes(n)).map(([n, run]) => run(b).catch((e) => check(`[${n}] ran to its end`, false, e.message.split('\n')[0]))));
} finally {
  await b.close();
  stop();
}
console.log(`limits-033: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
