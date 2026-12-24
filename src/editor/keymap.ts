// src/editor/keymap.ts — CodeMirror key bindings. Shortcuts for our commands are derived from the
// registry (single source of truth: SPEC §8 table via commands.ts); structural bindings (Enter,
// Backspace, Tab) are fixed.
import { countColumn, EditorSelection, EditorState, Text, type Extension, type StateCommand } from '@codemirror/state';
import type { KeyBinding } from '@codemirror/view';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { ensureSyntaxTree, indentService, language, syntaxTree } from '@codemirror/language';
import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import type { CommandRegistry } from '../shared/types';
import { markerDeleteStart, quotedText } from './commands';
import { dedentListItem, indentListItem, leaveListItem } from './listMove';

export { dedentListItem, indentListItem };

type Tree = ReturnType<typeof syntaxTree>;   // (so no @lezer/common import is needed)

/** One binding per scope:'editor' command that has a shortcut; running goes through the registry. The key is the
 *  command's whether or not it may run now: a refused one (enabled() false — in 预览, CONTRACT §12.11, where a browser
 *  may leave the focus in the hidden editor) is consumed too, never handed on to CodeMirror's own binding for the same
 *  key (Mod-f: its search panel, Mod-Alt-g: its go-to-line dialog, Mod-i: selectParentSyntax). */
export function commandKeymap(registry: CommandRegistry): KeyBinding[] {
  const out: KeyBinding[] = [];
  for (const c of registry.list()) {
    if (c.scope !== 'editor' || !c.shortcut) continue;
    const id = c.id;
    out.push({ key: c.shortcut, run: () => { registry.run(id); return true; }, preventDefault: true });
  }
  return out;
}

/** Stable fingerprint of the editor-scope shortcut set, used to skip needless reconfigures. */
export function keymapSignature(registry: CommandRegistry): string {
  return registry
    .list()
    .filter((c) => c.scope === 'editor' && c.shortcut)
    .map((c) => `${c.id}=${c.shortcut}`)
    .join(',');
}

/**
 * Backspace directly after a list/task marker removes the marker together with its indentation
 * ("- 乙" → "乙", "- [ ] " → ""), instead of upstream deleteMarkupBackward's invisible blank
 * replacement. Anything else falls through to the upstream command (then the default keymap).
 * Regex-based, so it also works when the size gate has removed the markdown language.
 */
export const deleteListMarkerBackward: StateCommand = ({ state, dispatch }) => {
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length !== 1) return deleteMarkupBackward({ state, dispatch });
  const line = state.doc.lineAt(main.head);
  const start = markerDeleteStart(line.text.slice(0, main.head - line.from));
  if (start === null) return deleteMarkupBackward({ state, dispatch });
  dispatch(state.update({ changes: { from: line.from + start, to: main.head, insert: '' }, userEvent: 'delete.backward', scrollIntoView: true }));
  return true;
};

/** An opening code fence right behind the marker of a list item, or of an item in an item ("- ```bash", "1. - ~~~"): what
 *  stands before it, and the fence. */
const ITEM_FENCE_RE = /^([ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]{1,4})+)(?:`{3,}(?=[^`]*$)|~{3,})/;

/** A block of code with fences that is in an item of a list or in a quote: where it is, and in how many quotes. */
interface NestedCode { from: number; to: number; quotes: number }

/** The one that `pos` is in, behind its opening fence. */
function nestedCode(state: EditorState, tree: Tree, pos: number): NestedCode | null {
  // Where there is no tree (the size gate has removed the language, or the parser has not come as far yet) the line of the
  // cursor alone has to do.
  if (tree.length < pos) {
    const line = state.doc.lineAt(pos), m = ITEM_FENCE_RE.exec(line.text);
    return m && pos >= line.from + m[0].length ? { from: line.from + m[1].length, to: line.to, quotes: 0 } : null;
  }
  let code: Tree['topNode'] | null = null, quotes = 0;
  for (let n: Tree['topNode'] | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    // The outermost block of code: a list or a quote in it is a sample of Markdown.
    if (n.name === 'FencedCode') { code = n; quotes = 0; }
    else if (n.name === 'Blockquote') quotes++;
  }
  return code && code.parent?.name !== 'Document' && pos >= (code.firstChild?.to ?? 0) ? { from: code.from, to: code.to, quotes } : null;
}

/** What Enter does with one selection: what it replaces, and the lines that it puts there. */
interface NewLine { from: number; to: number; lines: readonly string[] }

/** CodeMirror's own Enter. */
function newLine(state: EditorState, from: number, to: number): NewLine {
  let out: NewLine = { from, to, lines: ['', ''] };
  insertNewlineAndIndent({
    state: state.update({ selection: { anchor: from, head: to } }).state,
    dispatch: (tr) => tr.changes.iterChanges((a, b, _a, _b, text) => { out = { from: a, to: b, lines: text.toJSON() }; }),
  });
  return out;
}

/**
 * Enter in such a block: CodeMirror's own in the code by itself, taken out of its item and its quote, where the language
 * counts its indent from (some, like Swift and Ruby, always count from column 0, and none knows of a `>`). Back in the
 * document each new line begins like the line of the fence, up to the column of the fence: with the signs of the quotes, and
 * spaces for the rest.
 */
function newLineIn(state: EditorState, code: NestedCode): (from: number, to: number) => NewLine {
  const { doc } = state, first = doc.lineAt(code.from), last = doc.lineAt(code.to).number;
  let before = '';
  for (const c of first.text.slice(0, code.from - first.from)) before += c === '\t' ? ' '.repeat(4 - (before.length % 4)) : c;
  const inset = before.length - (quotedText(first.text, code.quotes, true)?.column ?? 0);   // (of the fence, in the quote)
  const begin = before.replace(/>(?=[^ >]|$)/g, '> ').replace(/[^>]/g, ' ');   // (a sign takes the space behind it with it)

  /** What is not the code's: all in front of it, and what each of its lines begins with. */
  const around = [{ from: 0, to: code.from }], texts = [first.text.slice(code.from - first.from)];
  for (let n = first.number + 1; n <= last; n++) {
    const { from, text } = doc.line(n), { at, column } = quotedText(text, code.quotes) ?? { at: 0, column: 0 };
    let to = at;
    while (/[ \t]/.test(text.charAt(to)) && countColumn(text, 4, to + 1) - column <= inset) to++;
    around.push({ from, to: from + to });
    texts.push(text.slice(to));
  }
  const out = state.changes(around), back = out.invertedDesc;
  const alone = (lang: Extension): EditorState => EditorState.create({ doc: Text.of(texts), extensions: [lang, EditorState.tabSize.of(state.tabSize)] });
  let own = alone([state.facet(language) ?? [], state.facet(indentService).map((f) => indentService.of(f))]);
  // Too much code for that: the indent of the line above is repeated. (From half a tree the language would answer for some line far above.)
  if (!ensureSyntaxTree(own, own.doc.length, 50)) own = alone([]);

  return (from, to) => {
    const done = newLine(own, out.mapPos(from), out.mapPos(Math.min(to, code.to)));
    const line = doc.lineAt(from), end = doc.lineAt(to), ownLine = own.doc.lineAt(done.from);
    let start = back.mapPos(done.from, 1);
    // A line that stays empty keeps the signs of the quotes only; the cursor may stand among them.
    if (done.from === ownLine.from) start = Math.max(line.from + line.text.slice(0, start - line.from).lastIndexOf('>') + 1, /\S/.test(ownLine.text) ? from : 0);
    // (A selection can end behind the code: the signs of the quotes are not doubled there, either.)
    const rest = to > code.to ? Math.max(to, end.from + (quotedText(end.text, code.quotes)?.at ?? 0)) : back.mapPos(done.to, 1);
    return { from: start, to: rest, lines: done.lines.map((text, i) => (i ? begin + text : '')) };
  };
}

/**
 * Enter in code that is in an item of a list or in a quote (CONTRACT §12.14 (p)): the new line stays in there, and never
 * stands left of the fence, else the code ends at it. insertNewlineContinueMarkup does nothing in code, and
 * insertNewlineAndIndent knows neither a marker nor the sign of a quote: it repeats the indent of the line, or asks the
 * language of the code.
 */
export const newlineInItemCode: StateCommand = ({ state, dispatch }) => {
  const { ranges } = state.selection;
  const tree = ensureSyntaxTree(state, ranges[ranges.length - 1].from, 50) ?? syntaxTree(state);
  if (!ranges.some((r) => nestedCode(state, tree, r.from))) return false;
  const blocks = new Map<number, ReturnType<typeof newLineIn>>();
  dispatch(state.update(state.changeByRange(({ from, to }) => {
    const code = nestedCode(state, tree, from);
    if (code && !blocks.has(code.from)) blocks.set(code.from, newLineIn(state, code));
    const done = code ? blocks.get(code.from)!(from, to) : newLine(state, from, to);
    return { changes: { from: done.from, to: done.to, insert: Text.of(done.lines) }, range: EditorSelection.cursor(done.from + 1 + done.lines[1].length) };
  }), { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

export const structuralKeymap: readonly KeyBinding[] = [
  // (First: where the editor's own parser takes a text for code, an empty item is one still.)
  { key: 'Enter', run: leaveListItem },
  { key: 'Enter', run: newlineInItemCode },
  { key: 'Enter', run: insertNewlineContinueMarkup },
  { key: 'Backspace', run: deleteListMarkerBackward },
  { key: 'Tab', run: indentListItem, shift: dedentListItem, preventDefault: true },
];
