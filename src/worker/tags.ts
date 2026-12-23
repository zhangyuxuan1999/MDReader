// src/worker/tags.ts — raw tags that would hide the text behind them (CONTRACT §12.14 (n)).
//
// `<title>`, `<script>` or `<video>` written in a text without backticks is a tag to Markdown, and the browser takes what
// follows for the content of that element, which nobody gets to see: in a list, all the items below it. Such a tag is
// shown as it is written when nothing closes it. (GitHub shows the ones of the first list always.)
import type { Token } from 'markdown-it';

/** All that follows is their text, tags too, up to their end tag. (Behind a <frameset> a page has nothing.) */
const SWALLOWS = 'title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext|template|frameset';
/** What is in them is not shown: the rest of the paragraph. */
const HIDES = 'audio|canvas|datalist|math|meter|noscript|option|progress|rp|selectedcontent|svg|video';
/** The same, but no paragraph ends them: all the blocks that follow, up to the end tag, which can be in another one. */
const FOLDS = 'details|dialog';
const NAMES = `(?:(${SWALLOWS})|(${HIDES})|(${FOLDS}))(?=[\\s/>])`;
const TAG = new RegExp(`^<(/?)${NAMES}(\\s*/?>$)?`, 'i');
const ANY = new RegExp(`</?${NAMES}`, 'i');
/** With one of these in the same text, a tag of that name is meant as one and needs no end tag. */
const MEANT: Record<string, RegExp> = { rp: /^<ruby[\s/>]/i, option: /^<(?:select|datalist|optgroup)[\s/>]/i };
/** What stands in one of these ends with it, <details> too. */
const BOXES = /^(?:li|blockquote|t[dh]|h[1-6])$/;

/** Of the first list, what nobody writes to be read. In raw HTML that and a comment go on to their end, wherever it is. */
const CODE = /^<(?:(?:script|style|iframe)[\s>]|!--)/i;
const HAS_CODE = /<(?:script|style|iframe|!--)/i;
const COMMENT = '<!--';

/** For a <script>, <style> or <iframe> at `at` that nothing ends before `to`: up to where it is only written, or -1 when it is
 *  one. Only written: behind a word (`the <script> tag`), and in an element that ends before (`<li><script> loads code</li>`;
 *  an end tag in a string or a comment is of the code). */
const BEGINS = /(?<=(?:^|[\n>])[ \t]*)</y;
function written(html: string, at: number, tag: string, to = html.length): number {
  BEGINS.lastIndex = at;
  if (!BEGINS.test(html) || /^<iframe>/i.test(tag)) return at;   // (and an <iframe> without an address is none)
  if (at < 4 && !html.slice(0, at).trim()) return -1;
  const piece = /(?<!:)\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)|"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|<(\/?)([a-z][^\s/>]*)/gi;
  const begun = new Map<string, number>();
  piece.lastIndex = at + tag.length;
  for (let m = piece.exec(html); m && m.index < to; m = piece.exec(html)) {
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    const n = begun.get(name) ?? 0;
    if (m[1] && !n) return m.index;
    begun.set(name, m[1] ? n - 1 : n + 1);
  }
  return -1;
}

/** `open`: a comment, or an element of PLAIN, that does not end in this block. */
interface Tag { tag: string; at: number; open?: boolean }

/** The tags in a block of raw HTML, as a browser finds them: not what a comment holds, or the value of an attribute, or an
 *  element of PLAIN that is closed here. (`from`, `to`: the part of the block to look at.) */
const PIECE = /<!--(?:-?>|[^]*?(?:--!?>|$))|<[!?][^>]*>?|<\/?[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>?/gi;
const PLAIN = /^<(script|style|title|textarea|xmp|iframe|noembed|noframes)[\s>]/i;
function tagsIn(html: string, from = 0, to = html.length): Tag[] {
  const out: Tag[] = [];
  const ends = new Map<string, number>();   // by name: where the next end tag is
  let outer = -1;
  const find = (what: string, at: number): number => {
    const re = new RegExp(`${what}[\\s/>]`, 'gi');
    re.lastIndex = at;
    return re.exec(html)?.index ?? Infinity;
  };
  PIECE.lastIndex = from;
  for (let m = PIECE.exec(html); m && m.index < to; m = PIECE.exec(html)) {
    const [tag] = m;
    const t: Tag = { tag, at: m.index };
    out.push(t);
    if (tag.startsWith(COMMENT)) { t.open = !tag.endsWith('>'); continue; }
    const name = PLAIN.exec(tag)?.[1].toLowerCase();
    if (!name || tag.endsWith('/>')) continue;
    const behind = PIECE.lastIndex;
    let end = ends.get(name) ?? -1;
    if (end < behind) ends.set(name, end = find(`</${name}`, behind));
    // With another one before the end tag, that is the other's when this one is only written: `the <title> tag: <title>x</title>`.
    t.open = end === Infinity || (find(`<${name}`, behind) < end
      && (!CODE.test(tag) || t.at < outer || (outer = written(html, t.at, tag, end)) >= 0));
    if (!t.open) PIECE.lastIndex = end;
  }
  return out;
}

/** Markdown ends a block that begins with <script> or <style> also at the end tag of another: at the `'<pre>…</pre>'` in the
 *  code. (That it is code is seen in its first line.) */
const CODE_FIRST = /^\s*<(?:script|style)(?:>[ \t]*\n|\s[^>]*>)\s*(?=\S)[^\n]*[{}=;(<*/]/i;
const CUT = /<\/(?:script|pre|style|textarea)>/i;

/** End tags further on that nothing has taken yet: by name, how many. */
type Ends = Map<string, number>;
const add = (ends: Ends, name: string, n = 1): void => { ends.set(name, (ends.get(name) ?? 0) + n); };
const take = (ends: Ends, name: string): boolean => { const n = ends.get(name) ?? 0; if (n) ends.set(name, n - 1); return n > 0; };

/** Shows what would hide text, in all tokens of a document or a block. Returns whether something is not left as it was written.
 *
 *  A text is the inline content of one paragraph, heading, item or cell, or one block of raw HTML, and a tag is closed when
 *  its end tag is in the same text. In another one it closes only what a browser lets it close and what is meant so: a
 *  <details> or <dialog>; in raw HTML, code or a comment with an empty line in it (`<div>`, `<style>` …) and what a later
 *  block closes. */
export function settleTokens(tokens: readonly Token[], escape: (s: string) => string): boolean {
  let settled = false;

  // ---- 1. Code and comments that a block of raw HTML leaves open, from the first token to the last

  /** Of a block of raw HTML the offsets, of an inline text the children between which tags count: the others are in code. */
  const part = new Map<Token, [number, number]>();
  /** Where in this token `name` (or COMMENT) ends: behind which offset or child. -1: not here. -2: another one begins, in a
   *  line that starts with a tag. (Else it is a word in the code: `w('<script src="a.js"><\/script>')`.) */
  const endIn = (t: Token, name: string): number => {
    if (t.type === 'html_block' || t.type === 'code_block') {
      const m = (name === COMMENT ? /(-->)/ : new RegExp(`(</${name}(?=[\\s/>]))|^[ \\t]*(?:<(?:(?!</${name}).)*>[ \\t]*)?<${name}[\\s>]`, 'im')).exec(t.content);
      return !m ? -1 : m[1] ? m.index + m[0].length : -2;
    }
    const kids = t.children ?? [];
    const tag = new RegExp(`^<(/?)${name}[\\s/>]`, 'i');
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (c.type !== 'html_inline' && (c.type !== 'text' || name !== COMMENT)) continue;
      if (name === COMMENT) { if (c.content.includes('-->')) return i + 1; continue; }
      const m = tag.exec(c.content);
      if (m?.[1]) return i + 1;
      if (m && kids[0].type === 'html_inline' && !(kids[i - 1]?.type === 'text' && kids[i - 1].content.trim())) return -2;
    }
    return -1;
  };
  const none = new Map<string, number>();   // by name: no end for what is open before this token
  /** The token further on, in this box or in one that is in it, with the end of what token `k` leaves open. */
  const closer = (name: string, k: number): number => {
    if (k < (none.get(name) ?? 0)) return -1;
    let j = k + 1;
    for (let depth = 0; j < tokens.length && depth >= 0; j++) {
      const t = tokens[j];
      if (BOXES.test(t.tag)) { depth += t.nesting; continue; }
      const at = endIn(t, name);
      if (at >= 0) return j;
      if (at === -2) break;
    }
    none.set(name, j);
    return -1;
  };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type !== 'html_block' || !HAS_CODE.test(t.content)) continue;
    const from = part.get(t)?.[0] ?? 0;
    const ends = new Map<string, number>();   // by name: the token that closer() found
    let outer = -1;
    for (const { tag, at, open } of tagsIn(t.content, from)) {
      if (!open || at < outer || !CODE.test(tag)) continue;
      const name = tag.startsWith(COMMENT) ? COMMENT : PLAIN.exec(tag)![1].toLowerCase();
      const j = ends.get(name) ?? closer(name, k);
      ends.set(name, j);
      if (j < 0) {
        if (name !== COMMENT && !(at < 4 && CUT.test(t.content) && CODE_FIRST.test(t.content))) continue;
        t.content += name === COMMENT ? '-->' : `</${name}>`;   // or all the blocks that follow would be in it
        part.set(t, [from, at]);
        settled = true;
        break;
      }
      if (name !== COMMENT && (outer = written(t.content, at, tag)) >= 0) continue;
      const e = tokens[j];
      const end = endIn(e, name);
      part.set(t, [from, at]);
      for (let i = k + 1; i < j; i++) if (tokens[i].children || tokens[i].type === 'html_block') part.set(tokens[i], [0, 0]);
      part.set(e, [end, Infinity]);
      if (e.type === 'code_block') e.type = 'html_block';   // (indented code, to Markdown: it is the rest of this)
      const last = e.children?.[end - 1];
      if (last?.type === 'text') {   // `-->`, which Markdown shows as text
        last.type = 'html_inline';
        last.content = `-->${escape(last.content.slice(last.content.indexOf('-->') + 3))}`;
      }
      settled = true;
      k = j - 1;
      break;
    }
  }

  // ---- 2. All other tags, from the last token to the first, so that an end tag closes the nearest one before it

  let far: Ends = new Map();     // of FOLDS: in this box or in one that is in it
  let later: Ends = new Map();   // of HIDES: in the raw HTML of this box
  const outer: [Ends, Ends][] = [];

  /** What each tag of one text becomes: '' nothing, it stays one; 'text'; or the end tag to put behind it. Then the end tags
   *  to put behind the text. `html`: the block of raw HTML it is. */
  const settle = (tags: readonly Tag[], html?: string): [string[], string] => {
    const out = tags.map(() => '');
    let behind = '';
    const own: Ends = new Map();
    const meant: Record<string, boolean> = {};
    let next: Tag | undefined;       // the tag behind this one, comments apart
    let summary = false;             // whether a </summary> is behind it
    for (let i = tags.length - 1; i >= 0; i--) {
      const { tag, at } = tags[i];
      if (tag.startsWith(COMMENT)) continue;
      const after = next;
      next = tags[i];
      summary ||= /^<\/summary[\s>]/i.test(tag);
      const m = TAG.exec(tag);
      if (!m) continue;
      const [, end, swallows, hides, fold, bare] = m;
      const name = (swallows ?? hides ?? fold).toLowerCase();
      const empty = tag.endsWith('/>');
      const ends = fold ? far : own;
      if (end) { add(ends, name); continue; }
      if (name === 'plaintext' || !tag.endsWith('>')) { out[i] = 'text'; continue; }   // (nothing ends it, or it is not finished)
      if (/^svg|^math/.test(name) && empty && !bare) continue;   // (these two can be written as empty)
      if (take(ends, name)) continue;
      if (name === 'details' && summary && after && /^<summary[\s/>]/i.test(after.tag)) continue;
      if (MEANT[name] && (meant[name] ??= tags.some((x) => MEANT[name].test(x.tag)))) continue;
      if (html !== undefined && hides && take(later, name)) continue;
      const drawing = html !== undefined && /^svg|^math/.test(name) && !!after && /^<[a-z]/i.test(after.tag) && !html.slice(at + tag.length, after.at).trim();
      if (bare && !drawing) out[i] = 'text';
      else if (empty) out[i] = `</${name}>`;   // `<iframe src="…" />`, which HTML does not know
      else if (hides) behind += `</${name}>`;   // <video src="…"> is meant as one, but it ends with its text, or all that follows would be in it
      else out[i] = html !== undefined && /^template|^iframe/.test(name) ? `</${name}>` : 'text';   // (Slidev: `<template v-slot:right>`, an empty line, and text to be read)
    }
    if (html !== undefined) for (const [name, n] of own) add(later, name, n);
    return [out, behind];
  };

  for (let k = tokens.length - 1; k >= 0; k--) {
    const t = tokens[k];
    if (BOXES.test(t.tag)) {
      if (t.nesting < 0) { outer.push([far, later]); far = new Map(); later = new Map(); }
      else { const inner = far; [far, later] = outer.pop() ?? [new Map(), new Map()]; for (const [name, n] of inner) add(far, name, n); }
    } else if (t.type === 'html_block') {
      if (!ANY.test(t.content)) continue;
      const html = t.content;
      const [from, to] = part.get(t) ?? [0, html.length];
      const tags = tagsIn(html, from, to);
      const [out, behind] = settle(tags, html);
      let text = '';
      let done = 0;
      out.forEach((o, i) => {
        if (!o) return;
        const { tag, at } = tags[i];
        text += html.slice(done, at) + (o === 'text' ? escape(tag) : tag + o);
        done = at + tag.length;
        settled = true;
      });
      t.content = text + html.slice(done, to) + behind + html.slice(to);   // (not into the code that is open at the end)
      if (behind) settled = true;
    } else {
      const [from, to] = part.get(t) ?? [0, Infinity];
      const raw = t.children?.filter((c, i) => c.type === 'html_inline' && i >= from && i < to);
      if (!raw?.length) continue;
      const [out, behind] = settle(raw.map((c) => ({ tag: c.content, at: 0 })));
      out.forEach((o, i) => {
        if (!o) return;
        if (o === 'text') raw[i].type = 'text'; else raw[i].content += o;
        settled = true;
      });
      // (</p> ends them all, but an item that has no paragraphs goes on: with the list below the text.)
      if (!behind || !tokens[k - 1]?.hidden) continue;
      t.children!.push(Object.assign(Object.create(Object.getPrototypeOf(raw[0]) as object) as Token, raw[0], { type: 'html_inline', content: behind }));
      settled = true;
    }
  }
  return settled;
}
