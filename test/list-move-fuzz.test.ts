// test/list-move-fuzz.test.ts — Tab and Shift-Tab in random lists with numbered items (CONTRACT §12.14 (p)): one cursor, several,
// or a selection. The preview's parser is the judge of what a key has made of a text.
import { describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { history, undo } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { dedentListItem, indentListItem } from '../src/editor/keymap';

/** mulberry32: the same texts in every run. */
function random(seed: number) {
  let s = seed;
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  return { int, chance: (p: number): boolean => next() < p, pick: <T>(from: readonly T[]): T => from[int(from.length)] };
}
type Random = ReturnType<typeof random>;

/** A line; `item`: an item begins there. */
interface Line { text: string; item?: boolean }

/** A line in a quote; the sign takes one space with it. */
const quoted = (sign: string, text: string): string => sign + (sign === '>' && text[0] === ' ' ? ' ' : '') + text;

interface Kind { signs: readonly string[]; uneven: boolean; /** 0: every item has the number of the first. */ step: number }

/** The lines of a list. Every text in it is another one. */
function list(r: Random, kind: Kind, name: () => number, depth = 0): Line[] {
  const { signs, uneven, step } = kind;
  const out: Line[] = [], sign = r.pick(signs), ordered = /[.)]/.test(sign);
  // (right below a text a list can begin with 1 only)
  let number = depth ? 1 : r.pick([1, 1, 1, 5, 8, 9, 98]);
  const loose = r.chance(0.2), wide = r.chance(0.15) ? '  ' : ' ', skew = uneven && r.chance(0.3);
  let room = 4;
  for (let i = r.int(3); i >= 0; i--, number += step) {
    const marker = `${' '.repeat(skew ? r.int(Math.min(4, room)) : 0)}${ordered ? number : ''}${sign}${wide}`;
    room = marker.length;
    const inside = (lines: Line[]): void => { for (const l of lines) out.push({ ...l, text: l.text && ' '.repeat(room) + l.text }); };
    const code = (): Line[] => [{ text: `x${name()}` }, { text: r.pick(['  y', '\ty', '    ']) }, { text: '```' }];
    if (loose && out.length) out.push({ text: '' });
    if (r.chance(0.06)) { out.push({ text: `${marker}\`\`\`i${name()}`, item: true }); inside(code()); }
    else {
      out.push({ text: `${marker}${r.chance(0.1) ? '[ ] ' : ''}i${name()}`, item: true });
      if (r.chance(0.15)) inside([{ text: `c${name()}` }]);
      if (r.chance(0.05)) inside([{ text: `| t${name()} | u |` }, { text: '| - | - |' }]);
    }
    for (let b = depth < 3 && r.chance(0.5) ? 1 + r.int(2) : 0; b > 0; b--) {
      const block = r.int(20);
      if (block < 13) inside(list(r, kind, name, depth + 1));
      else if (block < 15) {
        const sign = r.pick(['> ', '> ', '>']);
        inside([{ text: '' }, ...list(r, kind, name, depth + 1).map((l) => ({ ...l, text: quoted(sign, l.text) })), { text: '' }]);
      }
      else if (block < 17) inside([{ text: '' }, { text: `p${name()}` }, { text: '' }]);
      // (indented code behind an uneven list cannot always stay code)
      else if (block < 18 && !uneven) inside([{ text: '' }, { text: `    z${name()}` }, { text: '' }]);
      else inside([{ text: '```' }, ...code()]);
    }
  }
  return out;
}

/** An item as the preview shows it: in how many lists it is, and in how many of the same quote. */
interface Item { text: string; depth: number; own: number; ordered: boolean; first: boolean }
/** Those of a text; the numbers written in each of its lists; and its other blocks. */
interface Read { items: Item[]; numbers: number[][]; blocks: string }
/** Do the numbers of a list go up by 1, as the preview counts them, or (0) are they all the same? */
const by = (step: number) => (numbers: readonly number[]): boolean => numbers.every((n, i) => n === numbers[0] + i * step);

const md = new MarkdownIt();
function read(text: string): Read {
  const items: Item[] = [], open: { ordered: boolean; of: number[] }[] = [], outside = [0], numbers: number[][] = [], blocks: string[] = [];
  for (const t of md.parse(text, {})) {
    if (t.type === 'blockquote_open') outside.push(open.length);
    else if (t.type === 'blockquote_close') outside.pop();
    else if (/_list_open$/.test(t.type)) {
      const list = { ordered: t.type[0] === 'o', of: [] };
      open.push(list);
      if (list.ordered) numbers.push(list.of);
    } else if (/_list_close$/.test(t.type)) open.pop();
    else if (t.type === 'list_item_open') {
      const { ordered, of } = open[open.length - 1];
      items.push({ text: '', depth: open.length, own: open.length - outside[outside.length - 1], ordered, first: of.push(Number(t.info)) === 1 });
    } else if (t.type === 'inline' || t.type === 'fence' || t.type === 'code_block') {
      const of = items[items.length - 1];
      if (of && !of.text) of.text = t.type === 'fence' ? t.info : t.content.split('\n')[0];
      blocks.push(`${t.type} ${t.type === 'inline' ? t.content.replace(/\n\s+/g, '\n') : t.content}`);
    }
  }
  return { items, numbers, blocks: blocks.join('|') };
}
/** All but the indents, the numbers and the signs of the items. */
const words = (text: string): string => text.replace(/[ \t]/g, '').replace(/^(>*)(?:\d+[.)]|[-*])*/gm, '$1');

const extensions = [EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), history(), markdown({ base: markdownLanguage, addKeymap: false })];
/** The state with its whole tree (a loaded machine: the parser has little time for each change). */
function whole(state: EditorState): EditorState {
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state.update({ selection: state.selection }).state;
}
function run(state: EditorState, command: typeof undo): EditorState {
  let out = state;
  command({ state, dispatch: (tr) => { out = tr.state; } });
  return out === state ? state : whole(out);
}

/** What is wrong with what the keys make of random lists: the kind of fault, the text with its selection, and what came of it. */
function faults(seed: number, texts: number, { uneven = false, tabs = false, signs = ['.', '-'] } = {}): string[] {
  const r = random(seed), wrong: string[] = [];
  let checked = 0;
  for (let n = 0; n < texts; n++) {
    let id = 0;
    const quote = tabs ? '' : r.pick(['', '', '', '', '> ', '>']), lines = list(r, { signs, uneven, step: r.chance(0.1) ? 0 : 1 }, () => id++);
    const text = lines.map((l) => {
      const spaces = /^ */.exec(l.text)![0].length;
      return tabs ? '\t'.repeat(spaces >> 2) + ' '.repeat(spaces % 4) + l.text.slice(spaces) : quoted(quote, l.text);
    }).join('\n');
    const before = read(text), counted = before.numbers.every(by(1)), repeated = before.numbers.every(by(0));
    const begins = lines.flatMap((l, i) => (l.item ? [i] : []));
    // (the preview does not read every text as it was meant: one that looks like a table, an item that is code)
    if (before.items.length !== begins.length || before.items.some((i) => !/^(\[ \] )?i\d+$/.test(i.text))) continue;

    const doc = EditorState.create({ doc: text }).doc, end = (line: number): number => doc.line(line + 1).to;
    for (let rep = 0; rep < 3; rep++) {
      let ranges: SelectionRange[];
      if (r.chance(0.6)) ranges = Array.from({ length: rep ? 1 + r.int(3) : 1 }, () => EditorSelection.cursor(end(r.pick(begins))));
      else {
        const a = r.pick(begins), b = Math.min(lines.length - 1, a + r.int(6));
        const from = r.chance(0.5) ? doc.line(a + 1).from : end(a), to = b + 1 < lines.length && r.chance(0.4) ? end(b) + 1 : end(b);
        ranges = [r.chance(0.5) ? EditorSelection.range(from, to) : EditorSelection.range(to, from)];
      }
      const start = whole(EditorState.create({ doc: text, selection: EditorSelection.create(ranges), extensions }));
      const chosen = new Set<number>();
      for (const { from, to } of start.selection.ranges) {
        const last = doc.lineAt(to);
        for (let l = doc.lineAt(from).number; l <= (to > from && last.from === to ? last.number - 1 : last.number); l++) chosen.add(l - 1);
      }
      const picked = begins.flatMap((line, k) => (chosen.has(line) ? [k] : []));
      if (!picked.some((k) => before.items[k].ordered)) continue;
      // (a text or code in another quote than the items is moved line by line, as ever)
      const written = [...chosen].filter((l) => lines[l].text), quotes = new Set(written.map((l) => /^[\s>]*/.exec(doc.line(l + 1).text)![0].replace(/\s/g, '')));
      if (quotes.size > 1 && written.some((l) => !lines[l].item)) continue;
      /** The items around one that are selected; and whether one of these moves without going out: an outermost one with an indent. */
      const around = (k: number): number[] => {
        const found: number[] = [];
        for (let i = k - 1, { depth } = before.items[k]; i >= 0; i--) if (before.items[i].depth < depth) { ({ depth } = before.items[i]); if (picked.includes(i)) found.push(i); }
        return found;
      };
      const indented = (k: number): boolean => before.items[k].own === 1 && /^(?:\s*> ?)*(\s*)/.exec(doc.line(begins[k] + 1).text)![1] !== '';

      for (const [key, command] of [['Tab', indentListItem], ['Shift-Tab', dedentListItem]] as const) {
        checked++;
        const state = run(start, command), done = state.doc.toString(), after = read(done);
        const wrongIf = (is: boolean, what: string): void => { if (is) wrong.push(`${key}: ${what}\n${text}\n${ranges.map((s) => `${s.anchor}-${s.head}`).join()}\n→\n${done}`); };
        const moved = after.items.map((item, k) => item.depth - before.items[k]?.depth);
        if (after.items.length !== before.items.length || words(done) !== words(text)) { wrongIf(true, 'something is lost'); continue; }
        wrongIf(after.blocks.replace(tabs ? /\s+/g : /$^/, ' ') !== before.blocks.replace(tabs ? /\s+/g : /$^/, ' '), 'a text or a code block has changed');
        wrongIf((counted && !after.numbers.every(by(1))) || (repeated && !after.numbers.every((of) => by(1)(of) || by(0)(of))), 'a number is not the one shown');
        wrongIf(moved.some((d, k) => d !== 0 && !picked.includes(k) && !around(k).length), 'what is not selected has another level');
        wrongIf(picked.some((k) => (key === 'Tab' ? moved[k] < 0 || moved[k] > 1 + around(k).length : moved[k] > 0 || moved[k] < -1 - around(k).length)), 'more than one level');
        if (key === 'Tab') wrongIf(moved[picked[0]] !== 1 && before.items[picked[0]].ordered && !before.items[picked[0]].first, 'the first one is not under the one above it');
        else wrongIf(picked.some((k) => before.items[k].ordered && before.items[k].own > 1 && moved[k] === 0 && ![k, ...around(k)].some(indented)), 'one has not gone out');
        wrongIf(done !== text && run(state, undo).doc.toString() !== text, 'not one step to undo');
        // One item with all that is in it, or several side by side: Shift-Tab takes a Tab back.
        if (key === 'Tab' && !uneven && !tabs && counted && ranges.length === 1 && picked.every((k) => moved[k] > 0)) {
          const top = before.items[picked[0]].depth;
          let last = picked[picked.length - 1] + 1;
          while (last < begins.length && before.items[last].depth > top) last++;
          const all = lines.slice(begins[picked[0]], begins[last] ?? lines.length).every((l, i) => !l.text || chosen.has(begins[picked[0]] + i));
          if (all && picked.every((k) => before.items[k].depth >= top)) wrongIf(run(state, dedentListItem).doc.toString().replace(/>(?=\S)/g, '> ') !== text.replace(/>(?=\S)/g, '> '), 'Shift-Tab does not take it back');
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(texts);
  return wrong.sort((a, b) => a.length - b.length).slice(0, 3);
}

describe('Tab and Shift-Tab in random lists: nothing is lost, one level, the right numbers, one step to undo', () => {
  it('evenly indented', () => expect(faults(1, 300)).toEqual([]));
  it('unevenly, and with other signs in between', () => expect(faults(2, 400, { uneven: true, signs: ['.', '.', ')', '-', '*'] })).toEqual([]));
  it('indented with tabs', () => expect(faults(3, 200, { tabs: true })).toEqual([]));
});
