// bench/electron/limits-033.mjs — CONTRACT §12.14 on the desktop, with the built page and the shipped defaults:
//   gb18030  a file with four-byte GB18030 characters: opened, typed into (one more such character and a €), saved with
//            ⌘S: the bytes on disk are the old ones and the new ones; the hint: a Big5 and an EUC-JP file say what they
//            probably are
//   menu     the palette open: 分栏 chosen in the native menu closes it, and the editor has the keyboard (up to 0.3.2 the
//            palette stayed open, and what was typed for it went into the document); 预览 leaves it open, with the
//            keyboard; 标题 1 closes it and is applied; a question open: 加粗, 撤销, 编辑 and 命令面板 do nothing
//   drop     an image, a folder named like a Markdown file and two Markdown files dropped together: the first Markdown
//            file opens
//   open     预览 and 编辑: a file the shell opens over another begins at its start; 重新载入, after another program changed
//            the file, goes on at the line being read
//   scroll   分栏: ⌘↓ in the editor of a file just opened takes both panes to its end; 预览: 空格, PageDown, ↓ and End scroll a
//            file just opened, with nothing pressed in it
//   copy     a selection over blocks that are not mounted: the Markdown source at once, then the page's second copy with
//            everything there. The system clipboard is NOT touched: the copy event is synthetic (a DataTransfer of its
//            own) and document.execCommand is a stand-in; whether Chromium would allow the real one is asked with
//            queryCommandEnabled, right after a click and without one for 7 s
//   MDR_APP_DIR=<unpacked app: package.json, electron/, dist/> MDR_V2_TMP=<scratch> node bench/electron/limits-033.mjs [case …]
import * as L from './v2-shell-lib.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const { sleep, check } = L;
L.watchdog(Number(process.env.MDR_TIMEOUT_MS || 170000), 'limits-033');
const ONLY = process.argv.slice(2);
// Python's codecs: macOS iconv has no GB18030 for characters above U+FFFF
const iconv = (text, to) => execFileSync('python3', ['-I', '-c', 'import sys; sys.stdout.buffer.write(sys.stdin.buffer.read().decode("utf-8").encode(sys.argv[1]))', to], { input: text });
const until = async (fn, ms = 8000) => { const d = Date.now() + ms; while (Date.now() < d) { const v = await fn().catch(() => null); if (v) return v; await sleep(80); } return null; };
const text = (p) => p.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map((l) => l.textContent).join('\n'));
const toasts = (p) => p.evaluate(() => [...document.querySelectorAll('.mdr-toast')].map((t) => t.textContent.trim()));
const open = async (app, p, file, want) => { await L.emitOpen(app, file); return until(async () => (await text(p)).includes(want)); };

const CASES = {
  async gb18030(app, page) {
    const file = path.join(L.TMP, 'four.md');
    const four = String.fromCodePoint(0x20000), other = String.fromCodePoint(0x3400);
    const before = iconv(`# 汉字${four}\r\n\r\n正文里有一个少见的字${other}，还有别的字。\r\n`, 'GB18030');
    fs.writeFileSync(file, before);
    check('[gb18030] the file shows its text', !!(await open(app, page, file, four)) && (await text(page)).includes(other), JSON.stringify((await text(page)).slice(0, 60)));
    await page.evaluate(() => document.querySelector('.cm-content').focus());
    await page.keyboard.press('Meta+End');
    const typed = `再加一个${String.fromCodePoint(0x20001)}，要 5 €`;
    await page.keyboard.insertText(typed);
    await page.keyboard.press('Meta+s');
    const want = Buffer.concat([before, iconv(typed, 'GB18030')]);
    const saved = await until(async () => fs.readFileSync(file).equals(want), 6000);
    check('[gb18030] saved with ⌘S: the old bytes, then the new ones', !!saved, `${fs.readFileSync(file).toString('hex').slice(-60)} want ${want.toString('hex').slice(-60)}; toasts ${JSON.stringify(await toasts(page))}`);
    const PROSE = {
      BIG5: '這個工具可以把目前的文件整理成清楚的章節，並且依照內容自動產生目錄。使用者只要開啟檔案，就能夠看到完整的結果，不需要另外安裝其他程式，也不必擔心格式會跑掉。如果有問題，請先檢查設定，再重新載入一次。',
      'EUC-JP': 'このツールは、いま開いている文書を読みやすい章に整理して、内容から目次を自動で作ります。ファイルを開くだけで結果をすべて見ることができ、ほかのプログラムを入れる必要はありません。うまく動かないときは、まず設定を確かめてから、もう一度読み込んでください。',
    };
    for (const [enc, prose] of Object.entries(PROSE)) {
      const f = path.join(L.TMP, `${enc}.md`), bytes = iconv(prose, enc);
      fs.writeFileSync(f, bytes);
      await L.emitOpen(app, f);
      const hint = await until(async () => (await toasts(page)).find((t) => t.toUpperCase().includes(`可能是 ${enc}`)), 6000);
      check(`[gb18030] a file in ${enc}: the hint names it, the file is not changed`, !!hint && fs.readFileSync(f).equals(bytes), JSON.stringify(await toasts(page)));
    }
  },
  async menu(app, page) {
    const file = path.join(L.TMP, 'menu.md');
    fs.writeFileSync(file, 'first line\n\nsecond line\n');
    await open(app, page, file, 'second line');
    const state = () => page.evaluate(() => {
      const shows = (s) => !!document.querySelector(s)?.offsetWidth;
      return { mode: shows('.cm-editor') ? shows('.mdr-preview') ? 'split' : 'edit' : 'preview', palette: shows('.mdr-palette__input'), question: shows('.mdr-dialog__btn'), at: document.activeElement?.closest('.cm-editor') ? 'editor' : document.activeElement?.className ?? '' };
    });
    const palette = async () => { await page.keyboard.press('Meta+Shift+p'); await until(async () => (await state()).palette); await sleep(200); };
    await L.menuClick(app, 'view.mode.edit');
    await page.evaluate(() => document.querySelector('.cm-content').focus());
    await palette();
    await L.menuClick(app, 'view.mode.split');
    await sleep(400);
    const s = await state();
    check('[menu] the palette open, 分栏 from the native menu: it closes, the mode is 分栏, the editor has the keyboard, the document is as it was',
      s.mode === 'split' && !s.palette && s.at === 'editor' && (await text(page)) === 'first line\n\nsecond line\n', JSON.stringify({ ...s, text: await text(page) }));
    await palette();
    await L.menuClick(app, 'edit.heading1');
    await sleep(500);
    const h = await state();
    check('[menu] 标题 1 from the menu closes the palette and is applied where the caret was', !h.palette && h.at === 'editor' && (await text(page)) === '# first line\n\nsecond line\n', JSON.stringify({ ...h, text: await text(page) }));
    await palette();
    await L.menuClick(app, 'view.mode.preview');
    await sleep(400);
    const v = await state();
    await page.keyboard.type('zz');
    const q = await page.evaluate(() => document.querySelector('.mdr-palette__input')?.value);
    check('[menu] 预览 from the menu leaves the palette open, with the keyboard', v.mode === 'preview' && v.palette && v.at.includes('mdr-palette__input') && q === 'zz', JSON.stringify({ ...v, q }));
    await page.keyboard.press('Escape');
    await L.menuClick(app, 'view.mode.split');
    await L.menuClick(app, 'file.new');
    const asked = await until(async () => (await state()).question && state(), 4000);
    for (const id of ['edit.bold', 'edit.undo', 'view.mode.edit', 'view.palette']) await L.menuClick(app, id);
    await sleep(400);
    const d = await state();
    check('[menu] a question open: 加粗, 撤销, 编辑 and 命令面板 from the menu do nothing', !!asked && JSON.stringify(d) === JSON.stringify(asked) && (await text(page)) === '# first line\n\nsecond line\n', JSON.stringify({ asked, d, text: await text(page) }));
    await page.keyboard.press('Escape');
  },
  async drop(app, page) {
    const f = (n, t) => { const x = path.join(L.TMP, n); fs.writeFileSync(x, t); return x; };
    const folder = path.join(L.TMP, 'folder.md');
    fs.mkdirSync(folder, { recursive: true });
    const files = [f('pic.png', Buffer.from('89504e470d0a1a0a', 'hex')), folder, f('one.md', '# dropped one\n'), f('two.md', '# dropped two\n')];
    const cdp = await page.context().newCDPSession(page);
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 400, data });
    const ok = await until(async () => (await text(page)).includes('dropped one'), 5000);
    check('[drop] a picture, a folder named folder.md and two Markdown files: the first Markdown file opens', !!ok, JSON.stringify([await text(page), await toasts(page)]));
  },
  async open(app, page) {
    const doc = (name) => Array.from({ length: 400 }, (_, i) => `${name} ${i}. ${'several words that make this line rather long in the pane. '.repeat(i % 7)}`).join('\n\n') + '\n';
    const a = path.join(L.TMP, 'long-a.md'), b = path.join(L.TMP, 'long-b.md');
    fs.writeFileSync(a, doc('First'));
    fs.writeFileSync(b, doc('Other'));
    const opened = (file) => until(async () => (await page.title()).endsWith(path.basename(file)));
    /** The paragraph on the top edge of the pane that shows. */
    const top = () => page.evaluate(() => {
      const pane = [...document.querySelectorAll('.mdr-preview, .cm-scroller')].find((x) => x.offsetWidth), edge = pane.getBoundingClientRect().top + 4;
      const line = [...pane.querySelectorAll('.mdr-preview__body p, .cm-line')].find((x) => x.textContent && x.getBoundingClientRect().bottom > edge);
      return line?.textContent.split('.')[0];
    });
    const still = async () => { for (let last = null, n = 0, i = 0; n < 5 && i < 60; i++) { const t = await top(); n = t === last ? n + 1 : 0; last = t; await sleep(80); } return top(); };
    const down = async () => { await page.mouse.move(500, 400); for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 500); await sleep(16); } return still(); };
    await L.emitOpen(app, a);
    await opened(a);
    for (const mode of ['preview', 'edit']) {
      await L.menuClick(app, `view.mode.${mode}`);
      await still();
      const read = await down();
      await L.emitOpen(app, b);
      await opened(b);
      const other = await still();
      check(`[open] ${mode === 'edit' ? '编辑' : '预览'}: another file begins at its start`, Number(read.split(' ')[1]) > 40 && other === 'Other 0', JSON.stringify({ read, other }));
      await L.emitOpen(app, a);
      await opened(a);
      await still();
    }
    const read = await down();
    const at = await page.evaluate(() => { const edge = document.querySelector('.cm-scroller').getBoundingClientRect().top, r = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent && x.getBoundingClientRect().top > edge + 60).getBoundingClientRect(); return { x: r.left + 100, y: r.top + 8 }; });
    await page.mouse.click(at.x, at.y);
    await page.keyboard.type('zz');
    fs.writeFileSync(a, `${doc('First')}\nchanged by another program\n`);
    fs.utimesSync(a, new Date(), new Date(Date.now() + 5000));
    await page.keyboard.press('Meta+s');
    const again = page.locator('.mdr-toast button', { hasText: '重新载入' });
    await again.waitFor({ timeout: 5000 });
    const before = await still();
    await again.click();
    await until(async () => !(await page.title()).startsWith('●') && !(await again.count()));
    const after = await still();
    check('[open] 编辑: 重新载入 goes on at the line being read', before === read && after === read && !(await page.title()).startsWith('●'), JSON.stringify({ read, before, after, title: await page.title(), toasts: await toasts(page) }));
  },
  async scroll(app, page) {
    const doc = (name) => Array.from({ length: 600 }, (_, i) => `${name} ${i}. ${'several words that make this line rather long in the pane. '.repeat(i % 7)}`).join('\n\n') + '\n';
    const fresh = async (mode, name) => {
      const file = path.join(L.TMP, `${name}.md`);
      fs.writeFileSync(file, doc(name));
      await L.menuClick(app, `view.mode.${mode}`);
      await L.emitOpen(app, file);
      await until(async () => (await page.title()).endsWith(`${name}.md`) && (await page.evaluate((n) => document.querySelector('.mdr-preview__body p')?.textContent.startsWith(`${n} 0.`), name)));
      await sleep(500);
    };
    await fresh('split', 'Both');
    await page.keyboard.press('Meta+ArrowDown');
    await sleep(1200);
    const last = await page.evaluate(() => Object.fromEntries([['editor', '.cm-scroller', '.cm-line'], ['preview', '.mdr-preview', '.mdr-preview__body p']].map(([n, pane, line]) => {
      const box = document.querySelector(pane).getBoundingClientRect(), l = [...document.querySelectorAll(line)].find((x) => x.textContent.startsWith('Both 599.'))?.getBoundingClientRect();
      return [n, l ? Math.round(box.bottom - l.top) : null];   // px above the pane's bottom edge
    })));
    check('[scroll] 分栏, a file just opened, ⌘↓: the last paragraph is on screen in both panes', last.editor > 10 && last.preview > 10, JSON.stringify(last));
    await fresh('preview', 'Keys');
    const at = [];
    for (const key of ['Space', 'PageDown', 'ArrowDown', 'End']) {
      await page.keyboard.press(key);
      await sleep(key === 'End' ? 1200 : 450);
      at.push(await page.evaluate(() => { const e = document.querySelector('.mdr-preview'); return { top: Math.round(e.scrollTop), left: Math.round(e.scrollHeight - e.clientHeight - e.scrollTop), focus: document.activeElement.tagName }; }));
    }
    check('[scroll] 预览, a file just opened, nothing pressed in it: 空格, PageDown and ↓ scroll, End goes to the very end', at[0].top > 200 && at[1].top > at[0].top + 200 && at[2].top > at[1].top + 20 && at[3].left <= 2 && at[3].top > 5000, JSON.stringify(at));
  },
  async copy(app, page) {
    const file = path.join(L.TMP, 'long.md');
    const N = 1500;
    const src = Array.from({ length: N }, (_, i) => `Para ${i + 1} with a **few** words.`).join('\n\n');
    fs.writeFileSync(file, `${src}\n`);
    await open(app, page, file, 'Para 1 with');
    await L.menuClick(app, 'view.mode.preview');
    await until(() => page.evaluate(() => [...document.querySelectorAll('.mdr-preview p')].some((x) => x.textContent.startsWith('Para 1 '))));
    await sleep(500);
    const allowed = () => page.evaluate(() => document.queryCommandEnabled('copy'));
    await page.evaluate(() => {
      window.__c = { copies: [], notes: [] };
      document.addEventListener('mdr:copy-note', (e) => window.__c.notes.push(e.detail));
      document.execCommand = (c) => {   // never the system clipboard
        const s = getSelection();
        window.__c.copies.push({ c, enabled: document.queryCommandEnabled('copy'), n: (s.toString().match(/Para \d+ /g) ?? []).length });
        return true;
      };
    });
    const p = await page.evaluate(() => { const r = [...document.querySelectorAll('.mdr-preview p')].map((x) => x.getBoundingClientRect()).find((x) => x.top > 80); return { x: r.left + 5, y: r.top + r.height / 2 }; });
    await page.mouse.click(p.x, p.y);
    const fire = () => page.evaluate(() => {
      const a = document.querySelector('.mdr-preview__body');
      getSelection().setBaseAndExtent(a, 0, a, a.childNodes.length);
      const dt = new DataTransfer();
      const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      a.dispatchEvent(e);
      return { prevented: e.defaultPrevented, text: dt.getData('text/plain') };
    });
    const first = await fire();
    const done = await until(() => page.evaluate(() => window.__c.notes.length > 1 && window.__c), 15000);
    check(`[copy] ${N} paragraphs selected: the source of all of them at once, then the second copy with every one there`,
      first.prevented && first.text === src && done?.copies.length === 1 && done.copies[0].n === N && done.notes.join(' ') === 'wait over', JSON.stringify({ prevented: first.prevented, len: first.text.length, want: src.length, done }));
    check('[copy] … and Chromium would allow it (after a click)', done?.copies[0]?.enabled === true, JSON.stringify(done?.copies));
    await sleep(7000);
    console.log(`INFO [copy] without a click or a key for 7 s: queryCommandEnabled('copy') = ${await allowed()} (the native menu's 拷贝 gives the page no user activation)`);
  },
};
let code = 0;
for (const [name, run] of Object.entries(CASES)) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  const ctx = await L.launch(name);
  try {
    await run(ctx.app, await L.firstReady(ctx.app));
    if (ctx.errors?.length) check(`[${name}] no page error`, false, ctx.errors.join(' | ').slice(0, 300));
  } catch (e) { check(`[${name}] threw`, false, String(e && e.stack || e).slice(0, 300)); code = 1; }
  await L.hardQuit(ctx);
}
const f = L.summary();
await L.cleanup();
process.exit(f || code ? 1 : 0);
