// bench/verify/deploy-gap.mjs — the page opened while a new version of the site is being put out (CONTRACT §12.15), in Chromium.
//
// Two versions of the built page stand behind one address, as in the seconds of a deployment: dist/ and a copy of it in which the
// files index.html, the app and the worker name have other names. Each answers like Cloudflare: its own files under the rules of
// its own _headers, and index.html with status 200 for a name it does not have.
//   one     each file missing once, for a year (the rule for all of /assets/* of 0.2.1 to 0.3.3) and with the rules of this build
//   page    an old index.html whose files are gone, all of them or only the preview's; with a text, the page stays
//   begun   typed, or a file dropped, just when the page is being loaded anew: it stays
//   leave   the visitor goes to another, slow site while the page is about to be loaded anew; comes back; presses Stop
//   mixed   every request answered by the one or the other version, for some seconds
//   gone    a file that never comes: a few tries, then a message with a button; without storage, one try
//   later   a file that is missing once the page runs: the page stays
//   node bench/verify/deploy-gap.mjs [part …]      needs a build (npm run build)
//   MDR_DIST=<folder> node …                       another build; one without the guard (0.3.3) fails most of it
// About a minute.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.resolve(process.env.MDR_DIST ?? path.join(ROOT, 'dist'));
if (!existsSync(DIST + '/index.html')) { console.log(`FAIL no build in ${DIST}: npm run build`); process.exit(2); }
const PARTS = process.argv.slice(2);
const wants = (part) => PARTS.length === 0 || PARTS.includes(part);

let ok = 0, bad = 0;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Waits until `f()` holds, `ms` at most. */
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) if (await Promise.resolve().then(f).catch(() => false)) return true; return false; };
const check = (name, cond, got) => { cond ? ok++ : bad++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` — ${JSON.stringify(got)}`}`); };

// ---- the other version
const assets = readdirSync(DIST + '/assets');
const page = readFileSync(DIST + '/index.html', 'utf8');
const fileOf = (re) => { const f = assets.filter((n) => re.test(n)); if (f.length !== 1) throw new Error(`${re}: ${f}`); return f[0]; };
const FILES = {
  script: path.basename(/<script type="module"[^>]* src="([^"]+)"/.exec(page)[1]),
  preload: path.basename(/<link rel="modulepreload"[^>]* href="([^"]+)"/.exec(page)[1]),
  style: path.basename(/<link rel="stylesheet"[^>]* href="([^"]+)"/.exec(page)[1]),
  worker: fileOf(/^render\.worker-/),
};
const tmp = mkdtempSync(path.join(tmpdir(), 'mdr-deploy-gap-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
const OTHER = path.join(tmp, 'other');
cpSync(DIST, OTHER, { recursive: true });
{
  const hashes = [...Object.values(FILES), fileOf(/^katex-/), fileOf(/^inlineEdit-/)].map((n) => /-([\w-]{8})\.\w+$/.exec(n)[1]);
  const other = (s) => hashes.reduce((t, h) => t.replaceAll(h, [...h].reverse().join('')), s);
  for (const dir of [OTHER, OTHER + '/assets']) {
    for (const n of readdirSync(dir)) {
      const f = path.join(dir, n);
      if (!statSync(f).isFile()) continue;
      if (/\.(js|css|html)$|^_headers$/.test(n)) writeFileSync(f, other(readFileSync(f, 'utf8')));
      if (other(n) !== n) renameSync(f, path.join(dir, other(n)));
    }
  }
}

// ---- the site
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };
const rulesOf = (text) => {
  const rules = [];
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('/')) rules.push({ re: new RegExp('^' + line.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('*', '.*') + '$'), headers: {} });
    else { const i = line.indexOf(':'); rules.at(-1).headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
  }
  return rules;
};
const YEAR = '/assets/*\n\tCache-Control: public, max-age=31536000, immutable\n';
/** `pick(path, n)`: who answers the n-th request for a path: 'new' (dist/), 'old' (the other version) or 'drop' (the line breaks).
 *  `year`: both versions with the one rule of 0.2.1 to 0.3.3. */
async function site(pick, year = false) {
  const versions = { new: DIST, old: OTHER };
  const rules = Object.fromEntries(Object.entries(versions).map(([k, d]) => [k, rulesOf(year ? YEAR : existsSync(d + '/_headers') ? readFileSync(d + '/_headers', 'utf8') : '')]));
  const asked = {};
  const it = { pick, asked, pages: 0, slow: () => 0 };
  const server = createServer(async (q, r) => {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    const n = asked[p] = (asked[p] ?? 0) + 1;
    const doc = q.headers['sec-fetch-dest'] === 'document';       // (the app asks for the page as well, to see whether it is outdated)
    if (doc) it.pages++;
    if (it.slow(p, doc)) await sleep(it.slow(p, doc));
    const who = it.pick(p, n);
    if (who === 'drop') { q.socket.destroy(); return; }
    const dir = versions[who];
    const own = dir + (p === '/' ? '/index.html' : p);
    const file = p !== '/_headers' && existsSync(own) && statSync(own).isFile() ? own : dir + '/index.html';
    const body = readFileSync(file);
    const headers = { 'content-type': TYPE[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate', etag: `"${createHash('md5').update(body).digest('hex')}"` };
    for (const rule of rules[who]) if (rule.re.test(p)) Object.assign(headers, rule.headers);
    if (q.headers['if-none-match'] === headers.etag) { r.writeHead(304, headers); r.end(); return; }
    r.writeHead(200, headers);
    r.end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  it.url = `http://localhost:${server.address().port}/`;
  it.close = () => { server.closeAllConnections(); server.close(); };
  return it;
}

const browser = await chromium.launch();
const visit = async (s, init, b = browser) => {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  await p.goto(s.url, { waitUntil: 'commit' });
  return p;
};
/** What the visitor has after at most `ms`: the editor, the style and the preview, or what is missing. */
const state = async (p, ms = 12_000, typeAfter = 0) => {
  const end = Date.now() + ms;
  let got = '';
  for (; Date.now() < end; await sleep(60)) {
    try {
      got = await p.evaluate(() => {
        if (!document.querySelector('.cm-content')) return 'blank';
        if (!getComputedStyle(document.documentElement).getPropertyValue('--mdr-font-size')) return 'no style';
        return document.querySelector('.mdr-preview__body h1') ? 'works' : 'no preview';
      });
      if (got === 'works') return got;
      // Typed once the page has stood still for a moment: a text keeps the app from loading an outdated page anew.
      if (got === 'no preview' && await p.evaluate((ms) => performance.now() > ms && !window.typed && (window.typed = true), typeAfter)) {
        await p.click('.cm-content', { timeout: 1000 });
        await p.keyboard.type('# a');
      }
    } catch { /* the page is just being loaded anew */ }
  }
  return got;
};
/** The pauses of half a minute, passed quickly: the page's own clock runs 20 times as fast. And what the app has said, since its
 *  messages go away after a while. */
const FAST = () => {
  const real = window.setTimeout;
  window.setTimeout = (f, ms, ...a) => real(f, (ms ?? 0) / 20, ...a);
  window.said = [];
  new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n.classList?.contains('mdr-toast')) window.said.push(n.textContent); })
    .observe(document, { childList: true, subtree: true });
};
const NOT_LOADED = '预览没有加载出来';
const saysSo = (p) => p.waitForFunction((t) => window.said.some((x) => x.includes(t)), NOT_LOADED, { timeout: 20_000 }).then(() => p.evaluate(() => window.said), () => p.evaluate(() => window.said));
const box = (p) => p.locator('body > div[role="alert"], body > div[role="status"]').filter({ hasText: '网页没有加载完整' });
const shut = async (p, s) => { await p.context().close(); s.close(); };
const at = (name) => '/assets/' + name;

// ---- one: each file missing once
if (wants('one')) {
  const cases = Object.entries(FILES).flatMap(([what, name]) => [[what, name, true], [what, name, false]]);
  await Promise.all(cases.map(async ([what, name, year]) => {
    const s = await site((p, n) => (p === at(name) && n === 1 ? 'old' : 'new'), year);
    const p = await visit(s);
    const got = await state(p);
    check(`${what} missing once${year ? ', to be kept for a year' : ''}: the page works by itself (${s.pages} loads)`, got === 'works' && s.pages <= 2, { got, pages: s.pages });
    const q = await p.context().newPage();
    await q.goto(s.url);
    const again = await state(q);
    check(`${what}: and so does the next tab`, again === 'works', again);
    await shut(p, s);
  }));
  // All of them at once, and the line that breaks.
  const s = await site((p, n) => (p.startsWith('/assets/') && n === 1 ? 'old' : 'new'), true);
  const p = await visit(s);
  check('every file missing once: the page works by itself', await state(p) === 'works', s.asked);
  await shut(p, s);
  const d = await site((x, n) => (x === at(FILES.script) && n <= 2 ? 'drop' : 'new'));
  const q = await visit(d);
  check('the line breaks at the script: the page works by itself', await state(q) === 'works', d.asked);
  await shut(q, d);
}

// ---- page: an old page whose files are gone
if (wants('page')) {
  for (const year of [true, false]) {
    const s = await site((p, n) => (p === '/' && n === 1 ? 'old' : 'new'), year);
    const p = await visit(s);
    const got = await state(p);
    check(`an old page whose files are gone${year ? ', their answers to be kept for a year' : ''}: the new page comes (${s.pages} loads)`, got === 'works' && s.pages === 2, { got, pages: s.pages });
    await shut(p, s);
  }
}

if (wants('page')) {
  // The deployment ends between the app and the preview's file: only the new page has a preview.
  const ends = () => { let over = false; return (p) => { over ||= p.includes('render.worker'); return over ? 'new' : 'old'; }; };
  const s = await site(ends());
  const p = await visit(s);
  const got = await state(p, 12_000, 3000);
  check(`an old page whose preview is gone: the new page comes (${s.pages} loads)`, got === 'works' && s.pages === 2, { got, pages: s.pages });
  await shut(p, s);
  // The same with a text in the editor: the preview's file is 2 s on its way.
  const t = await site(ends());
  t.slow = (x) => (x.includes('render.worker') ? 2000 : 0);
  const q = await visit(t, FAST);
  await q.locator('.cm-content').click();
  await q.keyboard.type('# my text');
  await q.locator('.mdr-toast', { hasText: NOT_LOADED }).waitFor({ timeout: 8000 }).catch(() => {});
  await sleep(1500);                                        // half a minute for the page
  const has = { pages: t.pages, toasts: await q.locator('.mdr-toast').allTextContents(), text: await q.locator('.cm-content').innerText() };
  check('the same with a text in the editor: the page stays, says that it needs a reload, and goes on saying so', has.pages === 1 && has.toasts.length === 1 && has.toasts[0].includes(NOT_LOADED) && has.text.includes('my text'), has);
  // (not after a deployment, but when the way to the site was at fault)
  t.pick = () => 'old';
  t.slow = () => 0;
  await q.locator('.mdr-preview__body h1').waitFor({ timeout: 10_000 }).catch(() => {});
  const then = { h1: await q.locator('.mdr-preview__body h1').allTextContents(), toasts: await q.locator('.mdr-toast').allTextContents() };
  check('until there is a preview after all', then.h1.join() === 'my text' && then.toasts.length === 0, then);
  await shut(q, t);
}

if (wants('page')) {
  // A page that stays outdated however often it is loaded anew (a proxy that keeps it): not round and round.
  let app = 0;
  const s = await site((p, n) => { if (p === '/') return app++ % 2 ? 'new' : 'old'; return p.includes('render.worker') ? 'new' : 'old'; });
  const p = await visit(s, FAST);
  await until(() => s.pages >= 7, 30_000);
  const said = await saysSo(p);
  const pages = s.pages;
  await sleep(1500);
  check('a page that stays outdated: 6 tries, then it says so', said.length === 1 && said[0].includes(NOT_LOADED) && pages === 7 && s.pages === 7, { said, pages, now: s.pages });
  await shut(p, s);
}

// ---- begun: while the page is being loaded anew
if (wants('begun')) {
  // (by the page itself: while it is being loaded anew, Chrome holds back what a test asks it to run)
  const drops = () => addEventListener('beforeunload', () => setTimeout(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['# from the file'], 'notes.md', { type: 'text/markdown' }));
    for (const t of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(t, { dataTransfer, bubbles: true, cancelable: true }));
  }, 300));
  const text = (p) => p.locator('.cm-content').innerText().then((t) => t.trim(), () => '');
  await Promise.all([
    ...[['typed', '# my line'], ['a file is dropped', '# from the file']].map(async ([what, want]) => {
      // An outdated page without a preview; its second load takes 1.5 s to be answered.
      let over = false;
      const s = await site((p) => { over ||= p.includes('render.worker'); return over ? 'new' : 'old'; });
      s.slow = (p, doc) => (doc && s.pages === 2 ? 1500 : 0);
      const p = await visit(s, what === 'typed' ? undefined : drops);
      await until(() => s.pages === 2, 8000);
      if (what === 'typed') await sleep(300).then(() => p.keyboard.type(want, { delay: 60 }));
      await sleep(3500);
      const got = { text: await text(p), pages: s.pages, toasts: await p.locator('.mdr-toast').allTextContents() };
      check(`${what} while an outdated page is being loaded anew: it stays, with what was begun, and says what is the matter`, got.text === want && got.pages === 2 && got.toasts.join().includes(NOT_LOADED), got);
      await shut(p, s);
    }),
    (async () => {
      // The style alone is missing: the app runs without it. Typed in the pause of 2 s after the third load.
      let gone = true;
      const s = await site((p) => (p === at(FILES.style) && gone ? 'old' : 'new'));
      const p = await visit(s);
      let asked = 0;
      p.on('dialog', (d) => { asked++; void d.accept().catch(() => {}); });
      await until(() => s.pages === 3, 10_000);
      await p.locator('.cm-content').waitFor({ timeout: 5000 }).catch(() => {});
      await sleep(300);
      await p.keyboard.type('# my line');
      await until(async () => (await box(p).textContent({ timeout: 100 })).includes('请保存后重新加载'), 8000);
      const got = { text: await text(p), pages: s.pages, asked, box: await box(p).allTextContents(), top: (await box(p).boundingBox({ timeout: 100 }).catch(() => null))?.y };
      check('typed in a page without its style: it stays, unasked, and says what to do, at its foot', got.text === '# my line' && got.pages === 3 && asked === 0 && got.box.join().includes('请保存后重新加载') && got.top > 600, got);
      gone = false;
      await box(p).getByRole('button', { name: '重新加载' }).click({ timeout: 2000 }).catch(() => {});
      await until(() => s.pages === 4, 5000);
      check('its button loads the page, which asks first', await until(async () => (await state(p, 200)) !== 'no style' && s.pages === 4 && asked === 1, 8000), { pages: s.pages, asked });
      await shut(p, s);
    })(),
  ]);
}

// ---- leave: on the way to another page
if (wants('leave')) {
  const s = await site((p) => (p === at(FILES.script) ? 'old' : 'new'));
  const other = createServer((q, r) => setTimeout(() => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>another site</title>'); }, 2500));
  await new Promise((done) => other.listen(0, '127.0.0.1', done));
  const p = await visit(s);
  await until(() => s.pages >= 3, 15_000);                  // the third load: the next one is 2 s away
  await sleep(300);
  await p.evaluate((u) => { location.href = u; }, `http://localhost:${other.address().port}/`).catch(() => {});
  const there = await until(async () => await p.title() === 'another site', 15_000);
  check('on the way to another, slow site: the visitor gets there', there && s.pages === 3, { title: await p.title(), pages: s.pages });
  await shut(p, s);
  // The last message, then another site and back again: the browser shows the page as it was left (Playwright's small Chromium
  // cannot do that).
  const kept = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  const t = await site((x) => (x === at(FILES.script) ? 'old' : 'new'));
  const q = await visit(t, () => {
    if (location.hostname !== 'localhost') return;
    if (!sessionStorage.getItem('kept')) sessionStorage.setItem('mdr.loadTries', '6 ' + Date.now());
    addEventListener('pageshow', (e) => sessionStorage.setItem('kept', (sessionStorage.getItem('kept') ?? '') + (e.persisted ? 'back ' : 'new ')));
  }, kept);
  await q.locator('div[role="alert"]').waitFor({ timeout: 8000 }).catch(() => {});
  const last = await box(q).count();
  await q.goto(`http://127.0.0.1:${other.address().port}/`);
  t.pick = () => 'new';
  await q.goBack({ waitUntil: 'commit' }).catch(() => {});
  const back = { last, got: await state(q), shown: await q.evaluate(() => sessionStorage.getItem('kept')), pages: t.pages };
  check('back from another site to the last message: the page loads', back.last === 1 && back.got === 'works' && back.shown === 'new back new ' && back.pages === 2, back);
  await shut(q, t);
  await kept.close();
  other.closeAllConnections();
  other.close();
  // Stop, while the page is being loaded anew.
  const u = await site((x) => (x === at(FILES.script) ? 'old' : 'new'));
  u.slow = (x, doc) => (doc && u.pages === 3 ? 6000 : 0);
  const r = await visit(u);
  await until(() => u.pages === 3, 8000);
  await sleep(300);
  await (await r.context().newCDPSession(r)).send('Page.stopLoading');
  u.pick = () => 'new';
  await box(r).getByRole('button', { name: '重新加载' }).click({ timeout: 5000 }).catch(() => {});
  const stopped = { got: await state(r, 5000), pages: u.pages };
  check('Stop while the page is being loaded anew: the button loads it', stopped.got === 'works' && stopped.pages === 4, stopped);
  await shut(r, u);
}

// ---- mixed: some seconds of both versions
if (wants('mixed')) {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const year of [true, false]) {
    const runs = await Promise.all(Array.from({ length: 10 }, async (_, i) => {
      let first = 0;
      const s = await site(() => { first ||= Date.now(); return Date.now() - first < 1000 + 400 * i && rnd() < 0.5 ? 'old' : 'new'; }, year);
      const p = await visit(s);
      const got = await state(p, 40_000, 6000);
      const out = { got, pages: s.pages };
      await shut(p, s);
      return out;
    }));
    check(`old and new mixed for 1 to 5 s${year ? ', kept for a year' : ''}: 10 of 10 visits end well (loads ${runs.map((r) => r.pages).join(' ')})`, runs.every((r) => r.got === 'works'), runs);
  }
}

// ---- gone: a file that never comes
if (wants('gone')) {
  await Promise.all([
    (async () => {
      const s = await site((p) => (p === at(FILES.script) ? 'old' : 'new'));
      const p = await visit(s, FAST);
      await p.locator('div[role="alert"]').waitFor({ timeout: 20_000 }).catch(() => {});
      const pages = s.pages;
      check('a file that never comes: 6 tries, then a message', await box(p).count() === 1 && pages === 7, { pages, box: await box(p).count() });
      await sleep(1500);
      check('and no more tries by itself', s.pages === pages, [pages, s.pages]);
      await p.reload();
      await sleep(700);
      check('reloaded by hand: the message at once', await box(p).count() === 1 && s.pages === pages + 1, { pages, now: s.pages });
      s.pick = () => 'new';
      await box(p).getByRole('button', { name: '重新加载' }).click({ timeout: 2000 }).catch(() => {});
      const got = await state(p);
      check('the button loads the page when the file is there', got === 'works' && s.pages === pages + 2, { got, pages, now: s.pages });
      await shut(p, s);
    })(),
    (async () => {
      const s = await site((p) => (p === at(FILES.script) ? 'old' : 'new'));
      const p = await visit(s, () => { Object.defineProperty(window, 'sessionStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }); });
      await p.locator('div[role="alert"]').waitFor({ timeout: 8000 }).catch(() => {});
      await sleep(1200);
      check('without storage: one try, then the message', s.pages === 2 && await box(p).count() === 1, { pages: s.pages, box: await box(p).count() });
      await shut(p, s);
    })(),
    (async () => {
      // The preview's file: the app runs, says so in the end and goes on asking.
      let gone = true;
      const s = await site((p) => (p === at(FILES.worker) && gone ? 'old' : 'new'));
      const p = await visit(s, FAST);
      await p.locator('.cm-content').click({ timeout: 5000 }).catch(() => {});
      await p.keyboard.type('# kept text');
      const said = await saysSo(p);
      check('the preview\'s file never comes: the app says so, once, and nothing of a crash', said.length === 1 && said[0].includes(NOT_LOADED), said);
      gone = false;
      await p.locator('.mdr-preview__body h1').waitFor({ timeout: 10_000 }).catch(() => {});
      check('when it comes after all: the preview shows what was typed meanwhile', await p.locator('.mdr-preview__body h1').allTextContents().then((t) => t.join() === 'kept text') && s.pages === 1, { pages: s.pages });
      await shut(p, s);
    })(),
  ]);
}

// ---- later: a file that is missing once the page runs
if (wants('later')) {
  const lazy = assets.find((n) => /^sql-/.test(n)) ?? assets.find((n) => /^dist-/.test(n));
  const s = await site((p) => (p.startsWith('/assets/') && !Object.values(FILES).includes(path.basename(p)) ? 'drop' : 'new'));
  const p = await visit(s);
  check('the page works', await state(p) === 'works');
  await p.evaluate((u) => { const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = u; document.head.append(l); return import(u).catch(() => {}); }, at(lazy));
  await p.keyboard.type('\n\n```js\nlet a = 1\n```\n');
  await sleep(1500);
  const text = await p.locator('.cm-content').innerText();
  check('a file missing later on: no reload, no message, the text is there', s.pages === 1 && await box(p).count() === 0 && text.includes('let a = 1'), { pages: s.pages, text });
  await shut(p, s);
}

await browser.close();
console.log(`${ok} of ${ok + bad} ok`);
process.exit(bad ? 1 : 0);
