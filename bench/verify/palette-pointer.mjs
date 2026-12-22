// bench/verify/palette-pointer.mjs — the command palette and the pointer in real Chromium (CONTRACT §12.12): the
// highlight, Enter's target, follows the pointer only when it moves or the wheel scrolls the list under it. A pointer at
// rest where the palette opens, where letters filter the list or where ↑ ↓ scroll it chooses nothing, and no other entry
// is painted. Up to 0.3.1 the entry under it took the highlight each time (「di」 and Enter ran it, not the first match).
// Run: node bench/verify/palette-pointer.mjs   (its own `vite --port 5349 --strictPort`; it never stops a server it did
// not start: a taken port is an error. MDR_PORT overrides the port, never 5173 / 5199. MDR_BASE=<url> checks a page that
// is already served, a published build too. MDR_SHOTS=<dir> saves screenshots.)
import { chromium } from '@playwright/test';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.MDR_PORT) || 5349;
if (PORT === 5173 || PORT === 5199) throw new Error(`port ${PORT} belongs to someone else`);
const BASE = process.env.MDR_BASE || `http://localhost:${PORT}/`;
const SHOTS = process.env.MDR_SHOTS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
let passes = 0;
const check = (name, ok, detail = '') => {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
};

let server = null;
const stopServer = () => {
  if (!server) return;
  try { process.kill(-server.pid, 'SIGKILL'); } catch { /* gone */ }
  server = null;
};
process.on('exit', stopServer);
process.on('SIGINT', () => { stopServer(); process.exit(130); });
const killer = setTimeout(() => { console.log('FAIL  global timeout (2 min)'); stopServer(); process.exit(2); }, 2 * 60_000);

async function startServer() {
  let taken = '';
  try { taken = execSync(`lsof -ti tcp:${PORT} -sTCP:LISTEN`, { encoding: 'utf8' }).trim(); } catch { /* free */ }
  if (taken) throw new Error(`port ${PORT} is taken by another process; not touching it (set MDR_PORT)`);
  server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true, env: { ...process.env, BROWSER: 'none' } });
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(150)) {
    if (server.exitCode !== null) throw new Error('vite exited early');
    try { if ((await fetch(BASE)).ok) return; } catch { /* not yet */ }
  }
  throw new Error(`vite not up on :${PORT}`);
}

const TXT = 'Alpha line';
const POINT = { x: 640, y: 330 };   // over the list in a 1280 × 800 window, below its first entries

let browser = null;
async function main() {
  if (!process.env.MDR_BASE) await startServer();
  browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // The mouseovers that reach an entry: the one Chromium sends by itself when an entry comes to lie under the pointer.
  await page.addInitScript(() => {
    window.__over = 0;
    window.addEventListener('mouseover', (e) => { if (e.target.closest?.('.mdr-palette__item')) window.__over++; }, true);
  });
  // A dev server that has just started may reload the page once while it prepares the dependencies: start again then.
  for (let tries = 1; ; tries++) {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.click('.cm-content');
    await page.keyboard.insertText(TXT);
    await sleep(300);
    if (await page.evaluate((t) => document.querySelector('.cm-content')?.textContent === t, TXT).catch(() => false)) break;
    if (tries === 5) throw new Error('the page does not keep what is typed');
  }

  const read = () => page.evaluate((pt) => {
    const items = [...document.querySelectorAll('.mdr-palette__item')];
    const list = document.querySelector('.mdr-palette__list');
    const box = list.getBoundingClientRect();
    const active = items.findIndex((li) => li.classList.contains('is-active'));
    const r = items[active]?.getBoundingClientRect();
    return {
      open: !document.querySelector('.mdr-palette').hidden,
      count: items.length,
      active,
      title: items[active]?.querySelector('.mdr-palette__title').textContent ?? null,
      under: items.indexOf(document.elementFromPoint(pt.x, pt.y)?.closest('.mdr-palette__item')),
      painted: items.flatMap((li, i) => (getComputedStyle(li).backgroundColor === 'rgba(0, 0, 0, 0)' ? [] : [i])),
      shown: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
      top: list.scrollTop,
      over: window.__over,
    };
  }, POINT);
  const source = () => page.evaluate(() => [...document.querySelectorAll('.cm-content .cm-line')].map((l) => l.textContent).join('\n'));
  /** Does `act`; when that puts another entry under the pointer, waits for the mouseover Chromium sends then; and two frames. */
  const under = async (act) => {
    const there = ([pt, keep]) => {
      const li = document.elementFromPoint(pt.x, pt.y)?.closest('.mdr-palette__item') ?? null;
      if (keep) window.__li = li;
      return [window.__over, li !== null && li !== window.__li];
    };
    const [before] = await page.evaluate(there, [POINT, true]);
    await act();
    const [, other] = await page.evaluate(there, [POINT, false]);
    const came = other && await page.waitForFunction((n) => window.__over > n, before, { timeout: 3000 }).then(() => true, () => false);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return { ...(await read()), other, came };
  };
  const open = () => under(() => page.keyboard.press('Meta+Shift+p'));
  const close = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('.mdr-palette').hidden); };
  const undo = async () => { await page.keyboard.press('Meta+z'); await page.waitForFunction((t) => document.querySelector('.cm-content').textContent === t, TXT); };
  const shot = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };

  // The pointer rests where the list opens.
  await page.mouse.move(POINT.x, POINT.y);
  let s = await open();
  check('P1 the palette opens over a resting pointer: the first entry has the highlight, no other entry is painted', s.came && s.under > 0 && s.active === 0 && s.painted.join() === '0', s);
  await shot('P1-open');
  await page.keyboard.type('d');
  s = await under(() => page.keyboard.type('i'));
  const first = s.title;
  check('P2 「di」 filters the list under it: the first match has the highlight', s.under > 0 && s.active === 0 && s.painted.join() === '0', s);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.mdr-palette').hidden);
  let text = await source();
  check('P2 Enter runs that first match (加粗), not the entry under the pointer', first === '加粗' && text === `${TXT}****`, { first, text });
  await undo();

  // ↓ through the whole list, which scrolls under the pointer; then around the end.
  await open();
  const seen = [];
  for (let i = 1; i < s.count + 40; i++) {
    const to = await under(() => page.keyboard.press('ArrowDown'));
    seen.push(to);
    if (to.active === 0 || i === to.count) break;
  }
  const steps = seen.map((x) => x.active);
  const all = seen[0].count;
  check('P3 ↓ goes through the list one entry at a time and around its end, however it scrolls under the pointer', steps.join() === [...Array(all - 1).keys()].map((i) => i + 1).concat(0).join(), steps.join());
  check('P3 the list did scroll under it, and Chromium said so each time (else this shows nothing)', seen.some((x) => x.other) && seen.every((x) => x.other === x.came), seen.map((x) => [x.other, x.came]));
  check('P3 the highlighted entry always shows, and only it is painted', seen.every((x) => x.shown && x.painted.join() === String(x.active)) && Math.max(...seen.map((x) => x.top)) > 0, seen.find((x) => !x.shown || x.painted.join() !== String(x.active)));

  // The pointer moves by one pixel: its entry is the target, until the next letter.
  await page.keyboard.type('标');
  s = await under(() => page.keyboard.type('题'));
  check('P4 「标题」: the first match has the highlight', s.under > 0 && s.active === 0 && s.title === '标题 1', s);
  await page.mouse.move(POINT.x, POINT.y + 1);
  await page.waitForFunction(() => !document.querySelector('.mdr-palette__item').classList.contains('is-active'), null, { timeout: 1500 }).catch(() => {});
  s = await read();
  const to = s.under;
  check('P4 the pointer moves by one pixel: the entry under it has the highlight, only it is painted', to > 0 && s.active === to && s.painted.join() === String(to), s);
  await shot('P4-moved');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.mdr-palette').hidden);
  text = await source();
  check('P4 Enter runs that entry', text === `${'#'.repeat(to + 1)} ${TXT}`, { to, text });
  await undo();
  await page.mouse.move(POINT.x, POINT.y);
  await open();
  await page.mouse.move(POINT.x, POINT.y + 1);
  await page.mouse.move(POINT.x, POINT.y);
  await page.waitForFunction(() => !document.querySelector('.mdr-palette__item').classList.contains('is-active'), null, { timeout: 1500 }).catch(() => {});
  const chosen = (await read()).active;
  s = await under(() => page.keyboard.type('d'));
  check('P5 a letter after the pointer chose an entry: the first match again', chosen > 0 && s.active === 0 && s.painted.join() === '0', { chosen, ...s });
  await close();

  // The wheel over the list: the entry that comes under the pointer.
  await open();
  await page.mouse.wheel(0, 150);
  await page.waitForFunction((pt) => {
    const li = document.elementFromPoint(pt.x, pt.y)?.closest('.mdr-palette__item');
    return document.querySelector('.mdr-palette__list').scrollTop >= 150 && li?.classList.contains('is-active');
  }, POINT, { timeout: 3000 }).catch(() => {});
  s = await read();
  check('P6 the wheel scrolls the list: the entry that comes under the pointer has the highlight', s.top >= 150 && s.under > 0 && s.active === s.under && s.painted.join() === String(s.under), s);
  s = await under(() => page.keyboard.type('e'));
  check('P7 a letter then: the list is at its top again and shows the first match, the highlighted one', s.top === 0 && s.active === 0 && s.shown && s.painted.join() === '0', s);
  await page.mouse.wheel(0, 150);
  await page.waitForFunction(() => document.querySelector('.mdr-palette__list').scrollTop >= 150, null, { timeout: 3000 });
  await close();
  s = await open();
  check('P8 closed with the list scrolled and opened again: at its top, the first entry highlighted', s.top === 0 && s.active === 0 && s.shown, s);
  await close();

  // A press without a move. In 预览 the editor commands are dimmed: the entry is highlighted, nothing runs.
  await page.click('.mdr-toolbar__btn[data-cmd="view.mode.preview"]');
  await page.mouse.move(POINT.x, POINT.y);
  await open();
  await page.keyboard.type('标');
  s = await under(() => page.keyboard.type('题'));
  const rest = s.under;
  await page.mouse.down();
  await page.mouse.up();
  await sleep(100);
  s = await read();
  check('P9 a click at rest on a dimmed entry (预览): it has the highlight, the palette stays, nothing ran', rest > 0 && s.open && s.active === rest && s.painted.join() === String(rest) && (await source()) === TXT, { rest, ...s });
  await close();
  await page.click('.mdr-toolbar__btn[data-cmd="view.mode.split"]');
  await page.click('.cm-content');
  await page.mouse.move(POINT.x, POINT.y);
  await open();
  await page.keyboard.type('标');
  s = await under(() => page.keyboard.type('题'));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.mdr-palette').hidden, null, { timeout: 1500 }).catch(() => {});
  text = await source();
  check('P9 a click at rest on an entry runs it', s.under > 0 && text === `${'#'.repeat(s.under + 1)} ${TXT}`, { under: s.under, text });
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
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
