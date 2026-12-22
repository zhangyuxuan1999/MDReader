// src/app/settingsPanel.ts — 设置 (⌘,, CONTRACT §12.6): the less-used options — theme, the reading fonts, the
// default font size, line height, 预览可编辑 — in one small panel, applied as they change (no OK / Cancel).
//
// Built on every open and removed on close: a closed panel has no DOM and no listener. It is deliberately NOT a
// `.mdr-dialog`. The app's questions (discard / close) can be raised while it is up and must stack above it: they do by
// their own backdrop's z-index 1050 (CONTRACT §12.7, fix round 4b; this backdrop has none), and every key handler lives
// on the panel itself: a key or focus listener on document / window would keep acting while a question above it has
// focus (Escape closing the panel underneath, a Tab trap or a focusin pull-back stealing focus from the question). The
// panel root is focusable (tabindex -1), so a click on any of its text keeps focus inside. While the panel is open
// shortcuts.ts gives it every key the app binds, wherever the focus is (OWNED_BY_OVERLAY), so no global shortcut acts
// behind it. A press on the backdrop, outside the panel, does nothing, with any mouse button (CONTRACT §12.7): the panel
// stays up with the keyboard where it was, and closes by 完成, Escape or close(); src/editor/overlayPress.ts
// (installBackdropShield) keeps all of that press from the page, and on the web a back or forward press there does not
// go back or forward where a page can stop that (§12.7). Until this rule it closed the panel as Escape does.
// A press inside the panel is the browser's, but for the back and forward buttons, which go nowhere (the same module,
// the in-box round): pressed inside the panel, wherever they are released — on a toast, outside the window, after the
// panel closed — the web page does not go back or forward (CONTRACT §12.7 says in which browsers a page can stop that).
// Not covered: a press that goes down on a toast or, with ?perf=1, the perf panel, which paint above the panel outside
// its backdrop, and is released outside that backdrop too, on the toast or the perf panel itself included (§12.7).
import '../styles/settings.css';
import type { ThemeApi, ThemePref } from '../shared/types';
import { IS_MAC, formatShortcut, matchShortcut } from '../shared/keys';
import { installBackdropShield } from '../editor/overlayPress';
import {
  BODY_FONTS,
  CODE_FONTS,
  FONT_SIZE,
  LINE_HEIGHTS,
  isFontAvailable,
  sanitizeFontFamily,
  type FontChoice,
  type TypographyApi,
  type TypographyPrefs,
  type TypographyState,
} from './typography';

/** The in-preview editing toggle as the panel sees it (App adapts src/app/previewEdit.ts to this). */
export interface PreviewEditSwitch {
  isOn(): boolean;
  set(on: boolean): void;
  /** Reports the true state after every change, including an enable that failed (false). */
  onChange(fn: (on: boolean) => void): () => void;
}

export interface SettingsPanelDeps {
  /** The app overlay (LayoutEls.overlay); the panel's backdrop is appended to it on open. */
  overlay: HTMLElement;
  theme: ThemeApi;
  typography: TypographyApi;
  /** Absent → no 编辑 section. */
  previewEdit?: PreviewEditSwitch | null;
  /** Installed families for the custom-font suggestions (desktop only); called once per open, failures ignored. */
  listFonts?: () => Promise<string[]>;
  /** The toolbar's rect: from 720 px up the panel hangs 8 px below it, at the right. */
  anchor?: () => DOMRect | null;
  /** 分栏 (review fix round, lead): the viewport x of the editor pane's left edge. From 720 px up the panel then hangs
   *  over the editor instead of the right edge, so the rendered preview stays in view; null → the right edge. Read
   *  on open and on window resize. */
  align?: () => { left: number } | null;
  /** Called on close with that element when the element focused before open cannot take the focus back: it left the
   *  document meanwhile, or it is still there but no longer focusable (the block of a preview-edit session, which ⌘,
   *  commits: it stays in place without its contenteditable). App decides from it where the keyboard goes (CONTRACT
   *  §12.6 (c): a block of the preview, in the document or not, keeps the focus on <body>; anything else gives the
   *  editor the focus at its caret). Never when it was <body> (the reader had clicked the preview): the focus then stays
   *  on <body>, so Space and PageDown keep paging the preview instead of typing into the editor at its old caret. */
  restoreFocus?: (prev: Element) => void;
}

export interface SettingsPanelApi {
  /**
   * `focusBefore` (default: the element focused now) is where the keyboard was before the command that opens the
   * panel moved it. App's view.settings commits a live preview-edit session first, and Chromium takes the focus from
   * the session's block the moment it stops being editable: by open() the focus is on <body>, which close would read
   * as "the reader had clicked the preview" and leave there. Given the block, close hands it to App's fallback by the
   * rule of teardown below.
   */
  open(focusBefore?: Element | null): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/** Below this viewport width the panel is centred. From it up the panel hangs under the toolbar at the right, so
 *  most of the reading column stays in view while its typography changes (a centred panel hid 60–65 % of it); in
 *  分栏 it hangs over the editor instead (`align`), so the rendered preview stays in view. */
const ANCHORED_MIN_WIDTH = 720;
const ANCHOR_GAP = 8;
/** The anchored panel's width and its distance to the window edges and to the editor's left edge: settings.css gives
 *  it `width: min(400px, calc(100vw - 24px))` and `right: 12px`. */
const ANCHORED_WIDTH = 400;
const EDGE = 12;
/** Top of the anchored panel without a toolbar rect: a one-line toolbar (45 px) plus the gap, rounded up. */
const FALLBACK_TOP = 56;
const CUSTOM = 'custom:';

const T = {
  title: '设置',
  appearance: '外观',
  theme: '主题',
  text: '文字',
  bodyFont: '正文字体',
  codeFont: '代码字体',
  // The UI font stack (tokens.css) resolves to PingFang SC on macOS: say which font "default" is.
  defaultBodyFont: IS_MAC ? '系统默认（苹方）' : '系统默认',
  defaultCodeFont: '系统默认',
  custom: '自定义…',
  customBody: '自定义正文字体',
  customCode: '自定义代码字体',
  customPlaceholder: '例如 LXGW WenKai 或 霞鹜文楷',
  notInstalled: '（未安装）',
  // Stock macOS lists Kaiti in 字体册 without installing it; elsewhere there is nothing to point at.
  kaiHint: IS_MAC ? '楷体需先在「字体册」App 中下载「楷体-简」' : '楷体未安装',
  fontMissing: '未找到该字体，正在使用系统默认',
  size: '默认字号',
  smaller: '减小默认字号',
  larger: '增大默认字号',
  windowSize: (n: number): string => `当前窗口临时为 ${n}`,
  adopt: '设为默认',
  lineHeight: '行高',
  // A− is 减小字号 (Mod--), A+ is 增大字号 (Mod-=): the shortcuts in the same order as the buttons they name.
  sizeHint: `新窗口和下次启动都用这里的字号。工具栏的 A− / A+（${formatShortcut('Mod--')} / ${formatShortcut('Mod-=')}）只临时调整当前窗口：新建或打开文件时保持，关闭窗口或退出后恢复。`,
  reset: '恢复初始设置',
  resetLabel: '将字体、默认字号、行高恢复为初始设置',
  edit: '编辑',
  previewEdit: '预览可编辑（实验性）',
  done: '完成',
};

const THEMES: ReadonlyArray<readonly [ThemePref, string]> = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];
/** In LINE_HEIGHTS order (1.5 / 1.75 / 2). */
const LINE_HEIGHT_LABELS = ['紧凑', '标准', '宽松'];

type FontKey = 'bodyFont' | 'codeFont';

interface FontRow {
  key: FontKey;
  presets: readonly FontChoice[];
  select: HTMLSelectElement;
  /** The custom field and its note; shown while the select is on 自定义…. */
  custom: HTMLElement;
  field: HTMLInputElement;
  note: HTMLElement;
  /** What the panel last wrote into the field: any other value is input the user has not applied yet. */
  shown: string;
  /** A sync skipped this row because its field had focus; it is refreshed when the field loses it. */
  stale: boolean;
}

interface Ui {
  backdrop: HTMLElement;
  root: HTMLElement;
  themeRadios: HTMLInputElement[];
  fonts: FontRow[];
  size: HTMLInputElement;
  sizeShown: string;
  sizeStale: boolean;
  smaller: HTMLButtonElement;
  larger: HTMLButtonElement;
  /** The 默认字号 control cell: the window-size line goes under the stepper. */
  sizeCell: HTMLElement;
  windowLine: HTMLElement | null;
  windowText: HTMLElement | null;
  lineHeights: HTMLInputElement[];
  editSwitch: HTMLInputElement | null;
  /** typography.state() as of the last sync: a sync rewrites only what changed since, so a pick of 自定义… that
   *  is still waiting for a name survives a change made with another control. */
  seen: TypographyState;
  prevFocus: HTMLElement | null;
  offs: Array<() => void>;
  placeFrame: number;
}

let panelSeq = 0;

/** Family names of a sanitized list; generic keywords are the unquoted ones. */
const families = (list: string): string[] => list.split(',').map((n) => n.trim()).filter(Boolean);
const unquote = (n: string): string => (n.length >= 2 && n.startsWith('"') && n.endsWith('"') ? n.slice(1, -1) : n);
/** A stored list as the user would type it: `"LXGW WenKai", serif` → `LXGW WenKai, serif`. */
const displayList = (list: string): string => families(list).map(unquote).join(', ');
/** Whether the list renders with something it names (a generic keyword always does). */
const anyInstalled = (list: string): boolean => families(list).some((n) => !n.startsWith('"') || isFontAvailable(unquote(n)));

/**
 * The panel's sequential focus stops in DOM order, as the browser walks them: enabled, not hidden, one stop per radio
 * group (its checked radio, else its first). Only the two ends matter to the Tab trap; native Tab does the rest.
 */
function tabStops(root: HTMLElement): HTMLElement[] {
  const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  const out: HTMLElement[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]'))) {
    if (el.tabIndex < 0 || (el as HTMLButtonElement).disabled || el.closest('[hidden]')) continue;
    if (el instanceof HTMLInputElement && el.type === 'radio') {
      const group = radios.filter((r) => r.name === el.name);
      if (el !== (group.find((r) => r.checked) ?? group[0])) continue;
    }
    out.push(el);
  }
  return out;
}

export function createSettingsPanel(d: SettingsPanelDeps): SettingsPanelApi {
  const doc = d.overlay.ownerDocument;
  const win = doc.defaultView ?? window;
  let ui: Ui | null = null;
  let disposed = false;

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const makeButton = (cls: string, text: string, act: string): HTMLButtonElement => {
    const b = make('button', cls, text);
    b.type = 'button';
    b.dataset.act = act;
    return b;
  };
  const makeOption = (value: string, text: string): HTMLOptionElement => {
    const o = make('option', undefined, text);
    o.value = value;
    return o;
  };
  /** A labelled row: the label column and the control column. */
  const makeRow = (label: HTMLElement, control: HTMLElement, cls = 'mdr-settings__row'): HTMLElement => {
    const row = make('div', cls);
    row.append(label, control);
    return row;
  };
  /** Native radios sharing a name, named by the row label: arrow keys, the group's single Tab stop and its
   *  announcement (「主题 跟随系统 单选按钮 1/3」) come with them. */
  const makeRadios = (name: string, labelledBy: string, items: ReadonlyArray<readonly [string, string]>) => {
    const group = make('div', 'mdr-settings__seg');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', labelledBy);
    const radios = items.map(([value, text]) => {
      const item = make('label', 'mdr-settings__seg-item');
      const r = make('input', 'mdr-settings__seg-input');
      r.type = 'radio';
      r.name = name;
      r.value = value;
      item.append(r, make('span', undefined, text));
      group.append(item);
      return r;
    });
    return { group, radios };
  };
  const makeSection = (id: string, heading: string, rows: HTMLElement[]): HTMLElement => {
    const section = make('section', 'mdr-settings__section');
    const h = make('h3', 'mdr-settings__heading', heading);
    h.id = id;
    section.setAttribute('aria-labelledby', id);
    section.append(h, ...rows);
    return section;
  };

  const focusInside = (u: Ui): boolean => u.root.contains(doc.activeElement);
  /** Runs an update that may remove the focused control (the window-size line after 设为默认): focus then goes to the
   *  panel root instead of falling to <body>, where Escape and the Tab trap would no longer reach the panel. */
  const keepingFocus = (u: Ui, update: () => void): void => {
    const had = focusInside(u);
    update();
    if (had && !focusInside(u)) u.root.focus();
  };

  // ---- writing state into the controls

  const writeSize = (u: Ui, v: number): void => {
    u.sizeShown = String(v);
    u.size.value = u.sizeShown;
    u.sizeStale = false;
  };

  /** The note under the custom field: shown while the applied custom list renders with none of its fonts. */
  const writeNote = (row: FontRow, list: string | null): void => {
    const missing = list !== null && !anyInstalled(list);
    row.note.hidden = !missing;
    // Described only while visible: a hidden description is still read out.
    if (missing) row.field.setAttribute('aria-describedby', row.note.id);
    else row.field.removeAttribute('aria-describedby');
  };

  const writeFont = (row: FontRow, value: string): void => {
    const list = value.startsWith(CUSTOM) ? value.slice(CUSTOM.length) : null;
    row.select.value = list !== null ? 'custom' : row.presets.some((p) => p.id === value) ? value : 'default';
    if (list !== null) {
      row.shown = displayList(list);
      row.field.value = row.shown;
    }
    row.field.removeAttribute('aria-invalid');
    row.custom.hidden = list === null;
    row.stale = false;
    writeNote(row, list);
  };

  const setBound = (b: HTMLButtonElement, atBound: boolean): void => {
    // aria-disabled, never `disabled`: a disabled button drops the focus to <body> (out of the panel).
    if (atBound) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  };

  const writeWindowLine = (u: Ui, s: TypographyState): void => {
    if (s.offset === 0) {
      u.windowLine?.remove();
      u.windowLine = u.windowText = null;
      return;
    }
    if (!u.windowLine || !u.windowText) {
      u.windowLine = make('div', 'mdr-settings__window');
      u.windowText = make('span');
      u.windowLine.append(u.windowText, makeButton('mdr-settings__btn mdr-settings__btn--small', T.adopt, 'adopt'));
      u.sizeCell.append(u.windowLine);
    }
    u.windowText.textContent = T.windowSize(s.size);
  };

  /**
   * Brings the controls in line with the current state. Only what changed since the last sync is rewritten (`all` at
   * build), and never a text field that has focus — the user may be typing in it; it is refreshed when it loses focus.
   */
  const sync = (u: Ui, all: boolean): void => {
    const s = d.typography.state();
    const prev = u.seen;
    u.seen = s;
    keepingFocus(u, () => {
      const pref = d.theme.get();
      for (const r of u.themeRadios) r.checked = r.value === pref;
      for (const row of u.fonts) {
        if (!all && prev.prefs[row.key] === s.prefs[row.key]) continue;
        if (doc.activeElement === row.field) row.stale = true;
        else writeFont(row, s.prefs[row.key]);
      }
      if (all || prev.prefs.fontSize !== s.prefs.fontSize) {
        if (doc.activeElement === u.size) u.sizeStale = true;
        else writeSize(u, s.prefs.fontSize);
      }
      setBound(u.smaller, s.prefs.fontSize <= FONT_SIZE.min);
      setBound(u.larger, s.prefs.fontSize >= FONT_SIZE.max);
      writeWindowLine(u, s);
      for (const r of u.lineHeights) r.checked = Number(r.value) === s.prefs.lineHeight;
    });
  };

  // ---- applying what the user entered

  /** The number applies on change only (Enter, blur, the spinner, arrow keys), never per keystroke: typing 18 would
   *  apply 1 (clamped to 12) and then 18, two relayouts and a visible jump. */
  const commitSize = (u: Ui): void => {
    const cur = d.typography.state().prefs.fontSize;
    const raw = u.size.value.trim();
    const n = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) {
      writeSize(u, cur);
      return;
    }
    const v = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(n)));
    writeSize(u, v);
    if (v !== cur) d.typography.setPrefs({ fontSize: v });
  };

  /** A custom list applies on change, blur or Enter (never per keystroke), through sanitizeFontFamily. */
  const commitCustom = (row: FontRow): void => {
    const current = d.typography.state().prefs[row.key];
    const raw = row.field.value;
    row.field.removeAttribute('aria-invalid');
    if (!raw.trim()) {
      // Emptied: like the number field, show what is applied again (nothing yet after a fresh pick of 自定义…).
      row.shown = current.startsWith(CUSTOM) ? displayList(current.slice(CUSTOM.length)) : '';
      row.field.value = row.shown;
      return;
    }
    const list = sanitizeFontFamily(raw);
    if (list === null) {
      row.field.setAttribute('aria-invalid', 'true');
      return;
    }
    // Rewritten as understood: a dropped invalid name disappears from the field.
    row.shown = displayList(list);
    row.field.value = row.shown;
    if (current !== CUSTOM + list) {
      const p: Partial<TypographyPrefs> = {};
      p[row.key] = CUSTOM + list;
      d.typography.setPrefs(p);
    }
    row.stale = false;
    writeNote(row, list);
  };

  const chooseFont = (row: FontRow): void => {
    const v = row.select.value;
    if (v === 'custom') {
      row.custom.hidden = false;
      // A list typed earlier in this session applies again; an empty field waits for a name.
      commitCustom(row);
      return;
    }
    row.custom.hidden = true;
    if (d.typography.state().prefs[row.key] !== v) {
      const p: Partial<TypographyPrefs> = {};
      p[row.key] = v;
      d.typography.setPrefs(p);
    }
  };

  // ---- events (delegated on the panel; they go away with its DOM)

  const trapTab = (u: Ui, e: KeyboardEvent): void => {
    const stops = tabStops(u.root);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) {
      e.preventDefault();
      return;
    }
    const active = doc.activeElement;
    if (e.shiftKey) {
      if (active === first || active === u.root) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  /** The panel's ONE keydown listener: Escape, Mod-, the Tab trap, and Enter in the two kinds of text field. */
  const onKeyDown = (e: KeyboardEvent): void => {
    const u = ui;
    // An IME composition owns its Escape and Enter (a custom font may be typed in Chinese).
    if (!u || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      // App's document Escape listener would also close the narrow TOC overlay behind the panel.
      e.stopPropagation();
      close();
    } else if (matchShortcut(e, 'Mod-,') && (e.key === ',' || !/^[!-~]$/.test(e.key))) {
      // Read as shortcuts.ts reads it: by its label, and by the US ',' position only for a label outside printable
      // ASCII (Russian ⌘Б). Dvorak ⌘W and Bépo ⌘G sit on that key and stay theirs (⌘W closes the window).
      // macOS Settings never closes on ⌘,: it stays open and keeps the focus, as 设置… from the menu does.
      e.preventDefault();
      focusPanel(u);
    } else if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      // ⌥Tab / ⇧⌥Tab too: Chromium on macOS moves the focus on them, links included (fix round 4e; they left the
      // panel for the document behind it). ⌘Tab and ⌃Tab move no focus there and are left alone.
      trapTab(u, e);
    } else if (e.key === 'Enter') {
      const row = u.fonts.find((r) => r.field === e.target);
      if (e.target === u.size) {
        e.preventDefault();
        commitSize(u);
      } else if (row) {
        e.preventDefault();
        commitCustom(row);
      }
    }
  };

  const onChange = (e: Event): void => {
    const u = ui;
    const t = e.target;
    if (!u || !(t instanceof HTMLElement)) return;
    if (t === u.size) {
      commitSize(u);
      return;
    }
    if (t === u.editSwitch) {
      d.previewEdit?.set(u.editSwitch.checked);
      return;
    }
    const row = u.fonts.find((r) => r.select === t || r.field === t);
    if (row) {
      if (t === row.select) chooseFont(row);
      else commitCustom(row);
      return;
    }
    if (!(t instanceof HTMLInputElement) || !t.checked) return;
    if (u.themeRadios.includes(t)) d.theme.set(t.value as ThemePref);
    else if (u.lineHeights.includes(t)) d.typography.setPrefs({ lineHeight: Number(t.value) });
  };

  /** Blur applies a typed value (Chromium also fires change then; applying twice changes nothing), and refreshes a
   *  field a sync skipped while it had focus. */
  const onFocusOut = (e: FocusEvent): void => {
    const u = ui;
    if (!u) return;
    if (e.target === u.size) {
      if (u.size.value !== u.sizeShown) commitSize(u);
      else if (u.sizeStale) writeSize(u, d.typography.state().prefs.fontSize);
      return;
    }
    const row = u.fonts.find((r) => r.field === e.target);
    if (!row) return;
    if (row.field.value !== row.shown) commitCustom(row);
    else if (row.stale) writeFont(row, d.typography.state().prefs[row.key]);
  };

  const onClick = (e: MouseEvent): void => {
    const u = ui;
    const b = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-act]') : null;
    if (!u || !b) return;
    switch (b.dataset.act) {
      case 'smaller':
      case 'larger': {
        if (b.getAttribute('aria-disabled') === 'true') return;
        // A number typed but not applied yet counts first (a click does not always blur the field).
        if (u.size.value !== u.sizeShown) commitSize(u);
        const next = d.typography.state().prefs.fontSize + (b.dataset.act === 'larger' ? 1 : -1);
        if (next >= FONT_SIZE.min && next <= FONT_SIZE.max) d.typography.setPrefs({ fontSize: next });
        return;
      }
      case 'adopt':
        // The window's size becomes the default: the offset goes to 0 and nothing visibly changes.
        d.typography.setPrefs({ fontSize: d.typography.state().size });
        return;
      case 'reset':
        for (const row of u.fonts) {
          row.shown = '';
          row.field.value = '';
        }
        d.typography.resetPrefs();
        // Also when nothing was stored: a pick of 自定义… still waiting for a name goes back to 系统默认.
        sync(u, true);
        return;
      case 'done':
        close();
    }
  };

  /** A toast stacks above the backdrop (see open()) and takes its own click, but not the keyboard: a toast button that
   *  took the focus and then went away would drop it to <body>, where Escape no longer reaches the panel and the app's
   *  shortcuts would act behind it. */
  const onToastDown = (e: MouseEvent): void => {
    const u = ui;
    if (u && focusInside(u)) e.preventDefault();
  };

  // ---- placement

  const place = (u: Ui): void => {
    const vw = win.innerWidth;
    const centred = vw < ANCHORED_MIN_WIDTH;
    u.backdrop.classList.toggle('is-centred', centred);
    const a = centred ? null : (d.align?.() ?? null);
    const left = a && Number.isFinite(a.left) ? Math.round(a.left) + EDGE : null;
    u.root.classList.toggle('is-aligned', left !== null);
    if (centred) return;
    const r = d.anchor?.() ?? null;
    u.root.style.setProperty('--mdr-settings-top', `${r ? Math.round(r.bottom) + ANCHOR_GAP : FALLBACK_TOP}px`);
    if (left === null) {
      u.root.style.removeProperty('--mdr-settings-left');
      return;
    }
    // Over the editor, 12 px in from its left edge, and never past either window edge (12 px margins).
    const width = Math.min(ANCHORED_WIDTH, vw - 2 * EDGE);
    u.root.style.setProperty('--mdr-settings-left', `${Math.max(EDGE, Math.min(vw - EDGE - width, left))}px`);
  };

  /** At most one anchor read per frame while the window is being resized. */
  const onResize = (): void => {
    const u = ui;
    if (!u || u.placeFrame) return;
    u.placeFrame = win.requestAnimationFrame(() => {
      u.placeFrame = 0;
      if (ui === u) place(u);
    });
  };

  // ---- building

  const buildFontRow = (
    id: string,
    key: FontKey,
    label: string,
    defaultLabel: string,
    presets: readonly FontChoice[],
    fieldLabel: string,
    listId: string | null,
  ): { el: HTMLElement; row: FontRow } => {
    const select = make('select', 'mdr-settings__select');
    select.id = `${id}-${key}`;
    const lab = make('label', 'mdr-settings__label', label);
    lab.htmlFor = select.id;
    select.append(makeOption('default', defaultLabel));
    let kaiMissing = false;
    for (const p of presets) {
      // Measured at every open (a few canvas text measurements): a font installed meanwhile shows up next time.
      const ok = p.probe.some((f) => isFontAvailable(f));
      const o = makeOption(p.id, ok ? p.label : p.label + T.notInstalled);
      o.disabled = !ok;
      select.append(o);
      if (!ok && p.id === 'kai') kaiMissing = true;
    }
    select.append(makeOption('custom', T.custom));

    const field = make('input', 'mdr-settings__input');
    field.type = 'text';
    field.placeholder = T.customPlaceholder;
    field.setAttribute('aria-label', fieldLabel);
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.setAttribute('autocorrect', 'off'); // no text replacement by the system (CONTRACT §12.13)
    if (listId) field.setAttribute('list', listId);
    const note = make('p', 'mdr-settings__note mdr-settings__note--warn', T.fontMissing);
    note.id = `${id}-${key}-note`;
    note.hidden = true;
    const custom = make('div', 'mdr-settings__custom');
    custom.append(field, note);
    custom.hidden = true;

    const cell = make('div', 'mdr-settings__field');
    cell.append(select, custom);
    if (kaiMissing) cell.append(make('p', 'mdr-settings__note', T.kaiHint));
    return { el: makeRow(lab, cell), row: { key, presets, select, custom, field, note, shown: '', stale: false } };
  };

  const build = (): Ui => {
    const id = `mdr-settings-${++panelSeq}`;
    const backdrop = make('div', 'mdr-settings-backdrop');
    const root = make('div', 'mdr-settings');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', `${id}-title`);
    root.tabIndex = -1;

    const head = make('div', 'mdr-settings__head');
    const title = make('h2', 'mdr-settings__title', T.title);
    title.id = `${id}-title`;
    head.append(title);
    const body = make('div', 'mdr-settings__body');

    // 外观
    const themeLabel = make('span', 'mdr-settings__label', T.theme);
    themeLabel.id = `${id}-theme`;
    const theme = makeRadios(`${id}-theme`, themeLabel.id, THEMES);
    body.append(makeSection(`${id}-appearance`, T.appearance, [makeRow(themeLabel, theme.group)]));

    // 文字
    const listId = d.listFonts ? `${id}-families` : null;
    const bodyFont = buildFontRow(id, 'bodyFont', T.bodyFont, T.defaultBodyFont, BODY_FONTS, T.customBody, listId);
    const codeFont = buildFontRow(id, 'codeFont', T.codeFont, T.defaultCodeFont, CODE_FONTS, T.customCode, listId);

    const size = make('input', 'mdr-settings__number');
    size.type = 'number';
    size.id = `${id}-size`;
    size.min = String(FONT_SIZE.min);
    size.max = String(FONT_SIZE.max);
    size.step = '1';
    size.inputMode = 'numeric';
    size.setAttribute('autocorrect', 'off');
    size.setAttribute('aria-describedby', `${id}-hint`);
    const sizeLabel = make('label', 'mdr-settings__label', T.size);
    sizeLabel.htmlFor = size.id;
    const smaller = makeButton('mdr-settings__step', '−', 'smaller');
    smaller.setAttribute('aria-label', T.smaller);
    const larger = makeButton('mdr-settings__step', '+', 'larger');
    larger.setAttribute('aria-label', T.larger);
    const stepper = make('div', 'mdr-settings__stepper');
    stepper.append(smaller, size, larger, make('span', 'mdr-settings__unit', 'px'));
    const sizeCell = make('div', 'mdr-settings__field');
    sizeCell.append(stepper);

    const lhLabel = make('span', 'mdr-settings__label', T.lineHeight);
    lhLabel.id = `${id}-lh`;
    const lh = makeRadios(
      `${id}-lh`,
      lhLabel.id,
      LINE_HEIGHTS.map((v, i) => [String(v), LINE_HEIGHT_LABELS[i]] as const),
    );

    const hint = make('p', 'mdr-settings__hint', T.sizeHint);
    hint.id = `${id}-hint`;
    const reset = makeButton('mdr-settings__btn', T.reset, 'reset');
    reset.setAttribute('aria-label', T.resetLabel);
    const actions = make('div', 'mdr-settings__actions');
    actions.append(reset);
    body.append(
      makeSection(`${id}-text`, T.text, [
        bodyFont.el,
        codeFont.el,
        makeRow(sizeLabel, sizeCell),
        makeRow(lhLabel, lh.group),
        hint,
        actions,
      ]),
    );

    // 编辑
    let editSwitch: HTMLInputElement | null = null;
    if (d.previewEdit) {
      editSwitch = make('input', 'mdr-settings__switch');
      editSwitch.type = 'checkbox';
      editSwitch.setAttribute('role', 'switch');
      editSwitch.id = `${id}-edit`;
      editSwitch.checked = d.previewEdit.isOn();
      const swLabel = make('label', 'mdr-settings__label', T.previewEdit);
      swLabel.htmlFor = editSwitch.id;
      body.append(makeSection(`${id}-edit-h`, T.edit, [makeRow(swLabel, editSwitch, 'mdr-settings__row mdr-settings__row--switch')]));
    }

    const foot = make('div', 'mdr-settings__foot');
    foot.append(makeButton('mdr-settings__btn mdr-settings__btn--primary', T.done, 'done'));
    root.append(head, body, foot);
    if (listId) {
      const list = make('datalist');
      list.id = listId;
      root.append(list);
    }
    backdrop.append(root);

    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('change', onChange);
    root.addEventListener('focusout', onFocusOut);
    root.addEventListener('click', onClick);
    const press = installBackdropShield(backdrop);

    const u: Ui = {
      backdrop,
      root,
      themeRadios: theme.radios,
      fonts: [bodyFont.row, codeFont.row],
      size,
      sizeShown: '',
      sizeStale: false,
      smaller,
      larger,
      sizeCell,
      windowLine: null,
      windowText: null,
      lineHeights: lh.radios,
      editSwitch,
      seen: d.typography.state(),
      prevFocus: null,
      // The backdrop's listeners go with the panel (those of the window once a press begun on it has ended).
      offs: [() => press.dispose()],
      placeFrame: 0,
    };
    sync(u, true);
    return u;
  };

  /** Fills the suggestions once per open; a failure (no permission, no API) leaves the field without them. */
  const loadFamilies = (u: Ui, listFonts: () => Promise<string[]>): void => {
    const list = u.root.querySelector('datalist');
    if (!list) return;
    let p: Promise<string[]>;
    try {
      p = Promise.resolve(listFonts());
    } catch {
      return;
    }
    p.then(
      (names) => {
        if (ui !== u || !Array.isArray(names)) return;
        const seen = new Set<string>();
        for (const n of names) {
          if (typeof n !== 'string' || !n || seen.has(n)) continue;
          seen.add(n);
          list.append(makeOption(n, ''));
        }
      },
      () => {},
    );
  };

  /** Focus to the panel unless it already has it (keeps the user's place on ⌘, inside it). */
  const focusPanel = (u: Ui): void => {
    if (!focusInside(u)) u.root.focus();
  };

  /**
   * Where the keyboard goes on close — only when the panel had it (or it fell to <body>): a question stacked above the
   * panel keeps its own. The element focused before open gets it back while it is still in the document. When that was
   * <body> (the reader had clicked the preview, which takes no focus), the focus stays on <body>: Space and PageDown go
   * on paging the preview, and editor-scope shortcuts still reach the editor (shortcuts.ts routes them from <body>);
   * sending it to the editor instead typed the next Space at the editor's old caret and jumped both panes there. Only
   * an element that cannot take the focus back goes to App's fallback, which is given it: one that left the document
   * meanwhile, or one that is still there but no longer focusable — the block of a preview-edit session that ⌘,
   * committed (open()'s focusBefore) stays in place without its contenteditable, and its focus() does nothing. App
   * leaves the focus on <body> for such a block, whether or not the session typed (CodeMirror's caret is not the
   * reader's place there), and gives the editor the keyboard for anything else.
   */
  const teardown = (u: Ui, restore: boolean): void => {
    ui = null;
    for (const off of u.offs) off();
    const active = doc.activeElement as HTMLElement | null;
    const owned = !active || active === doc.body || u.root.contains(active);
    const prev = u.prevFocus;
    const fromBody = !prev || prev === doc.body || prev === doc.documentElement;
    // Blurred while still in the document, so the focus is on <body> however the engine treats a removed focused node.
    if (restore && owned && fromBody && active && u.root.contains(active)) active.blur();
    u.backdrop.remove();
    if (!restore || !owned || !prev || fromBody) return;
    if (prev.isConnected) prev.focus();
    if (doc.activeElement !== prev) d.restoreFocus?.(prev);
  };

  const open = (focusBefore?: Element | null): void => {
    if (disposed) return;
    // A question (discard / close) on screen owns the keyboard: the panel neither opens nor takes the focus from it.
    if (doc.querySelector('.mdr-dialog')) return;
    if (ui) {
      focusPanel(ui);
      return;
    }
    const prevFocus = (focusBefore === undefined ? doc.activeElement : focusBefore) as HTMLElement | null;
    const u = build();
    u.prevFocus = prevFocus;
    ui = u;
    // Under the toasts: a toast raised while the panel is open (the 预览可编辑 switch's loading / failure toasts, a
    // file dropped on the window) stays in sight and takes its own click. A question appended later stacks above all.
    const toasts = d.overlay.querySelector<HTMLElement>(':scope > .mdr-toasts');
    d.overlay.insertBefore(u.backdrop, toasts);
    if (toasts) {
      toasts.addEventListener('mousedown', onToastDown);
      u.offs.push(() => toasts.removeEventListener('mousedown', onToastDown));
    }
    place(u);
    const follow = (): void => {
      if (ui === u) sync(u, false);
    };
    u.offs.push(d.typography.onChange(follow), d.theme.onChange(follow));
    if (d.previewEdit && u.editSwitch) {
      const sw = u.editSwitch;
      u.offs.push(d.previewEdit.onChange((on) => {
        if (ui === u) sw.checked = on;
      }));
    }
    win.addEventListener('resize', onResize);
    u.offs.push(() => {
      win.removeEventListener('resize', onResize);
      if (u.placeFrame) win.cancelAnimationFrame(u.placeFrame);
      u.placeFrame = 0;
    });
    // The root, not a control: 「设置」 is announced, and an arrow key never flips a radio by accident.
    u.root.focus();
    if (d.listFonts) loadFamilies(u, d.listFonts);
  };

  function close(): void {
    const u = ui;
    if (!u) return;
    // Values typed but not applied yet count (Chromium would fire change as the DOM goes; jsdom and others do not).
    if (u.size.value !== u.sizeShown) commitSize(u);
    for (const row of u.fonts) if (!row.custom.hidden && row.field.value !== row.shown) commitCustom(row);
    teardown(u, true);
  }

  return {
    open,
    close,
    isOpen: () => ui !== null,
    dispose() {
      if (disposed) return;
      disposed = true;
      // App teardown: nothing applied, no focus moved.
      if (ui) teardown(ui, false);
    },
  };
}
