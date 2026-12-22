// src/editor/palette.ts — command palette overlay (SPEC §7). Reads registry.list() on every open,
// fuzzy (subsequence) matches over title + id, keyboard navigation, restores focus on close. A command that may not run
// now (enabled() false: an editor command in 预览, CONTRACT §12.11) is listed dimmed after the runnable ones and never
// runs; the list is read again when the registry changes while the palette is open (a mode chosen in the native menu).
// The keyboard stays in the search field while the palette is open (CONTRACT §12.7, fix round 4e): Tab / Shift-Tab, ⌥ or
// not, do nothing there, and a press inside the box anywhere but the field (an item, the list, the padding) is prevented,
// so it never takes the focus — a click on an item still runs it, a pointer that moves over the list still moves the
// selection (CONTRACT §12.12), the wheel and the list's scrollbar still scroll it. Before, Tab went to the list (a
// keyboard-focusable scroller) and then to <body>, and a click on an item or the list dropped the focus to <body>; the
// app's keys then acted behind the open palette. A press
// on the backdrop closes it as Escape does, with any mouse button, as the command palettes of VS Code, Zed, JetBrains
// IDEs, Obsidian and GitLab close on a click outside (it has no button of its own); no part of that press, nor the
// next presses of its double- or triple-click, reaches the page behind (src/editor/overlayPress.ts, CONTRACT §12.7),
// whatever other buttons go down while it is held (the chord round: the release clicked what lay under it). A back or
// forward press of that double- or triple-click goes nowhere wherever it is released, even once its swallow has ended
// without that release (a press says the button is up: its release was lost), and even under a question or 设置 raised
// meanwhile, which never sees it (the in-box round's fix check).
// Inside the box the back and forward buttons go nowhere (the same module, the in-box round): pressed inside the box,
// wherever they are released — outside the window, after a click on an item closed the palette — the web page does not
// go back or forward (CONTRACT §12.7 says in which browsers a page can stop that).
import type { Command, CreatePalette, PaletteApi } from '../shared/types';
import { formatShortcut } from '../shared/keys';
import { T } from '../shared/i18n';
import { installBackdropPress } from './overlayPress';

/** App's say on the close (setPaletteFocusFallback): `prev` is the element focused before open, which could not take the
 *  focus back; `editorCommand`: an editor-scope command chosen in the palette runs right after this returns. */
export type PaletteFocusFallback = (prev: Element, editorCommand: boolean) => void;

interface PaletteExtras {
  setFocusFallback(fn: PaletteFocusFallback | null): void;
  dispose(): void;
}
/** PaletteApi and CreatePalette (shared/types) are frozen, so disposal and App's hook go through this side table. */
const extras = new WeakMap<PaletteApi, PaletteExtras>();

/** Removes the palette element and every listener it installed (no-op for an unknown palette). */
export function disposePalette(palette: PaletteApi): void {
  extras.get(palette)?.dispose();
}

/**
 * Where the keyboard goes when the palette closes and the element focused before it opened cannot take it back: it left
 * the document, or it is still there but no longer focusable (the block of a preview-edit session, which ends as the
 * palette takes the focus). App decides (CONTRACT §12.6), the same way for 设置; `fn` replaces the palette's own fallback,
 * focusing `.cm-editor .cm-content`, which null restores. As setToolbarEditorRouter for the toolbar: no-op for an
 * unknown palette.
 */
export function setPaletteFocusFallback(palette: PaletteApi, fn: PaletteFocusFallback | null): void {
  extras.get(palette)?.setFocusFallback(fn);
}

const PLACEHOLDER = '输入命令名称…';
const EMPTY = '没有匹配的命令';

/**
 * Subsequence match score: lower is better, -1 = no match. Contiguous and early matches score best.
 */
export function fuzzyScore(query: string, text: string): number {
  if (query.length === 0) return 0;
  let score = 0;
  let last = -1;
  for (const ch of query) {
    const i = text.indexOf(ch, last + 1);
    if (i < 0) return -1;
    score += i - last - 1;
    last = i;
  }
  return score;
}

export function filterCommands(cmds: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return cmds;
  return cmds
    .map((c) => ({ c, s: fuzzyScore(q, `${c.title} ${c.id}`.toLowerCase()) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s)
    .map((x) => x.c);
}

/** The runnable commands first, then those that may not run now (enabled() false), each group in its own order: the
 *  first entry, Enter's target as the palette opens or a query narrows it, runs whenever the query matches a runnable
 *  command (when it matches only dimmed ones, Enter does nothing). */
export function runnableFirst(cmds: Command[]): Command[] {
  const on: Command[] = [];
  const off: Command[] = [];
  for (const c of cmds) (c.enabled?.() === false ? off : on).push(c);
  return off.length ? [...on, ...off] : cmds;
}

export const createPalette: CreatePalette = (parent, registry) => {
  const doc = parent.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'mdr-palette';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', T.palette);

  const box = doc.createElement('div');
  box.className = 'mdr-palette__box';
  const input = doc.createElement('input');
  input.className = 'mdr-palette__input';
  input.type = 'text';
  input.placeholder = PLACEHOLDER;
  input.setAttribute('aria-label', T.palette);
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocorrect', 'off');   // no text replacement by the system (CONTRACT §12.13)
  const list = doc.createElement('ul');
  list.className = 'mdr-palette__list';
  list.setAttribute('role', 'listbox');
  box.append(input, list);
  root.appendChild(box);
  parent.appendChild(root);

  let items: Command[] = [];
  let active = 0;
  let picked = false;   // the reader moved to the active entry (↑ ↓, the pointer); else it is only the first one
  let pointerAt: { x: number; y: number } | null = null;   // where on the screen the pointer was last seen (onPointer)
  let listTop = 0;   // how far the list was scrolled then, or as the palette itself left it
  let prevFocus: HTMLElement | null = null;
  let focusFallback: PaletteFocusFallback | null = null;

  const render = (): void => {
    list.replaceChildren();
    if (items.length === 0) {
      const empty = doc.createElement('li');
      empty.className = 'mdr-palette__empty';
      empty.textContent = EMPTY;
      list.appendChild(empty);
      return;
    }
    items.forEach((c, i) => {
      const li = doc.createElement('li');
      li.className = 'mdr-palette__item';
      li.dataset.cmd = c.id;
      li.setAttribute('role', 'option');
      if (i === active) li.classList.add('is-active');
      if (c.enabled?.() === false) li.classList.add('is-disabled');
      const title = doc.createElement('span');
      title.className = 'mdr-palette__title';
      title.textContent = c.title;
      li.appendChild(title);
      if (c.shortcut) {
        const key = doc.createElement('kbd');
        key.className = 'mdr-palette__key';
        key.textContent = formatShortcut(c.shortcut);
        li.appendChild(key);
      }
      list.appendChild(li);
    });
  };

  const setActive = (i: number, reveal = true): void => {
    if (items.length === 0) return;
    active = (i + items.length) % items.length;
    list.querySelectorAll('.mdr-palette__item').forEach((el, j) => el.classList.toggle('is-active', j === active));
    if (!reveal) return;
    (list.children[active] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
    listTop = list.scrollTop;
  };

  const filter = (): void => {
    items = runnableFirst(filterCommands(registry.list(), input.value));
    active = 0;
    picked = false;
    render();
    list.scrollTop = listTop = 0;   // the first entry, Enter's target, shows however far the list was scrolled
  };
  // While open: what may run can change under it (the native menu's 分栏 / 预览, which leave the palette open). The entry
  // the reader has chosen stays the chosen one; with none chosen it is the first again, one that runs. A change that
  // shows nothing here (in 预览 the end of the session the palette was opened from: 加粗 … 链接 are dimmed already) leaves
  // the list alone, as far as the reader has scrolled it.
  const offRegistry = registry.onChange(() => {
    if (root.hidden) return;
    const next = runnableFirst(filterCommands(registry.list(), input.value));
    const shown = (c: Command, i: number): boolean =>
      c === items[i] && (c.enabled?.() === false) === list.children[i].classList.contains('is-disabled');
    if (next.length === items.length && next.every(shown)) return;
    const chosen = items[active];
    items = next;
    active = 0;
    render();
    setActive(picked ? Math.max(0, items.indexOf(chosen)) : 0);
  });

  /** `editorCommand`: an editor-scope command runs next (runActive). */
  const close = (editorCommand = false): void => {
    if (root.hidden) return;
    root.hidden = true;
    backdropPress.reset();
    restoreFocus(editorCommand);
  };

  const editorContent = (): HTMLElement | null => doc.querySelector<HTMLElement>('.cm-editor .cm-content');

  /**
   * Where the keyboard goes on close — only when the palette had it (or it fell to <body>; since fix round 4e a press
   * inside the box no longer drops it there): anything that took it meanwhile keeps it. The element focused before open
   * gets it back while it is still in the document. When that was <body> (the reader had clicked the preview, which
   * takes no focus), the focus stays on <body>: Space and PageDown go on paging the preview, and editor-scope
   * shortcuts still reach the editor (src/app/shortcuts.ts routes them from <body>); sending it to the editor instead
   * typed the next Space at the editor's old caret and jumped both panes there. When that element cannot take it back
   * — it left the document, or it is still there but no longer focusable: a preview-edit session ends when the palette
   * takes the focus, and its block stays in place without its contenteditable — App's fallback decides
   * (setPaletteFocusFallback: <body> for such a block, unless an editor command runs next: then the editor takes the
   * focus, CodeMirror's caret first put into that block when the palette's opening ended its session); without one, the
   * editor's content.
   * As before, an editor command (加粗, 标题 …) chosen from <body> focuses the editor: the reader means to go on editing.
   */
  const restoreFocus = (editorCommand: boolean): void => {
    const prev = prevFocus;
    prevFocus = null;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !root.contains(active)) return;
    const fromBody = !prev || prev === doc.body || prev === doc.documentElement;
    if (prev && !fromBody) {
      if (prev.isConnected) prev.focus();
      if (doc.activeElement !== prev) {
        if (focusFallback) focusFallback(prev, editorCommand);
        else editorContent()?.focus();
      }
    } else if (editorCommand) editorContent()?.focus();
    // Whatever did not take it (<body> before open, a hidden editor in 预览): the hidden palette never keeps it.
    const still = doc.activeElement as HTMLElement | null;
    if (still && root.contains(still)) still.blur();
  };

  const runActive = (): void => {
    const cmd = items[active];
    if (!cmd || cmd.enabled?.() === false) return;
    close(cmd.scope === 'editor');
    registry.run(cmd.id);
  };

  const open = (): void => {
    if (!root.hidden) return;
    prevFocus = doc.activeElement as HTMLElement | null;
    input.value = '';
    pointerAt = null;
    backdropPress.reset();
    root.hidden = false;
    filter();
    input.focus();
  };

  input.addEventListener('input', filter);
  input.addEventListener('keydown', (e) => {
    // An input method composing in the field owns its keys: Enter takes the letters typed so far, Escape drops them, ↑ ↓
    // go through its candidates (229 alone: Safari sends the key after the composition's end).
    if (e.isComposing || e.keyCode === 229) return;
    switch (e.key) {
      case 'ArrowDown': picked = true; setActive(active + 1); break;
      case 'ArrowUp': picked = true; setActive(active - 1); break;
      case 'Enter': runActive(); break;
      case 'Escape': close(); break;
      // Tab / Shift-Tab stay in the field (header), ⌥Tab too (Chromium on macOS moves the focus on it); with ⌘ or ⌃ the
      // browser moves no focus.
      case 'Tab':
        if (e.metaKey || e.ctrlKey) return;
        break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  });
  const indexOfItem = (target: EventTarget | null): number => {
    const li = (target as HTMLElement | null)?.closest?.<HTMLElement>('.mdr-palette__item');
    return li ? Array.prototype.indexOf.call(list.children, li) : -1;
  };

  const onClick = (e: MouseEvent): void => {
    const i = indexOfItem(e.target);
    if (i < 0) return;
    picked = true;
    setActive(i, false);   // a dimmed entry does not run and the palette stays: it is the highlighted one then
    runActive();
  };
  // The pointer moves the selection, Enter's target, when it moves itself or the wheel scrolls the list under it. Browsers
  // also send a mouseover (Safari a mousemove too) when something else comes to lie under a pointer at rest: the palette
  // as it opens, the entries as letters filter them or ↑ ↓ scroll them. Such an event chooses nothing, nor does the first
  // one since the palette opened or the pointer left it (for the menu bar, a question above it, another window): it only
  // says where the pointer rests. Up to 0.3.1 they all did: 「di」 and Enter ran the entry under the pointer, and ↓ was
  // thrown back whenever it scrolled the list.
  const onPointer = (e: MouseEvent): void => {
    const rests = !pointerAt || (e.screenX === pointerAt.x && e.screenY === pointerAt.y && list.scrollTop === listTop);
    pointerAt = { x: e.screenX, y: e.screenY };
    listTop = list.scrollTop;
    const i = rests ? -1 : indexOfItem(e.target);
    if (i < 0 || i === active) return;
    picked = true;
    setActive(i, false);
  };
  const onPointerLeave = (): void => {
    pointerAt = null;
  };
  // A press inside the box takes the focus only in the field (header). Its contextmenu too: on macOS the default action
  // of a right press selects the word under the pointer, which takes the keyboard out of the field.
  const onBoxPress = (e: MouseEvent): void => {
    if (e.target !== input) e.preventDefault();
  };
  // A press on the backdrop (outside the box) closes, as Escape does; none of its gesture reaches the page.
  const backdropPress = installBackdropPress(root, () => close());
  list.addEventListener('click', onClick);
  root.addEventListener('mousemove', onPointer);
  root.addEventListener('mouseover', onPointer);
  root.addEventListener('mouseleave', onPointerLeave);
  box.addEventListener('mousedown', onBoxPress);
  box.addEventListener('contextmenu', onBoxPress);

  const api: PaletteApi = { open, close: () => close(), isOpen: () => !root.hidden };
  extras.set(api, {
    setFocusFallback(fn) {
      focusFallback = fn;
    },
    dispose() {
      offRegistry();
      list.removeEventListener('click', onClick);
      root.removeEventListener('mousemove', onPointer);
      root.removeEventListener('mouseover', onPointer);
      root.removeEventListener('mouseleave', onPointerLeave);
      box.removeEventListener('mousedown', onBoxPress);
      box.removeEventListener('contextmenu', onBoxPress);
      backdropPress.dispose();
      root.remove();
      items = [];
      prevFocus = null;
      focusFallback = null;
    },
  });
  return api;
};
