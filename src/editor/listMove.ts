// src/editor/listMove.ts — Tab and Shift-Tab in lists, and Enter on an empty item: the indent of the items, and the numbers that
// depend on it (CONTRACT §12.14 (p)).
import { ChangeSet, countColumn, type ChangeSpec, type EditorState, type Line, type StateCommand, type Text } from '@codemirror/state';
import { indentLess, indentMore, isolateHistory } from '@codemirror/commands';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { language, syntaxTree } from '@codemirror/language';
import { forEachSelectedLine, isEmptyItem, listMarkerWidth, quotedText, quotePrefixLength } from './commands';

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
  /** Of the outermost list, and stays in it: if it is selected, all that is in it goes along, so that Tab and Shift-Tab take each other back. */
  whole: boolean;
}

const MAX_NUMBER = 999_999_999;   // (Markdown reads nine digits)
/** What a line with an item begins with. (It may still be text, or code. With a full-width or a no-break space it always is.) */
const ITEM_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const isList = (n: Node): boolean => n.name === 'OrderedList' || n.name === 'BulletList';

/** What the parser tells of a text that it reads: how many blocks it is in, the innermost of them, and where the next line begins;
 *  and of that line. (Typed here so that no @lezer/markdown import is needed.) */
interface Block { depth: number; lineStart: number; parentType(): { name: string } }
interface BlockLine { depth: number; text: string; pos: number }

/** The editor's parser, but for one thing: right below a text of an item that a line is not in, any number begins a list, and a
 *  marker with nothing behind it does, too. The parser itself takes `2. c` below `- b` for a part of that text; Markdown and the
 *  preview do not. In the line that begins at `empty` there is an item right below any text of an item. */
const parserFor = (empty = -1): typeof markdownLanguage.parser => {
  const endLeaf = (cx: Block, line: BlockLine): boolean =>
    ITEM_RE.test(line.text.slice(line.pos)) && (line.depth < cx.depth || (cx.lineStart === empty && cx.parentType().name === 'ListItem'));
  return (markdownLanguage.parser as unknown as { configure(spec: object): typeof markdownLanguage.parser }).configure({ parseBlock: [{ name: 'ItemBelowText', endLeaf }] });
};
const parser = parserFor();

/** The next sibling, or the one before; the signs of a quote stand between its blocks. */
function beside(node: Node, side: 'nextSibling' | 'prevSibling'): Node | null {
  let n = node[side];
  while (n?.name === 'QuoteMark') n = n[side];
  return n;
}

function markerOf(doc: Text, item: Node): string {
  const { from, to } = item.getChild('ListMark') as Node;
  return doc.sliceString(from, to);
}

/** The selected lines; and those of them that begin an item which the key can move. */
interface Selected { lines: Set<number>; items: Set<number> }

/**
 * The changes that Tab (`inward`) or Shift-Tab makes in the list `top` and those right beside it. Every selected item goes
 * under the one above it, or out of the one that it is in, and takes along its text and what is selected of it. What is not
 * selected keeps its level: it is moved only as far as that needs. Then the numbers that this concerns are set: a list that
 * begins there begins with 1 (right below a text no other number begins one), any other goes on counting, also behind a bullet
 * that now stands in it; and what is in an item whose number gains or loses a digit moves with its text.
 */
function moveItems(doc: Text, top: Node, selected: Selected, inward: boolean, done: Set<number>): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  let quotes = 0;
  for (let n = top.parent; n; n = n.parent) if (n.name === 'Blockquote') quotes++;

  const zero: Place = { column: 0, text: 0, number: 0 };
  const root: Item = { ...zero, was: zero, start: 0, line: 0, selected: false, ordered: false, sign: '', extra: 0, level: 0, heir: 0, whole: false };
  /** The items that the next line can be in, by their levels, as they will stand. */
  const open = [root];
  /** Where something goes that is not selected and stands at `column` in `item`: the level of what it will be in, and the column. */
  const stay = (column: number, item: Item): { level: number; column: number } => {
    const inside = item.selected && open[item.level] === item && column >= item.text;
    const level = inside ? item.level : item.heir, next = open[level + 1];
    // In an item that is moved nothing else moves that need not: the way back would not know how far it had been.
    if (inside && !item.whole && (!next || next.column === next.was.column)) return { level, column: Math.min(column, item.text + 3) };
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

  /** Does a text of `item` itself end right above a line? */
  const belowText = (line: Line, item: Item): boolean => {
    let n: Node | null = top.resolve(line.from - 1, -1);
    while (n && n.name !== 'Paragraph' && n.name !== 'Task') n = n.parent;
    return n?.parent?.name === 'ListItem' && doc.lineAt(n.parent.from).number === item.line;
  };

  const enter = (node: Node, parent: Item, prev: Item | null): Item => {
    const mark = node.getChild('ListMark') as Node, old = markerOf(doc, node), next = beside(node, 'nextSibling');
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
    const step = prev ? was.number - prev.was.number : next ? parseInt(markerOf(doc, next), 10) - was.number : NaN;
    const item: Item = {
      ...was, was, start: prev ? prev.start : was.number, step: step === 0 || step === 1 ? step : undefined,
      line: line.number, selected: selected.items.has(line.number), ordered, sign: old.slice(-1), extra: 0, level: 0, heir: 0, whole: false,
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
    if (last?.sign !== item.sign) last = into === parent && prev?.level === level + 1 ? prev : undefined;   // (another list; one that it cuts in two stays one)
    if (ordered) {
      // (what is not selected and does not stand right below a text can begin as it did)
      if (!last) item.number = into === parent || !(item.selected || prev || belowText(line, into)) ? item.start : 1;
      else if (last !== prev || (into !== parent && (item.selected || last.number !== last.was.number))) item.number = last.number + (item.step = last.step ?? item.step ?? 1);
      else if (item.step !== undefined) item.number = last.number + item.step;
      item.number = Math.min(item.number, MAX_NUMBER);
    }

    const marker = item.number === was.number ? old.slice(0, -1) + item.sign : `${item.number}${item.sign}`;
    item.column = to;
    item.text = textAt(to, old.length);
    item.extra = textAt(to + into.extra, marker.length) - item.text;
    item.level = level + 1;
    item.heir = deeper ? level : level + 1;
    item.whole = parent === root && into === root;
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

/** A line that begins no item, by itself: by 2, or by the width of its marker where it only looks like one (in code, or in a text). */
function moveLine(line: Line, inward: boolean): ChangeSpec[] {
  // Inside a blockquote the indentation goes after the "> " prefix, never before it.
  const q = quotePrefixLength(line.text), from = line.from + q, rest = line.text.slice(q), width = listMarkerWidth(rest.trimStart()) ?? 2;
  if (inward) return [{ from, insert: ' '.repeat(width) }];
  const spaces = (/^ */.exec(rest) as RegExpExecArray)[0].length;
  return spaces > 0 ? [{ from, to: from + Math.min(spaces, width) }] : [];
}

/** What Tab or Shift-Tab changes in the selected lines when one of them begins an item; else null. */
function moveInLists(state: EditorState, chosen: readonly Line[], inward: boolean): ChangeSet | null {
  if (!state.facet(language) || !chosen.some((line) => ITEM_RE.test(line.text.slice(quotePrefixLength(line.text))))) return null;
  // An item with no text yet is read with one (one space behind the marker, as it counts without): right below a text the parser may
  // see no item else.
  const typed = state.changes(chosen.flatMap(({ from, text }) => (isEmptyItem(text) ? { from: from + text.trimEnd().length, insert: ' x' } : [])));
  // The text is read afresh: the editor's own tree may not reach its end, and one that was kept over a change can have a quote in two
  // parts (behind a line of it with a space and no text), and so a list, too.
  const doc = typed.apply(state.doc), tree = parser.parse(doc.toString());
  const lines = chosen.map((line) => doc.line(line.number));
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
  if (!texts.some(({ node }) => node.name === 'ListMark')) return null;

  const changes: ChangeSpec[] = [], done = new Set<number>();
  for (const { node, list } of texts) if (list && node.name === 'ListMark' && !done.has(list.from)) changes.push(...moveItems(doc, list, selected, inward, done));
  for (const { line, list } of texts) if (!list || !done.has(list.from)) changes.push(...moveLine(line, inward));
  return ChangeSet.of(changes, doc.length).map(typed.invertedDesc);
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
  const items = moveInLists(state, lines, inward);
  if (!items && !inListItem(state)) return (inward ? indentMore : indentLess)(target);
  const changes = items ?? state.changes(lines.flatMap((line) => moveLine(line, inward)));
  if (changes.empty) return false;
  // A cursor in front of a marker stays there; and a key is a step of its own, however fast the next one comes.
  const more = items ? { selection: state.selection.map(changes, 1), annotations: isolateHistory.of('full') } : {};
  target.dispatch(state.update({ changes, userEvent: inward ? 'input.indent' : 'delete.dedent', ...more }));
  return true;
};

/** Tab: moves the selected list items under the one above them; outside of a list it indents the lines. */
export const indentListItem: StateCommand = move(true);
/** Shift-Tab: moves the selected list items out of the one that they are in. */
export const dedentListItem: StateCommand = move(false);

/** The items from `first` on go on with `number`, as far as they count up (from `last`, where that is given). */
function renumber(doc: Text, first: Node | null, number: number, last?: number): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  for (let n = first; n?.parent?.name === 'OrderedList'; n = beside(n, 'nextSibling')) {
    const { from, to } = n.getChild('ListMark') as Node, was = parseInt(doc.sliceString(from, to), 10);
    if (last !== undefined && was !== last + 1) break;
    last = was;
    changes.push({ from, to: to - 1, insert: String(number++) });
  }
  return changes;
}

/**
 * Enter on an empty item, with one cursor behind its marker and its box: the item leaves its list. In an item it goes on in the outer
 * list, with the marker that is next there; else its line is empty then, but for the signs of a quote. (CodeMirror's own puts an empty
 * line above the second item of a list first, and leaves that one only at the next Enter.) False where there is no such item.
 */
export const leaveListItem: StateCommand = ({ state, dispatch }) => {
  const { doc, selection: { ranges, main: { empty, head } } } = state, { from, text } = doc.lineAt(head);
  if (ranges.length > 1 || !empty || !isEmptyItem(text) || /\S/.test(text.slice(head - from)) || !state.facet(language)) return false;
  const at = from + text.search(/[^\s>]/), marker = text.slice(at - from), own = parseInt(marker, 10);
  // With no space behind it a `-` can be the line under a heading, and `1999.` the end of a sentence: a number is an item if the editor has one.
  if (!/\s$/.test(text) && !(/^\d+\D$/.test(marker) && syntaxTree(state).resolve(at, 1).name === 'ListMark')) return false;
  // (Read as Tab does. Right below a text of its own item only a bullet or a 1 begins a list.)
  const mark = parserFor(/^1?\D/.test(marker) ? from : -1).parse(doc.toString()).resolve(at, 1);
  if (mark.name !== 'ListMark') return false;
  const item = mark.parent as Node, list = item.parent as Node, outer = list.parent as Node, next = beside(item, 'nextSibling');
  let insert = text.slice(0, quotePrefixLength(text)), numbers = renumber(doc, next, own, own);
  if (outer.name === 'ListItem') {
    const above = (outer.getChild('ListMark') as Node).from, line = doc.lineAt(above), front = line.text.slice(0, above - line.from);
    // (A bullet goes on with its box, a number without one.)
    const [, sign, space = ' '] = /^(\d+\D|\D(?:[ \t]+\[[ xX]\](?=\s))?)( {1,4}(?=\S)|\t)?/.exec(line.text.slice(front.length)) as RegExpExecArray;
    const number = parseInt(sign, 10);
    // (A sign with a marker right behind it takes the first of the spaces that stand in its place then: one more, where no tab takes it.)
    insert = front.replace(/>([^\s>][^>]*)/g, '>$1 ').replace(/[^\s>]/g, ' ') + (number >= 0 ? `${number + 1}${sign.slice(-1)}` : sign.replace(/x/i, ' ')) + space;
    // What stands behind the item in its list is in the one that goes on then. It counts from 1, as behind a Shift-Tab (right below a text
    // no other number begins a list), or goes on in a list that the empty one has.
    const cut = beside(list, 'nextSibling'), last = item.lastChild;   // (a numbered list goes on behind a bullet that had cut it in two)
    const behind = next ?? (cut && /[^\s>]/.test(doc.line(doc.lineAt(cut.from).number - 1).text) ? cut.firstChild : null);
    const first = last?.name === 'OrderedList' ? parseInt(markerOf(doc, last.lastChild as Node), 10) + 1 : 1;
    numbers = [...renumber(doc, behind, first), ...renumber(doc, beside(outer, 'nextSibling'), number + 2, number)];
  }
  dispatch(state.update({ changes: [{ from, to: head, insert }, ...numbers], selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' }));
  return true;
};
