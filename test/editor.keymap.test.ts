// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { redo, undo } from '@codemirror/commands';
import { forceParsing } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { search, searchKeymap, searchPanelOpen } from '@codemirror/search';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { createEditor, LANGUAGE_TIER_MARKDOWN_MAX } from '../src/editor/createEditor';
import { commandKeymap, dedentListItem, deleteListMarkerBackward, indentListItem, keymapSignature, newlineInItemCode } from '../src/editor/keymap';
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
    expect(view.state.doc.toString()).toBe('1. a\n   2. b');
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
  const F = '```';
  /** The app's own editor: Enter goes through all of its bindings. Each `|` in a text is a cursor. */
  const open = (text: string): EditorView => {
    const { view, setDoc } = createEditor({ parent: document.body.appendChild(document.createElement('div')), bus: createBus(), registry: createFakeRegistry(), theme: 'light' });
    const parts = text.split('|');
    let at = 0;
    setDoc(parts.join(''));
    view.dispatch({ selection: EditorSelection.create(parts.slice(0, -1).map((p) => EditorSelection.cursor(at += p.length))) });
    return view;
  };
  const enter = (view: EditorView): void => {
    forceParsing(view, view.state.doc.length, 5000);   // (a loaded machine: the parser has 20 ms per change)
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor')).toBe(true);
  };
  const read = (view: EditorView): string =>
    view.state.selection.ranges.reduceRight((text, r) => `${text.slice(0, r.head)}|${text.slice(r.head)}`, view.state.doc.toString());
  const after = (text: string): string => {
    const view = open(text);
    enter(view);
    return read(view);
  };
  const load = (...names: string[]) => Promise.all(names.map((n) => languages.find((l) => l.name === n)!.load()));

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
  });

  it('everything else is what it was', async () => {
    await load('Markdown');
    for (const [text, want] of [
      ['- a|', '- a\n- |'], ['- a|b', '- a\n- |b'], ['1. a|\n2. b', '1. a\n2. |\n3. b'], ['- [x] a|', '- [x] a\n- [ ] |'], ['> a|', '> a\n> |'], ['> - a|', '> - a\n> - |'],
      ['- |', '|'], ['- a\n  - |', '- a\n- |'], ['- a\n- |', '- a\n\n- |'], ['a|', 'a\n|'], ['  a|', '  a\n  |'],
      // code that is in no list, or begins in a line of its own
      [`${F}bash|`, `${F}bash\n|`], [`${F}bash\n  a|`, `${F}bash\n  a\n  |`], [`- a\n\n  ${F}bash|`, `- a\n\n  ${F}bash\n  |`], [`-\n  ${F}bash|`, `-\n  ${F}bash\n  |`],
      // a list that is code itself
      [`~~~\n- ${F}bash|\n~~~`, `~~~\n- ${F}bash\n|\n~~~`], [`~~~markdown\n- ${F}bash|\n~~~`, `~~~markdown\n- ${F}bash\n|\n~~~`], [`-      ${F}bash|`, `-      ${F}bash\n-  |`],
      // no code block: a task, code in the text, before the fence and inside it
      [`- [ ] ${F}bash|`, `- [ ] ${F}bash\n- [ ] |`], [`- ${F}a${F}|`, `- ${F}a${F}\n- |`], [`- |${F}bash`, `-\n- |${F}bash`], [`- \`|\`\`bash`, '- `\n|``bash'],
      // a quote loses its sign in code, in a list or not
      [`> ${F}bash|`, `> ${F}bash\n|`], [`> - ${F}bash|`, `> - ${F}bash\n|`], [`- > ${F}bash|`, `- > ${F}bash\n|`],
    ]) expect(after(text), text).toBe(want);
  });
});
