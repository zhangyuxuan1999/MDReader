// @vitest-environment jsdom
// test/fs-typography.test.ts — CONTRACT §12.2: the typography state (src/app/typography.ts). Every case runs on a
// detached root with injected fake storages and a private event target, so nothing of the test page is touched.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BODY_FONTS, CODE_FONTS, createTypography, FONT_SIZE, LINE_HEIGHTS, sanitizeFontFamily, type TypographyState } from '../src/app/typography';

type MemStorage = Storage & { map: Map<string, string>; writes: number };

/** A Map-backed Storage that counts its writes. */
function memStorage(init: Record<string, string> = {}): MemStorage {
  const map = new Map(Object.entries(init));
  const s = {
    map,
    writes: 0,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem(k: string, v: string) {
      s.writes++;
      map.set(k, String(v));
    },
    removeItem(k: string) {
      s.writes++;
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
  return s as unknown as MemStorage;
}

/** Every access throws, like a storage disabled by the browser. */
function throwingStorage(): Storage {
  const boom = (): never => {
    throw new Error('SecurityError');
  };
  return { key: boom, getItem: boom, setItem: boom, removeItem: boom, clear: boom, get length() { return boom(); } } as unknown as Storage;
}

const DEFAULTS = { fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' };
const SIZE = '--mdr-content-font-size';
const LINE = '--mdr-content-line-height';
const BODY = '--mdr-content-font';
const CODE = '--mdr-content-font-mono';

function setup(o: { local?: Record<string, string>; session?: Record<string, string> } = {}) {
  const root = document.createElement('div');
  const win = new EventTarget() as unknown as Window;
  const local = memStorage(o.local);
  const session = memStorage(o.session);
  const t = createTypography({ root, local, session, win });
  const seen: TypographyState[] = [];
  const log: string[] = [];
  t.onChange((s) => {
    seen.push(s);
    log.push(`listener ${s.size}`);
  });
  t.setHooks({
    before: () => log.push(`before ${root.style.getPropertyValue(SIZE) || 'default'} ${t.state().size}`),
    after: () => log.push(`after ${root.style.getPropertyValue(SIZE) || 'default'} ${t.state().size}`),
  });
  const css = () => ({
    size: root.style.getPropertyValue(SIZE),
    line: root.style.getPropertyValue(LINE),
    body: root.style.getPropertyValue(BODY),
    code: root.style.getPropertyValue(CODE),
  });
  /** Another window wrote localStorage (the event reaches only the other windows). */
  const storageEvent = (key: string | null): void => {
    win.dispatchEvent(new StorageEvent('storage', { key }));
  };
  return { t, root, win, local, session, seen, log, css, storageEvent };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('createTypography: stored values', () => {
  it('absent keys are the defaults: nothing written on the root, nothing persisted', () => {
    const { t, root, local, session } = setup();
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 0, size: 16 });
    expect(root.style.length).toBe(0);
    expect(root.hasAttribute('style')).toBe(false);
    expect(local.writes + session.writes).toBe(0);
  });

  it('valid stored values are applied at construction (the font stacks in front of the default ones)', () => {
    const custom = 'custom:"Fira Code", monospace';
    const { t, css, local } = setup({ local: { 'mdr.fontSize': '20', 'mdr.lineHeight': '2', 'mdr.fontBody': 'kai', 'mdr.fontCode': custom } });
    expect(t.state()).toEqual({ prefs: { fontSize: 20, lineHeight: 2, bodyFont: 'kai', codeFont: custom }, offset: 0, size: 20 });
    expect(css()).toEqual({
      size: '20px',
      line: '2',
      body: `${BODY_FONTS.find((f) => f.id === 'kai')!.stack}, var(--mdr-font-sans)`,
      code: '"Fira Code", monospace, var(--mdr-font-mono)',
    });
    expect(local.writes).toBe(0);
  });

  it.each([
    ['mdr.fontSize', ['11', '33', '16.5', '1e1', '0x10', ' 18', '18px', '-16', '', 'abc']],
    ['mdr.lineHeight', ['1.6', '1', '3', 'abc', '', 'normal']],
    ['mdr.fontBody', ['monaco', 'Serif', 'custom:', 'custom:Foo', 'custom:a;}body{', 'custom:url(x)', 'custom:"Foo",serif', '宋体']],
    ['mdr.fontCode', ['serif', 'kai', 'custom:"x" , y', 'custom:Menlo', 'courier ']],
  ])('an invalid stored %s is ignored, never thrown', (key, values) => {
    for (const v of values) {
      const { t, root } = setup({ local: { [key]: v } });
      expect(t.state(), `${key}=${JSON.stringify(v)}`).toEqual({ prefs: DEFAULTS, offset: 0, size: 16 });
      expect(root.style.length).toBe(0);
    }
  });

  it('every preset id is accepted for its own list only', () => {
    for (const f of BODY_FONTS) expect(setup({ local: { 'mdr.fontBody': f.id } }).t.state().prefs.bodyFont).toBe(f.id);
    for (const f of CODE_FONTS) {
      const { t, css } = setup({ local: { 'mdr.fontCode': f.id } });
      expect(t.state().prefs.codeFont).toBe(f.id);
      expect(css().code).toBe(`${f.stack}, var(--mdr-font-mono)`);
    }
    expect(LINE_HEIGHTS.map((h) => setup({ local: { 'mdr.lineHeight': String(h) } }).t.state().prefs.lineHeight)).toEqual([1.5, 1.75, 2]);
  });

  it('the window offset is normalized at construction and written back (removed at 0)', () => {
    const cases: Array<[Record<string, string>, string | undefined, number, number, string | undefined]> = [
      // [local, stored offset, offset, size, offset written back]
      [{ 'mdr.fontSize': '30' }, '10', 2, 32, '2'],
      [{}, '-10', -4, 12, '-4'],
      [{}, '3', 3, 19, '3'],
      [{ 'mdr.fontSize': '12' }, '-3', 0, 12, undefined],
      [{}, '1.5', 0, 16, undefined],
      [{}, 'abc', 0, 16, undefined],
      [{}, '', 0, 16, undefined],
      [{}, '0', 0, 16, undefined],
      [{}, '-0', 0, 16, undefined],
      [{}, '9'.repeat(400), 16, 32, '16'],
    ];
    for (const [local, stored, offset, size, written] of cases) {
      const { t, session, css } = setup({ local, session: stored === undefined ? {} : { 'mdr.fontOffset': stored } });
      const s = t.state();
      expect(Object.is(s.offset, offset), `offset ${stored} → ${s.offset}`).toBe(true);
      expect(s.size).toBe(size);
      expect(session.map.get('mdr.fontOffset')).toBe(written);
      expect(css().size).toBe(size === 16 ? '' : `${size}px`);
    }
  });
});

describe('createTypography: the window size', () => {
  it('step(±1) moves only the offset, one px at a time within 12–32; nothing at a bound', () => {
    const { t, seen, log, local, session } = setup();
    for (let i = 0; i < 16; i++) t.step(1);
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 16, size: 32 });
    expect(session.map.get('mdr.fontOffset')).toBe('16');
    expect(local.writes).toBe(0);
    expect(seen.length).toBe(16);
    const calls = log.length;
    t.step(1);
    expect(log.length).toBe(calls);
    for (let i = 0; i < 25; i++) t.step(-1);
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: -4, size: 12 });
    expect(seen.length).toBe(16 + 20);
    expect(session.map.get('mdr.fontOffset')).toBe('-4');
    t.step(2 as 1);
    t.step(0 as 1);
    expect(t.state().size).toBe(12);
    expect(seen.length).toBe(36);
  });

  it('size = fontSize + offset; the bounds follow the stored default', () => {
    const { t } = setup({ local: { 'mdr.fontSize': '31' } });
    t.step(1);
    expect(t.state()).toMatchObject({ offset: 1, size: 32 });
    t.step(1);
    expect(t.state()).toMatchObject({ offset: 1, size: 32 });
    for (let i = 0; i < 30; i++) t.step(-1);
    expect(t.state()).toMatchObject({ offset: -19, size: 12 });
  });

  it('resetWindow() returns to the Settings size; again it is a no-op', () => {
    const { t, seen, log, session, css } = setup({ local: { 'mdr.fontSize': '18' } });
    t.step(1);
    t.step(1);
    expect(css().size).toBe('20px');
    seen.length = 0;
    log.length = 0;
    t.resetWindow();
    expect(t.state()).toMatchObject({ offset: 0, size: 18 });
    expect(css().size).toBe('18px');
    expect(session.map.has('mdr.fontOffset')).toBe(false);
    expect(log).toEqual(['before 20px 20', 'after 18px 18', 'listener 18']);
    t.resetWindow();
    expect(log.length).toBe(3);
    expect(seen.length).toBe(1);
  });
});

describe('createTypography: setPrefs / resetPrefs', () => {
  it('a line height or a font keeps the window offset; a font size puts the window back on it (UX F2)', () => {
    const { t, local, session, css } = setup();
    t.step(1);
    t.step(1);
    t.setPrefs({ lineHeight: 2 });
    expect(t.state()).toEqual({ prefs: { ...DEFAULTS, lineHeight: 2 }, offset: 2, size: 18 });
    expect(local.map.get('mdr.lineHeight')).toBe('2');
    expect(session.map.get('mdr.fontOffset')).toBe('2');
    t.setPrefs({ bodyFont: 'serif', codeFont: 'monaco' });
    expect(t.state()).toMatchObject({ offset: 2, size: 18 });
    t.setPrefs({ fontSize: 17 });
    expect(t.state()).toEqual({ prefs: { fontSize: 17, lineHeight: 2, bodyFont: 'serif', codeFont: 'monaco' }, offset: 0, size: 17 });
    expect(local.map.get('mdr.fontSize')).toBe('17');
    expect(session.map.has('mdr.fontOffset')).toBe(false);
    expect(css()).toEqual({
      size: '17px',
      line: '2',
      body: `${BODY_FONTS[0].stack}, var(--mdr-font-sans)`,
      code: 'Monaco, var(--mdr-font-mono)',
    });
  });

  it('writes only the fields given; writing a default removes its key', () => {
    const { t, local } = setup({ local: { 'mdr.fontSize': '20', 'mdr.lineHeight': '2', 'mdr.fontBody': 'serif', 'mdr.fontCode': 'courier' } });
    local.writes = 0;
    t.setPrefs({ lineHeight: 1.5 });
    expect(local.writes).toBe(1);
    expect([...local.map]).toEqual([['mdr.fontSize', '20'], ['mdr.lineHeight', '1.5'], ['mdr.fontBody', 'serif'], ['mdr.fontCode', 'courier']]);
    t.setPrefs({ fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' });
    expect(local.map.size).toBe(0);
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 0, size: 16 });
  });

  it('inputs are validated like stored values: invalid fields ignored, the size rounded and clamped', () => {
    const { t, local, seen } = setup();
    t.step(1);
    const n = seen.length;
    // Invalid fields: nothing changes, nothing is written, no listener — and an ignored fontSize keeps the offset.
    for (const p of [
      { fontSize: NaN }, { fontSize: Infinity }, { fontSize: '18' as unknown as number }, { lineHeight: 1.6 }, { lineHeight: NaN },
      { bodyFont: 'monaco' }, { bodyFont: 'custom:Foo' }, { bodyFont: 'custom:a;}body{' }, { bodyFont: '' }, { codeFont: 'kai' },
      { codeFont: 'custom:url(x)' }, { codeFont: 3 as unknown as string }, {},
    ]) {
      t.setPrefs(p);
      expect(t.state(), JSON.stringify(p)).toEqual({ prefs: DEFAULTS, offset: 1, size: 17 });
    }
    t.setPrefs(null as unknown as {});
    expect(local.writes).toBe(0);
    expect(seen.length).toBe(n);
    for (const [given, stored] of [[11, 12], [40, 32], [17.5, 18], [17.4, 17], [-3, 12]] as const) {
      t.setPrefs({ fontSize: given });
      expect(t.state()).toMatchObject({ prefs: { fontSize: stored }, offset: 0, size: stored });
      expect(local.map.get('mdr.fontSize')).toBe(String(stored));
    }
    // Valid fields next to an invalid one still apply.
    t.setPrefs({ lineHeight: 3, bodyFont: 'custom:"LXGW WenKai", serif' });
    expect(t.state().prefs).toMatchObject({ lineHeight: 1.75, bodyFont: 'custom:"LXGW WenKai", serif' });
    expect(local.map.get('mdr.fontBody')).toBe('custom:"LXGW WenKai", serif');
    expect(local.map.has('mdr.lineHeight')).toBe(false);
  });

  it('fonts: presets and custom lists in front of the default stacks; default removes the property', () => {
    const { t, css } = setup();
    t.setPrefs({ bodyFont: 'kai', codeFont: 'ptmono' });
    expect(css().body).toBe('Georgia, "Times New Roman", "Kaiti SC", STKaiti, KaiTi, serif, var(--mdr-font-sans)');
    expect(css().code).toBe('"PT Mono", var(--mdr-font-mono)');
    t.setPrefs({ bodyFont: 'custom:"霞鹜文楷", serif' });
    expect(css().body).toBe('"霞鹜文楷", serif, var(--mdr-font-sans)');
    t.setPrefs({ bodyFont: 'default', codeFont: 'default' });
    expect(css()).toEqual({ size: '', line: '', body: '', code: '' });
  });

  it('resetPrefs() removes the four keys and the window offset', () => {
    const { t, local, session, css, log } = setup({
      local: { 'mdr.fontSize': '20', 'mdr.lineHeight': '2', 'mdr.fontBody': 'serif', 'mdr.fontCode': 'courier', 'mdr.theme': 'dark' },
      session: { 'mdr.fontOffset': '3' },
    });
    expect(t.state().size).toBe(23);
    t.resetPrefs();
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 0, size: 16 });
    expect([...local.map]).toEqual([['mdr.theme', 'dark']]);
    expect(session.map.size).toBe(0);
    expect(css()).toEqual({ size: '', line: '', body: '', code: '' });
    expect(log).toEqual(['before 23px 23', 'after default 16', 'listener 16']);
    t.resetPrefs();
    expect(log.length).toBe(3);
  });
});

describe('createTypography: storage events', () => {
  it('a new default from another window keeps this window offset, normalized', () => {
    const { t, local, session, seen, log, storageEvent, css } = setup();
    for (let i = 0; i < 10; i++) t.step(1);
    expect(t.state().size).toBe(26);
    log.length = 0;
    seen.length = 0;
    local.setItem('mdr.fontSize', '30');
    storageEvent('mdr.fontSize');
    expect(t.state()).toEqual({ prefs: { ...DEFAULTS, fontSize: 30 }, offset: 2, size: 32 });
    expect(session.map.get('mdr.fontOffset')).toBe('2');
    expect(css().size).toBe('32px');
    expect(log).toEqual(['before 26px 26', 'after 32px 32', 'listener 32']);
    // The offset stays normalized: A+ is at its bound, A− works at once.
    t.step(1);
    expect(t.state().size).toBe(32);
    t.step(-1);
    expect(t.state()).toMatchObject({ offset: 1, size: 31 });
    local.removeItem('mdr.fontSize');
    storageEvent('mdr.fontSize');
    expect(t.state()).toMatchObject({ prefs: { fontSize: 16 }, offset: 1, size: 17 });
  });

  it('only the four keys (or a clear: key null) re-read the defaults', () => {
    const { t, local, seen, storageEvent } = setup();
    t.step(1);
    seen.length = 0;
    local.setItem('mdr.fontSize', '20');
    local.setItem('mdr.lineHeight', '2');
    storageEvent('mdr.theme');
    storageEvent('mdr.fontOffset');
    storageEvent('mdr.mode');
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 1, size: 17 });
    expect(seen.length).toBe(0);
    storageEvent('mdr.fontBody');
    expect(t.state()).toEqual({ prefs: { ...DEFAULTS, fontSize: 20, lineHeight: 2 }, offset: 1, size: 21 });
    expect(seen.length).toBe(1);
    local.clear();
    storageEvent(null);
    expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 1, size: 17 });
    expect(seen.length).toBe(2);
    // The same values again: nothing.
    storageEvent(null);
    storageEvent('mdr.fontSize');
    expect(seen.length).toBe(2);
  });

  it('a CSS-neutral change from another window notifies the listeners but runs no hooks', () => {
    const { t, local, session, log, storageEvent } = setup({ local: { 'mdr.fontSize': '14' } });
    t.step(-1);
    t.step(-1);
    expect(t.state()).toMatchObject({ offset: -2, size: 12 });
    log.length = 0;
    // The new default 12 normalizes this window's −2 to 0: the size (and the CSS) stays 12px, the state changed.
    local.setItem('mdr.fontSize', '12');
    storageEvent('mdr.fontSize');
    expect(t.state()).toEqual({ prefs: { ...DEFAULTS, fontSize: 12 }, offset: 0, size: 12 });
    expect(session.map.has('mdr.fontOffset')).toBe(false);
    expect(log).toEqual(['listener 12']);
  });
});

describe('createTypography: notifications', () => {
  it('Settings adopting the window size (设为默认): listeners run, hooks do not', () => {
    const { t, log, seen, css } = setup();
    t.step(1);
    t.step(1);
    log.length = 0;
    t.setPrefs({ fontSize: t.state().size });
    expect(css().size).toBe('18px');
    expect(log).toEqual(['listener 18']);
    expect(seen.at(-1)).toEqual({ prefs: { ...DEFAULTS, fontSize: 18 }, offset: 0, size: 18 });
  });

  it('hooks bracket the write (before sees the old CSS and state, after the new); listeners come last', () => {
    const { t, log } = setup();
    t.step(1);
    t.setPrefs({ lineHeight: 2 });
    expect(log).toEqual(['before default 16', 'after 17px 17', 'listener 17', 'before 17px 17', 'after 17px 17', 'listener 17']);
  });

  it('a call that changes nothing calls nothing', () => {
    const { t, log, session, storageEvent } = setup({ local: { 'mdr.lineHeight': '2' } });
    t.resetWindow();
    t.setPrefs({});
    t.setPrefs({ fontSize: 16 });
    t.setPrefs({ lineHeight: 2, bodyFont: 'default', codeFont: 'default' });
    storageEvent('mdr.lineHeight');
    storageEvent(null);
    expect(log).toEqual([]);
    for (let i = 0; i < 4; i++) t.step(-1);
    log.length = 0;
    const writes = session.writes;
    t.step(-1);
    t.setPrefs({ lineHeight: 2 });
    expect(log).toEqual([]);
    expect(session.writes).toBe(writes);
    t.step(1);
    expect(log).toEqual(['before 12px 12', 'after 13px 13', 'listener 13']);
    expect(session.writes).toBe(writes + 1);
  });

  it('a throwing listener or hook stops neither the others nor the write; the error is reported afterwards', () => {
    vi.useFakeTimers();
    const { t, log, css } = setup();
    const late: number[] = [];
    t.onChange(() => {
      throw new Error('listener boom');
    });
    t.onChange((s) => late.push(s.size));
    t.step(1);
    expect(late).toEqual([17]);
    expect(log).toEqual(['before default 16', 'after 17px 17', 'listener 17']);
    expect(() => vi.runAllTimers()).toThrow('listener boom');

    t.setHooks({
      before: () => {
        throw new Error('hook boom');
      },
      after: () => log.push('after ran'),
    });
    t.step(1);
    expect(css().size).toBe('18px');
    expect(log.at(-2)).toBe('after ran');
    expect(late).toEqual([17, 18]);
    expect(() => vi.runOnlyPendingTimers()).toThrow(/boom/);
  });

  it('onChange returns an unsubscribe; setHooks(null) drops the hooks', () => {
    const { t, log } = setup();
    const got: number[] = [];
    const off = t.onChange((s) => got.push(s.size));
    t.step(1);
    off();
    t.setHooks(null);
    t.step(1);
    expect(got).toEqual([17]);
    expect(log).toEqual(['before default 16', 'after 17px 17', 'listener 17', 'listener 18']);
  });
});

describe('createTypography: storage failures and dispose', () => {
  it('a storage that throws, or none, reads as defaults and persists nothing; the window still works', () => {
    for (const [local, session] of [[throwingStorage(), throwingStorage()], [null, null]] as const) {
      const root = document.createElement('div');
      const t = createTypography({ root, local, session, win: new EventTarget() as unknown as Window });
      expect(t.state()).toEqual({ prefs: DEFAULTS, offset: 0, size: 16 });
      t.setPrefs({ fontSize: 20, bodyFont: 'serif' });
      t.step(1);
      expect(t.state()).toEqual({ prefs: { ...DEFAULTS, fontSize: 20, bodyFont: 'serif' }, offset: 1, size: 21 });
      expect(root.style.getPropertyValue(SIZE)).toBe('21px');
      t.resetPrefs();
      t.resetWindow();
      expect(root.style.length).toBe(0);
      t.dispose();
    }
  });

  it('without injected storages it uses the window ones (and survives a window whose storage getter throws)', () => {
    const root = document.createElement('div');
    const win = Object.assign(new EventTarget(), {
      localStorage: memStorage({ 'mdr.fontSize': '20' }),
      sessionStorage: memStorage({ 'mdr.fontOffset': '-1' }),
    }) as unknown as Window;
    expect(createTypography({ root, win }).state()).toMatchObject({ offset: -1, size: 19 });
    const broken = new EventTarget();
    Object.defineProperty(broken, 'localStorage', { get: () => { throw new Error('SecurityError'); } });
    Object.defineProperty(broken, 'sessionStorage', { get: () => { throw new Error('SecurityError'); } });
    expect(createTypography({ root: document.createElement('div'), win: broken as unknown as Window }).state().size).toBe(16);
  });

  it('dispose(): properties removed, storage listener off, no hooks or listeners; later calls do nothing', () => {
    const { t, root, local, session, log, seen, storageEvent } = setup({ local: { 'mdr.fontSize': '20', 'mdr.fontCode': 'monaco' } });
    t.step(1);
    root.style.setProperty('--other', '1');
    log.length = 0;
    seen.length = 0;
    t.dispose();
    expect(root.style.getPropertyValue(SIZE)).toBe('');
    expect(root.style.getPropertyValue(CODE)).toBe('');
    expect(root.style.getPropertyValue('--other')).toBe('1');
    expect(log).toEqual([]);
    local.setItem('mdr.fontSize', '25');
    storageEvent('mdr.fontSize');
    t.step(1);
    t.resetWindow();
    t.setPrefs({ fontSize: 30 });
    t.resetPrefs();
    t.dispose();
    expect(log).toEqual([]);
    expect(seen).toEqual([]);
    expect(root.style.length).toBe(1);
    // The stored values are the user's: dispose leaves them (a reload of the window keeps its offset).
    expect(local.map.get('mdr.fontSize')).toBe('25');
    expect(session.map.get('mdr.fontOffset')).toBe('1');
  });
});

describe('sanitizeFontFamily', () => {
  it('strips quotes, collapses spaces and quotes every family name', () => {
    expect(sanitizeFontFamily(`"LXGW WenKai",  'Foo   Bar' , Baz`)).toBe('"LXGW WenKai", "Foo Bar", "Baz"');
    expect(sanitizeFontFamily('  PT    Mono  ')).toBe('"PT Mono"');
    expect(sanitizeFontFamily('Font_1.2-x')).toBe('"Font_1.2-x"');
  });

  it('keeps generic keywords unquoted in lower case', () => {
    expect(sanitizeFontFamily('Serif, SANS-SERIF, monospace, Cursive, fantasy, System-UI, ui-serif, ui-sans-serif, ui-monospace, UI-Rounded'))
      .toBe('serif, sans-serif, monospace, cursive, fantasy, system-ui, ui-serif, ui-sans-serif, ui-monospace, ui-rounded');
    expect(sanitizeFontFamily('Foo, serif')).toBe('"Foo", serif');
  });

  it('accepts names in any script', () => {
    expect(sanitizeFontFamily('霞鹜文楷, 楷体-简, Noto Serif CJK SC, ヒラギノ明朝 ProN, 나눔고딕')).toBe('"霞鹜文楷", "楷体-简", "Noto Serif CJK SC", "ヒラギノ明朝 ProN", "나눔고딕"');
  });

  it('drops names that could end a string or a declaration', () => {
    expect(sanitizeFontFamily('a;}body{')).toBeNull();
    expect(sanitizeFontFamily('x" , y')).toBe('"y"');
    expect(sanitizeFontFamily('url(x)')).toBeNull();
    expect(sanitizeFontFamily('Foo, url(x), serif')).toBe('"Foo", serif');
    expect(sanitizeFontFamily('Fo\\o, "Bar\\", Baz')).toBe('"Baz"');
    expect(sanitizeFontFamily('Foo"; color: red')).toBeNull();
    expect(sanitizeFontFamily('"Foo\', Bar')).toBe('"Bar"');
  });

  it('keeps at most 10 names and 200 characters, whole names only', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `F${i}`).join(',');
    expect(sanitizeFontFamily(twelve)).toBe(Array.from({ length: 10 }, (_, i) => `"F${i}"`).join(', '));
    const long = Array.from({ length: 5 }, (_, i) => String.fromCharCode(65 + i).repeat(60)).join(', ');
    const out = sanitizeFontFamily(long)!;
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out).toBe(['A', 'B', 'C'].map((c) => `"${c.repeat(60)}"`).join(', '));
    expect(sanitizeFontFamily('X'.repeat(199))).toBeNull();
  });

  it('nothing valid → null (= the default)', () => {
    for (const s of ['', '   ', ', ,', '""', "''", '"', ';', undefined as unknown as string, 42 as unknown as string]) {
      expect(sanitizeFontFamily(s), JSON.stringify(s)).toBeNull();
    }
  });

  it('is idempotent on its own output (a stored custom list is written as stored)', () => {
    for (const s of ['Foo, serif', '"LXGW WenKai", 楷体-简', 'A, B, C, D, E, F, G, H, I, J, K', `'x'  ,  "y z"`]) {
      const once = sanitizeFontFamily(s)!;
      expect(sanitizeFontFamily(once)).toBe(once);
    }
  });
});

describe('isFontAvailable', () => {
  const fresh = async () => {
    vi.resetModules();
    return (await import('../src/app/typography')).isFontAvailable;
  };

  it('is true without a canvas context (jsdom), and when creating one throws', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect((await fresh())('Kaiti SC')).toBe(true);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('no canvas');
    });
    expect((await fresh())('Kaiti SC')).toBe(true);
  });

  it('measures the probe text at 32px against two fallbacks (a fake 2D context)', async () => {
    const fonts: string[] = [];
    const texts = new Set<string>();
    let font = '';
    const base: Record<string, number> = { monospace: 100, serif: 90 };
    // 'Serif Only' renders differently from the serif fallback only; 'Mono Only' from the monospace one only.
    const width = (f: string): number => {
      const m = /^32px (?:"([^"]*)", )?(monospace|serif)$/.exec(f);
      if (!m) return -1;
      const [, family, generic] = m;
      if (family === 'Serif Only' && generic === 'serif') return 95;
      if (family === 'Mono Only' && generic === 'monospace') return 101;
      return base[generic];
    };
    const ctx = {
      get font() {
        return font;
      },
      set font(f: string) {
        font = f;
        fonts.push(f);
      },
      measureText: (t: string) => {
        texts.add(t);
        return { width: width(font) };
      },
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const isFontAvailable = await fresh();
    expect(isFontAvailable('Missing')).toBe(false);
    expect(fonts).toEqual(['32px monospace', '32px "Missing", monospace', '32px serif', '32px "Missing", serif']);
    expect([...texts]).toEqual(['mmmmmmmmmmlli10OQ@#永和九年']);
    expect(isFontAvailable('Serif Only')).toBe(true);
    expect(isFontAvailable('Mono Only')).toBe(true);
    fonts.length = 0;
    isFontAvailable('Bad"Na\\me');
    expect(fonts[1]).toBe('32px "BadName", monospace');
    // One lazily created context, no cache of answers (every call measures again).
    expect(getContext).toHaveBeenCalledTimes(1);
    fonts.length = 0;
    isFontAvailable('Missing');
    expect(fonts.length).toBe(4);
  });

  it('FONT_SIZE and the presets match CONTRACT §12.2', () => {
    expect(FONT_SIZE).toEqual({ min: 12, max: 32, def: 16 });
    expect(BODY_FONTS.map((f) => [f.id, f.label])).toEqual([['serif', '宋体'], ['kai', '楷体']]);
    expect(CODE_FONTS.map((f) => [f.id, f.label, f.stack])).toEqual([['monaco', 'Monaco', 'Monaco'], ['ptmono', 'PT Mono', '"PT Mono"'], ['courier', 'Courier New', '"Courier New", Courier']]);
    expect(BODY_FONTS.find((f) => f.id === 'kai')!.probe).toEqual(['Kaiti SC', 'STKaiti', 'KaiTi']);
  });
});
