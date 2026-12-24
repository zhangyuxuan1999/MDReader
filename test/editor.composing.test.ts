// @vitest-environment jsdom
// Marks in the text while an input method composes (CONTRACT §12.16). To CodeMirror and to selectionMatches.ts jsdom is
// Safari, by its vendor. What Safari does with the letters is not in here: bench/verify/composing.mjs looks at that.
import { forceParsing } from '@codemirror/language';
import { highlightSelectionMatches } from '@codemirror/search';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBus } from '../src/shared/bus';
import { createEditor, disposeEditor } from '../src/editor/createEditor';
import { selectionMatches } from '../src/editor/selectionMatches';
import { createFakeRegistry, installLayoutStubs } from './editor.helpers';

installLayoutStubs();
afterEach(() => vi.restoreAllMocks());

const marked = (view: EditorView) => [...view.contentDOM.querySelectorAll('.cm-selectionMatch')].map((e) => `${view.posAtDOM(e)}:${e.textContent}`);

describe('the other places of the selected text', () => {
  it('are marked as @codemirror/search marks them', () => {
    const doc = `one two one\nOne tone (one) two\none one\n${'x '.repeat(120)}\n${'long '.repeat(50)}\n${'long '.repeat(50)}\n`;
    const [ours, theirs] = [selectionMatches, highlightSelectionMatches()].map((extension) =>
      new EditorView({ state: EditorState.create({ doc, extensions: [extension, EditorState.allowMultipleSelections.of(true)] }), parent: document.body }));
    const long = doc.indexOf('long');
    const x = doc.indexOf('x x');
    const at = (from: number, to: number): SelectionRange => EditorSelection.range(from, to);
    const cases: [string, SelectionRange[], number][] = [
      ['a word', [at(0, 3)], 5], ['backwards', [at(11, 8)], 5], ['a part of words', [at(1, 3)], 6], ['the text of one place only', [at(12, 15)], 0],
      ['none', [at(5, 5)], 0], ['two selections', [at(0, 3), at(4, 7)], 0], ['more than 100 places', [at(x, x + 1)], 0],
      ['200 characters', [at(long, long + 200)], 1], ['201 characters', [at(long, long + 201)], 0],
    ];
    for (const [name, ranges, count] of cases) {
      for (const view of [ours, theirs]) view.dispatch({ selection: EditorSelection.create(ranges) });
      expect(marked(ours), name).toEqual(marked(theirs));
      expect(marked(ours).length, name).toBe(count);
    }
    ours.dispatch({ selection: at(0, 3) });
    ours.dispatch({ changes: { from: 4, to: 7, insert: 'one' } });
    expect(marked(ours).length).toBe(6);
    ours.destroy();
    theirs.destroy();
  });
});

describe('while an input method composes', () => {
  it('no mark in the text comes or goes, and afterwards all are as they should be', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());   // the parser stops after 20 ms
    document.body.innerHTML = '<div></div>';
    const editor = createEditor({ parent: document.body.firstElementChild as HTMLElement, bus: createBus(), registry: createFakeRegistry(), theme: 'light' });
    const { view } = editor;
    const input = (type: string) => view.contentDOM.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
    const colours = () => [...view.contentDOM.querySelectorAll('[class*="cm-hl-"]')].filter((e) => !/plain/.test(e.className)).map((e) => `${e.textContent}:${/cm-hl-(\w+)/.exec(e.className)![1]}`);
    const compose = (text: string, was: string) => {
      const from = 21;
      view.dispatch({ changes: { from, to: from + was.length, insert: text }, selection: { anchor: from, head: from + text.length }, userEvent: 'input.type.compose' });
      forceParsing(view, view.state.doc.length, 5000);
    };
    editor.setDoc('```js\nconst akk = 1; k(a) => a;\n```\n');
    await vi.waitFor(() => expect(colours()).toContain('const:keyword'), { timeout: 10_000, interval: 20 });
    const before = colours();
    // `//` makes a comment of the rest of the line, and k is in the line twice more.
    input('compositionstart');
    compose('/', '');
    compose('//', '/');
    compose('k', '//');
    expect([colours(), marked(view)]).toEqual([before, []]);
    compose('//', 'k');
    expect([colours(), marked(view)]).toEqual([before, []]);
    input('compositionend');
    await vi.waitFor(() => expect(colours()).toEqual(['const:keyword', '1:number', '//k(a) => a;:comment']));
    view.dispatch({ selection: { anchor: 13, head: 14 } });
    expect(marked(view)).toEqual(['14:k', '23:k']);
    // What was marked when it began stays marked until the end.
    input('compositionstart');
    view.dispatch({ changes: { from: 13, to: 14, insert: 'q' }, selection: { anchor: 13, head: 14 }, userEvent: 'input.type.compose' });
    expect(marked(view)).toEqual(['14:k', '23:k']);
    input('compositionend');
    await vi.waitFor(() => expect(marked(view)).toEqual([]));
    disposeEditor(editor);
  });
});
