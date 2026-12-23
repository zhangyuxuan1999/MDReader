// @vitest-environment jsdom
// test/fs-preview-relayout.test.ts — CONTRACT §12.3, the preview after a typography change: requestPreviewRelayout
// (relayout.ts) and its semantics in createPreview (capture now, relayout in the next frame, bursts coalesce, hidden →
// setVisible(true), disposed → nothing), the recalibration of dormant chunks with the metrics read from the computed
// style, the remembered-size invariant (materialize builds a fresh chunk element, put in place by insert-then-remove,
// except for a chunk the selection needs — an end of it inside the chunk, or between two chunks past the next one —
// which keeps its element, the selection never written; a dirty live chunk is re-homed, never dematerialized, with its
// skips, the same one among them) and scrollSync.master().
//
// jsdom has no layout and no stylesheet: the preview's typography is set as inline font-size / line-height on the
// preview element (jsdom's computed style inherits them to the body, and reports a unitless line height as the bare
// ratio), and the harness is test/preview.test.ts's (fake timers, a fake ResizeObserver to report block heights).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview } from '../src/preview/createPreview';
import { loadInlineEdit } from '../src/preview/inlineEditLoader';
import { requestPreviewRelayout } from '../src/preview/relayout';
import { createScrollSync } from '../src/preview/scrollSync';
import { createBus } from '../src/shared/bus';
import { packHtml } from '../src/shared/protocol';
import {
  BLOCK_STRIDE, B_ID, B_KIND, B_LINES, B_START, BlockKind, DEFAULT_RENDER_OPTIONS, HTML_FLAG_PLAIN, HTML_FLAG_TRUSTED,
  type AppEvents, type EditorApi, type HtmlItem, type PreviewApi, type PreviewSourceAccess, type StructureDeltaMsg,
} from '../src/shared/types';
import { createMarkdown } from '../src/worker/md';
import { blockSource, identify, segmentAll, type Block } from '../src/worker/segmenter';
import { htmlMsg, structureFrom } from './fixtures/fakeWorker';

// Rule L: the editing module is a chunk of its own; loaded first so setPreviewEditable(true) installs it at once.
await loadInlineEdit();

const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] as const;
const frame = (): void => { vi.advanceTimersByTime(17); };
const frames = (n: number): void => { for (let i = 0; i < n; i++) frame(); };

type RoCb = (entries: ResizeObserverEntry[]) => void;
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  constructor(public cb: RoCb) { FakeResizeObserver.instances.push(this); }
  observe(t: Element): void { this.observed.add(t); }
  unobserve(t: Element): void { this.observed.delete(t); }
  disconnect(): void { this.observed.clear(); }
}
/** The block ResizeObserver of the preview made last (each preview makes two: blocks, then its own element). */
const blockRo = (): FakeResizeObserver => FakeResizeObserver.instances[FakeResizeObserver.instances.length - 2];
const measure = (targets: Array<[HTMLElement, number]>): void => {
  blockRo().cb(targets.map(([target, h]) => ({ target, borderBoxSize: [{ blockSize: h, inlineSize: 600 }], contentRect: { height: h, width: 600 } }) as unknown as ResizeObserverEntry));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: [...FAKED] });
  const base = Date.now();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - base);
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});
afterEach(() => {
  for (const pv of made.splice(0)) pv.dispose();
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

/** Every preview a test made, disposed afterwards (their document listeners must not see later tests' events). */
const made: PreviewApi[] = [];
function setup(clientHeight = 800, parent = document.createElement('div')): { pv: PreviewApi; request: ReturnType<typeof vi.fn> } {
  document.body.appendChild(parent);
  const request = vi.fn();
  const pv = createPreview({ parent, bus: createBus(), request, viewport: vi.fn(), resync: vi.fn() });
  Object.defineProperty(pv.el, 'clientHeight', { value: clientHeight, configurable: true });
  made.push(pv);
  return { pv, request };
}

const chunksOf = (pv: PreviewApi): HTMLElement[] => Array.from(pv.el.querySelectorAll<HTMLElement>('article > div.md-chunk'));
const chunkH = (c: HTMLElement): number => parseFloat(c.style.getPropertyValue('--chunk-h') || 'NaN');
const isDormant = (c: HTMLElement): boolean => c.classList.contains('is-dormant');
const wrapper = (pv: PreviewApi, id: number): HTMLElement | null => pv.el.querySelector<HTMLElement>(`.md-block[data-id="${id}"]`);
/** `n` one-line prose blocks with ids first, first + 1, … (28 px each at the default typography). */
const prose = (n: number, first = 1): Array<[number, number, BlockKind?]> => Array.from({ length: n }, (_, i) => [first + i, 1]);
/** A scroll by the user (scrollTop, then the scroll event, then the frame that updates the window). */
function scrollTo(pv: PreviewApi, top: number, settle = 4): void {
  pv.el.scrollTop = top;
  pv.el.dispatchEvent(new Event('scroll'));
  frames(settle);
}
/** The reading typography, as typography.ts + preview.css give it to the preview body (see the header). */
function setType(pv: PreviewApi, size: string, lineHeight: string): void {
  pv.el.style.fontSize = size;
  pv.el.style.lineHeight = lineHeight;
}
/** Chunk-tiling invariant: each chunk's --chunk-h is the model's sum for its blocks (no ResizeObserver in play). */
function expectChunkSums(pv: PreviewApi, ctx: string): void {
  let line = 1;
  for (const c of chunksOf(pv)) {
    const n = Number(c.dataset.n);
    const top = pv.lineToScrollTop(line, 0);
    const bottom = pv.lineToScrollTop(line + n - 1, 1);   // one-line blocks: block k is line k
    expect(chunkH(c), `${ctx}: chunk at line ${line}`).toBeCloseTo(bottom - top, 6);
    line += n;
  }
}
function deltaMsg(
  index: number, removed: number, inserted: Array<[id: number, start: number, lines: number, kind?: BlockKind]>,
  lineDelta: number, version: number, changed: number[], lineCount: number,
): StructureDeltaMsg {
  const arr = new Int32Array(inserted.length * BLOCK_STRIDE);
  inserted.forEach(([id, start, lines, kind], i) => {
    arr[i * 4 + B_ID] = id; arr[i * 4 + B_START] = start; arr[i * 4 + B_LINES] = lines; arr[i * 4 + B_KIND] = kind ?? BlockKind.Prose;
  });
  const stats = { chars: 0, charsNoSpace: 0, cjk: 0, latinWords: 0, lines: lineCount, readingMinutes: 0 };
  return { type: 'structureDelta', version, index, removed, inserted: arr, lineDelta, changed: Int32Array.from(changed), lineCount, stats, outlineVersion: 1 };
}
/** One new one-line block (id `id`) inserted after block index `after` of a document of one-line blocks. */
const insertAfter = (after: number, id: number, count: number, version: number): StructureDeltaMsg =>
  deltaMsg(after, 1, [[after + 1, after + 1, 1], [id, after + 2, 1]], 1, version, [id], count + 1);

/** 4000 one-line blocks, read in the middle (line 2001 on the top edge): live chunks 1 and 6..9, the rest dormant. */
function middleOf4000(): PreviewApi {
  const { pv } = setup();
  pv.applyStructure(structureFrom(prose(4000)));
  frame();
  scrollTo(pv, 2000 * 28);
  expect(pv.topVisible()).toEqual({ line: 2001, fraction: 0 });
  const live = chunksOf(pv).map((c, k) => (isDormant(c) ? -1 : k)).filter((k) => k >= 0);
  expect(live).toEqual([1, 6, 7, 8, 9]);
  return pv;
}

describe('requestPreviewRelayout (src/preview/relayout.ts)', () => {
  it('is a no-op for a preview it does not know (a mocked one) and for a disposed one', () => {
    expect(() => requestPreviewRelayout({} as PreviewApi)).not.toThrow();
    const pv = middleOf4000();
    const cs = vi.spyOn(window, 'getComputedStyle');
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame');
    pv.dispose();
    requestPreviewRelayout(pv);
    expect(raf).not.toHaveBeenCalled();
    frames(3);
    expect(cs).not.toHaveBeenCalled();
  });

  it('acts on the preview it is given only', () => {
    const a = middleOf4000();
    const { pv: b } = setup();
    b.applyStructure(structureFrom(prose(4000)));
    frame();
    setType(a, '20px', '2');
    setType(b, '20px', '2');
    requestPreviewRelayout(a);
    frame();
    expect(chunkH(chunksOf(a)[12])).toBe(256 * 40);
    expect(chunkH(chunksOf(b)[12])).toBe(256 * 28);
  });
});

describe('the relayout (CONTRACT §12.3 steps 1-6)', () => {
  it('waits for the next frame, recalibrates the dormant chunks, leaves the live ones and keeps the reading line', () => {
    const pv = middleOf4000();
    const before = chunksOf(pv);
    const est7 = Array.from(before[7].children, (w) => (w as HTMLElement).style.getPropertyValue('--est-h'));
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');                                   // 20 px × 2: 40 px a prose line
    expect(chunkH(chunksOf(pv)[12]), 'nothing before the frame').toBe(256 * 28);
    frame();
    const after = chunksOf(pv);
    // (2) the live chunk beyond the materialization margin is given back, (3) every dormant chunk re-estimated
    expect(after.map((c) => (isDormant(c) ? 'd' : 'L')).join('')).toBe('dddddd' + 'LLLL' + 'dddddd');
    after.forEach((c, k) => {
      const n = Number(c.dataset.n);
      expect(chunkH(c), `chunk ${k}`).toBe(n * (k >= 6 && k <= 9 ? 28 : 40));
    });
    // live chunks: the same elements and wrappers, estimates untouched (the ResizeObserver re-measures what renders)
    for (let k = 6; k <= 9; k++) expect(after[k]).toBe(before[k]);
    expect(Array.from(after[7].children, (w) => (w as HTMLElement).style.getPropertyValue('--est-h'))).toEqual(est7);
    // (5) the line that was on the top edge still is, at its new offset; (4) the model and the chunks agree
    expect(pv.topVisible()).toEqual({ line: 2001, fraction: 0 });
    expect(pv.el.scrollTop).toBe(6 * 256 * 40 + (2000 - 6 * 256) * 28);
    expectChunkSums(pv, 'after the relayout');
    expect(pv.lineToScrollTop(4000, 1)).toBe(6 * 256 * 40 + 4 * 256 * 28 + (4000 - 10 * 256) * 40);
  });

  it('keeps the line while rendered blocks above it are re-measured, also after a key pressed in the preview', () => {
    const pv = middleOf4000();
    requestPreviewRelayout(pv);
    setType(pv, '22px', '1.75');
    // the key that asked (⌘=) reaches the preview's keydown dropAnchor before the frame: nothing to drop yet
    pv.el.dispatchEvent(new KeyboardEvent('keydown', { key: '=', metaKey: true, bubbles: true }));
    frame();
    const top = pv.el.scrollTop;
    // a block above the line renders at the new size: the anchor the relayout set puts the line back on the edge
    measure([[wrapper(pv, 1990)!, 28 * 22 / 16]]);
    expect(pv.el.scrollTop).toBeCloseTo(top + 28 * 22 / 16 - 28, 6);
    expect(pv.topVisible()).toEqual({ line: 2001, fraction: 0 });
  });

  it('a burst coalesces: five requests in one frame are one relayout, at the position the first one captured', () => {
    const pv = middleOf4000();
    const cs = vi.spyOn(window, 'getComputedStyle');
    for (let k = 0; k < 5; k++) {
      requestPreviewRelayout(pv);
      setType(pv, `${17 + k}px`, '1.75');
      if (k === 0) pv.el.scrollTop = 500 * 28;   // whatever moves meanwhile, the burst keeps the first capture
    }
    frame();
    expect(cs).toHaveBeenCalledTimes(1);
    expect(chunkH(chunksOf(pv)[12])).toBe(256 * 21 * 1.75);   // the last size written
    expect(pv.topVisible()).toEqual({ line: 2001, fraction: 0 });
    frames(3);
    expect(cs).toHaveBeenCalledTimes(1);
    // the next burst is a relayout of its own
    requestPreviewRelayout(pv);
    setType(pv, '16px', '1.75');
    frame();
    expect(cs).toHaveBeenCalledTimes(2);
    expect(chunkH(chunksOf(pv)[12])).toBe(256 * 28);
    expect(pv.topVisible()).toEqual({ line: 2001, fraction: 0 });
  });

  it('a navigation anchor that is still settling is the position kept, not scrollTop; an expired one is not', () => {
    const pv = middleOf4000();
    pv.scrollToLine(2101, 0);
    pv.el.scrollTop = 1000 * 28;                 // moved under the anchor (native scroll anchoring, a clamp …)
    requestPreviewRelayout(pv);
    setType(pv, '20px', '1.75');
    frame();
    expect(pv.topVisible()).toEqual({ line: 2101, fraction: 0 });
    vi.advanceTimersByTime(700);                 // the anchor has expired: the top edge is the position now
    scrollTo(pv, pv.lineToScrollTop(2051, 0.5));
    requestPreviewRelayout(pv);
    setType(pv, '16px', '1.75');
    frame();
    expect(pv.topVisible().line).toBe(2051);
    expect(pv.topVisible().fraction).toBeCloseTo(0.5, 6);
  });

  it('a jump between the request and its frame is newer than the position captured: the relayout keeps the jump', () => {
    const pv = middleOf4000();
    requestPreviewRelayout(pv);
    setType(pv, '20px', '1.75');
    pv.scrollToLine(1, 0);                       // another document's start, a heading in the table of contents
    frame();
    expect(pv.topVisible()).toEqual({ line: 1, fraction: 0 });
    requestPreviewRelayout(pv);                  // the next one captures anew
    setType(pv, '16px', '1.75');
    frame();
    expect(pv.topVisible()).toEqual({ line: 1, fraction: 0 });
  });

  it('a hidden pane defers the relayout to setVisible(true), which runs it at once and positions nothing', () => {
    const pv = middleOf4000();
    pv.setVisible(false);
    const cs = vi.spyOn(window, 'getComputedStyle');
    requestPreviewRelayout(pv);
    setType(pv, '22px', '1.75');
    frames(3);
    expect(cs).not.toHaveBeenCalled();
    expect(chunkH(chunksOf(pv)[12])).toBe(256 * 28);
    const top = pv.el.scrollTop;
    pv.setVisible(true);                         // App's applyMode positions the pane right after this
    expect(cs).toHaveBeenCalledTimes(1);
    expect(chunkH(chunksOf(pv)[12])).toBe(256 * 38.5);
    expect(chunksOf(pv).filter((c) => !isDormant(c)).length, 'no window while hidden: no chunk given back').toBe(5);
    expectChunkSums(pv, 'shown');
    expect(pv.el.scrollTop).toBe(top);
    frames(3);
    expect(cs).toHaveBeenCalledTimes(1);
  });

  it('a frame that finds the pane hidden defers to setVisible(true), without the position it captured', () => {
    const pv = middleOf4000();
    const cs = vi.spyOn(window, 'getComputedStyle');
    requestPreviewRelayout(pv);
    setType(pv, '22px', '1.75');
    pv.setVisible(false);
    frame();
    expect(cs).not.toHaveBeenCalled();
    const top = pv.el.scrollTop;
    pv.setVisible(true);
    expect(cs).toHaveBeenCalledTimes(1);
    expect(chunkH(chunksOf(pv)[12])).toBe(256 * 38.5);
    expect(pv.el.scrollTop).toBe(top);
  });

  it('dispose cancels a pending relayout frame', () => {
    const pv = middleOf4000();
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame');
    const caf = vi.spyOn(globalThis, 'cancelAnimationFrame');
    const cs = vi.spyOn(window, 'getComputedStyle');
    requestPreviewRelayout(pv);
    expect(raf).toHaveBeenCalledTimes(1);
    const handle = raf.mock.results[0].value as number;
    pv.dispose();
    expect(caf).toHaveBeenCalledWith(handle);
    frames(3);
    expect(cs).not.toHaveBeenCalled();
  });

  it('reads the typography at creation, so a non-default size is estimated from the first structure (PLAIN pieces too)', () => {
    const parent = document.createElement('div');
    parent.style.fontSize = '20px';
    parent.style.lineHeight = '2';
    const { pv } = setup(800, parent);
    pv.applyStructure(structureFrom([[1, 1, BlockKind.Heading], [2, 3], [3, 5, BlockKind.Code], [4, 2, BlockKind.Table], [5, 3], [6, 2, BlockKind.Code]]));
    const est = (id: number): string => wrapper(pv, id)!.style.getPropertyValue('--est-h');
    // the table's 36·2·40/28 px is snapped to the layout's 1/64 px grid (6583/64), so every chunk sum is exact
    expect([1, 2, 3, 4].map(est)).toEqual(['60px', '120px', `${(24 + 115) * 1.25}px`, `${6583 / 64}px`]);
    expect(chunkH(chunksOf(pv)[0]) * 64 % 1).toBe(0);
    frame();
    pv.applyHtml(htmlMsg([
      { id: 5, flags: HTML_FLAG_PLAIN, payload: 'one\ntwo\nthree' },
      { id: 6, flags: HTML_FLAG_PLAIN | HTML_FLAG_TRUSTED, payload: 'a\nb' },
    ]));
    frame();
    expect(wrapper(pv, 5)!.querySelector<HTMLElement>('.md-plain__piece')!.style.getPropertyValue('--piece-h')).toBe('120px');
    expect(wrapper(pv, 6)!.querySelector<HTMLElement>('.md-plain__piece')!.style.getPropertyValue('--piece-h')).toBe(`${2 * 23 * 20 / 16}px`);
  });

  it('an empty document only takes the new metrics, for the structure that comes next', () => {
    const { pv } = setup();
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(pv.el.scrollTop).toBe(0);
    pv.applyStructure(structureFrom([[1, 2]]));
    expect(wrapper(pv, 1)!.style.getPropertyValue('--est-h')).toBe('80px');
  });

  it('never gives back the chunk that holds the focus, even beyond the materialization margin', () => {
    const pv = middleOf4000();
    // chunk 1 is live (kept) but beyond the margin: a focused control in it keeps it live through the relayout
    scrollTo(pv, 300 * 28);
    pv.applyHtml(htmlMsg([{ id: 301, flags: HTML_FLAG_TRUSTED, payload: '<p><button>b</button></p>' }]));
    frame();
    scrollTo(pv, 2000 * 28);
    const button = wrapper(pv, 301)!.querySelector('button')!;
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(isDormant(chunksOf(pv)[1])).toBe(false);
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(isDormant(chunksOf(pv)[1])).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(isDormant(chunksOf(pv)[0])).toBe(true);
  });
});

// Step 3 drops the `measured` pins of the blocks it re-estimates. A structure update forgets the pins of the blocks it
// replaces before it reads one, so keeping the line count shows nothing: a stale pin acts only through
// afterStructureChange's re-estimate gate (a changed block that is not mounted) and evict's --est-h.
describe('the relayout drops the measured pins of the blocks it re-estimates', () => {
  it('a block measured at the old size and given back by the relayout is re-estimated when its line count changes', () => {
    const pv = middleOf4000();
    measure([[wrapper(pv, 300)!, 30]]);                         // chunk 1 (live, beyond the margin): a measured pin
    expect(pv.lineToScrollTop(301, 0) - pv.lineToScrollTop(300, 0)).toBe(30);
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(isDormant(chunksOf(pv)[1])).toBe(true);
    expect(pv.lineToScrollTop(301, 0) - pv.lineToScrollTop(300, 0)).toBe(40);
    pv.applyStructureDelta(deltaMsg(299, 1, [[300, 300, 2]], 1, 2, [300], 4001));   // block 300 now 2 lines, same id
    expect(pv.lineToScrollTop(302, 0) - pv.lineToScrollTop(300, 0)).toBe(80);
  });

  it('so is a block measured in a chunk that was dormant already when the relayout ran', () => {
    const pv = middleOf4000();
    measure([[wrapper(pv, 1990)!, 38.5]]);                      // rendered at 22 px: 38.5 px
    expect(pv.lineToScrollTop(1991, 0) - pv.lineToScrollTop(1990, 0)).toBe(38.5);
    scrollTo(pv, pv.lineToScrollTop(3901, 0));                   // chunk 7 (blocks 1793..2048) given back, pin kept
    expect(isDormant(chunksOf(pv)[7])).toBe(true);
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');                                   // 40 px a line
    frame();
    expect(pv.lineToScrollTop(1991, 0) - pv.lineToScrollTop(1990, 0)).toBe(40);
    // the editor makes block 1990 two lines long while its chunk is dormant (e.g. 编辑 mode)
    pv.applyStructureDelta(deltaMsg(1989, 1, [[1990, 1990, 2]], 1, 2, [1990], 4001));
    expect(pv.lineToScrollTop(1992, 0) - pv.lineToScrollTop(1990, 0)).toBe(80);
  });

  it('a re-estimated block that renders at its estimate and is then evicted gets the model height as --est-h', () => {
    const pv = middleOf4000();
    measure([[wrapper(pv, 300)!, 30]]);
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(isDormant(chunksOf(pv)[1])).toBe(true);
    vi.advanceTimersByTime(700);                                 // the relayout's navigation anchor has expired
    scrollTo(pv, pv.lineToScrollTop(300, 0));                    // read there: chunk 1 materializes at 40 px a block
    pv.applyHtml(htmlMsg([{ id: 300, flags: 0, payload: '<p>x</p>' }]));
    frame();
    expect(wrapper(pv, 300)!.classList.contains('is-pending')).toBe(false);
    measure([[wrapper(pv, 300)!, 40]]);                          // renders at its estimate: no new measurement
    scrollTo(pv, pv.lineToScrollTop(450, 0));                    // same chunk, far beyond STALE_EVICT_MARGIN
    pv.applyStructureDelta(deltaMsg(299, 1, [[300, 300, 1]], 0, 2, [300], 4000));   // the block changes: evicted
    const w = wrapper(pv, 300)!;
    expect(w.classList.contains('is-pending')).toBe(true);
    expect(w.style.getPropertyValue('--est-h')).toBe('40px');
    expectChunkSums(pv, 'after the eviction');
  });
});

describe('remembered-size invariant: materialize builds a fresh chunk element', () => {
  it('a dormant chunk that becomes live is a NEW element carrying its --chunk-h and data-n', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    const old = chunksOf(pv)[10];
    expect(isDormant(old)).toBe(true);
    const h = old.style.getPropertyValue('--chunk-h');
    scrollTo(pv, 2600 * 28);
    const now = chunksOf(pv)[10];
    expect(now).not.toBe(old);
    expect(old.isConnected).toBe(false);
    expect(now.className).toBe('md-chunk');
    expect(now.dataset.n).toBe('256');
    expect(now.style.getPropertyValue('--chunk-h')).toBe(h);
    expect(now.childElementCount).toBe(256);
    expect(Number((now.firstElementChild as HTMLElement).dataset.id)).toBe(2561);
    expectChunkSums(pv, 'materialized');
  });
});

describe('remembered-size invariant: dirty live chunks are re-homed (CONTRACT §12.3 (b))', () => {
  /** 3000 one-line blocks; block id 1101 (chunk 4) mounted while it was in the window; then read at the top again:
   *  chunks 0, 1 in the window's margin, 3..5 still live (keep margin) but far below it. */
  function farLiveChunk(payload = '<p>kept content</p>', flags = 0): { pv: PreviewApi; ro: FakeResizeObserver } {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(3000)));
    frame();
    scrollTo(pv, 1100 * 28);
    pv.applyHtml(htmlMsg([{ id: 1101, flags, payload }, { id: 1150, flags: 0, payload: '<p>also kept</p>' }]));
    frame();
    scrollTo(pv, 0);
    const live = chunksOf(pv).map((c, k) => (isDormant(c) ? -1 : k)).filter((k) => k >= 0);
    expect(live).toEqual([0, 1, 3, 4, 5]);
    return { pv, ro: blockRo() };
  }

  it('a dirty live chunk outside the window gets a fresh element with the same children; content and observation kept', () => {
    const { pv, ro } = farLiveChunk();
    const old = chunksOf(pv)[4];
    const kids = Array.from(old.children);
    const w = wrapper(pv, 1101)!;
    expect(ro.observed.has(w)).toBe(true);
    pv.applyStructureDelta(insertAfter(1130, 90001, 3000, 2));
    const now = chunksOf(pv)[4];
    expect(now).not.toBe(old);
    expect(old.isConnected).toBe(false);
    expect(old.childElementCount).toBe(0);
    expect(now.className).toBe('md-chunk');
    expect(now.dataset.n).toBe('257');
    expect(chunkH(now)).toBe(257 * 28);                          // --chunk-h was flushed before the move
    const nowKids = Array.from(now.children);
    expect(nowKids.filter((k) => k !== wrapper(pv, 90001))).toEqual(kids);   // the very same wrappers, in order
    expect(nowKids.indexOf(wrapper(pv, 90001)!)).toBe(1131 - 1024);
    expect(w.parentElement).toBe(now);
    expect(w.textContent).toBe('kept content');
    expect(w.classList.contains('is-pending')).toBe(false);
    expect(ro.observed.has(w)).toBe(true);
    expect(pv.elementOfBlock(1101)).toBe(w);
    expectChunkSums(pv, 're-homed');
    // a later update that does not touch the chunk leaves it alone
    pv.applyStructureDelta(deltaMsg(5, 1, [[6, 6, 1]], 0, 3, [6], 3001));
    expect(chunksOf(pv)[4]).toBe(now);
  });

  it('a chunk that can be on screen — the window widened by the update\'s shift — stays in place', () => {
    const { pv } = farLiveChunk();
    const c0 = chunksOf(pv)[0];
    pv.applyStructureDelta(insertAfter(30, 90001, 3000, 2));    // inside the window
    expect(chunksOf(pv)[0]).toBe(c0);
    // 200 blocks inserted at the start of chunk 1, just past the window (blocks 0..71): it may be on screen
    // with the old indices shifted by 200, so it is left alone …
    const c1 = chunksOf(pv)[1];
    const many: Array<[number, number, number]> = [[257, 258, 1], ...Array.from({ length: 200 }, (_, k): [number, number, number] => [80000 + k, 259 + k, 1])];
    pv.applyStructureDelta(deltaMsg(257, 1, many, 200, 3, many.slice(1).map((b) => b[0]), 3201));
    expect(chunksOf(pv)[1]).toBe(c1);
    expect(c1.dataset.n).toBe('456');
    // … while a small insertion there (shift 1) is far enough from the window to re-home the chunk
    pv.applyStructureDelta(insertAfter(600, 90002, 3201, 4));
    expect(chunksOf(pv)[1]).not.toBe(c1);
  });

  it('in a hidden pane every dirty live chunk is re-homed and keeps its rendered content (编辑 mode, Enter)', () => {
    const { pv, request } = setup();
    pv.applyStructure(structureFrom(prose(200)));
    frames(2);
    const ids = request.mock.calls.flatMap((c) => c[0] as number[]);
    expect(ids.length).toBeGreaterThan(70);
    pv.applyHtml(htmlMsg(ids.map((id) => ({ id, flags: 0, payload: `<p>block ${id}</p>` }))));
    frames(2);
    const mountedBefore = pv.el.querySelectorAll('.md-block:not(.is-pending)').length;
    expect(mountedBefore).toBe(ids.length);
    pv.setVisible(false);                                        // 编辑 mode
    const old = chunksOf(pv)[0];
    pv.applyStructureDelta(insertAfter(10, 9001, 200, 2));      // Enter between two paragraphs
    const now = chunksOf(pv)[0];
    expect(now).not.toBe(old);                                   // the window does not protect a hidden pane
    expect(now.classList.contains('is-dormant')).toBe(false);
    expect(pv.el.querySelectorAll('.md-block:not(.is-pending)').length).toBe(mountedBefore);   // nothing blanked
    // pending: only the new block and those never rendered (outside the window before the pane was hidden)
    expect(Array.from(pv.el.querySelectorAll('.md-block.is-pending'), (w) => Number((w as HTMLElement).dataset.id)).sort((a, b) => a - b))
      .toEqual(Array.from({ length: 200 }, (_, i) => i + 1).filter((id) => !ids.includes(id)).concat(9001));
    expect(wrapper(pv, 11)!.textContent).toBe('block 11');
  });

  // Under display:none the fresh element is never laid out, so it has no remembered size: re-homing it again in the
  // same hidden period would drop nothing (in 编辑 every Enter near the top re-homed chunk 0). Insertions go upwards,
  // so the block at each insertion index still has id index + 1.
  it('in a hidden pane a chunk is re-homed once per hidden period: the next updates leave the fresh element alone', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(200)));
    frames(2);
    pv.setVisible(false);                                        // 编辑 mode
    const c0 = chunksOf(pv)[0];
    pv.applyStructureDelta(insertAfter(60, 9001, 200, 2));      // Enter: re-homed, the remembered size goes
    const fresh = chunksOf(pv)[0];
    expect(fresh).not.toBe(c0);
    pv.applyStructureDelta(insertAfter(50, 9002, 201, 3));      // nothing laid out since: nothing to drop
    pv.applyStructureDelta(insertAfter(40, 9003, 202, 4));
    expect(chunksOf(pv)[0]).toBe(fresh);
    expect(fresh.dataset.n).toBe('203');
    expect(chunkH(fresh)).toBe(203 * 28);                       // --chunk-h is flushed all the same
    expectChunkSums(pv, 'hidden, three Enters');
    // shown, the chunk is laid out again (and remembers a size): the next hidden period re-homes it once more
    pv.setVisible(true);
    frames(2);
    expect(chunksOf(pv)[0]).toBe(fresh);
    pv.setVisible(false);
    pv.applyStructureDelta(insertAfter(30, 9004, 203, 5));
    const again = chunksOf(pv)[0];
    expect(again).not.toBe(fresh);
    expect(again.contains(wrapper(pv, 9001))).toBe(true);
    pv.applyStructureDelta(insertAfter(20, 9005, 204, 6));
    expect(chunksOf(pv)[0]).toBe(again);
    expectChunkSums(pv, 'hidden again, two Enters');
  });

  it('a chunk re-homed while the pane was shown is re-homed again by the first update after it is hidden', () => {
    const { pv } = farLiveChunk();
    const c4 = chunksOf(pv)[4];
    pv.applyStructureDelta(insertAfter(1130, 90001, 3000, 2));  // shown: re-homed, and rendered later perhaps
    const shown = chunksOf(pv)[4];
    expect(shown).not.toBe(c4);
    pv.setVisible(false);
    pv.applyStructureDelta(insertAfter(1120, 90002, 3001, 3));
    const hidden = chunksOf(pv)[4];
    expect(hidden).not.toBe(shown);
    expect(wrapper(pv, 1101)!.parentElement).toBe(hidden);
    pv.applyStructureDelta(insertAfter(1110, 90003, 3002, 4));
    expect(chunksOf(pv)[4]).toBe(hidden);
  });

  it('a chunk holding the focus or an end of the selection is never re-homed', () => {
    const { pv } = farLiveChunk('<p><button>focus me</button></p>', HTML_FLAG_TRUSTED);
    const c4 = chunksOf(pv)[4];
    const button = wrapper(pv, 1101)!.querySelector('button')!;
    button.focus();
    pv.applyStructureDelta(insertAfter(1130, 90001, 3000, 2));
    expect(chunksOf(pv)[4]).toBe(c4);
    expect(document.activeElement).toBe(button);
    button.blur();
    const text = wrapper(pv, 1150)!.querySelector('p')!.firstChild!;
    document.getSelection()!.collapse(text, 3);                  // e.g. text selected in the preview, scrolled away
    pv.applyStructureDelta(insertAfter(1140, 90002, 3001, 3));
    expect(chunksOf(pv)[4]).toBe(c4);
    expect(document.getSelection()!.anchorNode).toBe(text);
    document.getSelection()!.removeAllRanges();
    pv.applyStructureDelta(insertAfter(1145, 90003, 3002, 4));
    expect(chunksOf(pv)[4]).not.toBe(c4);
    expect(wrapper(pv, 1101)!.querySelector('button')).toBe(button);
  });

  // jsdom's focus() also puts the selection in the focused button, so in the case above the selection rule (keepElement)
  // keeps the chunk even without the focus test. Here the focus is alone: holdsCaret's activeElement test must skip it.
  it('a chunk holding the focus alone, the selection cleared or outside the preview, is never re-homed', () => {
    const { pv } = farLiveChunk('<p><button>focus me</button></p>', HTML_FLAG_TRUSTED);
    const c4 = chunksOf(pv)[4];
    const button = wrapper(pv, 1101)!.querySelector('button')!;
    const outside = document.createElement('p');
    outside.textContent = 'outside the preview';
    document.body.appendChild(outside);
    button.focus();
    document.getSelection()!.removeAllRanges();                  // the focus alone
    expect(document.activeElement).toBe(button);
    expect(document.getSelection()!.rangeCount).toBe(0);
    pv.applyStructureDelta(insertAfter(1130, 90001, 3000, 2));
    expect(chunksOf(pv)[4]).toBe(c4);
    expect(document.activeElement).toBe(button);
    document.getSelection()!.collapse(outside.firstChild!, 2);   // the selection elsewhere, the focus still in chunk 4
    expect(document.activeElement).toBe(button);
    pv.applyStructureDelta(insertAfter(1140, 90002, 3001, 3));
    expect(chunksOf(pv)[4]).toBe(c4);
    expect(document.activeElement).toBe(button);
    button.blur();                                               // neither: re-homed
    pv.applyStructureDelta(insertAfter(1145, 90003, 3002, 4));
    expect(chunksOf(pv)[4]).not.toBe(c4);
    expect(wrapper(pv, 1101)!.querySelector('button')).toBe(button);
    document.getSelection()!.removeAllRanges();
    outside.remove();
  });
});

// Fix round 4l, position (fix round 4k's measurement). Chromium keeps its own copy of the selection besides the live
// Range that getSelection() reports: the copy is what is painted, what Shift+click and Shift+arrows extend and what
// toString() and ⌘C read. An end between two chunks, at (article, i), follows the DOM's range rules in the Range, but in
// Chromium's copy it moves back one when an earlier child of the article is removed and never forward when one is
// inserted. So the app never writes the selection, and a chunk keeps its element (materialize builds into it exactly as
// 0.2.1 does; rehomeStale leaves it) when an end of the selection is inside it, or at (article, i) with i > j + 1 for
// its index j; every other chunk gets a fresh element, put in place by insert-then-remove (old.before(fresh);
// old.remove()), never replaceWith, which leaves an end at (article, j + 1) right after the new element and one at
// (article, j) or before where it was, in both copies. jsdom's Selection is one live Range following the DOM's rules
// (it has no copy of Chromium's), so these cases pin the rule by element identity and by the Selection API's ends.
// Every case counts, only while materialize, rehome or rehomeStale runs, the Selection's twelve writing methods, the
// getters direction, isCollapsed, type and rangeCount, and replaceWith on a chunk element: none may be used.
describe('a chunk keeps its element for a selection end inside it or between two chunks past it; every other chunk is swapped by insert-then-remove; the selection is never written (fix round 4l)', () => {
  const sel = (): Selection => document.getSelection()!;
  const article = (pv: PreviewApi): HTMLElement => pv.el.querySelector<HTMLElement>('article')!;
  type Point = [Node, number];
  /** Every Selection method that changes the selection (jsdom has all of them but modify, which Chromium alone has). */
  const WRITES = ['setBaseAndExtent', 'removeAllRanges', 'addRange', 'removeRange', 'empty', 'collapse', 'setPosition', 'collapseToStart', 'collapseToEnd', 'extend', 'selectAllChildren', 'deleteFromDocument'];
  /** Getters that must not be read: direction and isCollapsed lay the page out in Chromium (fix round 4h), type and
   *  rangeCount are left out with them. jsdom has no direction: it is stubbed ('none'). */
  const READS = ['direction', 'isCollapsed', 'type', 'rangeCount'];
  const ENDS = ['anchorNode', 'anchorOffset', 'focusNode', 'focusOffset'];
  let undo: Array<() => void> = [];
  afterEach(() => { for (const u of undo.splice(0).reverse()) u(); });

  /**
   * Counts what the chunk builds and re-homes use: a WRITES method, a READS getter, or replaceWith on a chunk element,
   * counted only when materialize, rehome or rehomeStale is on the stack (interactions.ts reads isCollapsed in its own
   * selectionchange handler, which jsdom fires from a timer that the frames advance). `calls()` must stay empty.
   * `ends()`: the ENDS reads made there — above 0 whenever a chunk was built or re-homed, so the counters see them.
   */
  function watchBuilds(): { calls(): string[]; ends(): number; restore(): void } {
    const s = sel() as unknown as Record<string, unknown>;
    const proto = Object.getPrototypeOf(s) as Record<string, unknown>;
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 60;
    const inBuild = (): boolean => /\bat (?:materialize|rehome|rehomeStale) \(/.test(new Error().stack ?? '');
    const used = new Map<string, number>();
    const use = (what: string): void => { if (inBuild()) used.set(what, (used.get(what) ?? 0) + 1); };
    let ends = 0;
    for (const m of WRITES) {
      const f = proto[m] as (...a: unknown[]) => unknown;
      Object.defineProperty(s, m, { configurable: true, writable: true, value(this: unknown, ...a: unknown[]) { use(m); return f.apply(this, a); } });
    }
    for (const g of [...READS, ...ENDS]) {
      const get = Object.getOwnPropertyDescriptor(proto, g)?.get;
      Object.defineProperty(s, g, {
        configurable: true,
        get(this: unknown) {
          if (ENDS.includes(g)) { if (inBuild()) ends++; } else use(`${g} read`);
          return get ? get.call(this) : 'none';
        },
      });
    }
    const replaceWith = Element.prototype.replaceWith;
    Element.prototype.replaceWith = function (this: Element, ...nodes: Array<Node | string>): void {
      if (this.classList.contains('md-chunk')) use('replaceWith on a chunk element');
      replaceWith.apply(this, nodes);
    };
    let done = false;
    const restore = (): void => {
      if (done) return;
      done = true;
      for (const k of [...WRITES, ...READS, ...ENDS]) delete s[k];
      Element.prototype.replaceWith = replaceWith;
      Error.stackTraceLimit = limit;
    };
    undo.push(restore);
    return { calls: () => [...used].map(([k, n]) => `${k} x${n}`), ends: () => ends, restore };
  }
  /** The selection's anchor and focus, compared by identity (toEqual would compare DOM nodes by structure). */
  function expectEnds(anchor: Point, focus: Point, ctx: string): void {
    const s = sel();
    expect(s.anchorNode, `${ctx}: anchor node`).toBe(anchor[0]);
    expect(s.anchorOffset, `${ctx}: anchor offset`).toBe(anchor[1]);
    expect(s.focusNode, `${ctx}: focus node`).toBe(focus[0]);
    expect(s.focusOffset, `${ctx}: focus offset`).toBe(focus[1]);
  }
  /** Scrolls to `top` and names each chunk that went from dormant to live: `k:kept` (built in its element) or `k:fresh`
   *  (a new element in its place, the old one gone). The chunk list must not change meanwhile (no structure update). */
  function build(pv: PreviewApi, top: number): string {
    const before = chunksOf(pv).map((c) => [c, isDormant(c)] as const);
    scrollTo(pv, top);
    const out: string[] = [];
    chunksOf(pv).forEach((c, k) => {
      const [old, wasDormant] = before[k];
      if (!wasDormant || isDormant(c)) return;
      if (c === old) out.push(`${k}:kept`);
      else out.push(`${k}:${old.isConnected ? 'NEW BESIDE THE OLD ONE' : 'fresh'}`);
    });
    return out.join(' ');
  }
  /** Block index → scrollTop putting it on the top edge (one-line blocks, 28 px). The window around block b builds
   *  chunk(b) ± 1: blocks 384 → chunks 0..2, 1152 → 3..5, 1920 → 6..8, 2688 → 9..11 (CHUNK 256). */
  const at = (b: number): number => b * 28;
  /** 4000 one-line blocks (chunks 0..15, the last of 160), read at the bottom: chunks 14 and 15 live, 0..13 dormant. */
  function dormantTop(): { pv: PreviewApi; art: HTMLElement } {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    scrollTo(pv, at(3900));
    expect(chunksOf(pv).map((c, k) => (isDormant(c) ? -1 : k)).filter((k) => k >= 0)).toEqual([14, 15]);
    return { pv, art: article(pv) };
  }
  /** 3000 one-line blocks read at block 1100, then at the top: live 0, 1 (the window) and 3..5 (the keep margin), 2 and
   *  6.. dormant. Chunks 3..5 are outside the window band, so a structure update in one of them re-homes it (§12.3 (b)). */
  function liveFar(): PreviewApi {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(3000)));
    frame();
    scrollTo(pv, at(1100));
    scrollTo(pv, 0);
    expect(chunksOf(pv).map((c, k) => (isDormant(c) ? -1 : k)).filter((k) => k >= 0)).toEqual([0, 1, 3, 4, 5]);
    return pv;
  }

  // OFFD-3 (0.3.3): up to 0.3.2 a far scroll gave back the chunk (or emptied the block) that held an end of the selection,
  // and the end fell to the start of the empty chunk: a Shift-click then selected from there.
  it('a far scroll gives back no chunk that holds an end of the selection, and empties no block that does; both go once the selection has', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    pv.applyHtml(htmlMsg([{ id: 3, flags: 0, payload: '<p>caret here</p>' }, { id: 4, flags: 0, payload: '<p>no end here</p>' }]));
    frame();
    const text = wrapper(pv, 3)!.querySelector('p')!.firstChild!;
    sel().collapse(text, 3);                                     // a click in the preview's text
    const c0 = chunksOf(pv)[0];
    scrollTo(pv, at(1100));                                      // chunk 0 inside the keep margin, its blocks 20+ screens away
    vi.advanceTimersByTime(1000);
    expect(wrapper(pv, 3)!.contains(text), 'the block with the end is not emptied').toBe(true);
    expect(wrapper(pv, 4)!.classList.contains('is-pending'), 'its neighbour is').toBe(true);
    for (const b of [2000, 3900]) {
      scrollTo(pv, at(b));
      vi.advanceTimersByTime(1000);
      expect(isDormant(c0), `at ${b}`).toBe(false);
      expect(isDormant(chunksOf(pv)[1]), `at ${b}: the next chunk goes once it is past the keep margin`).toBe(b === 3900);
      expectEnds([text, 3], [text, 3], `at ${b}`);
    }
    // The other end in the window: both ends' chunks stay, wherever the reader goes.
    pv.applyHtml(htmlMsg([{ id: 3901, flags: 0, payload: '<p>the far end</p>' }]));
    frame();
    const far = wrapper(pv, 3901)!.querySelector('p')!.firstChild!;
    sel().setBaseAndExtent(text, 3, far, 7);                     // a Shift-click there
    for (const b of [2000, 300, 2700]) {                         // (0 is past the keep margin at 2000 and 2700, 15 at 300)
      scrollTo(pv, at(b));
      vi.advanceTimersByTime(1000);
      expectEnds([text, 3], [far, 7], `at ${b}, between the ends`);
      if (b === 300) expect(isDormant(chunksOf(pv)[14]), 'the chunk before the far end is given back').toBe(true);
    }
    sel().removeAllRanges();
    for (const b of [2690, 300]) { scrollTo(pv, at(b)); vi.advanceTimersByTime(1000); }
    expect(text.isConnected || far.isConnected).toBe(false);
  });

  it('nor one that holds the focus (a link tabbed to); it goes once the focus has moved on', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    pv.applyHtml(htmlMsg([{ id: 3, flags: 0, payload: '<p><a href="#x">link</a></p>' }]));
    frame();
    const link = wrapper(pv, 3)!.querySelector('a')!;
    link.focus();
    scrollTo(pv, at(3900));
    vi.advanceTimersByTime(1000);
    expect(document.activeElement).toBe(link);
    link.blur();
    scrollTo(pv, at(3890));
    vi.advanceTimersByTime(1000);
    expect(isDormant(chunksOf(pv)[0])).toBe(true);
  });

  // An end can still be in an empty chunk: a selection dragged or a caret put there, as in the cases below.
  it('an end inside a dormant chunk: built again in the same element, the caret still at (it, 0)', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    const c0 = chunksOf(pv)[0];
    scrollTo(pv, at(2000));                                      // far: chunk 0 given back
    expect(isDormant(c0)).toBe(true);
    expect(chunksOf(pv)[0]).toBe(c0);
    sel().collapse(c0, 0);
    const w = watchBuilds();
    expect(build(pv, 0)).toBe('0:kept');                        // chunk 1 stayed live (the keep margin)
    expect(c0.childElementCount).toBe(256);
    expect(c0.firstElementChild).toBe(wrapper(pv, 1));
    expectEnds([c0, 0], [c0, 0], 'built again');                 // in the chunk, before block 1: as on 0.2.1
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  /**
   * A range between chunk 1 and chunk 7, made forwards (its anchor in chunk 1) or backwards (its anchor in chunk 7) while
   * the chunk of one end is dormant; then that chunk is built again:
   *  - 'earlier': chunks 0..2 dormant, chunk 7 live: from (chunk 1's element, 0) to the wrapper of block 2001; then chunk 1
   *    is built;
   *  - 'later': chunks 1 and 7 dormant: from (chunk 1's element, 0) to (chunk 7's element, 0); then chunk 7 is built while
   *    chunk 1 stays dormant.
   * No end is in the article between chunks, so every chunk without an end gets a fresh element.
   */
  for (const moved of ['earlier', 'later'] as const) {
    it(`a range with its ${moved} end in a dormant chunk, forwards and backwards: built again in the same element, both ends and their roles unchanged`, () => {
      for (const backward of [false, true]) {
        const ctx = `${moved} end, ${backward ? 'backward' : 'forward'}`;
        const { pv } = setup();
        pv.applyStructure(structureFrom(prose(4000)));
        frame();
        scrollTo(pv, at(2000));                                  // chunks 6..9 built
        const far = wrapper(pv, 2001)!;                          // block index 2000, in chunk 7
        scrollTo(pv, at(300));                                   // chunks 0..2 live; 6 and 7 kept (the keep margin)
        const c1 = chunksOf(pv)[1], c7 = chunksOf(pv)[7];
        scrollTo(pv, at(moved === 'earlier' ? 3000 : 3900));
        expect(isDormant(c1), `${ctx}: chunk 1 given back`).toBe(true);
        expect(isDormant(c7), `${ctx}: chunk 7 given back`).toBe(moved === 'later');
        const early: Point = [c1, 0], late: Point = moved === 'earlier' ? [far, 0] : [c7, 0];
        const [anchor, focus] = backward ? [late, early] : [early, late];
        sel().setBaseAndExtent(...anchor, ...focus);
        expectEnds(anchor, focus, `${ctx}, made`);
        const w = watchBuilds();
        expect(build(pv, at(moved === 'earlier' ? 300 : 2000)), ctx).toBe(moved === 'earlier' ? '0:fresh 1:kept 2:fresh' : '6:fresh 7:kept 8:fresh 9:fresh');
        const kept = moved === 'earlier' ? c1 : c7;
        expect(kept.childElementCount, ctx).toBe(256);
        if (moved === 'earlier') expect(far.parentElement, `${ctx}: chunk 7 kept`).toBe(c7);
        else expect(isDormant(c1), `${ctx}: chunk 1 still dormant`).toBe(true);
        expectEnds(anchor, focus, `${ctx}, built again`);
        expect(sel().isCollapsed, ctx).toBe(false);
        expect(w.calls(), ctx).toEqual([]);
        expect(w.ends(), ctx).toBeGreaterThan(0);
        w.restore();
        sel().removeAllRanges();
      }
    });
  }

  it('an end inside a live chunk that a structure update makes stale: that chunk is not re-homed; the chunks around it are', () => {
    const pv = liveFar();
    const c3 = chunksOf(pv)[3], c4 = chunksOf(pv)[4], c5 = chunksOf(pv)[5];
    const w4 = wrapper(pv, 1101)!;                               // block index 1100, chunk 4
    sel().collapse(w4, 0);
    const w = watchBuilds();
    pv.applyStructureDelta(insertAfter(1300, 90001, 3000, 2));   // an Enter in chunk 5: re-homed
    expect(chunksOf(pv)[5]).not.toBe(c5);
    expect(c5.isConnected).toBe(false);
    pv.applyStructureDelta(insertAfter(1130, 90002, 3001, 3));   // an Enter in chunk 4, which holds the caret
    expect(chunksOf(pv)[4]).toBe(c4);
    expect(c4.dataset.n).toBe('257');
    expect(chunkH(c4)).toBe(257 * 28);                           // --chunk-h is flushed all the same
    pv.applyStructureDelta(insertAfter(900, 90003, 3002, 4));    // an Enter in chunk 3: re-homed
    expect(chunksOf(pv)[3]).not.toBe(c3);
    expectEnds([w4, 0], [w4, 0], 'after the three Enters');
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  it('an end between two chunks, at (article, 6): chunks 0..4 keep their elements, chunk 5 and every later one get fresh elements, and the end stays right after chunk 5', () => {
    const { pv, art } = dormantTop();
    sel().collapse(art, 6);                                      // e.g. ⌘Z removed the chunk that held the caret
    const old = chunksOf(pv);
    const w = watchBuilds();
    expect(build(pv, at(1152))).toBe('3:kept 4:kept 5:fresh');  // chunk 5 is right before the end: swapped
    expectEnds([art, 6], [art, 6], 'chunks 3..5 built');
    expect(art.childNodes[5]).toBe(chunksOf(pv)[5]);             // the end right after the NEW chunk 5, not before it
    expect(build(pv, at(1920))).toBe('6:fresh 7:fresh 8:fresh'); // chunk 6 is right after the end: swapped too
    expectEnds([art, 6], [art, 6], 'chunks 6..8 built');
    expect(art.childNodes[6]).toBe(chunksOf(pv)[6]);
    expect(build(pv, at(384))).toBe('0:kept 1:kept 2:kept');
    expect([0, 1, 2, 3, 4].every((k) => chunksOf(pv)[k] === old[k])).toBe(true);
    expectEnds([art, 6], [art, 6], 'chunks 0..2 built');
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  it('an end at (article, 5) and live chunks a structure update makes stale: chunk 3 is not re-homed, chunks 4 and 5 are, and the end stays right after chunk 4', () => {
    const pv = liveFar();
    const art = article(pv);
    sel().collapse(art, 5);
    const c3 = chunksOf(pv)[3], c4 = chunksOf(pv)[4], c5 = chunksOf(pv)[5];
    const w = watchBuilds();
    pv.applyStructureDelta(insertAfter(1300, 90001, 3000, 2));   // an Enter in chunk 5, right after the end
    expect(chunksOf(pv)[5]).not.toBe(c5);
    expectEnds([art, 5], [art, 5], 'chunk 5 re-homed');
    expect(art.childNodes[4]).toBe(c4);
    pv.applyStructureDelta(insertAfter(1130, 90002, 3001, 3));   // an Enter in chunk 4, right before the end
    const n4 = chunksOf(pv)[4];
    expect(n4).not.toBe(c4);
    expect(c4.isConnected).toBe(false);
    expect(n4.dataset.n).toBe('257');
    expectEnds([art, 5], [art, 5], 'chunk 4 re-homed');
    expect(art.childNodes[4]).toBe(n4);                          // right after the new chunk 4's blocks
    pv.applyStructureDelta(insertAfter(900, 90003, 3002, 4));    // an Enter in chunk 3: the end is past chunk 4
    expect(chunksOf(pv)[3]).toBe(c3);
    expect(c3.dataset.n).toBe('257');
    expect(chunkH(c3)).toBe(257 * 28);                           // --chunk-h is flushed all the same
    expect(c3.contains(wrapper(pv, 90003))).toBe(true);
    expectEnds([art, 5], [art, 5], 'after the Enter in chunk 3');
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  it('the end a removed chunk leaves: chunk k − 1 built again gets a fresh element, the end at (article, k) right after it; so does the chunk after the end', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    scrollTo(pv, at(300));                                       // chunks 0..2 live
    scrollTo(pv, at(3000));                                      // chunks 0..2 given back
    const c0 = chunksOf(pv)[0], c1 = chunksOf(pv)[1], c2 = chunksOf(pv)[2];
    expect(isDormant(c0) && isDormant(c1) && isDormant(c2)).toBe(true);
    sel().collapse(c1, 0);
    pv.applyStructureDelta(deltaMsg(256, 256, [], -256, 2, [], 3744));   // every block of chunk 1 deleted (⌘Z of a paste)
    const art = article(pv);
    expect(c1.isConnected).toBe(false);
    expectEnds([art, 1], [art, 1], 'chunk 1 deleted');           // right after chunk 0 (the DOM's removal steps, 0.2.1 too)
    const w = watchBuilds();
    expect(build(pv, 0)).toBe('0:fresh 1:fresh');               // chunk 0 right before the end, the old chunk 2 after it
    const n0 = chunksOf(pv)[0];
    expect(n0.firstElementChild).toBe(wrapper(pv, 1));
    expect(chunksOf(pv)[1].firstElementChild).toBe(wrapper(pv, 513));
    expectEnds([art, 1], [art, 1], 'built again');
    expect(art.childNodes[0]).toBe(n0);                          // still after chunk 0's blocks, not before them
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  it('the end a removed live chunk leaves, then structure updates: the chunk right before it is re-homed, an earlier one is not', () => {
    const pv = liveFar();
    sel().collapse(wrapper(pv, 1301)!, 0);                        // in chunk 5
    pv.applyStructureDelta(deltaMsg(1280, 256, [], -256, 2, [], 2744));  // every block of chunk 5 deleted
    const art = article(pv);
    expectEnds([art, 5], [art, 5], 'chunk 5 deleted');           // right after chunk 4
    const c3 = chunksOf(pv)[3], c4 = chunksOf(pv)[4];
    const w = watchBuilds();
    pv.applyStructureDelta(insertAfter(1130, 90001, 2744, 3));   // an Enter in chunk 4, outside the window
    const n4 = chunksOf(pv)[4];
    expect(n4).not.toBe(c4);                                     // re-homed: insert-then-remove keeps the end after it
    expect(n4.contains(wrapper(pv, 90001))).toBe(true);
    expectEnds([art, 5], [art, 5], 'after the Enter in chunk 4');
    expect(art.childNodes[4]).toBe(n4);
    pv.applyStructureDelta(insertAfter(900, 90002, 2745, 4));    // an Enter in chunk 3, before chunk 4
    expect(chunksOf(pv)[3]).toBe(c3);                            // left: Chromium's copy of the end would move back
    expect(chunksOf(pv)[4]).toBe(n4);
    expectEnds([art, 5], [art, 5], 'after the Enter in chunk 3');
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  it('a range with both ends between chunks, (article, 3)..(article, 6), forwards and backwards: every chunk before chunk 5 keeps its element, chunks 5.. get fresh ones; the ends and their roles stay', () => {
    for (const backward of [false, true]) {
      const ctx = backward ? 'backward' : 'forward';
      const { pv, art } = dormantTop();
      if (backward) sel().setBaseAndExtent(art, 6, art, 3); else sel().setBaseAndExtent(art, 3, art, 6);
      const [anchor, focus]: [Point, Point] = backward ? [[art, 6], [art, 3]] : [[art, 3], [art, 6]];
      const w = watchBuilds();
      expect(build(pv, at(384)), ctx).toBe('0:kept 1:kept 2:kept');   // chunk 2, right before the start, too
      expect(build(pv, at(1152)), ctx).toBe('3:kept 4:kept 5:fresh');
      expect(build(pv, at(1920)), ctx).toBe('6:fresh 7:fresh 8:fresh');
      expectEnds(anchor, focus, ctx);
      expect(art.childNodes[5], ctx).toBe(chunksOf(pv)[5]);
      expect(w.calls(), ctx).toEqual([]);
      expect(w.ends(), ctx).toBeGreaterThan(0);
      w.restore();
      sel().removeAllRanges();
    }
  });

  // The end inside a chunk sits at (its element, 0) — where giving a chunk back puts an end it held — and never at a
  // larger offset: jsdom's insertion steps also shift a range's end in another node when its other end is in the
  // parent (the DOM standard and Chromium shift only the ends in the parent), so a larger offset would move in jsdom alone.
  it('a range with one end inside a chunk and one between chunks: the chunk holding an end keeps its element, and so does every chunk before the article end but the one right before it', () => {
    for (const backward of [false, true]) {
      const ctx = backward ? 'backward: (chunk 8, 0) → (article, 3)' : 'forward: (chunk 1, 0) → (article, 6)';
      const { pv, art } = dormantTop();
      const old = chunksOf(pv);
      if (backward) sel().setBaseAndExtent(old[8], 0, art, 3); else sel().setBaseAndExtent(old[1], 0, art, 6);
      const [anchor, focus]: [Point, Point] = backward ? [[old[8], 0], [art, 3]] : [[old[1], 0], [art, 6]];
      const w = watchBuilds();
      expect(build(pv, at(384)), ctx).toBe(backward ? '0:kept 1:kept 2:fresh' : '0:kept 1:kept 2:kept');
      expect(build(pv, at(1152)), ctx).toBe(backward ? '3:fresh 4:fresh 5:fresh' : '3:kept 4:kept 5:fresh');
      expect(build(pv, at(1920)), ctx).toBe(backward ? '6:fresh 7:fresh 8:kept' : '6:fresh 7:fresh 8:fresh');
      expectEnds(anchor, focus, ctx);
      expect(sel().isCollapsed, ctx).toBe(false);
      expect(w.calls(), ctx).toEqual([]);
      expect(w.ends(), ctx).toBeGreaterThan(0);
      w.restore();
      sel().removeAllRanges();
    }
  });

  it('no end in a chunk or between chunks: a chunk built again gets a fresh element; the selection elsewhere in the preview is not touched', () => {
    const { pv } = setup();
    pv.applyStructure(structureFrom(prose(4000)));
    frame();
    scrollTo(pv, at(2000));                                      // chunks 6..9 built
    const a = wrapper(pv, 2001)!, b = wrapper(pv, 2002)!;        // in chunk 7
    sel().setBaseAndExtent(a, 0, b, 0);
    scrollTo(pv, at(300));                                       // chunks 0..2 live; 7 kept
    const c1 = chunksOf(pv)[1];
    scrollTo(pv, at(3000));                                      // chunks 0..2 given back; 7 kept
    expect(isDormant(c1)).toBe(true);
    expect(isDormant(chunksOf(pv)[7])).toBe(false);
    const w = watchBuilds();
    expect(build(pv, at(300))).toBe('0:fresh 1:fresh 2:fresh');
    expect(chunksOf(pv)[1].firstElementChild).toBe(wrapper(pv, 257));
    expectEnds([a, 0], [b, 0], 'after');
    expect(w.calls()).toEqual([]);
    expect(w.ends()).toBeGreaterThan(0);
  });

  // A range from (article, 0) to a point outside the article is not used here: jsdom's insertion steps shift the
  // boundary points of every range that has one end in the parent, whatever node the other end is in (Chromium and the
  // DOM standard shift only the ends in the parent), so in jsdom alone the walk would move it.
  it('a walk down and back that builds 20+ chunks: every one fresh with no selection, the selection outside the preview or at (article, 0); every one but the last kept with a caret after the last chunk', () => {
    const outside = document.createElement('p');
    outside.textContent = 'outside the preview';
    document.body.appendChild(outside);
    const t = outside.firstChild!;
    for (const where of ['no selection', 'a range outside the preview', 'a caret at (article, 0)', 'a caret at (article, 16), after the last chunk'] as const) {
      const { pv } = setup();
      pv.applyStructure(structureFrom(prose(4000)));
      frame();
      const art = article(pv);
      const ends: [Point, Point] | null = where === 'no selection' ? null
        : where === 'a range outside the preview' ? [[t, 2], [t, 9]]
          : where === 'a caret at (article, 0)' ? [[art, 0], [art, 0]] : [[art, 16], [art, 16]];
      if (ends) sel().setBaseAndExtent(ends[0][0], ends[0][1], ends[1][0], ends[1][1]); else sel().removeAllRanges();
      const w = watchBuilds();
      const seen = new Map<string, number>();
      const walk = (top: number): void => {
        for (const r of build(pv, top).split(' ').filter(Boolean)) {
          const [k, how] = r.split(':');
          const key = Number(k) === 15 ? `last ${how}` : how;
          seen.set(key, (seen.get(key) ?? 0) + 1);
        }
      };
      for (let top = 0; top <= at(3900); top += at(256)) walk(top);
      for (let top = at(3900); top >= 0; top -= at(256)) walk(top);
      const n = (k: string): number => seen.get(k) ?? 0;
      if (where === 'a caret at (article, 16), after the last chunk') {
        expect(n('kept'), where).toBeGreaterThanOrEqual(20);
        expect(n('fresh') + n('last kept'), where).toBe(0);   // only chunk 15, right before the end, is swapped
        expect(n('last fresh'), where).toBeGreaterThanOrEqual(1);
      } else {
        expect(n('fresh') + n('last fresh'), where).toBeGreaterThanOrEqual(20);
        expect(n('kept') + n('last kept'), where).toBe(0);
      }
      if (ends) expectEnds(ends[0], ends[1], `${where} after the walk`);
      else expect(sel().rangeCount, where).toBe(0);
      expect(w.calls(), where).toEqual([]);
      expect(w.ends(), where).toBeGreaterThan(0);
      w.restore();
    }
    sel().removeAllRanges();
    outside.remove();
  });
});

describe('the chunk of an in-preview edit session is never re-homed', () => {
  // A compact version of test/r3-ia-session.test.ts's Sim: the real segmenter / identity rule and renderer stand in
  // for the worker (full structures), a string array for CodeMirror.
  const mdk = createMarkdown(DEFAULT_RENDER_OPTIONS);
  function editable(nBlocks: number): { pv: PreviewApi; lines: string[]; source: PreviewSourceAccess; pump(): void; sessions: Array<AppEvents['previewEdit:session']> } {
    const lines: string[] = [];
    for (let i = 0; i < nBlocks; i++) lines.push(`第 ${i} 段 paragraph ${i}.`, '');
    let blocks: Block[] = [];
    let nextId = 1, version = 0;
    const requested = new Set<number>(), dirty = new Set<number>();
    const bus = createBus();
    const sessions: Array<AppEvents['previewEdit:session']> = [];
    bus.on('previewEdit:session', (e) => { sessions.push(e); });
    const source: PreviewSourceAccess = {
      read: (start, count) => lines.slice(start - 1, start - 1 + count).join('\n'),
      replace: (start, count, t) => { lines.splice(start - 1, count, ...t.split('\n')); resegment(); },
    };
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const pv = createPreview({ parent, bus, request: (ids) => { for (const id of ids) requested.add(id); }, viewport: () => {}, resync: () => {}, source });
    Object.defineProperty(pv.el, 'clientHeight', { value: 800, configurable: true });
    made.push(pv);
    function resegment(): void {
      const { N, dirty: d } = identify(lines, blocks, segmentAll(lines), () => nextId++);
      blocks = N;
      for (const id of d) dirty.add(id);
      version++;
      const arr = new Int32Array(N.length * BLOCK_STRIDE);
      N.forEach((b, i) => {
        arr[i * BLOCK_STRIDE + B_ID] = b.id; arr[i * BLOCK_STRIDE + B_START] = b.startLine;
        arr[i * BLOCK_STRIDE + B_LINES] = b.lineCount; arr[i * BLOCK_STRIDE + B_KIND] = b.kind;
      });
      const stats = { chars: 0, charsNoSpace: 0, cjk: 0, latinWords: 0, lines: lines.length, readingMinutes: 0 };
      pv.applyStructure({ type: 'structure', version, blocks: arr, changed: Int32Array.from(d), lineCount: lines.length, stats, outlineVersion: 1 });
    }
    function pump(): void {
      for (let f = 0; f < 3; f++) {
        const ids = new Set([...requested, ...dirty]);
        requested.clear(); dirty.clear();
        const items: HtmlItem[] = [];
        for (const b of blocks) {
          if (!ids.has(b.id)) continue;
          const r = mdk.renderBlock(blockSource(lines, b), { references: {} });
          items.push({ id: b.id, flags: r.flags, payload: r.html });
        }
        if (items.length > 0) pv.applyHtml({ type: 'html', version, batch: packHtml(items).batch });
        frame();
      }
    }
    resegment();
    pv.setPreviewEditable(true);
    frame();
    pump();
    return { pv, lines, source, pump, sessions };
  }
  const click = (t: Element): void => {
    for (const type of ['mousedown', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  };

  it('a structure change in the session\'s chunk, far from the window, leaves its element (and the session) in place', () => {
    const { pv, source, pump, sessions } = editable(1500);
    const blockAt = (index: number): HTMLElement => {
      const info = pv.blockAtLine(2 * index + 1);
      expect(info.index).toBe(index);
      return pv.elementOfBlock(info.id)!;
    };
    scrollTo(pv, pv.lineToScrollTop(2 * 600 + 1, 0));             // block 600: chunk 2
    pump();
    const w = blockAt(600);
    expect(w.classList.contains('is-pending')).toBe(false);
    click(w.querySelector('p')!);
    expect(pv.el.querySelector('.is-editing')).toBe(w);
    scrollTo(pv, 0);
    const c2 = chunksOf(pv)[2];
    expect(isDormant(c2)).toBe(false);
    expect(c2.contains(w)).toBe(true);
    // the editor splits block 650 (same chunk) while the preview reads the top; the session holds neither the focus
    // nor the selection here (stubbed), so only the edit-chunk rule keeps the chunk in place
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    const sel = vi.spyOn(document, 'getSelection').mockReturnValue(null);
    source.replace(2 * 650 + 1, 1, 'split A\n\nsplit B');
    expect(chunksOf(pv)[2]).toBe(c2);
    expect(c2.dataset.n).toBe('257');
    expect(pv.el.querySelector('.is-editing')).toBe(w);
    expect(sessions.some((e) => e && e.id === null)).toBe(false);
    // the session ends: the same kind of change now re-homes the chunk (the content stays)
    active.mockRestore(); sel.mockRestore();
    pv.endEditSession();
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    vi.spyOn(document, 'getSelection').mockReturnValue(null);
    source.replace(2 * 640 + 1, 1, 'split C\n\nsplit D');
    expect(chunksOf(pv)[2]).not.toBe(c2);
    expect(chunksOf(pv)[2].contains(w)).toBe(true);
  });

  it('a relayout keeps the session\'s chunk live and in place beyond the margin when it holds neither focus nor selection', () => {
    const { pv, pump, sessions } = editable(1500);
    const info = pv.blockAtLine(2 * 600 + 1);                     // block 600: chunk 2
    scrollTo(pv, pv.lineToScrollTop(2 * 600 + 1, 0));
    pump();
    const w = pv.elementOfBlock(info.id)!;
    click(w.querySelector('p')!);
    expect(pv.el.querySelector('.is-editing')).toBe(w);
    scrollTo(pv, 0);
    const c2 = chunksOf(pv)[2];
    expect(isDormant(c2)).toBe(false);
    expect(c2.contains(w)).toBe(true);
    expect(isDormant(chunksOf(pv)[3])).toBe(false);
    // focus and selection elsewhere (stubbed), e.g. in 设置: only the edit-chunk rule keeps the chunk
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    vi.spyOn(document, 'getSelection').mockReturnValue(null);
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(isDormant(chunksOf(pv)[3]), 'the relayout gave back the other far chunks').toBe(true);
    expect(chunksOf(pv)[2]).toBe(c2);
    expect(isDormant(c2)).toBe(false);
    expect(c2.contains(w)).toBe(true);
    expect(pv.el.querySelector('.is-editing')).toBe(w);
    expect(sessions.some((e) => e && e.id === null)).toBe(false);
  });

  it('the emptied block\'s chunk (the ghost\'s) is neither re-homed by a structure change nor given back by a relayout', () => {
    const { pv, pump, source } = editable(1500);
    scrollTo(pv, pv.lineToScrollTop(2 * 600 + 1, 0));
    pump();
    const w = pv.elementOfBlock(pv.blockAtLine(2 * 600 + 1).id)!;
    click(w.querySelector('p')!);
    expect(pv.el.querySelector('.is-editing')).toBe(w);
    for (const e of Array.from(w.querySelectorAll('p'))) e.textContent = '';
    w.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    frame();
    // the block left the structure (no edit chunk any more); its wrapper stays in chunk 2 as the emptied element (U9)
    const c2 = chunksOf(pv)[2];
    expect(w.isConnected).toBe(true);
    expect(c2.contains(w)).toBe(true);
    expect(pv.blockOfElement(w)).toBeNull();
    scrollTo(pv, 0);
    expect(chunksOf(pv)[2]).toBe(c2);
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    vi.spyOn(document, 'getSelection').mockReturnValue(null);
    // a structure change in chunk 2, far from the window: re-homing would move the ghost (and the caret in it)
    source.replace(2 * 640 + 1, 1, 'split C\n\nsplit D');
    expect(chunksOf(pv)[2]).toBe(c2);
    expect(w.parentElement).toBe(c2);
    expect(isDormant(chunksOf(pv)[3])).toBe(false);
    // a relayout gives back the live chunks beyond the margin, never the ghost's
    requestPreviewRelayout(pv);
    setType(pv, '20px', '2');
    frame();
    expect(isDormant(chunksOf(pv)[3]), 'the relayout gave back the other far chunks').toBe(true);
    expect(isDormant(chunksOf(pv)[2])).toBe(false);
    expect(w.isConnected).toBe(true);
    expect(w.parentElement).toBe(c2);
  });
});

describe('scrollSync.master() (CONTRACT §12.3)', () => {
  it('follows the last syncNow and the pane the user last scrolled or touched', () => {
    const scrollDOM = document.createElement('div');
    const editor = {
      view: { scrollDOM }, topVisible: () => ({ line: 1, fraction: 0 }), scrollToLine: vi.fn(), gotoLine: vi.fn(),
      hasFocus: () => true, onScroll: () => () => {},
    };
    const el = document.createElement('div');
    const preview = {
      el, lineToScrollTop: () => 0, scrollTopToLine: () => ({ line: 1, fraction: 0 }), topVisible: () => ({ line: 1, fraction: 0 }),
      blockAtLine: () => ({ index: 0, id: 1, startLine: 1, lineCount: 10, kind: 0 }), scrollToLine: vi.fn(),
      isLineVisible: () => true, onScroll: () => () => {},
    };
    const sync = createScrollSync(editor as unknown as EditorApi, preview as unknown as PreviewApi, createBus());
    expect(sync.master()).toBe('editor');
    sync.syncNow('preview');
    expect(sync.master()).toBe('preview');
    scrollDOM.dispatchEvent(new Event('wheel'));
    expect(sync.master()).toBe('editor');
    el.dispatchEvent(new Event('pointerdown'));
    expect(sync.master()).toBe('preview');
    scrollDOM.dispatchEvent(new Event('focusin'));
    expect(sync.master()).toBe('editor');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    expect(sync.master()).toBe('preview');
    sync.syncNow('editor');
    expect(sync.master()).toBe('editor');
    sync.dispose();
    el.dispatchEvent(new Event('wheel'));
    expect(sync.master(), 'no listener after dispose').toBe('editor');
  });
});
