// src/app/shortcuts.ts — one capturing keydown listener on window for scope:'global' commands.
// Runs before CodeMirror's keymap (which skips already-prevented events), so Mod-s / Mod-/ etc.
// win even while the editor has focus. While the palette, a question dialog or 设置 is open it runs nothing and
// only consumes the app's keys, wherever the focus is (see the overlay branch of onKeyDown).
//
// scope:'editor' commands live in CodeMirror's keymap, so they only fire while CM has focus. With
// focus anywhere else in the app (the preview pane, the TOC, the toolbar, the body) their keys used
// to do nothing at all while the native menu kept showing them as available — press ⌘B in 预览 and
// the app just sat there. Such a key is routed to `hooks.editorCommand(id)` instead (consumed first), which
// App answers by focusing the editor and running the command (SPEC §13 asks for exactly that for Mod-f: the
// preview evicts far-away blocks, so the browser's own find would be useless there — it is the same path for
// every editor command). Since CONTRACT §12.11 that is 编辑 and 分栏: 预览 is for reading and App runs none
// of them there (the key is consumed all the same, so on macOS it never reaches the menu's item either).
// Inside the editor and inside text inputs the native / CodeMirror handling is left alone.
//
// Two more hooks for in-preview editing (CONTRACT §11, decisions U2 and the low finding "editor-only
// shortcuts do nothing inside a preview session"):
//   - `history(redo)`: ⌘Z / ⇧⌘Z (and Ctrl-Y off the Mac) pressed outside the editor, outside text inputs
//     and outside a contenteditable (the preview session handles its own ⌘Z) — the preview after Esc, the
//     toolbar, the TOC, nothing focused. App undoes / redoes the document through CodeMirror's history.
//   - `editableCommand(id, el)`: an editor-scope shortcut pressed INSIDE a contenteditable. Returns true when
//     App handled it (the default is then prevented); false leaves the key to the element (the preview
//     session implements ⌘B / ⌘I / ⌘E / ⌘K itself).
//
// Matching runs in two passes (CONTRACT §12.7) over every shortcut this listener knows — the global
// commands with their GLOBAL_ALIASES, the undo / redo keys and the editor-scope commands: first by the
// key's label (e.key), then by its physical position (matchShortcut's e.code fallback, which keeps ⌘S
// working on a Cyrillic layout and ⌘1…⌘6 on the AZERTY digit row). A label always beats a position. With
// one pass the first registered command matching either way won: a German ⌘- (label '-' on the US '/' key)
// ran 切换模式 instead of 减小字号, a French-Mac ⌘- (on the US '=' key) ran 增大字号, a Turkish-F ⌘B (on the
// US ',' key) would open 设置 instead of making text bold. The second pass has two limits:
//   - a Latin letter (a–z) means that letter or nothing, never the command at its US position: Dvorak ⌘C
//     copies instead of running 斜体 from the US I key, AZERTY / French-Mac ⌘W closes the window instead of
//     undoing from the US Z key;
//   - a printable ASCII label never reaches ',' '=' '-' (设置, 增大 / 减小字号) by position: Dvorak ⌘] / ⌘[
//     stay CodeMirror's indent keys, French-Mac ⌘⇧- (label '_') and AZERTY ⌘; do nothing. A label outside
//     ASCII still does (Russian ⌘Б on the US ',' key opens 设置).
// Accepted consequences (README): where the US '/' key prints '-' (German, Spanish, Italian, Swedish and the
// other Nordic layouts, Swiss, Portuguese) or '=' (French Mac), that key means its label — 减小 / 增大字号 —
// and 切换模式 has no key left (their '/' needs Shift); AZERTY Ctrl+6 (label '-') is 减小字号, not 标题 6.
// Where a key then acts: while an overlay is open nothing runs (see onKeyDown); else a global command acts
// anywhere; an undo / redo key or an editor-scope command is left to CodeMirror and text inputs, offered to
// hooks.editableCommand inside a contenteditable (whose undo / redo is its own), and routed to
// hooks.history / hooks.editorCommand anywhere else.
import type { CommandId, CommandRegistry } from '../shared/types';
import { IS_MAC, matchShortcut, parseShortcut } from '../shared/keys';
import { isUiTextField } from './native';

/**
 * The overlays that own every key the app binds while they are open, topmost first (CONTRACT §12.7): a question
 * (its backdrop's z-index 1050), the palette (1000; `hidden` while closed), 设置 (built on open, removed on close).
 */
const OWNED_BY_OVERLAY = ['.mdr-dialog', '.mdr-palette:not([hidden])', '.mdr-settings'] as const;

/** The topmost open overlay of `doc`, or null. */
function openOverlay(doc: Document): Element | null {
  for (const sel of OWNED_BY_OVERLAY) {
    const el = doc.querySelector(sel);
    if (el) return el;
  }
  return null;
}
const CONTENT_EDITABLE = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const HANDLES_OWN_KEYS = `.cm-editor, input, textarea, select, ${CONTENT_EDITABLE}`;

/**
 * More keys for a global command (the frozen Command type carries one shortcut). An alias acts only while
 * its command is registered with scope 'global', and only here: the palette, the tooltips and the native
 * menu show the command's own shortcut.
 */
export const GLOBAL_ALIASES: Readonly<Partial<Record<CommandId, readonly string[]>>> = {
  // The shortcut is ⌘=; ⌘+ is 增大字号 too, always by its label (an ASCII label never reaches '=' by position,
  // see lookup). matchShortcut wants Shift exactly as written: a '+' that needs Shift — US ⌘⇧=, which Chromium
  // reports as '+' or as '=', and the '+' of JIS, French Mac or Dvorak — is 'Mod-Shift-+' / 'Mod-Shift-=';
  // the numpad + and a + key that needs no Shift (German, Swedish …) are 'Mod-+'.
  'view.fontLarger': ['Mod-Shift-=', 'Mod-Shift-+', 'Mod-+'],
};

export interface ShortcutHooks {
  /** Runs for an editor-scope shortcut pressed outside the editor / text inputs / overlay. */
  editorCommand?(id: CommandId): void;
  /** ⌘Z (false) / ⇧⌘Z, Ctrl-Y (true) pressed where nothing handles its own undo. */
  history?(redo: boolean): void;
  /** An editor-scope shortcut pressed inside a contenteditable (not CodeMirror's); true = handled. */
  editableCommand?(id: CommandId, el: Element): boolean;
}

/** What a key means to this listener. */
type Hit =
  | { readonly kind: 'global'; readonly id: CommandId }
  | { readonly kind: 'editor'; readonly id: CommandId }
  | { readonly kind: 'history'; readonly redo: boolean };

/** `key` is the shortcut's key as parseShortcut reads it, compared with the event's label in pass one. */
interface Binding { readonly hit: Hit; readonly shortcut: string; readonly key: string }

const bind = (hit: Hit, shortcut: string): Binding => ({ hit, shortcut, key: parseShortcut(shortcut).key });

/** CodeMirror's historyKeymap. Known here even where CodeMirror handles the key itself: a label that means
 *  undo must not be read by its position (Dvorak's Z sits on the US '/' key, which is 切换模式). */
const HISTORY: readonly Binding[] = [
  bind({ kind: 'history', redo: false }, 'Mod-z'),
  bind({ kind: 'history', redo: true }, 'Mod-Shift-z'),
  ...(IS_MAC ? [] : [bind({ kind: 'history', redo: true }, 'Mod-y')]),
];

/** A label that is a Latin letter: it means that letter, never the command at its US position. */
const LATIN_LETTER = /^[a-z]$/;
/** A label that is one printable ASCII character (! … ~). */
const PRINTABLE_ASCII = /^[!-~]$/;
/** The keys of 设置, 增大字号 and 减小字号 (⌘, ⌘= ⌘-), which other layouts put brackets, quotes and Shift symbols
 *  on (Dvorak ']' '[' on the US '=' '-' keys, French-Mac '_', AZERTY ';' on the US ',' key): an ASCII label never
 *  reaches them by position, so those keys keep the meaning they had before these commands existed. */
const POSITION_GUARDED: ReadonlySet<string> = new Set([',', '=', '-']);

/**
 * The first binding the key names by its label (e.key, compared the way keys.ts compares it, with the exact
 * modifiers of matchShortcut), else the first it names by its physical position — except that a Latin letter
 * is never read by position, and a printable ASCII label never reaches a POSITION_GUARDED key that way.
 * src/shared/keys.ts is frozen and matches both ways at once; with the label already ruled out for every
 * binding, matchShortcut in the second pass can only succeed by position.
 */
function lookup(bindings: readonly Binding[], e: KeyboardEvent): Hit | null {
  const key = e.key || '';
  const label = key.length === 1 ? key.toLowerCase() : key;
  for (const b of bindings) if (b.key === label && matchShortcut(e, b.shortcut)) return b.hit;
  if (LATIN_LETTER.test(label)) return null;
  const ascii = PRINTABLE_ASCII.test(label);
  for (const b of bindings) if (!(ascii && POSITION_GUARDED.has(b.key)) && matchShortcut(e, b.shortcut)) return b.hit;
  return null;
}

/** The undo / redo keys CodeMirror's historyKeymap binds: Mod-z, Mod-Shift-z, and Mod-y off the Mac, read the way
 *  lookup reads them (a German-layout Ctrl+Y off the Mac is redo, not undo through the US Z key; a Cyrillic я on
 *  the US Z key is undo by its position). */
export function historyKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  const hit = lookup(HISTORY, e);
  return hit?.kind === 'history' ? (hit.redo ? 'redo' : 'undo') : null;
}

export function installShortcuts(registry: CommandRegistry, target: Window = window, hooks: ShortcutHooks = {}): () => void {
  // Global commands (each followed by its aliases), then the undo / redo keys, then the editor-scope
  // commands: the order only settles a tie inside one pass, as registry order did before.
  let bindings: readonly Binding[] = [];
  const refresh = (): void => {
    const globals: Binding[] = [];
    const editors: Binding[] = [];
    for (const c of registry.list()) {
      if (c.scope === 'global') {
        const hit: Hit = { kind: 'global', id: c.id };
        if (c.shortcut) globals.push(bind(hit, c.shortcut));
        for (const s of GLOBAL_ALIASES[c.id] ?? []) globals.push(bind(hit, s));
      } else if (c.scope === 'editor' && c.shortcut) {
        editors.push(bind({ kind: 'editor', id: c.id }, c.shortcut));
      }
    }
    bindings = [...globals, ...HISTORY, ...editors];
  };
  refresh();
  const offChange = registry.onChange(refresh);

  const onKeyDown = (e: KeyboardEvent): void => {
    // Every shortcut handled here carries Mod; bail out early on plain typing (hot path while editing).
    if (!e.metaKey && !e.ctrlKey) return;
    const el = e.target instanceof Element ? e.target : null;
    const overlay = openOverlay(el?.ownerDocument ?? target.document);
    if (overlay) {
      // The topmost open overlay owns every key the app binds, wherever the focus is (fix round 4e: before, only a
      // key whose target was inside it; with the focus on <body> or behind the overlay ⌘B / ⌘= acted behind it):
      // consumed, never run behind it. On the macOS desktop that is what keeps the native menu out: Electron honours
      // registerAccelerator:false only on Linux / Windows, and AppKit runs the menu item of any key the page leaves
      // unconsumed (⌘Z on a 设置 radio would close the panel and undo the document; ⌘= / ⌘O / ⌘B would act behind
      // it). The overlays' own listeners run after this one and do not look at defaultPrevented, so Escape / Enter /
      // Tab and 设置's ⌘, still reach them.
      // Left unconsumed: keys the app does not bind (⌘W, ⌘Q, ⌘C / ⌘V / ⌘X, ⌘A, ⌘H …: the menu roles and the
      // field's own editing), and undo / redo in a text field, whose step is the field's own (the native 撤销
      // reaches native.ts fieldHistory, G39; on the web the browser undoes the field).
      const hit = lookup(bindings, e);
      if (hit?.kind === 'global' && hit.id === 'view.settings' && overlay.matches('.mdr-palette')) {
        // The one key that runs: ⌘, in the palette opens 设置 (the command closes the palette first).
        e.preventDefault();
        registry.run(hit.id);
        return;
      }
      // Mod-s even when nothing binds it: never the browser's own "save page" dialog on top of ours.
      if (matchShortcut(e, 'Mod-s') || (hit && !(hit.kind === 'history' && isUiTextField(el)))) e.preventDefault();
      return;
    }
    const hit = lookup(bindings, e);
    if (!hit) return;
    if (hit.kind === 'global') {
      e.preventDefault();
      registry.run(hit.id);
      return;
    }
    if (el?.closest(HANDLES_OWN_KEYS)) {
      // CodeMirror, text inputs: their own handling. A contenteditable (the preview session) keeps its own
      // undo / redo and may hand an editor-scope command it does not implement to App.
      if (hit.kind !== 'editor' || !hooks.editableCommand) return;
      const host = el.closest('.cm-editor, input, textarea, select') ? null : el.closest(CONTENT_EDITABLE);
      if (host && hooks.editableCommand(hit.id, host)) e.preventDefault();
      return;
    }
    if (hit.kind === 'history') {
      if (!hooks.history) return;
      e.preventDefault();
      hooks.history(hit.redo);
      return;
    }
    if (!hooks.editorCommand) return;
    e.preventDefault();
    hooks.editorCommand(hit.id);
  };

  target.addEventListener('keydown', onKeyDown, true);
  return () => {
    target.removeEventListener('keydown', onKeyDown, true);
    offChange();
  };
}
