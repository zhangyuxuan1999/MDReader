// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { redo, undo } from '@codemirror/commands';
import { forceParsing, syntaxTree } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { search, searchKeymap, searchPanelOpen } from '@codemirror/search';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { createEditor, LANGUAGE_TIER_MARKDOWN_MAX } from '../src/editor/createEditor';
import { commandKeymap, dedentListItem, deleteListMarkerBackward, indentListItem, keymapSignature, newlineInItemCode } from '../src/editor/keymap';
import { leaveListItem } from '../src/editor/listMove';
import { createBus } from '../src/shared/bus';
import { createFakeRegistry, installLayoutStubs } from './editor.helpers';

installLayoutStubs();

function mdView(doc: string, cursor: number, withLanguage = true): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: cursor }, extensions: withLanguage ? [markdown({ base: markdownLanguage })] : [] }),
    parent,
  });
  return view;
}

const F = '```';
/** The app's own editor: a key goes through all of its bindings. Each `|` in a text is a cursor. */
function open(text: string): EditorView {
  const { view, setDoc } = createEditor({ parent: document.body.appendChild(document.createElement('div')), bus: createBus(), registry: createFakeRegistry(), theme: 'light' });
  const parts = text.split('|');
  let at = 0;
  setDoc(parts.join(''));
  view.dispatch({ selection: EditorSelection.create(parts.slice(0, -1).map((p) => EditorSelection.cursor(at += p.length))) });
  return view;
}
type Key = 'Enter' | 'Tab' | 'Shift-Tab' | 'Backspace';
function press(view: EditorView, key: Key): void {
  forceParsing(view, view.state.doc.length, 5000);   // (a loaded machine: the parser has 20 ms per change)
  expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: key.replace('Shift-', ''), shiftKey: key === 'Shift-Tab' }), 'editor')).toBe(true);
}
const enter = (view: EditorView): void => press(view, 'Enter');
const read = (view: EditorView): string =>
  view.state.selection.ranges.reduceRight((text, r) => `${text.slice(0, r.head)}|${text.slice(r.head)}`, view.state.doc.toString());
function after(text: string, key: Key = 'Enter'): string {
  const view = open(text);
  press(view, key);
  return read(view);
}
/** Keys by their names, anything else is typed. */
function typed(start: string, ...keys: string[]): string {
  const view = open(start);
  for (const k of keys) {
    if (k === 'Enter' || k === 'Tab' || k === 'Shift-Tab' || k === 'Backspace') press(view, k);
    else view.dispatch(view.state.replaceSelection(k));
  }
  return read(view);
}
const load = (...names: string[]) => Promise.all(names.map((n) => languages.find((l) => l.name === n)!.load()));
/** The lists of a text as the preview's parser reads them: `1. a\n   1. b` → "[a [b]]". */
const lists = (text: string): string =>
  new MarkdownIt().parse(text, {}).map((t) => (/_list_open$/.test(t.type) ? ' [' : /_list_close$/.test(t.type) ? ']' : t.type === 'inline' ? ` ${t.content.replace(/\n/g, '⏎')}` : ''))
    .join('').replace(/\[ /g, '[').trim();

describe('commandKeymap', () => {
  it('creates one binding per editor-scope command with a shortcut, running through the registry', () => {
    const registry = createFakeRegistry();
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() {} });
    registry.register({ id: 'edit.find', title: '查找', scope: 'editor', run() {} });
    registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run() {} });
    const bindings = commandKeymap(registry);
    expect(bindings.map((b) => b.key)).toEqual(['Mod-b']);
    expect(bindings[0].preventDefault).toBe(true);
    const view = mdView('', 0);
    expect(bindings[0].run!(view)).toBe(true);
    expect(registry.ran).toEqual(['edit.bold']);
  });

  // CONTRACT §12.11: in 预览 no editor command may run (enabled() false), and a browser may leave the focus in the hidden
  // editor. Its key must not then fall through to CodeMirror's own binding for it: Mod-f would open the search panel.
  it('a command that may not run now still owns its key: consumed, not run, never handed on to CodeMirror\'s own Mod-f', () => {
    const registry = createFakeRegistry();
    let may = true;
    registry.register({ id: 'edit.find', title: '查找', shortcut: 'Mod-f', scope: 'editor', run() {}, enabled: () => may });
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({ doc: 'abc', extensions: [keymap.of(commandKeymap(registry)), search(), keymap.of(searchKeymap)] }),
      parent,
    });
    // CodeMirror's Mod: ⌘ where it reads the platform as a Mac, else Ctrl (jsdom's navigator.platform is empty).
    const mac = /Mac/.test(navigator.platform);
    const modF = (): KeyboardEvent => new KeyboardEvent('keydown', { key: 'f', metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
    // Control: runnable, the command runs and CodeMirror's own Mod-f is not reached.
    expect(runScopeHandlers(view, modF(), 'editor')).toBe(true);
    expect(registry.ran).toEqual(['edit.find']);
    expect(searchPanelOpen(view.state)).toBe(false);
    may = false;
    expect(runScopeHandlers(view, modF(), 'editor')).toBe(true);
    expect(registry.ran).toEqual(['edit.find']);
    expect(searchPanelOpen(view.state)).toBe(false);
    view.destroy();
    parent.remove();
  });

  it('keymapSignature changes only when editor-scope shortcuts change', () => {
    const registry = createFakeRegistry();
    registry.register({ id: 'edit.bold', title: 'b', shortcut: 'Mod-b', scope: 'editor', run() {} });
    const a = keymapSignature(registry);
    registry.register({ id: 'file.save', title: 's', shortcut: 'Mod-s', scope: 'global', run() {} });
    expect(keymapSignature(registry)).toBe(a);
    registry.register({ id: 'edit.italic', title: 'i', shortcut: 'Mod-i', scope: 'editor', run() {} });
    expect(keymapSignature(registry)).not.toBe(a);
  });
});

describe('Tab inside lists', () => {
  it('indents a list item by its marker width and dedents it back', () => {
    const view = mdView('- a\n- b', 5);
    expect(indentListItem(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('- a\n  - b');
    expect(dedentListItem(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('- a\n- b');
  });

  it('uses the ordered-list marker width', () => {
    const view = mdView('1. a\n2. b', 7);
    indentListItem(view);
    expect(view.state.doc.toString()).toBe('1. a\n   1. b');
    dedentListItem(view);
    expect(view.state.doc.toString()).toBe('1. a\n2. b');
  });

  it('falls back to indentMore / indentLess outside a list item', () => {
    const view = mdView('text', 2);
    indentListItem(view);
    expect(view.state.doc.toString()).toBe('  text');
    dedentListItem(view);
    expect(view.state.doc.toString()).toBe('text');
  });
});

describe('Tab inside quoted lists', () => {
  it('indents after the blockquote prefix, never before it', () => {
    const view = mdView('> - a\n> - b', 9);
    indentListItem(view);
    expect(view.state.doc.toString()).toBe('> - a\n>   - b');
    dedentListItem(view);
    expect(view.state.doc.toString()).toBe('> - a\n> - b');
  });
});

// CONTRACT §12.14 (p). Up to 0.3.3 Tab left the number as it was: `1. a`, Enter, Tab, `b` gave "   2. b", and since only a list that
// begins with 1 can stand right below text, the preview drew one paragraph, "a 2. b".
describe('Tab and Shift-Tab on numbered items', () => {
  it('typed line by line, the preview has the lists that the keys made', () => {
    const text = typed('|', '1. a', 'Enter', 'Tab', 'b', 'Enter', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Shift-Tab', 'e', 'Enter', 'Shift-Tab', 'f', 'Enter', 'g');
    expect(text).toBe('1. a\n   1. b\n   2. c\n      1. d\n   3. e\n2. f\n3. g|');
    expect(lists(text.replace('|', ''))).toBe('[a [b c [d] e] f g]');
    expect(typed('|', '1. a', 'Enter', 'Tab', 'Shift-Tab', 'b')).toBe('1. a\n2. b|');
    expect(typed('|', '1. a', 'Enter', 'Tab', 'b', 'Enter', 'c', 'Enter', 'Enter', 'd')).toBe('1. a\n   1. b\n   2. c\n2. d|');
  });

  it.each([
    // a list of its own begins with 1, the ones left behind close up
    ['1. a\n2. b|', '1. a\n   1. b|'],
    ['1. a\n2. |', '1. a\n   1. |'],
    ['1. a\n2. b|\n3. c\n4. d', '1. a\n   1. b|\n2. c\n3. d'],
    ['1) a\n2) b|\n3) c', '1) a\n   1) b|\n2) c'],
    ['1. a\n\n2. b|\n\n3. c', '1. a\n\n   1. b|\n\n2. c'],
    ['1. [ ] a\n2. [x] b|\n3. [ ] c', '1. [ ] a\n   1. [x] b|\n2. [ ] c'],
    ['> 1. a\n> 2. b|\n> 3. c', '> 1. a\n>    1. b|\n> 2. c'],
    ['- > 1. a\n  > 2. b|\n  > 3. c', '- > 1. a\n  >    1. b|\n  > 2. c'],
    // it goes on where there is one, and takes its sign
    ['1. a\n   1. x\n2. b|', '1. a\n   1. x\n   2. b|'],
    ['1. a\n   1. x\n   2. y\n      1. z\n2. b|\n3. c', '1. a\n   1. x\n   2. y\n      1. z\n   3. b|\n2. c'],
    ['1. a\n   1) x\n2. b|', '1. a\n   1) x\n   2) b|'],
    ['1. a\n   - x\n2. b|', '1. a\n   - x\n   1. b|'],
    ['1. a\n   1. x\n\n   text\n\n2. b|', '1. a\n   1. x\n\n   text\n\n   1. b|'],
    // deeper levels, and below a bullet
    ['1. a\n   1. b\n   2. c|\n   3. d\n2. e', '1. a\n   1. b\n      1. c|\n   2. d\n2. e'],
    ['- a\n  1. b\n  2. c|\n  3. d', '- a\n  1. b\n     1. c|\n  2. d'],
    ['- a\n1. b|\n2. c', '- a\n  1. b|\n1. c'],
    // right below the text of an item that it is not in, a list can begin with any number; a list of its own begins with 1 all the same
    ['- a\n2. b|', '- a\n  1. b|'], ['1. a\n- b\n2. c|\n3. d', '1. a\n- b\n  1. c|\n2. d'], ['- a\n\n5. b|', '- a\n\n  1. b|'], ['- a\n1. b|\n5. c|\n9. d|', '- a\n  1. b|\n  2. c|\n  3. d|'],
    ['1. a\n2. b|\n\n   ---\n3. c|\n4. d', '1. a\n   1. b|\n\n   ---\n   1. c|\n2. d'],
    // what is in it and not selected keeps its level, so items follow it in the same list; its own text goes along
    ['1. a\n2. b|\n   1. c\n   2. d\n3. e', '1. a\n   1. b|\n   2. c\n   3. d\n2. e'],
    ['1. a\n2. b|\n   more\n\n   text\n3. c', '1. a\n   1. b|\n      more\n\n   text\n2. c'],
    ['1. a\n2. b|\n\n   text\n\n       code', '1. a\n   1. b|\n\n   text\n\n       code'],
    ['1. a\n   1. b\n2. c|\n   1) d', '1. a\n   1. b\n   2. c|\n   1) d'],
    ['1. a\n2. b|\n   1. c\n\n   te|xt', '1. a\n   1. b|\n   2. c\n\n   te|xt'],
    ['1. a\n2.|\n   b\n\n   text', '1. a\n   1.|\n      b\n\n   text'],
    ['> 1. a\n> 2. b|\n>    more\nla>    zy\n>    more', '> 1. a\n>    1. b|\n>       more\nla>    zy\n>       more'], ['1. a\n2. b|\nlazy', '1. a\n   1. b|\nlazy'],
    ['1. a\n2. - b|', '1. a\n   1. - b|'], ['1. a\n2. 1. b|\n3. c', '1. a\n   1. 1. b|\n2. c'],
    // indented code goes with it, it would be text behind
    ['1. a\n2. b|\n\n       x\n         y\n3. c', '1. a\n   1. b|\n\n          x\n            y\n2. c'],
    // indents that are not all the same
    ['- a\n   1. b\n  2. c|', '- a\n   1. b\n      1. c|'],
    ['1. a|\n      1. b', '   1. a|\n         1. b'],
    ['> 10. a\n> 11. b|\n>        1. c', '> 10. a\n>     1. b|\n>       2. c'],
    ['1.  a\n2. b|\n\n      ```\n   x\n      ```', '1.  a\n    1. b|\n\n      ```\n    x\n      ```'],
    ['1. a\n 2. b|\n 3. c', '1. a\n   1. b|\n 2. c'],
    // a number that loses a digit: all that is in the item moves with its text
    ['8. a\n9. b|\n10. c\n    more\n\n    ```\n    code\n    ```\n    - d\n      - e\n11. f', '8. a\n   1. b|\n9. c\n   more\n\n   ```\n   code\n   ```\n   - d\n     - e\n10. f'],
    ['10. a\n11. b|', '10. a\n    1. b|'],
    // of a code block only what the item puts before it, never what the code itself begins with
    ['8. a\n9. b|\n10. c\n    ```make\n    all:\n    \techo\n        \n    ```', '8. a\n   1. b|\n9. c\n   ```make\n   all:\n   \techo\n       \n   ```'],
    ['1. a\n2. ```make|\n   all:\n   \techo\n   ```', '1. a\n   1. ```make|\n      all:\n      \techo\n      ```'],
    ['1. a\n2. b|\n\n   \t    x\n   \t\t\ty', '1. a\n   1. b|\n\n   \t       x\n   \t\t   \ty'],
    ['1. a\n2. b|\n\n       \tx', '1. a\n   1. b|\n\n          \tx'],
    // a list that begins elsewhere, one that repeats its number, one that a reader has numbered by hand
    ['5. a\n6. b|\n7. c', '5. a\n   1. b|\n6. c'],
    ['1. a\n1. b|\n1. c\n1. d', '1. a\n   1. b|\n1. c\n1. d'], ['1. a\n   1. x\n1. b|\n1. c', '1. a\n   1. x\n   1. b|\n1. c'],
    ['1. a\n2. b|\n3. c\n7. d\n8. e', '1. a\n   1. b|\n2. c\n7. d\n8. e'],
    ['999999999. a\n1. b|\n2. c', '999999999. a\n           1. b|\n999999999. c'],   // (Markdown reads nine digits)
    // tabs: Markdown takes one to the next multiple of 4
    ['1. a\n\t1. b\n\t2. c|', '1. a\n\t1. b\n\t   1. c|'], ['1.\ta\n2. b|', '1.\ta\n    1. b|'],
    ['> 1. a\n>    1. b\n>    2. c|\n>     \tmore', '> 1. a\n>    1. b\n>       1. c|\n>     \t   more'],
    // an item that begins with code, one without a text, a quote without a space behind its sign
    ['1.      a\n2. b|', '1.      a\n   1. b|'], ['1.\n2. b|', '1.\n   1. b|'], ['>1. a\n>2. b|\n>3. c', '>1. a\n>    1. b|\n>2. c'],
    // nothing to go under: the first item of a list stays in it
    ['1. a\n   1. b|\n   2. c', '1. a\n   1. b|\n   2. c'],
    ['>> 1. a|\n>>    ```', '>>    1. a|\n>>       ```'], ['- 1. a|\n  > 1. b|', '  - 1. a|\n    > 1. b|'],
    ['1. a|', '   1. a|'], ['   1. a|', '   1. a|'], ['1) a|\n1. b|', '   1) a|\n   1. b|'], ['text\n\n10. a|\n11. b', 'text\n\n10. a|\n11. b'],
    ['1. a|\n   1. b\n\n   text\n2. c', '   1. a|\n      1. b\n\n      text\n2. c'],
  ])('Tab: %j', (text, want) => expect(after(text, 'Tab')).toBe(want));

  it.each([
    // the next number of the list it comes back to, and those behind it one more
    ['1. a\n   1. b|', '1. a\n2. b|'],
    ['1. a\n   1. |', '1. a\n2. |'],
    ['1. a\n   1. x\n   2. y|\n2. b\n3. c', '1. a\n   1. x\n2. y|\n3. b\n4. c'],
    ['1) a\n   1) b|\n2) c', '1) a\n2) b|\n3) c'],
    ['1. a\n   1) b|\n2. c', '1. a\n2. b|\n3. c'],
    ['> 1. a\n>    1. b|\n> 2. c', '> 1. a\n> 2. b|\n> 3. c'],
    ['1. a\n   1. [ ] b|', '1. a\n2. [ ] b|'],
    // those that stood behind it are below it now
    ['1. a\n   1. x|\n   2. y\n   3. z\n2. b', '1. a\n2. x|\n   1. y\n   2. z\n3. b'], ['1. a\n   1. x|\n   1. y\n2. b', '1. a\n2. x|\n   1. y\n3. b'],
    ['1. a\n   1. x|\n      1. y\n   2. z', '1. a\n2. x|\n      1. y\n   2. z'], ['1. a\n   1. x|\n      1. y\n      2. z', '1. a\n2. x|\n      1. y\n      2. z'],
    ['1. a\n   1. x|\n      more\n\n      text\n   2. y', '1. a\n2. x|\n   more\n\n      text\n   1. y'],
    ['1. a\n   1. b|\n\n          x\n2. c', '1. a\n2. b|\n\n       x\n3. c'], ['1. a|\n\n       x', '1. a|\n\n       x'],   // (code)
    // … where a list of theirs begins with 1; one that was a list of its own begins as it did, but for right below a text
    ['1. a\n   1. b|\n   5. c\n   9. d', '1. a\n2. b|\n   1. c\n   2. d'], ['- a\n\n  5. b|\n\n  6. c\n\n  9. d', '- a\n\n1. b|\n\n   1. c\n\n   2. d'],
    ['1. a\n   1) b\n\n      99. c|\n\n      100. d', '1. a\n   1) b\n\n   2) c|\n\n      1. d'], ['> - a\n>   - b|\n>\n>   5. c', '> - a\n> - b|\n>\n>   5. c'],
    // deeper levels, and out of a bullet
    ['1. a\n   1. b\n      1. c|\n   2. d', '1. a\n   1. b\n   2. c|\n   3. d'],
    ['- a\n  1. b|', '- a\n1. b|'],
    // a number that gains a digit
    ['8. a\n   1. x|\n9. b\n   more\n   - c\n     - d', '8. a\n9. x|\n10. b\n    more\n    - c\n      - d'],
    ['9. a\n   1. x|\n   2. y\n10. b', '9. a\n10. x|\n    1. y\n11. b'],
    ['10. a\n    1. b|', '10. a\n11. b|'],
    ['8. a\n   1. x|\n9. - b\n   ```go\n   f() {\n   \tg()\n   }\n   ```', '8. a\n9. x|\n10. - b\n    ```go\n    f() {\n    \tg()\n    }\n    ```'],
    // a list that repeats its number, tabs, another list right below, a quote without a space
    ['1. a\n1. b\n   1. x|\n1. c', '1. a\n1. b\n1. x|\n1. c'], ['1. a\n   1. x|\n1. b\n1. c', '1. a\n1. x|\n1. b\n1. c'],
    ['1. a\n\t1. b|\n2. c', '1. a\n2. b|\n3. c'], ['- a\n\t- b\n\t\t1. c|', '- a\n\t- b\n\t1. c|'],
    ['1) a\n1. b|', '1) a\n1. b|'], [' 1) a\n 1. b|', ' 1) a\n1. b|'], ['>1. a\n>    1. b|\n>2. c', '>1. a\n> 2. b|\n>3. c'],
    // an item of the outermost list
    ['  1. a|\n  2. b', '1. a|\n  2. b'], ['   1. a|\n\t\tmore', '1. a|\n\t more'],
  ])('Shift-Tab: %j', (text, want) => expect(after(text, 'Shift-Tab')).toBe(want));

  it('a table right below the text of an item goes with it (it would be text behind), one below an empty line stays', () => {
    const table = ['| x |', '| - |', '| 1 |'].map((row) => `   ${row}\n`).join(''), inside = table.replace(/^/gm, '   ').trimEnd();
    for (const [between, want] of [['', `1. a\n   1. b\n${inside}\n2. c`], ['\n', `1. a\n   1. b\n\n${table}2. c`]]) {
      const view = open('|');
      view.dispatch({ changes: { from: 0, insert: `1. a\n2. b\n${between}${table}3. c` }, selection: { anchor: 9 } });
      press(view, 'Tab');
      expect(view.state.doc.toString()).toBe(want);
    }
  });

  it('several items: a selection within them, whole lines as Shift-↓ selects them, several cursors', () => {
    const from = '1. a\n2. b\n3. c\n   1. d\n4. e', to = '1. a\n   1. b\n   2. c\n      1. d\n2. e';
    const quoted = ['1. a\n2. b\n   - c\n     > 1. d', '1. a\n   1. b\n      - c\n        > 1. d'];   // (what is in an item goes along)
    for (const [text, moved, anchor, head] of [
      [from, to, 8, 21], [from, to, 21, 8], [from, to, 5, 23], [from, to, 23, 5],   // (23: the beginning of "4. e")
      [...quoted, 9, 28], [...quoted, 28, 9],
    ] as const) {
      const view = open(`|${text}`);
      view.dispatch({ selection: { anchor, head } });
      press(view, 'Tab');
      expect(view.state.doc.toString()).toBe(moved);
      press(view, 'Shift-Tab');
      expect(view.state.doc.toString()).toBe(text);
    }
    expect(after('1. a\n2. b|\n3. c\n4. d|\n5. e', 'Tab')).toBe('1. a\n   1. b|\n2. c\n   1. d|\n3. e');
    expect(after('1. a\n   1. x\n   2. y\n1. b|\n1. c|', 'Tab')).toBe('1. a\n   1. x\n   2. y\n   3. b|\n   4. c|');   // (they count as the list there does)
    expect(after('1. a\n2. b|\n   1. c|\n      1. d', 'Tab')).toBe('1. a\n   1. b|\n      1. c|\n      2. d');
    expect(after('1. a\n   1. b|\n      1. c|\n      2. d\n         - e', 'Shift-Tab')).toBe('1. a\n2. b|\n   1. c|\n   2. d\n      - e');
    // text that is in no such item, or in no list, by itself, whichever cursor is the main one
    expect(after('1. a\n2. b|\n\nte|xt\n\n- c\n  mo|re', 'Tab')).toBe('1. a\n   1. b|\n\n  te|xt\n\n- c\n    mo|re');
    expect(after('te|xt\n\n1. a\n   1. b|\n   2. c', 'Shift-Tab')).toBe('te|xt\n\n1. a\n2. b|\n   1. c');
    const code = open('|1. a\n2. b\n   ```\n   x\n     y\n   ```\n3. c');
    code.dispatch({ selection: { anchor: 6, head: 20 } });   // (to the "x": code moves as a whole)
    press(code, 'Tab');
    expect(code.state.doc.toString()).toBe('1. a\n   1. b\n      ```\n      x\n        y\n      ```\n2. c');
    for (const [text, key, want] of [
      ['1. a\n2. b', 'Tab', '   1. a\n   2. b'],   // the whole list has nothing to go under: it stays one list
      ['1. a\n   1. b\n      1. c\n2. d', 'Shift-Tab', '1. a\n2. b\n   1. c\n3. d'],   // an outermost item stays, what is in it goes out
      ['- a\n  1. b\n  2. c\n- d', 'Shift-Tab', '- a\n1. b\n2. c\n- d'],
      ['1. 1. a\n      1. b', 'Shift-Tab', '1. 1. a\n   2. b'],
      ['1. a\n   > 1. b\n   >    1. c\n2. d', 'Shift-Tab', '1. a\n   > 1. b\n   > 2. c\n2. d'],   // (outermost in its quote)
      ['   1. a\n      1. b\n   2. c', 'Shift-Tab', '1. a\n   1. b\n2. c'],   // one with an indent goes, with what is in it
    ] as const) {
      const view = open(`|${text}`);
      view.dispatch({ selection: { anchor: 0, head: text.length } });
      press(view, key);
      expect(view.state.doc.toString()).toBe(want);
    }
  });

  it('a cursor in front of the marker stays in front of it', () => {
    expect(after('1. a\n|2. b', 'Tab')).toBe('1. a\n   |1. b');
    expect(after('> 1. a\n> |2. b', 'Tab')).toBe('> 1. a\n>    |1. b');
    expect(after('1. a\n   |1. b', 'Shift-Tab')).toBe('1. a\n|2. b');
  });

  it('one step to undo, whatever it has renumbered', () => {
    const start = '9. a\n   1. b|\n10. c\n    - d\n11. e';
    const view = open(start);
    press(view, 'Shift-Tab');
    expect(read(view)).toBe('9. a\n10. b|\n11. c\n    - d\n12. e');
    undo(view);
    expect(read(view)).toBe(start);
    press(view, 'Tab');   // (nothing to go under)
    expect(read(view)).toBe(start);
    redo(view);
    press(view, 'Tab');
    expect(read(view)).toBe(start);
    undo(view);
    undo(view);
    expect(read(view)).toBe(start);
    const twice = open('1. a\n   1. b\n      1. c|');   // (two keys right behind one another)
    press(twice, 'Shift-Tab');
    press(twice, 'Shift-Tab');
    expect(read(twice)).toBe('1. a\n   1. b\n2. c|');
    undo(twice);
    expect(read(twice)).toBe('1. a\n   1. b\n   2. c|');
    const events: string[] = [], state = EditorState.create({ doc: '1. a\n2. b', selection: { anchor: 9 }, extensions: markdown() });
    for (const command of [indentListItem, dedentListItem]) {
      command({ state: state.update({ changes: { from: 5, insert: '   ' } }).state, dispatch: (tr) => { for (const e of ['input.indent', 'delete.dedent']) if (tr.isUserEvent(e)) events.push(e); } });
    }
    expect(events).toEqual(['delete.dedent']);   // (b stands under a already)
    expect(dedentListItem({ state, dispatch: () => expect.unreachable() })).toBe(false);   // nothing to do, no step
  });

  it('the numbers do not depend on what the editor has made of the text so far', () => {
    // Kept over the first key, the editor's tree has this quote in two parts: the parser goes on behind the space of the empty line.
    const view = open('> 1. a|\n> 2. b\n> \n> 3. c\n> 4. d');
    press(view, 'Tab');
    view.dispatch({ selection: { anchor: view.state.doc.line(2).to } });
    press(view, 'Tab');
    expect(read(view)).toBe('>    1. a\n>       1. b|\n> \n> 2. c\n> 3. d');
    // Nor on how far the parser has come; where the size gate has removed the language, the line is indented as before.
    let last = '';
    const doc = Array.from({ length: 2000 }, (_, i) => (i === 1 ? ' 2)' : `${i + 1}) a`)).join('\n');
    indentListItem({ state: EditorState.create({ doc, selection: { anchor: 8 }, extensions: markdown() }), dispatch: (tr) => { last = tr.newDoc.line(2000).text; } });
    expect(last).toBe('1999) a');
    const big = 'x\n'.repeat(LANGUAGE_TIER_MARKDOWN_MAX / 2);
    expect(after(`${big}1. a\n2. b|\n3. c`, 'Tab').slice(big.length)).toBe('1. a\n  2. b|\n3. c');
  });

  it('lines that begin no item are moved by themselves', async () => {
    await load('Markdown');
    for (const [text, tab, shiftTab] of [
      ['1. a\n   more|\n2. c', '1. a\n     more|\n2. c', '1. a\n more|\n2. c'], ['- a\n  more|', '- a\n    more|', '- a\nmore|'], ['- a\n b|', '- a\n   b|', '- a\nb|'],
      ['- a\n  2. b|', '- a\n     2. b|', '- a\n2. b|'], ['text\n2. b|', 'text\n  2. b|', 'text\n2. b|'],   // (right below a text a list begins with 1 only)
      // a sample of a list, by the width of its marker: in and out are the same
      ['1. a\n   ```\n   2. b|\n   ```', '1. a\n   ```\n      2. b|\n   ```', '1. a\n   ```\n2. b|\n   ```'],
      ['1. a\n   ```markdown\n   1. x\n   2. b|\n   ```', '1. a\n   ```markdown\n   1. x\n      2. b|\n   ```', '1. a\n   ```markdown\n   1. x\n2. b|\n   ```'],
      ['- a\n  ```yaml\n  x:\n    - b\n    - c|\n  ```', '- a\n  ```yaml\n  x:\n    - b\n      - c|\n  ```', '- a\n  ```yaml\n  x:\n    - b\n  - c|\n  ```'],
      ['```markdown\n1. x\n2. y|\n```', '```markdown\n1. x\n   2. y|\n```', '```markdown\n1. x\n2. y|\n```'], ['```\n- x\n- y|\n```', '```\n- x\n  - y|\n```', '```\n- x\n- y|\n```'],
    ]) {
      expect(after(text, 'Tab'), text).toBe(tab);
      expect(after(text, 'Shift-Tab'), text).toBe(shiftTab);
    }
  });
});

// CONTRACT §12.14 (p). Up to 0.3.3 Tab moved a bullet or a task by all that stood in front of its text, the indent too: from the third
// level on it was no item any more, and the preview drew "c - d" in one paragraph.
describe('Tab and Shift-Tab on bullets and tasks', () => {
  const MARKERS = ['- ', '* ', '+ ', '- [ ] '], QUOTES = ['', '> ', '> > ', '- > '];

  it('typed line by line, each Tab is one level and each Shift-Tab takes it back, in the text as in the preview', () => {
    for (const m of MARKERS) {
      for (const q of QUOTES) {
        const text = typed('|', `${q}${m}a`, 'Enter', 'Tab', 'b', 'Enter', 'Tab', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Tab', 'e', 'Enter', 'Shift-Tab', 'f', 'Enter', 'Shift-Tab', 'Shift-Tab', 'g', 'Enter', 'Shift-Tab', 'h');
        const start = q.replace('- >', '  >'), lines = [[0, 'a'], [2, 'b'], [4, 'c'], [6, 'd'], [8, 'e'], [6, 'f'], [2, 'g'], [0, 'h']] as const;
        expect(text).toBe(`${lines.map(([indent, x], i) => `${i ? start : q}${' '.repeat(indent)}${m}${x}`).join('\n')}|`);
        const box = m.slice(2).replace(' ', ''), tree = `[${box}a [${box}b [${box}c [${box}d [${box}e] ${box}f]] ${box}g] ${box}h]`;
        expect(lists(text.replace('|', ''))).toBe(q === '- > ' ? `[${tree}]` : tree);
      }
    }
  });

  it.each([
    // [before Tab, behind it, what Shift-Tab makes of that where it is not the first again]
    ['- a\n- b|\n- c', '- a\n  - b|\n- c'], ['- a\n- |', '- a\n  - |'],
    ['- [ ] a\n- [x] b|', '- [ ] a\n  - [x] b|'],
    ['- a\n  - b\n  - c|', '- a\n  - b\n    - c|'],
    ['- a\n  - b\n    - c\n    - d|', '- a\n  - b\n    - c\n      - d|'],
    ['- a\n  - b\n    - c\n      - d\n      - e|', '- a\n  - b\n    - c\n      - d\n        - e|'],
    ['* a\n  * b\n    * c\n    * |', '* a\n  * b\n    * c\n      * |'],
    ['- [ ] a\n  - [ ] b\n    - [x] c\n    - [ ] |', '- [ ] a\n  - [ ] b\n    - [x] c\n      - [ ] |'],
    ['> - a\n>   - b\n>     - c\n>     - d|', '> - a\n>   - b\n>     - c\n>       - d|'], ['>- a\n>- b|', '>- a\n>   - b|', '>- a\n> - b|'],
    ['- > - a\n  >   - b\n  >   - c|', '- > - a\n  >   - b\n  >     - c|'],
    // it goes on in the list that is there
    ['- a\n  - x\n    - y\n- b|\n- c', '- a\n  - x\n    - y\n  - b|\n- c'],
    // to the text of the item above, however wide its marker and its own are
    ['1. a\n- b|', '1. a\n   - b|'], ['10) a\n- [ ] b|', '10) a\n    - [ ] b|'], ['-   a\n- b|', '-   a\n    - b|'], ['- a\n-   b|', '- a\n  -   b|'],
    ['1. a\n   - b\n   - c|\n2. d', '1. a\n   - b\n     - c|\n2. d'],
    // its own text goes along; what else is in it and not selected keeps its level
    ['- a\n- b|\n  more\n\n  text\n- c', '- a\n  - b|\n    more\n\n  text\n- c'],
    ['- a\n- b|\n  - c\n    - d\n- e', '- a\n  - b|\n  - c\n    - d\n- e'],
    ['- a\n- b|\nlazy', '- a\n  - b|\nlazy'],
    // the same for one without a text, however many spaces stand behind its marker
    ['- a\n- |\n  - c\n- d', '- a\n  - |\n  - c\n- d'], ['- a\n-   |\n  - c', '- a\n  -   |\n  - c'], ['1. a\n2. |\n   - c\n3. d', '1. a\n   1. |\n   - c\n2. d'],
    ['> - a\n> -|\n>   - c', '> - a\n>   -|\n>   - c'], ['- a\n- |\n  text\n- d', '- a\n  - |\n    text\n- d'], ['- a\n- |\n\n  text', '- a\n  - |\n\n  text'],
    // an indent with tabs stays one
    ['- a\n\t- b\n\t- c|', '- a\n\t- b\n\t  - c|'],
    // typed up to 0.3.3: too far in, but items
    ['- a\n  - b\n      - c\n      - d|', '- a\n  - b\n      - c\n        - d|'],
  ])('Tab: %j, and Shift-Tab takes it back', (text, want, back = text) => {
    const view = open(text);
    press(view, 'Tab');
    expect(read(view)).toBe(want);
    press(view, 'Shift-Tab');
    expect(read(view)).toBe(back);
  });

  it.each([
    // to the marker of the item that it is in, also from too far in
    ['1. a\n   - b|', '1. a\n- b|'], ['1. a\n   - |', '1. a\n- |'], ['- a\n  - b\n      - c|', '- a\n  - b\n  - c|'], ['- a\n    - b|', '- a\n- b|'], ['- a\n\t- b|', '- a\n- b|'],
    // those that stood behind it are below it now
    ['- a\n  - b|\n  - c\n- d', '- a\n- b|\n  - c\n- d'], ['- a\n  - b|\n    more\n    - c', '- a\n- b|\n  more\n    - c'], ['- a\n  - |\n    - c', '- a\n- |\n    - c'],
    // an item of the outermost list
    ['  - a|', '- a|'], ['   - a|\n   - b', '- a|\n - b'], ['- a|', '- a|'],
  ])('Shift-Tab: %j', (text, want) => expect(after(text, 'Shift-Tab')).toBe(want));

  it('with nothing above it to go under an item stays one: one of the outermost list goes in a little, once', () => {
    for (const text of ['- a\n  - b|', '- a\n  - |', '1. a\n   - b|\n   - c', '  - a|', '   - [ ] a|', '> - a\n>   - b|', 'text\n\n  * a|\n  * b']) expect(after(text, 'Tab')).toBe(text);
    expect(typed('- a|', 'Tab')).toBe('  - a|');
    expect(typed('- a|', 'Tab', 'Tab', 'Tab')).toBe('  - a|');
    expect(typed('- [ ] |', 'Tab', 'Tab', 'a', 'Shift-Tab')).toBe('- [ ] a|');
  });

  it('an item of another kind right below a text, before it has one of its own', () => {
    // (to the editor's parser it is a part of the text until then)
    for (const [first, marker, want] of [['1. a', '- ', '1. a\n   - b|'], ['> 1. a', '- ', '> 1. a\n>    - b|'], ['- a', '1. ', '- a\n  1. b|'], ['* a', '1) ', '* a\n  1) b|']]) {
      expect(typed('|', first, 'Enter', 'Backspace', marker, 'Tab', 'b')).toBe(want);
      expect(typed('|', first, 'Enter', 'Backspace', marker, 'Tab', 'Shift-Tab', 'Tab', 'b')).toBe(want);
    }
    expect(typed('|', '1. a', 'Enter', 'Backspace', '- ', 'Tab', 'b', 'Enter', 'c', 'Enter', 'Tab', 'd', 'Enter', 'Enter', 'Enter', 'e')).toBe('1. a\n   - b\n   - c\n     - d\n2. e|');
    expect(after('1. a\n   Title\n   -|\n2. b', 'Tab')).toBe('1. a\n   Title\n   -|\n2. b');
  });

  it('the numbers around it: a list that it stood in the way of goes on counting, one that it comes into does not begin again', () => {
    for (const [text, tab] of [
      ['1. a\n- b|\n2. c\n3. d', '1. a\n   - b|\n2. c\n3. d'], ['1. a\n\n- b|\n\n2. c\n\n3. d', '1. a\n\n   - b|\n\n2. c\n\n3. d'],
      ['5. a\n- b|\n6. c', '5. a\n   - b|\n6. c'], ['1. a\n   1. x\n   - b|\n   2. y', '1. a\n   1. x\n      - b|\n   2. y'],
      ['1. a\n- b|\n2. c\n\n3. d', '1. a\n   - b|\n2. c\n\n3. d'],
      // a list in it that is not selected, whatever it begins with and leaves out
      ['- a\n- b|\n\n  5. c\n  6. d', '- a\n  - b|\n\n  5. c\n  6. d'], ['- a\n- b|\n\n  5. c\n  9. d\n  9. e', '- a\n  - b|\n\n  5. c\n  9. d\n  9. e'],
      ['1. a\n2. b|\n\n   5) c\n   6) d', '1. a\n   1. b|\n\n   5) c\n   6) d'],
      // … also right below code, a heading, a rule, or an item further in
      [`- a\n- b|\n  1. x\n  2. y\n  ${F}\n  z\n  ${F}\n  3. c\n  4. d`, `- a\n  - b|\n  1. x\n  2. y\n  ${F}\n  z\n  ${F}\n  3. c\n  4. d`],
      ['1. a\n- b|\n  ### T\n  3. c', '1. a\n   - b|\n   ### T\n   3. c'], ['- a\n- b|\n  ***\n  5. c\n  6. d', '- a\n  - b|\n  ***\n  5. c\n  6. d'], ['- a\n- b|\n  - x\n  5. c', '- a\n  - b|\n  - x\n  5. c'], ['- x\n- > a|\n  5. b\n  6. c', '- x\n  - > a|\n  5. b\n  6. c'],
    ]) {
      expect(after(text, 'Tab')).toBe(tab);
      expect(after(tab, 'Shift-Tab')).toBe(text);
    }
    expect(after('1. a\n- b|\n1. c\n2. d', 'Tab')).toBe('1. a\n   - b|\n2. c\n3. d');
    expect(after('1. a\n- b|\n1) c', 'Tab')).toBe('1. a\n   - b|\n1) c');
    expect(after('- a\n- b|\n  1. c\n  2. d', 'Tab')).toBe('- a\n  - b|\n  1. c\n  2. d');
    expect(after('1. a\n   - b|\n1. c\n1. d', 'Shift-Tab')).toBe('1. a\n- b|\n1. c\n1. d');
    for (const box of ['', '[ ] ']) expect(after(`1. a\n   - ${box}b|\n   5. c\n   6. d`, 'Shift-Tab')).toBe(`1. a\n- ${box}b|\n  1. c\n  2. d`);   // (right below a text a list begins with 1 only)
    expect(lists('1. a\n- b\n2. c\n3. d')).toBe('[a] [b] [c d]');   // (as the preview has them)
  });

  it('a line that only looks like an item, with a full-width or a no-break space, is a further line of the text above', () => {
    // (Markdown counts spaces and tabs only)
    for (const space of [0x3000, 0xa0].map((code) => String.fromCharCode(code))) {
      for (const line of [`${space}${space}- x`, `2.${space}x`, `-${space}`]) {
        expect(after(`1. a\n${line}\n2. b|\n3. c`, 'Tab')).toBe(`1. a\n${line}\n   1. b|\n2. c`);
        expect(after(`1. a\n${line}\n2. b\n   1. c|\n3. d`, 'Shift-Tab')).toBe(`1. a\n${line}\n2. b\n3. c|\n4. d`);
        expect(after(`- a\n${line}\n- |`)).toBe(`- a\n${line}\n|`);
      }
      expect(after(`- a\n- ${space}[ ] |`)).toBe(`- a\n- ${space}[ ]\n- |`);   // (a text)
      expect(after(`- a\n- ${space}|`)).toBe('- a\n|');
      const view = open(`|1. a\n2. b\n-${space}\n3. c`);   // (selected with items it is none, either)
      view.dispatch({ selection: { anchor: 5, head: view.state.doc.length } });
      press(view, 'Tab');
      expect(view.state.doc.toString()).toBe(`1. a\n   1. b\n-${space}\n   2. c`);
    }
  });

  it('a bullet between numbered items: what these hold stays where it is when it goes out and in again', () => {
    // (for the editor's parser `2. c` right below `- b` is a part of that text)
    for (const text of [
      '1. a\n   - b|\n2. c\n   - d\n3. e\n   - f', '> 1. a\n>    - b|\n> 2. c\n>    more\n>    - d', `1. a\n   - b|\n2. c\n   ${F}\n   x\n   ${F}\n3. d`, '1. a\n   - b|\n2. c\n\n   text\n\n3. d',
      '10. a\n    - b|\n11. c\n    - d\n12. e\n\n        code', '1. a\n   - b|\n2.\n   - d\n3. e', '- a\n  1. b|\n-\n  - c\n- d',
    ]) {
      const view = open(text);
      press(view, 'Shift-Tab');
      expect(read(view)).toBe(text.replace(/\n(> )? *(\S+ b\|)/, '\n$1$2'));
      press(view, 'Tab');
      expect(read(view)).toBe(text);
    }
  });

  it('the first item of a list goes in and out with all that is in it', () => {
    for (const text of ['- a|\n  - b\n    - c', '- a|\n    - b\n        - c', '1. a|\n   1. b\n\n   text', '> - [ ] a|\n>   - b', '- a|\n\t- b', `- a|\n\n  ${F}\n  x\n  ${F}\n  - b\n- c\n  - d`]) {
      const view = open(text);
      press(view, 'Tab');
      expect(read(view)).not.toBe(text);
      expect(lists(read(view).replace('|', ''))).toBe(lists(text.replace('|', '')));
      press(view, 'Shift-Tab');
      expect(read(view)).toBe(text);
    }
  });

  it('several items: a selection within them, whole lines, several cursors', () => {
    const from = '- a\n- b\n- c\n  - d\n- e', to = '- a\n  - b\n  - c\n    - d\n- e';
    const quoted = ['- a\n- b\n  > - c\n  >   - d', '- a\n  - b\n    > - c\n    >   - d'];
    for (const [text, moved, anchor, head] of [[from, to, 7, 17], [from, to, 17, 7], [from, to, 4, 18], [from, to, 18, 4], [...quoted, 7, 25], [...quoted, 25, 7]] as const) {
      const view = open(`|${text}`);
      view.dispatch({ selection: { anchor, head } });
      press(view, 'Tab');
      expect(view.state.doc.toString()).toBe(moved);
      press(view, 'Shift-Tab');
      expect(view.state.doc.toString()).toBe(text);
    }
    expect(after('- a\n- b|\n- c\n- d|\n- e', 'Tab')).toBe('- a\n  - b|\n- c\n  - d|\n- e');
    expect(after('- a|\n|- b', 'Tab')).toBe('  - a|\n  |- b');   // (a cursor in front of a marker stays in front of it)
    expect(after('- a\n- b|\n  2. c|', 'Tab')).toBe('- a\n  - b|\n    2. c|');   // (a text to both parsers)
    expect(after('- a\n- b|\n\nte|xt\n\n1. c\n   mo|re', 'Tab')).toBe('- a\n  - b|\n\n  te|xt\n\n1. c\n     mo|re');
  });

  it('one step to undo, however fast the next one comes', () => {
    const view = open('- a\n  - b\n    - c\n    - d|');
    press(view, 'Tab');
    press(view, 'Shift-Tab');
    press(view, 'Shift-Tab');
    expect(read(view)).toBe('- a\n  - b\n    - c\n  - d|');
    for (const want of ['- a\n  - b\n    - c\n    - d|', '- a\n  - b\n    - c\n      - d|', '- a\n  - b\n    - c\n    - d|']) {
      undo(view);
      expect(read(view)).toBe(want);
    }
    redo(view);
    expect(read(view)).toBe('- a\n  - b\n    - c\n      - d|');
  });

  it('where the size gate has removed the language, each line goes in and out by 2', () => {
    const big = 'x\n'.repeat(LANGUAGE_TIER_MARKDOWN_MAX / 2);
    for (const [key, want] of [['Tab', '- a\n  - b\n    - c|'], ['Shift-Tab', '- a\n  - b\n- c|']] as const) expect(after(`${big}- a\n  - b\n  - c|`, key).slice(big.length)).toBe(want);
  });
});

describe('Backspace after a list marker', () => {
  it('removes the marker and its indentation instead of leaving blank space', () => {
    const view = mdView('- 甲\n- 乙', 6); // after "- " on line 2
    expect(deleteListMarkerBackward(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('- 甲\n乙');
  });

  it('turns an empty task item into an empty line', () => {
    const view = mdView('- [ ] ', 6);
    expect(deleteListMarkerBackward(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('');
  });

  it('drops nested indentation with the marker and keeps a blockquote prefix', () => {
    const nested = mdView('- a\n  - b', 8);
    deleteListMarkerBackward(nested);
    expect(nested.state.doc.toString()).toBe('- a\nb');
    const quoted = mdView('> - a', 4);
    deleteListMarkerBackward(quoted);
    expect(quoted.state.doc.toString()).toBe('> a');
  });

  it('works without the markdown language (size-gated large documents)', () => {
    const view = mdView('1. item', 3, false);
    expect(deleteListMarkerBackward(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('item');
  });

  it('falls through when the cursor is not right after a marker or the selection is not empty', () => {
    const mid = mdView('- ab', 4);
    expect(deleteListMarkerBackward(mid)).toBe(false); // upstream: nothing to do → default keymap
    expect(mid.state.doc.toString()).toBe('- ab');
    const sel = mdView('- ab', 2);
    sel.dispatch({ selection: { anchor: 0, head: 2 } });
    expect(deleteListMarkerBackward(sel)).toBe(false);
    expect(sel.state.doc.toString()).toBe('- ab');
  });
});

// CONTRACT §12.14 (p). Up to 0.3.3 Enter behind "- ```bash" gave the new line the indent of the marker: the line had left the
// item, the code was closed there, and what was typed next was a heading, a paragraph and another code block.
describe('Enter in code that begins right behind a list marker', () => {
  it.each([
    ['- ', 2], ['* ', 2], ['+ ', 2], ['1. ', 3], ['10) ', 4], ['-   ', 4], ['- a\n- ', 2],
    ['- a\n  - ', 4], ['1. a\n   - ', 5], ['- a\n  - b\n    1) ', 7], ['- 1. ', 5], ['- a\n\t- ', 6],
  ])('%j: what is typed line by line is in the item, to the end of the code', (before, column) => {
    const indent = ' '.repeat(column);
    for (const fence of [F, '~~~', `${F}\``]) {
      const view = open(`${before}${fence}bash|`);
      for (const line of ['# b', '', 'npm i', fence]) {
        enter(view);
        expect(read(view).endsWith(`\n${indent}|`), read(view)).toBe(true);
        view.dispatch(view.state.replaceSelection(line));
      }
      const text = view.state.doc.toString();
      expect(text).toBe(`${before}${fence}bash\n${indent}# b\n\n${indent}npm i\n${indent}${fence}`);
      expect(new MarkdownIt().render(text)).toContain('<li>\n<pre><code class="language-bash"># b\n\nnpm i\n</code></pre>\n</li>');
    }
  });

  it('also in a language whose own indent counts from column 0, and what a language adds stays', async () => {
    await load('Ruby', 'Swift', 'JavaScript');
    expect(after(`1. ${F}ruby\n   puts 1|`)).toBe(`1. ${F}ruby\n   puts 1\n   |`);
    expect(after(`- ${F}swift\n  let a = 1|\n  let b = 2\n  ${F}`)).toBe(`- ${F}swift\n  let a = 1\n  |\n  let b = 2\n  ${F}`);
    expect(after(`- ${F}js\n  if (a) {|}`)).toBe(`- ${F}js\n  if (a) {\n    |\n  }`);
    const view = open(`- ${F}swift\n  let a = 1\n | \n  let b = 2\n  ${F}`);   // (redo puts the cursor behind the change that it was in)
    enter(view);
    const done = read(view);
    expect(done).toBe(`- ${F}swift\n  let a = 1\n\n  |\n  let b = 2\n  ${F}`);
    undo(view);
    redo(view);
    expect(read(view)).toBe(done);
  });

  it.each([
    [`- ${F}|bash`, `- ${F}\n  |bash`],
    [`- ${F}bash | title`, `- ${F}bash \n  |title`],
    [`- ${F}{|}`, `- ${F}{\n  |\n  }`],
    [`- ${F}bash\n|\n  npm i`, `- ${F}bash\n\n  |\n  npm i`],
    [`- ${F}bash\n    a|`, `- ${F}bash\n    a\n    |`],
    [`- ${F}bash\n  a\n  ${F}|`, `- ${F}bash\n  a\n  ${F}\n  |`],
  ])('with the cursor elsewhere in it: %j', (text, want) => expect(after(text)).toBe(want));

  it('a selection and several cursors', () => {
    const view = open(`|- ${F}bash\n      npm i\n\ntext`);
    view.dispatch({ selection: { anchor: 7, head: 12 } });   // from the info string into the indent of the next line
    enter(view);
    expect(read(view)).toBe(`- ${F}ba\n  |    npm i\n\ntext`);
    for (const [anchor, head] of [[9, 27], [27, 9]]) {   // from the end of the first line to the text below the list
      const over = open(`|- ${F}bash\n  npm i\n  ${F}\n\ntext`);
      over.dispatch({ selection: { anchor, head } });
      enter(over);
      expect(read(over)).toBe(`- ${F}bash\n  |xt`);
    }
    expect(after(`- ${F}bash|\n\n1. ${F}|\n\n- a|`)).toBe(`- ${F}bash\n  |\n\n1. ${F}\n   |\n\n- a\n|`);   // (the last as before: no new item)
    expect(after(`a|\n\n- ${F}bash|`)).toBe(`a\n|\n\n- ${F}bash\n  |`);
    expect(after(`- ${F}bash\n|  |npm i`)).toBe(`- ${F}bash\n\n  |\n  |npm i`);
  });

  it('each Enter is one step to undo, and brings the cursor into view', () => {
    const view = open(`- ${F}bash|`);
    const sent: Transaction[] = [];
    newlineInItemCode({ state: view.state, dispatch: (tr) => sent.push(tr) });
    expect(sent.map((tr) => [tr.scrollIntoView, tr.isUserEvent('input')])).toEqual([[true, true]]);
    enter(view);
    enter(view);
    const twice = read(view);
    expect(twice).toBe(`- ${F}bash\n\n  |`);
    undo(view);
    expect(read(view)).toBe(`- ${F}bash\n  |`);
    undo(view);
    expect(read(view)).toBe(`- ${F}bash|`);
    redo(view);
    redo(view);
    expect(read(view)).toBe(twice);
  });

  it('works without the markdown language (size-gated large documents), where Enter knows no lists', () => {
    const big = 'x\n'.repeat(LANGUAGE_TIER_MARKDOWN_MAX / 2);
    expect(after(`${big}1. ${F}bash|`).slice(big.length)).toBe(`1. ${F}bash\n   |`);
    expect(after(`${big}1. ${F}bash\n   npm i|`).slice(big.length)).toBe(`1. ${F}bash\n   npm i\n   |`);
    for (const none of ['1. a', `- ${F}a${F}`, `-      ${F}bash`]) expect(after(`${big}${none}|`).slice(big.length)).toBe(`${none}\n|`);
    expect(after(`${big}1. |${F}bash`).slice(big.length)).toBe(`1. \n|${F}bash`);
  });

  it('where the parser has not come as far yet, it reads on to the cursor', () => {
    const doc = `${'text\n\n'.repeat(700)}- a\n  ${F}swift\n  x`;
    const state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: markdown() });
    expect(syntaxTree(state).length).toBeLessThan(doc.length);
    let done = '';
    newlineInItemCode({ state, dispatch: (tr) => { done = tr.newDoc.toString(); } });
    expect(done).toBe(`${doc}\n  `);
  });

  it('everything else is what it was', async () => {
    await load('Markdown', 'Swift');
    for (const [text, want] of [
      ['- a|', '- a\n- |'], ['- a|b', '- a\n- |b'], ['1. a|\n2. b', '1. a\n2. |\n3. b'], ['- [x] a|', '- [x] a\n- [ ] |'], ['> a|', '> a\n> |'], ['> - a|', '> - a\n> - |'],
      ['- |', '|'], ['- a\n  - |', '- a\n- |'], ['a|', 'a\n|'], ['  a|', '  a\n  |'],
      // code that is in no list, or begins in a line of its own
      [`${F}bash|`, `${F}bash\n|`], [`${F}bash\n  a|`, `${F}bash\n  a\n  |`], [`  ${F}swift\n  a|\n  ${F}`, `  ${F}swift\n  a\n|\n  ${F}`], [`- a\n\n  ${F}bash|`, `- a\n\n  ${F}bash\n  |`], [`-\n  ${F}bash|`, `-\n  ${F}bash\n  |`],
      // a list or a quote that is code itself
      [`${F}markdown\n>     a|\n${F}`, `${F}markdown\n>     a\n|\n${F}`],
      [`~~~\n- ${F}bash|\n~~~`, `~~~\n- ${F}bash\n|\n~~~`], [`~~~markdown\n- ${F}bash|\n~~~`, `~~~markdown\n- ${F}bash\n|\n~~~`], [`-      ${F}bash|`, `-      ${F}bash\n-  |`],
      // no code block: a task, code in the text, before the fence and inside it
      [`- [ ] ${F}bash|`, `- [ ] ${F}bash\n- [ ] |`], [`- ${F}a${F}|`, `- ${F}a${F}\n- |`], [`- |${F}bash`, `-\n- |${F}bash`], [`- \`|\`\`bash`, '- `\n|``bash'],
      // a quote of text, and code that is indented in one
      ['> - a\n>   b|', '> - a\n>   b\n>   |'], ['> - |', '> |'], ['>     a|', '>     a\n> |'],
    ]) expect(after(text), text).toBe(want);
  });
});

// CONTRACT §12.14 (p). Up to 0.3.3 the first Enter on an empty second item put an empty line above it, and only the next one left the list.
describe('Enter on an empty item', () => {
  it.each([
    // the second one of a list
    ['- a\n- |', '- a\n|'], ['* a\n* |', '* a\n|'], ['1. a\n2. |', '1. a\n|'], ['1) a\n2) |', '1) a\n|'], ['9) a\n10)|', '9) a\n|'], ['- [ ] a\n- [ ] |', '- [ ] a\n|'], ['- [x] a\n- [ ] |', '- [x] a\n|'],
    ['- [ ] a\n- [x] |', '- [ ] a\n|'], ['9. a\n10. |', '9. a\n|'], ['+ a\n+ |', '+ a\n|'], ['-   a\n-   |', '-   a\n|'],
    ['> - a\n> - |', '> - a\n> |'], ['> 1. a\n> 2. |', '> 1. a\n> |'], ['> - [ ] a\n> - [ ] |', '> - [ ] a\n> |'], ['> > - a\n> > - |', '> > - a\n> > |'], ['- > - a\n  > - |', '- > - a\n  > |'],
    // of one in an item: it goes on in the outer one
    ['- a\n  - b\n  - |', '- a\n  - b\n- |'], ['1. a\n   1. b\n   2. |\n2. c', '1. a\n   1. b\n2. |\n3. c'], ['1. a\n   - b\n   - |', '1. a\n   - b\n2. |'], ['- [ ] a\n  - [ ] b\n  - [ ] |', '- [ ] a\n  - [ ] b\n- [ ] |'],
    ['- [X] a\n  - |', '- [X] a\n- [ ] |'], ['- [ ]\n  - |', '- [ ]\n- |'], ['-  a\n   - |', '-  a\n-  |'], ['-    a\n     - |', '-    a\n-    |'], ['-     a\n  - |', '-     a\n- |'], ['0. a\n   - |', '0. a\n1. |'], ['- - a\n  - b\n  - |', '- - a\n  - b\n- |'], ['10. - > a\n    - b\n      - |', '10. - > a\n    - b\n    - |'],
    // … with the indent and the space that the outer one has, tabs too, or with a space where that one has none behind its marker
    ['- a\n\t- b\n\t\t- c\n        - |', '- a\n\t- b\n\t\t- c\n\t- |'], ['1. a\n\t1. b\n\t\t1. c\n        2. |\n\t\t2. d\n\t2. e', '1. a\n\t1. b\n\t\t1. c\n\t2. |\n\t\t1. d\n\t3. e'], ['- a\n  - b\n\t- c\n\t- |', '- a\n  - b\n\t- c\n  - |'],
    ['-\ta\n\t- |', '-\ta\n-\t|'], ['-\t\ta\n\t- |', '-\t\ta\n-\t|'], ['-\t[x]\ta\n\t-\t[ ]\t|', '-\t[x]\ta\n-\t[ ]\t|'], ['- a\n-\t|', '- a\n|'], ['-\n  - |', '-\n- |'], ['1.\n   - b\n   - |', '1.\n   - b\n2. |'],
    // … and in a quote with the signs as they stand there
    ['> - a\n  >   - |', '> - a\n> - |'], ['>- a\n>   - |', '>- a\n>- |'], ['>- - a\n>     - |', '>- - a\n>   - |'], ['>- > - a\n>   >   - |', '>- > - a\n>   > - |'], ['>1.\t- a\n>       - |', '>1.\t- a\n>  \t - |'], ['>>>- >- - a\n>>>   >     - |', '>>>- >- - a\n>>>   >   - |'], ['   > - a\n> - |', '   > - a\n> |'], ['- > > - a\n  > >   - |', '- > > - a\n  > > - |'],
    // others behind it
    ['- a\n- |\n- c', '- a\n|\n- c'], ['1. a\n2. |\n3. c\n4. d', '1. a\n|\n2. c\n3. d'], ['- a\n  - b\n  - |\n  - c', '- a\n  - b\n- |\n  - c'],
    // … whose numbers stay where they do not count up
    ['1. a\n2. |\n5. c\n3. d', '1. a\n|\n5. c\n3. d'], ['1. a\n1. |\n1. c', '1. a\n|\n1. c'], ['0. |\n1. a', '|\n0. a'], ['1. a\n   1. b\n   2. |\n5. c', '1. a\n   1. b\n2. |\n5. c'], ['1. a\n   - b\n   - |\n1. c', '1. a\n   - b\n2. |\n1. c'],
    // … they are in the item that goes on then, and count from 1: right below a text no other number begins a list
    ['1. a\n   1. b\n   2. |\n   3. c\n   4. d\n2. e', '1. a\n   1. b\n2. |\n   1. c\n   2. d\n3. e'], ['1. a\n   1. b\n   2. c\n   3. |\n   4. d', '1. a\n   1. b\n   2. c\n2. |\n   1. d'],
    ['- a\n  1. b\n  2. |\n  3. c', '- a\n  1. b\n- |\n  1. c'], ['- [ ] a\n  1) b\n  2) |\n  3) c', '- [ ] a\n  1) b\n- [ ] |\n  1) c'], ['> 1. a\n>    1. b\n>    2. |\n>    3. c\n>    4. d', '> 1. a\n>    1. b\n> 2. |\n>    1. c\n>    2. d'],
    ['1. a\n\n   1. b\n\n   2. |\n\n   3. c', '1. a\n\n   1. b\n\n2. |\n\n   1. c'], ['- a\n  1. b\n  2. |\n  5. c\n  6. d\n  9. e', '- a\n  1. b\n- |\n  1. c\n  2. d\n  9. e'], ['1. a\n   1. b\n   1. |\n   1. c\n   1. d', '1. a\n   1. b\n2. |\n   1. c\n   1. d'],
    ['1. a\n   1. b\n   - |\n   2. c\n   3. d\n2. e', '1. a\n   1. b\n2. |\n   1. c\n   2. d\n3. e'], ['> - a\n>   1. b\n>   - |\n>   2. c', '> - a\n>   1. b\n> - |\n>   1. c'], ['1. a\n   1. b\n   - |\n   * c\n   2. d', '1. a\n   1. b\n2. |\n   * c\n   2. d'],
    // … or go on in a list that the empty one has; but not where the quote ends the outer list
    ['1. a\n   1. b\n   2. |\n      1. c\n   3. d', '1. a\n   1. b\n2. |\n      1. c\n   2. d'], ['- a\n  1. |\n     - x\n  2. c', '- a\n- |\n     - x\n  1. c'], ['1. a\n   1. |\n      1. b\n      2. c\n   2. d\n   3. e', '1. a\n2. |\n      1. b\n      2. c\n   3. d\n   4. e'], ['- a\n  1. b\n  2. |\n     1. c\n\n     text\n  3. d', '- a\n  1. b\n- |\n     1. c\n\n     text\n  1. d'],
    ['- a\n  > 1. b\n  > 2. |\n  > 3. c', '- a\n  > 1. b\n  > |\n  > 2. c'],
    // … nor behind an empty line, where any number begins one; and they stay when the outer one is left, too: in front of a text there they are a list still
    ['> - a\n>   - |\n>\n>   5. c', '> - a\n> - |\n>\n>   5. c'], ['- a\n  1. b\n- |\n  1. c\n  2. d', '- a\n  1. b\n|\n  1. c\n  2. d'], ['1. a\n   1. b\n2. |\n   1. c\n3. d', '1. a\n   1. b\n|\n   1. c\n2. d'],
    // a task with a number
    ['1. [ ] a\n2. [ ] |', '1. [ ] a\n|'], ['1. [ ] a\n2. [X] |', '1. [ ] a\n|'], ['- a\n1.\t[ ]\t|', '- a\n|'], ['1. [x] a\n2. [x] |\n3. [ ] c', '1. [x] a\n|\n2. [ ] c'], ['> 1) [ ] a\n>    1) [ ] b\n>    2) [ ]  |\n>    3) [ ] c', '> 1) [ ] a\n>    1) [ ] b\n> 2) |\n>    1) [ ] c'],
    // … also right below a text in no item: there the box makes an item of it
    ['a\n1. [ ] |', 'a\n|'], ['> a\n> 1) [x] |\n> 2) [ ] b', '> a\n> |\n> 1) [ ] b'], ['a\n2. [ ] |', 'a\n2. [ ] \n|'],
    // of another kind than the lists around it, right below a text (for the editor's parser it is a part of that)
    ['1. a\n- |', '1. a\n|'], ['- a\n1. |', '- a\n|'], ['> - a\n> 1. |', '> - a\n> |'], ['1. a\n- |\n2. c', '1. a\n|\n2. c'], ['1. a\n   - |\n2. c', '1. a\n2. |\n3. c'], ['- [ ] a\n  1. |', '- [ ] a\n- [ ] |'],
    ['- a\n  - b\n  1. |', '- a\n  - b\n- |'], ['1. a\n   b\n   - |', '1. a\n   b\n2. |'], ['> 1. a\n>    - |\n> 2. c', '> 1. a\n> 2. |\n> 3. c'], ['- > 1. a\n  >    * |', '- > 1. a\n  > 2. |'], ['1. a\n   > b\n   - |\n   2. c', '1. a\n   > b\n2. |\n   1. c'], ['- a\n  1. |\n  2. c\n  3. d', '- a\n- |\n  1. c\n  2. d'],
    // … also behind an item that the editor's parser takes for text and code
    [`- a\n2. ${F}js\n   x\n   ${F}\n   - b\n   - |`, `- a\n2. ${F}js\n   x\n   ${F}\n   - b\n3. |`], [`> - a\n> 2. ${F}js\n>    ${F}\n>    - [ ] |\n> 3. c`, `> - a\n> 2. ${F}js\n>    ${F}\n> 3. |\n> 4. c`],
    // … where it can be one: not the line under a heading, nor code, HTML, or a text in no list
    ['1. a\n   -|', '1. a\n   -\n   |'], ['- a\n\n      - |', '- a\n\n      -\n  |'], ['- <div>\n  - |', '- <div>\n  -\n  |'], ['> <div>\n>\n>- [ ] |', '> <div>\n>\n>- [ ]\n> |'], ['a\n- |', 'a\n- \n|'], ['> a\n> - |', '> a\n> -\n> |'], ['1. a\n   > b\n   > - |\n2. c', '1. a\n   > b\n   > -\n   > |\n2. c'],
    // any other one, as before
    ['- a\n  1. b|\n  2. c', '- a\n  1. b\n  2. |\n  3. c'], ['- |', '|'], ['1. |', '|'], ['- a\n- b\n- |', '- a\n- b\n|'], ['- a\n\n- |', '- a\n\n|'], ['1. a\n2. b\n3. |\n4. d', '1. a\n2. b\n|\n3. d'], ['- a\n  - |', '- a\n- |'], ['> - |', '> |'],
  ])('%j', (text, want) => expect(after(text)).toBe(want));

  it('the cursor can stand in front of the spaces, too, but not in front of the marker or the box, nor behind a box with no space; there all is as before, the numbers too', () => {
    for (const [text, want] of [
      ['- a\n-|  ', '- a\n|  '], ['- a\n- [ ]| ', '- a\n| '], ['1. a\n-| ', '1. a\n| '], ['1. [ ] a\n2. [ ]| \n3. [ ] c', '1. [ ] a\n| \n2. [ ] c'], ['- a\n  - b\n  -|  ', '- a\n  - b\n- |  '],
      ['1. a\n   1. b\n   |2. \n   3. c', '1. a\n   1. b\n\n   |2. \n   3. c'], ['- a\n  1. b\n  -|\n  2. c', '- a\n  1. b\n  -\n  |\n  2. c'],
      ['- a\n  1. b\n  - [ ]|\n  2. c', '- a\n  1. b\n  - [ ]\n  - |\n  2. c'], ['1. a\n   1. b\n   2. [ ]|\n   3. c', '1. a\n   1. b\n   2. [ ]\n   3. |\n   4. c'], ['1. a\n2. |[ ] \n3. c', '1. a\n2.\n3. |[ ] \n4. c'], ['- a\n- [ |] ', '- a\n- [ \n|] '],
    ]) expect(after(text), text).toBe(want);
    const view = open('|- a\n- ');   // (nor is there an item to leave where something is selected)
    view.dispatch({ selection: { anchor: 2, head: 6 } });
    enter(view);
    expect(read(view)).toBe('- \n|');
  });

  it('a number that is a part of the text above is not taken away', () => {
    for (const [text, want] of [
      // (right below a text of its own item only a 1 begins a list)
      ['- born in\n  1999. |', '- born in\n  1999.\n  |'], ['> - a\n>   2) |', '> - a\n>   2)\n>   |'], ['- a\n  11. |', '- a\n  11.\n  |'], ['- a\n  0. |', '- a\n  0.\n  |'], ['- a\n  1. |', '- a\n- |'],
      // (with no space behind it it can be the end of a sentence)
      ['- born in\n1999.|', '- born in\n1999.\n  |'], ['- a\n  1.|', '- a\n  1.\n  |'], ['> - a\n>   1)|', '> - a\n>   1)\n>   |'],
      // (in a numbered list the editor has an item there)
      ['1. a\n   1. b\n   2.|\n   3. c', '1. a\n   1. b\n2. |\n   1. c'],
    ]) expect(after(text), text).toBe(want);
  });

  it('far down in a text, of which a new state has read the beginning only; and where the size gate has removed the language, as before', () => {
    const far = 'text\n\n'.repeat(700), big = 'x\n'.repeat(LANGUAGE_TIER_MARKDOWN_MAX / 2);
    for (const [text, want] of [['- a\n  - b\n  - |', '- a\n  - b\n- |'], ['1. a\n   1. b\n   2. |\n   3. c\n2. d', '1. a\n   1. b\n2. |\n   1. c\n3. d']]) expect(after(far + text).slice(far.length)).toBe(want);
    expect(after(`${big}- a\n- |`).slice(big.length)).toBe('- a\n- \n|');
  });

  it('in a quote in the middle of which a new state stops reading, at character 3,000', () => {
    const list = '> 1. a\n> \n>    - b\n> \n>    - c\n>   \n>    - |\n> \n> 2. d\n> \n> 3. e', want = '> 1. a\n> \n>    - b\n> \n>    - c\n>   \n> 2. |\n> \n> 3. d\n> \n> 4. e';
    for (let n = 2930; n <= 3000; n++) {
      const far = `${'x'.repeat(n - 2)}\n\n`, { state } = open(far + list), sent: Transaction[] = [];
      expect(leaveListItem({ state, dispatch: (tr) => sent.push(tr) })).toBe(true);
      expect(sent[0].newDoc.sliceString(n), String(n)).toBe(want.replace('|', ''));
    }
  });

  it('right below a table, which goes on there for the parser of the editor', () => {
    const view = open('|'), text = '- a\n  | x |\n  | - |\n  1. ';
    view.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: text.length } });
    enter(view);
    expect(view.state.doc.toString()).toBe('- a\n  | x |\n  | - |\n- ');
  });

  it('typed with Enter and Tab only: one Enter for each level, the last one leaves the list', () => {
    expect(typed('|', '- a', 'Enter', 'Enter', 'b')).toBe('- a\nb|');
    expect(typed('|', '- a', 'Enter', 'Tab', 'b', 'Enter', 'Tab', 'c', 'Enter', 'Enter', 'Enter', 'Enter')).toBe('- a\n  - b\n    - c\n|');
    expect(typed('|', '1. a', 'Enter', 'Tab', 'b', 'Enter', 'Enter', 'c', 'Enter', 'Enter')).toBe('1. a\n   1. b\n2. c\n|');
    expect(typed('|', '> - [ ] a', 'Enter', 'Enter', 'b')).toBe('> - [ ] a\n> b|');
  });

  it('one step to undo; the cursor comes into view', () => {
    for (const text of ['- a\n- |', '1. a\n   1. b\n   2. |\n   3. c\n2. d', '> 1. a\n>    - |\n> 2. c']) {
      const view = open(text);
      enter(view);
      expect(read(view)).not.toBe(text);
      undo(view);
      expect(read(view)).toBe(text);
      const { state } = open(text), seen: Transaction[] = [];
      leaveListItem({ state, dispatch: (tr) => seen.push(tr) });
      expect(seen.map((tr) => [tr.scrollIntoView, tr.isUserEvent('input'), tr.startState === state, !!tr.selection])).toEqual([[true, true, true, true]]);
    }
  });

  it('typed in the middle of a numbered list in an item: what stands behind it stays a list in the preview', () => {
    const text = typed('1. a\n   1. b|\n   2. c\n2. d', 'Enter', 'Enter', 'x');
    expect(text).toBe('1. a\n   1. b\n2. x|\n   1. c\n3. d');
    expect(lists(text.replace('|', ''))).toBe('[a [b] x [c] d]');
  });

  it('several cursors do what they did up to 0.3.3: CodeMirror numbers a list anew for each of them', () => {
    for (const [text, want] of [
      ['- a\n- |\n\n1. b\n2. |', '- a\n\n- |\n\n1. b\n\n2. |'], ['- a|\n\n1. b\n2. |', '- a\n- |\n\n1. b\n\n2. |'],
      ['1. a|\n2. |\n3. c\n4. d', '1. a\n2. |\n\n3. |\n4. c\n5. d'], ['1. a\n2. |\n3. |\n4. d', '1. a\n\n2. |\n|\n3. d'],
      ['- |\n\ntext\n\n- a\n- b\n  |\n  c', '|\n\ntext\n\n- a\n- b\n\n  |\n  c'],
    ]) expect(after(text), text).toBe(want);
  });

  it('a line with no marker is no empty item, in the second one of a list either', () => {
    for (const [text, want] of [['- a\n- b\n  |\n  c', '- a\n- b\n\n  |\n  c'], ['1. a\n2. b\n   |\n   c', '1. a\n2. b\n\n   |\n   c'], ['> - a\n> - b\n>   |\n>   c', '> - a\n> - b\n>\n>   |\n>   c']]) expect(after(text)).toBe(want);
  });
});

// CONTRACT §12.14 (p). Up to 0.3.3 the new line had no `>`: the quote ended there, and the code in it. And behind a fence on a line of its
// own in an item the languages that count from column 0 (Swift, Ruby, Lua …) left the item at the second Enter.
describe('Enter in code in a quote, or behind a fence on a line of its own in an item', () => {
  const html = (text: string): string => new MarkdownIt().render(text);
  beforeAll(() => load('Markdown'));

  it.each([
    ['> ', '> '], ['>', '> '], ['>  ', '>  '], ['> > ', '> > '], ['>> ', '>> '], ['a\n\n> b\n>\n> ', '> '],
    ['> - ', '>   '], ['> 1. a\n> 2. ', '>    '], ['> - a\n>   ', '>   '], ['> - a\n>\n>   - ', '>     '],
    ['- > ', '  > '], ['1. a\n\n   > ', '   > '], ['- > 1. ', '  >    '], ['> - > ', '>   > '],
    ['>- ', '>   '], ['>>1. ', '>>    '], ['>- >', '>   > '], ['>-\t', '>    '],   // (a sign with no space behind it)
  ])('%j: what is typed line by line is in the quote, to the end of the code', (before, start) => {
    for (const fence of [F, '~~~']) {
      const view = open(`${before}${fence}bash|`);
      for (const line of ['# b', '', 'npm i', fence]) {
        enter(view);
        expect(read(view).endsWith(`\n${start}|`), read(view)).toBe(true);
        view.dispatch(view.state.replaceSelection(line));
      }
      const text = view.state.doc.toString();
      expect(text).toBe(`${before}${fence}bash\n${start}# b\n${start.replace(/[^>]*$/, '')}\n${start}npm i\n${start}${fence}`);
      expect(html(text)).toContain('<pre><code class="language-bash"># b\n\nnpm i\n</code></pre>\n');
      enter(view);   // behind the end of the code the quote goes on, as behind a text
      expect(read(view)).toBe(`${text}\n${start}|`);
    }
  });

  it.each([
    ['1. a\n   ', 3], ['- a\n  ', 2], ['- a\n\n  ', 2], ['- a\n    ', 4], ['- a\n\t', 4], ['- a\n  - b\n    ', 4], ['10. a\n\n    ', 4],
  ])('%j: such a line never stands left of its fence, in any language', async (before, column) => {
    const names = ['Ruby', 'Swift', 'Lua', 'Kotlin', 'C#', 'Nginx', 'Shell', 'JavaScript', 'Python'];
    await load(...names);
    for (const name of names) {
      const view = open(`${before}${F}${name.toLowerCase()}|`);
      for (const line of ['a = 1;', 'b = 2;', '', 'c = 3;', F]) {
        enter(view);
        expect(read(view).endsWith(`\n${' '.repeat(column)}|`), `${name}: ${read(view)}`).toBe(true);
        view.dispatch(view.state.replaceSelection(line));
      }
      expect(html(view.state.doc.toString()), name).toContain('>a = 1;\nb = 2;\n\nc = 3;\n</code></pre>\n</li>');
    }
  });

  it('what the language of the code adds is counted from the code', async () => {
    await load('Ruby', 'JavaScript', 'Python');
    for (const [before, start] of [['> ', '> '], ['> - ', '>   '], ['- > ', '  > '], ['- ', '  '], ['1. a\n   ', '   ']]) {
      expect(after(`${before}${F}js\n${start}if (a) {|}`)).toBe(`${before}${F}js\n${start}if (a) {\n${start}  |\n${start}}`);
      expect(after(`${before}${F}python\n${start}def f():|`)).toBe(`${before}${F}python\n${start}def f():\n${start}  |`);
      expect(after(`${before}${F}ruby\n${start}def f|`)).toBe(`${before}${F}ruby\n${start}def f\n${start}  |`);
      expect(after(`${before}${F}\n${start}    a|`)).toBe(`${before}${F}\n${start}    a\n${start}    |`);
    }
  });

  it.each([
    [`> ${F}|bash`, `> ${F}\n> |bash`],
    [`> ${F}bash\n> npm |  i\n> ${F}`, `> ${F}bash\n> npm \n> |i\n> ${F}`],
    [`> ${F}bash\n>   |\n> npm i`, `> ${F}bash\n>\n>   |\n> npm i`],
    [`> ${F}bash\n> |npm i`, `> ${F}bash\n> \n> |npm i`],
    [`> ${F}bash\n|> npm i`, `> ${F}bash\n>\n> |npm i`], [`> ${F}bash\n>| npm i`, `> ${F}bash\n>\n> |npm i`],
    [`> ${F}bash\n>npm i|`, `> ${F}bash\n>npm i\n> |`], [`> ${F}bash\n>\ta|`, `> ${F}bash\n>\ta\n>   |`], [`>   ${F}bash\n>\ta|`, `>   ${F}bash\n>\ta\n>   |`],
    [`>   ${F}bash\n> a|`, `>   ${F}bash\n> a\n>   |`],
    [`- ${F}markdown\n  >      a|\n  ${F}`, `- ${F}markdown\n  >      a\n  |\n  ${F}`],   // (a sample of a quote)
    [`> ${F}bash|\n\n1. a\n   ${F}|\n\n> text|\n\n${F}|`, `> ${F}bash\n> |\n\n1. a\n   ${F}\n   |\n\n> text\n|\n\n${F}\n|`],   // (the third as before)
  ])('with the cursor elsewhere in it, or several of them: %j', (text, want) => expect(after(text)).toBe(want));

  it('a selection: what is left of its last line begins like the others', () => {
    const doc = `> ${F}bash\n> npm i\n> foo\n> ${F}\n\ntext`;
    for (const [from, to, want] of [
      [15, 26, `> ${F}bash\n> npm\n> |${F}\n\ntext`], [15, 23, `> ${F}bash\n> npm\n> |\n> ${F}\n\ntext`],
      [15, 18, `> ${F}bash\n> npm\n> |foo\n> ${F}\n\ntext`], [15, 19, `> ${F}bash\n> npm\n> |foo\n> ${F}\n\ntext`],
      [9, 33, `> ${F}bash\n> |xt`],
    ] as const) {
      for (const [anchor, head] of [[from, to], [to, from]]) {
        const view = open(`|${doc}`);
        view.dispatch({ selection: { anchor, head } });
        enter(view);
        expect(read(view)).toBe(want);
      }
    }
    // Three clicks on the line of the closing fence; from the end of the line above it; and to where the quote has less or more signs.
    for (const [from, next, want] of [
      [18, '> then', '>\n> |then'], [17, '> then', '> |then'], [17, '>then', '> |then'], [17, '>   then', '> |  then'], [17, '> > then', '> |> then'], [17, 'then', '> |then'],
    ] as const) {
      const view = open(`|> ${F}bash\n> npm i\n> ${F}\n${next}`);
      view.dispatch({ selection: { anchor: from, head: 24 } });
      enter(view);
      expect(read(view), next).toBe(`> ${F}bash\n> npm i\n${want}`);
    }
  });

  it('in much code: with the indent that the language gives, or that of the line above where it would take the language too long', async () => {
    await load('Python');
    for (const [before, start] of [['> ', '> '], ['- a\n  ', '  ']]) {
      // (one long line: the parser has little time on a loaded machine)
      expect(after(`${before}${F}python\n${start}# ${'x'.repeat(3000)}\n${start}def f():|`).slice(-(12 + 2 * start.length))).toBe(`${start}def f():\n${start}  |`);
      const code = ['def f(a):', '  return a + 1', 'x = 1'].map((line) => `${start}${line}\n`).join('').repeat(2500);
      expect(after(`${before}${F}python\n${code}${start}y = 2|`).slice(-(7 + 2 * start.length))).toBe(`${start}y = 2\n${start}|`);
    }
  });

  it('leaves any other code to CodeMirror', async () => {
    await load('Markdown');
    for (const text of [`${F}python\n  def f():`, `  ${F}swift\n  a`, `${F}markdown\n- > a`, `> a\n\n${F}\na`]) {
      expect(newlineInItemCode({ state: EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: markdown({ codeLanguages: languages }) }), dispatch: () => expect.unreachable() })).toBe(false);
    }
  });

  it('each Enter is one step to undo', () => {
    const view = open(`> - ${F}bash|`);
    enter(view);
    enter(view);
    const twice = read(view);
    expect(twice).toBe(`> - ${F}bash\n>\n>   |`);
    undo(view);
    expect(read(view)).toBe(`> - ${F}bash\n>   |`);
    undo(view);
    expect(read(view)).toBe(`> - ${F}bash|`);
    redo(view);
    redo(view);
    expect(read(view)).toBe(twice);
  });
});
