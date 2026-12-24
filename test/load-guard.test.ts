// @vitest-environment jsdom
// CONTRACT §12.15: public/load-guard.js, run as index.html runs it, with a site that does not have every file. In a real browser:
// bench/verify/deploy-gap.mjs.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadGuard } from '../src/app/loadGuard';

const CODE = readFileSync('public/load-guard.js', 'utf8');
const SITE = 'https://site.test/';
const KEY = 'mdr.loadTries';

/** One load of the page: the guard runs, then the files index.html names are in the document. */
function load(o: { protocol?: string; storage?: 'blocked'; nav?: string; prerendering?: boolean; origin?: number; answers?: () => Promise<unknown> } = {}) {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  const listeners: Array<[EventTarget, string, EventListener, unknown]> = [];
  const on = (t: EventTarget) => (type: string, f: EventListener, c?: unknown): void => { listeners.push([t, type, f, c]); t.addEventListener(type, f, c as boolean); };
  const doc = new Proxy(document, {
    get(t, k) {
      if (k === 'currentScript') return { src: SITE + 'load-guard.js' };
      if (k === 'prerendering') return o.prerendering;
      if (k === 'addEventListener') return on(document);
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  const reload = vi.fn();
  const fetched: Array<[string, unknown]> = [];
  const win: { mdrGuard?: LoadGuard; stop: ReturnType<typeof vi.fn> } = { stop: vi.fn() };
  const args: Record<string, unknown> = {
    window: win,
    location: { protocol: o.protocol ?? 'https:', reload },
    document: doc,
    performance: { timeOrigin: o.origin ?? Date.now(), getEntriesByType: () => [{ type: o.nav ?? 'navigate' }] },
    fetch: (url: string, init: unknown) => { fetched.push([url, init]); return o.answers?.() ?? Promise.resolve({ blob: async () => null }); },
    addEventListener: on(window),
    removeEventListener: (type: string, f: EventListener, c?: unknown) => { window.removeEventListener(type, f, c as boolean); },
  };
  const body = o.storage === 'blocked' ? CODE.replaceAll('sessionStorage.', 'blocked().') : CODE;
  const blocked = (): never => { throw new DOMException('blocked', 'SecurityError'); };
  new Function(...Object.keys(args), 'sessionStorage', 'blocked', body)(...Object.values(args), sessionStorage, blocked);
  const add = (tag: string, props: Record<string, string>): HTMLElement => { const el = Object.assign(document.createElement(tag), props); document.head.append(el); return el; };
  const files = {
    script: add('script', { type: 'module', src: SITE + 'assets/index-A.js' }),
    preload: add('link', { rel: 'modulepreload', href: SITE + 'assets/dist-B.js' }),
    style: add('link', { rel: 'stylesheet', href: SITE + 'assets/index-C.css' }),
    theme: add('script', { src: SITE + 'theme-boot.js' }),
  };
  const box = (): HTMLElement | null => document.querySelector<HTMLElement>('body > [role="alert"], body > [role="status"]');
  return {
    ...files, reload, fetched, box,
    guard: () => win.mdrGuard!,
    stop: win.stop,
    /** The app runs from here on; `untouched`: nothing was typed or opened. */
    runs: (untouched: () => boolean) => { win.mdrGuard!.untouched = untouched; },
    fail: (el: EventTarget) => { el.dispatchEvent(new Event('error')); },
    /** The window's load event: every file has arrived or failed. The browser shows the page then. */
    loaded: () => { window.dispatchEvent(new Event('load')); window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false })); },
    press: () => { box()!.querySelector('button')!.click(); },
    close: () => { for (const [t, type, f, c] of listeners) t.removeEventListener(type, f, c as boolean); },
  };
}
let open: Array<{ close(): void }> = [];
const visit = (o?: Parameters<typeof load>[0]): ReturnType<typeof load> => { for (const p of open) p.close(); const p = load(o); open = [p]; return p; };
const OURS = ['assets/index-A.js', 'assets/dist-B.js', 'assets/index-C.css'].map((n) => SITE + n);
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
/** Its count stands at `n` tries. */
const tried = (n: number): void => sessionStorage.setItem(KEY, `${n} ${Date.now()}`);

describe('load-guard.js', () => {
  beforeEach(() => { vi.useFakeTimers(); sessionStorage.clear(); });
  afterEach(() => { for (const p of open) p.close(); open = []; vi.useRealTimers(); });

  it('a file that fails: asks for all of the page\'s files past the browser\'s cache, then loads the page anew, once', async () => {
    const p = visit();
    p.fail(p.script);
    p.fail(p.preload);
    p.loaded();
    expect(p.reload).not.toHaveBeenCalled();
    await pass(0);
    expect(p.fetched).toEqual(OURS.map((u) => [u, { cache: 'reload' }]));
    expect(p.reload).toHaveBeenCalledTimes(1);
    expect(p.box()).toBeNull();
  });

  it('waits until the files are there in full: the browser keeps no half ones', async () => {
    let done = (): void => {};
    const p = visit({ answers: async () => ({ blob: () => new Promise<void>((k) => { done = k; }) }) });
    p.fail(p.script);
    p.preload.remove();
    p.style.remove();
    p.loaded();
    await pass(10_000);
    expect(p.fetched).toHaveLength(1);
    expect(p.reload).not.toHaveBeenCalled();
    done();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('a stylesheet that counts as loaded but holds nothing has failed; one with rules has not', async () => {
    const good = visit();
    Object.defineProperty(good.style, 'sheet', { value: { cssRules: [{}] } });
    good.style.dispatchEvent(new Event('load'));
    good.loaded();
    await pass(60_000);
    expect(good.reload).not.toHaveBeenCalled();
    const p = visit();
    p.runs(() => true);                                    // (the app runs all the same)
    Object.defineProperty(p.style, 'sheet', { value: { cssRules: [] } });
    p.style.dispatchEvent(new Event('load'));
    p.loaded();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('leaves everything else alone: errors of the program, pictures, files that are not named by content', async () => {
    const p = visit();
    window.dispatchEvent(new ErrorEvent('error', { message: 'x is not a function' }));
    const img = Object.assign(document.createElement('img'), { src: SITE + 'assets/picture.png' });
    document.body.append(img);
    p.fail(img);
    p.fail(p.theme);
    p.loaded();
    await pass(60_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.fetched).toEqual([]);
  });

  it('is done when the page has loaded: a file that fails later never loads it anew', async () => {
    const p = visit();
    p.loaded();
    p.fail(p.script);
    p.fail(p.style);
    await pass(60_000);
    expect(p.reload).not.toHaveBeenCalled();
  });

  it('does nothing in the desktop app', async () => {
    const p = visit({ protocol: 'app:' });
    p.fail(p.script);
    p.loaded();
    await pass(60_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.guard()).toBeUndefined();
  });

  it('six tries with growing pauses, a word from the third on, then a message with a button', async () => {
    for (const [i, wait] of [0, 1000, 2000, 4000, 8000, 15_000].entries()) {
      const p = visit();
      p.fail(p.script);
      p.loaded();                                          // (the load event comes for a page without its script as well)
      if (wait) {
        await pass(wait - 1);
        expect(p.reload).not.toHaveBeenCalled();
      }
      expect(p.box()?.getAttribute('role') ?? null).toBe(i < 2 ? null : 'status');
      await pass(wait ? 1 : 0);
      expect(p.reload).toHaveBeenCalledTimes(1);
    }
    const p = visit();
    p.fail(p.script);
    p.loaded();
    await pass(300_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.box()?.getAttribute('role')).toBe('alert');
    expect(p.box()?.textContent).toBe('网页没有加载完整。可能刚好在更新，也可能是网络不稳定。请稍后再试。重新加载');
    p.press();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(KEY)).toBeNull();        // its tries begin anew
  });

  it('one count for the page and the app; only a page opened two minutes after the last try begins anew', async () => {
    const p = visit();
    p.fail(p.script);
    p.loaded();
    expect(sessionStorage.getItem(KEY)).toMatch(/^1 \d+$/);
    // The page's own files are there now, the preview's is not: the app's tries go on from there.
    expect([1, 2, 3, 4, 5, 6].map(() => p.guard().nextTry())).toEqual([1000, 2000, 4000, 8000, 15_000, -1]);
    const q = visit();
    q.loaded();
    expect(q.guard().nextTry()).toBe(-1);
    vi.setSystemTime(Date.now() + 120_000);
    expect(q.guard().nextTry()).toBe(-1);                  // however long it stands there, or a file takes to fail
    expect(visit().guard().nextTry()).toBe(0);
  });

  it('counts by one clock: when the page was opened may be off by minutes in the browser\'s other one', () => {
    for (const wait of [0, 1000, 2000, 4000, 8000, 15_000, -1]) expect(visit({ origin: Date.now() + 180_000 }).guard().nextTry()).toBe(wait);
  });

  it('without storage: one try, and the message on a page that was reloaded', async () => {
    let p = visit({ storage: 'blocked' });
    p.fail(p.script);
    p.loaded();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
    await pass(300_000);                                   // nothing came of it: that was the one try
    expect(p.reload).toHaveBeenCalledTimes(1);
    expect(p.box()?.getAttribute('role')).toBe('alert');
    p = visit({ storage: 'blocked', nav: 'reload' });
    p.fail(p.script);
    p.loaded();
    await pass(60_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.box()?.getAttribute('role')).toBe('alert');
  });

  it('a site that fails, or does not answer at all, does not hold the page for more than half a minute, nor without a word', async () => {
    let p = visit({ answers: () => Promise.reject(new TypeError('offline')) });
    p.fail(p.script);
    p.loaded();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
    p = visit({ answers: () => new Promise(() => {}) });
    p.fail(p.script);
    p.loaded();
    await pass(2_499);
    expect(p.box()).toBeNull();
    await pass(1);
    expect(p.box()?.getAttribute('role')).toBe('status');
    await pass(27_499);
    expect(p.reload).not.toHaveBeenCalled();
    await pass(1);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('a loading that was broken off (Stop, or in Safari setting out for another page) is not taken up again at once', async () => {
    const p = visit();
    p.fail(p.script);                                      // (no load event follows)
    await pass(29_999);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.box()?.getAttribute('role')).toBe('status');
    p.press();                                             // by hand: now
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('does not fetch back a visitor who is on the way to another page; still here after half a minute, it goes on', async () => {
    const p = visit();
    p.fail(p.script);
    p.loaded();
    window.dispatchEvent(new Event('beforeunload'));
    await pass(29_999);
    expect(p.reload).not.toHaveBeenCalled();
    await pass(1 + 1000);                                  // the second try has a pause of 1 s
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('back from another page: tries at once, also when it had given up', async () => {
    for (const n of [0, 6]) {
      tried(n);
      const p = visit();
      p.fail(p.script);
      p.loaded();
      window.dispatchEvent(new Event('beforeunload'));
      await pass(10);
      expect(p.reload).not.toHaveBeenCalled();
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      expect(p.box()?.getAttribute('role')).toBe('status');
      await pass(0);
      expect(p.reload).toHaveBeenCalledTimes(1);
    }
    const p = visit();                                     // one that has all of its files
    p.loaded();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await pass(60_000);
    expect(p.fetched).toEqual([]);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.box()).toBeNull();
  });

  it('its own loading anew comes to nothing (no line, or stopped): the next try after half a minute', async () => {
    const p = visit();
    p.fail(p.script);
    p.loaded();
    await pass(0);
    window.dispatchEvent(new Event('beforeunload'));       // (fires for that as well)
    window.dispatchEvent(new Event('pointerdown'));        // nothing to lose on a blank page
    await pass(29_999);
    expect(p.reload).toHaveBeenCalledTimes(1);
    expect(p.stop).not.toHaveBeenCalled();
    await pass(1);
    expect(p.stop).toHaveBeenCalledTimes(1);
    await pass(1000);
    expect(p.reload).toHaveBeenCalledTimes(2);
  });

  it('the button works at any time, and again', async () => {
    const p = visit({ answers: () => Promise.reject(new TypeError('offline')) });
    p.fail(p.script);
    p.loaded();
    await pass(2_500);
    window.dispatchEvent(new Event('beforeunload'));
    p.reload.mockClear();
    p.press();
    expect(p.box()?.textContent).toBe('正在重新加载…重新加载');
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
    p.press();                                             // (out of use for a moment)
    await pass(4_999);
    expect(p.reload).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(p.box()?.textContent).toContain('网页没有加载完整');
    p.press();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(2);
  });

  it('the app runs without its style: loaded anew while nothing was typed or opened; after that it stays and says what to do', async () => {
    const p = visit();
    let untouched = true;
    p.runs(() => untouched);
    p.fail(p.style);
    p.loaded();
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
    tried(3);
    const q = visit();
    untouched = true;
    q.fail(q.style);
    await pass(10);                                        // (the app comes up a moment later, behind the box)
    q.runs(() => untouched);
    q.loaded();
    await pass(3_989);
    expect(q.box()?.getAttribute('role')).toBe('status');
    expect(q.box()?.style.bottom).toBe('24px');            // not over the middle of the text
    untouched = false;
    await pass(300_000);
    expect(q.reload).not.toHaveBeenCalled();
    expect(q.box()?.getAttribute('role')).toBe('alert');
    expect(q.box()?.textContent).toContain('请保存后重新加载');
    q.press();
    await pass(0);
    expect(q.reload).toHaveBeenCalledTimes(1);             // by hand all the same (the app asks first)
  });

  it('what is begun while the new page is on its way keeps this one', async () => {
    for (const begun of ['keydown', 'beforeinput', 'paste', 'pointerdown', 'drop']) {
      sessionStorage.clear();
      const p = visit();
      let untouched = true;
      p.runs(() => untouched);
      p.fail(p.style);
      p.loaded();
      await pass(0);
      expect(p.reload, begun).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('beforeunload'));     // (fires for that as well)
      window.dispatchEvent(new Event(begun));
      expect(p.stop, begun).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('keydown'));          // (it listens no more)
      expect(p.stop, begun).toHaveBeenCalledTimes(1);
      untouched = begun === 'pointerdown';                 // a mere click: the next try comes, after its pause
      await pass(1000);
      expect(p.reload, begun).toHaveBeenCalledTimes(untouched ? 2 : 1);
      await pass(300_000);
      expect(p.reload.mock.calls.length > 2, begun).toBe(untouched);
    }
  });

  it('the same for the app, which is told when the page stays', async () => {
    const p = visit();
    p.runs(() => true);
    p.loaded();
    const stay = vi.fn();
    p.guard().reload(stay);
    expect(p.reload).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('keydown'));
    expect(p.stop).toHaveBeenCalledTimes(1);
    expect(stay).toHaveBeenCalledTimes(1);
    p.guard().reload(stay);
    await pass(30_000);
    expect(p.stop).toHaveBeenCalledTimes(2);
    expect(stay).toHaveBeenCalledTimes(2);
    // On the way to another page.
    window.dispatchEvent(new Event('beforeunload'));
    p.guard().reload(stay);
    await pass(29_999);
    expect(p.reload).toHaveBeenCalledTimes(2);
    expect(stay).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(stay).toHaveBeenCalledTimes(3);
    expect(p.reload).toHaveBeenCalledTimes(2);
  });

  it('a preload that failed although the app runs with its style: nothing is missing', async () => {
    // Safari asks again for a module whose preload has failed.
    tried(3);
    const p = visit();
    p.fail(p.preload);
    await pass(0);
    expect(p.box()).not.toBeNull();
    p.runs(() => false);
    p.loaded();
    await pass(300_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.box()).toBeNull();
    // One that the running app adds itself, before the page's load event.
    const q = visit();
    q.runs(() => true);
    q.fail(q.preload);
    await pass(300_000);
    expect(q.reload).not.toHaveBeenCalled();
    expect(q.fetched).toEqual([]);
    expect(q.box()).toBeNull();
  });

  it('a page that Chrome prepares before it is opened: no try until it is', async () => {
    const p = visit({ prerendering: true });
    p.fail(p.script);
    p.loaded();
    await pass(300_000);
    expect(p.reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    document.dispatchEvent(new Event('prerenderingchange'));
    await pass(0);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('index.html loads it before everything else', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(/<script[^>]*src="([^"]+)"/.exec(html)![1]).toBe('/load-guard.js');
    expect(html.indexOf('<link')).toBe(-1);
  });
});
