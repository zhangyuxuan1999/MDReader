// @vitest-environment jsdom
// test/showChange.test.ts — 预览 brings on screen what an undo or redo from outside the editor changed (CONTRACT §12.14 (f)).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChangeShower, type Change, type ChangeShower } from '../src/app/showChange';
import type { PreviewApi } from '../src/shared/types';

const PANE = 400;
const LEAD = 100;   // a quarter of the pane
interface Block { start: number; count: number; top: number; height: number; el: HTMLElement }

/** An element drawn at `top`, `height` px high, in the pane's scrolled content. */
function drawn(tag: string, top: number, height: number, line: number | null, ...kids: HTMLElement[]): HTMLElement {
  const e = document.createElement(tag);
  if (line !== null) e.dataset.l = String(line);
  e.append(...kids);
  e.getBoundingClientRect = () => ({ top: top - pane.scrollTop, bottom: top + height - pane.scrollTop } as DOMRect);
  return e;
}

let pane: HTMLElement;
let blocks: Block[];
let source: string[];     // the source, by line (1-based; a line not given is empty)
let shower: ChangeShower;
let wrongModel: number;   // px the model has a block's top off by, while the block is not in the document
let absent: HTMLElement | null;
const frame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); });
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await frame(); };
const at = (line: number, share = 0) => ({ line, at: share });
const change = (line: number, share = 0): Change => ({ from: at(line, share), to: at(line, share) });

/** The height model: right about whole blocks, and spreading a block's height evenly over its lines. */
const topOf = (b: Block): number => b.top + (b.el === absent ? wrongModel : 0);
const blockOf = (line: number): Block => blocks.findLast((b) => b.start <= line) ?? blocks[0];
const lineToScrollTop = (line: number, f = 0): number => {
  const b = blockOf(line);
  return topOf(b) + ((line - b.start + f) / b.count) * b.height;
};
/** Where the pane was scrolled to; `put` is the reader's own scroll. */
const scrolls: number[] = [];
let scrolled = 0;
const put = (y: number): void => { scrolled = y; };
const preview = {
  get el() { return pane; },
  blockAtLine: (line: number) => { const b = blockOf(line); return { index: 0, id: blocks.indexOf(b), startLine: b.start, lineCount: b.count, kind: 0 }; },
  elementOfBlock: (id: number) => (blocks[id].el === absent ? null : blocks[id].el),
  lineToScrollTop,
  scrollTopToLine: (y: number) => {
    const b = blocks.findLast((x) => topOf(x) <= y) ?? blocks[0];
    const rel = Math.max(0, (y - topOf(b)) / b.height) * b.count;
    return { line: b.start + Math.floor(rel), fraction: rel % 1 };
  },
  scrollToLine: (line: number, f: number) => { pane.scrollTop = lineToScrollTop(line, f); },
} as unknown as PreviewApi;

/** A paragraph, then one list: `short` items of 20 px and `long` ones of 100 px, one source line each. */
function list(short: number, long: number): void {
  const items = Array.from({ length: short + long }, (_, i) =>
    drawn('li', 50 + (i < short ? i * 20 : short * 20 + (i - short) * 100), i < short ? 20 : 100, i));
  const height = short * 20 + long * 100;
  blocks = [
    { start: 1, count: 2, top: 0, height: 50, el: drawn('section', 0, 50, null) },
    { start: 3, count: short + long, top: 50, height, el: drawn('section', 50, height, null, drawn('ul', 50, height, 0, ...items)) },
  ];
}
const item = (n: number): number => 2 + n;   // the source line of item n

beforeEach(() => {
  pane = document.createElement('div');
  Object.defineProperty(pane, 'clientHeight', { value: PANE });
  Object.defineProperty(pane, 'scrollTop', { get: () => scrolled, set: (y: number) => { scrolled = Math.max(0, y); scrolls.push(Math.round(scrolled)); } });
  put(0);
  pane.getBoundingClientRect = () => ({ top: 0, bottom: PANE } as DOMRect);
  document.body.append(pane);
  source = [];
  wrongModel = 0;
  absent = null;
  scrolls.length = 0;
  shower = createChangeShower(preview, (first, last) => Array.from({ length: last - first + 1 }, (_, i) => source[first + i] ?? '').join('\n'));
});
afterEach(() => { shower.stop(); pane.remove(); vi.restoreAllMocks(); });

describe('where a change is, is measured in the preview, not in the height model', () => {
  it('a change on screen moves nothing, although the model has it screens away', async () => {
    list(30, 30);
    put(400);                                  // item 28 is drawn 190 px down the pane …
    expect(lineToScrollTop(item(28))).toBe(50 + 27 * 60);  // … and 1 270 px by the model
    shower.show([change(item(28))], () => true);
    await frames();
    expect(scrolls).toEqual([]);
  });

  it('a change off screen is brought a quarter down the pane, although the model has it on screen', async () => {
    list(30, 30);
    put(2550);                                 // item 45 is drawn at 2 050, by the model at 2 690
    shower.show([change(item(45))], () => true);
    await frames();
    expect(scrolls).toEqual([2050 - LEAD]);
  });

  it('several changes: one of them on screen is enough; with none, the nearest is shown', async () => {
    list(30, 30);
    const three = [change(item(1)), change(item(28)), change(item(60))];
    for (const y of [0, 400, 3500]) {
      put(y);
      shower.show(three, () => true);
      await frames();
    }
    expect(scrolls).toEqual([]);
    for (const [y, top] of [[1500, 590], [2600, 3550], [5000, 3550]]) {   // (item 28 is drawn at 590, item 60 at 3 550)
      put(y);
      shower.show(three, () => true);
      await frames();
      expect(scrolls).toEqual([top - LEAD]);
      scrolls.length = 0;
    }
  });

  it('a change that covers the whole pane, or ends in it, is on screen', async () => {
    list(30, 30);
    put(1500);
    shower.show([{ from: at(item(2)), to: at(item(55)) }], () => true);
    shower.show([{ from: at(item(2)), to: at(item(41)) }], () => true);   // ends at 1 650
    await frames();
    expect(scrolls).toEqual([]);
    shower.show([{ from: at(item(2)), to: at(item(38)) }], () => true);   // ends at 1 350
    await frames();
    expect(scrolls).toEqual([0]);
  });

  it('inside one long source line: by the share of its text', async () => {
    blocks = [{ start: 1, count: 2, top: 0, height: 4000, el: drawn('section', 0, 4000, null, drawn('p', 0, 4000, 0)) }];
    source[1] = '*'.repeat(100);                           // (the blank line behind the paragraph takes no height)
    shower.show([change(1, 0.05)], () => true);
    await frames();
    expect(scrolls).toEqual([]);
    shower.show([change(1, 0.75)], () => true);
    await frames();
    expect(scrolls).toEqual([3000 - LEAD]);
  });

  it('an item with a nested list: its own text ends where that list begins', async () => {
    const inner = drawn('ul', 100, 3000, 1, ...Array.from({ length: 30 }, (_, i) => drawn('li', 100 + i * 100, 100, 1 + i)));
    blocks = [{ start: 1, count: 31, top: 0, height: 3100, el: drawn('section', 0, 3100, null, drawn('ul', 0, 3100, 0, drawn('li', 0, 3100, 0, inner))) }];
    source[1] = '*'.repeat(100);
    shower.show([change(1, 0.9)], () => true);             // 90 px down, not 2 790
    await frames();
    expect(scrolls).toEqual([]);
    put(1000);
    shower.show([change(1, 0.9)], () => true);
    await frames();
    expect(scrolls).toEqual([0]);
  });
});

describe('the words of the source at the place are looked up in the text of the element', () => {
  /** One block of 4 000 px and 40 source lines that shows `text`, each character of it at `topAt(index)`. */
  function prose(text: string, lines: string[], topAt: (i: number) => number, tag = 'p'): void {
    source = ['', ...lines];
    const e = drawn(tag, 0, 4000, 0);
    const half = text.length >> 1;                         // (two text nodes, as where a word is bold)
    e.append(text.slice(0, half));
    const b = document.createElement('b');
    b.append(text.slice(half));
    e.append(b);
    blocks = [{ start: 1, count: lines.length, top: 0, height: 4000, el: drawn('section', 0, 4000, null, e) }];
    Range.prototype.getClientRects = function (this: Range) {
      const i = this.startOffset + (this.startContainer.parentNode === b ? half : 0);
      return [{ top: topAt(i) - pane.scrollTop, bottom: topAt(i) + 20 - pane.scrollTop }] as unknown as DOMRectList;
    };
  }
  afterEach(() => { delete (Range.prototype as Partial<Range>).getClientRects; });

  const short = Array.from({ length: 20 }, (_, i) => `Short ${i}.`);
  const long = Array.from({ length: 20 }, (_, i) => `Long ${i}, ${'with a good many words '.repeat(10)}.`);
  const text = [...short, ...long].join('\n');
  const px = (i: number): number => (i / text.length) * 4000;    // drawn by its characters, not by its lines
  const topOfWords = (w: string): number => px(text.indexOf(w));

  it('short and long lines of one paragraph: a change on screen moves nothing, one off screen comes on it', async () => {
    prose(text, [...short, ...long], px);
    put(topOfWords('Long 2,') - 200);          // line 23 of 40: by the lines it would be 2 200 px down
    expect(pane.scrollTop).toBeLessThan(500);
    shower.show([change(23, 0.01)], () => true);
    await frames();
    expect(scrolls).toEqual([]);
    put(3000);
    shower.show([change(23)], () => true);
    await frames();
    expect(scrolls).toEqual([Math.round(topOfWords('Long 2,') - LEAD)]);
  });

  it('words that are there many times: the ones nearest to where the text before them ends', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => `<tr><td>${i % 2 ? 'off' : 'on'}</td></tr>`);
    const cells = rows.map((r) => r.replace(/<[^>]*>/g, '')).join('\n');
    const topAt = (i: number): number => (i / cells.length) ** 2 * 4000;   // the later rows are the higher ones
    prose(cells, rows, topAt, 'table');
    put(3900);
    shower.show([change(20, 9 / rows[19].length)], () => true);   // the word in row 20, one of twenty like it
    await frames();
    const at = cells.split('\n').slice(0, 19).join('\n').length + 1;
    expect(Math.abs(scrolls[0] - (topAt(at) - LEAD))).toBeLessThan(60);     // that row or the next (they are 5 characters each)
  });

  it('a change of signs only: the next words, and past them the share of the text', async () => {
    const lines = ['# '.repeat(3), '<dl>', '<dt></dt>', '<dd>Term one</dd>', '</dl>', '='.repeat(20)];
    prose('Term one' + ' '.repeat(12), lines, (i) => (i < 8 ? 700 : 3000), 'div');
    put(2000);
    shower.show([change(2)], () => true);
    await frames();
    expect(scrolls).toEqual([700 - LEAD]);
    shower.show([change(6, 0.5)], () => true);
    await frames();
    expect(scrolls[1]).toBeGreaterThan(2000);
  });

  it('in the old content of its block, which has not the words behind the change: the ones in front of it', async () => {
    const [before, behind] = ['words *in* front, as many as these. '.repeat(20), ' and those behind it'.repeat(60)];
    const front = before.replace(/\*/g, '');                // (so the share of the source is 25 characters too much)
    for (const [was, now] of [['MARK typed', 'MARK'], ['MARK', 'MARK typed'], ['MARKtyped', 'MARK'], ['MA typed RK', 'MARK']]) {
      prose(front + was + behind, [before + now + behind], (i) => (i < front.length ? 100 : i < front.length + 12 ? 2500 : 3500));
      const common = [...was].findIndex((c, i) => c !== now[i]);
      await shows(1, before.length + (common < 0 ? was.length : common), 2500);
    }
  });

  /** One element whose text `shown` is drawn 20 px a line and 100 characters a line, for the source `lines`. */
  function page(shown: string, lines: string[], tag = 'p'): (w: string, k?: number) => number {
    const y = (i: number): number => [...shown.slice(0, i).matchAll(/[^\n]{100}|\n/g)].length * 20;
    prose(shown, lines, y, tag);
    const [b] = blocks;
    b.height = y(shown.length) + 20;
    for (const e of [b.el, b.el.firstElementChild!]) e.getBoundingClientRect = () => ({ top: -pane.scrollTop, bottom: b.height - pane.scrollTop } as DOMRect);
    return (w, k = 0) => { let i = -1; for (; k >= 0; k--) i = shown.indexOf(w, i + 1); return y(i); };
  }
  /** Where the pane goes to show the change `w`, which is `into` characters into the source line `line`; first with it in sight. */
  async function shows(line: number, into: number, top: number): Promise<void> {
    const c = [change(line, into / source[line].length)];
    for (const y of [top - 50, top - PANE + 40]) {
      put(y);
      shower.show(c, () => true);
      await frames();
      expect(scrolls, 'in sight').toEqual([]);
    }
    put(top + 1000);
    shower.show(c, () => true);
    await frames();
    expect(scrolls).toEqual([Math.max(0, top - LEAD)]);
    scrolls.length = 0;
  }

  it('what is not drawn as text: the words that stand for it, not the same letters elsewhere', async () => {
    const plain = 'words without any of them, and more of these; '.repeat(20);
    const rest = `${plain}and the box is 2 x 2; `;
    for (const [lines, into, shown, w] of [
      [[`- [x] Task one, ${rest}`], '- ['.length, `Task one, ${rest}`, 'Task'],                             // the x of the box
      [[`2. Second, ${rest}`], 0, `Second, ${rest}`, 'Second'],                                             // a list's number
      [[`> 2) [ ] Quoted, ${rest}`], 2, `Quoted, ${rest}`, 'Quoted'],
      [[`${plain}see [the page](https://a.test/box/x/2) ${rest}`], -1, `${plain}see the page ${rest}`, 'page'],     // a link's address
      [[`${plain}<a class="x" href="/box/2">here</a> ${rest}`], -1, `${plain}here ${rest}`, 'here'],                // a tag's
    ] as const) {
      const top = page(shown, [...lines]);
      const col = into < 0 ? lines[0].indexOf('/box') + 1 : into;
      await shows(1, col, top(w));
    }
  });

  it('words behind a picture, or in brackets that belong to none, are words', async () => {
    const plain = 'words without any of them, and more of these; '.repeat(20);
    for (const [line, shown] of [
      [`![one](one.png) ${plain}this word, and [a page](https://a.test/) ${plain}`, ` ${plain}this word, and a page ${plain}`],
      [`${plain}vec![first, this word, ${plain}]; ${plain}${plain}`, `${plain}vec![first, this word, ${plain}]; ${plain}${plain}`],
      [`${plain}this word, ${'*a* '.repeat(200)}`, `${plain}this word, ${'a '.repeat(200)}`],   // (further on than its share says)
    ]) {
      const top = page(shown, [line]);
      await shows(1, line.indexOf('this word') + 2, top('this'));
    }
  });

  it('no words to find: the character at the share of the text, wherever that is drawn', async () => {
    for (const other of ['-', 'a']) {
      prose('+'.repeat(300), [other.repeat(300)], (i) => (i < 100 ? 200 : 3000));
      await shows(1, 50, 200);
      await shows(1, 150, 3000);
    }
  });

  it.each([['address', 'two.png'], ['description', 'second of the']])('a picture whose %s changed: it is on screen when any part of it is', async (_, word) => {
    const lines = ['Two pictures: ![the first](one.png) and ![the second of the two](two.png)'];
    prose('Two pictures:  and ', lines, () => 0);
    const [one, two] = [0, 1].map((k) => drawn('img', 1000 + k * 900, 800, null));
    blocks[0].el.firstElementChild!.append(one, two);
    const c = [change(1, lines[0].indexOf(word) / lines[0].length)];
    for (const y of [1550, 1950, 2600]) {                  // its upper edge at 350 px, both edges out of sight, its last 100 px
      put(y);
      shower.show(c, () => true);
      await frames();
      expect(scrolls, `${y}`).toEqual([]);
    }
    for (const y of [1000, 2680]) {                        // (20 px of it are not enough)
      put(y);
      shower.show(c, () => true);
      await frames();
    }
    expect(scrolls).toEqual([1900 - LEAD, 1900 - LEAD]);
  });

  it('a formula of several rows: the row, not the same signs in another one', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => `S_${i} &= \\frac{n (n + ${i})}{2} + n \\\\${i % 2 ? '[4pt]' : ''}`);
    const aligned = ['$$', '\\begin{aligned}', ...rows, '\\end{aligned}', '$$'];
    for (const lines of [aligned, aligned.map((l) => `> ${l}`), ['$$', rows.join(' '), '$$'], ['$$', rows.join('\n').replace(/\\\\\[4pt\]$/, ''), '$$'].join('\n').split('\n')]) {
      prose('S=2n(n+)+n'.repeat(8), lines, () => 9999, 'div');
      const [b] = blocks;
      const e = b.el.firstElementChild!;
      e.className = 'md-math md-math--block';
      for (const x of [b.el, e]) x.getBoundingClientRect = () => ({ top: 1000 - pane.scrollTop, bottom: 1320 - pane.scrollTop } as DOMRect);
      Object.assign(b, { top: 1000, height: 320 });
      for (const k of [0, 3, 7]) {
        const line = source.findIndex((l) => l.includes(`S_${k}`));
        await shows(line, source[line].indexOf(`S_${k}`) + 4, 1000 + 40 * k);
        await shows(line, source[line].indexOf(`+ ${k})`) + 2, 1000 + 40 * k);
      }
    }
  });

  /** The source `lines` drawn as `texts`: a formula at every second place, each piece 500 px below the one before and 200 px
   *  high; below them, for each further line, an item of a nested list with one of `nested` in it, as text and as a formula. */
  function pieces(lines: string[], texts: string[], nested: string[] = []): void {
    source = ['', ...lines];
    const tops = new Map<Node, number>();
    const piece = (t: string, top: number, formula: boolean): Node => {
      const n = document.createTextNode(t);
      tops.set(n, top);
      if (!formula) return n;
      const f = drawn('span', top, 200, null);
      f.className = 'md-math';
      f.append(n);
      return f;
    };
    const own = texts.length * 500;
    const h = own + nested.length * 500;
    const e = drawn(nested.length ? 'li' : 'p', 0, h, 0);
    e.append(...texts.map((t, i) => piece(t, i * 500, i % 2 > 0)));
    if (nested.length) {
      e.append(drawn('ul', own, h - own, 1, ...nested.map((t, i) => {
        const li = drawn('li', own + i * 500, 500, i + 1);
        li.append(piece(t, own + i * 500, false), piece(t, own + i * 500, true));
        return li;
      })));
    }
    blocks = [{ start: 1, count: lines.length, top: 0, height: h, el: drawn('section', 0, h, null, e) }];
    Range.prototype.getClientRects = function (this: Range) {
      const top = tops.get(this.startContainer)! - pane.scrollTop;
      return [{ top, bottom: top + 20 }] as unknown as DOMRectList;
    };
  }

  it('a formula inside a text: any part of it on screen will do; what is beside it is not looked for in one', async () => {
    const line = 'Let $a_1 + a$ be one, \\$5 and more; then ($$b < a$$) is a word for `it`';
    pieces([line], ['Let ', 'a1+aa_1 + aa1+a', ' be one, $5 and more; then (', 'b<ab < ab<a', ') is a word for it']);
    const col = (w: string): number => line.indexOf(w);
    await shows(1, col('a_1'), 500);
    await shows(1, col(' be one') - 1, 500);               // (what was taken out was its last sign)
    await shows(1, col(' < a$$') + 1, 1500);
    put(640);                                              // (60 px of the first one, then 20)
    shower.show([change(1, (col('a_1') + 1) / line.length)], () => true);
    await frames();
    expect(scrolls).toEqual([]);
    put(680);
    shower.show([change(1, (col('a_1') + 1) / line.length)], () => true);
    await frames();
    expect(scrolls).toEqual([500 - LEAD]);
    scrolls.length = 0;
    await shows(1, col('be one'), 1000);
    await shows(1, col('$5'), 1000);
    await shows(1, col('a word'), 2000);
    // More signs in the source than formulas on screen: none is taken for one, the words are looked up in all of the text.
    const odd = 'Set `$HOME` and `$PATH`, then $x$ is a word';
    pieces([odd], ['Set $HOME and $PATH, then ', 'x', ' is a word']);
    blocks[0].el.querySelector('.md-math')!.insertAdjacentHTML('afterbegin', `<span class="katex-mathml">${'HOME a word '.repeat(9)}</span>`);
    await shows(1, odd.indexOf('HOME'), 0);
    await shows(1, odd.indexOf('a word'), 1000);
  });

  it('words beside formulas: not the same signs in one, and by the share of the text without them', async () => {
    const one = 'One: $\\bar{x}$, x, then $y$ end';
    pieces([one], ['One: ', 'x'.repeat(60), ', x, then ', 'y', ' end']);
    await shows(1, one.indexOf('x, then'), 1000);
    const same = `it is; it is; $${'x'.repeat(200)}$ it is; it is; $y$ it is; it is;`;
    pieces([same], ['it is; it is; ', 'x', ' it is; it is; ', 'y', ' it is; it is;']);
    await shows(1, same.indexOf(' it is; it is; $y') + 1, 1000);
  });

  it('an item with a nested list: neither the words nor the formulas of the items in it', async () => {
    const lines = ['- Item one $x^2$: the word', ...Array.from({ length: 10 }, () => '  - the word $x$')];
    pieces(lines, ['Item one ', 'x2', ': the word'], Array.from({ length: 10 }, () => 'the word'));
    await shows(1, lines[0].indexOf('word'), 1000);
    const formula = drawn('div', 1500, 0, 1);              // (one of its own rows between the two)
    formula.className = 'md-math md-math--block';
    blocks[0].el.querySelector('ul')!.before(formula);
    await shows(1, lines[0].indexOf('word'), 1000);
    await shows(1, lines[0].indexOf('x^2'), 500);
    put(640);                                              // (60 px of the formula)
    shower.show([change(1, lines[0].indexOf('^2') / lines[0].length)], () => true);
    await frames();
    expect(scrolls).toEqual([]);
  });

  it('HTML of several elements, of which only the first has its line', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => `<div class="row">Row ${i} <b>yes</b></div>`);
    const top = page(rows.map((x) => x.replace(/<[^>]*>/g, '')).join('\n'), rows);
    const [b] = blocks;
    const head = b.el.firstElementChild as HTMLElement;
    head.getBoundingClientRect = () => ({ top: -pane.scrollTop, bottom: 20 - pane.scrollTop } as DOMRect);
    const rest = document.createElement('div');            // the text of the first row in it, of the others beside it
    rest.append(...head.childNodes);
    b.el.append(rest);
    await shows(151, rows[150].indexOf('yes'), top('Row 150'));
    await shows(151, rows[150].indexOf('row'), top('Row 150'));
  });

  it('a text full of < without a > takes no time', async () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `v${i} = a[${i}] << 3; if (i < n) x = ${i} << 2; <b`);
    for (const tag of ['p', 'pre']) {
      page(lines.join('\n'), lines, tag);
      Range.prototype.getClientRects = () => [{ top: 0, bottom: 20 }] as unknown as DOMRectList;
      put(5000);
      const t = performance.now();
      shower.show([change(2400, 0.5)], () => true);
      await frames();
      expect(performance.now() - t, tag).toBeLessThan(1500);   // (0.1 s; 10 s when every < is followed to the end)
    }
  });

  it('a place inside a closed <details> is not looked for outside of it', async () => {
    prose('Sum\nhidden words', ['<details><summary>Sum</summary>', 'hidden words', '</details>'], (i) => (i < 3 ? 0 : 9000), 'details');
    const [b] = blocks;
    b.height = 500;
    for (const e of [b.el, b.el.querySelector('details')!]) e.getBoundingClientRect = () => ({ top: -pane.scrollTop, bottom: 500 - pane.scrollTop } as DOMRect);
    put(150);
    shower.show([change(2, 0.5)], () => true);
    await frames();
    expect(scrolls).toEqual([]);                           // (taken for its lower end, which is on screen)
  });
});

describe('code, and a block too large to be rendered, are drawn as they are written: the line and the column', () => {
  /** The text `shown` in <pre> or in pieces, 20 px a line; `lines` is the source. */
  function code(shown: string, lines: string[], build: (e: HTMLElement) => HTMLElement): void {
    source = ['', ...lines];
    const h = shown.split('\n').length * 20;
    const e = drawn('pre', 0, h, 0);
    blocks = [{ start: 1, count: lines.length, top: 0, height: h, el: drawn('section', 0, h, null, build(e)) }];
    Range.prototype.getClientRects = function (this: Range) {
      const all = document.createRange();
      all.selectNodeContents(blocks[0].el);
      const note = blocks[0].el.querySelector('.md-plain__note');
      if (note) all.setStartAfter(note);
      all.setEnd(this.startContainer, this.startOffset);
      const top = (all.toString().split('\n').length - 1) * 20 - pane.scrollTop;
      return [{ top, bottom: top + 20 }] as unknown as DOMRectList;
    };
  }
  afterEach(() => { delete (Range.prototype as Partial<Range>).getClientRects; });
  /** The change in source line `line` is drawn on line `row`: in sight nothing moves, out of it that row is shown. */
  async function onRow(line: number, share: number, row: number): Promise<void> {
    for (const y of [row * 20 - 200, row * 20 - 380, row * 20 + 3]) {
      put(y);
      shower.show([change(line, share)], () => true);
      await frames();
      expect(scrolls, `line ${line}, ${y}`).toEqual([]);
    }
    for (const y of [row * 20 + 500, Math.max(0, row * 20 - 900)]) {
      put(y);
      shower.show([change(line, share)], () => true);
      await frames();
      expect(scrolls, `line ${line}, ${y}`).toEqual([row * 20 - LEAD]);
      scrolls.length = 0;
    }
  }
  const body = [
    ...Array.from({ length: 60 }, (_, i) => `// Step ${i}: a comment that explains why this has to be so`),
    ...Array.from({ length: 60 }, (_, i) => `std::map<std::string, std::vector<int>> m${i};\nif (m${i}.empty()) { return false; }\n`),
  ].join('\n').split('\n');

  it('the same words on every third line, < and > on others', async () => {
    code(`${body.join('\n')}\n`, ['```cpp', ...body, '```'], (e) => { e.textContent = `${body.join('\n')}\n`; return e; });
    for (const k of [30, 45]) {
      const row = body.indexOf(`if (m${k}.empty()) { return false; }`);
      await onRow(row + 2, 0.6, row);
      await onRow(row + 3, 0, row + 1);                    // an empty line
    }
    await onRow(body.length + 2, 0.5, body.length - 1);    // the line that ends the fence: the end of the code
    put(1000);
    shower.show([change(1, 0.8)], () => true);             // the language, which is not drawn: the first line
    await frames();
    expect(scrolls).toEqual([0]);
  });

  it('a fence in a quote or a list item, whose indent is not drawn; code by its indent, without a fence', async () => {
    const drawnAs = `${body.join('\n')}\n`;
    for (const [open, indent, first] of [['> ~~~', '> ', 1], ['1. - ```js', '     ', 1], ['', '    ', 0]] as const) {
      code(drawnAs, [...(open ? [open] : []), ...body.map((l) => indent + l)], (e) => { e.textContent = drawnAs; return e; });
      const row = body.indexOf('if (m30.empty()) { return false; }');
      await onRow(row + first + 1, 0.9, row);
    }
  });

  it('a block in pieces, with or without the note that says why', async () => {
    const lines = ['Text **with** signs <b', ...body];
    for (const note of [true, false]) {
      code(lines.join('\n'), lines, () => {
        const e = drawn('div', 0, lines.length * 20, null);
        if (note) e.innerHTML = '<div class="md-plain__note">m30 return false\nreturn\n</div>';
        for (const part of [lines.slice(0, 80), lines.slice(80)]) {
          const piece = document.createElement('p');
          piece.className = 'md-plain md-plain__piece';
          piece.textContent = part.join('\n') + (part.length === 80 ? '\n' : '');
          e.append(piece);
        }
        return e;
      });
      for (const k of [2, 30]) {
        const row = lines.indexOf(`if (m${k}.empty()) { return false; }`);
        await onRow(row + 1, 0.6, row);
      }
    }
  });
});

/** What a browser's observers do here: one of the pane is called once, after the callbacks of the frame it was made in; what the
 *  one of the page is there for, `resized` calls. */
let resized: (() => void) | null;
const observers = (): void => {
  resized = null;
  const body = document.createElement('article');
  body.className = 'mdr-preview__body';
  pane.append(body);
  window.ResizeObserver = class {
    private gone = false;
    constructor(private fn: () => void) { /* */ }
    observe(e: Element): void {
      if (e === pane) queueMicrotask(() => { if (!this.gone) this.fn(); });
      else resized = this.fn;
    }
    unobserve(): void { /* */ }
    disconnect(): void { this.gone = true; if (resized === this.fn) resized = null; }
  } as unknown as typeof ResizeObserver;
};
/** The items of a list are drawn so many px further down from now on. */
const lower = (el: HTMLElement, by: number): void => {
  for (const li of el.querySelectorAll('li')) {
    const was = li.getBoundingClientRect;
    li.getBoundingClientRect = () => { const r = was(); return { top: r.top + by, bottom: r.bottom + by } as DOMRect; };
  }
};
const noObservers = (): void => { delete (window as Partial<typeof window>).ResizeObserver; };

describe('no frame is drawn with the change in a place it does not keep', () => {
  beforeEach(observers);
  afterEach(noObservers);
  let late: (() => void) | null = null;
  /** A list that comes into the document in the frame after the pane was scrolled near it, behind every callback asked for
   *  before; `cls`: what its block has then. */
  const mounts = (cls: string): HTMLElement => {
    list(30, 30);
    const { el } = blocks[1];
    absent = el;
    wrongModel = 700;
    vi.spyOn(preview, 'scrollToLine').mockImplementation((line, f) => {
      pane.scrollTop = lineToScrollTop(line, f ?? 0);
      late = () => { absent = null; if (cls) el.classList.add(cls); };
    });
    return el;
  };
  /** One frame, in which the blocks come last. */
  const drawn1 = async (): Promise<void> => {
    await new Promise<void>((r) => { requestAnimationFrame(() => { late?.(); late = null; r(); }); });
    await Promise.resolve();
  };

  it('blocks that are mounted in the frame after the scroll: put right in that frame', async () => {
    mounts('');
    shower.show([change(item(45))], () => true);
    await drawn1();
    expect(scrolls).toEqual([750 + 44 * 60 - LEAD, 2050 - LEAD]);
    await frames();
    expect(scrolls).toHaveLength(2);
  });

  it('… with their old content: by that one, and again when the new one is there', async () => {
    const el = mounts('is-stale');
    shower.show([change(item(45))], () => true);
    await drawn1();
    expect(scrolls).toEqual([750 + 44 * 60 - LEAD, 2050 - LEAD]);
    pane.scrollTop = 3000;                                 // (the preview, to where its model has the line)
    await drawn1();
    expect(pane.scrollTop).toBe(2050 - LEAD);
    await frames();
    expect(pane.scrollTop).toBe(2050 - LEAD);
    el.classList.remove('is-stale');
    lower(el, 40);
    scrolls.length = 0;
    await frames();
    expect(scrolls).toEqual([2090 - LEAD]);
    expect(resized).not.toBeNull();                        // (kept there from now on)
  });

  it('… also when they were in the document from the start, with their old content, off screen', async () => {
    list(30, 30);
    put(5000);
    const { el } = blocks[1];
    el.classList.add('is-stale');
    shower.show([change(item(45))], () => true);
    await frames();
    el.classList.remove('is-stale');
    lower(el, 40);
    await frames();
    expect(pane.scrollTop).toBe(2090 - LEAD);
  });

  it('… but not for ever', async () => {
    mounts('is-stale');
    shower.show([change(item(45))], () => true);
    await drawn1();
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 1600);
    await frames();
    const n = scrolls.length;
    await frames();
    expect(scrolls).toHaveLength(n);
    expect(resized).toBeNull();
  });

  it('let go before the frame is drawn: nothing moves any more', async () => {
    mounts('');
    shower.show([change(item(45))], () => true);
    requestAnimationFrame(() => pane.dispatchEvent(new Event('wheel', { bubbles: true })));
    await drawn1();
    await frames();
    expect(scrolls).toEqual([750 + 44 * 60 - LEAD]);
  });
});

describe('once shown, the change stays where it is while the page around it changes its height', () => {
  beforeEach(observers);
  afterEach(noObservers);
  /** A picture loads above the change: everything below it is drawn 300 px further down. */
  const grow = (): void => { lower(blocks[1].el, 300); resized?.(); };
  const shown = async (current = (): boolean => true): Promise<void> => {
    list(30, 30);
    put(2550);
    shower.show([change(item(45))], current);
    await frames();
    expect(pane.scrollTop).toBe(2050 - LEAD);
  };

  it('pictures that load above it: the pane follows, without a new scroll', async () => {
    await shown();
    grow();
    expect(pane.scrollTop).toBe(2350 - LEAD);
    grow();
    expect(pane.scrollTop).toBe(2650 - LEAD);
    expect(scrolls).toEqual([1950, 2250, 2550]);
    blocks[1].el.classList.add('is-stale');                // (what it shows is no longer the text: nothing to go by)
    grow();
    expect(scrolls).toEqual([1950, 2250, 2550]);
  });

  it('not after the reader\'s next key, nor when it is no longer current, nor for ever', async () => {
    await shown();
    pane.dispatchEvent(new Event('keydown', { bubbles: true }));
    expect(resized).toBeNull();
    let current = true;
    await shown(() => current);
    current = false;
    grow();
    expect(pane.scrollTop).toBe(2050 - LEAD);
    expect(resized).toBeNull();
    await shown();
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 10_100);
    grow();
    expect(pane.scrollTop).toBe(2050 - LEAD);
    expect(resized).toBeNull();
  });

  it('a change that was in sight from the start stays too: that one, not the first', async () => {
    list(30, 30);
    put(400);
    shower.show([change(item(2)), change(item(28)), change(item(60))], () => true);   // (item 2 is above the pane)
    await frames();
    expect(scrolls).toEqual([]);
    grow();
    expect(scrolls).toEqual([700]);
  });
});

describe('a block without its new content is waited for', () => {
  it('not in the document: the pane goes where the model has it, and is put right once it can be measured', async () => {
    list(30, 30);
    absent = blocks[1].el;
    absent.classList.add('is-pending');
    wrongModel = 700;
    shower.show([change(item(45))], () => true);
    await frames();
    expect(scrolls).toEqual([750 + 44 * 60 - LEAD]);
    absent = null;                                         // (in the document, but its content is still to come)
    await frames();
    expect(scrolls).toHaveLength(1);
    blocks[1].el.classList.remove('is-pending');
    await frames();
    expect(scrolls).toEqual([750 + 44 * 60 - LEAD, 2050 - LEAD]);
  });

  it('… also when it is on screen where the model took the pane, near the lower edge', async () => {
    list(30, 30);
    absent = blocks[1].el;
    wrongModel = -840;
    put(5000);
    shower.show([change(item(45))], () => true);
    await frames();
    expect(scrolls).toEqual([1750]);
    absent = null;                                         // (drawn 300 px down)
    await frames();
    expect(scrolls).toEqual([1750, 2050 - LEAD]);
  });

  it('… and where the change begins, when that is above the pane by then and the change goes on in it', async () => {
    list(30, 30);
    absent = blocks[1].el;
    wrongModel = 700;
    shower.show([{ from: at(item(7)), to: at(item(55)) }, change(item(58))], () => true);
    await frames();
    expect(scrolls).toEqual([750 + 6 * 60 - LEAD]);
    absent = null;                                         // (item 7 is drawn at 170)
    await frames();
    expect(scrolls).toEqual([750 + 6 * 60 - LEAD, 170 - LEAD]);
  });

  it('on screen with its old content: nothing moves until the new one is there', async () => {
    list(30, 30);
    put(2550);
    blocks[1].el.classList.add('is-stale');
    shower.show([change(item(45))], () => true);
    await frames(5);
    expect(scrolls).toEqual([]);
    blocks[1].el.classList.remove('is-stale');
    await frames();
    expect(scrolls).toEqual([2050 - LEAD]);
  });

  it('… also when the first change is somewhere else and could be shown', async () => {
    list(30, 30);
    blocks.push({ start: 70, count: 1, top: 3650, height: 700, el: drawn('section', 3650, 700, null, drawn('p', 3650, 700, 0)) });
    source[70] = 'word '.repeat(100);
    put(3700);
    blocks[2].el.classList.add('is-stale');
    shower.show([change(item(5)), change(70, 0.5)], () => true);
    await frames();
    expect(scrolls).toEqual([]);
    blocks[2].el.classList.remove('is-stale');             // (and it is on screen)
    await frames();
    expect(scrolls).toEqual([]);
  });

  it('not longer than 1.5 s', async () => {
    list(30, 30);
    put(2550);
    blocks[1].el.classList.add('is-stale');
    shower.show([change(item(45))], () => true);
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 1600);
    await frames();
    blocks[1].el.classList.remove('is-stale');
    await frames();
    expect(scrolls).toEqual([]);
  });
});

describe('it lets go', () => {
  for (const ev of ['wheel', 'pointerdown', 'touchstart', 'keydown']) it(`at the reader's next ${ev}`, async () => {
    list(30, 30);
    put(2550);
    blocks[1].el.classList.add('is-stale');
    shower.show([change(item(45))], () => true);
    await frame();
    pane.dispatchEvent(new Event(ev, { bubbles: true }));
    blocks[1].el.classList.remove('is-stale');
    await frames();
    expect(scrolls).toEqual([]);
  });

  it('when the document or the mode is another by then, at a newer change, and with the app', async () => {
    list(30, 30);
    put(2550);
    const { el } = blocks[1];
    let current = true;
    for (const end of [() => { current = false; }, () => shower.show([change(item(52))], () => true), () => shower.stop()]) {
      current = true;
      el.classList.add('is-stale');
      shower.show([change(item(45))], () => current);
      await frame();
      end();
      el.classList.remove('is-stale');
      await frames();
      expect(scrolls).toEqual([]);
    }
  });

  it('after six scrolls to a block that is not in the document, wherever that is by then', async () => {
    list(30, 30);
    absent = blocks[1].el;
    put(5000);
    const move = vi.spyOn(preview, 'scrollToLine').mockImplementation(() => {});   // a pane that does not follow
    shower.show([change(item(45))], () => true);
    await frames(12);
    expect(move).toHaveBeenCalledTimes(6);
  });
});
