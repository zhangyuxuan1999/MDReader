// src/editor/codeColours.ts — colours for the code of a fence with a language (SPEC §7, CONTRACT §12.16): the preview's
// own, i.e. the --hl-* token that styles/hljs.css gives the same kind of word, so both panes and both themes agree.
//
// Not a HighlightStyle: that applies to the whole document, and to CodeMirror the HTML of the Markdown text is the same
// language as a ```html fence, so its tags and comments would be coloured too. This plugin looks inside FencedCode only.
import { indentService, LanguageDescription, LanguageSupport, StreamLanguage, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Prec, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { highlightTree, tagHighlighter, tags as t, type Highlighter, type Tag } from '@lezer/highlight';
import { held } from './selectionMatches';

/** The --hl-* tokens; cmTheme.ts has the class cm-hl-<name> for each. */
export const CODE_COLOURS = [
  'keyword', 'string', 'number', 'comment', 'function', 'type', 'attr', 'tag', 'variable', 'literal', 'title', 'meta',
  'deletion', 'addition', 'regexp', 'symbol',
] as const;
type Colour = (typeof CODE_COLOURS)[number];

/** How the colour of a word ('': none) is told where the editor's grammars do not settle it: by its spelling, by the character
 *  before it and the text behind it on the line. highlight.js goes by the same signs. */
type Rule = (word: string, before: string, after: string) => Colour | '';
/** What the grammars call the words of a colour. */
type Table = [colour: Colour | Rule, ...tags: Tag[]][];

/** Words that highlight.js knows by their spelling (its built-ins), as far as they are met every day; and the colour of the others. */
const spelled = (words: [RegExp, Colour][], others: Colour | Rule | '' = ''): Rule => (word, before, after) =>
  words.find(([spelling]) => spelling.test(word))?.[1] ?? (typeof others === 'string' ? others : others(word, before, after));
/** A name in a program: it has a colour in (text: string). */
const name: Rule = (_word, _before, after) => (/^\??:/.test(after) ? 'attr' : '');
/** A property. `size() {` is a method, and { a, b }, #list and var(--gap) have no colour. */
const property: Rule = (word, before, after) =>
  after.startsWith('(') ? 'function' : word.startsWith('#') || (before !== '.' && /^\s*(?:$|[),;}]|= )/.test(after)) ? '' : 'attr';
/** A text of JSON: "size": 1 is no property to CodeMirror when the braces around it are left out. */
const jsonText: Rule = (_word, _before, after) => (/^\s*:/.test(after) ? 'attr' : 'string');

// The same tag is not the same colour in every language of the preview (`true`: literal in JavaScript, keyword in JSON),
// so a family of languages adds its own rows to the common ones; a later row wins.
const COMMON: Table = [
  ['keyword', t.keyword],
  ['string', t.string, t.escape],
  ['number', t.number, t.color, t.unit],
  ['comment', t.comment],
  ['function', t.function(t.definition(t.variableName))],
  ['type', t.typeName, t.className],
  ['literal', t.bool, t.null, t.atom, t.macroName],
  ['variable', t.special(t.variableName)],
  ['meta', t.meta],
  ['regexp', t.regexp],
  ['title', t.heading],
];
const CLASS = /^[A-Z]\w*[a-z]/;
const JS_WORDS: [RegExp, Colour][] = [
  [/^(?:JSON|undefined|require|exports|eval|is(?:Finite|NaN)|parse(?:Float|Int)|(?:clear|set)(?:Interval|Timeout)|(?:de|en)codeURI(?:Component)?)$/, 'literal'],
  [/^(?:arguments|console|document|global|localStorage|module|self|sessionStorage|window|[A-Z][A-Z\d_]+)$/, 'variable'],
  [CLASS, 'type'],
];
/** `const add = (a, b) => …` */
const ARROW = /^\s*=\s*(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*=>/;
const jsName = spelled(JS_WORDS, name);
const JS: Table = [
  [property, t.propertyName, t.labelName],
  ['title', t.function(t.punctuation)],   // =>
  [spelled(JS_WORDS, 'function'), t.function(t.variableName)],
  [jsName, t.variableName],
  [(word, before, after) => (ARROW.test(after) ? 'function' : jsName(word, before, after)), t.definition(t.variableName)],
  [(word, _before, after) => (word === 'void' && !/^\s*[\w(]/.test(after) ? 'type' : 'keyword'), t.operatorKeyword],   // f(): void
  ['variable', t.self, t.atom],
  ['attr', t.attributeName],   // JSX
  ['tag', t.tagName, t.angleBracket],
  ['meta', t.special(t.brace)],
];
const CSS_WORDS: [RegExp, Colour][] = [
  [/^(?:and|or|not|only|from|to)$/, 'keyword'],
  [/^url$/, 'literal'],
];
const CSS: Table = [
  [property, t.propertyName, t.variableName],
  ['keyword', t.tagName],
  ['string', t.attributeName, t.constant(t.className), t.squareBracket],
  [spelled([[/^[~|^$*]?=$/, 'string']]), t.compareOperator],   // [type="text"]
  ['type', t.labelName, t.derefOperator],
  [spelled(CSS_WORDS, 'literal'), t.operatorKeyword],
  ['meta', t.modifier],
  [spelled(CSS_WORDS), t.atom, t.logicOperator],
];
const HTML: Table = [
  ['tag', t.tagName, t.angleBracket, t.definitionOperator],
  ['attr', t.attributeName],
  ['symbol', t.character],
];
const JSON_TABLE: Table = [
  ['attr', t.propertyName],
  [jsonText, t.string],
  ['keyword', t.bool, t.null],
];
const YAML_WORDS: [RegExp, Colour][] = [
  [/^:$/, 'attr'],
  [/^-$/, 'symbol'],
  [/^(?:true|false|null|yes|no)$/i, 'literal'],
  [/^[-+.\d][-+.:\dTZ_]*$/, 'number'],
];
const YAML: Table = [
  ['attr', t.propertyName],
  [spelled(YAML_WORDS), t.separator],
  [spelled(YAML_WORDS, 'string'), t.content],
  ['meta', t.labelName],
];
const INI: Table = [   // and TOML
  ['attr', t.propertyName, t.definition(t.variableName)],
  [spelled([[/^\[/, 'title']], 'literal'), t.atom],   // [section]
  [spelled([[/^\s*["']/, 'string'], [/^\s*(?:true|false|on|off|yes|no)\s*$/i, 'literal'], [/^\s*[-+]?\d[\d.]*\s*$/, 'number']]), t.quote],   // a value
];
const PYTHON_WORDS: [RegExp, Colour][] = [
  [/^self$/, 'variable'],
  [/^(?:abs|all|any|bool|bytes|callable|chr|classmethod|dict|dir|enumerate|eval|exec|filter|float|format|frozenset|getattr|hasattr|hash|help|hex|id|input|int|isinstance|issubclass|iter|len|list|locals|map|max|min|next|object|open|ord|pow|print|property|range|repr|reversed|round|set|setattr|slice|sorted|staticmethod|str|sum|super|tuple|type|vars|zip)$/, 'literal'],
  [/^(?:Any|Callable|Dict|Generic|List|Literal|Optional|Sequence|Set|Tuple|Type|Union)$/, 'type'],
];
const PYTHON: Table = [
  [spelled(PYTHON_WORDS), t.variableName],
  [spelled(PYTHON_WORDS, 'keyword'), t.keyword],
  [spelled([[/^async$/, 'keyword']], 'meta'), t.modifier],   // *args, {x!r:>8}
];
const SHELL_WORDS: [RegExp, Colour][] = [
  [/^\$\S/, 'variable'],
  [/^(?:cat|cd|chmod|chown|chroot|cp|cut|echo|exit|export|kill|ln|ls|mkdir|mv|nl|rm|rmdir|set|shopt|shred|sleep|sort|source|sudo|tee|touch|unset|wc|who|yes)$/, 'literal'],
];
const SHELL: Table = [
  [spelled(SHELL_WORDS), t.variableName, t.number],   // $NAME, NAME=, and the commands CodeMirror knows: git and npm as well, which highlight.js does not
  [spelled(SHELL_WORDS, 'keyword'), t.keyword],
];
const PHP: Table = [
  ['variable', t.variableName, t.special(t.propertyName)],
  ['function', t.function(t.variableName), t.function(t.propertyName)],
];
// In these a definition can be that of a class, of a method or of a variable.
const JAVA: Table = [
  [(word, _before, after) => (/^\s*\(/.test(after) ? 'function' : /^\s*=/.test(after) ? 'variable' : CLASS.test(word) ? 'type' : ''), t.definition(t.variableName)],
];
const KOTLIN: Table = [   // Swift and Ruby as well
  [spelled([[CLASS, 'type']], (_word, _before, after) => (/^\s*(?:$|(?:<[^>]*>)?\()/.test(after) ? 'function' : '')), t.definition(t.variableName)],
];
const RUST: Table = [
  ['function', t.function(t.variableName), t.function(t.propertyName)],
  ['symbol', t.special(t.variableName)],   // 'a
  [(_word, _before, after) => (/^(?::[^=;]*)?\s*=/.test(after) ? 'variable' : ''), t.definition(t.variableName)],   // let a: T = …
];
const SQL_WORDS: [RegExp, Colour][] = [
  [/^(?:abs|avg|cast|coalesce|count|dense_rank|extract|first_value|lag|last_value|lead|lower|max|min|mod|rank|round|row_number|substring|sum|trim|upper)$/i, 'literal'],
];
const SQL: Table = [
  [spelled(SQL_WORDS), t.name],
  [spelled(SQL_WORDS, 'keyword'), t.keyword],
  ['keyword', t.null],
];
const FILE_NAME: [RegExp, Colour][] = [[/^(?:---|\+\+\+) /, 'comment']];
const DIFF: Table = [
  [spelled(FILE_NAME, 'deletion'), t.deleted],
  [spelled(FILE_NAME, 'addition'), t.inserted],
];

/** The rules, by the class that stands for each in the highlighters. */
const RULES = new Map<string, Rule>();
function classOf(colour: Colour | Rule): string {
  if (typeof colour === 'string') return colour;
  const name = `rule-${RULES.size}`;
  RULES.set(name, colour);
  return name;
}
const highlighter = (table: Table, ...tops: string[]): Highlighter => ({
  style: tagHighlighter([...COMMON, ...table].map(([colour, ...tag]) => ({ tag, class: classOf(colour) }))).style,
  scope: tops.length ? (top) => tops.includes(top.name) : undefined,
});
const js = [highlighter(JS)];
const css = [highlighter(CSS)];
/** The style and script elements of an HTML fence are trees of their own, told apart by their top node. So is the value of
 *  a style attribute (Styles): one string in the preview. */
const html: Highlighter[] = [
  highlighter(HTML, 'Document'), highlighter(JS, 'Script', 'SingleExpression'), highlighter(CSS, 'StyleSheet'),
  { style: (tags) => (tags.length ? 'string' : null), scope: (top) => top.name === 'Styles' },
];
const ini = [highlighter(INI)];
const php = [highlighter(PHP)];
const kotlin = [highlighter(KOTLIN)];
const common = [highlighter([])];
/** By the name in @codemirror/language-data. */
const LANGUAGES: Record<string, Highlighter[]> = {
  JavaScript: js, JSX: js, TypeScript: js, TSX: js, CSS: css, SCSS: css, LESS: css, Sass: css, HTML: html, XML: html,
  JSON: [highlighter(JSON_TABLE)], YAML: [highlighter(YAML)], TOML: ini, 'Properties files': ini, Python: [highlighter(PYTHON)],
  Shell: [highlighter(SHELL)], PHP: php, Perl: php, diff: [highlighter(DIFF)], SQL: [highlighter(SQL)], Java: [highlighter(JAVA)],
  Kotlin: kotlin, Swift: kotlin, Ruby: kotlin, Rust: [highlighter(RUST)],
};

/** The everyday ones of the names that a fence can have in the preview (highlight.js's) and @codemirror/language-data does
 *  not list. Not `console`: its lines are output as much as commands, and CodeMirror's shell mode would read all of them as
 *  code. And JavaScript is read as JSX here, as the preview does. */
const ALIASES = new Map(Object.entries({
  js: 'JSX', javascript: 'JSX', mjs: 'JSX', cjs: 'JSX', jsonc: 'JSON', py: 'Python', ipython: 'Python', mts: 'TypeScript',
  cts: 'TypeScript', rs: 'Rust', golang: 'Go', kt: 'Kotlin', kts: 'Kotlin', h: 'C', cc: 'C++', cxx: 'C++', hh: 'C++', hpp: 'C++',
  pl: 'Perl', pm: 'Perl', vb: 'VB.NET', vbnet: 'VB.NET', objectivec: 'Objective-C', patch: 'Diff', plist: 'XML', svg: 'XML',
  wasm: 'WebAssembly',
}));
const find = (name: string, fuzzy: boolean) => LanguageDescription.matchLanguageName(languages, ALIASES.get(name.toLowerCase()) ?? name, fuzzy);

/** The language of a fence by its name, for the Markdown parser. As ever, that is also one whose name is only a part of
 *  `name`: Java for ```javascript{1,3}, LaTeX for ```text. Such a fence has no colours, in the preview neither (`coloursOf`). */
export function fenceLanguage(name: string): LanguageDescription | null {
  const found = find(name, true);
  if (!found || found.support) return found;
  // One whose file does not arrive (no connection) is plain text. Otherwise its code counts as unread for good: the parser does
  // not come back for the languages that load later, and the colours only move along with what is typed (`update` below).
  return LanguageDescription.of({ ...found, load: () => found.load().catch(() => (found.support = plainText)) });
}
const plainText = new LanguageSupport(StreamLanguage.define({ token: (line) => (line.skipToEnd(), null) }));

/** The names that the editor did not know up to 0.3.3: the code was plain text to it, in the code font, and Enter repeated the
 *  indent of the line above. These two stay (the rules of the languages go in steps of two spaces, whatever the code has). */
const COLOURS_ONLY = new Set([...ALIASES.keys()].filter((name) => !LanguageDescription.matchLanguageName(languages, name)));

/** How the code of a fence called `name` is coloured; null: not at all. */
function coloursOf(name: string): Highlighter[] | null {
  const language = find(name, false)?.name;
  return !language || language === 'Markdown' ? null : LANGUAGES[language] ?? common;   // Markdown keeps the look it has in the editor
}

type Tree = ReturnType<typeof syntaxTree>;
type Node = Tree['topNode'];

/** The first word behind the marks of a fence. */
function nameOf(state: EditorState, fence: Node): string {
  const info = fence.firstChild?.nextSibling;
  return info?.name === 'CodeInfo' ? /^\S*/.exec(state.sliceDoc(info.from, info.to))![0] : '';
}

const mark = (name: string, inclusiveStart = false) => Decoration.mark({ class: `cm-hl-${name}`, inclusiveStart });
const MARKS = new Map<string, Decoration>(CODE_COLOURS.map((c) => [c, mark(c)]));
/** All of the code, under the words. It has to open first, or it lies over a word that is the whole code: the first one typed. */
const PLAIN = mark('plain', true);
const PLAIN_IN_CODE_FONT = mark('code', true);
/** A longer line of code has one colour: a key draws all words of its line anew, and that took more than 5 ms (SPEC §11, P5). */
const LONG_LINE = 5_000;

/** The decorations for the code in the visible part of the document. */
function colour({ state, visibleRanges }: EditorView, tree: Tree): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const { from, to } of visibleRanges) {
    /** The visible code of the fence being read: one stretch, or one per line in a quote or an indented list item. */
    let parts: { from: number; to: number }[] = [];
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name === 'FencedCode') parts = [];
        else if (node.name === 'CodeText' && node.from < to && node.to > from) parts.push({ from: Math.max(from, node.from), to: Math.min(to, node.to) });
      },
      leave(node) {
        if (node.name !== 'FencedCode' || !parts.length) return;
        const fence = node.node;
        const name = nameOf(state, fence);
        const highlighters = coloursOf(name);
        // The tree of the code hangs over its CodeText nodes; it is not there when the language is unknown or switched off.
        const code = highlighters && fence.enter(parts[0].from, 1);
        if (!code || !code.tree || code.name === 'CodeText') return;
        const plain = COLOURS_ONLY.has(name.toLowerCase()) ? PLAIN_IN_CODE_FONT : PLAIN;
        for (const part of parts) marks.push(plain.range(part.from, part.to));
        let first = 0;
        let line = state.doc.lineAt(parts[0].from);
        highlightTree(code.tree, highlighters, (x, y, cls) => {
          const a = code.from + x;
          const b = code.from + y;
          if (a > line.to) line = state.doc.lineAt(a);
          if (line.length > LONG_LINE) return;
          let c = cls.slice(cls.lastIndexOf(' ') + 1);   // the innermost, should there be several
          const rule = RULES.get(c);
          if (rule) {
            const [from, to] = [a - line.from, b - line.from];
            c = rule(line.text.slice(from, to), line.text.charAt(from - 1), line.text.slice(to));
          }
          const mark = MARKS.get(c);
          if (!mark) return;
          // What goes over several lines (a comment, a string) leaves out the marks of the quote between them.
          while (parts[first].to <= a) first++;
          for (let i = first; i < parts.length && parts[i].from < b; i++) marks.push(mark.range(Math.max(a, parts[i].from), Math.min(b, parts[i].to)));
        }, parts[0].from - code.from, parts[parts.length - 1].to - code.from);
      },
    });
  }
  return Decoration.set(marks, true);
}

/** Highest precedence: the innermost spans, inside those of mdHighlightStyle, which sees some of its own tags in code
 *  (#main in CSS is a labelName). */
const colours = Prec.highest(ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  late = false;
  constructor(view: EditorView) {
    this.decorations = colour(view, syntaxTree(view.state));
  }
  update({ view, state, startState, changes, docChanged, viewportChanged }: ViewUpdate) {
    const tree = syntaxTree(state);
    if (held(view) || ((docChanged || this.late) && !syntaxTreeAvailable(state, view.viewport.to))) {
      // An input method is at work, or the parser is not through with the visible text yet. Until then the colours move along
      // with the text: the tree can be as long as the document and have next to nothing of a large fence.
      this.decorations = this.decorations.map(changes);
    } else if (this.late || tree !== syntaxTree(startState) || viewportChanged) {
      this.decorations = colour(view, tree);
    }
    this.late = held(view);
  }
}, { decorations: (v) => v.decorations }));

const indent = indentService.of(({ state }, pos) => {
  let node: Node | null = syntaxTree(state).resolveInner(pos, -1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  return node && COLOURS_ONLY.has(nameOf(state, node).toLowerCase()) ? null : undefined;   // null: that of the line above
});

export const codeColours: Extension = [colours, indent];
