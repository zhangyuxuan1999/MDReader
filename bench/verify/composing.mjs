// bench/verify/composing.mjs — CONTRACT §12.16: an input method at work in the editor, in the engine of Safari and in
// Chromium. No letter is lost or doubled, the composition stays one (a second compositionstart: Safari has lost it, and shows
// its letters as selected instead of underlined), and in the end both have the same text in the same colours.
//   node bench/verify/composing.mjs [case …]     its own Vite on 5429; WebKit needs a Mac with Xcode's command line tools
//   MDR_BASE=http://localhost:5421 node …        a page that is already served
// Less than half a minute. Not a real input method: what it does with its keys is not in here.
import { execFile, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 5429;
let base = process.env.MDR_BASE ?? '';
let vite = null;
if (!base) {
  let taken = '';
  try { taken = execSync(`lsof -ti tcp:${PORT} -sTCP:LISTEN`, { encoding: 'utf8' }).trim(); } catch { /* free */ }
  if (taken) {
    console.log(`FAIL port ${PORT} is taken by another process; not touching it (MDR_BASE=<address>: a page that is already served)`);
    process.exit(2);
  }
  vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: path.join(HERE, '../..'), stdio: 'ignore', detached: true });
  base = `http://localhost:${PORT}`;
  for (let i = 0; i < 60; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
}
process.on('exit', () => { if (vite) try { process.kill(-vite.pid); } catch { /* gone */ } });

const F = '```';
const nodeAt = `const at = (line, k) => { const w = document.createTreeWalker(document.querySelectorAll('.cm-line')[line], NodeFilter.SHOW_TEXT); for (let t; (t = w.nextNode()); k -= t.data.length) if (k <= t.data.length) return [t, k]; };`;
const key = (name) => ['js', `(() => { document.querySelector('.cm-content').dispatchEvent(new KeyboardEvent('keydown', { key: '${name}', keyCode: ${{ Enter: 13, Tab: 9 }[name]}, bubbles: true, cancelable: true })); })()`];
const type = (text) => ['type', text];
/** The selection, by line and columns. */
const go = (line, from, to = from) => ['js', `(() => { ${nodeAt} getSelection().setBaseAndExtent(...at(${line}, ${from}), ...at(${line}, ${to})); })()`];
/** `letters` one by one, then the word that is chosen. Enter counts for nothing in Safari for 100 ms after that. */
const word = (letters, chosen) => [...[...letters].map((_, i) => ['mark', letters.slice(0, i + 1)]), ['commit', chosen], ['wait', '150']];
const fence = (first, text = '') => [type(first), key('Enter'), type(text)];
const CASES = {
  text: ['const 输入x here', [type('const x here'), go(0, 6), ...word('shuru', '输入')]],
  heading: ['# const 输入x here', [type('# const x here'), go(0, 8), ...word('shuru', '输入')]],
  brackets: ['some text (输入)', [type('some text ('), ...word('shuru', '输入')]],
  list: ['- a\n- 输入\n  - 测试\n啊', [type('- a'), key('Enter'), ...word('shuru', '输入'), key('Enter'), key('Tab'), ...word('ceshi', '测试'), key('Enter'), key('Enter'), key('Enter'), ...word('a', '啊')]],
  plain: [F + '\nconst 输入x = 1;', [...fence(F, 'const x = 1;'), go(1, 6), ...word('shuru', '输入')]],
  comment: [F + 'js\nlet s = 1; // 输入测试', [...fence(F + 'js', 'let s = 1; // '), ...word('shuru', '输入'), ...word('ceshi', '测试')]],
  string: [F + 'js\nlet a = "输入 b"', [...fence(F + 'js', 'let a = "'), ...word('shuru', '输入'), type(' b')]],
  word: [F + 'js\nconst 输入测试x = 1;', [...fence(F + 'js', 'const x = 1;'), go(1, 6), ...word('shuru', '输入'), ...word('ceshi', '测试')]],
  // The letters take the colour off `add`, which stands before them in the line.
  colour: [F + 'js\nconst add = 可(a) => a;', [...fence(F + 'js', 'const add = (a) => a;'), go(1, 12), ...word('ke', '可')]],
  call: [F + 'js\nfoo(输入)', [...fence(F + 'js', 'foo('), ...word('shuru', '输入')]],
  selected: [F + 'js\nlet 输入 = abc;', [...fence(F + 'js', 'let abc = abc;'), go(1, 4, 7), ...word('shuru', '输入')]],
  one: [F + 'js\nconst 是x = 1;', [...fence(F + 'js', 'const x = 1;'), go(1, 6), ...word('s', '是')]],
  given: [F + 'js\nconst x = 1;', [...fence(F + 'js', 'const x = 1;'), go(1, 6), ['mark', 's'], ['mark', ''], ['wait', '150']]],
  letters: [F + 'python\ndef f():\n  pass', [...fence(F + 'python'), ...word('def', 'def'), type(' f():'), key('Enter'), ...word('pass', 'pass')]],
  lines: [F + 'python\n输入\n测试', [...fence(F + 'python'), ...word('shuru', '输入'), key('Enter'), ...word('ceshi', '测试')]],
  quote: ['> ' + F + 'py\n> # 输入\n> 测试', [...fence('> ' + F + 'py', '# '), ...word('shuru', '输入'), key('Enter'), ...word('ceshi', '测试')]],
  item: ['- ' + F + 'js\n  let s = 1; // 输入\n  return 测试', [...fence('- ' + F + 'js', 'let s = 1; // '), ...word('shuru', '输入'), key('Enter'), type('return '), ...word('ceshi', '测试')]],
};
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CASES);
const cases = Object.fromEntries(names.map((n) => [n, CASES[n][1]]));
/** Three at a time: what is typed while a page still starts can get lost. */
const LANES = [0, 1, 2].map((k) => names.filter((_, i) => i % 3 === k)).filter((lane) => lane.length);
const ready = `document.querySelector('.cm-content') && document.querySelector('.mdr-preview__body') && document.readyState === 'complete' ? 'yes' : 'no'`;
// A page in a window off the screen has no focus, and CodeMirror leaves the selection alone then.
const setup = `(() => { document.hasFocus = () => true; window.starts = 0; addEventListener('compositionstart', () => starts++, true); document.querySelector('.cm-content').focus(); })()`;
const probe = `(() => { const lines = [...document.querySelectorAll('.cm-line')]; const look = (l) => { const out = []; const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) out.push([n.data, /cm-hl-(\\w+)/.exec(n.parentElement.closest('[class*="cm-hl-"]')?.className)?.[1] ?? '-', /^ui-monospace/.test(getComputedStyle(n.parentElement).fontFamily) ? 'code' : 'text'].join('|')); return out; };
  return JSON.stringify({ text: lines.map((l) => l.textContent).join('\\n'), starts, look: lines.map(look) }); })()`;

const engines = {
  async WebKit() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdr-composing-'));
    const bin = path.join(dir, 'mdr-composing');
    try {
      await run('swiftc', ['-O', path.join(HERE, 'composing.swift'), '-o', bin]);
      const lanes = await Promise.all(LANES.map(async (lane, k) => {
        const file = path.join(dir, `steps${k}.json`);
        fs.writeFileSync(file, JSON.stringify({ ready, setup, probe, cases: Object.fromEntries(lane.map((n) => [n, cases[n]])) }));
        return JSON.parse((await run(bin, [base, file], { maxBuffer: 1e8, timeout: 120_000 })).stdout);
      }));
      return Object.assign({}, ...lanes);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      await run('defaults', ['delete', 'mdr-composing']).catch(() => {});   // what the system keeps for a program of this name
      for (const left of ['WebKit/mdr-composing', 'Preferences/mdr-composing.plist']) fs.rmSync(path.join(os.homedir(), 'Library', left), { recursive: true, force: true });
    }
  },
  async Chromium() {
    const browser = await chromium.launch();
    const all = {};
    const one = async (name) => {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      await page.goto(base);
      await page.waitForFunction(`(${ready}) === 'yes'`);
      await page.waitForTimeout(700);
      await page.evaluate(setup);
      await page.waitForTimeout(300);
      const cdp = await page.context().newCDPSession(page);
      const states = all[name] = [];
      for (const [what, text] of cases[name]) {
        if (what === 'type') for (const c of text) { await cdp.send('Input.insertText', { text: c }); await page.waitForTimeout(12); }
        else if (what === 'mark') await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        else if (what === 'commit') await cdp.send('Input.insertText', { text });
        else if (what === 'wait') await page.waitForTimeout(+text);
        else await page.evaluate(text);
        await page.waitForTimeout(45);
        if (what === 'mark' || what === 'commit') states.push(await page.evaluate(probe));
      }
      await page.waitForTimeout(500);
      states.push(await page.evaluate(probe));
      await page.close();
    };
    await Promise.all(LANES.map(async (lane) => { for (const name of lane) await one(name); }));
    await browser.close();
    return all;
  },
};
const got = Object.fromEntries(await Promise.all(Object.entries(engines).map(async ([engine, go]) => [engine, await go()])));

let ok = 0, bad = 0;
const check = (name, cond, what) => { cond ? ok++ : bad++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` — ${JSON.stringify(what)}`}`); };
for (const name of names) {
  const steps = cases[name].filter(([what]) => what === 'mark' || what === 'commit');
  const words = steps.filter(([what], i) => what === 'mark' && steps[i - 1]?.[0] !== 'mark').length;
  const ends = [];
  for (const engine of Object.keys(got)) {
    const states = got[engine][name].map((s) => JSON.parse(s));
    const end = states.at(-1);
    ends.push(JSON.stringify(end.look));
    check(`${name}, ${engine}: the text`, end.text === CASES[name][0], end.text);
    const lost = steps.map(([, text], i) => [text, states[i].text]).filter(([text, all]) => !all.includes(text));
    check(`${name}, ${engine}: every letter is there while it is composed`, !lost.length, lost);
    check(`${name}, ${engine}: one composition for each word`, end.starts === words, `${end.starts} for ${words}`);
  }
  check(`${name}: the same colours in both`, ends.every((e) => e === ends[0]), ends);
}
console.log(`\n${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
