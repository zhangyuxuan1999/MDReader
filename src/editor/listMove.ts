// src/editor/listMove.ts — Tab and Shift-Tab in lists: the indent of the items, and the numbers that depend on it
// (CONTRACT §12.14 (p)).
import { countColumn, type ChangeSpec, type EditorState, type Line, type StateCommand, type Text } from '@codemirror/state';
import { indentLess, indentMore, isolateHistory } from '@codemirror/commands';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { language, syntaxTree } from '@codemirror/language';
import { forEachSelectedLine, listMarkerWidth, quotedText, quotePrefixLength } from './commands';

// (typed via the tree itself so no @lezer/common import is needed)
type Node = ReturnType<typeof syntaxTree>['topNode'];

/** Where an item stands: the columns of its marker and of the text behind it, counted from the text of the quote around
 *  the list, and its number. */
interface Place { column: number; text: number; number: number }

/** An item: where it will stand, but for the digits that numbers gain or lose. */
interface Item extends Place {
  /** Where it stands now, and the number that its list begins with. */
  was: Place;
  start: number;
  /** 1 where its list counts up, 0 where it repeats the number; unknown where it has no other item, or leaves out a number. */
  step?: number;
  line: number;
  selected: boolean;
  ordered: boolean;
  /** `.` or `)`; or the bullet. */
  sign: string;
  /** What those digits add to the column of everything in it. */
  extra: number;
  /** Its level, from 1; and the level of the item that takes what it leaves behind. */
  level: number;
  heir: number;
}

const MAX_NUMBER = 999_999_999;   // (Markdown reads nine digits)
/** What a line with a numbered item begins with. (It may still be text, or code.) */
const NUMBERED_RE = /^\s*\d{1,9}[.)](?:\s|$)/;
const isList = (n: Node): boolean => n.name === 'OrderedList' || n.name === 'BulletList';

/** The next sibling, or the one before; the signs of a quote stand between its blocks. */
function beside(node: Node, side: 'nextSibling' | 'prevSibling'): Node | null {
  let n = node[side];
  while (n?.name === 'QuoteMark') n = n[side];
  return n;
}

/** The selected lines; and those of them that begin an item which the key can move. */
interface Selected { lines: Set<number>; items: Set<number> }

/**
 * The changes that Tab (`inward`) or Shift-Tab makes in the list `top` and those right beside it. Every selected item goes
 * under the one above it, or out of the one that it is in, and takes along its text and what is selected of it. What is not
 * selected keeps its level: it is moved only as far as that needs. Then the numbers that this concerns are set: a list that
 * begins there begins with 1 (right below a text no other number begins one), any other goes on counting; and what is in an
 * item whose number gains or loses a digit moves with its text.
 */
function moveItems(doc: Text, top: Node, selected: Selected, inward: boolean, done: Set<number>): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  let quotes = 0;
  for (let n = top.parent; n; n = n.parent) if (n.name === 'Blockquote') quotes++;

  const zero: Place = { column: 0, text: 0, number: 0 };
  const root: Item = { ...zero, was: zero, start: 0, line: 0, selected: false, ordered: false, sign: '', extra: 0, level: 0, heir: 0 };
  /** The items that the next line can be in, by their levels, as they will stand. */
  const open = [root];
  /** Where something goes that is not selected and stands at `column` in `item`: the level of what it will be in, and the column. */
  const stay = (column: number, item: Item): { level: number; column: number } => {
    const inside = item.selected && open[item.level] === item && column >= item.text;
    const level = inside ? item.level : item.heir, next = open[level + 1];
    // In an item that is moved nothing is that need not be, so that Tab and Shift-Tab take each other back.
    if (inside && (!next || next.column === next.was.column)) return { level, column: Math.min(column, item.text + 3) };
    return { level, column: open[level].text + column - item.was.text };
  };
  /** The last column in the item of a level that is not in the item before it there. */
  const beforeNext = (level: number): number => {
    const next = open[level + 1];
    return next ? next.text + next.extra - open[level].extra - 1 : Infinity;
  };

  /** Moves what stands behind the indent of a line, which begins at `at`; from the column `own` on this is a part of the text. */
  const shift = ({ text, from }: Line, at: number, by: number, own = Infinity): void => {
    if (by === 0) return;
    let end = at;
    while (/[ \t]/.test(text.charAt(end)) && countColumn(text, 4, end) < own) end++;
    if (!text.slice(at, end).includes('\t')) {
      const sign = text[at - 1] === '>' ? 1 : 0;   // (that takes the first space with it)
      changes.push(by > 0 ? { from: from + at, insert: ' '.repeat(by + sign) } : { from: from + at, to: from + at - by });
      return;
    }
    const to = countColumn(text, 4, end) + by;
    let keep = at;
    while (keep < end && countColumn(text, 4, keep + 1) <= to) keep++;
    changes.push({ from: from + keep, to: from + end, insert: ' '.repeat(to - countColumn(text, 4, keep)) });
  };

  const markerOf = (item: Node): string => {
    const { from, to } = item.getChild('ListMark') as Node;
    return doc.sliceString(from, to);
  };

  const enter = (node: Node, parent: Item, prev: Item | null): Item => {
    const mark = node.getChild('ListMark') as Node, old = markerOf(node), next = beside(node, 'nextSibling');
    const line = doc.lineAt(mark.from), behind = line.text.slice(mark.to - line.from);
    const { at, column: base } = quotedText(line.text, quotes, true) as { at: number; column: number };
    /** The column of its text when a marker of `size` characters stands in `column`. */
    const textAt = (column: number, size: number): number => {
      const end = base + column + size;
      let to = end;
      for (const c of (/^[ \t]*/.exec(behind) as RegExpExecArray)[0]) to += c === '\t' ? 4 - (to % 4) : 1;
      return (to > end + 4 || !/\S/.test(behind) ? end + 1 : to) - base;   // (code, or nothing behind it)
    };
    const column = countColumn(line.text, 4, mark.from - line.from) - base, ordered = /\d/.test(old);
    const was: Place = { column, text: textAt(column, old.length), number: ordered ? parseInt(old, 10) : 0 };
    const step = prev ? was.number - prev.was.number : next ? parseInt(markerOf(next), 10) - was.number : NaN;
    const item: Item = {
      ...was, was, start: prev ? prev.start : was.number, step: step === 0 || step === 1 ? step : undefined,
      line: line.number, selected: selected.items.has(line.number), ordered, sign: old.slice(-1), extra: 0, level: 0, heir: 0,
    };

    const first = !/\S/.test(line.text.slice(at, mark.from - line.from));   // else it stands behind the marker of its parent
    const along = !first || (item.selected && parent.selected && open[parent.level] === parent);
    let { level, column: to } = along ? { level: parent.level, column: parent.text + column - parent.was.text } : stay(column, parent);
    let deeper = along && parent.heir < parent.level;
    if (item.selected && !along) {
      const above: Item | undefined = open[level + 1];   // the item that stands before it now, in the same one
      if (!inward) {
        to = parent.column;
        level = Math.max(0, parent.level - 1);
      } else if (above && !above.selected) {
        to = above.text;
        level++;
        deeper = true;
      } else if (above && above.column !== above.was.column) to = above.column;   // (goes where that one went)
      else if (was.text <= 3) to = was.text;   // none to go under: moved in as far as it stays an item
    }
    to = Math.min(to, beforeNext(level));
    const into = open[level];
    let last: Item | undefined = open[level + 1];
    if (ordered && item.selected && into !== parent && last?.ordered) item.sign = last.sign;
    if (last?.sign !== item.sign) last = undefined;   // (another list)
    if (ordered) {
      if (!last) item.number = into === parent ? item.start : 1;
      else if (last !== prev || into !== parent) item.number = last.number + (item.step = last.step ?? item.step ?? 1);
      else if (item.step !== undefined) item.number = last.number + item.step;
      item.number = Math.min(item.number, MAX_NUMBER);
    }

    const marker = item.number === was.number ? old.slice(0, -1) + item.sign : `${item.number}${item.sign}`;
    item.column = to;
    item.text = textAt(to, old.length);
    item.extra = textAt(to + into.extra, marker.length) - item.text;
    item.level = level + 1;
    item.heir = deeper ? level : level + 1;
    if (first) shift(line, at, to + into.extra - column);
    if (marker !== old) changes.push({ from: mark.from, to: mark.to, insert: marker });
    open.length = level + 1;
    open.push(item);
    return item;
  };

  /** A block of an item that is no list; it is moved as a whole. */
  const block = (node: Node, item: Item): void => {
    const first = doc.lineAt(node.from).number, last = doc.lineAt(node.to).number;
    // With the item goes its first block, what is selected of it, and what would be a mere text if it stayed behind: indented
    // code, and a table right below a line.
    let moves = beside(node, 'prevSibling')?.name === 'ListMark' || node.name === 'CodeBlock' || (node.name === 'Table' && /[^\s>]/.test(doc.line(first - 1).text));
    for (let n = first; n <= last; n++) moves ||= selected.lines.has(n);
    let by = 0, least = 0, own = 0;
    for (let n = first; n <= last; n++) {
      const line = doc.line(n), quoted = quotedText(line.text, quotes, n === item.line);
      if (!quoted) continue;   // (it goes on without the sign of the quote)
      const indent = quoted.at + (/^[ \t]*/.exec(line.text.slice(quoted.at)) as RegExpExecArray)[0].length;
      const column = n === item.line ? item.was.text : countColumn(line.text, 4, indent) - quoted.column;
      if (n === first) {
        const place = moves && open[item.level] === item ? { level: item.level, column: item.text + column - item.was.text } : stay(column, item);
        const { text, extra } = open[place.level];
        by = Math.min(place.column, beforeNext(place.level)) + extra - column;
        least = text + extra;
        own = Math.min(column, item.was.text + 4);
        if (n !== item.line) open.length = place.level + 1;
      }
      if (n !== item.line && column >= item.was.text) shift(line, quoted.at, Math.max(by, least - column), quoted.column + own);   // (else a lazy line)
    }
  };

  const walk = (list: Node, parent: Item): void => {
    let prev: Item | null = null;
    for (let n = list.firstChild; n; n = n.nextSibling) {
      if (n.name !== 'ListItem') continue;
      prev = enter(n, parent, prev);
      for (let b = n.firstChild; b; b = b.nextSibling) {
        if (isList(b)) walk(b, prev);
        else if (b.name !== 'ListMark' && b.name !== 'QuoteMark') block(b, prev);
      }
    }
  };
  let list = top;
  for (let n = beside(top, 'prevSibling'); n && isList(n); n = beside(n, 'prevSibling')) list = n;
  for (let n: Node | null = list; n && isList(n); n = beside(n, 'nextSibling')) {
    done.add(n.from);
    walk(n, root);
  }
  return changes;
}

/** The outermost list around a node: in the same quote, and beyond it when an item there moves, too. */
function outermost(doc: Text, node: Node | null, selected: Selected): Node | null {
  let list: Node | null = null, quoted = false;
  for (let n = node; n; n = n.parent) {
    if (n.name === 'Blockquote') quoted = true;
    else if (n.name === 'ListItem' && (!list || !quoted || selected.items.has(doc.lineAt((n.getChild('ListMark') as Node).from).number))) {
      list = n.parent;
      quoted = false;
    }
  }
  return list;
}

/** One line by itself: by the width of its own marker, which nests a bullet under the one above it, or by 2. */
function moveLine(line: Line, inward: boolean): ChangeSpec[] {
  // Inside a blockquote the indentation goes after the "> " prefix, never before it.
  const q = quotePrefixLength(line.text), from = line.from + q, rest = line.text.slice(q);
  if (inward) return [{ from, insert: ' '.repeat((listMarkerWidth(line.text) ?? q + 2) - q) }];
  const width = Math.min((/^ */.exec(rest) as RegExpExecArray)[0].length, listMarkerWidth(rest.trimStart()) ?? 2);
  return width > 0 ? [{ from, to: from + width }] : [];
}

/** What Tab or Shift-Tab changes in the selected lines when one of them begins a numbered item; else null. */
function moveNumbered(state: EditorState, lines: readonly Line[], inward: boolean): ChangeSpec[] | null {
  if (!state.facet(language) || !lines.some((line) => NUMBERED_RE.test(line.text.slice(quotePrefixLength(line.text))))) return null;
  // The text is read afresh: the editor's own tree may not reach its end, and one that was kept over a change can have a quote in two
  // parts (behind a line of it with a space and no text), and so a list, too.
  const { doc } = state, tree = markdownLanguage.parser.parse(doc.toString());
  const selected: Selected = { lines: new Set(lines.map((line) => line.number)), items: new Set() };
  /** The lines with a text, what each begins with, and the list that this is in. */
  const texts = lines.flatMap((line) => {
    const q = quotePrefixLength(line.text), indent = line.text.slice(q).search(/\S/);
    if (indent < 0) return [];
    const node = tree.resolve(line.from + q + indent, 1);
    // (An item with no indent cannot go out: Shift-Tab passes over it, and what is selected in it goes out by itself.)
    if (node.name === 'ListMark' && (inward || indent > 0)) selected.items.add(line.number);
    return [{ line, node }];
  }).map((text) => ({ ...text, list: outermost(doc, text.node, selected) }));
  if (!texts.some(({ node }) => node.name === 'ListMark' && node.parent?.parent?.name === 'OrderedList')) return null;

  const changes: ChangeSpec[] = [], done = new Set<number>();
  for (const { node, list } of texts) if (list && node.name === 'ListMark' && !done.has(list.from)) changes.push(...moveItems(doc, list, selected, inward, done));
  for (const { line, list } of texts) if (!list || !done.has(list.from)) changes.push(...moveLine(line, inward));
  return changes;
}

/** Is the main cursor in an item of a list? */
function inListItem(state: EditorState): boolean {
  let n: Node | null = syntaxTree(state).resolveInner(state.selection.main.head, -1);
  while (n && n.name !== 'ListItem') n = n.parent;
  return n !== null;
}

const move = (inward: boolean): StateCommand => (target) => {
  const { state } = target, lines: Line[] = [];
  forEachSelectedLine(state, (line) => lines.push(line));
  const numbered = moveNumbered(state, lines, inward);
  if (!numbered && !inListItem(state)) return (inward ? indentMore : indentLess)(target);
  const changes = state.changes(numbered ?? lines.flatMap((line) => moveLine(line, inward)));
  if (changes.empty) return false;
  // A cursor in front of a number stays there; and a key is a step of its own, however fast the next one comes.
  const more = numbered ? { selection: state.selection.map(changes, 1), annotations: isolateHistory.of('full') } : {};
  target.dispatch(state.update({ changes, userEvent: inward ? 'input.indent' : 'delete.dedent', ...more }));
  return true;
};

/** Tab: moves the selected list items under the one above them; outside of a list it indents the lines. */
export const indentListItem: StateCommand = move(true);
/** Shift-Tab: moves the selected list items out of the one that they are in. */
export const dedentListItem: StateCommand = move(false);
