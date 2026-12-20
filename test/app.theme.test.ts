// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTheme, disposeTheme } from '../src/app/theme';
import { LS_THEME, type ThemeApi } from '../src/shared/types';

/** Every theme a test makes is disposed after it: each one listens to the window's 'storage' events. */
const made: ThemeApi[] = [];
const make = (): ThemeApi => {
  const t = createTheme();
  made.push(t);
  return t;
};
afterEach(() => {
  for (const t of made.splice(0)) disposeTheme(t);
});

/** Minimal MediaQueryList fake whose `matches` can be flipped by the test. */
function fakeMatchMedia(initialDark: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches: initialDark,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  window.matchMedia = vi.fn(() => mql as unknown as MediaQueryList);
  return {
    setDark(d: boolean) {
      mql.matches = d;
      for (const fn of listeners) fn();
    },
  };
}

describe('createTheme', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });

  it('defaults to system and follows prefers-color-scheme', () => {
    const mq = fakeMatchMedia(false);
    const theme = make();
    expect(theme.get()).toBe('system');
    expect(theme.resolved()).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    const fn = vi.fn();
    theme.onChange(fn);
    mq.setDark(true);
    expect(theme.resolved()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(fn).toHaveBeenCalledWith('dark');
  });

  it('explicit preference wins over the media query and is persisted', () => {
    const mq = fakeMatchMedia(true);
    const theme = make();
    const fn = vi.fn();
    theme.onChange(fn);
    theme.set('light');
    expect(theme.resolved()).toBe('light');
    expect(localStorage.getItem(LS_THEME)).toBe('light');
    expect(fn).toHaveBeenCalledWith('light');
    mq.setDark(false);
    mq.setDark(true);
    expect(fn).toHaveBeenCalledTimes(1); // media changes are ignored while explicit
    theme.set('system');
    expect(localStorage.getItem(LS_THEME)).toBeNull();
    expect(theme.resolved()).toBe('dark');
  });

  it('restores a persisted preference and ignores garbage', () => {
    fakeMatchMedia(false);
    localStorage.setItem(LS_THEME, 'dark');
    expect(make().resolved()).toBe('dark');
    localStorage.setItem(LS_THEME, 'purple');
    expect(make().get()).toBe('system');
  });

  it('does not notify when the resolved theme is unchanged', () => {
    fakeMatchMedia(true);
    const theme = make();
    const fn = vi.fn();
    theme.onChange(fn);
    theme.set('dark'); // system already resolved to dark
    expect(fn).not.toHaveBeenCalled();
  });
});

// CONTRACT §12.8: 设置 (or ⇧⌘L) in another tab of the same origin changes LS_THEME; this window follows.
describe('createTheme: another tab', () => {
  const realSet = Storage.prototype.setItem;
  const realRemove = Storage.prototype.removeItem;
  const realClear = Storage.prototype.clear;
  /** What a write in another tab looks like here: storage already changed, then a 'storage' event. */
  const otherTab = (key: string | null, value: string | null): void => {
    if (key === null) realClear.call(localStorage);
    else if (value === null) realRemove.call(localStorage, key);
    else realSet.call(localStorage, key, value);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: localStorage }));
  };
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.theme;
  });

  it('applies the stored preference without writing it back; garbage and a cleared storage mean system', () => {
    const mq = fakeMatchMedia(false);
    const theme = make();
    const fn = vi.fn();
    theme.onChange(fn);
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');

    otherTab(LS_THEME, 'dark');
    expect(theme.get()).toBe('dark');
    expect(theme.resolved()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(fn.mock.calls).toEqual([['dark']]);

    otherTab(LS_THEME, 'purple'); // invalid → 跟随系统 (light here)
    expect(theme.get()).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    otherTab(LS_THEME, 'light');
    expect(theme.get()).toBe('light');
    otherTab(LS_THEME, null); // 跟随系统 chosen there removes the key
    expect(theme.get()).toBe('system');
    otherTab(LS_THEME, 'dark');
    otherTab(null, null); // localStorage.clear() there
    expect(theme.get()).toBe('system');
    expect(theme.resolved()).toBe('light');
    expect(fn.mock.calls).toEqual([['dark'], ['light'], ['dark'], ['light']]);
    // Following the system again: the media query counts once more.
    mq.setDark(true);
    expect(theme.resolved()).toBe('dark');

    // Nothing was written back (a write here would only echo between the tabs).
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(localStorage.getItem(LS_THEME)).toBeNull();
    // (The spies do see this window's own writes.)
    theme.set('light');
    expect(set).toHaveBeenCalledWith(LS_THEME, 'light');
  });

  it('ignores other keys', () => {
    fakeMatchMedia(false);
    const theme = make();
    realSet.call(localStorage, LS_THEME, 'dark'); // stored without an event for it
    window.dispatchEvent(new StorageEvent('storage', { key: 'mdr.mode', newValue: 'preview', storageArea: localStorage }));
    expect(theme.get()).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('stops listening after disposeTheme', () => {
    fakeMatchMedia(false);
    const add = vi.spyOn(window, 'addEventListener');
    const removeListener = vi.spyOn(window, 'removeEventListener');
    const theme = createTheme();
    const onStorage = add.mock.calls.find((c) => c[0] === 'storage')?.[1];
    expect(onStorage).toBeTypeOf('function');
    disposeTheme(theme);
    expect(removeListener).toHaveBeenCalledWith('storage', onStorage);
    document.documentElement.dataset.theme = 'probe';
    otherTab(LS_THEME, 'dark');
    expect(theme.get()).toBe('system');
    expect(document.documentElement.dataset.theme).toBe('probe');
  });
});
