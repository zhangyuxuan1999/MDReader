// src/worker/outline.ts — heading scan (ATX, setext, markdown headings inside glued HTML regions) with
// global slug dedupe (SPEC 4.3.9). Incremental (fix round, lead decision 8g): each block caches its heading
// entries (text, base slug, text hash) on the block object for its lifetime; a keystroke costs one O(blocks)
// filter walk plus the fingerprint. A text edit in one heading patches that entry and the slugs sharing its
// old/new base; a pure line shift patches line numbers; only an inserted/removed heading rebuilds the list.
import type { OutlineEntry } from '../shared/types';
import { BlockKind, DEFAULT_RENDER_OPTIONS } from '../shared/types';
import { fnv1a32, fnv1a64 } from '../shared/hash';
import { createMarkdownWith, type Markdown, type References } from './md';
import { maySetext, scan, type Block } from './segmenter';
import { slugify } from '../shared/slug';
export { slugify };

type Level = OutlineEntry['level'];
/** One heading inside a block; `off` is its 0-based line offset from the block start. */
export interface Head { level: Level; text: string; base: string; textHash: number; off: number }
/** Heading entries of one block (stored on Block.outline). */
export interface OutlineHeads { heads: Head[] }

export interface OutlineState {
  /** Flattened heads of the last build (reference-stable while their blocks are unchanged). */
  order: Head[];
  /** Parallel to `order`: line of each head at the last build (typed, so a shift check never touches entry objects). */
  lines: Int32Array;
  /** Parallel to `order`: dedupe rank (0 → base slug, n → `base-n`). */
  ranks: Int32Array;
  entries: OutlineEntry[];
  fingerprint: string;
}

export function createOutlineState(): OutlineState {
  return { order: [], lines: new Int32Array(0), ranks: new Int32Array(0), entries: [], fingerprint: '' };
}

/** Without one of these a text is shown as it is written. Of a longer one, the first part is taken. */
const MARKS = /[\\`*_~<&[]/;
const MAX_PARSED = 2000;
let parser: Markdown | null = null;

/**
 * To find the end of a quote the parser reads on to the next empty line, or one that begins something else; but a quote that
 * ends in a heading or in code is over at the next line without a `>`. So a chat of thousands of them without an empty line
 * takes it many seconds, in which nothing of the document is shown. The lines it reads in this way are counted (`readOn`),
 * and a block that has it read more than so many (some 40 ms) is not looked through.
 */
const MAX_READ_ON = 1_000_000;
const TOO_MANY = new Error('too many lines read on');
let readOn = 0;
let lastRead = 0;

function markdown(): Markdown['md'] {
  if (!parser) {
    parser = createMarkdownWith(DEFAULT_RENDER_OPTIONS, null);
    parser.enableMath();
    // The rule for quotes asks the rules of its chain about every line without a `>`; those with one between them count too.
    parser.md.block.ruler.before('table', 'read_on', (_state, line, _end, silent) => {
      if (silent) {
        readOn += line > lastRead ? line - lastRead : 1;
        lastRead = line;
        if (readOn > MAX_READ_ON) throw TOO_MANY;
      }
      return false;
    }, { alt: ['blockquote'] });
  }
  return parser.md;
}

/**
 * The text of a heading as the reader sees it, read by the parser that renders it: without markers, link addresses, images
 * (alt is not visible text) and tags; a code span and `snake_case` are as they are written. A formula keeps its TeX and
 * its `$`. Inner whitespace is kept (it matches the rendered textContent), a line break is a space. `refs`: the document's
 * reference definitions; `[1.0.0]` is a link only when it has one.
 */
function shownText(s: string, refs: References): string {
  if (!MARKS.test(s)) return s.replace(/\n/g, ' ');
  let out = '';
  for (const t of markdown().parseInline(s.slice(0, MAX_PARSED), { references: refs })[0].children ?? []) {
    if (t.type === 'text' || t.type === 'code_inline') out += t.content;
    else if (t.type === 'math_inline' || t.type === 'math_display') out += t.markup + t.content + t.markup;
    else if (t.type === 'softbreak' || t.type === 'hardbreak') out += ' ';
  }
  return out.trim();
}

/** The text of a `#` heading line. */
export function headingText(line: string, refs: References = {}): string {
  return shownText(line.replace(/^ {0,3}#{1,6}[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '').trim(), refs);
}

function head(level: Level, text: string, off: number): Head {
  return { level, text, base: slugify(text), textHash: fnv1a32(level + text), off };
}

const ATX = /^ {0,3}(#{1,6})(?:\s|$)/;

function atxHead(line: string, off: number, refs: References): Head | null {
  const m = ATX.exec(line);
  return m ? head(m[1].length as Level, headingText(line, refs), off) : null;
}

/** The `===` / `---` headings of a block, as the parser that renders it finds them: below a line of text there can also be a
 *  rule, a table or a code block with such a line in it (```` ```yaml ````, `---`). */
function setextHeads(lines: string[], b: { kind: BlockKind; startLine: number; lineCount: number }, base: number, refs: References): Head[] {
  const out: Head[] = [];
  if (!maySetext(lines, b)) return out;
  const md = markdown();
  const tokens: ReturnType<typeof md.parse> = [];
  readOn = lastRead = 0;
  try {
    md.block.parse(lines.slice(b.startLine - 1, b.startLine - 1 + b.lineCount).join('\n'), md, { references: {} }, tokens);
  } catch (e) {
    if (e === TOO_MANY) return out;
    throw e;
  }
  tokens.forEach((t, k) => {
    if (t.type !== 'heading_open' || t.level > 0) return;
    const text = tokens[k + 1].content.replace(/[ \t]*\n[ \t]*/g, '\n');
    out.push(head(Number(t.tag[1]) as Level, shownText(text, refs), b.startLine - 1 + t.map![0] - base));
  });
  return out;
}

/** Markdown headings inside a (glued) HTML region: everything after a blank line is markdown again. */
function htmlHeads(lines: string[], b: Block, refs: References): Head[] {
  const s = b.startLine - 1;
  const out: Head[] = [];
  scan(
    lines,
    s,
    (start, count, kind) => {
      if (kind === BlockKind.Heading) {
        const h = atxHead(lines[start], start - s, refs);
        if (h) out.push(h);
      } else {
        for (const h of setextHeads(lines, { kind, startLine: start + 1, lineCount: count }, s, refs)) out.push(h);
      }
      return false;
    },
    { end: s + b.lineCount, htmlGlue: false },
  );
  return out;
}

function headsOf(lines: string[], b: Block, refs: References): Head[] {
  if (b.outline) return b.outline.heads;
  const heads = computeHeads(lines, b, refs);
  b.outline = { heads };
  return heads;
}

function computeHeads(lines: string[], b: Block, refs: References): Head[] {
  if (b.kind === BlockKind.Heading) {
    const h = atxHead(lines[b.startLine - 1], 0, refs);
    const out = h ? [h] : [];
    // the lines after the heading line are prose: a setext heading there is rendered as one too
    // (`# Title\nSubtitle\n---`), so the outline must list it (SPEC 4.3.9).
    if (b.lineCount >= 3) {
      for (const s of setextHeads(lines, { kind: BlockKind.Prose, startLine: b.startLine + 1, lineCount: b.lineCount - 1 }, b.startLine - 1, refs)) out.push(s);
    }
    return out;
  }
  if (b.kind === BlockKind.Html) return htmlHeads(lines, b, refs);
  return setextHeads(lines, b, b.startLine - 1, refs);
}

const slugOf = (base: string, rank: number): string => (rank === 0 ? base : `${base}-${rank}`);

/**
 * Recomputes the outline into `state`; returns true when the entries (text, level or line) changed.
 * `state.entries` is patched in place where possible (the previously posted array was cloned by postMessage).
 * (When `refs` changes, the caller drops the `outline` of every block with a bracket.)
 */
export function updateOutline(state: OutlineState, blocks: Block[], lines: string[], refs: References = {}): boolean {
  const order: Head[] = [];
  const lineOf: number[] = [];
  const hashOf: number[] = [];
  const idOf: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.lineCount < 2 && b.kind !== BlockKind.Heading) continue;
    const heads = headsOf(lines, b, refs);
    for (let k = 0; k < heads.length; k++) {
      const h = heads[k];
      order.push(h);
      lineOf.push(b.startLine + h.off);
      hashOf.push(h.textHash);
      idOf.push(b.id);
    }
  }
  const n = order.length;
  const prev = state.order;
  const entries = state.entries;
  if (prev.length === n) {
    // same number of headings: patch changed entries in place (text edit in a heading) and shifted lines
    let changed = false;
    for (let i = 0; i < n; i++) {
      const h = order[i];
      if (prev[i] === h) continue;
      changed = true;
      const e = entries[i];
      const oldBase = prev[i].base;
      e.text = h.text;
      e.level = h.level;
      if (oldBase !== h.base) {
        // ranks of the entries sharing the old base after i decrease, those sharing the new base increase
        // prev[j] is the head entries[j] currently reflects (positions < i are already patched)
        let before = 0;
        for (let j = 0; j < n; j++) {
          if (j === i) continue;
          const ejBase = prev[j].base;
          if (j < i) {
            if (ejBase === h.base) before++;
            continue;
          }
          if (ejBase === oldBase) entries[j].slug = slugOf(oldBase, --state.ranks[j]);
          else if (ejBase === h.base) entries[j].slug = slugOf(h.base, ++state.ranks[j]);
        }
        state.ranks[i] = before;
        e.slug = slugOf(h.base, before);
      }
      prev[i] = h;
    }
    const oldLines = state.lines;
    for (let i = 0; i < n; i++) {
      const line = lineOf[i];
      if (oldLines[i] !== line) {
        oldLines[i] = line;
        entries[i].line = line;
        changed = true;
      }
      const e = entries[i];
      if (e.blockId !== idOf[i]) e.blockId = idOf[i];
    }
    if (!changed && state.fingerprint !== '') return false;
  } else {
    // a heading was inserted or removed: rebuild the entries with global slug dedupe (O(headings) map work)
    const seen = new Map<string, number>();
    const fresh: OutlineEntry[] = new Array(n);
    const ranks = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const h = order[i];
      const r = seen.get(h.base) ?? 0;
      seen.set(h.base, r + 1);
      ranks[i] = r;
      fresh[i] = { level: h.level, text: h.text, slug: slugOf(h.base, r), line: lineOf[i], blockId: idOf[i] };
    }
    state.entries = fresh;
    state.order = order;
    state.lines = Int32Array.from(lineOf);
    state.ranks = ranks;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < n; i++) {
    h1 = Math.imul(h1 ^ hashOf[i], 16777619);
    h2 = Math.imul(h2 ^ hashOf[i], 2246822519) + 0x9e3779b9;
    h1 = Math.imul(h1 ^ lineOf[i], 16777619);
    h2 = Math.imul(h2 ^ lineOf[i], 2246822519) + 0x9e3779b9;
  }
  const fp = `${h1 >>> 0}:${h2 >>> 0}:${n}`;
  if (fp === state.fingerprint) return false;
  state.fingerprint = fp;
  return true;
}

/** One-shot build over a fresh state. TEST/BENCH ONLY — the worker keeps one OutlineState and calls
 *  `updateOutline`; this helper exists so a test can compare an incremental result with a fresh build. */
export function buildOutline(blocks: Block[], lines: string[]): { entries: OutlineEntry[]; cache: Map<number, OutlineHeads> } {
  const state = createOutlineState();
  updateOutline(state, blocks, lines);
  const cache = new Map<number, OutlineHeads>();
  for (const b of blocks) if (b.outline) cache.set(b.id, b.outline);
  return { entries: state.entries, cache };
}

/** Fingerprint of a finished outline. TEST ONLY (`updateOutline` maintains its own, cheaper one). */
export function outlineFingerprint(entries: OutlineEntry[]): string {
  const [lo, hi] = fnv1a64(entries.map((e) => e.level + e.text + e.line).join('\n'));
  return `${hi}:${lo}:${entries.length}`;
}
