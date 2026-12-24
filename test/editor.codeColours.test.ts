// @vitest-environment jsdom
// The code of a fence with a language has the preview's colours in the editor (SPEC §7, CONTRACT §12.16). Both panes are
// read the same way, through the real style sheets: jsdom's computed style keeps `var(--hl-…)`, so what is compared is
// the token behind every character, and light and dark are one test (the tokens flip, the names do not).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { forceParsing, LanguageDescription, syntaxTreeAvailable } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { findNext, openSearchPanel, SearchQuery, setSearchQuery } from '@codemirror/search';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBus } from '../src/shared/bus';
import { createEditor, disposeEditor, LANGUAGE_TIER_FULL_MAX } from '../src/editor/createEditor';
import type { EditorApi } from '../src/shared/types';
import { highlightCode } from '../src/worker/highlight';
import { createFakeRegistry, installLayoutStubs } from './editor.helpers';

installLayoutStubs();

let editor: EditorApi;

beforeEach(() => {
  document.head.innerHTML = `<style>${readFileSync(resolve(process.cwd(), 'src/styles/hljs.css'), 'utf8')}</style>`;
  document.body.innerHTML = '<div></div>';
  vi.spyOn(Date, 'now').mockReturnValue(Date.now());   // the parser stops after 20 ms: on a loaded Mac in the middle of the code
  editor = createEditor({ parent: document.body.firstElementChild as HTMLElement, bus: createBus(), registry: createFakeRegistry(), theme: 'light' });
});
afterEach(() => {
  vi.restoreAllMocks();
  disposeEditor(editor);
});

/** The text of `root` with the look of every character: its colour's token, and "italic" / "bold" when it is. */
function chars(root: Element): { text: string; looks: string[] } {
  let text = '';
  const looks: string[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = getComputedStyle(n.parentElement!);
    const look = [/var\(--(?:mdr-)?(.+)\)/.exec(s.color)?.[1] ?? s.color, s.fontStyle === 'italic' && 'italic', Number(s.fontWeight) >= 600 && 'bold'].filter(Boolean).join(' ');
    text += n.textContent;
    for (const _ of n.textContent!) looks.push(look);
  }
  return { text, looks };
}
/** The look of `part` (all of it: several looks are joined by "+"), at its first place in the pane. */
function look(pane: { text: string; looks: string[] }, part: string): string {
  const at = pane.text.indexOf(part);
  expect(at, `${JSON.stringify(part)} is in the pane`).toBeGreaterThan(-1);
  return [...new Set(pane.looks.slice(at, at + part.length))].join('+');
}
const lines = (): Element => editor.view.contentDOM;
const preview = (code: string, lang: string) => {
  const pre = document.createElement('pre');
  pre.innerHTML = `<code class="hljs">${highlightCode(code, lang, Infinity)}</code>`;
  // hljs.css lets these two inherit; jsdom weighs that rule wrongly against the one before it.
  for (const e of pre.querySelectorAll('.hljs-punctuation, .hljs-operator')) e.replaceWith(...e.childNodes);
  document.body.append(pre);
  const pane = chars(pre);
  pre.remove();
  return pane;
};
/** Puts `md` in the editor and waits until the languages it needs are loaded: `part` is no longer plain text. */
async function show(md: string, part: string): Promise<{ text: string; looks: string[] }> {
  editor.setDoc(md);
  await vi.waitFor(() => expect(look(chars(lines()), part)).not.toMatch(/^(code-)?fg$/), { timeout: 10_000, interval: 20 });
  return chars(lines());
}

const JS = '```js\nconst a = 1;\n```\n';

// Per language (the first word of the name): code, and the words of it that must have the named --hl-* token in both panes.
const SAMPLES: Record<string, { code: string; words: Record<string, string[]> }> = {
  js: {
    code: [
      '// a note', 'import { Marked } from "marked";', 'const limit = 42;', 'export async function render(text) {',
      '  if (!text.length) return null;', '  console.log(`size ${text.length}`, MAX_SIZE);', '  return new Marked({ gfm: true }).parse(text.replace(/a+/g, "b\\n"));', '}',
      'setTimeout(() => again("x"), limit);', 'class Pane extends View {', '  #items = [];', '  draw() { return this; }', '}', 'const { readFile, mode: flag, stat } = fs;', 'const both = flag ? limit : fs;',
      'const twice = async (n) => n * this.#size;',
    ].join('\n'),
    words: {
      'hl-keyword': ['import', 'from', 'const', 'export', 'async', 'function', 'if', 'return', 'new', 'class', 'extends'],
      'hl-string': ['"marked"', '`size ', '"b\\n"', '"x"'],
      'hl-number': ['42'],
      'hl-comment italic': ['// a note'],
      'hl-function': ['render', 'log', 'parse', 'replace', 'again', 'draw', 'twice'],
      'hl-title': ['=>'],
      'hl-type': ['Marked', 'Pane', 'View'],
      'hl-literal': ['null', 'true', 'setTimeout'],
      'hl-variable': ['console', 'MAX_SIZE', 'this'],
      'hl-attr': ['length', 'gfm', 'mode'],
      'hl-meta': ['${'],
      'hl-regexp': ['/a+/g'],
      'hl-variable+code-fg': ['this.#size'],
      'code-fg': ['limit', '{', ');', '#items', 'readFile', 'flag', 'stat', 'limit : '],
    },
  },
  'js with JSX': {
    code: 'function Hello() {\n  return <b className="big">Good day</b>;\n}\nconst after = "it";',
    words: {
      'hl-tag': ['<b', '</b>'], 'hl-attr': ['className'], 'hl-string': ['"big"', '"it"'], 'hl-keyword': ['function', 'return', 'const'], 'code-fg': ['Good day'],
    },
  },
  ts: {
    code: 'interface Size {\n  width: number;\n  label?: string;\n}\nexport function area(size: Size, unit?: string): number {\n  return size.width * 2;\n}',
    words: {
      'hl-keyword': ['interface', 'export', 'function', 'return'], 'hl-type': ['Size'], 'hl-attr': ['width', 'label', 'size', 'unit'], 'hl-function': ['area'],
      'hl-number': ['2'],
    },
  },
  python: {
    code: [
      '# a note', 'import os', 'from typing import Optional', '', '@cached', 'class Store(Base):', '    """Keeps items."""', '    limit = 42', '',
      '    async def load(self, path, *more):', '        if path is None:', '            return False', '        self.items = list(range(10))',
      '        print(f"loaded {limit:>8}", len(path))',
    ].join('\n'),
    words: {
      'hl-keyword': ['import', 'from', 'class', 'async', 'def', 'if', 'is', 'return'],
      'hl-string': ['"""Keeps items."""', '"loaded '],
      'hl-number': ['42', '10'],
      'hl-comment italic': ['# a note'],
      'hl-function': ['load'],
      'hl-type': ['Store', 'Optional'],
      'hl-literal': ['None', 'False', 'list', 'range', 'print', 'len'],
      'hl-meta': ['@', '*', '>'],
      'hl-variable+code-fg': ['self.items'],
      'code-fg': ['os', 'limit'],
    },
  },
  css: {
    code: [
      '/* a note */', '@media print { body { margin: 0; } }', '#main .card > a:hover { color: #fff; width: 12px !important; }',
      'input[type="text"] { background: url("a.png"); --gap: 1.5em; display: flex; }',
      '@media screen and (min-width: 40em) { a { padding: var(--fg); } }', '@keyframes in { from { top: 0; } }',
    ].join('\n'),
    words: {
      'hl-keyword': ['@media', 'body', 'input', 'and', 'from'],
      'hl-literal': ['url', 'var'],
      'hl-string': ['hover', '[type="text"]', '"a.png"'],
      'hl-number': ['0', '#fff', '12px', '1.5em'],
      'hl-comment italic': ['/* a note */'],
      'hl-type': ['#main', 'card'],
      'hl-attr': ['margin', 'color', 'width', 'background', '--gap', 'display', 'min-width'],
      'hl-meta': ['!important'],
      'code-fg': ['flex', '{', ';', '--fg'],
    },
  },
  scss: {
    code: '$gap: 4px;\n.card { margin: $gap; }', words: { 'hl-variable': ['$gap'], 'hl-number': ['4px'], 'hl-attr': ['margin'] },
  },
  html: {
    code: [
      '<!DOCTYPE html>', '<!-- a note -->', '<div class="card" style="top: 0" hidden>Tom &amp; Ann</div>',
      '<style>', '.card { color: red; background: url("a.png"); }', '</style>', '<script>', 'const url = 42; // why', '</script>',
    ].join('\n'),
    words: {
      'hl-meta': ['<!DOCTYPE '],
      'hl-comment italic': ['<!-- a note -->', '// why'],
      'hl-tag': ['<div', '=', '</div>', '<style>', '</script>'],
      'hl-attr': ['class', 'hidden', 'color'],
      'hl-string': ['"card"', 'top:'],
      'hl-symbol': ['&amp;'],
      'hl-keyword': ['const'],
      'hl-number': ['42'],
      'hl-literal': ['url'],   // in the style sheet; in the script it is a name like any other
      'code-fg': ['Tom ', ' Ann', 'red', 'url ='],
    },
  },
  json: {
    code: '{\n  "name": "mdreader",\n  "size": 42,\n  "tags": ["a", null],\n  "private": true\n}',
    words: {
      'hl-attr': ['"name"', '"size"', '"private"'],
      'hl-string': ['"mdreader"', '"a"'],
      'hl-number': ['42'],
      'hl-keyword': ['null', 'true'],
      'code-fg': ['{', ': ', ']'],
    },
  },
  'json without its braces': {
    code: '"scripts": {\n  "build": "vite"\n},\n"size" : 42',
    words: { 'hl-attr': ['"scripts"', '"build"', '"size"'], 'hl-string': ['"vite"'], 'hl-number': ['42'] },
  },
  bash: {
    code: [
      '#!/bin/bash', '# a note', 'npm install && git status || true', '$ npm ci', 'export NAME="world"', 'for f in $HOME/*; do', '  if [ -f $f ]; then', '    echo "found" 42', '  fi', 'done',
      'cd build; sudo mkdir out', 'greet() {', '}',
    ].join('\n'),
    words: {
      'hl-comment italic': ['# a note'],
      'hl-keyword': ['for', 'do', 'if', 'then', 'fi', 'done'],
      'hl-string': ['"world"', '"found"'],
      'hl-variable': ['$HOME', '$f'],
      'hl-literal': ['true', 'export', 'echo', 'cd', 'sudo', 'mkdir'],
      'code-fg': ['npm install', '$ npm ci', 'git status', 'NAME=', '42', 'build'],
    },
  },
  yaml: {
    code: '# a note\nname: build\non: [push, tag]\njobs:\n  - needs: "lint"\n    timeout: 42\n    fast: true\n    debug: off',
    words: {
      'hl-comment italic': ['# a note'], 'hl-attr': ['name:', 'jobs:', 'needs:'], 'hl-string': ['build', 'push', '"lint"', 'off'], 'hl-number': ['42'],
      'hl-literal': ['true'], 'hl-symbol': ['-'], 'code-fg': [','],
    },
  },
  toml: {
    code: '# a note\n[package]\nname = "app"\nsize = 42\nprivate = true',
    words: {
      'hl-comment italic': ['# a note'], 'hl-attr': ['name', 'size'], 'hl-string': ['"app"'], 'hl-number': ['42'], 'hl-literal': ['true'],
    },
  },
  diff: {
    code: '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-old line\n+new line\n the same',
    words: {
      'hl-comment italic': ['--- a/x.txt', '+++ b/x.txt'], 'hl-meta': ['@@ -1,2 +1,2 @@'], 'hl-deletion': ['-old line'], 'hl-addition': ['+new line'], 'code-fg': ['the same'],
    },
  },
  php: {
    code: '<?php\n$list = many($items);\n$list->sort(1);',
    words: { 'hl-variable': ['$list', '$items'], 'hl-function': ['many', 'sort'], 'hl-number': ['1'] },
  },
  java: {
    code: 'public class OrderService {\n  private int size = 1;\n  public Order find(long id) { return null; }\n}',
    words: {
      'hl-keyword': ['public', 'class', 'private', 'return'], 'hl-type': ['OrderService', 'int'], 'hl-variable': ['size'], 'hl-function': ['find'],
      'hl-number': ['1'], 'hl-literal': ['null'],
    },
  },
  kotlin: {
    code: 'class Cart(val size: Int) {\n  fun total(rate: Int): Int { return 42 }\n}',
    words: { 'hl-keyword': ['class', 'val', 'fun', 'return'], 'hl-type': ['Cart'], 'hl-function': ['total'], 'hl-number': ['42'], 'code-fg': ['size'] },
  },
  swift: {
    code: 'struct Cart {\n  func total(rate: Int) -> Int { return 42 }\n}',
    words: { 'hl-keyword': ['struct', 'func', 'return'], 'hl-type': ['Cart', 'Int'], 'hl-function': ['total'], 'hl-number': ['42'] },
  },
  ruby: {
    code: 'class Cart\n  def total\n    puts "x"\n  end\n  def add(item)\n  end\nend',
    words: { 'hl-keyword': ['class', 'def', 'end'], 'hl-type': ['Cart'], 'hl-function': ['total', 'add'], 'hl-string': ['"x"'], 'code-fg': ['puts'] },
  },
  rust: {
    code: "pub fn sum<'a>(items: &'a [u32]) -> u32 {\n  let total: u32 = items.iter().sum();\n  total\n}",
    words: {
      'hl-keyword': ['pub', 'fn', 'let'], 'hl-function': ['sum', 'iter'], 'hl-symbol': ["'a"], 'hl-type': ['u32'], 'hl-variable': ['total'], 'code-fg': ['items'],
    },
  },
  sql: {
    code: 'SELECT name, COUNT(*), SUM(price)\nFROM orders -- all\nWHERE id IS NOT NULL AND id > 42;',
    words: {
      'hl-keyword': ['SELECT', 'FROM', 'WHERE', 'IS', 'NOT', 'NULL', 'AND'], 'hl-literal': ['COUNT', 'SUM'], 'hl-comment italic': ['-- all'], 'hl-number': ['42'],
      'code-fg': ['name', 'price'],
    },
  },
  ini: {
    code: '; a note\n[core]\nautocrlf = true\nport = 3306\neditor = "vim"\nuser = ann',
    words: {
      'hl-comment italic': ['; a note'], 'hl-title bold': ['[core]'], 'hl-attr': ['autocrlf', 'port'], 'hl-literal': ['true'], 'hl-number': ['3306'],
      'hl-string': ['"vim"'], 'code-fg': ['ann'],
    },
  },
};


describe('code of a fence with a language', () => {
  for (const [title, { code, words }] of Object.entries(SAMPLES)) {
    it(`${title}: every kind of word has the preview's colour`, async () => {
      const lang = title.split(' ')[0];
      const there = preview(code, lang);
      const first = Object.values(words)[0][0];
      const here = await show(`# Title\n\n\`\`\`${lang}\n${code}\n\`\`\`\n`, first);
      const found = Object.entries(words).flatMap(([token, list]) => list.map((w) => [w, token, look(there, w), look(here, w)]));
      expect(found).toEqual(found.map(([w, token]) => [w, token, token, token]));
    });
  }

  it('the name of a section has its colour too, but is not bold as in the preview', async () => {
    const code = '[package]\nname = "app"';
    expect(look(preview(code, 'toml'), '[package]')).toBe('hl-title bold');
    expect(look(await show(`\`\`\`toml\n${code}\n\`\`\`\n`, 'name'), '[package]')).toBe('hl-title');
  });
});

describe('what stays as it was', () => {
  it('ordinary Markdown has no code colours, HTML in the text included', async () => {
    const md = [
      '# Head *it* `ab`', '', 'Text **bold** ~~gone~~ `code` [link](https://a.b "t") <https://c.d> &amp; \\* x<br>y <!-- inline -->', '',
      '<!-- a comment -->', '', '<div class="card">', 'in html', '</div>', '', '<style>#id { color: red }</style>', '', '> quote', '', '- [x] item 1', '',
      '| a | b |', '|---|---|', '| 1 | 2 |', '', '```', 'const plain = "1";', '```', '', '    const indented = "1";', '', '```text', '100% of {text} $x$', '```', '',
      '[ref]: https://e.f "title"', '', '```js', 'const last = 1;', '```', '',
    ].join('\n');
    const pane = await show(md, 'last = 1');
    const coloured = [...lines().querySelectorAll('[class*="cm-hl-"]')].map((e) => e.closest('.cm-line')!.textContent);
    expect(new Set(coloured)).toEqual(new Set(['const last = 1;']));
    expect(['Text ', ' item 1', '<!-- a comment -->', '<div class="card">', '<br>', '&amp;', '100% of {text} $x$'].map((w) => look(pane, w))).toEqual(Array(7).fill('fg'));
    expect(['#', '**', '```', 'link', 'code', 'const plain = "1";'].map((w) => look(pane, w))).toEqual(['accent bold', 'accent bold', 'accent', 'link', 'code-fg', 'code-fg']);
  });

  it('a ```markdown fence keeps the look of Markdown in the editor', async () => {
    const pane = await show('```markdown\n# Head\n\nText [link](u)\n```\n', '# Head');
    expect(lines().querySelector('[class*="cm-hl-"]')).toBeNull();
    expect(look(pane, 'Text ')).toBe('fg');
  });

  it('above 128 KB code has one colour, as the code languages are off there', async () => {
    await show(JS, 'const');
    editor.setDoc(`${JS}\n\`\`\`py\n${'x = 1\n'.repeat(300)}\`\`\`\n${'word\n'.repeat(LANGUAGE_TIER_FULL_MAX / 5)}`);
    expect(forceParsing(editor.view, JS.length + 1900, 5000)).toBe(true);
    expect(look(chars(lines()), 'const a = 1;')).toBe('code-fg');
    expect(lines().querySelector('[class*="cm-hl-"]')).toBeNull();
  });

  it('so has the code of a fence whose name only contains that of a language', async () => {
    await show('```java\nclass A {}\n```\n', 'class');
    editor.setDoc('```javascript{1,3}\nclass A {}\n```\n');
    expect(forceParsing(editor.view, 30, 5000)).toBe(true);
    expect(lines().querySelector('[class*="cm-hl-"]')).toBeNull();
  });

  it('with a name that only the preview knew the code keeps its font, and Enter the indent of the line above', async () => {
    const { view } = editor;
    const enter = (at: number) => {
      view.dispatch({ selection: { anchor: at } });
      expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }), 'editor')).toBe(true);
      return editor.getText();
    };
    const style = (e: Element) => ['fontFamily', 'fontSize', 'color', 'backgroundColor'].map((k) => getComputedStyle(e)[k as 'color']);
    await show('```py\ndef f():\n    return 1\n```\n\n`x`\n', 'def');
    const inline = [...lines().querySelectorAll('span')].find((e) => e.textContent === 'x')!;
    expect(style(lines().querySelector('.cm-hl-keyword')!.parentElement!)).toEqual(style(inline));
    const codeFont = style(inline).slice(0, 2);
    expect(codeFont[0]).toBe('var(--mdr-content-font-mono)');
    expect(enter(27)).toBe('```py\ndef f():\n    return 1\n    \n```\n\n`x`\n');
    // Typed at the end of a document, a fence is still open.
    await show('```py\ndef f():\n    return 1', 'def');
    expect(enter(27)).toBe('```py\ndef f():\n    return 1\n    ');
    // A name that the editor knew: the code font without the background, and the indent of the language, as ever.
    for (const name of ['js', 'javascript', 'jsx']) {
      const md = `\`\`\`${name}\nif (a) {\n}\n\`\`\`\n`;
      await show(md, 'if');
      expect(lines().querySelector('.cm-hl-code'), name).toBeNull();
      const [family, size, , background] = style(lines().querySelector('.cm-hl-plain')!);
      expect([family, size], name).toEqual(codeFont);
      expect(background, name).not.toContain('--mdr-code-bg');
      expect(enter(md.indexOf('{') + 1), name).toBe(md.replace('{', '{\n  '));
    }
  });
});

describe('where the code stands', () => {
  it('in a quote or a list only the code is coloured, not the marks before it', async () => {
    const pane = await show('> ```js\n> const a = `x\n> y`;\n> return;\n> ```\n\n- item\n\n  ```js\n  let b = 2;\n  ```\n', 'let');
    expect(['const', 'return', 'let'].map((w) => look(pane, w))).toEqual(Array(3).fill('hl-keyword'));
    // A template literal goes over two lines: the quote mark between them is not part of it.
    const second = [...lines().children].find((l) => l.textContent === '> y`;')!;
    expect(chars(second).looks).toEqual(['accent', 'fg-muted', 'hl-string', 'hl-string', 'code-fg']);
  });

  it('a word that is all of the code, or of its line in a list, has its colour', async () => {
    const pane = await show('```js\nreturn\n```\n\n- item\n\n  ```js\n  /* one\n  two */\n  done\n  ```\n', 'return');
    expect(['return', 'one', 'two', 'done'].map((w) => look(pane, w))).toEqual(['hl-keyword', 'hl-comment italic', 'hl-comment italic', 'code-fg']);
    // Typed: what was the whole code for a moment.
    for (const name of ['js', 'py']) {
      await show(`\`\`\`${name}\nreturn\n\`\`\`\n`, 'return');
      editor.setDoc(`\`\`\`${name}\n\n\`\`\`\n`);
      [...'return 2'].forEach((insert, i) => editor.view.dispatch({ changes: { from: 6 + i, insert } }));
      expect(['return', '2'].map((w) => look(chars(lines()), w)), name).toEqual(['hl-keyword', 'hl-number']);
    }
  });

  it('a fence without code does no harm to the others', async () => {
    expect(look(await show(`\`\`\`js\n\`\`\`\n\n${JS}\n\`\`\`js`, 'const'), 'const')).toBe('hl-keyword');
  });

  it('in a quote too, code that is scrolled to is coloured, and only what is in view', async () => {
    await show(JS, 'const');
    const { view } = editor;
    /** The marks of the code: more than those of any other plugin. */
    const marks = () => Math.max(...view.state.facet(EditorView.decorations).map((d) => (typeof d === 'function' ? d(view) : d).size));
    for (const quote of ['', '> ']) {
      editor.setDoc(`${quote}\`\`\`js\n${`${quote}let b = 2;\n`.repeat(3000)}${quote}\`\`\`\n`);
      expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
      expect(marks()).toBeLessThan(2000);
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length) });
      expect(look(chars(lines()), 'let')).toBe('hl-keyword');
      expect(marks()).toBeLessThan(2000);
    }
  });

  it('code that is scrolled to is coloured', async () => {
    await show(JS, 'const');
    editor.setDoc(`${JS}\n${'word\n'.repeat(400)}\n\`\`\`js\nlet b = 2;\n\`\`\`\n`);
    const { view } = editor;
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    expect(lines().textContent).not.toContain('let');
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length) });
    expect(look(chars(lines()), 'let')).toBe('hl-keyword');
  });

  it('the colours stay while the parser is not through with a large fence', async () => {
    await show(`\`\`\`js\n${'const a = "x";\n'.repeat(3000)}\`\`\`\n`, 'const');
    const { view } = editor;
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));   // its time is up at once
    view.dispatch({ changes: { from: 6, insert: 'x' } });
    expect(syntaxTreeAvailable(view.state, view.viewport.to)).toBe(false);
    view.dispatch({ selection: { anchor: 7 } });
    expect(lines().querySelectorAll('.cm-hl-keyword').length).toBeGreaterThan(20);
    expect(look(chars(lines().children[2]), 'const')).toBe('hl-keyword');   // moved on with the text
    vi.restoreAllMocks();
    expect(forceParsing(view, view.state.doc.length, 5000)).toBe(true);
    expect(look(chars(lines()), 'xconst')).toBe('code-fg');
  });

  it('a long last fence never counts as read after the first go, wherever that runs out of time', async () => {
    const md = `\`\`\`js\n${'const a = "x";\n'.repeat(300)}\`\`\`\n`;
    await show(md, 'const');
    let looks = 0;   // at the clock
    let last = Infinity;
    vi.spyOn(Date, 'now').mockImplementation(() => (++looks > last ? 1000 : 0));
    editor.setDoc(md);
    const all = looks;
    const read = Array.from({ length: 40 }, (_, left) => {
      looks = 0;
      last = all - left;
      editor.setDoc(md);
      return syntaxTreeAvailable(editor.view.state, md.length);
    });
    expect(read).toEqual(Array(40).fill(false));
  });

  it('a language that cannot be loaded does not hold up the others', async () => {
    const [go, lua] = ['go', 'lua'].map((name) => LanguageDescription.matchLanguageName(languages, name)!);
    const support = lua.load();
    vi.spyOn(go, 'load').mockRejectedValue(new Error('no connection'));
    vi.spyOn(lua, 'load').mockReturnValue(new Promise((done) => setTimeout(() => done(support), 100)));
    await show('```go\nfunc main() {}\n```\n\n```lua\nlocal a = 1\n```\n', 'local');
    expect(look(chars(lines()), 'func')).toBe('code-fg');
    expect(syntaxTreeAvailable(editor.view.state)).toBe(true);
  });

  it('a line of more than 5000 characters has one colour, for the sake of typing', async () => {
    const pane = await show(`\`\`\`js\nconst a = 1;\nlet b = [${'0, '.repeat(2000)}];\n\`\`\`\n`, 'const');
    expect(['const', 'let', '0, 0'].map((w) => look(pane, w))).toEqual(['hl-keyword', 'code-fg', 'code-fg']);
    expect(look(await show(`\`\`\`js\nvar c = [${'1, '.repeat(1500)}];\n\`\`\`\n`, 'var'), 'var')).toBe('hl-keyword');
  });

  it('typing recolours the word that was typed', async () => {
    await show(JS.replace('const', 'cons'), '1');
    expect(look(chars(lines()), 'cons')).toBe('code-fg');
    editor.view.dispatch({ changes: { from: 10, insert: 't' } });
    expect(look(chars(lines()), 'const')).toBe('hl-keyword');
  });

  it('`void` is a type where a type stands', async () => {
    const pane = await show('```ts\nfunction f(): void {}\nvoid f();\n```\n', 'function');
    expect([look(pane, 'void {'), look(pane, 'void f')]).toEqual(['hl-type+code-fg', 'hl-keyword+code-fg+hl-function']);
  });

  it('short names that the preview knows are known here too', async () => {
    for (const [name, code, word] of [['py', 'def f(): pass', 'def'], ['mjs', 'const a = 1', 'const'], ['rs', 'let a = 1;', 'let'], ['JS title="a.js"', 'const a = 1', 'const']]) {
      expect(look(await show(`\`\`\`${name}\n${code}\n\`\`\`\n`, word), word), name).toBe('hl-keyword');
    }
    // The languages that share the table of another.
    for (const [name, code, word, token] of [['tsx', 'const a = <b c="d">x</b>;', '<b', 'hl-tag'], ['less', 'a { top: 1px }', 'top', 'hl-attr'], ['xml', '<a b="c"/>', 'b', 'hl-attr']]) {
      expect(look(await show(`\`\`\`${name}\n${code}\n\`\`\`\n`, word), word), name).toBe(token);
    }
    // Not a name of a language, but one of every object.
    editor.setDoc('```constructor\nconst a = 1\n```\n');
    expect(look(chars(lines()), 'const a = 1')).toBe('code-fg');
  });

  it('the found text and a bracket without its partner keep their own colour', async () => {
    // Also where mdHighlightStyle colours the word: #main is a labelName to it.
    await show('```css\n#main { top: 0 }\n```\n', 'top');
    const { view } = editor;
    openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'main' })) });
    findNext(view);
    expect(look(chars(lines()), 'main')).toBe('accent-fg');
    await show('```py\nmain = 1\n```\n', '1');
    openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'main' })) });
    findNext(view);
    expect(look(chars(lines()), 'main')).toBe('accent-fg');
    expect(getComputedStyle(lines().querySelector('.cm-searchMatch-selected > *')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');   // not that of code
    await show('```js\nconst a = (1;\n```\n', 'const');
    view.dispatch({ selection: { anchor: 16 } });
    expect(look(chars(lines()), '(')).toBe('danger');
  });
});
