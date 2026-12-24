// src/editor/selectionMatches.ts — marks the other places where the selected text stands: highlightSelectionMatches of
// @codemirror/search, except that the marks stay as they are while an input method composes in Safari (CONTRACT §12.16).
import { SearchCursor } from '@codemirror/search';
import type { Extension, Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

const WEBKIT = /Apple Computer/.test(navigator.vendor);
/** Whether the marks in the text have to stay as they are. Safari looks for the letters that an input method composes right
 *  after it has put them in. If a mark in their line came or went meanwhile, it does not find them, and shows them as
 *  selected instead of underlined. */
export const held = (view: EditorView): boolean => WEBKIT && view.compositionStarted;
/** Then the marks catch up. CodeMirror's own update after a composition (it waits as long for it) does not reach the plugins. */
const catchUp = EditorView.domEventObservers({
  compositionend: (_event, view) => void (WEBKIT && setTimeout(() => held(view) || view.dispatch({}), 50)),
});

const MATCH = Decoration.mark({ class: 'cm-selectionMatch' });

function matches({ state, visibleRanges }: EditorView): DecorationSet {
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || main.empty || main.to - main.from > 200) return Decoration.none;
  const text = state.sliceDoc(main.from, main.to);
  const found: Range<Decoration>[] = [];
  for (const part of visibleRanges) {
    const cursor = new SearchCursor(state.doc, text, part.from, part.to);
    while (!cursor.next().done) {
      const { from, to } = cursor.value;
      if (from >= main.to || to <= main.from) found.push(MATCH.range(from, to));
      if (found.length > 100) return Decoration.none;
    }
  }
  return Decoration.set(found);
}

const plugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  late = false;
  constructor(view: EditorView) {
    this.decorations = matches(view);
  }
  update({ view, changes, docChanged, selectionSet, viewportChanged }: ViewUpdate) {
    if (held(view)) this.decorations = this.decorations.map(changes);
    else if (docChanged || selectionSet || viewportChanged || this.late) this.decorations = matches(view);
    this.late = held(view);
  }
}, { decorations: (v) => v.decorations });

export const selectionMatches: Extension = [plugin, catchUp];
