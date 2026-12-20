// src/app/typography.ts — the reading typography: content font size, line height and font choices
// (CONTRACT §12.2). The defaults the user picks in 设置 persist in localStorage; the window's own
// A− / A+ adjustment is an offset in sessionStorage, so it survives a reload of this window and every
// new window starts from the Settings size. Values reach the page only as inline custom properties on
// <html> (the --mdr-content-* tokens of tokens.css), and only while they differ from the defaults, so
// a default setup renders exactly as before.

export const FONT_SIZE = { min: 12, max: 32, def: 16 } as const;
export const LINE_HEIGHTS = [1.5, 1.75, 2] as const;

/** `probe`: the families that make the preset what it is; when none is installed the preset would
 *  render like the fallback, so Settings shows it as 未安装 (isFontAvailable). */
export interface FontChoice { id: string; label: string; stack: string; probe: readonly string[] }

/** Body presets (the select also offers 系统默认 = 'default' and 自定义… = 'custom:<list>'). */
export const BODY_FONTS: readonly FontChoice[] = [
  {
    id: 'serif', label: '宋体',
    stack: 'Georgia, "Times New Roman", "Songti SC", STSong, "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif',
    probe: ['Songti SC', 'STSong', 'Noto Serif CJK SC', 'Source Han Serif SC', 'SimSun'],
  },
  {
    // On stock macOS Kaiti is a 字体册 download: without it this stack renders like 宋体.
    id: 'kai', label: '楷体',
    stack: 'Georgia, "Times New Roman", "Kaiti SC", STKaiti, KaiTi, serif',
    probe: ['Kaiti SC', 'STKaiti', 'KaiTi'],
  },
];

/** Code presets (same 'default' / 'custom:<list>' convention). No Menlo: Chromium already resolves the
 *  default code stack to Menlo (ui-monospace is unsupported there, SF Mono unreachable by name). */
export const CODE_FONTS: readonly FontChoice[] = [
  { id: 'monaco', label: 'Monaco', stack: 'Monaco', probe: ['Monaco'] },
  { id: 'ptmono', label: 'PT Mono', stack: '"PT Mono"', probe: ['PT Mono'] },
  { id: 'courier', label: 'Courier New', stack: '"Courier New", Courier', probe: ['Courier New', 'Courier'] },
];

/** bodyFont / codeFont: 'default' | a preset id | 'custom:<sanitized family list>'. */
export interface TypographyPrefs { fontSize: number; lineHeight: number; bodyFont: string; codeFont: string }
/** size = the effective preview body size in px (the editor shows it minus 1). */
export interface TypographyState { prefs: TypographyPrefs; offset: number; size: number }
export interface TypographyHooks { before(): void; after(): void }
export interface TypographyApi {
  state(): TypographyState;
  /** This window only: one px up or down; nothing when it would leave 12–32. */
  step(dir: 1 | -1): void;
  /** This window only: back to the Settings size. */
  resetWindow(): void;
  /** Persists the given defaults; a fontSize puts this window back on the Settings size (offset 0). */
  setPrefs(p: Partial<TypographyPrefs>): void;
  /** Removes every stored default and this window's offset. */
  resetPrefs(): void;
  /** Runs after every change of state(), whether or not the written CSS changed. */
  onChange(fn: (s: TypographyState) => void): () => void;
  /** App's relayout choke point: before() / after() bracket every write that changes the CSS. */
  setHooks(h: TypographyHooks | null): void;
  /** Storage listener off, every property it set removed; no hooks, no listeners. */
  dispose(): void;
}

const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
]);
/** One family name: letters, marks and digits of any script, space, '-', '_' and '.'. Nothing that can
 *  end a string or a declaration (quotes, backslash, ';', '{', '(', ',') ever gets through. */
const FAMILY_NAME = /^[\p{L}\p{M}\p{N} ._-]+$/u;
const MAX_FAMILIES = 10;
const MAX_LENGTH = 200;

/** A user-typed font-family list made safe for a CSS custom property, or null when nothing valid is
 *  left (= use the default). Invalid names are dropped; generics stay unquoted (lower case), every
 *  other name is double-quoted; at most 10 names and 200 characters (whole names only). */
export function sanitizeFontFamily(s: string): string | null {
  if (typeof s !== 'string') return null;
  const out: string[] = [];
  let length = 0;
  for (const part of s.split(',')) {
    if (out.length >= MAX_FAMILIES) break;
    let name = part.trim();
    if (name.length >= 2 && (name[0] === '"' || name[0] === "'") && name[name.length - 1] === name[0]) {
      name = name.slice(1, -1).trim();
    }
    name = name.replace(/\s+/g, ' ');
    if (!name || !FAMILY_NAME.test(name)) continue;
    const lower = name.toLowerCase();
    const css = GENERIC_FAMILIES.has(lower) ? lower : `"${name}"`;
    const add = (out.length ? 2 : 0) + css.length;
    if (length + add > MAX_LENGTH) break;
    out.push(css);
    length += add;
  }
  return out.length ? out.join(', ') : null;
}

const PROBE_TEXT = 'mmmmmmmmmmlli10OQ@#永和九年';
let probeCtx: CanvasRenderingContext2D | null | undefined;

/** Whether `family` (one name, unquoted) is installed: its text must measure differently from at least
 *  one of two generic fallbacks. No canvas (jsdom) → true. Settings calls it when it opens; never at
 *  startup. No cache, so a font installed while the app runs shows up at the next open. */
export function isFontAvailable(family: string): boolean {
  if (probeCtx === undefined) {
    try {
      probeCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      probeCtx = null;
    }
  }
  const ctx = probeCtx;
  if (!ctx) return true;
  const quoted = `"${family.replace(/["\\]/g, '')}"`;
  for (const generic of ['monospace', 'serif']) {
    ctx.font = `32px ${generic}`;
    const base = ctx.measureText(PROBE_TEXT).width;
    ctx.font = `32px ${quoted}, ${generic}`;
    if (ctx.measureText(PROBE_TEXT).width !== base) return true;
  }
  return false;
}

// ---- persisted state (CONTRACT §12.2)
/** localStorage, the Settings defaults: an absent key is the default, writing the default removes it. */
const KEY_SIZE = 'mdr.fontSize';
const KEY_LINE = 'mdr.lineHeight';
const KEY_BODY = 'mdr.fontBody';
const KEY_CODE = 'mdr.fontCode';
const PREF_KEYS: ReadonlySet<string> = new Set([KEY_SIZE, KEY_LINE, KEY_BODY, KEY_CODE]);
/** sessionStorage, this window's A− / A+ offset: a reload of the window keeps it, a new window starts at 0. */
const KEY_OFFSET = 'mdr.fontOffset';
const CUSTOM = 'custom:';
/** tokens.css defaults: a value equal to one of these is removed from <html>, never written. */
const DEFAULT_LINE_HEIGHT = 1.75;
const DEFAULT_PREFS: Readonly<TypographyPrefs> = { fontSize: FONT_SIZE.def, lineHeight: DEFAULT_LINE_HEIGHT, bodyFont: 'default', codeFont: 'default' };
/** The custom properties this module owns, in the order of cssOf(). */
const PROPS = ['--mdr-content-font-size', '--mdr-content-line-height', '--mdr-content-font', '--mdr-content-font-mono'] as const;
type Css = readonly (string | null)[];

/** window.localStorage itself throws where storage is disabled (sandboxed or opaque origins). */
function storageOf(win: Window, name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return win[name] ?? null;
  } catch {
    return null;
  }
}
function read(store: Storage | null, key: string): string | null {
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}
/** `value` null removes the key. A store that is missing or refuses the write keeps the change in this window only. */
function write(store: Storage | null, key: string, value: string | null): void {
  if (!store) return;
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    /* private mode / quota: nothing is persisted */
  }
}

// Validators: null = invalid, and an invalid value is ignored, never thrown. A stored string and a setPrefs argument
// go through the same check, except the size: setPrefs rounds and clamps a finite number.
/** Stored size: an integer 12–32 as written by this module; anything else (out of range included) is invalid. */
function storedSize(v: string | null): number | null {
  if (v === null || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= FONT_SIZE.min && n <= FONT_SIZE.max ? n : null;
}
function lineHeightOf(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && (LINE_HEIGHTS as readonly number[]).includes(n) ? n : null;
}
/** 'default', a preset id of `presets`, or 'custom:' + a list exactly as sanitizeFontFamily returns it — so a
 *  stored list can be written to CSS as stored, and a tampered one (anything that is not its own sanitized
 *  form) is ignored rather than repaired. */
function fontOf(v: unknown, presets: readonly FontChoice[]): string | null {
  if (typeof v !== 'string') return null;
  if (v === 'default' || presets.some((f) => f.id === v)) return v;
  if (!v.startsWith(CUSTOM)) return null;
  const list = v.slice(CUSTOM.length);
  return list && sanitizeFontFamily(list) === list ? v : null;
}
/** A non-integer stored offset counts as 0 (`|| 0`: never -0). */
function storedOffset(v: string | null): number {
  return v !== null && /^-?\d+$/.test(v) ? Number(v) || 0 : 0;
}
/** The offset kept so that fontSize + offset stays within 12–32. */
function normalize(offset: number, fontSize: number): number {
  return Math.min(Math.max(offset, FONT_SIZE.min - fontSize), FONT_SIZE.max - fontSize) || 0;
}

/** A chosen font goes in front of the default stack, so a family that is missing falls back to today's look. */
function stackOf(font: string, presets: readonly FontChoice[], fallback: string): string | null {
  if (font === 'default') return null;
  const list = font.startsWith(CUSTOM) ? font.slice(CUSTOM.length) : presets.find((f) => f.id === font)?.stack;
  return list ? `${list}, ${fallback}` : null;
}
/** The values of PROPS for a state; null = the tokens.css default (the property is removed). */
function cssOf(p: TypographyPrefs, size: number): Css {
  return [
    size === FONT_SIZE.def ? null : `${size}px`,
    p.lineHeight === DEFAULT_LINE_HEIGHT ? null : String(p.lineHeight),
    stackOf(p.bodyFont, BODY_FONTS, 'var(--mdr-font-sans)'),
    stackOf(p.codeFont, CODE_FONTS, 'var(--mdr-font-mono)'),
  ];
}
const samePrefs = (a: TypographyPrefs, b: TypographyPrefs): boolean =>
  a.fontSize === b.fontSize && a.lineHeight === b.lineHeight && a.bodyFont === b.bodyFont && a.codeFont === b.codeFont;

/** A callback that throws must stop neither the others nor the write between the hooks (the CSS would no longer
 *  match state()): its exception is rethrown on a fresh task, reported like any uncaught error. */
function guarded(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    setTimeout(() => {
      throw err;
    }, 0);
  }
}

/** CONTRACT §12.2. `root` / `local` / `session` / `win` default to <html>, the window's storages and the window
 *  (tests inject fakes); a storage that is null or throws reads as defaults and persists nothing. */
export function createTypography(o: { root?: HTMLElement; local?: Storage | null; session?: Storage | null; win?: Window } = {}): TypographyApi {
  const win = o.win ?? window;
  const root = o.root ?? document.documentElement;
  const local = o.local !== undefined ? o.local : storageOf(win, 'localStorage');
  const session = o.session !== undefined ? o.session : storageOf(win, 'sessionStorage');
  const listeners = new Set<(s: TypographyState) => void>();
  let hooks: TypographyHooks | null = null;
  let disposed = false;

  const readPrefs = (): TypographyPrefs => ({
    fontSize: storedSize(read(local, KEY_SIZE)) ?? DEFAULT_PREFS.fontSize,
    lineHeight: lineHeightOf(read(local, KEY_LINE)) ?? DEFAULT_PREFS.lineHeight,
    bodyFont: fontOf(read(local, KEY_BODY), BODY_FONTS) ?? DEFAULT_PREFS.bodyFont,
    codeFont: fontOf(read(local, KEY_CODE), CODE_FONTS) ?? DEFAULT_PREFS.codeFont,
  });
  let prefs = readPrefs();
  let offset = normalize(storedOffset(read(session, KEY_OFFSET)), prefs.fontSize);
  /** What this module has on root.style; `undefined` = not known yet, so construction sets or clears all four. */
  let css: readonly (string | null | undefined)[] = [undefined, undefined, undefined, undefined];

  const state = (): TypographyState => ({ prefs: { ...prefs }, offset, size: prefs.fontSize + offset });
  const applyCss = (next: Css): void => {
    PROPS.forEach((prop, i) => {
      if (next[i] === css[i]) return;
      if (next[i] === null) root.style.removeProperty(prop);
      else root.style.setProperty(prop, next[i]);
    });
    css = next;
  };
  /** The normalized offset written back (the key removed at 0) whenever it differs from what the store holds. */
  const persistOffset = (): void => {
    const want = offset ? String(offset) : null;
    if (read(session, KEY_OFFSET) !== want) write(session, KEY_OFFSET, want);
  };
  /** Every change goes through here. The hooks bracket a write that changes the CSS (before() still sees the old
   *  state and CSS, after() the new ones); the listeners run after any change of state(), also one that leaves
   *  the CSS as it was (Settings adopting the window's size: the toolbar's 已修改 mark must go). */
  const commit = (nextPrefs: TypographyPrefs, nextOffset: number): void => {
    const changed = nextOffset !== offset || !samePrefs(prefs, nextPrefs);
    const next = cssOf(nextPrefs, nextPrefs.fontSize + nextOffset);
    const h = next.some((v, i) => v !== css[i]) ? hooks : null;
    if (h) guarded(() => h.before());
    prefs = nextPrefs;
    offset = nextOffset;
    applyCss(next);
    if (h) guarded(() => h.after());
    persistOffset();
    if (!changed) return;
    for (const fn of Array.from(listeners)) guarded(() => fn(state()));
  };

  // Construction: the stored values, normalized, without hooks or listeners.
  applyCss(cssOf(prefs, prefs.fontSize + offset));
  persistOffset();

  /** Another window changed a default (or cleared the storage: key null). This window keeps its own offset. */
  const onStorage = (e: StorageEvent): void => {
    if (e.key !== null && !PREF_KEYS.has(e.key)) return;
    const next = readPrefs();
    commit(next, normalize(offset, next.fontSize));
  };
  win.addEventListener('storage', onStorage);

  return {
    state,
    step(dir) {
      if (disposed || (dir !== 1 && dir !== -1)) return;
      const size = prefs.fontSize + offset + dir;
      if (size >= FONT_SIZE.min && size <= FONT_SIZE.max) commit(prefs, offset + dir);
    },
    resetWindow() {
      if (!disposed) commit(prefs, 0);
    },
    setPrefs(p) {
      if (disposed || !p) return;
      const n = p.fontSize;
      const size = typeof n === 'number' && Number.isFinite(n) ? Math.min(Math.max(Math.round(n), FONT_SIZE.min), FONT_SIZE.max) : null;
      const line = lineHeightOf(p.lineHeight);
      const body = fontOf(p.bodyFont, BODY_FONTS);
      const code = fontOf(p.codeFont, CODE_FONTS);
      // Only the fields given (and valid) are written: the others may have just been changed by another window.
      if (size !== null) write(local, KEY_SIZE, size === DEFAULT_PREFS.fontSize ? null : String(size));
      if (line !== null) write(local, KEY_LINE, line === DEFAULT_PREFS.lineHeight ? null : String(line));
      if (body !== null) write(local, KEY_BODY, body === DEFAULT_PREFS.bodyFont ? null : body);
      if (code !== null) write(local, KEY_CODE, code === DEFAULT_PREFS.codeFont ? null : code);
      const next = { fontSize: size ?? prefs.fontSize, lineHeight: line ?? prefs.lineHeight, bodyFont: body ?? prefs.bodyFont, codeFont: code ?? prefs.codeFont };
      // A new default size is what Settings shows, so this window goes back to it; a line height or a font keeps
      // the window's temporary size.
      commit(next, size !== null ? 0 : normalize(offset, next.fontSize));
    },
    resetPrefs() {
      if (disposed) return;
      for (const key of PREF_KEYS) write(local, key, null);
      commit({ ...DEFAULT_PREFS }, 0);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setHooks(h) {
      hooks = disposed ? null : h;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      win.removeEventListener('storage', onStorage);
      PROPS.forEach((prop, i) => {
        if (typeof css[i] === 'string') root.style.removeProperty(prop);
      });
      css = [null, null, null, null];
      listeners.clear();
      hooks = null;
    },
  };
}
