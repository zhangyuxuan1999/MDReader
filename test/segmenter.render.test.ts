// test/segmenter.render.test.ts — block-independent rendering must equal a whole-document markdown-it
// render (the accepted deviations of SPEC §13 aside). This is the Node-side twin of
// bench/verify/render3.mjs: the segmenter decides the block boundaries, md.ts renders each block on its
// own, and the concatenation is compared structurally (tags + text, class/data attributes ignored).
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import { BlockKind, DEFAULT_RENDER_OPTIONS, type OutlineEntry } from '../src/shared/types';
import { createDoc } from '../src/worker/doc';
import { blockSource, buildBlocks, mayDefineReference, segmentAll } from '../src/worker/segmenter';
import { createMarkdown } from '../src/worker/md';
import { buildOutline, createOutlineState, updateOutline } from '../src/worker/outline';

const reference = new MarkdownIt({ html: true, linkify: true, typographer: false, breaks: false })
  .enable(['table', 'strikethrough'])
  .use(taskLists, { enabled: true, label: false });

const KEEP = new Set(['href', 'src', 'alt', 'title', 'start', 'type', 'checked', 'disabled', 'align', 'width', 'height', 'open', 'colspan', 'rowspan']);

/** Structural canonical form: one line per element/text node, indented by depth. */
function canonical(html: string): string[] {
  const dom = new JSDOM(`<body>${html}</body>`);
  const out: Array<{ d: number; s: string }> = [];
  const walk = (node: Node, depth: number): void => {
    if (node.nodeType === 3) {
      const t = (node.nodeValue ?? '').replace(/\s+/g, ' ').trim();
      if (t) out.push({ d: depth, s: `#${t}` });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'code' || tag === 'pre') {
      out.push({ d: depth, s: `<${tag}>` });
      const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (t) out.push({ d: depth + 1, s: `#${t}` });
      out.push({ d: depth, s: `</${tag}>` });
      return;
    }
    const attrs: string[] = [];
    for (const a of Array.from(el.attributes)) if (KEEP.has(a.name)) attrs.push(`${a.name}=${JSON.stringify(a.value)}`);
    attrs.sort();
    out.push({ d: depth, s: `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>` });
    for (const c of Array.from(el.childNodes)) walk(c, depth + 1);
    out.push({ d: depth, s: `</${tag}>` });
  };
  for (const c of Array.from(dom.window.document.body.childNodes)) walk(c, 0);
  // merge adjacent text at the same depth (the app splits text across block wrappers)
  const merged: Array<{ d: number; s: string }> = [];
  for (const l of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.d === l.d && prev.s.startsWith('#') && l.s.startsWith('#')) prev.s += ' ' + l.s.slice(1);
    else merged.push({ ...l });
  }
  return merged.map((l) => '  '.repeat(l.d) + l.s);
}

/** Renders every block on its own, with the reference definitions collected the way core.ts does. */
function blocksHtml(text: string): string {
  const lines = createDoc(text).lines;
  const md = createMarkdown({ ...DEFAULT_RENDER_OPTIONS, math: false, highlight: false });
  const sources = segmentAll(lines).map((s) => ({ kind: s.kind, src: blockSource(lines, { startLine: s.start + 1, lineCount: s.count }) }));
  const env: { references?: Record<string, { href: string; title: string }> } = {};
  for (const b of sources) if (mayDefineReference(b.kind, b.src)) md.md.block.parse(b.src, md.md, env, []);
  const references = env.references ?? {};
  return sources.map((b) => md.renderBlock(b.src, { references }).html).join('\n');
}

function outline(text: string): Array<[number, string, number]> {
  const lines = createDoc(text).lines;
  let n = 1;
  return buildOutline(buildBlocks(lines, () => n++), lines).entries.map((e: OutlineEntry) => [e.level, e.text, e.line]);
}

function expectSameAsReference(text: string): void {
  expect(canonical(blocksHtml(text))).toEqual(canonical(reference.render(text)));
}

describe('per-block rendering equals whole-document rendering', () => {
  // a list that directly follows a heading / paragraph / quote line (no blank line in between)
  const cases: Array<[string, string]> = [
    ['list directly after heading, items separated by blank line', '# Title\n- a\n\n- b\n'],
    ['ordered list after a paragraph line, blank-separated items', 'Steps:\n1. one\n\n2. two\n\n3. three\n'],
    ['list after heading with a continuation paragraph', '## H\n- item\n\n  continuation of item\n- next\n'],
    ['list directly after a quote line', '> q\n- a\n\n- b\n'],
    ['task list directly after a paragraph', 'Todo:\n- [ ] a\n\n- [x] b\n'],
    ['indented heading inside a list that follows a heading', '### Mid list\n- item two\n  # continuation\n- item three\n'],
    ['indented heading inside a list that follows a paragraph', 'text\n- item two\n  # continuation\n- item three\n'],
    ['ordered list not starting at 1 cannot interrupt a paragraph', 'text\n2. two\n3. three\n'],
    ['empty list item cannot interrupt a paragraph', 'text\n-\nmore\n'],
    ['thematic break after a paragraph is not a list', 'text\n- - -\nmore\n'],
    ['setext underline after a paragraph is not a list', 'Title\n---\n\ntext\n'],
    ['html block type 6 interrupts a paragraph, `#` inside stays raw', 'text\n<div>\n# inside\n</div>\nafter\n'],
    ['html container with a multi-line open tag', '<div\n  class="x"\n  align="center">\n\ncontent **md**\n\n</div>\n'],
    ['html container with a multi-line open tag, attribute holding `>`', '<details\n  data-x="a>b"\n>\n\ninner *md*\n\n</details>\n'],
    ['type 7 tag cannot interrupt a paragraph', 'text\n<custom-el>\nstill paragraph\n'],
    ['list inside an unclosed container region is not split out', '<details>\n<summary>s</summary>\n\n- a\n\n- b\n\n</details>\n'],
    ['indented code followed by a list', '    code\n- a\n\n- b\n'],
    ['nested list after a heading', '# T\n- a\n  - b\n\n- c\n'],
  ];
  for (const [name, text] of cases) {
    it(name, () => {
      expectSameAsReference(text);
    });
  }

  it('reference definition whose label contains an escaped `]`', () => {
    expectSameAsReference('[a\\]b]\n\n[a\\]b]: https://example.com/ab\n');
    expectSameAsReference('see [x\\]y][k] here\n\n[k]: https://example.com/k\n');
  });
});

describe('outline mirrors the rendered headings', () => {
  it('a setext heading directly under an ATX heading line is in the outline', () => {
    expect(outline('# Title\nSubtitle\n---\n\ntext\n\n## Real H2\n')).toEqual([
      [1, 'Title', 1],
      [2, 'Subtitle', 2],
      [2, 'Real H2', 7],
    ]);
  });

  it('a list following a heading line does not hide the heading', () => {
    expect(outline('# Title\n- a\n\n- b\n')).toEqual([[1, 'Title', 1]]);
  });

  it('multi-line setext heading inside a heading block', () => {
    expect(outline('## H\nfirst\nsecond\n===\n')).toEqual([
      [2, 'H', 1],
      [1, 'first second', 2],
    ]);
  });
});

// CONTRACT §12.14 (p)
describe('headings that a comment, code or an empty first line stand before', () => {
  const F = '`'.repeat(3);
  const both = (text: string, want: Array<[number, string, number]>): void => {
    expectSameAsReference(text);
    expect(outline(text), text).toEqual(want);
  };

  it('a comment, a <script>, a <style> or a <pre> ends with its own end: Markdown goes on in the next line', () => {
    both('<!-- made by a tool -->\n# Title\n\ntext\n', [[1, 'Title', 2]]);
    both('<!-- one\n\n# not this\n-->\n# Title\n## Next\n', [[1, 'Title', 5], [2, 'Next', 6]]);
    both('<!-- c -->\nTitle\n=====\n', [[1, 'Title', 2]]);
    both('<!-- a -->\n<!-- b -->\n# Title\n', [[1, 'Title', 3]]);
    both(`<script>\nlet a = 1;\n\n# not this\n</script>\n# Title\n`, [[1, 'Title', 6]]);
    both('<style>a{}</style>\n# Title\n', [[1, 'Title', 2]]);
    both('<pre>\n# not this\n\n# nor this\n</pre>\n# Title\n', [[1, 'Title', 6]]);
    both('text\n<!-- c -->\n# Title\n', [[1, 'Title', 3]]);
    both('- item\n\n<!-- c -->\n# Title\n', [[1, 'Title', 4]]);
    both('<details>\n<summary>s</summary>\n\n<!-- c -->\n# Title\n\n</details>\n', [[1, 'Title', 5]]);
    // other HTML goes on to the next empty line, as before, with a comment in it too
    both('<div>x</div>\n# not this\n\n# Title\n', [[1, 'Title', 4]]);
    both('<div>\n<!-- c -->\n# not this\n</div>\n\n# Title\n', [[1, 'Title', 6]]);
    // what follows is a block of its own kind
    const kinds = (text: string): BlockKind[] => segmentAll(createDoc(text).lines).map((b) => b.kind);
    expect(kinds('<!-- toc -->\n- [a](#a)\n- [b](#b)\n')).toEqual([BlockKind.Html, BlockKind.List]);
    expect(kinds('<!-- prettier-ignore -->\n| a |\n| - |\n| 1 |\n')).toEqual([BlockKind.Html, BlockKind.Table]);
  });

  it('a code block that begins in the line of a list marker ends with its own fence, or with the item', () => {
    both(`# Top\n\n1. ${F}bash\n   npm i\n   ${F}\n\n## Second\n\n## Third\n`, [[1, 'Top', 1], [2, 'Second', 7], [2, 'Third', 9]]);
    both('- ~~~\n  # not this\n\n  code\n  ~~~\n\n# Title\n', [[1, 'Title', 7]]);
    both(`- 1. ${F}js\n     a\n     ${F}\n\n# Title\n`, [[1, 'Title', 5]]);
    both(`10. ${F}\n    a\n    ${F}\n11. ${F}\n    b\n    ${F}\n\n# Title\n`, [[1, 'Title', 8]]);
    // the end may stand up to three spaces further in, and not further
    both(`- ${F}\n  a\n     ${F}\n\n# Title\n`, [[1, 'Title', 5]]);
    both(`- ${F}\n  a\n      ${F}\n  # not this\n  ${F}\n\n# Title\n`, [[1, 'Title', 7]]);
    // a longer fence, another character: only its own end counts
    both(`- ${F}${F}\n  ${F}\n\n  # not this\n  ${F}${F}\n\n# Title\n`, [[1, 'Title', 7]]);
    both(`- ~~~\n  ${F}\n\n  # not this\n  ~~~\n\n# Title\n`, [[1, 'Title', 7]]);
    // never closed: the item is its end, and the empty lines before that are not the item's
    both(`- ${F}\n  a\n\n  b\n\n# Title\n`, [[1, 'Title', 6]]);
    both(`- ${F}\n  a\n\n\ntext\n\n# Title\n`, [[1, 'Title', 7]]);
    both(`- ${F}\n  a\n\nTitle\n=====\n`, [[1, 'Title', 4]]);
    both(`- ${F}\n  a\n- b\n\n# Title\n`, [[1, 'Title', 5]]);
    // code in a line of text is no code block
    both(`- ${F}a${F} b\n\n# Title\n`, [[1, 'Title', 3]]);
    both(`- ${F}a${F} b\n  ${F}\n  code\n  ${F}\n\n# Title\n`, [[1, 'Title', 6]]);
    // it has ended, and another one begins
    both(`- ${F}\n  a\n     ${F}\n  ${F}\n  b\n  ${F}\n\n# Title\n`, [[1, 'Title', 8]]);
    both(`<details>\n\n- ${F}js\n  a\n  ${F}\n\n# Title\n\n</details>\n\n## Next\n`, [[1, 'Title', 7], [2, 'Next', 11]]);
    both(`<div>\n- ${F}js\n</div>\n\n# Title\n`, [[1, 'Title', 5]]);
    const count = (text: string): number => segmentAll(createDoc(text).lines).length;
    expect(count(`<div>\n- ${F}js\n  </div>\n\ntext\n`)).toBe(2);   // (raw HTML, up to the empty line)
    expect(count(`<details>\n\n<!-- c -->\n- ${F}js\n  a\n  ${F}\n\n</details>\n\ntext\n`)).toBe(2);
    expect(count(`<details>\n\ntext\n<p>\n- ${F}js\n  </details>\n\ntext\n`)).toBe(2);
    expect(count(`text\n2. ${F}js\n   a\n\n   b\n`)).toBe(2);   // (no list: it cannot interrupt the paragraph)
  });

  it('an item in an item that begins with code, which stands only as far in as the outer one: that is not the end of the list', () => {
    // (Up to 0.3.3 Enter behind the fence indented so in this app's editor: `- a`, Tab, `- ```bash`, `# b`, `npm i`)
    const rest = '\n## Title\n\n| a |\n| - |\n| 1 |\n\ntext\n';
    for (const text of [
      `- a\n  - ${F}\n  # b\n  ${F}\n${rest}`,
      `- a\n  - ${F}bash\n  # b\n  npm i\n  ${F}\n- c\n${rest}`,
      `1. a\n   - ${F}bash\n   # b\n   npm i\n   ${F}\n2. c\n${rest}`,
      `- a\n  1. ~~~\n\n  # b\n  ~~~\n${rest}`,
      `- a\n  - ${F}html\n  <!-- b --><div>\n  ${F}\n${rest}`,
      `- a\n  - ${F}\n    # not this\n  # b\n  ${F}\n${rest}`,
    ]) {
      expectSameAsReference(text);
      expect(segmentAll(createDoc(text).lines)[0].count, text).toBeGreaterThan(4);
    }
    // further left than the outer item too: there the list is over
    both(`- a\n  - ${F}\n # b\n`, [[1, 'b', 3]]);
    both(`- a\n  - ${F}\n    code\n\n# Title\n`, [[1, 'Title', 5]]);
  });

  it('an empty first line changes nothing in what follows', () => {
    both('\nTitle\n=====\n', [[1, 'Title', 2]]);
    both('\n# Title\n', [[1, 'Title', 2]]);
    both('\n\n\nTitle\n-----\n', [[2, 'Title', 4]]);
    both('  \n<div align="center">\n\n# Title\n\n</div>\n\n## Next\n', [[1, 'Title', 4], [2, 'Next', 8]]);
    expect(segmentAll(['', '| a |', '| - |']).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 1, BlockKind.Prose], [1, 2, BlockKind.Table]]);
    expect(segmentAll(['', '', '# T']).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 2, BlockKind.Prose], [2, 1, BlockKind.Heading]]);
    expect(segmentAll(['', '', '']).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 3, BlockKind.Prose]]);
    // it is in the block of a paragraph below it (editing in the preview counts on that: CONTRACT §11, U14)
    expect(segmentAll(['', 'text', 'more', '', 'text']).map((b) => [b.start, b.count])).toEqual([[0, 4], [4, 1]]);
    expect(segmentAll([]).length).toBe(0);
  });

  it('lines of dashes that are no underline: in code, below a table, a quote, a tag or a definition', () => {
    both(`# Top\n\nExample:\n${F}yaml\n---\ntitle: x\n---\n${F}\n\n## Next\n`, [[1, 'Top', 1], [2, 'Next', 10]]);
    both(`Example:\n${F}\na\n\n---\n${F}\nTitle\n=====\n`, [[1, 'Title', 7]]);
    both('text\n> quote\n---\n', []);
    both('text\n| a | b |\n|---|---|\n| 1 | 2 |\n---\n', []);
    both('text\n<div>\n---\n</div>\n', []);
    both('[x]: https://e.com\n===\n', []);
    both('[x]: https://e.com\nTitle\n===\n', [[1, 'Title', 2]]);
    both('text\n***\nTitle\n---\n', [[2, 'Title', 3]]);
    both('text\n> # Quoted\n---\n', []);
    both('first\n   second\n======\n', [[1, 'first second', 1]]);
    const refs = {}, lines = ['[x]: https://e.com', 'Title', '==='];
    updateOutline(createOutlineState(), buildBlocks(lines, () => 1), lines, refs);
    expect(refs).toEqual({});   // (looking for headings defines nothing)
  });

  it('a heading underlined right below code is one', () => {
    both(`${F}\ncode\n---\n${F}\nTitle\n=====\n`, [[1, 'Title', 5]]);
    both('    code\nTitle\n-----\n', [[2, 'Title', 2]]);
    expect(outline('$$\nx\n$$\nTitle\n=====\n')).toEqual([[1, 'Title', 4]]);
  });

  it('thousands of quotes in one block that end in a heading or in code do not keep the document waiting', () => {
    // The parser reads each of them up to the next empty line, to find its end. (299 KB of the first took 13 s, and the
    // renderer is given up after 10: nothing of the document was ever shown.)
    const t = performance.now();
    for (const quote of ['> # Anna\nsee you there\n', `> ${F}\ntext\n`, '> > # Anna\n> see you there\n', '- > # Anna\n  see you there\n  > # Bert\n  me too\n', `${'>'.repeat(20)} #\na\n`]) {
      expect(outline(`# Chat\n${quote.repeat(12_000)}---\n\n## Next\n`), quote).toEqual([[1, 'Chat', 1], [2, 'Next', 12_000 * (quote.split('\n').length - 1) + 4]]);
    }
    expect(performance.now() - t).toBeLessThan(4000);
    // An ordinary number of them is no matter, nor is one long quote, nor any number where the reading ends soon: at a rule,
    // at code, behind a `>` with nothing. And quotes of plain text are read once, however many there are.
    for (const [message, n] of [['Anna, 12:00\n-----------\n> are you coming?\nYes, at six.\n* * *\n', 5], [`Anna\n===\n> how?\nSo:\n${F}\nnpm i\n${F}\n`, 7], ['Anna\n===\n> are you coming?\n>\n', 4]] as const) {
      const heads = outline(`# Log\n\n${message.repeat(3000)}`);
      expect(heads, message).toHaveLength(3001);
      expect(heads[3000][2], message).toBe(3 + 2999 * n);
    }
    expect(outline(`Log\n===\n${'> are you coming?\nYes, at six.\n'.repeat(3000)}`)).toEqual([[1, 'Log', 1]]);
    expect(outline(`${'> # Anna\nsee you there\n'.repeat(100)}---\n`)).toEqual([[2, 'see you there', 200]]);
    expect(outline(`Title\n===\n${'> a line\n'.repeat(5000)}`)).toEqual([[1, 'Title', 1]]);
  });

  it('a list that cannot interrupt a paragraph does not end a block below one', () => {
    both('# Head\ntext\n3. three\n', [[1, 'Head', 1]]);
    both(`${F}\ncode\n${F}\ntext\n10. ten\n`, []);
    both('# Head\n3. three\n\n4. four\n', [[1, 'Head', 1]]);
    both(`text\n${F}\ncode\n${F}\n2. two\n\n3. three\n`, []);
    both('text\n<!-- c -->\n2. two\n\n3. three\n', []);
    both('# Head\n    code\n2. two\n\n3. three\n', [[1, 'Head', 1]]);
    both('# Head\n===\n2. two\n\n3. three\n', [[1, 'Head', 1]]);
    both('<b>x</b> text\n2. two\n\n3. three\n', []);
    both('> # Quoted\ntext\n2. two\n\n3. three\n', []);
    both('>\ntext\n2. two\n\n3. three\n', []);
    both('\n=====\n2. two\n\n3. three\n', []);
  });

  it('a long line of comments that are left open, behind one that is not, is read at once', () => {
    const t = performance.now();
    segmentAll([`<!-- a -->${'<!--'.repeat(100_000)}`, 'text']);
    expect(performance.now() - t).toBeLessThan(5000);   // (a search from each one took half a minute)
  });

  it('a line `- | -` begins a list, and `-` alone is an underline: neither makes a table', () => {
    both('a | b\n- | -\n1 | 2\n', []);
    both('a |\n-\n', [[2, 'a |', 1]]);
    both('# Head\na |\n-\n', [[1, 'Head', 1], [2, 'a |', 2]]);
    for (const line of ['- |', '  - |']) expect(segmentAll(['', 'a |', line]).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 2, BlockKind.Prose], [2, 1, BlockKind.List]]);
    both('text\n    a | b\n--- | ---\n2. two\n\n3. three\n', []);
    both('a | b\n    --- | ---\n2. two\n\n3. three\n', []);
    both('|\n|-\n-\n', [[2, '| |-', 1]]);
    expect(segmentAll(['a | b', '-- | -', '1 | 2']).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 3, BlockKind.Table]]);
    expect(segmentAll(['a | b', '| - | -', '1 | 2']).map((b) => [b.start, b.count, b.kind])).toEqual([[0, 3, BlockKind.Table]]);
  });

  it('any list ends a quote, a rule, an underlined heading or a table, and is a block of its own', () => {
    const own = (above: string, heads: Array<[number, string, number]> = []): void => {
      const n = above.split('\n').length;
      both(`${above}\n2. Install:\n\n    ${F}bash\n    # not this\n    ${F}\n\n# Title\n`, [...heads, [1, 'Title', n + 7]]);
      expect(segmentAll(createDoc(`${above}\n2. Install:\n\n   text\n`).lines).at(-1), above).toEqual({ start: n, count: 4, kind: BlockKind.List });
      both(`${above}\n2. ${F}bash\n   # not this\n   ${F}\n3. Done\n\n# Title\n`, [...heads, [1, 'Title', n + 6]]);
    };
    own('## Step\n> Note', [[2, 'Step', 1]]);
    own('> Note');
    own('> Note\nthat goes on');
    own('## Step\n> **Note**\nthat goes on', [[2, 'Step', 1]]);
    own('> - item\nthat goes on');
    own('---\ntitle: x\n---');
    own('# Setup\n---', [[1, 'Setup', 1]]);
    own('Setup\n===', [[1, 'Setup', 1]]);
    own('text\n***');
    own(`${F}\ncode\n${F}\n> Note`);
    own('| a | b |\n|---|---|\n| 1 | 2 |');
    own('| a | b |\n|---|---|\n| 1 | 2 |\na row without a line');
    own('# Setup\n| a | b |\n|---|---|\n| 1 | 2 |', [[1, 'Setup', 1]]);
    own('text\n| a | b |\n|---|---|\n| 1 | 2 |');
    // a quote or a table that has ended is above no list
    both(`> Note\n${F}\ncode\n${F}\ntext\n2. two\n\n3. three\n`, []);
    both('> Note\n<!-- c -->\ntext\n2. two\n\n3. three\n', []);
    both('> Note\n***\ntext\n2. two\n\n3. three\n', []);
  });

  it('what a tag behind a comment, or behind a <style>, begins in its line stays with it', () => {
    const first = (text: string): number => segmentAll(createDoc(text).lines)[0].count;
    const table = '<tr><td>a</td><td>b</td></tr>\n</table>\n';
    expect(first(`<!-- prettier-ignore --><table>\n${table}\ntext\n`)).toBe(4);
    expect(first(`<!--\nc\n--><table>\n${table}\ntext\n`)).toBe(6);
    expect(first(`<!-- c --> <!-- d --> <table>\n${table}\ntext\n`)).toBe(4);
    const starts = (text: string): number[] => segmentAll(createDoc(text).lines).map((b) => b.start + 1);
    expect(starts(`text\n<!-- c --><table>\n${table}\n# Title\n`)).toEqual([1, 2, 6]);
    expect(starts(`- a\n<!-- c --><table>\n${table}\n# Title\n`)).toEqual([1, 2, 6]);
    expect(starts(`- a\n  <!-- c --><table>\n  ${table}\n# Title\n`)).toEqual([1, 6]);
    expect(starts('<div>\n\n<!-- c --></div><p>\ntext\n</p>\n\n# Title\n')).toEqual([1, 7]);
    expect(starts('text\n<!--\nc\n--><p align="center">\n- a\n\ntext\n')).toEqual([1, 7]);
    expect(first(`text\n<!--\nc\n--><table>\n${table}\n# Title\n`)).toBe(7);
    expect(first('<!-- logo --><p align="center">\n  <img src="a.png">\n</p>\n\ntext\n')).toBe(4);
    expect(first('<!-- logo --><a href="x">\n<img src="a.png">\n</a>\n\ntext\n')).toBe(4);
    expect(first('<!-- c --><td></td><td\n  width="1">\n\ntext\n')).toBe(3);
    expect(first('<!-- logo --><img\n  src="a.png">\n\ntext\n')).toBe(3);
    expect(first('<!-- c --></p><p align="center">\ntext\n</p>\n\ntext\n')).toBe(4);
    // an unclosed container goes on over empty lines, up to its end
    both('<!-- faq --><details>\n<summary>How?</summary>\n\n# In\n\n</details>\n\n# Out\n', [[1, 'In', 4], [1, 'Out', 8]]);
    expect(first('<!-- faq --><details>\n<summary>How?</summary>\n\n# In\n\n</details>\n\n# Out\n')).toBe(7);
    expect(first('<style>a{}</style><div align="center">\n\n# In\n\n</div>\n\n# Out\n')).toBe(6);
    expect(first('<!-- <div> --><div align="center">\n\n# In\n\n</div>\n\n# Out\n')).toBe(6);
    expect(first('<!-- c --><div\n  align="center">\n\n# In\n\n</div>\n\n# Out\n')).toBe(7);
    expect(first('<style>\na{}\n</style>\n<div align="center">\n\n# In\n\n</div>\n')).toBe(3);
    expect(first('<!-- c --><p>a</p><b>\ntext\n</b>\n\n</p>\n')).toBe(4);
    // closed, or nothing that can be: the comment is all there is
    both('<!-- c --><a name="x"></a>\n# Title\n', [[1, 'Title', 2]]);
    both('<!-- c --><img src="a"><br/></p>\n# Title\n', [[1, 'Title', 2]]);
    expect(first('<!-- c --><img src="a"><br>\ntext\n')).toBe(1);
    expect(first('<!-- c --> <!-- <table> -->\ntext\n')).toBe(1);
    both('<!--\n<table>\n-->\n# Title\n', [[1, 'Title', 4]]);
    both('text\n<!-- c --><a name="x"></a>\n# Title\n', [[1, 'Title', 3]]);
    both('text\n<!--\nc\n--><a name="x"></a>\n# Title\n', [[1, 'Title', 5]]);
    // the heading in such a block is one all the same
    both('<!-- c --><b>\n# Title\n', [[1, 'Title', 2]]);
    both('text\n<!-- c --><b>\n# Title\n', [[1, 'Title', 3]]);
    both('<div>\n\ntext\n<!--\nc\n--><b>\n# Title\n\n</div>\n', [[1, 'Title', 7]]);
  });

  it('raw HTML goes on behind the end tag of a container, up to the empty line, and ends with the list item it is in', () => {
    both('<details>\n<summary>s</summary>\n\n- a\n- b\n</details>\n## Not this\n\n# Title\n', [[1, 'Title', 9]]);
    both('<details>\n<summary>s</summary>\n\n- a\n</details>\n<!-- c -->\n## Not this\n\n# Title\n', [[1, 'Title', 9]]);
    both('<details>\n<summary>s</summary>\n\ntext</details>\n# Title\n', [[1, 'Title', 5]]);
    both('<details>\n<summary>s</summary>\n\n- a\n  </details>\n# Title\n', [[1, 'Title', 6]]);
    const starts = (text: string): number[] => segmentAll(createDoc(text).lines).map((b) => b.start + 1);
    expect(starts('<details>\n\n- a\n  </details>\n# Title\n')).toEqual([1, 5]);
    for (const gap of ['', '\n']) expect(starts(`<details>\n\n1. Click.${gap}\n   <p>a</p>\n2. ${F}bash\n\n   npm start\n   ${F}\n\n</details>\n\ntext\n`)).toEqual([1, 12 + gap.length]);
    both(`1. Click.\n   <p align="center"><img src="a.png"></p>\n2. ${F}bash\n   # not this\n\n   npm start\n   ${F}\n3. Done\n\n# Title\n`, [[1, 'Title', 10]]);
    both(`<details>\n\n1. Click.\n   <p>a</p>\n2. ${F}bash\n   # not this\n\n   npm start\n   ${F}\n\n</details>\n\n# Title\n`, [[1, 'Title', 13]]);
    both(`<details>\n\n1. Click.\n\n   <p>a</p>\n2. ${F}bash\n   # not this\n\n   npm start\n   ${F}\n\n</details>\n\n# Title\n`, [[1, 'Title', 14]]);
    both('1. a\n   <div>\n# Title\n', [[1, 'Title', 3]]);
    both('- a\n1. b\n  <div>\n# not this\n\n# Title\n', [[1, 'Title', 6]]);   // (not in the item: that begins at 3)
    both('- a\n<div>\n# not this\n</div>\n\n# Title\n', [[1, 'Title', 6]]);
    both('9. a\n10. b\n   # Title\n', [[1, 'Title', 3]]);
    both('9. a\n10. b\n\n   # Title\n', [[1, 'Title', 4]]);
    // the list is over: nothing that is indented belongs to it
    both(`- ${F}\n  a\ntext\n  # Title\n`, [[1, 'Title', 4]]);
    for (const line of ['> note', '***', `${F}\ncode\n${F}`, '<!-- c -->']) {
      both(`- a\n${line}\n  # Title\n`, [[1, 'Title', 2 + line.split('\n').length]]);
      both(`- a\n${line}\n- b\n  # not this\n`, []);
    }
  });

  it('an underlined heading that begins with a tag, or stands behind a list, a quote or a table and a comment', () => {
    both('<a name="installation"></a>\nInstallation\n------------\ntext\n', [[2, 'Installation', 1]]);
    both('<img src="logo.png" width="20"> Usage\n=====\n', [[1, 'Usage', 1]]);
    both('* first\n* second\n<!-- end -->\nTitle\n-----\n', [[2, 'Title', 4]]);
    both('> quote\n<!-- end -->\nTitle\n-----\n', [[2, 'Title', 3]]);
    both('| a |\n| - |\n| 1 |\n<!-- end -->\nTitle\n-----\n', [[2, 'Title', 5]]);
    // rules, and the headings in an item or a quote, are no entries
    both('- a\n---\n', []);
    both('- Title\n  ---\n', []);
    both('> Title\n> ---\n', []);
    both('<div>\nTitle\n---\n</div>\n', []);
  });
});

describe('table rows carry data-l for click-to-source', () => {
  it('every body row gets its own line offset', () => {
    const lines = createDoc('| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n').lines;
    const md = createMarkdown({ ...DEFAULT_RENDER_OPTIONS, math: false });
    const html = md.renderBlock(lines.join('\n'), { references: {} }).html;
    const rows = html.match(/<tr data-l="(\d+)"/g) ?? [];
    expect(rows).toEqual(['<tr data-l="0"', '<tr data-l="2"', '<tr data-l="3"']);
    expect(segmentAll(lines)[0].kind).toBe(BlockKind.Table);
  });
});
