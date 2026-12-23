// src/editor/keymap.ts — CodeMirror key bindings. Shortcuts for our commands are derived from the
// registry (single source of truth: SPEC §8 table via commands.ts); structural bindings (Enter,
// Backspace, Tab) are fixed.
import { ChangeSet, countColumn, Text, type ChangeSpec, type EditorState, type StateCommand } from '@codemirror/state';
import type { KeyBinding } from '@codemirror/view';
import { indentLess, indentMore, insertNewlineAndIndent } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import type { CommandRegistry } from '../shared/types';
import { forEachSelectedLine, listMarkerWidth, markerDeleteStart, quotePrefixLength } from './commands';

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

function inListItem(state: EditorState): boolean {
  // (typed via the tree itself so no @lezer/common import is needed)
  let n: ReturnType<typeof syntaxTree>['topNode'] | null = syntaxTree(state).resolveInner(state.selection.main.head, -1);
  while (n) {
    if (n.name === 'ListItem') return true;
    n = n.parent;
  }
  return false;
}

/** Indents selected list items by their own marker width (nests under the previous sibling). */
export const indentListItem: StateCommand = (target) => {
  if (!inListItem(target.state)) return indentMore(target);
  const changes: ChangeSpec[] = [];
  forEachSelectedLine(target.state, (line) => {
    // Inside a blockquote the indentation goes after the "> " prefix, never before it.
    const q = quotePrefixLength(line.text);
    const w = (listMarkerWidth(line.text) ?? q + 2) - q;
    changes.push({ from: line.from + q, insert: ' '.repeat(w) });
  });
  target.dispatch(target.state.update({ changes, userEvent: 'input.indent' }));
  return true;
};

/** Removes up to one marker width of leading spaces from selected list items. */
export const dedentListItem: StateCommand = (target) => {
  if (!inListItem(target.state)) return indentLess(target);
  const changes: ChangeSpec[] = [];
  forEachSelectedLine(target.state, (line) => {
    const q = quotePrefixLength(line.text);
    const rest = line.text.slice(q);
    const lead = (/^ */.exec(rest) as RegExpExecArray)[0].length;
    const w = Math.min(lead, listMarkerWidth(rest.trimStart()) ?? 2);
    if (w > 0) changes.push({ from: line.from + q, to: line.from + q + w, insert: '' });
  });
  if (changes.length === 0) return false;
  target.dispatch(target.state.update({ changes, userEvent: 'delete.dedent' }));
  return true;
};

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

/** Behind such a fence and in its code: the column at which the text of the item begins, as Markdown counts it (a tab goes
 *  to the next multiple of 4). Null anywhere else, in a quote too. */
function itemCodeColumn(state: EditorState, pos: number): number | null {
  const tree = syntaxTree(state);
  let at = pos;
  // Where there is no tree (the size gate has removed the language, or the parser has not come as far yet) the line of the
  // cursor alone has to do.
  if (tree.length >= pos) {
    at = -1;
    // The outermost block of code: a list in it is a sample of Markdown.
    for (let n: typeof tree.topNode | null = tree.resolveInner(pos, -1); n; n = n.parent) if (n.name === 'FencedCode') at = n.from;
    if (at < 0) return null;
  }
  const line = state.doc.lineAt(at);
  const m = ITEM_FENCE_RE.exec(line.text);
  return m && pos >= line.from + m[0].length ? countColumn(line.text, 4, m[1].length) : null;
}

/**
 * Enter behind a code fence that stands right behind a list marker, and in its code: CodeMirror's own new line, moved in as
 * far as the text of the item where it is not (CONTRACT §12.14 (p)): further left, a line has left the item, and the code
 * ends there. insertNewlineContinueMarkup does nothing in code, and insertNewlineAndIndent repeats the indent of the line,
 * behind the fence that of the marker, or asks the language of the code: some (Swift, Ruby, Lua) answer as if the code
 * began in column 0.
 */
export const newlineInItemCode: StateCommand = ({ state, dispatch }) => {
  const columns = state.selection.ranges.map((r) => itemCodeColumn(state, r.from));
  if (columns.every((c) => c === null)) return false;
  return insertNewlineAndIndent({
    state,
    dispatch: (tr) => {
      const changes: ChangeSpec[] = [], missing: ChangeSpec[] = [];
      tr.changes.iterChanges((from, to, fromB, toB, text) => {
        // Its line break and the spaces behind it, up to the new cursor. (Between two brackets a second line follows.)
        const column = columns[tr.newSelection.ranges.findIndex((r) => r.head > fromB && r.head <= toB)] ?? 0;
        // (One change, not a second one behind it: redo puts the cursor behind the change that it was in.)
        changes.push({ from, to, insert: Text.of(text.toJSON().map((line, i) => (i ? line.padStart(column) : line))) });
        for (let i = 2; i <= text.lines; i++) {
          const line = text.line(i);
          if (line.length < column) missing.push({ from: fromB + line.from, insert: ' '.repeat(column - line.length) });
        }
      }, true);
      const selection = tr.newSelection.map(ChangeSet.of(missing, tr.newDoc.length), 1);
      dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: 'input' }));
    },
  });
};

export const structuralKeymap: readonly KeyBinding[] = [
  { key: 'Enter', run: newlineInItemCode },
  { key: 'Enter', run: insertNewlineContinueMarkup },
  { key: 'Backspace', run: deleteListMarkerBackward },
  { key: 'Tab', run: indentListItem, shift: dedentListItem, preventDefault: true },
];
