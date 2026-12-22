// src/editor/toolbar.ts — header buttons bound to registry commands (SPEC §7, CONTRACT §2, §12.4).
// Buttons are created once; labels/enabled state follow the registry via onChange (a command that may not run now —
// enabled() false, an editor command in 预览, CONTRACT §12.11 — is aria-disabled, not `disabled`). There is no native
// `title` anywhere in the bar: Chromium shows it about a second late (the user thought there were no
// tooltips), so each command button carries data-tip / data-tip-key for the fast tooltip of
// src/app/tooltip.ts, and aria-label keeps the combined text the title used to have.
import type { CommandId, CreateToolbar, Mode, ResolvedTheme, ToolbarApi } from '../shared/types';
import { formatShortcut } from '../shared/keys';
import { T } from '../shared/i18n';

/** 'font' = the 字号 group (A− / size / A+); 'tail' = the wrapper holding TAIL. */
type Item = CommandId | 'sep' | 'font' | 'tail';

/** What setToolbarFontSize shows: the window's effective size, the Settings size it returns to, the bounds. */
export interface ToolbarFontSize { size: number; base: number; min: number; max: number }

interface ToolbarExtras {
  /** Reflects the resolved theme on the theme button (icon + aria-pressed + is-active). */
  setTheme(t: ResolvedTheme): void;
  /** Pressed state of the 「预览可编辑」 toggle (CONTRACT §11). */
  setPreviewEdit(on: boolean): void;
  /** The 字号 control: value, 已修改 mark, tip and the A− / A+ bounds (CONTRACT §12.4). */
  setFontSize(s: ToolbarFontSize): void;
  /** A key shown in one button's tip only (see setToolbarTipKey); null removes it. */
  setTipKey(id: CommandId, shortcut: string | null): void;
  /** App's hook for editor-scope buttons (see setToolbarEditorRouter). */
  router: ((id: CommandId) => boolean) | null;
  /** Releases the registry subscription and removes every element the toolbar created. */
  dispose(): void;
}
/** ToolbarApi (shared/types) is frozen, so these live in a side table keyed by the returned api. */
const extras = new WeakMap<ToolbarApi, ToolbarExtras>();

/** Shows `t` as the active theme on the toolbar's theme button (no-op for an unknown toolbar). */
export function setToolbarTheme(toolbar: ToolbarApi, t: ResolvedTheme): void {
  extras.get(toolbar)?.setTheme(t);
}

/** Shows whether in-preview editing is on (aria-pressed + is-active on the pencil-on-page button). */
export function setToolbarPreviewEdit(toolbar: ToolbarApi, on: boolean): void {
  extras.get(toolbar)?.setPreviewEdit(on);
}

/** Shows this window's font size in the 字号 group: the number, .is-modified while it differs from the
 *  Settings size (`base`), and aria-disabled on A− / A+ at the bounds (no-op for an unknown toolbar). */
export function setToolbarFontSize(toolbar: ToolbarApi, s: ToolbarFontSize): void {
  extras.get(toolbar)?.setFontSize(s);
}

/** A key the button's command runs by in this build although the window binds none: the desktop's 新建 ⌘N, which only
 *  the native menu's accelerator delivers (CONTRACT §12.4). Display only — data-tip-key shows it (formatted as the
 *  registry's shortcuts are, `shortcut` in their notation: 'Mod-n'), while the registry gets no shortcut, no key is
 *  bound, and aria-label stays the title alone, as 0.2.1's title was. A shortcut of the command's own (registry) wins;
 *  null removes it (no-op for an unknown toolbar). */
export function setToolbarTipKey(toolbar: ToolbarApi, id: CommandId, shortcut: string | null): void {
  extras.get(toolbar)?.setTipKey(id, shortcut);
}

/** App can claim a click on an editor-scope button before it reaches CodeMirror: while a block is being
 *  edited in the preview, 加粗 / 斜体 / 行内代码 / 链接 belong to that session, not to the hidden editor.
 *  `route(id)` returns true when it handled the click. */
export function setToolbarEditorRouter(toolbar: ToolbarApi, route: ((id: CommandId) => boolean) | null): void {
  const x = extras.get(toolbar);
  if (x) x.router = route;
}

/** Detaches a toolbar: registry subscription released, buttons removed (no-op if unknown). */
export function disposeToolbar(toolbar: ToolbarApi): void {
  extras.get(toolbar)?.dispose();
}

const LAYOUT: Item[] = [
  'file.new', 'file.open', 'file.save', 'sep',
  'edit.bold', 'edit.italic', 'edit.code', 'edit.link', 'edit.heading1', 'edit.heading2', 'edit.heading3', 'sep',
  'view.mode.edit', 'view.mode.split', 'view.mode.preview', 'view.togglePreviewEdit', 'sep',
  'view.toggleToc', 'view.toggleTheme', 'view.palette', 'file.exportHtml', 'tail',
];
/** Inside span.mdr-toolbar__tail, which wraps as one unit (flex none): a narrow window never leaves the
 *  gear alone next to the file name, and when the tail starts a line its separator is not drawn
 *  (markLineStarts). Last, so the 18 buttons above keep their places at every width. */
const TAIL: Item[] = ['sep', 'font', 'view.settings'];
/** Two items whose vertical centres are this far apart (px) sit on different lines (a line is 28 px tall). */
const SAME_LINE = 8;

/** zh-CN strings of the 字号 group (src/shared/i18n.ts is frozen). */
const FONT_T = {
  group: '字号',
  atBase: (size: number) => `字号 ${size}（默认）`,
  temporary: (size: number, base: number) => `当前窗口临时字号 ${size} · 点按恢复为 ${base}`,
};
/** Shown until App calls setToolbarFontSize: the default size of src/app/typography.ts (FONT_SIZE), not
 *  modified. Written out rather than imported: the editor layer does not depend on the app layer. */
const FONT_DEFAULT: ToolbarFontSize = { size: 16, base: 16, min: 12, max: 32 };

const MODE_BUTTON: Record<Mode, CommandId> = { edit: 'view.mode.edit', split: 'view.mode.split', preview: 'view.mode.preview' };

// The theme button shows which theme is active: sun in light, moon in dark (swapped by setTheme).
const SUN_PATH = 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M12 1v2 M12 21v2 M4.2 4.2l1.4 1.4 M18.4 18.4l1.4 1.4 M1 12h2 M21 12h2 M4.2 19.8l1.4-1.4 M18.4 5.6l1.4-1.4';
const MOON_PATH = 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z';
// Feather's "settings" gear, like the other stroked icons.
const GEAR_PATH = 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z';

/** Fallback title (until the command is registered) and 16px icon body (24-unit viewBox, stroked). */
const ICONS: Partial<Record<CommandId, { title: string; svg: string }>> = {
  'file.new': { title: T.fileNew, svg: p('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M12 18v-6 M9 15h6') },
  'file.open': { title: T.fileOpen, svg: p('M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z') },
  'file.save': { title: T.fileSave, svg: p('M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z M17 21v-8H7v8 M7 3v5h8') },
  'edit.bold': { title: T.bold, svg: p('M7 4h7a4 4 0 0 1 0 8H7z M7 12h8a4 4 0 0 1 0 8H7z') },
  'edit.italic': { title: T.italic, svg: p('M19 4h-9 M14 20H5 M15 4L9 20') },
  'edit.code': { title: T.inlineCode, svg: p('M16 18l6-6-6-6 M8 6l-6 6 6 6') },
  'edit.link': { title: T.link, svg: p('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71') },
  'edit.heading1': { title: `${T.heading} 1`, svg: txt('H1') },
  'edit.heading2': { title: `${T.heading} 2`, svg: txt('H2') },
  'edit.heading3': { title: `${T.heading} 3`, svg: txt('H3') },
  'view.mode.edit': { title: T.modeEdit, svg: p('M12 20h9 M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z') },
  'view.mode.split': { title: T.modeSplit, svg: p('M3 4h18v16H3z M12 4v16') },
  'view.mode.preview': { title: T.modePreview, svg: p('M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z') },
  // Pencil on a page: 「预览可编辑」 (the string lives here because src/shared/i18n.ts is frozen).
  'view.togglePreviewEdit': { title: '预览可编辑（实验性）', svg: p('M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5 M8 8h6 M8 12h4 M19.1 11.9a1.8 1.8 0 0 1 2.5 2.5L15.5 20.5l-3.3.8.8-3.3z') },
  'view.toggleToc': { title: T.toggleToc, svg: p('M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01') },
  'view.toggleTheme': { title: T.toggleTheme, svg: p(SUN_PATH) },
  'view.palette': { title: T.palette, svg: p('M4 17l6-6-6-6 M12 19h8') },
  'file.exportHtml': { title: T.fileExportHtml, svg: p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3') },
  // The macOS text-size pair: a small and a large bold "A" (titles here because src/shared/i18n.ts is frozen).
  'view.fontSmaller': { title: '减小字号', svg: txt('A', 14, 17) },
  'view.fontLarger': { title: '增大字号', svg: txt('A', 21, 19.5) },
  'view.settings': { title: '设置…', svg: p(GEAR_PATH) },
};

function p(d: string): string {
  return `<path d="${d}"/>`;
}
function txt(s: string, size = 13, baseline = 17): string {
  return `<text x="12" y="${baseline}" text-anchor="middle" font-size="${size}" font-weight="700" fill="currentColor" stroke="none">${s}</text>`;
}

export const createToolbar: CreateToolbar = (parent, registry) => {
  const doc = parent.ownerDocument;
  const buttons = new Map<CommandId, HTMLButtonElement>();
  const owned: HTMLElement[] = [];
  const own = <E extends HTMLElement>(el: E): E => {
    owned.push(el);
    return el;
  };
  const span = (className: string): HTMLSpanElement => {
    const el = own(doc.createElement('span'));
    el.className = className;
    return el;
  };

  const commandButton = (id: CommandId): HTMLButtonElement => {
    const btn = own(doc.createElement('button'));
    btn.type = 'button';
    btn.className = 'mdr-toolbar__btn';
    btn.dataset.cmd = id;
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]!.svg}</svg>`;
    // Keep the editor's focus when clicking (so editor commands act on the live selection).
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      // aria-disabled, never `disabled`, so keyboard focus stays on the button: A− / A+ at a bound, or a command that
      // may not run now (an editor command in 预览).
      if (btn.getAttribute('aria-disabled') === 'true') return;
      const cmd = registry.get(id);
      if (cmd?.scope === 'editor' && extras.get(api)?.router?.(id)) return;
      registry.run(id);
      if (cmd?.scope === 'editor') focusEditor(doc);
    });
    buttons.set(id, btn);
    return btn;
  };

  /** aria-disabled (styled like :disabled in editor.css), never `disabled` for a registered command: `disabled` would
   *  drop the keyboard focus of the button that has it (the one the user just pressed). Two reasons, kept apart so that
   *  neither clears the other: A− / A+ at a size bound (showFontSize), and a command that may not run now (refresh:
   *  enabled() false — an editor command in 预览, CONTRACT §12.11). */
  const atBound = new Set<HTMLButtonElement>();
  const unavailable = new Set<HTMLButtonElement>();
  const markDisabled = (btn: HTMLButtonElement | undefined, reason: Set<HTMLButtonElement>, on: boolean): void => {
    if (!btn) return;
    if (on) reason.add(btn);
    else reason.delete(btn);
    if (atBound.has(btn) || unavailable.has(btn)) btn.setAttribute('aria-disabled', 'true');
    else btn.removeAttribute('aria-disabled');
  };

  // The 字号 group: A−, this window's size, A+. The size is not a .mdr-toolbar__btn (refresh() must never
  // overwrite its label); a click on it restores the Settings size, so it acts only while modified.
  let font: ToolbarFontSize = FONT_DEFAULT;
  let value: HTMLButtonElement | null = null;
  const fontGroup = (): HTMLSpanElement => {
    const group = span('mdr-toolbar__group mdr-toolbar__font');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', FONT_T.group);
    const v = own(doc.createElement('button'));
    v.type = 'button';
    v.className = 'mdr-toolbar__value';
    v.dataset.cmd = 'view.fontReset';
    // Like the command buttons: a click never moves focus (no lost caret, no re-fire on Space, no ended
    // preview-edit session).
    v.addEventListener('mousedown', (e) => e.preventDefault());
    v.addEventListener('click', () => {
      if (font.size !== font.base) registry.run('view.fontReset');
    });
    value = v;
    group.append(commandButton('view.fontSmaller'), v, commandButton('view.fontLarger'));
    return group;
  };
  const showFontSize = (): void => {
    const { size, base, min, max } = font;
    const modified = size !== base;
    if (value) {
      const label = modified ? FONT_T.temporary(size, base) : FONT_T.atBase(size);
      value.textContent = String(size);
      value.classList.toggle('is-modified', modified);
      value.dataset.tip = label;
      value.setAttribute('aria-label', label);
    }
    markDisabled(buttons.get('view.fontSmaller'), atBound, size <= min);
    markDisabled(buttons.get('view.fontLarger'), atBound, size >= max);
  };

  let tail = null as HTMLSpanElement | null;
  const build = (items: readonly Item[], into: HTMLElement): void => {
    for (const item of items) {
      if (item === 'sep') into.appendChild(span('mdr-toolbar__sep'));
      else if (item === 'font') into.appendChild(fontGroup());
      else if (item === 'tail') {
        tail = span('mdr-toolbar__tail');
        into.appendChild(tail);
        build(TAIL, tail);
      } else into.appendChild(commandButton(item));
    }
  };
  build(LAYOUT, parent);

  /**
   * A wrapped toolbar never starts or ends a line with a separator: the tail's leads line 2 at about 635–770 px, the
   * third separator leads it at about 490–505 px and ends line 1 at about 507–538 px (the 目录 button then starts
   * line 2). Decided from the layout once per resize of the header (ResizeObserver; nothing per frame), and drawn
   * without changing the layout: the separator keeps its box (visibility hidden, editor.css); at a line start the rest
   * of its line is drawn over that box (a transform), at a line end the box is only a gap after the line's last button.
   * So the decision cannot undo itself — taking the box away would let the tail (or the button after a line-end
   * separator) fit back on the line above, show the separator again, and flip with every frame.
   */
  const markLineStarts = (): void => {
    const kids = Array.from(parent.children) as HTMLElement[];
    // Reads first (a ResizeObserver runs after layout: nothing is forced), writes after.
    const mid = kids.map((k) => k.offsetTop + k.offsetHeight / 2);
    const hidden = new Set<Element>();
    const ends = new Set<Element>();
    const pulled = new Set<Element>();
    for (let i = 1; i < kids.length; i++) {
      if (Math.abs(mid[i] - mid[i - 1]) <= SAME_LINE) continue; // kids[i] does not start a line
      const k = kids[i];
      // The item before it ends the line above: a separator there has its next item on the line below. Not drawn
      // either; nothing moves (the separators of the loop are never adjacent, and the tail's own never ends a line —
      // the tail wraps as one unit).
      if (kids[i - 1].classList.contains('mdr-toolbar__sep')) ends.add(kids[i - 1]);
      if (k.classList.contains('mdr-toolbar__tail')) {
        // The tail leads: its own separator goes, the whole tail moves over its box.
        const sep = k.firstElementChild;
        if (sep?.classList.contains('mdr-toolbar__sep')) {
          hidden.add(sep);
          pulled.add(k);
        }
      } else if (k.classList.contains('mdr-toolbar__sep')) {
        hidden.add(k);
        // The rest of the line moves over it.
        for (let j = i + 1; j < kids.length && Math.abs(mid[j] - mid[i]) <= SAME_LINE; j++) pulled.add(kids[j]);
      }
    }
    // Only our own elements are marked: the file chip (App's, right-aligned by its auto margin) stays put.
    for (const el of owned) {
      el.classList.toggle('is-line-start', hidden.has(el));
      el.classList.toggle('is-line-end', ends.has(el));
      el.classList.toggle('is-pulled', pulled.has(el));
    }
  };
  // The header's size changes with every change of the lines; the tail is watched too because a wider 字号 number
  // could move it to the next line while the chip leaves that line, at the same header size.
  const lineWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(markLineStarts) : null;
  lineWatch?.observe(parent);
  if (tail) lineWatch?.observe(tail);

  /** setToolbarTipKey's keys, formatted. */
  const tipKeys = new Map<CommandId, string>();
  const refresh = (): void => {
    for (const [id, btn] of buttons) {
      const cmd = registry.get(id);
      const title = cmd ? cmd.title : ICONS[id]!.title;
      const key = cmd?.shortcut ? formatShortcut(cmd.shortcut) : '';
      const tipKey = key || tipKeys.get(id) || '';
      btn.dataset.tip = title;
      if (tipKey) btn.dataset.tipKey = tipKey;
      else delete btn.dataset.tipKey;
      btn.setAttribute('aria-label', key ? `${title} (${key})` : title);
      // Not registered: `disabled` (nothing to run, nothing to focus). Registered but not runnable now: aria-disabled.
      btn.disabled = !cmd;
      markDisabled(btn, unavailable, !!cmd && cmd.enabled?.() === false);
    }
  };
  refresh();
  showFontSize();
  const offRegistry = registry.onChange(refresh);

  // Every accessor tolerates a disposed toolbar (buttons map emptied) so a late App callback is a no-op.
  const setActive = (id: CommandId, on: boolean): void => {
    const btn = buttons.get(id);
    if (!btn) return;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', String(on));
  };

  const api: ToolbarApi = {
    setMode(m) {
      for (const mode of Object.keys(MODE_BUTTON) as Mode[]) setActive(MODE_BUTTON[mode], mode === m);
    },
    setDirty(d) {
      buttons.get('file.save')?.classList.toggle('is-dirty', d);
    },
    setTocVisible(on) {
      setActive('view.toggleToc', on);
    },
  };

  extras.set(api, {
    router: null,
    setPreviewEdit(on) {
      setActive('view.togglePreviewEdit', on);
    },
    setTheme(t) {
      const btn = buttons.get('view.toggleTheme');
      if (!btn) return;
      const dark = t === 'dark';
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${p(dark ? MOON_PATH : SUN_PATH)}</svg>`;
      setActive('view.toggleTheme', dark);
    },
    setFontSize(s) {
      if (!value) return;
      font = { size: s.size, base: s.base, min: s.min, max: s.max };
      showFontSize();
    },
    setTipKey(id, shortcut) {
      if (!buttons.has(id)) return;
      if (shortcut) tipKeys.set(id, formatShortcut(shortcut));
      else tipKeys.delete(id);
      refresh();
    },
    dispose() {
      offRegistry();
      lineWatch?.disconnect();
      for (const el of owned) el.remove();
      owned.length = 0;
      buttons.clear();
      value = null;
    },
  });
  return api;
};

/** Focuses the CodeMirror content unless focus is already inside the editor. */
function focusEditor(doc: Document): void {
  if (doc.activeElement?.closest('.cm-editor')) return;
  (doc.querySelector('.cm-editor .cm-content') as HTMLElement | null)?.focus();
}
