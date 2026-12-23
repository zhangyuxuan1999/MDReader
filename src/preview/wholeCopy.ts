// src/preview/wholeCopy.ts — copying a selection that reaches blocks the preview has not mounted (CONTRACT §12.14).
// The preview keeps only the blocks around the viewport in the document, and a browser copies what is in the document:
// up to 0.3.2 ⌘A ⌘C in a long text gave some 50 paragraphs, a Shift-click far below gave its two ends without the
// middle, and nothing said so. Such a copy now puts the Markdown source of the selected blocks on the clipboard at once,
// so it is whole from the start, then has the blocks mounted and copies again: that is the copy the browser makes when
// everything is there, and it replaces the source. A selection whose blocks are all mounted is left to the browser; only
// what a selection of the whole page holds beside the article is kept off the clipboard.
//
// Being mounted is not enough at the two ends. Chromium takes an end that lies in a part skipped by content-visibility
// for the nearest text it has laid out: up to 0.3.2 a copy lost the text between the two (up to a chunk of 256 blocks),
// and ⇧→ moved the end that should stay. So the parts that hold an end stay laid out (attachShownEnds). For an end that
// lies in none of them (⌘A: both are on the article itself) every mounted part is laid out while the browser copies
// (COPYING), never for a frame that is drawn: the parts above the view would take their real heights in it, and the
// reader's place would move.

/** A selection of more blocks is not mounted for a copy (seconds of work): its source stays on the clipboard. */
export const COPY_BLOCKS_MAX = 5000;
/** The second copy must not replace what the reader copied in another app meanwhile: once the window has lost the focus
 *  it is made only within this time of the first. */
const AWAY_MS = 1500;
/** The blocks are not waited for longer than this. */
const HOLD_MAX_MS = 10_000;

/** What a copy says to App (a CustomEvent on the preview, whose detail is one of these; App shows a toast): 'wait' the
 *  blocks are being mounted; 'over' the whole selection was copied, or a newer copy took its place; 'again' the browser
 *  refused the second copy, the blocks stay mounted and another copy takes them; 'source' the Markdown source is what
 *  stays on the clipboard. */
export const COPY_NOTE_EVENT = 'mdr:copy-note';
export type CopyNote = 'wait' | 'over' | 'again' | 'source';

/** On the chunk, and on the piece of a giant block, that holds an end of the selection (preview.css lays them out
 *  wherever they are). */
export const HOLDS_END = 'holds-end';
/** On the article while the browser copies (preview.css lays out every chunk and piece). */
export const COPYING = 'is-copying';

const elementOf = (n: Node | null): Element | null => (n?.nodeType === 1 ? n as Element : n?.parentElement ?? null);
/** Is this end of the selection in a part that HOLDS_END keeps laid out? Not on the article itself, nor between the pieces
 *  of a giant block. */
const staysLaidOut = (n: Node | null): boolean =>
  !!elementOf(n)?.closest('.md-plain__piece, .md-plain, .md-chunk')?.classList.contains(HOLDS_END);

/** Keeps HOLDS_END on the parts that hold an end of the selection. Chromium itself renders a skipped part that is
 *  selected, but it takes note of a new selection only while some other part of the page is skipped. `mark` does it now:
 *  the browser tells of a new selection only at the next frame, and a copy may come before that. */
export function attachShownEnds(body: HTMLElement): { mark(): void; detach(): void } {
  const doc = body.ownerDocument;
  let marked: Element[] = [];
  const mark = (): void => {
    const s = doc.getSelection();
    const now: Element[] = [];
    for (const n of s ? [s.anchorNode, s.focusNode] : []) {
      if (!n || !body.contains(n)) continue;
      const e = elementOf(n);
      for (const part of [e?.closest('.md-chunk'), e?.closest('.md-plain__piece')]) if (part && !now.includes(part)) now.push(part);
    }
    for (const p of marked) if (!now.includes(p)) p.classList.remove(HOLDS_END);
    for (const p of now) if (!marked.includes(p)) p.classList.add(HOLDS_END);
    marked = now;
  };
  doc.addEventListener('selectionchange', mark);
  return { mark, detach: () => doc.removeEventListener('selectionchange', mark) };
}

export interface WholeCopyHost {
  el: HTMLElement;
  /** The article: what a selection of the whole page is taken for. */
  body: HTMLElement;
  /** attachShownEnds' `mark`. */
  markEnds(): void;
  shown(): boolean;
  /** The blocks the range touches (indices, inclusive), or null. */
  blocksIn(range: Range): { from: number; to: number } | null;
  /** Do all of them show their HTML? */
  complete(from: number, to: number): boolean;
  /** Their Markdown source; null when the preview has no access to it. */
  source(from: number, to: number): string | null;
  /** Mounts them wherever they are and gives none back before release(). `done` once: all there, or it was given up. */
  hold(from: number, to: number, done: (ok: boolean) => void): void;
  release(): void;
}

/** The anchor and the focus: node, offset and, inside a block, its place (`placeOf`). */
type Ends = [End, End];
type End = { node: Node | null; offset: number; place: string | null };

export function attachWholeCopy(h: WholeCopyHost): () => void {
  const doc = h.el.ownerDocument;
  const win = doc.defaultView!;
  /** The copy waiting for its blocks. */
  let job: { ends: Ends; at: number; left: boolean; limit: number } | null = null;
  /** Ends of the selection whose blocks stay mounted for another ⌘C ('again'). */
  let kept: Ends | null = null;
  let copying = false;

  const note = (detail: CopyNote): void => { h.el.dispatchEvent(new CustomEvent<CopyNote>(COPY_NOTE_EVENT, { detail, bubbles: true })); };
  /** The block and the number of characters before the end in it. It outlives the nodes: with editing on, the block that a
   *  session has left is rendered anew when it is asked for, and the selection is put back in it. */
  function placeOf(node: Node | null, offset: number): string | null {
    const w = elementOf(node)?.closest<HTMLElement>('.md-block');
    if (!node || !w) return null;
    const r = doc.createRange();
    r.setStart(w, 0);
    r.setEnd(node, offset);
    return `${w.dataset.id}:${r.toString().length}`;
  }
  const endOf = (node: Node | null, offset: number): End => ({ node, offset, place: placeOf(node, offset) });
  const endsOf = (s: Selection | null): Ends => [endOf(s?.anchorNode ?? null, s?.anchorOffset ?? 0), endOf(s?.focusNode ?? null, s?.focusOffset ?? 0)];
  const same = (was: Ends): boolean => endsOf(doc.getSelection()).every((e, i) =>
    (e.node === was[i].node && e.offset === was[i].offset) || (e.place !== null && e.place === was[i].place));

  function letGo(): void {
    if (job) win.clearTimeout(job.limit);
    if (job || kept) { job = null; kept = null; h.release(); }
  }
  /** A newer copy or cut, wherever it is made: the one still waiting must not replace it. */
  function giveWay(): void {
    if (copying || (kept && same(kept))) return;
    const waited = !!job;
    letGo();
    if (waited) note('over');
  }

  /** Takes what lies outside the article off the selection: ⌘A selects the whole page, and with it the editor pane's
   *  lines and their numbers, and the toasts. Returns what puts the selection back, null when nothing lay outside. It does
   *  so only while nobody else has set it: a click may come before the browser has copied. */
  function narrow(sel: Selection): (() => void) | null {
    const range = sel.getRangeAt(0);
    const all = doc.createRange();
    all.selectNodeContents(h.body);
    const early = range.compareBoundaryPoints(win.Range.START_TO_START, all) < 0;
    const late = range.compareBoundaryPoints(win.Range.END_TO_END, all) > 0;
    if (!early && !late) return null;
    const { anchorNode: a, anchorOffset: ao, focusNode: f, focusOffset: fo } = sel;
    const r = range.cloneRange();
    if (early) r.setStart(all.startContainer, all.startOffset);
    if (late) r.setEnd(all.endContainer, all.endOffset);
    sel.removeAllRanges();
    sel.addRange(r);
    const ends = (): unknown[] => [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset];
    const ours = ends();
    return () => {
      if (!ends().every((x, i) => x === ours[i])) return;
      try { sel.setBaseAndExtent(a!, ao, f!, fo); } catch { /* an end that is no longer there */ }
    };
  }

  /** Has every mounted part laid out for the browser's copy. Returns what ends that. The pane must not scroll meanwhile:
   *  the editor beside it would follow. So the browser does not keep the reader's place while the parts above it take
   *  their real heights, and the article does not get lower than it is (its end would pull the pane up). */
  function layOut(): () => void {
    const { el, body } = h;
    el.style.overflowAnchor = 'none';
    body.style.minHeight = `${body.offsetHeight}px`;
    body.classList.add(COPYING);
    return () => {
      body.classList.remove(COPYING);
      body.style.minHeight = '';
      void el.scrollTop;   // (they get their old heights back before the browser keeps the reader's place again)
      el.style.overflowAnchor = '';
    };
  }

  /** Runs `fn` when the browser has copied, which it does right after the copy event, and before it draws a frame. */
  function afterCopy(fn: () => void): void {
    const run = (): void => { win.clearTimeout(timer); win.cancelAnimationFrame(frame); fn(); };
    const timer = win.setTimeout(run, 0);
    const frame = win.requestAnimationFrame(run);
  }

  /** Copies the selection with the browser's own command; the selection is as before afterwards. */
  function copyNow(): boolean {
    const back = narrow(doc.getSelection()!);
    const laidOut = layOut();
    copying = true;
    try {
      return doc.execCommand('copy');
    } catch {
      return false;
    } finally {
      copying = false;
      laidOut();
      back?.();
    }
  }

  function settle(ok: boolean): void {
    const j = job;
    if (!j) return;
    const now = performance.now();
    if (!ok || !same(j.ends) || (j.left && now - j.at > AWAY_MS)) { letGo(); note('source'); return; }
    if (copyNow()) { letGo(); note('over'); return; }
    win.clearTimeout(j.limit);
    job = null;
    kept = j.ends;
    note('again');
  }

  function onCopy(e: Event): void {
    if (copying) return;
    // A field's own text. (Firefox keeps the page's selection while a field has the focus.)
    if (e.target instanceof win.Element && e.target.closest('input, textarea')) return;
    const sel = doc.getSelection();
    const data = (e as ClipboardEvent).clipboardData;
    if (e.defaultPrevented || !data || !h.shown() || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const span = h.blocksIn(range);
    if (!span) return;
    if (h.complete(span.from, span.to)) {
      const back = narrow(sel);
      h.markEnds();
      const laidOut = staysLaidOut(sel.anchorNode) && staysLaidOut(sel.focusNode) ? null : layOut();
      afterCopy(() => { laidOut?.(); back?.(); letGo(); });
      return;
    }
    const text = h.source(span.from, span.to);
    if (text === null) return;
    data.setData('text/plain', text);
    e.preventDefault();
    if (span.to - span.from >= COPY_BLOCKS_MAX) { note('source'); return; }
    letGo();
    job = { ends: endsOf(sel), at: performance.now(), left: false, limit: win.setTimeout(() => settle(false), HOLD_MAX_MS) };
    note('wait');
    h.hold(span.from, span.to, settle);
  }

  const onBlur = (): void => { if (job) job.left = true; };
  const onSelect = (): void => { if (kept && !same(kept)) letGo(); };

  doc.addEventListener('copy', giveWay, true);
  doc.addEventListener('cut', giveWay, true);
  doc.addEventListener('copy', onCopy);
  doc.addEventListener('selectionchange', onSelect);
  win.addEventListener('blur', onBlur);
  return () => {
    letGo();
    doc.removeEventListener('copy', giveWay, true);
    doc.removeEventListener('cut', giveWay, true);
    doc.removeEventListener('copy', onCopy);
    doc.removeEventListener('selectionchange', onSelect);
    win.removeEventListener('blur', onBlur);
  };
}
