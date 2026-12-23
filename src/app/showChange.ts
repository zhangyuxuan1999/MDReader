// src/app/showChange.ts — 预览: brings on screen what an undo or redo from outside the editor changed (CONTRACT §12.14 (f)).
//
// Where the change is, is measured in the preview itself. Code, and a block too large to be rendered, are drawn as they are
// written: the character of that line and column. Anywhere else the words of the source at that place are looked up in the
// text of the element that shows their line. The height model spreads a block's height evenly over its lines, and in one
// list of short and long items that is a screen or more off (as it is in a paragraph of short and long lines, and in a
// table written in HTML): a change in plain sight was scrolled away from, and one out of sight was taken for visible. It
// answers only for a block that is not in the document: the pane then goes there, and the place is measured once the block
// has its content.
import type { Line, PreviewApi } from '../shared/types';
import { pickFocusElement } from '../preview/focusLine';

/** A character of the source: its line, and how much of the line's text lies before it (0–1). */
export interface SourcePlace { line: Line; at: number }
/** The first and the last character of what one change of the step put into the document, in its new lines (from = to:
 *  the one behind the place where it only took something out). */
export interface Change { from: SourcePlace; to: SourcePlace }

/** A change that is out of sight is put this far down the pane: with what leads to it, and still on screen when the place
 *  inside a long paragraph, which is an estimate, is a few lines off. */
const LEAD = 0.25;
/** On screen: a place no more than so many px above the pane's upper edge, and at least so many above its lower one; a
 *  picture or a formula, when that is true of any part of it, so many px off its lower edge at the least. */
const ABOVE = 4, BELOW = 12, PICTURE = 40;
/** The new content of the block is waited for this long, and the pane is not moved more often than this. */
const WAIT_MS = 1500, MAX_SCROLLS = 6;
/** Pictures around the change that load this long after it was shown do not push it away. */
const HOLD_MS = 10_000;
/** So many characters on either side of the place are looked up at most, and so many behind it are searched for a word when
 *  there is none at the place itself. */
const AROUND = 40, AHEAD = 200;
const USER_EVENTS = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;

export interface ChangeShower {
  /** Scrolls to the nearest of `changes` (in document order) when none of them is on screen, and keeps the one that is
   *  where it then is. Stops at the reader's next key, press or scroll, and as soon as `current` says that they are no
   *  longer what the preview shows. */
  show(changes: readonly Change[], current: () => boolean): void;
  stop(): void;
}

/** A tag, or a comment, of HTML. (It ends before the next <, so a text full of < without a > is still read only once.) */
const TAG = /<(?:[/!?]|[a-z][\w-]*(?=[\s/>]))[^<>]*>/gi;
/** About what is drawn of `s`: without tags and the addresses of links and pictures; an entity is one character. */
const bare = (s: string): string => s.replace(TAG, '').replace(/\]\([^()\s]*/g, '').replace(/&#?\w+;/g, ' ');
/** A formula in a text, as the worker finds it (src/worker/math.ts), or an escaped sign, which has no group. (Not one with a
 *  $ in it: then there are more of them in the text than here, and none is taken for one.) */
const FORMULA = /\\[^]|(\$\$[^]*?\$\$|\$(?!\s)[^$]*[^$\s\\]\$(?!\d))/g;
/** What ends a row of a formula (its lines may begin with the > of a quote); not the last one, behind which there is none. */
const ROW = /\\\\(?!(?:\[[^\]]*\])?[\s>]*(?:\\end\{[^{}]*\}|\$\$|$))/g;
/** The signs in front of a list item's text, a task's box with them. */
const ITEM = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
/** A line that opens a fence, in a quote or a list item too. */
const FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:`{3}|~{3})/;

/** What is at `at` may not be drawn as text; the place whose words stand for it is then: behind the signs of a list item (an
 *  [x] is a letter that the text of the item may have anywhere) and behind a tag; for the address of a link, the end of its
 *  text; for a picture, its description too, where it begins. */
function standIn(src: string, at: number): { at: number; picture: boolean } {
  const last = (s: string): number => (at ? src.lastIndexOf(s, at - 1) : -1);
  const line = last('\n') + 1;
  const item = ITEM.exec(src.slice(line, line + AHEAD));
  if (item && at < line + item[0].length) return { at: line + item[0].length, picture: false };
  const tag = last('<');
  if (tag > last('>') && /^<(?:[/!?]|[a-z][\w-]*[\s/>])/i.test(src.slice(tag, tag + AHEAD))) {
    if (/^<img\s/i.test(src.slice(tag, tag + 5))) return { at: tag, picture: true };
    const end = src.indexOf('>', at);
    if (end >= 0) return { at: end + 1, picture: false };
  }
  const address = last('](');
  if (address > last(')') && address > last('\n')) {
    const text = src.lastIndexOf('[', address);
    return src[text - 1] === '!' ? { at: text - 1, picture: true } : { at: address, picture: false };
  }
  const alt = last('![');
  if (alt > last(']') && alt > last('\n') && /^[^\]\n]*\]\(/.test(src.slice(at, at + AHEAD))) return { at: alt, picture: true };
  return { at, picture: false };
}

/** The character on line `row` (from 0) of `text` that has `rest` characters of its line behind it. (Not counted from the
 *  start of the line: the indent, or the > of a quote, is not in the text.) */
function inLines(text: string, row: number, rest: number): number {
  let from = 0;
  for (let n = 0; row > 0 && (n = text.indexOf('\n', from)) >= 0; row--) from = n + 1;
  const n = text.indexOf('\n', from);
  const end = n < 0 ? text.length : n;
  return Math.min(Math.max(from, Math.min(end - rest, end - 1)), Math.max(0, text.length - 1));   // (past the last line: its end)
}

/** The words around `at` in `src`, up to the next sign that Markdown or HTML could take, and which character of them is the
 *  one there; the next ones when there are none. */
function wordsAt(src: string, at: number): { words: string; k: number } | null {
  const head = /[\p{L}\p{M}\p{N} ]*$/u.exec(src.slice(Math.max(0, at - AROUND), at))![0].trimStart();
  const tail = /^[\p{L}\p{M}\p{N} ]*/u.exec(src.slice(at, at + AROUND))![0].trimEnd();
  if (tail && tail[0] !== ' ') return { words: head + tail, k: head.length };
  const before = head.trimEnd();
  if (before) return { words: (head + tail).trimEnd(), k: before.length - 1 };
  const next = /[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*/u.exec(bare(src.slice(at, at + AHEAD)).replace(/<[^<>]*$/, ''));
  return next && { words: next[0].trimEnd(), k: 0 };
}

/** Where a place is drawn, in px below the pane's upper edge: its upper edge, and the last px that count for "on screen" (of a
 *  picture; the same as `top` otherwise). */
interface Spot { top: number; end: number }

/** `source`: the text of these lines (both included) as it is now. */
export function createChangeShower(preview: PreviewApi, source: (first: Line, last: Line) => string): ChangeShower {
  const el = preview.el;
  const doc = el.ownerDocument;
  const win = doc.defaultView!;
  let frame = 0;
  let sizes: ResizeObserver | null = null;

  /** The text that `e` draws before `next`, but for what is in a `skip`, and where its character `i` is drawn. */
  function drawnText(e: HTMLElement, next: HTMLElement | null, skip: string): { text: string; box(i: number): DOMRect | undefined } {
    const { SHOW_ELEMENT, SHOW_TEXT, FILTER_ACCEPT, FILTER_REJECT } = win.NodeFilter;
    const out = new Set<Node>(e.querySelectorAll(skip));
    if (next) out.delete(next);   // (it is where the walk ends)
    const walk = doc.createTreeWalker(e, SHOW_ELEMENT | SHOW_TEXT, out.size ? (n) => (out.has(n) ? FILTER_REJECT : FILTER_ACCEPT) : null);
    const nodes: Text[] = [];
    for (let n = walk.nextNode(); n && n !== next; n = walk.nextNode()) if (n.nodeType === Node.TEXT_NODE) nodes.push(n as Text);
    return {
      text: nodes.map((n) => n.data).join(''),
      box(i) {
        const n = nodes.find((x) => i < x.length || ((i -= x.length), false));
        if (!n) return undefined;
        const r = doc.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        return r.getClientRects()[0];
      },
    };
  }

  /** The words of `src` at `at` in `text`: which character of it. When they are there several times: the ones nearest to
   *  where the share of the text before them has them. In a block's old content only the ones in front of the change are
   *  as they were. When none are there: the character at that share. */
  function lookUp(src: string, at: number, share: number, text: string): number {
    const { words, k } = wordsAt(src, at) ?? { words: '', k: 0 };
    const want = Math.round(share * text.length);
    const nearest = (s: string): number => {
      const a = text.lastIndexOf(s, want);
      const b = text.indexOf(s, want);
      return a < 0 || (b >= 0 && b - want < want - a) ? b : a;
    };
    const whole = nearest(words);
    const i = whole < 0 ? nearest(words.slice(0, k)) : whole;
    return Math.min(i < 0 ? want : i + k, text.length - 1);
  }

  /** Where a place in the mounted block `w` is drawn: in the innermost element of its line, or, when its words are not found
   *  there, by the share of the element's text before them. An element ends where one of a later line begins (an item holds
   *  its nested list). A formula is like a picture, one of several rows like as many below one another. */
  function measured(p: SourcePlace, w: HTMLElement, start: Line, count: number): Spot {
    const rel = p.line - start;
    const marked = w.querySelectorAll<HTMLElement>('[data-l]');
    let e = pickFocusElement(w, rel);
    if (marked.length === 1 && w.childElementCount > 1) e = w;   // HTML of several elements: the first one alone has a line
    const first = e === w ? 0 : Number(e.dataset.l);
    let end = count;
    let next: HTMLElement | null = null;
    for (const x of marked) {
      const l = Number(x.dataset.l);
      if (l > first && l < end) { end = l; next = x; }
    }
    const r = e.getBoundingClientRect();
    const below = next ? next.getBoundingClientRect().top : r.bottom;
    const bottom = below > r.top && below < r.bottom ? below : r.bottom;
    const line = source(p.line, p.line);
    const col = Math.round(p.at * line.length);
    let box: { top: number; bottom: number } | undefined;
    let share = 0;
    let picture = false;
    if (e.matches('pre') || w.querySelector('.md-plain__piece')) {
      const drawn = drawnText(e, next, '.md-plain__note');   // (on top of a block too large to be rendered)
      const fence = e.matches('pre') && FENCE.test(source(start + first, start + first)) ? 1 : 0;
      const i = inLines(drawn.text, rel - first - fence, line.length - col);
      share = i / (drawn.text.length || 1);
      box = drawn.box(i);
    } else {
      const src = source(start + first, start + end - 1).trimEnd();
      const at = (rel > first ? source(start + first, p.line - 1).length + 1 : 0) + col;
      const parts = [...e.querySelectorAll('.md-math, [data-l]')];
      const maths = parts.slice(0, next && parts.includes(next) ? parts.indexOf(next) : undefined).filter((m) => m.matches('.md-math'));
      const formulas = maths.length ? [...src.matchAll(FORMULA)].filter((m) => m[1]) : [];
      const known = formulas.length === maths.length;
      const inside = known ? formulas.findIndex((m) => at >= m.index && at < m.index + m[0].length) : -1;
      if (e.matches('.md-math')) {
        const ends = [...src.matchAll(ROW)].map((m) => m.index);
        const row = ends.filter((i) => i < at).length;
        const height = (bottom - r.top) / (ends.length + 1);
        picture = true;
        box = { top: r.top + row * height, bottom: r.top + (row + 1) * height };
      } else if (inside >= 0) {
        picture = true;
        box = maths[inside].getBoundingClientRect();
      } else {
        const skip = maths.length > 0 && known;
        // (their signs are not in the text either then: each like a tag, of its length)
        const text = skip ? src.replace(FORMULA, (m, f?: string) => (f ? `<a${' '.repeat(m.length - 3)}>` : m)) : src;
        const s = standIn(text, at);
        const before = text.slice(0, s.at);
        share = Math.min(1, bare(before).length / (bare(text).length || 1));
        picture = s.picture;
        if (picture) box = e.querySelectorAll('img')[(before.match(/!\[|<img\s/gi) ?? []).length]?.getBoundingClientRect();
        else {
          const drawn = drawnText(e, next, skip ? '.md-math' : '.katex-mathml');   // (the hidden copies of a formula)
          const i = lookUp(text, s.at, share, drawn.text);
          if (i >= 0) box = drawn.box(i);
        }
      }
    }
    const y = (v: number): number => Math.min(bottom, Math.max(r.top, v)) - el.getBoundingClientRect().top;   // (not outside: a closed <details>)
    const top = y(box ? box.top : r.top + share * (bottom - r.top));
    return { top, end: picture && box ? Math.max(top, y(box.bottom) - PICTURE) : top };
  }

  /** The block of `p` when it is mounted, and whether what it shows is its old content still. */
  function mountedBlock(p: SourcePlace): { w: HTMLElement; start: Line; count: number; stale: boolean } | null {
    const b = preview.blockAtLine(p.line);
    const w = preview.elementOfBlock(b.id);
    return w && !w.classList.contains('is-pending') ? { w, start: b.startLine, count: b.lineCount, stale: w.classList.contains('is-stale') } : null;
  }

  /** The same for any place; null while its block is on screen without its new content. (The model hears of a picture that
   *  has loaded only after this frame's callbacks.) */
  function whereIs(p: SourcePlace): Spot | null {
    const b = preview.blockAtLine(p.line);
    const w = preview.elementOfBlock(b.id);
    const r = w?.getBoundingClientRect();
    const edge = el.getBoundingClientRect().top;
    const top = r ? r.top - edge : preview.lineToScrollTop(b.startLine, 0) - el.scrollTop;
    const bottom = r ? r.bottom - edge : preview.lineToScrollTop(b.startLine, b.lineCount) - el.scrollTop;
    if (bottom <= 0 || top >= el.clientHeight) return { top, end: top };
    if (!w || w.classList.contains('is-pending')) return null;
    if (top >= 0 && bottom <= el.clientHeight) return { top, end: top };   // all of it is on screen
    return w.classList.contains('is-stale') ? null : measured(p, w, b.startLine, b.lineCount);
  }

  /** The place to show: of a change that is on screen (`on`), or else of the one nearest to it; undefined: not known yet.
   *  The changes go down the page, so it is the first one that does not end above the pane, or the one before. */
  function pick(changes: readonly Change[]): { p: SourcePlace; on: boolean } | undefined {
    let lo = 0;
    let hi = changes.length;
    let above = Infinity;   // px from the pane's upper edge up to the end of the one before `lo`
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const y = whereIs(changes[mid].to);
      if (!y) return undefined;
      if (y.end > -ABOVE) hi = mid; else { lo = mid + 1; above = -y.end; }
    }
    if (lo < changes.length) {
      const { from, to } = changes[lo];
      const y = whereIs(from);
      if (!y) return undefined;
      if (y.top < el.clientHeight - BELOW) return { p: y.end > -ABOVE ? from : to, on: true };
      if (y.top - el.clientHeight <= above) return { p: from, on: false };
    }
    return { p: changes[lo - 1].from, on: false };
  }

  /** To where the model has `p`. */
  function goNear(p: SourcePlace): void {
    const at = preview.scrollTopToLine(Math.max(0, preview.lineToScrollTop(p.line, p.at) - LEAD * el.clientHeight));
    preview.scrollToLine(at.line, at.fraction);
  }

  /** Keeps `p`, whose block is ready, where it is in the pane while the page around it changes its height: blocks above it
   *  are mounted, pictures load. The preview does the same for the line on the pane's upper edge for a moment after
   *  goNear, but by its model; this runs after it, before the frame is drawn. */
  function hold(p: SourcePlace, current: () => boolean): void {
    if (typeof ResizeObserver === 'undefined') return;
    const place = (): number | null => {
      const b = mountedBlock(p);
      return b && !b.stale ? measured(p, b.w, b.start, b.count).top : null;
    };
    const at = place();
    const until = performance.now() + HOLD_MS;
    sizes = new ResizeObserver(() => {
      if (!current() || performance.now() > until) { stop(); return; }
      const y = place();
      if (at !== null && y !== null && Math.abs(y - at) > 1) el.scrollTop += y - at;
    });
    sizes.observe(el.querySelector('.mdr-preview__body')!);
  }

  /** Calls `fn` right before the next frame is drawn: whatever mounts blocks in that frame has done so by then, and none is
   *  drawn with the change in a place it does not keep. */
  function beforeDrawn(fn: () => void): void {
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      if (typeof ResizeObserver === 'undefined') { fn(); return; }
      const once = sizes = new ResizeObserver(() => { once.disconnect(); fn(); });   // (always called for a new target)
      once.observe(el);
    });
  }

  function stop(): void {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    sizes?.disconnect();
    sizes = null;
    for (const ev of USER_EVENTS) win.removeEventListener(ev, stop, { capture: true });
  }

  return {
    show(changes, current) {
      stop();
      if (!changes.length) return;
      const until = performance.now() + WAIT_MS;
      let scrolls = 0;
      let into: number | null = null;   // px from the upper edge of its block, with its old content, down to it
      let p = changes[0].from;   // the one to show
      const place = (top: number): void => { el.scrollTop += top - LEAD * el.clientHeight; };
      const look = (): void => {
        if (!current()) { stop(); return; }
        const seen = pick(scrolls ? [{ from: p, to: p }] : changes);
        if (seen) p = seen.p;
        const b = mountedBlock(p);
        if (b && !b.stale && seen) {
          // (on screen where the model took the pane is no place yet: it can be at the very bottom)
          if (!seen.on || scrolls) place(measured(p, b.w, b.start, b.count).top);
          hold(p, current);
          return;
        }
        if (b && scrolls) {
          // Until the new content comes, the place in the old one is about right: no frame is drawn elsewhere first. (In every
          // frame, since the preview goes back to where its model has the line, but looked up only once.)
          const top = b.w.getBoundingClientRect().top - el.getBoundingClientRect().top;
          into ??= measured(p, b.w, b.start, b.count).top - top;
          place(top + into);
        } else if (seen && !seen.on) {
          if (scrolls++ === MAX_SCROLLS) { stop(); return; }
          goNear(p);
        }
        if (performance.now() > until) { stop(); return; }
        beforeDrawn(look);
      };
      for (const ev of USER_EVENTS) win.addEventListener(ev, stop, { passive: true, capture: true });
      look();
    },
    stop,
  };
}
