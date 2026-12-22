// @vitest-environment jsdom
// test/fs-dialog-stack.test.ts — CONTRACT §12.7 (fix round 4b): a question (.mdr-dialog-backdrop, from confirmDialog
// and chooseDialog) is drawn above every other child of .mdr-overlay — the command palette (z-index 1000), the perf
// panel, 设置 and the toasts — and below the toolbar's tooltip (1100); the toasts stay above 设置 (§12.6) and below a
// question. Since 0.2.1 a question raised while the palette was open was drawn UNDER it: a click on 丢弃 ran the palette
// item beneath. jsdom applies no stylesheet, so position and z-index come from the CSS text of src/styles/*.css (read
// from process.cwd(), as the other CSS tests do); the overlay's children are the ones the real modules create, in the
// order App creates them, and the paint order follows CSS 2.1 Appendix E for the overlay's stacking context: positioned
// children by z-index (auto = 0), equal values in tree order.
// Fix round 4c (last describe block): CodeMirror's own layers — the find / go-to-line panels (.cm-panels: sticky,
// z-index 300 in @codemirror/view's base theme), the gutters (200), the cursor and selection layers — stay inside the
// editor, below the whole overlay (the palette, 设置, a question, a toast, the tooltip), the recent-files menu, the
// drag-over veil and the narrow window's TOC drawer; and a z-index inside 设置 stays inside 设置, below the toasts.
// Until then .cm-editor formed no stacking context, so an open panel was drawn above all of them and took their clicks.
// The real editor is mounted in the real layout (createLayout), with both panels open; CodeMirror's CSS is the text
// it injects into <head> itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { EventBus, PreviewApi, ThemeApi } from '../src/shared/types';

vi.mock('../src/app/typography', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/typography')>()),
  isFontAvailable: vi.fn(() => true), // no canvas in jsdom
}));

import { chooseDialog, confirmDialog } from '../src/app/dialogs';
import { createLayout, disposeLayout } from '../src/app/layout';
import { createPerfOverlay } from '../src/app/perfOverlay';
import { createSettingsPanel } from '../src/app/settingsPanel';
import { createToasts } from '../src/app/toast';
import { installTooltips } from '../src/app/tooltip';
import { createTypography } from '../src/app/typography';
import { createEditor, disposeEditor } from '../src/editor/createEditor';
import { createPalette, disposePalette } from '../src/editor/palette';
import { createBus } from '../src/shared/bus';
import { createFakeRegistry, installLayoutStubs } from './editor.helpers';

installLayoutStubs();

// ---------------------------------------------------------------- the CSS text
interface Rule { file: string; selectors: string[]; decls: Map<string, string>; media: string | null }

/** Top-level commas only (not those inside :is( … ) / :not( … ) / :has( … )). */
const splitSelectors = (head: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(head.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(head.slice(from).trim());
  return out.filter(Boolean);
};

/** Style rules of one file, @media / @supports blocks included (with their condition); other at-rules skipped. */
const parseCss = (file: string, text: string): Rule[] => {
  const rules: Rule[] = [];
  const walk = (s: string, media: string | null): void => {
    let i = 0;
    for (;;) {
      const open = s.indexOf('{', i);
      if (open < 0) return;
      const head = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      let quote: string | null = null;
      for (; j < s.length && depth > 0; j++) {
        const c = s[j];
        if (quote) {
          if (c === '\\') j++;
          else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '{') depth++;
        else if (c === '}') depth--;
      }
      const body = s.slice(open + 1, j - 1);
      if (/^@(media|supports)\b/.test(head)) walk(body, head);
      else if (!head.startsWith('@')) {
        const decls = new Map<string, string>();
        for (const d of body.split(';')) {
          const k = d.indexOf(':');
          if (k > 0) decls.set(d.slice(0, k).trim().toLowerCase(), d.slice(k + 1).trim().replace(/\s*!important$/, ''));
        }
        rules.push({ file, selectors: splitSelectors(head), decls, media });
      }
      i = j;
    }
  };
  walk(text.replace(/\/\*[\s\S]*?\*\//g, ''), null);
  return rules;
};

const STYLES = resolve(process.cwd(), 'src/styles');
const RULES: Rule[] = readdirSync(STYLES)
  .filter((f) => f.endsWith('.css'))
  .sort()
  .flatMap((f) => parseCss(f, readFileSync(resolve(STYLES, f), 'utf8')));

/** The one rule whose selector list is exactly `selector` in `file`. */
const rule = (file: string, selector: string): Rule => {
  const found = RULES.filter((r) => r.file === file && r.selectors.length === 1 && r.selectors[0] === selector && !r.media);
  expect(found, `${file}: rule ${selector}`).toHaveLength(1);
  return found[0];
};
const zOf = (r: Rule): number | 'auto' => {
  const v = r.decls.get('z-index');
  if (v === undefined || v === 'auto') return 'auto';
  expect(v, `${r.file} ${r.selectors.join(', ')}: z-index`).toMatch(/^-?\d+$/);
  return Number(v);
};

/** Drops pseudo-elements' rules and the dynamic pseudo-classes (:hover, :focus-visible, :has( … ) …), so a rule that
 *  applies to `el` in SOME state matches. Structural ones (:first-child …) stay. */
const loose = (sel: string): string | null => {
  if (/::|:(before|after)\b/.test(sel)) return null;
  let s = sel;
  for (;;) {
    const m = /:(has|not|is|where)\(/.exec(s);
    if (!m) break;
    let depth = 0;
    let k = m.index + m[0].length - 1;
    for (; k < s.length; k++) {
      if (s[k] === '(') depth++;
      else if (s[k] === ')' && --depth === 0) break;
    }
    s = s.slice(0, m.index) + s.slice(k + 1);
  }
  s = s.replace(/:(hover|focus|focus-visible|focus-within|active|checked|disabled|enabled|visited|link|placeholder-shown)\b/g, '').trim();
  return s === '' ? '*' : s.replace(/([>+~])\s*$/, '$1 *');
};
/** The rules that can apply to `el`, from every file. */
const rulesFor = (el: Element): Rule[] =>
  RULES.filter((r) =>
    r.selectors.some((sel) => {
      const l = loose(sel);
      if (!l) return false;
      try {
        return el.matches(l);
      } catch {
        return false;
      }
    }),
  );
/** position and z-index of `el` from the CSS text; more than one value for either is an error (no cascade here). */
const layer = (el: Element): { position: string; z: number | 'auto'; from: string[] } => {
  const rs = rulesFor(el);
  const pos = new Set(rs.map((r) => r.decls.get('position')).filter((v): v is string => !!v));
  const zs = new Set(rs.map((r) => (r.decls.has('z-index') ? zOf(r) : null)).filter((v) => v !== null));
  const what = `${el.className}: ${rs.map((r) => `${r.file} ${r.selectors.join(', ')}`).join(' | ')}`;
  expect(pos.size, `${what} — one position`).toBeLessThanOrEqual(1);
  expect(zs.size, `${what} — one z-index`).toBeLessThanOrEqual(1);
  return { position: [...pos][0] ?? 'static', z: ([...zs][0] ?? 'auto') as number | 'auto', from: rs.map((r) => `${r.file} ${r.selectors.join(', ')}`) };
};

/** The overlay's rendered children from bottom to top (CSS 2.1 Appendix E, one stacking context): every child must be
 *  positioned; ordered by z-index (auto = 0), equal values by tree order. */
const paintOrder = (overlay: HTMLElement): string[] => {
  const kids = [...overlay.children].filter((k) => !(k as HTMLElement).hidden);
  const rows = kids.map((k, i) => ({ k, i, ...layer(k) }));
  for (const r of rows) expect(r.position, `${r.k.className} is positioned`).toMatch(/^(absolute|fixed|relative|sticky)$/);
  rows.sort((a, b) => (a.z === 'auto' ? 0 : a.z) - (b.z === 'auto' ? 0 : b.z) || a.i - b.i);
  return rows.map((r) => String(r.k.className).split(' ')[0]);
};

// ---------------------------------------------------------------- the overlay as App builds it
const theme: ThemeApi = { get: () => 'system', set: () => {}, resolved: () => 'light', onChange: () => () => {} };
const offs: Array<() => void> = [];

/** App's overlay: the palette (createApp), the toasts' host (createApp), the perf panel (?perf=1, at startup), the
 *  tooltip (lazily, at its first show, on a toolbar button). */
function build(o: { perf?: boolean } = {}) {
  const header = document.createElement('header');
  header.className = 'mdr-toolbar';
  const save = document.createElement('button');
  save.className = 'mdr-toolbar__btn';
  save.dataset.tip = '保存';
  header.append(save);
  const overlay = document.createElement('div');
  overlay.className = 'mdr-overlay';
  document.body.append(header, overlay);
  const registry = createFakeRegistry();
  registry.register({ id: 'edit.heading6', title: '标题 6', scope: 'editor', run() {} });
  const palette = createPalette(overlay, registry);
  const toasts = createToasts(overlay);
  if (o.perf) {
    const bus = { on: () => () => {}, emit: () => {} } as unknown as EventBus;
    const preview = { el: document.createElement('div'), blockCount: () => 0 } as unknown as PreviewApi;
    const perf = createPerfOverlay({ parent: overlay, bus, preview, workerIdle: () => true });
    offs.push(() => perf.dispose());
  }
  const tips = installTooltips(header, overlay);
  offs.push(() => tips.dispose());
  /** Shows the tooltip of the toolbar button (created at its first show). */
  const showTip = (): void => {
    save.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: null, pointerType: 'mouse' }));
    vi.advanceTimersByTime(450);
    expect(overlay.querySelector('.mdr-tooltip.is-visible')).not.toBeNull();
  };
  const settings = (): ReturnType<typeof createSettingsPanel> => {
    const typography = createTypography({ local: null, session: null });
    const panel = createSettingsPanel({ overlay, theme, typography });
    offs.push(() => panel.dispose(), () => typography.dispose());
    return panel;
  };
  return { overlay, palette, toasts, showTip, settings };
}

/** Answers the question on screen with the button labelled `label`. */
const answer = (label: string): void => {
  const b = [...document.querySelectorAll<HTMLButtonElement>('.mdr-dialog__btn')].find((x) => x.textContent === label);
  expect(b, `button ${label}`).toBeTruthy();
  b!.click();
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.replaceChildren();
});
afterEach(() => {
  for (const f of offs.splice(0)) f();
  vi.useRealTimers();
  document.body.replaceChildren();
});

// ---------------------------------------------------------------- tests
describe('the question stacks above the palette and every other overlay, below the tooltip (CSS text)', () => {
  it('.mdr-dialog-backdrop is positioned and has an integer z-index above the palette (1000) and below the tooltip (1100)', () => {
    const q = rule('layout.css', '.mdr-dialog-backdrop');
    expect(q.decls.get('position')).toMatch(/^(absolute|fixed)$/);
    const z = zOf(q);
    expect(typeof z, 'the question has a z-index (none = tree order, under the palette)').toBe('number');
    const palette = zOf(rule('editor.css', '.mdr-palette'));
    const tooltip = zOf(rule('tooltip.css', '.mdr-tooltip'));
    expect([palette, tooltip]).toEqual([1000, 1100]);
    // Strictly: a tie with the palette would rest on the palette being the overlay's first child.
    expect(z as number).toBeGreaterThan(palette as number);
    expect(z as number).toBeLessThan(tooltip as number);
    expect(z as number).toBeGreaterThan(zOf(rule('layout.css', '.mdr-perf')) as number);
  });

  it('no other rule in src/styles gives the question (or its box) a z-index or a position', () => {
    const others = RULES.filter(
      (r) => r.selectors.some((s) => /\.mdr-dialog(-backdrop)?\b(?![-_])/.test(s)) && (r.decls.has('z-index') || r.decls.has('position')),
    );
    expect(others.map((r) => `${r.file} ${r.selectors.join(', ')}${r.media ? ` ${r.media}` : ''}`)).toEqual(['layout.css .mdr-dialog-backdrop']);
  });

  it('设置 and the toasts have no z-index (the toasts above 设置 by DOM order), and nothing inside 设置 reaches the question', () => {
    expect(zOf(rule('settings.css', '.mdr-settings-backdrop'))).toBe('auto');
    expect(zOf(rule('layout.css', '.mdr-toasts'))).toBe('auto');
    // 设置's backdrop forms no stacking context; the panel does since fix round 4c (isolation), and the question's
    // value stays out of reach either way.
    const q = zOf(rule('layout.css', '.mdr-dialog-backdrop')) as number;
    for (const r of RULES.filter((x) => x.file === 'settings.css' && x.decls.has('z-index'))) {
      expect(zOf(r) === 'auto' ? 0 : (zOf(r) as number), `${r.selectors.join(', ')}`).toBeLessThan(q);
    }
  });
});

describe('paint order of the overlay as the real modules build it', () => {
  it('the palette open: a discard question (confirmDialog) is drawn above the palette, the perf panel and the toasts, under the tooltip', async () => {
    const s = build({ perf: true });
    s.palette.open();
    s.toasts.show({ text: '已切换主题' });
    s.showTip();
    expect(paintOrder(s.overlay), 'no question up: unchanged').toEqual(['mdr-toasts', 'mdr-perf', 'mdr-palette', 'mdr-tooltip']);
    const p = confirmDialog(s.overlay, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true });
    expect(paintOrder(s.overlay)).toEqual(['mdr-toasts', 'mdr-perf', 'mdr-palette', 'mdr-dialog-backdrop', 'mdr-tooltip']);
    answer('取消');
    await expect(p).resolves.toBe(false);
    expect(paintOrder(s.overlay)).toEqual(['mdr-toasts', 'mdr-perf', 'mdr-palette', 'mdr-tooltip']);
  });

  it('the palette open: the desktop close question (chooseDialog) is drawn above the palette', async () => {
    const s = build();
    s.palette.open();
    const p = chooseDialog(s.overlay, {
      text: '文档「a.md」有未保存的更改，是否保存？',
      choices: [{ id: 'discard', label: '不保存', kind: 'danger' }, { id: 'cancel', label: '取消' }, { id: 'save', label: '保存', kind: 'primary' }],
      defaultId: 'save',
      cancelId: 'cancel',
    });
    expect(paintOrder(s.overlay)).toEqual(['mdr-toasts', 'mdr-palette', 'mdr-dialog-backdrop']);
    answer('取消');
    await expect(p).resolves.toBe('cancel');
  });

  it('设置 open: the toasts above 设置, a question above both, the tooltip on top', async () => {
    const s = build();
    s.showTip();
    const panel = s.settings();
    panel.open();
    s.toasts.show({ text: '预览可编辑：开', kind: 'info' });
    expect(paintOrder(s.overlay), 'no question up: unchanged').toEqual(['mdr-settings-backdrop', 'mdr-toasts', 'mdr-tooltip']);
    const p = confirmDialog(s.overlay, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true });
    expect(paintOrder(s.overlay)).toEqual(['mdr-settings-backdrop', 'mdr-toasts', 'mdr-dialog-backdrop', 'mdr-tooltip']);
    answer('丢弃');
    await expect(p).resolves.toBe(true);
    expect(panel.isOpen()).toBe(true);
  });
});

// The outside-press round (2026-12-20): a press on the question's backdrop does nothing — it neither answers the question
// nor reaches the palette or 设置 under it, which stay open; the question keeps the keyboard. Until then it answered the
// question's cancel id.
describe("a press on the question's backdrop, the palette or 设置 under it (CONTRACT §12.7)", () => {
  /** A primary click on `el`: whether its mousedown and its mouseup were default-prevented. */
  const click = (el: Element): boolean[] =>
    ['mousedown', 'mouseup', 'click'].map((type) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1 });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    }).slice(0, 2);

  it('the palette open: nothing — the question stays up with the keyboard, the palette stays open under it; 取消 then answers', async () => {
    const s = build();
    s.palette.open();
    const p = confirmDialog(s.overlay, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true });
    const backdrop = s.overlay.querySelector('.mdr-dialog-backdrop')!;
    const asked = document.activeElement;
    expect(backdrop.contains(asked), 'setup: the question has the keyboard').toBe(true);
    expect(click(backdrop), "the backdrop's mousedown and mouseup are default-prevented").toEqual([true, true]);
    vi.advanceTimersByTime(0);
    expect(backdrop.isConnected, 'the question stays up').toBe(true);
    expect(document.activeElement, 'with the keyboard').toBe(asked);
    expect(s.palette.isOpen(), 'the palette under it stays open').toBe(true);
    expect(paintOrder(s.overlay)).toEqual(['mdr-toasts', 'mdr-palette', 'mdr-dialog-backdrop']);
    answer('取消');
    await expect(p).resolves.toBe(false);
    expect(s.palette.isOpen()).toBe(true);
  });

  it('设置 open: nothing — the question stays up with the keyboard, 设置 stays open under it; 取消 then answers', async () => {
    const s = build();
    const panel = s.settings();
    panel.open();
    const p = chooseDialog(s.overlay, {
      text: '文档「a.md」有未保存的更改，是否保存？',
      choices: [{ id: 'discard', label: '不保存', kind: 'danger' }, { id: 'cancel', label: '取消' }, { id: 'save', label: '保存', kind: 'primary' }],
      defaultId: 'save',
      cancelId: 'cancel',
    });
    const backdrop = s.overlay.querySelector('.mdr-dialog-backdrop')!;
    const asked = document.activeElement;
    expect(backdrop.contains(asked), 'setup: the question has the keyboard').toBe(true);
    expect(click(backdrop), "the backdrop's mousedown and mouseup are default-prevented").toEqual([true, true]);
    vi.advanceTimersByTime(0);
    expect(backdrop.isConnected, 'the question stays up').toBe(true);
    expect(document.activeElement, 'with the keyboard').toBe(asked);
    expect(panel.isOpen(), '设置 under it stays open').toBe(true);
    answer('取消');
    await expect(p).resolves.toBe('cancel');
    expect(panel.isOpen()).toBe(true);
  });
});

// ---------------------------------------------------------------- fix round 4c: the editor's own layers
// A paint model for any two elements of the page (CSS 2.1 Appendix E, with today's stacking-context triggers): each is
// drawn in the nearest stacking context both sit in, at the level of the outermost context it sits in there (its
// z-index, auto = 0; a box in flow, neither positioned nor a context, below 0), equal levels in tree order. Every rule
// that can apply in some state counts (the app's CSS text, CodeMirror's injected CSS, the inline style): a z-index that
// can show up at all is taken into account, and `paintsAbove` must hold for every value either side can take.
type Item = { el: Element; after?: boolean };
/** CodeMirror's CSS as it injects it (a <style> in <head>), read after the editor is mounted. */
let CM_RULES: Rule[] = [];

/** Memoised per element (the DOM does not change while one test measures; buildApp clears it). */
const DECLS = new Map<string, WeakMap<Element, Map<string, Set<string>>>>([['', new WeakMap()], ['after', new WeakMap()]]);
const declsOf = (it: Item): Map<string, Set<string>> => {
  const memo = DECLS.get(it.after ? 'after' : '')!;
  const known = memo.get(it.el);
  if (known) return known;
  const out = new Map<string, Set<string>>();
  memo.set(it.el, out);
  const add = (k: string, v: string): void => {
    const s = out.get(k) ?? new Set<string>();
    s.add(v.trim());
    out.set(k, s);
  };
  for (const r of [...RULES, ...CM_RULES]) {
    const hit = r.selectors.some((sel) => {
      const pseudo = /::?after$/.test(sel);
      if (pseudo !== !!it.after) return false;
      const l = loose(pseudo ? sel.replace(/::?after$/, '') : sel);
      if (!l) return false;
      try {
        return it.el.matches(l);
      } catch {
        return false;
      }
    });
    if (hit) for (const [k, v] of r.decls) add(k, v);
  }
  const st = it.after ? null : (it.el as HTMLElement).style;
  if (st) for (let i = 0; i < st.length; i++) add(st[i], st.getPropertyValue(st[i]));
  return out;
};
const values = (it: Item, k: string): string[] => [...(declsOf(it).get(k) ?? [])];
const positioned = (it: Item): boolean => values(it, 'position').some((v) => v !== 'static');
/** A flex or grid item: z-index applies to it without a position. */
const flexItem = (it: Item): boolean => {
  const parent = it.after ? it.el : it.el.parentElement;
  return !!parent && values({ el: parent }, 'display').some((v) => /flex|grid/.test(v));
};
const zValues = (it: Item): number[] => values(it, 'z-index').filter((v) => v !== 'auto').map(Number);
const isStacking = (it: Item): boolean => {
  if (!it.after && it.el === it.el.ownerDocument.documentElement) return true;
  const any = (k: string, ok: (v: string) => boolean): boolean => values(it, k).some(ok);
  const notNone = (v: string): boolean => v !== '' && v !== 'none';
  if (any('position', (v) => v === 'fixed' || v === 'sticky')) return true;
  if (zValues(it).length && (positioned(it) || flexItem(it))) return true;
  if (any('isolation', (v) => v === 'isolate')) return true;
  if (any('opacity', (v) => parseFloat(v) < 1)) return true;
  for (const k of ['transform', 'translate', 'scale', 'rotate', 'perspective', 'filter', 'backdrop-filter', 'clip-path', 'mask', 'mask-image', '-webkit-mask-image']) {
    if (any(k, notNone)) return true;
  }
  if (any('mix-blend-mode', (v) => v !== 'normal')) return true;
  if (any('contain', (v) => /layout|paint|strict|content/.test(v))) return true;
  if (any('container-type', (v) => /size/.test(v))) return true;
  return any('will-change', (v) => /transform|translate|scale|rotate|opacity|filter|perspective|clip-path|mask|isolation|mix-blend-mode|z-index|position|contain/.test(v));
};
/** The levels an item can be drawn at in its stacking context. */
const levels = (it: Item): number[] => {
  const zs = positioned(it) || flexItem(it) ? zValues(it) : [];
  const ctx = positioned(it) || isStacking(it);
  const out = [...zs];
  if (!zs.length || values(it, 'z-index').includes('auto')) out.push(ctx ? 0 : -0.5);
  return out;
};
/** The item, then every ancestor that forms a stacking context, up to <html>. */
const chainOf = (it: Item): Item[] => {
  const out: Item[] = [it];
  for (let p: Element | null = it.after ? it.el : it.el.parentElement; p; p = p.parentElement) if (isStacking({ el: p })) out.push({ el: p });
  return out;
};
const same = (a: Item, b: Item): boolean => a.el === b.el && !!a.after === !!b.after;
/** `a` comes after `b` in tree order (a ::after follows its element's subtree). */
const later = (a: Item, b: Item): boolean => {
  if (a.el === b.el) return !!a.after && !b.after;
  if (a.after && a.el.contains(b.el)) return true;
  if (b.after && b.el.contains(a.el)) return false;
  return !!(b.el.compareDocumentPosition(a.el) & Node.DOCUMENT_POSITION_FOLLOWING);
};
/** `top` is drawn above `under` where the two overlap, whatever value each z-index takes. */
const paintsAbove = (top: Item, under: Item): boolean => {
  const a = chainOf(top);
  const b = chainOf(under);
  for (let i = 1; i < a.length; i++) {
    const j = b.findIndex((x, k) => k >= 1 && same(x, a[i]));
    if (j < 0) continue;
    const ra = a[i - 1];
    const rb = b[j - 1];
    if (same(ra, rb)) throw new Error('one item is inside the other');
    const la = Math.min(...levels(ra));
    const lb = Math.max(...levels(rb));
    return la > lb || (la === lb && Math.min(...levels(ra)) === Math.max(...levels(ra)) && later(ra, rb));
  }
  throw new Error('no common stacking context');
};
const name = (it: Item): string => {
  const e = it.el;
  const cls = typeof e.className === 'string' ? e.className.split(/\s+/).filter((c) => /^[a-z]/i.test(c)).slice(0, 2).join('.') : '';
  return `${e.tagName.toLowerCase()}${cls ? '.' + cls : ''}${e.getAttribute('name') ? `[name=${e.getAttribute('name')}]` : ''}${it.after ? '::after' : ''}`;
};

/** The app as App builds it — layout, the real editor with 查找 and 跳转到行 open — plus every overlay and menu. */
function buildApp() {
  const root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  const layout = createLayout(root);
  const registry = createFakeRegistry();
  const editor = createEditor({ parent: layout.els.editor, bus: createBus(), registry, theme: 'light' });
  editor.setDoc('# 一\n\npara one\n\n## 二\n\npara two\n');
  registry.run('edit.find');
  registry.run('edit.gotoLine');
  CM_RULES = [...document.head.querySelectorAll('style')].flatMap((s, i) => parseCss(`codemirror-${i}`, s.textContent ?? ''));
  const { overlay, toolbar, toc } = layout.els;
  // The toolbar: one button with a tip, and the file chip with its recent-files menu open (App's createFileMenu).
  const bold = document.createElement('button');
  bold.className = 'mdr-toolbar__btn';
  bold.dataset.tip = '加粗';
  const chip = document.createElement('span');
  chip.className = 'mdr-toolbar__file';
  const menu = document.createElement('ul');
  menu.className = 'mdr-recent';
  for (const label of ['打开…', 'a.md']) {
    const li = document.createElement('li');
    li.className = 'mdr-recent__item';
    li.textContent = label;
    menu.append(li);
  }
  chip.append(menu);
  toolbar.append(bold, chip);
  // The TOC (open; a narrow window floats it over the editor) and the drag-over veil.
  const nav = document.createElement('nav');
  nav.className = 'mdr-toc';
  const entry = document.createElement('a');
  entry.className = 'mdr-toc__item mdr-toc__item--h1';
  entry.textContent = '一';
  nav.append(entry);
  toc.append(nav);
  root.classList.add('is-dragover');
  // The overlay, in App's order: the palette and the toasts at startup, the tooltip at its first show, then 设置
  // (inserted before the toasts) and a question.
  const palette = createPalette(overlay, registry);
  palette.open();
  const toasts = createToasts(overlay);
  toasts.show({ text: '仅支持打开 Markdown 文本文件', kind: 'error' });
  const tips = installTooltips(toolbar, overlay);
  bold.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: null, pointerType: 'mouse' }));
  vi.advanceTimersByTime(450);
  const typography = createTypography({ local: null, session: null });
  const settings = createSettingsPanel({ overlay, theme, typography });
  settings.open();
  const question = confirmDialog(overlay, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true });
  offs.push(
    () => answer('取消'),
    () => void question,
    () => settings.dispose(),
    () => typography.dispose(),
    () => tips.dispose(),
    () => disposePalette(palette),
    () => disposeEditor(editor),
    () => disposeLayout(layout),
  );
  const q = <T extends Element>(scope: ParentNode, sel: string): T => {
    const e = scope.querySelector<T>(sel);
    expect(e, sel).not.toBeNull();
    return e!;
  };
  return { root, layout, editor, q };
}

describe("CodeMirror's own layers stay below the overlay and the app's menus (fix round 4c)", () => {
  it('the editor is mounted with both panels open, and CodeMirror stacks its own parts with z-index', () => {
    const { layout, q } = buildApp();
    const ed = q(layout.els.editor, '.cm-editor');
    expect(CM_RULES.length, "CodeMirror's injected CSS").toBeGreaterThan(20);
    const top = q(ed, '.cm-panels.cm-panels-top');
    const bottom = q(ed, '.cm-panels.cm-panels-bottom');
    q(top, '.cm-search');
    q(bottom, '.cm-goto-line');
    // What the containment is about: z-indexes CodeMirror gives its parts (300, 200, inline layer values …).
    expect(zValues({ el: top })).toEqual([300]);
    expect(values({ el: top }, 'position')).toEqual(['sticky']);
    expect(zValues({ el: q(ed, '.cm-gutters') })).toEqual([200]);
    expect(zValues({ el: q(ed, '.cm-cursorLayer') }).length).toBe(1);
  });

  it("every CodeMirror layer is confined to a stacking context inside the editor pane, at level 0 or below in the page", () => {
    const { layout, q } = buildApp();
    const ed = q(layout.els.editor, '.cm-editor');
    const layers = [...ed.querySelectorAll('*')].filter((e) => isStacking({ el: e }) || zValues({ el: e }).length).map((el) => ({ el }));
    for (const sel of ['.cm-panels-top', '.cm-panels-bottom', '.cm-scroller', '.cm-gutters', '.cm-selectionLayer', '.cm-cursorLayer']) {
      expect(layers.some((l) => l.el.matches(sel)), `${sel} is among the layers`).toBe(true);
    }
    const escaped = layers
      .map((l) => {
        const ch = chainOf(l);
        const outer = ch[ch.length - 2]; // the outermost context below <html>, or the layer itself
        return { layer: name(l), outer: name(outer), inPane: layout.els.editor.contains(outer.el), level: Math.max(...levels(outer)) };
      })
      .filter((x) => !x.inPane || x.level > 0);
    expect(escaped, 'layers whose z-index competes in the page itself').toEqual([]);
  });

  it('the palette, 设置, a question, a toast, the tooltip, the recent-files menu, the drag-over veil and the narrow TOC drawer paint above every CodeMirror layer and panel control', () => {
    const { root, layout, q } = buildApp();
    const ed = q(layout.els.editor, '.cm-editor');
    const ov = layout.els.overlay;
    const under: Item[] = [
      ...[...ed.querySelectorAll('*')].filter((e) => isStacking({ el: e }) || zValues({ el: e }).length || positioned({ el: e })).map((el) => ({ el })),
      { el: q(ed, '.cm-search input[name=search]') },
      { el: q(ed, '.cm-search button[name=replaceAll]') },
      { el: q(ed, '.cm-goto-line input') },
    ];
    const tops: Item[] = [
      { el: q(ov, '.mdr-palette') },
      { el: q(ov, '.mdr-palette__input') },
      { el: q(ov, '.mdr-palette__item') },
      { el: q(ov, '.mdr-settings') },
      { el: q(ov, '.mdr-settings__title') },
      { el: q(ov, '.mdr-settings__seg-item') },
      { el: q(ov, '.mdr-dialog-backdrop') },
      { el: q(ov, '.mdr-dialog__btn') },
      { el: q(ov, '.mdr-toast') },
      { el: q(ov, '.mdr-toast__close') },
      { el: q(ov, '.mdr-tooltip') },
      { el: q(layout.els.toolbar, '.mdr-recent') },
      { el: q(layout.els.toolbar, '.mdr-recent__item') },
      { el: root, after: true },
      { el: layout.els.toc },
      { el: q(layout.els.toc, '.mdr-toc__item') },
    ];
    expect(declsOf({ el: root, after: true }).get('z-index'), 'the veil is the ::after of .mdr-app.is-dragover').toEqual(new Set(['60']));
    expect(zValues({ el: layout.els.toc }), 'the narrow-window TOC drawer').toEqual([70]);
    const wrong: string[] = [];
    for (const t of tops) for (const u of under) if (!paintsAbove(t, u)) wrong.push(`${name(t)} under ${name(u)}`);
    expect(wrong).toEqual([]);
  });

  it("CodeMirror's own order is kept inside the editor: the panels above the gutters and the cursor, the gutters above the text", () => {
    const { layout, q } = buildApp();
    const ed = q(layout.els.editor, '.cm-editor');
    const top = { el: q(ed, '.cm-panels-top') };
    const bottom = { el: q(ed, '.cm-panels-bottom') };
    const gutters = { el: q(ed, '.cm-gutters') };
    const cursor = { el: q(ed, '.cm-cursorLayer') };
    const line = { el: q(ed, '.cm-line') };
    for (const p of [top, bottom]) for (const u of [gutters, cursor, line]) expect(paintsAbove(p, u), `${name(p)} above ${name(u)}`).toBe(true);
    expect(paintsAbove(gutters, line)).toBe(true);
    expect(paintsAbove(cursor, line)).toBe(true);
  });

  it('a z-index inside 设置 stays inside 设置: a toast paints above every part of the panel, a focused 主题 / 行高 segment included', () => {
    const { layout, q } = buildApp();
    const ov = layout.els.overlay;
    const seg = { el: q(ov, '.mdr-settings__seg-item') };
    expect(zValues(seg), 'the focused segment is raised above its neighbours').toEqual([1]);
    const parts = [...q(ov, '.mdr-settings').querySelectorAll('*')].map((el) => ({ el }));
    const wrong: string[] = [];
    for (const t of [{ el: q(ov, '.mdr-toast') }, { el: q(ov, '.mdr-toast__close') }]) for (const u of [seg, ...parts]) if (!paintsAbove(t, u)) wrong.push(`${name(t)} under ${name(u)}`);
    expect(wrong).toEqual([]);
  });
});
