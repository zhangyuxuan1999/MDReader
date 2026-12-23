// @vitest-environment jsdom
// test/scroll-keys.test.ts — CONTRACT §12.14 (m): the keys that scroll, in 预览. The browser does the scrolling (jsdom has
// none, bench/verify/limits-033.mjs checks it there); here is who has the focus when it decides what to scroll
// (src/app/scrollKeys.ts), and where End and Home leave the preview once the browser's own scroll is over (createPreview.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installScrollKeys } from '../src/app/scrollKeys';
import { createPreview } from '../src/preview/createPreview';
import { createToc } from '../src/preview/toc';
import { createBus } from '../src/shared/bus';
import type { BlockKind, PreviewApi } from '../src/shared/types';
import { structureFrom } from './fixtures/fakeWorker';

type RoCb = (entries: ResizeObserverEntry[]) => void;
/** The callbacks of the ResizeObservers made (the preview makes two: its blocks', then its own). */
let observers: RoCb[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  observers = [];
  vi.stubGlobal('ResizeObserver', class { constructor(cb: RoCb) { observers.push(cb); } observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** A key going down on what has the focus (on <body> when nothing has it), as the browser sends it. */
const down = (key: string, o: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o });
  document.activeElement!.dispatchEvent(e);
  return e;
};
const up = (key: string): void => { document.activeElement!.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true })); };

describe('installScrollKeys', () => {
  let pane: HTMLElement;
  let reads = true;
  let uninstall: () => void;
  beforeEach(() => {
    pane = document.body.appendChild(document.createElement('div'));
    pane.innerHTML = '<p>text</p><a href="#x">link</a>';
    reads = true;
    uninstall = installScrollKeys(pane, () => reads);
  });
  afterEach(() => uninstall());
  /** Has the pane the focus when the browser comes to scroll? */
  const lent = (key: string, o?: KeyboardEventInit): boolean => { down(key, o); const got = document.activeElement === pane; up(key); return got; };

  it('nothing has the focus: the pane has it while a key that scrolls is down, and nothing has it afterwards', () => {
    for (const key of ['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' ']) {
      expect(document.activeElement).toBe(document.body);
      const e = down(key);
      expect(document.activeElement, key).toBe(pane);
      expect(e.defaultPrevented, `${key}: the browser scrolls`).toBe(false);
      up(key);
      expect(document.activeElement, key).toBe(document.body);
      expect(pane.hasAttribute('tabindex'), 'a press in it focuses nothing, as before').toBe(false);
    }
    expect(lent(' ', { shiftKey: true }), '⇧空格, a page up').toBe(true);
    expect(lent('ArrowDown', { metaKey: true }), '⌘↓').toBe(true);
  });

  it('held down it stays, however long; a key released under ⌘ (macOS sends no keyup) gives it back in half a second', () => {
    down('ArrowDown');
    for (let i = 0; i < 20; i++) { vi.advanceTimersByTime(80); down('ArrowDown', { repeat: true }); expect(document.activeElement).toBe(pane); }
    vi.advanceTimersByTime(499);
    expect(document.activeElement).toBe(pane);
    vi.advanceTimersByTime(1);
    expect(document.activeElement).toBe(document.body);
    expect(pane.hasAttribute('tabindex')).toBe(false);
  });

  it('not for another key, a key that extends the selection, one something else handled, one pressed elsewhere, or while the reader is not in 预览', () => {
    for (const key of ['a', 'Enter', 'Tab', 'Escape', 'ArrowLeft']) expect(lent(key), key).toBe(false);
    for (const key of ['ArrowDown', 'End', 'PageDown']) expect(lent(key, { shiftKey: true }), `⇧${key}`).toBe(false);
    const eat = (e: Event): void => e.preventDefault();
    window.addEventListener('keydown', eat, true);
    expect(lent('PageDown'), 'handled').toBe(false);
    window.removeEventListener('keydown', eat, true);
    const link = pane.querySelector('a')!;
    link.focus();
    down('PageDown');
    expect(document.activeElement, 'the browser scrolls what the link is in').toBe(link);
    link.blur();
    reads = false;
    expect(lent('PageDown'), 'another mode, or an overlay').toBe(false);
    reads = true;
    expect(lent('PageDown')).toBe(true);
    uninstall();
    expect(lent('PageDown'), 'uninstalled').toBe(false);
  });

  it('not after a press in the text: the browser scrolls that by itself, and Tab goes on from there, not from the top of the pane', () => {
    const press = (el: Element, ...types: string[]): void => {
      for (const type of types.length ? types : ['pointerdown', 'mousedown']) el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    };
    pane.innerHTML = '<div class="md-block"><p>text</p></div><div class="md-block"><ul><li><input type="checkbox"></li></ul></div>';
    const [text, list] = pane.querySelectorAll('.md-block');
    press(text.firstElementChild!);
    for (const key of ['ArrowDown', ' ', 'PageDown']) expect(lent(key), key).toBe(false);
    press(list.querySelector('input')!);
    list.innerHTML = '<ul><li><input type="checkbox" checked></li></ul>';   // (ticked: what is in the block is rendered anew)
    expect(lent('ArrowDown')).toBe(false);
    // the last press was elsewhere, or beside the text (its scrollbar), or what was pressed is gone with its document
    press(document.body);
    expect(lent('ArrowDown'), 'elsewhere').toBe(true);
    press(text);
    expect(lent('ArrowDown')).toBe(false);
    press(pane);
    expect(lent('ArrowDown'), 'the pane').toBe(true);
    press(text);
    press(document.body, 'pointerdown');   // (the divider of 分栏 prevents it, so no mousedown comes)
    expect(lent('ArrowDown'), 'the divider').toBe(true);
    press(text, 'pointerdown');   // (a finger that scrolls the text: the browser has nothing pressed)
    expect(lent('ArrowDown'), 'a finger').toBe(true);
    // or it is there, but not drawn: far from the view after 编辑, for which the pane was hidden
    press(text);
    const drawn = vi.fn(() => false);
    (text as HTMLElement).checkVisibility = drawn;
    expect(lent('ArrowDown'), 'not drawn').toBe(true);
    expect(drawn).toHaveBeenCalledWith({ contentVisibilityAuto: true });
    drawn.mockReturnValue(true);
    expect(lent('ArrowDown'), 'drawn').toBe(false);
    press(text);
    text.remove();
    expect(lent('ArrowDown'), 'gone').toBe(true);
  });

  it('what took the focus meanwhile keeps it', () => {
    const field = document.body.appendChild(document.createElement('input'));
    down('PageDown');
    field.focus();
    vi.advanceTimersByTime(600);
    expect(document.activeElement).toBe(field);
    expect(pane.hasAttribute('tabindex')).toBe(false);
  });
});

describe('End and Home in the preview', () => {
  const made: PreviewApi[] = [];
  afterEach(() => { for (const p of made.splice(0)) p.dispose(); });
  /** 100 one-line blocks at their estimated heights; the browser's own scroll to `at` is over. */
  const setup = (): { pv: PreviewApi; bottom(): number; browserAt(top: number): void; taller(id?: number): void } => {
    const pv = createPreview({ parent: document.body.appendChild(document.createElement('div')), bus: createBus(), request: vi.fn(), viewport: vi.fn(), resync: vi.fn() });
    made.push(pv);
    Object.defineProperty(pv.el, 'clientHeight', { value: 300, configurable: true });
    pv.applyStructure(structureFrom(Array.from({ length: 100 }, (_, i): [number, number, BlockKind?] => [i + 1, 1])));
    vi.advanceTimersByTime(50);
    const blocks = observers[observers.length - 2];
    return {
      pv,
      bottom: () => pv.lineToScrollTop(100, 1),
      browserAt(top) { pv.el.scrollTop = top; pv.el.dispatchEvent(new Event('scroll')); pv.el.dispatchEvent(new Event('scrollend')); },
      taller(id = 90) {
        const w = pv.el.querySelector<HTMLElement>(`.md-block[data-id="${id}"]`)!;
        blocks([{ target: w, borderBoxSize: [{ blockSize: 900, inlineSize: 600 }], contentRect: { height: 900, width: 600 } } as unknown as ResizeObserverEntry]);
      },
    };
  };

  it('once the browser\'s scroll is over the pane goes on to the document\'s end, and stays there while the blocks drawn turn out taller', () => {
    for (const end of [() => down('End'), () => down('ArrowDown', { metaKey: true })]) {
      const { pv, bottom, browserAt, taller } = setup();
      const estimated = bottom();
      end();
      expect(pv.el.scrollTop, 'the scroll itself is the browser\'s').toBe(0);
      vi.advanceTimersByTime(200);
      browserAt(1500);
      expect(pv.el.scrollTop).toBe(estimated);
      vi.advanceTimersByTime(50);
      taller();
      expect(bottom()).toBeGreaterThan(estimated + 800);
      expect(pv.el.scrollTop).toBe(bottom());
    }
  });

  it('… also when that takes more corrections than a jump gets', () => {
    const { pv, bottom, browserAt, taller } = setup();
    down('End');
    browserAt(1500);
    for (let id = 90; id < 98; id++) {
      vi.advanceTimersByTime(30);
      taller(id);
      pv.el.dispatchEvent(new Event('scrollend'));   // (of the correction itself)
    }
    expect(pv.el.scrollTop).toBe(bottom());
    expect(pv.el.scrollTop).toBeGreaterThan(8 * 850);
  });

  it('Home (⌘↑), pressed on the way down: the browser gives its scroll up where a block is drawn, the pane goes on to the start', () => {
    for (const home of [() => down('Home'), () => down('ArrowUp', { metaKey: true })]) {
      const { pv, browserAt } = setup();
      down('End');
      browserAt(1500);
      home();
      browserAt(900);
      expect(pv.el.scrollTop).toBe(0);
    }
  });

  it('a key pressed with the focus nowhere scrolls the pane although a jump, or End, is still being put right', () => {
    const jumps: Array<[string, (s: ReturnType<typeof setup>) => void]> = [
      ['a jump', ({ pv }) => pv.scrollToLine(95, 0)],
      ['End', ({ browserAt }) => { down('End'); browserAt(1500); }],
    ];
    for (const [what, jump] of jumps) for (const key of ['PageUp', 'ArrowUp', ' ']) {
      const s = setup();
      jump(s);
      vi.advanceTimersByTime(50);
      const e = down(key);
      expect(e.target, 'the pane itself does not hear it').toBe(document.body);
      s.pv.el.scrollTop = 1500;
      s.taller();
      expect(s.pv.el.scrollTop, `${key} after ${what}`).toBe(1500);
      s.pv.dispose();
    }
    const s = setup();
    s.pv.scrollToLine(95, 0);
    vi.advanceTimersByTime(50);
    const eat = (e: Event): void => e.preventDefault();
    window.addEventListener('keydown', eat, true);
    down('PageUp');   // (a key the app uses for something else: the jump, perhaps its own, stands)
    window.removeEventListener('keydown', eat, true);
    s.taller();
    expect(s.pv.el.scrollTop).toBe(s.pv.lineToScrollTop(95, 0));
  });

  it('a scroll that is not that key\'s ends where it ends', () => {
    const cases: Array<[string, (pv: PreviewApi) => void]> = [
      ['no key', () => {}],
      ['⇧End extends the selection', () => { down('End', { shiftKey: true }); }],
      ['⇧Home', () => { down('Home', { shiftKey: true }); }],
      ['↓', () => { down('ArrowDown'); }],
      ['another key after it', () => { down('End'); down('PageUp'); }],
      ['the wheel after it', (pv) => { down('End'); pv.el.dispatchEvent(new Event('wheel')); }],
      ['a press after it (the scrollbar)', (pv) => { down('End'); pv.el.dispatchEvent(new Event('pointerdown')); }],
      ['a jump after it (another file, an entry of the outline)', (pv) => { down('End'); pv.scrollToLine(1, 0); }],
      ['much later', () => { down('End'); vi.advanceTimersByTime(1600); }],
      ['one something else handled', () => { const eat = (e: Event): void => e.preventDefault(); window.addEventListener('keydown', eat, true); down('End'); window.removeEventListener('keydown', eat, true); }],
      ['pressed in the editor beside it', () => { const f = document.body.appendChild(document.createElement('textarea')); f.focus(); down('End'); f.blur(); }],
      ['pressed in a text being edited in the preview', (pv) => {
        const b = pv.el.querySelector<HTMLElement>('.md-block')!;
        Object.defineProperty(b, 'isContentEditable', { value: true });   // (jsdom has no such property)
        b.tabIndex = -1; b.focus(); down('End'); b.blur();
      }],
    ];
    for (const [what, act] of cases) {
      const { pv, browserAt } = setup();
      act(pv);
      browserAt(1500);
      expect(pv.el.scrollTop, what).toBe(1500);
      pv.dispose();
    }
  });

  it('the preview is gone: the key means nothing to it', () => {
    const { pv, browserAt } = setup();
    pv.dispose();
    down('End');
    browserAt(1500);
    expect(pv.el.scrollTop).toBe(1500);
  });
});

describe('an entry of the outline', () => {
  it('clicked, leaves the focus to nobody where nothing took it: the keys scroll the document; chosen with Return it keeps its place in the list', () => {
    const bus = createBus();
    const went: number[] = [];
    bus.on('nav:gotoLine', (e) => went.push(e.line));
    const parent = document.body.appendChild(document.createElement('aside'));
    const toc = createToc(parent, bus);
    toc.setOutline([1, 2, 3].map((n) => ({ level: 1 as const, text: `h${n}`, slug: `h${n}`, line: n * 10, blockId: n })));
    const a = parent.querySelectorAll<HTMLAnchorElement>('a.mdr-toc__item')[1];
    a.focus();
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect([went, document.activeElement]).toEqual([[20], document.body]);
    a.focus();
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    expect([went, document.activeElement]).toEqual([[20, 20], a]);
  });
});
