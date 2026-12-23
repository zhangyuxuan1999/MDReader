// @vitest-environment jsdom
// test/preview-copy.test.ts — CONTRACT §12.14: a copy from the preview holds the whole selection, also where it reaches
// blocks the preview has not mounted. First createPreview with the events a browser sends (these fail on 0.3.2), then
// wholeCopy.ts with a host of its own. jsdom has no execCommand and no clipboard: both are stand-ins here; the real ones
// are in bench/verify/preview-copy.mjs (Chromium).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview } from '../src/preview/createPreview';
import { createBus } from '../src/shared/bus';
import { BlockKind, type PreviewApi, type PreviewSourceAccess } from '../src/shared/types';
import { attachShownEnds, attachWholeCopy, COPY_BLOCKS_MAX, COPY_NOTE_EVENT, type CopyNote, type WholeCopyHost } from '../src/preview/wholeCopy';
import { htmlMsg, structureFrom } from './fixtures/fakeWorker';

const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] as const;
const frames = (n: number): void => { for (let i = 0; i < n; i++) vi.advanceTimersByTime(17); };

/** What the page's second copy found selected (its text), and what it answers. */
let copies: string[] = [];
let allowed = true;
/** Runs while the browser copies. */
let during: () => void = () => { /* – */ };
let undo: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: [...FAKED] });
  const base = Date.now();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - base);
  vi.stubGlobal('ResizeObserver', class { observe(): void { /* no layout */ } unobserve(): void { /* – */ } disconnect(): void { /* – */ } });
  copies = [];
  allowed = true;
  during = () => { /* – */ };
  document.execCommand = vi.fn((c: string) => {
    if (c !== 'copy' || !allowed) return false;
    const e = copy();   // the browser sends the event of this copy too
    expect(e.defaultPrevented).toBe(false);
    copies.push(document.getSelection()!.toString());
    during();
    return true;
  });
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  delete (document as { execCommand?: unknown }).execCommand;
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
});

type Copy = Event & { data: Record<string, string> };
/** ⌘C, as far as the page sees it: the event, with a clipboard to write to. */
function copy(type: 'copy' | 'cut' = 'copy', at: EventTarget = document.body): Copy {
  const data: Record<string, string> = {};
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { data, clipboardData: { setData: (k: string, v: string) => { data[k] = v; } } });
  at.dispatchEvent(e);
  return e as unknown as Copy;
}
function select(a: Node, ao: number, f: Node, fo: number): void {
  document.getSelection()!.setBaseAndExtent(a, ao, f, fo);
  document.dispatchEvent(new Event('selectionchange'));
}

// ------------------------------------------------------------------------------------------------ in the preview
describe('createPreview: blocks that are not mounted', () => {
  const N = 1200;
  const lines = Array.from({ length: N }, (_, i) => `block ${i + 1}`);
  const source: PreviewSourceAccess = { read: (from, count) => lines.slice(from - 1, from - 1 + count).join('\n'), replace: () => { /* read only here */ } };
  let pv: PreviewApi;
  let asked: number[];
  let notes: string[];
  /** The worker's answer for `ids` (all that were asked for). */
  const answer = (version = 1): void => {
    const ids = asked.splice(0);
    if (ids.length > 0) pv.applyHtml(htmlMsg(ids.map((id) => ({ id, flags: 0, payload: `<p data-l="0">block ${id}</p>` })), version));
  };
  const settle = (n = 10): void => { for (let i = 0; i < n; i++) { answer(); frames(1); } };
  const wrapper = (id: number): HTMLElement | null => pv.el.querySelector<HTMLElement>(`.md-block[data-id="${id}"]`);
  const shows = (id: number): boolean => !!wrapper(id)?.querySelector('p');
  const text = (id: number): Text => wrapper(id)!.querySelector('p')!.firstChild as Text;
  const shown = (): number => pv.el.querySelectorAll('.md-block p').length;
  function scrollTo(line: number): void {
    pv.el.scrollTop = pv.lineToScrollTop(line, 0);
    pv.el.dispatchEvent(new Event('scroll'));
    settle();
  }
  beforeEach(() => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    asked = [];
    notes = [];
    parent.addEventListener('mdr:copy-note', (e) => notes.push((e as CustomEvent<string>).detail));
    pv = createPreview({ parent, bus: createBus(), request: (ids) => { asked.push(...ids); }, viewport: vi.fn(), resync: vi.fn(), source });
    Object.defineProperty(pv.el, 'clientHeight', { value: 800, configurable: true });
    undo.push(() => pv.dispose());
    pv.applyStructure(structureFrom(lines.map((_, i): [number, number, BlockKind] => [i + 1, 1, BlockKind.Prose]), 1));
    settle();
  });

  it('a click, a far scroll, Shift-click, copy: the source at once, then the copy with the middle mounted', () => {
    select(text(2), 0, text(2), 0);
    scrollTo(900);
    expect(shows(500)).toBe(false);
    select(text(2), 6, text(905), 9);
    const e = copy();
    expect(e.data['text/plain']).toBe(lines.slice(1, 905).join('\n'));
    expect(e.defaultPrevented).toBe(true);
    expect(copies).toEqual([]);
    settle(20);
    expect(copies).toHaveLength(1);
    expect(copies[0].match(/block \d+/g)).toEqual(lines.slice(2, 905));   // "2" alone from the first: the selection starts inside it
    expect(copies[0].startsWith('2')).toBe(true);
    expect(notes).toEqual(['wait', 'over']);
  });

  it('select all: the whole article, and only it; the selection is the page\'s again afterwards', () => {
    const toast = document.createElement('div');
    toast.textContent = 'a toast';
    document.body.append(toast);
    scrollTo(600);
    select(document.body, 0, document.body, document.body.childNodes.length);
    expect(copy().data['text/plain']).toBe(lines.join('\n'));
    settle(20);
    expect(copies.map((t) => t.match(/block \d+/g)?.length)).toEqual([N]);
    expect(copies[0]).not.toContain('toast');
    const s = document.getSelection()!;
    expect([s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset]).toEqual([document.body, 0, document.body, document.body.childNodes.length]);
  });

  it('the blocks are given back afterwards, without a scroll', () => {
    const before = shown();
    select(document.body, 0, document.body, document.body.childNodes.length);
    copy();
    settle(20);
    expect(copies).toHaveLength(1);
    vi.advanceTimersByTime(10_000);
    expect(shown()).toBeLessThan(before + 700);   // 20 screens (EVICT_SCREENS) may stay: about 570 of these lines
    expect(shows(1190)).toBe(false);
  });

  it('while they are being mounted a scroll gives none of them back', () => {
    select(text(1), 0, text(1), 0);
    scrollTo(1150);
    select(text(1), 0, text(1151), 3);
    copy();
    frames(2);
    const late = asked.pop()!;   // one answer is still to come
    settle();
    expect([100, 300, 500].every(shows)).toBe(true);
    scrollTo(1100);
    vi.advanceTimersByTime(3000);   // time for the eviction passes
    expect([100, 300, 500].every(shows)).toBe(true);
    expect(copies).toEqual([]);
    asked.push(late);
    settle();
    expect(copies.map((t) => t.match(/block \d+/g)?.length)).toEqual([1150]);
  });

  it('a change of the document ends the wait: the source stays, nothing is copied later', () => {
    select(document.body, 0, document.body, document.body.childNodes.length);
    copy();
    frames(3);   // asked for, not answered yet
    pv.applyStructure(structureFrom(lines.slice(0, 1100).map((_, i): [number, number, BlockKind] => [i + 1, 1, BlockKind.Prose]), 2));
    expect(notes).toEqual(['wait', 'source']);
    settle(20);
    expect(copies).toEqual([]);
  });

  it('control: a selection whose blocks are all there is left to the browser', () => {
    select(text(2), 1, text(9), 2);
    const e = copy();
    expect([e.defaultPrevented, e.data, notes]).toEqual([false, {}, []]);
    settle();
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  // Chromium takes an end that lies in a chunk it skips for the nearest text it has laid out: see wholeCopy.ts.
  it('the chunks that hold the two ends stay laid out, however far the view goes', () => {
    const held = (): string[] => Array.from(pv.el.querySelectorAll('.holds-end'), (c) => c.querySelector<HTMLElement>('.md-block')!.dataset.id!);
    select(text(3), 1, text(5), 2);
    expect(held()).toEqual(['1']);
    scrollTo(900);
    expect(held()).toEqual(['1']);
    select(text(3), 1, text(905), 4);
    expect(held()).toEqual(['1', '769']);
    scrollTo(400);
    expect(held()).toEqual(['1', '769']);
    expect([text(3).data, text(905).data]).toEqual(['block 3', 'block 905']);
    select(text(400), 0, text(400), 0);
    expect(held()).toEqual(['257']);
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    expect(held()).toEqual([]);
  });

  it('everything mounted is laid out while the browser copies, where an end needs it; a scroll that is running goes on', () => {
    const article = pv.el.querySelector<HTMLElement>('.mdr-preview__body')!;
    const copying = (): boolean => article.classList.contains('is-copying');
    // The browser's own copy. Ends in the text are laid out as they are (holds-end): nothing else is, not even for the
    // copy. In a document with a giant code block that took up to 0.7 s, and the reading place with it.
    document.getSelection()!.setBaseAndExtent(text(2), 1, text(9), 2);   // copied before the browser tells of the selection
    copy();
    expect(copying()).toBe(false);
    expect(text(9).parentElement!.closest('.md-chunk')!.classList.contains('holds-end')).toBe(true);
    // An end on the article itself: from the event until after the copy.
    select(article, 0, text(9), 2);
    copy();
    expect(copying()).toBe(true);
    frames(1);
    expect(copying()).toBe(false);
    // The page's second copy. The browser must not scroll the pane: neither because the parts above the view take their
    // real heights, nor because the article gets lower. The pane's place is not written, which would end a scroll of the
    // reader's that is still running.
    scrollTo(1150);
    const top = pv.el.scrollTop;
    const seen: unknown[] = [];
    during = () => { seen.push(copying(), article.style.minHeight !== '', pv.el.style.overflowAnchor); pv.el.scrollTop = top + 120; };
    select(document.body, 0, document.body, document.body.childNodes.length);
    copy();
    expect(copying()).toBe(false);   // not while the blocks are being mounted
    settle(20);
    expect(seen).toEqual([true, true, 'none']);
    expect([copying(), article.style.minHeight, pv.el.style.overflowAnchor, pv.el.scrollTop]).toEqual([false, '', '', top + 120]);
  });

  it('control: a hidden preview has no say', () => {
    pv.setVisible(false);
    select(document.body, 0, document.body, document.body.childNodes.length);
    expect(copy().defaultPrevented).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the module
describe('attachShownEnds', () => {
  it('marks the chunk and the piece of a giant block that hold an end, and nothing outside the article', () => {
    document.body.innerHTML = '<p id="out">out</p><div id="body"><div class="md-chunk" id="c1"><section class="md-block"><p id="a">a</p></section></div>'
      + '<div class="md-chunk" id="c2"><section class="md-block"><pre class="md-plain"><div class="md-plain__piece" id="p1">b</div><div class="md-plain__piece" id="p2">c</div></pre></section></div></div>';
    const $ = (id: string): HTMLElement => document.getElementById(id)!;
    const marked = (): string[] => Array.from(document.querySelectorAll('.holds-end'), (e) => e.id);
    const ends = attachShownEnds($('body'));
    select($('a').firstChild!, 0, $('p2').firstChild!, 1);
    expect(marked()).toEqual(['c1', 'c2', 'p2']);
    select($('out').firstChild!, 0, $('p1').firstChild!, 1);
    expect(marked()).toEqual(['c2', 'p1']);
    select($('c1'), 0, $('c1'), 0);   // on the chunk itself
    expect(marked()).toEqual(['c1']);
    select($('out').firstChild!, 0, $('out').firstChild!, 1);
    expect(marked()).toEqual([]);
    document.getSelection()!.setBaseAndExtent($('a').firstChild!, 0, $('p2').firstChild!, 1);   // the event is still to come
    ends.mark();
    expect(marked()).toEqual(['c1', 'c2', 'p2']);
    select($('out').firstChild!, 0, $('out').firstChild!, 1);
    ends.detach();
    select($('a').firstChild!, 0, $('a').firstChild!, 1);
    expect(marked()).toEqual([]);
  });
});

describe('attachWholeCopy', () => {
  /** Five paragraphs; `there` says whether they are all mounted. */
  function make(over: Partial<WholeCopyHost> = {}): { host: WholeCopyHost; p: Text[]; notes: CopyNote[]; arrive: (ok?: boolean) => void; state: { there: boolean } } {
    const el = document.createElement('div');
    const body = document.createElement('article');
    body.innerHTML = '<p>one</p><p>two</p><p>three</p><p>four</p><p>five</p>';
    el.append(body);
    document.body.append('before ', el, ' after');
    const state = { there: false };
    let done: ((ok: boolean) => void) | null = null;
    const host: WholeCopyHost = {
      el, body, markEnds: vi.fn(), shown: () => true, blocksIn: () => ({ from: 1, to: 3 }), complete: () => state.there, source: (a, b) => `source ${a}-${b}`,
      hold: vi.fn((_a, _b, d) => { done = d; }), release: vi.fn(), ...over,
    };
    const notes: CopyNote[] = [];
    el.addEventListener(COPY_NOTE_EVENT, (e) => notes.push((e as CustomEvent<CopyNote>).detail));
    undo.push(attachWholeCopy(host));
    return { host, p: Array.from(body.children, (x) => x.firstChild as Text), notes, state, arrive: (ok = true) => { const d = done; done = null; if (ok) state.there = true; d?.(ok); } };
  }

  // A frame drawn with every part laid out gives the parts never shown their real heights for good: the text on screen
  // moved by up to 290 000 px when one word was copied.
  it('everything is laid out until the browser has copied, and never in a frame that is drawn', () => {
    for (const first of ['frame', 'timer'] as const) {
      const m = make();
      m.state.there = true;
      const on = (): boolean => m.host.body.classList.contains('is-copying');
      select(m.p[0], 0, m.p[4], 4);
      const queued: Record<'frame' | 'timer', Array<() => void>> = { frame: [], timer: [] };
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => queued.frame.push(() => f(0)));
      const later = vi.spyOn(window, 'setTimeout').mockImplementation(((f: () => void) => queued.timer.push(f)) as never);
      expect(copy().defaultPrevented, first).toBe(false);
      raf.mockRestore();
      later.mockRestore();
      expect(on(), first).toBe(true);
      expect([queued.frame.length, queued.timer.length], first).toEqual([1, 1]);
      queued[first][0]();
      expect(on(), first).toBe(false);
      undo.pop()!();
    }
  });

  it('⌘A: narrowed to the article for the browser\'s copy and put back after it, unless a click came first', () => {
    const page = (): void => select(document.body, 0, document.body, document.body.childNodes.length);
    const ends = (): unknown[] => { const s = document.getSelection()!; return [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset]; };
    const m = make();
    m.state.there = true;
    page();
    const was = ends();
    copy();
    expect(document.getSelection()!.toString()).toBe('onetwothreefourfive');
    vi.advanceTimersByTime(20);
    expect(ends()).toEqual(was);
    // The browser handles a click that was waiting while it copied before any timer or frame.
    copy();
    select(m.p[1], 2, m.p[1], 2);
    vi.advanceTimersByTime(20);
    expect(ends()).toEqual([m.p[1], 2, m.p[1], 2]);
    // An end that is no longer there: nothing to put back, and the copy ends all the same.
    const outside = document.body.firstChild as Text;
    select(outside, 5, m.p[4], 4);
    copy();
    outside.data = '';
    expect(() => vi.advanceTimersByTime(20)).not.toThrow();
    expect(m.host.body.classList.contains('is-copying')).toBe(false);
  });

  it('a copy in a text field is the field\'s own, also where the page keeps its selection meanwhile (Firefox)', () => {
    const m = make();
    const fields = ['input', 'textarea'].map((tag) => document.body.appendChild(document.createElement(tag)));
    select(m.p[1], 0, m.p[3], 4);
    for (const f of fields) {
      const e = copy('copy', f);
      expect([e.defaultPrevented, e.data]).toEqual([false, {}]);
    }
    expect(m.host.hold).not.toHaveBeenCalled();
    expect(m.notes).toEqual([]);
    expect(copy().data).toEqual({ 'text/plain': 'source 1-3' });   // control: the same selection, copied from the page
  });

  it('waits for the blocks, copies, lets them go', () => {
    const m = make();
    select(m.p[1], 0, m.p[3], 4);
    expect(copy().data).toEqual({ 'text/plain': 'source 1-3' });
    expect(m.host.hold).toHaveBeenCalledWith(1, 3, expect.any(Function));
    expect(m.host.release).not.toHaveBeenCalled();
    m.arrive();
    expect(copies).toEqual(['twothreefour']);
    expect(m.host.release).toHaveBeenCalledTimes(1);
    expect(m.notes).toEqual(['wait', 'over']);
  });

  it('too many blocks: the source only', () => {
    const m = make({ blocksIn: () => ({ from: 0, to: COPY_BLOCKS_MAX }) });
    select(m.p[0], 0, m.p[4], 4);
    expect(copy().data['text/plain']).toBe(`source 0-${COPY_BLOCKS_MAX}`);
    expect(m.host.hold).not.toHaveBeenCalled();
    expect(m.notes).toEqual(['source']);
    undo.pop()!();
    const most = make({ blocksIn: () => ({ from: 1, to: COPY_BLOCKS_MAX }) });
    select(most.p[0], 0, most.p[4], 4);
    copy();
    expect(most.host.hold).toHaveBeenCalledTimes(1);
  });

  it('another selection by then: no second copy, and the toast says what was copied', () => {
    const m = make();
    select(m.p[1], 0, m.p[3], 4);
    copy();
    select(m.p[0], 0, m.p[0], 1);
    m.arrive();
    expect([copies, m.notes]).toEqual([[], ['wait', 'source']]);
    expect(m.host.release).toHaveBeenCalledTimes(1);
  });

  it('a block rendered anew by then, the selection put back in it: copied all the same', () => {
    const m = make();
    const block = (id: number, text: string): string => `<section class="md-block" data-id="${id}"><p>${text}</p></section>`;
    m.host.body.innerHTML = block(7, 'one <b>two</b>') + block(8, 'three');
    const again = (id: number, text: string): Text => {
      m.host.body.querySelector(`[data-id="${id}"]`)!.innerHTML = `<p>${text}</p>`;
      return m.host.body.querySelector(`[data-id="${id}"] p`)!.lastChild as Text;
    };
    const last = (): Text => m.host.body.querySelector('[data-id="8"] p')!.firstChild as Text;
    select(m.host.body.querySelector('b')!.firstChild!, 1, last(), 3);
    copy();
    select(again(7, 'one two'), 5, last(), 3);   // other nodes, the same place
    m.arrive();
    expect([copies, m.notes]).toEqual([['wothr'], ['wait', 'over']]);
    m.state.there = false;
    copy();
    select(again(7, 'one two'), 4, last(), 3);   // one character further
    m.arrive();
    expect([copies, m.notes]).toEqual([['wothr'], ['wait', 'over', 'wait', 'source']]);
  });

  it('the blocks never come: given up after 10 s', () => {
    const m = make();
    select(m.p[1], 0, m.p[3], 4);
    copy();
    vi.advanceTimersByTime(9_900);
    expect(m.notes).toEqual(['wait']);
    vi.advanceTimersByTime(200);
    expect([copies, m.notes]).toEqual([[], ['wait', 'source']]);
  });

  it('the window left meanwhile: copied within 1.5 s, not later (another app may have copied something)', () => {
    for (const [ms, want] of [[1000, 1], [2000, 0]] as const) {
      const m = make();
      select(m.p[1], 0, m.p[3], 4);
      copy();
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(ms);
      m.arrive();
      expect([ms, copies.splice(0).length]).toEqual([ms, want]);
      undo.pop()!();
    }
    const stayed = make();
    select(stayed.p[1], 0, stayed.p[3], 4);
    copy();
    vi.advanceTimersByTime(4000);
    stayed.arrive();
    expect(copies).toHaveLength(1);
  });

  it('a newer copy or cut, wherever it is made, is not replaced', () => {
    for (const type of ['copy', 'cut'] as const) {
      const m = make();
      const field = document.createElement('input');
      field.addEventListener(type, (e) => e.stopPropagation());
      document.body.append(field);
      select(m.p[1], 0, m.p[3], 4);
      copy();
      copy(type, field);
      m.arrive();
      expect([type, copies, m.notes]).toEqual([type, [], ['wait', 'over']]);
      expect(m.host.release).toHaveBeenCalledTimes(1);
      undo.pop()!();
    }
  });

  it('the browser refuses the second copy: the blocks stay for another one, which is the browser\'s own', () => {
    const m = make();
    allowed = false;
    select(m.p[1], 0, m.p[3], 4);
    copy();
    m.arrive();
    expect(m.notes).toEqual(['wait', 'again']);
    expect(m.host.release).not.toHaveBeenCalled();
    const e = copy();
    expect([e.defaultPrevented, e.data]).toEqual([false, {}]);
    vi.advanceTimersByTime(1);
    expect(m.host.release).toHaveBeenCalledTimes(1);
    expect(m.notes).toEqual(['wait', 'again']);
  });

  it('… and go when the selection does', () => {
    const m = make();
    allowed = false;
    select(m.p[1], 0, m.p[3], 4);
    copy();
    m.arrive();
    select(m.p[1], 0, m.p[3], 4);
    expect(m.host.release).not.toHaveBeenCalled();
    select(m.p[1], 0, m.p[1], 1);
    expect(m.host.release).toHaveBeenCalledTimes(1);
  });

  it('all there, but the page selected: only the article while the browser copies, then the page again', () => {
    const m = make();
    m.state.there = true;
    select(document.body, 0, document.body, document.body.childNodes.length);
    const e = copy();
    expect([e.defaultPrevented, e.data]).toEqual([false, {}]);
    expect(document.getSelection()!.toString()).toBe('onetwothreefourfive');
    vi.advanceTimersByTime(1);
    expect(document.getSelection()!.toString()).toContain('before');
    expect(m.notes).toEqual([]);
  });

  it('leaves alone: a copy someone else took, no selection, no block in it, no source', () => {
    const m = make();
    const taken = (e: Event): void => { if (e.target === m.host.el) e.preventDefault(); };
    m.host.el.addEventListener('copy', taken);
    select(m.p[1], 0, m.p[3], 4);
    expect(copy('copy', m.host.el).data).toEqual({});
    select(m.p[1], 1, m.p[1], 1);
    expect(copy().defaultPrevented).toBe(false);
    undo.pop()!();
    for (const over of [{ blocksIn: () => null }, { source: () => null }, { shown: () => false }]) {
      const n = make(over);
      select(n.p[1], 0, n.p[3], 4);
      expect([copy().defaultPrevented, n.notes]).toEqual([false, []]);
      expect(n.host.hold).not.toHaveBeenCalled();
      undo.pop()!();
    }
  });
});
