// test/list-move-fuzz.test.ts — Tab and Shift-Tab in random lists (CONTRACT §12.14 (p)): one cursor, several, or a selection; Enter
// on the empty items of such lists; and lists typed at random with the keys only. The preview's parser is the judge of what a key
// has made of a text.
import { describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { history, undo } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState, type SelectionRange, type StateCommand } from '@codemirror/state';
import { dedentListItem, indentListItem, structuralKeymap } from '../src/editor/keymap';
import { leaveListItem } from '../src/editor/listMove';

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
/** A full-width space. (Markdown counts spaces and tabs only.) */
const WIDE = String.fromCharCode(0x3000);

/** A line in a quote; the sign takes one space with it. */
const quoted = (sign: string, text: string): string => sign + (sign === '>' && text[0] === ' ' ? ' ' : '') + text;

interface Kind { signs: readonly string[]; uneven: boolean; /** 0: every item has the number of the first; above 1: numbers are left out. */ step: number }

/** The lines of a list. Every text in it is another one. Right below a text (not `free`) a list can begin with 1 only. */
function list(r: Random, kind: Kind, name: () => number, depth = 0, free = true): Line[] {
  const { signs, uneven, step } = kind;
  const out: Line[] = [], sign = r.pick(signs), ordered = /[.)]/.test(sign);
  let number = free ? r.pick([1, 1, 1, 5, 8, 9, 98]) : 1;
  const loose = r.chance(0.2), wide = r.chance(0.15) ? '  ' : ' ', skew = uneven && r.chance(0.3);
  let room = 4;
  for (let i = r.int(3); i >= 0; i--) {
    const bullet = ordered && signs.includes('-') && out.length > 0 && r.chance(0.1);   // (one of another kind in between)
    const marker = `${' '.repeat(skew ? r.int(Math.min(4, room)) : 0)}${bullet ? '-' : `${ordered ? number : ''}${sign}`}${wide}`;
    if (!bullet) number += step;
    room = marker.length;
    const inside = (lines: Line[]): void => { for (const l of lines) out.push({ ...l, text: l.text && ' '.repeat(room) + l.text }); };
    const code = (): Line[] => [{ text: `x${name()}` }, { text: r.pick(['  y', '\ty', '    ']) }, { text: '```' }];
    if (loose && out.length) out.push({ text: '' });
    const other = out.some((l) => l.item);
    if (r.chance(0.06)) { out.push({ text: `${marker}\`\`\`i${name()}`, item: true }); inside(code()); }
    // (right below a text a list cannot begin with an empty item)
    else if (other && r.chance(0.07)) {
      out.push({ text: r.chance(0.5) ? marker : marker.trimEnd(), item: true });
      room = marker.trimEnd().length + 1;   // (whatever stands behind its marker)
    }
    else {
      out.push({ text: `${marker}${r.chance(0.1) ? '[ ] ' : ''}i${name()}`, item: true });
      if (r.chance(0.15)) inside([{ text: `c${name()}` }]);
      else if (r.chance(0.04)) out.push({ text: `${WIDE}- c${name()}` });   // (a line of its text, too, though it looks like an item)
      if (r.chance(0.05)) inside([{ text: `| t${name()} | u |` }, { text: '| - | - |' }]);
    }
    for (let b = depth < 3 && r.chance(0.5) ? 1 + r.int(2) : 0; b > 0; b--) {
      const block = r.int(20);
      if (block < 13) inside(list(r, kind, name, depth + 1, /^\s*(?:```)?$/.test(out[out.length - 1].text)));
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

/** An item as the preview shows it: in how many lists it is, and in how many of the same quote; and the one before it in its list, or -1. */
interface Item { text: string; depth: number; own: number; ordered: boolean; number: number; prev: number }
/** Those of a text; the numbers written in each of its lists; and its other blocks. */
interface Read { items: Item[]; numbers: number[][]; blocks: string }
/** Do the numbers of a list go up by 1, as the preview counts them, or (0) are they all the same? */
const by = (step: number) => (numbers: readonly number[]): boolean => numbers.every((n, i) => n === numbers[0] + i * step);

const md = new MarkdownIt();
/** (An item with no text yet is read with one.) */
function read(source: string): Read {
  const text = source.replace(/^([\s>]*(?:[-*+]|\d+[.)])(?: +\[ \])?)[ \t]*$/gm, '$1 i0');
  const items: Item[] = [], open: { ordered: boolean; of: number[]; last: number }[] = [], outside = [0], numbers: number[][] = [], blocks: string[] = [];
  for (const t of md.parse(text, {})) {
    if (t.type === 'blockquote_open') outside.push(open.length);
    else if (t.type === 'blockquote_close') outside.pop();
    else if (/_list_open$/.test(t.type)) {
      const list = { ordered: t.type[0] === 'o', of: [], last: -1 };
      open.push(list);
      if (list.ordered) numbers.push(list.of);
    } else if (/_list_close$/.test(t.type)) open.pop();
    else if (t.type === 'list_item_open') {
      const list = open[open.length - 1], number = Number(t.info);
      items.push({ text: '', depth: open.length, own: open.length - outside[outside.length - 1], ordered: list.ordered, number, prev: list.last });
      list.of.push(number);
      list.last = items.length - 1;
    } else if (t.type === 'inline' || t.type === 'fence' || t.type === 'code_block') {
      const of = items[items.length - 1];
      if (of && !of.text) of.text = t.type === 'fence' ? t.info : t.content.split('\n')[0];
      blocks.push(`${t.type} ${t.type === 'inline' ? t.content.replace(/\n\s+/g, '\n') : t.content}`);
    }
  }
  return { items, numbers, blocks: blocks.join('|') };
}
/** All but the indents, the numbers and the signs of the items. */
const words = (text: string): string => text.replace(/[ \t]/g, '').replace(/^(>*)(?:\d+[.)]|[-*+])*/gm, '$1');

const extensions = [EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), history(), markdown({ base: markdownLanguage, addKeymap: false })];
/** The state with its whole tree (a loaded machine: the parser has little time for each change). */
function whole(state: EditorState): EditorState {
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state.update({ selection: state.selection }).state;
}
function run(state: EditorState, command: StateCommand): EditorState {
  let out = state;
  command({ state, dispatch: (tr) => { out = tr.state; } });
  return out === state ? state : whole(out);
}

/** A line as it is written: in a quote, or its indent with tabs. */
const written = (text: string, quote: string, tabs: boolean): string => {
  const spaces = /^ */.exec(text)![0].length;
  return tabs ? '\t'.repeat(spaces >> 2) + ' '.repeat(spaces % 4) + text.slice(spaces) : quoted(quote, text);
};

/** What is wrong with what the keys make of random lists: the kind of fault, the text with its selection, and what came of it. */
function faults(seed: number, texts: number, { uneven = false, tabs = false, signs = ['.', '-'] } = {}): string[] {
  const r = random(seed), wrong: string[] = [];
  let checked = 0;
  for (let n = 0; n < texts; n++) {
    let id = 0;
    const quote = tabs ? '' : r.pick(['', '', '', '', '> ', '>']), lines = list(r, { signs, uneven, step: r.chance(0.1) ? 0 : r.chance(0.05) ? 4 : 1 }, () => id++);
    const text = lines.map((l) => written(l.text, quote, tabs)).join('\n');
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
      if (!picked.length) continue;
      // (a text or code in another quote than the items is moved line by line, as ever)
      const full = [...chosen].filter((l) => lines[l].text), quotes = new Set(full.map((l) => /^[\s>]*/.exec(doc.line(l + 1).text)![0].replace(/\s/g, '')));
      if (quotes.size > 1 && full.some((l) => !lines[l].item)) continue;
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
        if (key === 'Tab') wrongIf(moved[picked[0]] !== 1 && before.items[picked[0]].prev >= 0, 'the first one is not under the one above it');
        else wrongIf(picked.some((k) => before.items[k].own > 1 && moved[k] === 0 && ![k, ...around(k)].some(indented)), 'one has not gone out');
        wrongIf(after.items.some(({ ordered, number, prev }, k) => {
          const { number: old, prev: was } = before.items[k];
          if (picked.includes(k) || !ordered || number === old || prev !== was) return false;
          if (prev >= 0) return after.items[prev].number === before.items[prev].number;
          // (the first of a list: where the preview would see no item with the old one)
          const { from, to, text } = state.doc.line(begins[k] + 1);
          return number !== 1 || read(done.slice(0, from) + text.replace(/\d+/, String(old)) + done.slice(to)).items.length === before.items.length;
        }), 'a number that is not selected has changed for nothing');
        // What is not selected is moved with what it is in, or because an item that went out has it now, or a number got another length.
        const other = (k: number): boolean => picked.includes(k) || String(after.items[k].number).length !== String(before.items[k].number).length;
        const carried = (k: number): boolean => {
          for (let i = k - 1, { depth } = before.items[k]; i >= 0; i--) {
            const above = before.items[i];
            if (above.depth < depth ? other(i) : above.depth === depth && key === 'Shift-Tab' && picked.includes(i) && (above.own > 1 || indented(i))) return true;
            depth = Math.min(depth, above.depth);
          }
          return false;
        };
        const indent = (line: string): string => /^[\s>]*/.exec(line)![0];
        const strayed = lines.flatMap((l, i) => {
          const k = begins.filter((line) => line <= i).length - 1;
          return l.text && !chosen.has(i) && !(l.item ? carried(k) : other(k) || carried(k)) && indent(state.doc.line(i + 1).text) !== indent(doc.line(i + 1).text) ? [i] : [];
        });
        // (in an uneven list something can stand so far in that it would be in the item that went out)
        const stayed = (): string => done.split('\n').map((line, i) => (strayed.includes(i) ? indent(doc.line(i + 1).text) + line.slice(indent(line).length) : line)).join('\n');
        wrongIf(strayed.length > 0 && (!uneven || JSON.stringify(read(stayed())) === JSON.stringify(after)), 'what is not selected has moved for nothing');
        wrongIf(done !== text && run(state, undo).doc.toString() !== text, 'not one step to undo');
        // The two keys take each other back. Not where a list loses the number that it began with, because another one goes on there or an item
        // of it has gone; nor where something is too far in to stay where it was (a z).
        if (uneven || tabs || !counted || / z\d/.test(text) || before.items.some(({ ordered, prev, number }, k) => {
          const now = after.items[k], moves = picked.includes(k);
          return ordered && prev < 0 && ((number !== 1 && (moves || now.prev >= 0)) || (number !== now.number && !moves));
        })) continue;
        const back = key === 'Tab' ? dedentListItem : indentListItem, same = (text: string): string => text.replace(/>(?=\S)/g, '> ');
        const wrongIfNot = (is: boolean): void => wrongIf(is && same(run(state, back).doc.toString()) !== same(text), 'the other key does not take it back');
        // One item with all that is in it, or several side by side, that Tab has moved under another one.
        if (key === 'Tab' && ranges.length === 1 && picked.every((k) => moved[k] > 0)) {
          const top = before.items[picked[0]].depth;
          let last = picked[picked.length - 1] + 1;
          while (last < begins.length && before.items[last].depth > top) last++;
          const all = lines.slice(begins[picked[0]], begins[last] ?? lines.length).every((l, i) => !l.text || chosen.has(begins[picked[0]] + i));
          wrongIfNot(all && picked.every((k) => before.items[k].depth >= top));
        }
        // One cursor: the first item of the outermost list, with Tab; and any that Shift-Tab has moved out. (Not from behind a marker wider
        // than 3, where what is in it was too far in, too; nor above an empty item, which is a part of the text right above it now, or a line
        // of its text with less indent, which stays where it is, but not with more than that on the way back.)
        else if (chosen.size === 1) {
          const [k] = picked, line = begins[k] + 1;
          wrongIfNot(before.items[k].own === 1 ? key === 'Tab' : key === 'Shift-Tab' && indent(doc.line(line).text).length - indent(state.doc.line(line).text).length <= 3
            && !/^[\s>]*(?:[-*+]|\d+[.)])\s*(?:c\d+)?$/.test(lines[line]?.text ?? ''));
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(texts);
  return wrong.sort((a, b) => a.length - b.length).slice(0, 3);
}

/** All that the editor has for a key, in turn. */
function press(state: EditorState, name: string): EditorState {
  for (const { key, run: plain, shift } of structuralKeymap) {
    const command = (name === `Shift-${key}` ? shift : name === key ? plain : undefined) as StateCommand | undefined, next = command ? run(state, command) : state;
    if (next !== state) return next;
  }
  return state;
}

/** What is wrong with what Enter makes of an item in a random list that has lost its text and has no other item in it: it goes out by
 *  one level, or its line is empty; no other item changes its level, and the numbers are the ones shown. With the cursor in front of
 *  its marker it is not left. */
function wronglyLeft(seed: number, texts: number, { signs = ['.', '-'], uneven = false, tabs = false }: { signs?: readonly string[]; uneven?: boolean; tabs?: boolean } = {}): string[] {
  const r = random(seed), wrong: string[] = [];
  let checked = 0;
  for (let n = 0; n < texts; n++) {
    let id = 1;
    const quote = tabs ? '' : r.pick(['', '', '> ', '>']), lines = list(r, { signs, uneven, step: 1 }, () => id++), begins = lines.flatMap((l, i) => (l.item ? [i] : []));
    for (let rep = 0; rep < 3; rep++) {
      const k = r.int(begins.length), line = begins[k];
      if (!/ i\d+$/.test(lines[line].text) || /^[\s>]*(?:- )?[c|]/.test(lines[line + 1]?.text ?? '')) continue;   // (its first line is all the text that it has)
      const all = lines.map((l, i) => written(i === line ? l.text.replace(/i\d+$/, '') : l.text, quote, tabs && r.chance(0.7))), text = all.join('\n');
      const anchor = all.slice(0, line + 1).join('\n').length, at = (anchor: number): EditorState => whole(EditorState.create({ doc: text, selection: { anchor }, extensions }));
      /** With a text typed at the cursor. */
      const typed = (state: EditorState): Read => read(state.update(state.replaceSelection('i0')).state.doc.toString());
      const before = typed(at(anchor)), item = before.items[k];
      // (a number that gains a digit puts what is in its item out of it; and a z can be code, or not, elsewhere)
      if (before.items.length !== begins.length || before.items.some((i) => !/^(\[ \] )?i\d+$/.test(i.text) || /^9+$/.test(String(i.number))) || / z\d/.test(text)) continue;
      // (what is in it stays where it stands)
      if (before.items[k + 1]?.depth > item.depth) continue;
      // (In an uneven list the next one can be in this one as long as that has no text, or in the one above without it.)
      const depths = (items: Item[]): string => items.map(({ depth }) => depth).join(), without = all.map((l, i) => (i === line ? l.slice(0, l.lastIndexOf('>') + 1) : l)).join('\n');
      if (uneven && (depths(read(text).items) !== depths(before.items) || (item.own === 1 && depths(read(without).items) !== depths(before.items.filter((i) => i !== item))))) continue;
      checked++;
      const state = press(at(anchor), 'Enter'), done = state.doc.toString(), after = item.own === 1 ? read(done) : typed(state), now = after.items.map(({ text, depth }) => ({ text, depth }));
      const bare = (text: string): string => text.replace(/\[ \] /g, '');   // (it can be a task now, or no longer)
      const wrongIf = (is: boolean, what: string): void => { if (is) wrong.push(`${what}\n${text}\n${anchor}\n→\n${done}`); };
      const front = at(anchor - all[line].length + r.int(all[line].search(/[^\s>]/) + 1));
      wrongIf(run(front, leaveListItem) !== front, `it is left with the cursor at ${front.selection.main.head}, too`);
      if (item.own === 1) now.splice(k, 0, { text: 'i0', depth: item.depth - 1 });   // (its line is empty)
      wrongIf(now.length !== begins.length || now.some(({ text, depth }, i) => (i === k ? bare(text) !== 'i0' : text !== before.items[i].text) || depth !== before.items[i].depth - (i === k ? 1 : 0)), 'an item is lost, or has another level');
      wrongIf(words(bare(done)) !== words(bare(text)), 'something else has changed');
      wrongIf(before.numbers.every(by(1)) && !after.numbers.every(by(1)), 'a number is not the one shown');
      wrongIf(run(state, undo).doc.toString() !== text, 'not one step to undo');
    }
  }
  expect(checked).toBeGreaterThan(texts / 2);
  return wrong.sort((a, b) => a.length - b.length).slice(0, 3);
}

/** What is wrong with lists that are typed with the keys only, where each key means one thing: the keys, the text, and its items. With
 *  several `signs` an item gets another marker now and then: Backspace, and that. */
function mistyped(seed: number, texts: number, ...signs: string[]): string[] {
  const r = random(seed), wrong: string[] = [];
  for (let n = 0; n < texts; n++) {
    const sign = r.pick(signs), quote = r.pick(['', '', '> ', '> > ']), begin = `${quote}${sign} `, items = [{ depth: 1, text: '' }], keys = [begin];
    let state = whole(EditorState.create({ doc: begin, selection: { anchor: begin.length }, extensions })), left = false;
    const type = (text: string): void => {
      state = whole(state.update(state.replaceSelection(text)).state);
      items[items.length - 1].text += text;
    };
    for (let i = 5 + r.int(40); i > 0 && !left; i--) {
      const item = items[items.length - 1];
      const key = r.pick(item.text ? ['Enter', 'Enter', 'Enter', 'Enter', 'Enter', 'Tab', 'Shift-Tab', 'text'] : ['text', 'text', 'text', 'text', 'Tab', 'Tab', 'Tab', 'Shift-Tab', ...(r.chance(0.3) ? ['Enter'] : []), ...(signs.length > 1 && items.length > 1 ? ['Backspace'] : [])]);
      keys.push(key);
      if (key === 'text') { type(`i${n}`); continue; }
      state = press(state, key);
      if (key === 'Backspace') {
        keys.push(`${r.pick(signs)} `);
        state = whole(state.update(state.replaceSelection(keys[keys.length - 1])).state);
        item.depth = 1;
      }
      else if (key === 'Shift-Tab') item.depth = Math.max(1, item.depth - 1);
      else if (key === 'Tab') item.depth += items.slice(0, -1).reverse().find(({ depth }) => depth <= item.depth)?.depth === item.depth ? 1 : 0;
      else if (item.text) items.push({ depth: item.depth, text: '' });
      else if (item.depth > 1) item.depth--;
      else left = !!items.pop();   // (an empty one of the outermost list: that ends the list)
    }
    if (!left) type('end');
    const text = state.doc.toString(), found = read(text).items.map(({ depth, text }) => `${depth} ${text}`).join(), meant = items.map(({ depth, text }) => `${depth} ${sign.slice(2)}${sign.slice(2) && ' '}${text}`).join();
    if (found !== meant || (left && text !== quote && !text.endsWith(`\n${quote}`))) wrong.push(`${keys.join(' ')}\n${text}\nmeant: ${meant}\nfound: ${found}`);
  }
  return wrong.sort((a, b) => a.length - b.length).slice(0, 3);
}

describe('Tab and Shift-Tab in random lists: nothing is lost, one level, the right numbers, one step to undo', () => {
  it('evenly indented', () => expect(faults(1, 300)).toEqual([]));
  it('unevenly, and with other signs in between', () => expect(faults(2, 400, { uneven: true, signs: ['.', '.', ')', '-', '*'] })).toEqual([]));
  it('indented with tabs', () => expect(faults(3, 200, { tabs: true })).toEqual([]));
  it('bullets and tasks only', () => expect(faults(4, 300, { signs: ['-'] })).toEqual([]));
  it('… of three kinds, unevenly', () => expect(faults(5, 300, { uneven: true, signs: ['-', '*', '+'] })).toEqual([]));
  it('… indented with tabs', () => expect(faults(6, 200, { tabs: true, signs: ['-'] })).toEqual([]));
});

describe('Enter on an empty item in random lists: it goes out by one level, and nothing else changes its own', () => {
  it.each([['bullets', 10, ['-']], ['numbers', 11, ['.']], ['both', 12, ['.', '-']], ['other signs', 13, ['.', ')', '-', '*']]] as const)('%s', (_, seed, signs) => expect(wronglyLeft(seed, 400, { signs })).toEqual([]));
  it('uneven lists', () => expect(wronglyLeft(15, 400, { uneven: true })).toEqual([]));
  it('lists that are indented with tabs in some of their lines', () => expect(wronglyLeft(16, 400, { tabs: true })).toEqual([]));
});

describe('lists typed at random with Enter, Tab and Shift-Tab: each key means one level, one item, or the end of the list', () => {
  it.each([['-', 7], ['- [ ]', 8], ['1.', 9]] as const)('%s', (sign, seed) => expect(mistyped(seed, 400, sign)).toEqual([]));
  it('of several kinds', () => expect(mistyped(14, 600, '-', '1.', '*', '1)')).toEqual([]));
});
