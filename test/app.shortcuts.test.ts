// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/app/registry';
import { GLOBAL_ALIASES, historyKey, installShortcuts } from '../src/app/shortcuts';
import { IS_MAC } from '../src/shared/keys';

/** KeyboardEvent with Mod mapped to the platform modifier (same rule as keys.ts). */
function key(k: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}, target: EventTarget = window): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: k,
    metaKey: !!mods.mod && IS_MAC,
    ctrlKey: !!mods.mod && !IS_MAC,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(e);
  return e;
}

describe('installShortcuts', () => {
  const offs: Array<() => void> = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    document.body.innerHTML = '';
  });

  const setup = () => {
    const registry = createCommandRegistry();
    const save = vi.fn();
    const cycle = vi.fn();
    const bold = vi.fn();
    registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run: save });
    registry.register({ id: 'view.cycleMode', title: '切换模式', shortcut: 'Mod-/', scope: 'global', run: cycle });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: bold });
    offs.push(installShortcuts(registry));
    return { registry, save, cycle, bold };
  };

  it('runs matching global commands and prevents the default', () => {
    const { save, cycle } = setup();
    const e = key('s', { mod: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    key('/', { mod: true });
    expect(cycle).toHaveBeenCalledTimes(1);
  });

  it('ignores editor-scope commands, plain keys and wrong modifiers', () => {
    const { save, bold } = setup();
    key('b', { mod: true });
    expect(bold).not.toHaveBeenCalled();
    key('s');
    key('s', { mod: true, shift: true });
    expect(save).not.toHaveBeenCalled();
  });

  it('intercepts Mod-s from inside the editor (event bubbling up from a child)', () => {
    const { save } = setup();
    const editor = document.createElement('div');
    editor.className = 'cm-content';
    document.body.appendChild(editor);
    const e = key('s', { mod: true }, editor);
    expect(save).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('skips commands while the palette or a dialog owns the target, but still swallows Mod-s', () => {
    const { save, cycle } = setup();
    const palette = document.createElement('div');
    palette.className = 'mdr-palette';
    const input = document.createElement('input');
    palette.appendChild(input);
    document.body.appendChild(palette);
    key('/', { mod: true }, input);
    expect(cycle).not.toHaveBeenCalled();
    const e = key('s', { mod: true }, input);
    expect(save).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);
  });

  it('an overlay swallows Mod-s even while nothing binds it (never the browser\'s "save page" dialog on top)', () => {
    offs.push(installShortcuts(createCommandRegistry()));
    const dialog = document.createElement('div');
    dialog.className = 'mdr-dialog';
    document.body.appendChild(dialog);
    expect(key('s', { mod: true }, dialog).defaultPrevented).toBe(true);
    // Fix round 4e: while the question is up it owns the keys wherever the focus is.
    expect(key('s', { mod: true }, document.body).defaultPrevented).toBe(true);
    dialog.remove();
    expect(key('s', { mod: true }, document.body).defaultPrevented).toBe(false);
  });

  it('routes an editor-scope shortcut to hooks.editorCommand outside the editor / inputs / overlay', () => {
    const registry = createCommandRegistry();
    const editorCommand = vi.fn();
    const find = vi.fn();
    const bold = vi.fn();
    registry.register({ id: 'edit.find', title: '查找', shortcut: 'Mod-f', scope: 'editor', run: find });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: bold });
    offs.push(installShortcuts(registry, window, { editorCommand }));
    const preview = document.createElement('div');
    preview.className = 'mdr-preview';
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmContent = document.createElement('div');
    cm.appendChild(cmContent);
    const input = document.createElement('input');
    const palette = document.createElement('div');
    palette.className = 'mdr-palette';
    palette.hidden = true; // closed, as the app keeps it (fix round 4e: an open palette owns every key)
    const paletteInput = document.createElement('input');
    palette.appendChild(paletteInput);
    document.body.append(preview, cm, input, palette);

    // ⌘F from the preview: the preview evicts far-away blocks, so the editor's search panel wins.
    let e = key('f', { mod: true }, preview);
    expect(editorCommand.mock.calls).toEqual([['edit.find']]);
    expect(e.defaultPrevented).toBe(true);
    // ⌘B in 预览 used to do nothing at all while the 格式 menu still showed it as available.
    e = key('b', { mod: true }, preview);
    expect(editorCommand.mock.calls).toEqual([['edit.find'], ['edit.bold']]);
    expect(e.defaultPrevented).toBe(true);
    e = key('b', { mod: true }, document.body);
    expect(editorCommand).toHaveBeenCalledTimes(3);

    // The command itself is never run here — App decides how to bring the editor back first.
    expect(find).not.toHaveBeenCalled();
    expect(bold).not.toHaveBeenCalled();

    key('f', { mod: true }, cmContent);      // CodeMirror's own keymap owns it
    key('b', { mod: true }, cmContent);
    key('f', { mod: true }, input);          // native find-in-field behaviour
    palette.hidden = false;
    key('b', { mod: true }, paletteInput);   // overlay owns the target
    key('b', { mod: true }, preview);        // and every key the app binds while it is open (fix round 4e)
    palette.hidden = true;
    key('b', { mod: true, shift: true }, preview);
    key('b', {}, preview);
    expect(editorCommand).toHaveBeenCalledTimes(3);
  });

  it('decision U2: ⌘Z / ⇧⌘Z outside the editor, inputs, contenteditables and overlays go to hooks.history', () => {
    const registry = createCommandRegistry();
    const history = vi.fn();
    offs.push(installShortcuts(registry, window, { history }));
    const preview = document.createElement('div');
    preview.className = 'mdr-preview';
    const btn = document.createElement('button');
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmContent = document.createElement('div');
    cmContent.setAttribute('contenteditable', 'true');
    cm.appendChild(cmContent);
    const session = document.createElement('section');
    session.setAttribute('contenteditable', 'true');
    preview.appendChild(session);
    const input = document.createElement('input');
    const dialog = document.createElement('div');
    dialog.className = 'mdr-dialog';
    document.body.append(preview, btn, cm, input);

    let e = key('z', { mod: true }, preview);
    expect(history.mock.calls).toEqual([[false]]);
    expect(e.defaultPrevented).toBe(true);
    e = key('Z', { mod: true, shift: true }, btn);
    expect(history.mock.calls).toEqual([[false], [true]]);
    expect(e.defaultPrevented).toBe(true);
    key('z', { mod: true }, document.body);
    expect(history).toHaveBeenCalledTimes(3);

    // Everything that has its own undo keeps it.
    for (const t of [cmContent, session, input]) {
      e = key('z', { mod: true }, t);
      expect(e.defaultPrevented).toBe(false);
    }
    // A question owns the keys the app binds: consumed (on the macOS desktop an unconsumed ⌘Z reaches the native
    // 撤销 and undoes the document behind the question), never run — wherever the focus is (fix round 4e).
    document.body.append(dialog);
    e = key('z', { mod: true }, dialog);
    expect(e.defaultPrevented).toBe(true);
    e = key('z', { mod: true }, preview);
    expect(e.defaultPrevented).toBe(true);
    key('z', {}, preview);                          // plain z
    key('z', { mod: true, alt: true }, preview);
    expect(history).toHaveBeenCalledTimes(3);
  });

  it('historyKey: the keys of CodeMirror\'s historyKeymap', () => {
    const k = (key: string, mods: { mod?: boolean; shift?: boolean }) =>
      new KeyboardEvent('keydown', { key, metaKey: !!mods.mod && IS_MAC, ctrlKey: !!mods.mod && !IS_MAC, shiftKey: !!mods.shift });
    expect(historyKey(k('z', { mod: true }))).toBe('undo');
    expect(historyKey(k('Z', { mod: true, shift: true }))).toBe('redo');
    expect(historyKey(k('y', { mod: true }))).toBe(IS_MAC ? null : 'redo');
    expect(historyKey(k('z', {}))).toBeNull();
  });

  it('an editor-scope shortcut inside a contenteditable goes to hooks.editableCommand (true = handled)', () => {
    const registry = createCommandRegistry();
    const editorCommand = vi.fn();
    const handled = new Set(['edit.heading1']);
    const editableCommand = vi.fn((id: string) => handled.has(id));
    registry.register({ id: 'edit.heading1', title: '标题 1', shortcut: 'Mod-1', scope: 'editor', run: vi.fn() });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run: vi.fn() });
    offs.push(installShortcuts(registry, window, { editorCommand, editableCommand }));
    const session = document.createElement('section');
    session.setAttribute('contenteditable', 'true');
    const inner = document.createElement('strong');
    session.appendChild(inner);
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmContent = document.createElement('div');
    cmContent.setAttribute('contenteditable', 'true');
    cm.appendChild(cmContent);
    const input = document.createElement('input');
    document.body.append(session, cm, input);

    let e = key('1', { mod: true }, inner);
    expect(editableCommand.mock.calls).toEqual([['edit.heading1', session]]);
    expect(e.defaultPrevented).toBe(true);
    e = key('b', { mod: true }, inner);           // not handled by App → left to the session
    expect(editableCommand).toHaveBeenCalledTimes(2);
    expect(e.defaultPrevented).toBe(false);
    // CodeMirror's own contenteditable and plain inputs are not "a contenteditable" here.
    key('1', { mod: true }, cmContent);
    key('1', { mod: true }, input);
    expect(editableCommand).toHaveBeenCalledTimes(2);
    expect(editorCommand).not.toHaveBeenCalled();
  });

  it('runs no editor-scope command when no hook is installed', () => {
    const { bold } = setup();
    key('b', { mod: true }, document.body);
    expect(bold).not.toHaveBeenCalled();
  });

  it('picks up commands registered after installation and stops after dispose', () => {
    const registry = createCommandRegistry();
    const off = installShortcuts(registry);
    const open = vi.fn();
    registry.register({ id: 'file.open', title: '打开', shortcut: 'Mod-o', scope: 'global', run: open });
    key('o', { mod: true });
    expect(open).toHaveBeenCalledTimes(1);
    off();
    key('o', { mod: true });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- CONTRACT §12.7
// Aliases and two-pass matching: the key's label (e.key) first, over every shortcut the listener knows, then
// its physical position (e.code). Events are built like a real layout delivers them: `code` is the US key
// at that position, `key` what the layout prints on it. Mod = Ctrl in jsdom (IS_MAC is false there).
describe('installShortcuts: aliases and two-pass matching', () => {
  const offs: Array<() => void> = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    document.body.innerHTML = '';
  });

  /** A keydown as a layout delivers it: what the key prints (`key`) and where it sits (`code`). */
  function press(k: string, code: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}, target: EventTarget = window): KeyboardEvent {
    const e = new KeyboardEvent('keydown', {
      key: k,
      code,
      metaKey: !!mods.mod && IS_MAC,
      ctrlKey: !!mods.mod && !IS_MAC,
      shiftKey: !!mods.shift,
      altKey: !!mods.alt,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(e);
    return e;
  }

  /** App's global commands of §12.7 next to the old ones, in App's registration order. */
  const setup = (hooks: Parameters<typeof installShortcuts>[2] = {}) => {
    const registry = createCommandRegistry();
    const ran: string[] = [];
    const reg = (id: Parameters<typeof registry.get>[0], shortcut: string | undefined, scope: 'global' | 'editor' = 'global') =>
      registry.register({ id, title: id, shortcut, scope, run: () => { ran.push(id); } });
    reg('file.open', 'Mod-o');
    reg('file.save', 'Mod-s');
    reg('view.cycleMode', 'Mod-/');
    reg('view.toggleTheme', 'Mod-Shift-l');
    reg('view.settings', 'Mod-,');
    reg('view.fontLarger', 'Mod-=');
    reg('view.fontSmaller', 'Mod--');
    reg('view.fontReset', undefined);
    reg('edit.bold', 'Mod-b', 'editor');
    reg('edit.link', 'Mod-k', 'editor');
    reg('edit.heading6', 'Mod-6', 'editor');
    offs.push(installShortcuts(registry, window, hooks));
    return { registry, ran };
  };

  it('⌘= / ⌘- run the font commands; ⌘+ (Shift, US) and the numpad + are aliases of 增大字号', () => {
    const { ran } = setup();
    expect(press('=', 'Equal', { mod: true }).defaultPrevented).toBe(true);
    expect(press('-', 'Minus', { mod: true }).defaultPrevented).toBe(true);
    expect(ran).toEqual(['view.fontLarger', 'view.fontSmaller']);
    ran.length = 0;
    // ⌘+ on a US keyboard: Shift on the = key. Windows / Linux report '+', macOS may report '='.
    expect(press('+', 'Equal', { mod: true, shift: true }).defaultPrevented).toBe(true);
    expect(press('=', 'Equal', { mod: true, shift: true }).defaultPrevented).toBe(true);
    // The numpad, and a layout whose + key needs no Shift (German: the key right of Ü).
    expect(press('+', 'NumpadAdd', { mod: true }).defaultPrevented).toBe(true);
    expect(press('+', 'BracketRight', { mod: true }).defaultPrevented).toBe(true);
    // The numpad - is a plain '-'.
    expect(press('-', 'NumpadSubtract', { mod: true }).defaultPrevented).toBe(true);
    expect(ran).toEqual(['view.fontLarger', 'view.fontLarger', 'view.fontLarger', 'view.fontLarger', 'view.fontSmaller']);
    // ⌘, opens 设置; 恢复默认字号 has no key.
    ran.length = 0;
    press(',', 'Comma', { mod: true });
    press('0', 'Digit0', { mod: true });
    expect(ran).toEqual(['view.settings']);
  });

  it('an alias acts only while its command is registered', () => {
    const registry = createCommandRegistry();
    const larger = vi.fn();
    offs.push(installShortcuts(registry));
    expect(GLOBAL_ALIASES['view.fontLarger']).toEqual(['Mod-Shift-=', 'Mod-Shift-+', 'Mod-+']);
    expect(press('+', 'NumpadAdd', { mod: true }).defaultPrevented).toBe(false);
    expect(press('+', 'Equal', { mod: true, shift: true }).defaultPrevented).toBe(false);
    // Registered after installation: the aliases arrive with their command (registry.onChange).
    registry.register({ id: 'view.fontLarger', title: '增大字号', shortcut: 'Mod-=', scope: 'global', run: larger });
    expect(press('+', 'NumpadAdd', { mod: true }).defaultPrevented).toBe(true);
    expect(press('+', 'Equal', { mod: true, shift: true }).defaultPrevented).toBe(true);
    expect(larger).toHaveBeenCalledTimes(2);
    // An editor-scope registration under that id would not take the global aliases along.
    registry.register({ id: 'view.fontLarger', title: '增大字号', shortcut: 'Mod-=', scope: 'editor', run: larger });
    expect(press('+', 'NumpadAdd', { mod: true }).defaultPrevented).toBe(false);
    expect(larger).toHaveBeenCalledTimes(2);
  });

  it('German layout: ⌘- (label "-" on the US "/" key) is 减小字号, not 切换模式', () => {
    const { ran } = setup();
    const e = press('-', 'Slash', { mod: true });
    expect(ran).toEqual(['view.fontSmaller']);
    expect(e.defaultPrevented).toBe(true);
    // German ⌘+ is the unshifted + key; the US '/' position no longer means 切换模式 there (accepted, README).
    press('+', 'BracketRight', { mod: true });
    press('/', 'Digit7', { mod: true, shift: true });
    expect(ran).toEqual(['view.fontSmaller', 'view.fontLarger']);
  });

  it('French Mac layout: ⌘- (on the US "=" key) is 减小字号 and ⌘= (on the US "/" key) is 增大字号', () => {
    const { ran } = setup();
    press('-', 'Equal', { mod: true });
    press('=', 'Slash', { mod: true });
    expect(ran).toEqual(['view.fontSmaller', 'view.fontLarger']);
  });

  it('AZERTY Ctrl+6 (label "-") is 减小字号 (accepted, README); 标题 6 is not routed', () => {
    const editorCommand = vi.fn();
    const { ran } = setup({ editorCommand });
    const e = press('-', 'Digit6', { mod: true }, document.body);
    expect(ran).toEqual(['view.fontSmaller']);
    expect(e.defaultPrevented).toBe(true);
    expect(editorCommand).not.toHaveBeenCalled();
  });

  it('the physical fallback still works where the label names nothing (Cyrillic ⌘S, ⌘O; the US keys themselves)', () => {
    const { ran } = setup();
    expect(press('ы', 'KeyS', { mod: true }).defaultPrevented).toBe(true);
    press('щ', 'KeyO', { mod: true });
    press('Д', 'KeyL', { mod: true, shift: true });
    press('б', 'Comma', { mod: true });
    expect(ran).toEqual(['file.save', 'file.open', 'view.toggleTheme', 'view.settings']);
    ran.length = 0;
    press('/', 'Slash', { mod: true });
    press('s', 'KeyS', { mod: true });
    expect(ran).toEqual(['view.cycleMode', 'file.save']);
  });

  it('a label that names an editor command or an undo key is never re-read by its position', () => {
    const editorCommand = vi.fn();
    const history = vi.fn();
    const { ran } = setup({ editorCommand, history });
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmContent = document.createElement('div');
    cm.appendChild(cmContent);
    document.body.appendChild(cm);
    // Turkish F: B sits on the US ',' key. Without this rule ⌘B would open 设置 instead of making text bold.
    let e = press('b', 'Comma', { mod: true }, cmContent);
    expect(e.defaultPrevented).toBe(false); // CodeMirror's keymap reads the label: 加粗
    e = press('b', 'Comma', { mod: true }, document.body);
    expect(editorCommand.mock.calls).toEqual([['edit.bold']]);
    expect(e.defaultPrevented).toBe(true);
    // Dvorak: Z sits on the US '/' key (切换模式).
    e = press('z', 'Slash', { mod: true }, cmContent);
    expect(e.defaultPrevented).toBe(false);
    press('z', 'Slash', { mod: true }, document.body);
    expect(history.mock.calls).toEqual([[false]]);
    // Bépo: K sits on the US B key — 链接, not 加粗 (the editor-scope commands get the same two passes).
    press('k', 'KeyB', { mod: true }, document.body);
    expect(editorCommand.mock.calls).toEqual([['edit.bold'], ['edit.link']]);
    expect(ran).toEqual([]);
  });

  it('historyKey reads the label first: a German-layout Ctrl+Y off the Mac is redo', () => {
    const k = (key: string, code: string) => new KeyboardEvent('keydown', { key, code, metaKey: IS_MAC, ctrlKey: !IS_MAC });
    // On the Mac nothing binds ⌘Y, and a Latin letter is never read by its position (US Z).
    expect(historyKey(k('y', 'KeyZ'))).toBe(IS_MAC ? null : 'redo');
    expect(historyKey(k('z', 'KeyY'))).toBe('undo');
    expect(historyKey(k('я', 'KeyZ'))).toBe('undo'); // Cyrillic: the position still counts
  });

  it('设置 (.mdr-settings) owns its keys like the palette and dialogs: global shortcuts are swallowed', () => {
    const { ran } = setup();
    const backdrop = document.createElement('div');
    backdrop.className = 'mdr-settings-backdrop';
    const panel = document.createElement('div');
    panel.className = 'mdr-settings';
    panel.tabIndex = -1;
    const input = document.createElement('input');
    panel.appendChild(input);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    for (const t of [panel, input]) {
      // Consumed, not run: on the macOS desktop an unconsumed key would reach the native menu (打开…, 切换主题,
      // 增大字号) and act behind the panel.
      expect(press('o', 'KeyO', { mod: true }, t).defaultPrevented).toBe(true);
      expect(press('l', 'KeyL', { mod: true, shift: true }, t).defaultPrevented).toBe(true);
      expect(press('=', 'Equal', { mod: true }, t).defaultPrevented).toBe(true);
      // ⌘, is the panel's own key (its listener keeps the panel open and focuses it): consumed here, not run.
      expect(press(',', 'Comma', { mod: true }, t).defaultPrevented).toBe(true);
      // Never the browser's "save page" dialog on top of it.
      expect(press('s', 'KeyS', { mod: true }, t).defaultPrevented).toBe(true);
    }
    expect(ran).toEqual([]);
    // Fix round 4e: while the panel is open it owns the keys wherever the focus is (<body> here).
    expect(press('o', 'KeyO', { mod: true }, document.body).defaultPrevented).toBe(true);
    expect(ran).toEqual([]);
    // Once it is closed everything works again.
    backdrop.remove();
    press('o', 'KeyO', { mod: true }, document.body);
    expect(ran).toEqual(['file.open']);
  });

  it('plain typing leaves at once: nothing but the Mod flags is read (hot path)', () => {
    setup({ editorCommand: vi.fn(), history: vi.fn(), editableCommand: vi.fn(() => true) });
    const reads: string[] = [];
    for (const [k, code, shift] of [['a', 'KeyA', false], ['A', 'KeyA', true], ['-', 'Minus', false], ['+', 'Equal', true]] as const) {
      const e = new KeyboardEvent('keydown', { key: k, code, shiftKey: shift, bubbles: true, cancelable: true });
      for (const p of ['key', 'code', 'target', 'shiftKey', 'altKey'] as const) {
        const desc = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, p) ?? Object.getOwnPropertyDescriptor(Event.prototype, p)!;
        // Only reads made by shortcuts.ts count (jsdom's own :focus-visible tracking reads `key` too).
        Object.defineProperty(e, p, {
          get() {
            if (/src[\\/]app[\\/]shortcuts\.ts/.test(new Error().stack ?? '')) reads.push(p);
            return desc.get!.call(this);
          },
        });
      }
      document.body.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(reads).toEqual([]);
    // The probe itself works: a Mod key is read further (once per shortcut compared).
    const e = new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', ctrlKey: !IS_MAC, metaKey: IS_MAC, bubbles: true, cancelable: true });
    const desc = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, 'key')!;
    Object.defineProperty(e, 'key', {
      get() {
        if (/src[\\/]app[\\/]shortcuts\.ts/.test(new Error().stack ?? '')) reads.push('key');
        return desc.get!.call(this);
      },
    });
    document.body.dispatchEvent(e);
    expect(reads.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- overlays and keyboard layouts (fix round)
// Every key App binds, with App's real shortcuts: the global commands (App.ts), the editor-scope commands
// (src/editor/commands.ts) and CodeMirror's undo / redo. Mod = Ctrl in jsdom (IS_MAC is false there).
describe('installShortcuts: overlays own the app\'s keys; letters and ASCII labels follow their label', () => {
  const offs: Array<() => void> = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    document.body.innerHTML = '';
  });

  type Mods = { mod?: boolean; shift?: boolean; alt?: boolean };
  /** A keydown as a layout delivers it: what the key prints (`key`) and where it sits (`code`). */
  function press(k: string, code: string, mods: Mods = {}, target: EventTarget = window): KeyboardEvent {
    const e = new KeyboardEvent('keydown', {
      key: k,
      code,
      metaKey: !!mods.mod && IS_MAC,
      ctrlKey: !!mods.mod && !IS_MAC,
      shiftKey: !!mods.shift,
      altKey: !!mods.alt,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(e);
    return e;
  }

  const GLOBALS: Array<[string, string | undefined]> = [
    ['file.new', undefined], ['file.open', 'Mod-o'], ['file.save', 'Mod-s'], ['file.saveAs', 'Mod-Shift-s'],
    ['file.exportHtml', undefined], ['view.cycleMode', 'Mod-/'], ['view.mode.edit', undefined], ['view.mode.split', undefined],
    ['view.mode.preview', undefined], ['view.toggleToc', 'Mod-Shift-o'], ['view.toggleTheme', 'Mod-Shift-l'],
    ['view.palette', 'Mod-Shift-p'], ['view.mountAll', undefined], ['view.togglePreviewEdit', 'Mod-Shift-e'],
    ['view.settings', 'Mod-,'], ['view.fontLarger', 'Mod-='], ['view.fontSmaller', 'Mod--'], ['view.fontReset', undefined],
  ];
  const EDITOR: Array<[string, string]> = [
    ['edit.bold', 'Mod-b'], ['edit.italic', 'Mod-i'], ['edit.code', 'Mod-e'], ['edit.link', 'Mod-k'],
    ['edit.heading1', 'Mod-1'], ['edit.heading2', 'Mod-2'], ['edit.heading3', 'Mod-3'], ['edit.heading4', 'Mod-4'],
    ['edit.heading5', 'Mod-5'], ['edit.heading6', 'Mod-6'], ['edit.paragraph', 'Mod-0'], ['edit.toggleTask', 'Mod-Shift-x'],
    ['edit.find', 'Mod-f'], ['edit.gotoLine', 'Mod-Alt-g'],
  ];

  /** App's command set and hooks, every effect logged in one list. */
  const setup = () => {
    const registry = createCommandRegistry();
    const log: string[] = [];
    for (const [id, shortcut] of GLOBALS) {
      registry.register({ id: id as Parameters<typeof registry.get>[0], title: id, shortcut, scope: 'global', run: () => { log.push(`run:${id}`); } });
    }
    for (const [id, shortcut] of EDITOR) {
      registry.register({ id: id as Parameters<typeof registry.get>[0], title: id, shortcut, scope: 'editor', run: () => { log.push(`run:${id}`); } });
    }
    offs.push(installShortcuts(registry, window, {
      editorCommand: (id) => { log.push(`editorCommand:${id}`); },
      history: (redo) => { log.push(redo ? 'history:redo' : 'history:undo'); },
      editableCommand: (id) => { log.push(`editableCommand:${id}`); return true; },
    }));
    return { registry, log };
  };

  /** 设置, the palette and a question, built like the real ones (settingsPanel.ts, palette.ts, dialogs.ts). */
  const overlays = () => {
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Node[]): HTMLElementTagNameMap[K] => {
      const n = document.createElement(tag);
      for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, v);
      n.append(...kids);
      return n;
    };
    const radio = el('input', { type: 'radio', name: 'mdr-theme', value: 'dark' });
    const size = el('input', { type: 'number', min: '12', max: '32' });
    const fontField = el('input', { type: 'text' });
    const select = el('select', {}, el('option', { value: 'default' }));
    const toggle = el('input', { type: 'checkbox', role: 'switch' });
    const done = el('button', { type: 'button' });
    const settings = el('div', { class: 'mdr-settings', role: 'dialog', tabindex: '-1' }, radio, size, fontField, select, toggle, done);
    const paletteInput = el('input', { type: 'text', class: 'mdr-palette__input' });
    const palette = el('div', { class: 'mdr-palette', role: 'dialog' }, el('div', { class: 'mdr-palette__box' }, paletteInput));
    const dialogBtn = el('button', { type: 'button', class: 'mdr-dialog__btn' });
    const dialog = el('div', { class: 'mdr-dialog', role: 'alertdialog', tabindex: '-1' }, dialogBtn);
    document.body.append(el('div', { class: 'mdr-settings-backdrop' }, settings), palette, el('div', { class: 'mdr-dialog-backdrop' }, dialog));
    return { settings, radio, size, fontField, select, toggle, done, palette, paletteInput, dialog, dialogBtn };
  };

  /** The keys of every kind the app binds: global, alias, undo / redo, editor-scope. */
  const BOUND: Array<[string, string, Mods]> = [
    ['z', 'KeyZ', { mod: true }], ['Z', 'KeyZ', { mod: true, shift: true }], ['=', 'Equal', { mod: true }],
    ['-', 'Minus', { mod: true }], ['/', 'Slash', { mod: true }], ['b', 'KeyB', { mod: true }], ['o', 'KeyO', { mod: true }],
    ['L', 'KeyL', { mod: true, shift: true }], ['1', 'Digit1', { mod: true }], ['+', 'Equal', { mod: true, shift: true }],
    ['+', 'NumpadAdd', { mod: true }], [',', 'Comma', { mod: true }], ['f', 'KeyF', { mod: true }], ['0', 'Digit0', { mod: true }],
    ['P', 'KeyP', { mod: true, shift: true }], ['g', 'KeyG', { mod: true, alt: true }], ['s', 'KeyS', { mod: true }],
  ];

  it('on a 设置 radio every key the app binds is consumed and nothing runs (macOS: the native menu never gets it)', () => {
    const { log } = setup();
    const o = overlays();
    for (const t of [o.radio, o.select, o.toggle, o.done, o.settings]) {
      for (const [k, code, mods] of BOUND) {
        expect(press(k, code, mods, t).defaultPrevented, `${JSON.stringify([k, code, mods])} on ${t.tagName}`).toBe(true);
      }
      // Ctrl+Y is redo off the Mac; on the Mac nothing binds ⌘Y.
      expect(press('y', 'KeyY', { mod: true }, t).defaultPrevented).toBe(!IS_MAC);
    }
    expect(log).toEqual([]);
    // Fix round 4e: while an overlay is open the same keys are consumed on <body> too, and nothing runs.
    for (const [k, code, mods] of BOUND) expect(press(k, code, mods, document.body).defaultPrevented, JSON.stringify([k, code])).toBe(true);
    expect(log).toEqual([]);
    // With every overlay closed they act as before.
    for (const el of [o.settings.parentElement!, o.palette, o.dialog.parentElement!]) el.remove();
    press('z', 'KeyZ', { mod: true }, document.body);
    press('=', 'Equal', { mod: true }, document.body);
    press('b', 'KeyB', { mod: true }, document.body);
    expect(log).toEqual(['history:undo', 'run:view.fontLarger', 'editorCommand:edit.bold']);
  });

  it('in a text field of 设置 undo / redo stay the field\'s own (not consumed); the app\'s other keys are consumed', () => {
    const { log } = setup();
    const o = overlays();
    for (const t of [o.size, o.fontField]) {
      expect(press('z', 'KeyZ', { mod: true }, t).defaultPrevented).toBe(false);
      expect(press('Z', 'KeyZ', { mod: true, shift: true }, t).defaultPrevented).toBe(false);
      if (!IS_MAC) expect(press('y', 'KeyY', { mod: true }, t).defaultPrevented).toBe(false);
      for (const [k, code, mods] of BOUND.filter(([, code]) => code !== 'KeyZ')) {
        expect(press(k, code, mods, t).defaultPrevented, JSON.stringify([k, code, mods])).toBe(true);
      }
    }
    expect(log).toEqual([]);
  });

  it('in the palette input ⌘Z stays the field\'s, ⌘B is consumed and not run, ⌘, opens 设置', () => {
    const { log } = setup();
    const o = overlays();
    // The palette alone (fix round 4e: the topmost open overlay owns the keys, and a question would be above it).
    const settingsBackdrop = o.settings.parentElement!;
    const questionBackdrop = o.dialog.parentElement!;
    settingsBackdrop.remove();
    questionBackdrop.remove();
    expect(press('z', 'KeyZ', { mod: true }, o.paletteInput).defaultPrevented).toBe(false);
    expect(press('Z', 'KeyZ', { mod: true, shift: true }, o.paletteInput).defaultPrevented).toBe(false);
    expect(press('b', 'KeyB', { mod: true }, o.paletteInput).defaultPrevented).toBe(true);
    expect(press('o', 'KeyO', { mod: true }, o.paletteInput).defaultPrevented).toBe(true);
    expect(press('=', 'Equal', { mod: true }, o.paletteInput).defaultPrevented).toBe(true);
    expect(log).toEqual([]);
    // The one key that runs inside an overlay: view.settings closes the palette itself, then opens the panel.
    expect(press(',', 'Comma', { mod: true }, o.paletteInput).defaultPrevented).toBe(true);
    expect(log).toEqual(['run:view.settings']);
    // Fix round 4e: the same with the focus on <body> while the palette is the topmost open overlay.
    expect(press(',', 'Comma', { mod: true }, document.body).defaultPrevented).toBe(true);
    expect(log).toEqual(['run:view.settings', 'run:view.settings']);
    log.length = 0;
    // A question above the palette owns the keys: ⌘, in the palette's input is consumed and not run.
    document.body.append(questionBackdrop);
    expect(press(',', 'Comma', { mod: true }, o.paletteInput).defaultPrevented).toBe(true);
    // Only from the palette: in 设置 and in a question ⌘, is consumed and not run.
    o.palette.hidden = true;
    document.body.prepend(settingsBackdrop);
    expect(press(',', 'Comma', { mod: true }, o.radio).defaultPrevented).toBe(true);
    expect(press(',', 'Comma', { mod: true }, o.dialogBtn).defaultPrevented).toBe(true);
    questionBackdrop.remove();
    expect(press(',', 'Comma', { mod: true }, o.radio).defaultPrevented).toBe(true);
    expect(log).toEqual([]);
  });

  it('a question consumes the app\'s keys without running them (⌘Z never undoes the document behind it)', () => {
    const { log } = setup();
    const o = overlays();
    for (const t of [o.dialog, o.dialogBtn]) {
      for (const [k, code, mods] of BOUND) expect(press(k, code, mods, t).defaultPrevented, JSON.stringify([k, code])).toBe(true);
    }
    expect(log).toEqual([]);
  });

  it('keys the app does not bind stay unconsumed in every overlay: ⌘W, ⌘Q, copy / paste / cut, select all, ⌘M, ⌘H', () => {
    const { log } = setup();
    const o = overlays();
    const targets = [o.settings, o.radio, o.size, o.fontField, o.select, o.toggle, o.done, o.palette, o.paletteInput, o.dialog, o.dialogBtn];
    const free: Array<[string, string]> = [['w', 'KeyW'], ['q', 'KeyQ'], ['c', 'KeyC'], ['v', 'KeyV'], ['x', 'KeyX'], ['a', 'KeyA'], ['m', 'KeyM'], ['h', 'KeyH']];
    for (const t of targets) {
      for (const [k, code] of free) expect(press(k, code, { mod: true }, t).defaultPrevented, `${k} on ${t.className || t.tagName}`).toBe(false);
      // Other layouts: Dvorak ⌘W (on the US ',' key) and ⌘C (on the US I key) are not ⌘, / 斜体 there either.
      expect(press('w', 'Comma', { mod: true }, t).defaultPrevented).toBe(false);
      expect(press('c', 'KeyI', { mod: true }, t).defaultPrevented).toBe(false);
    }
    expect(log).toEqual([]);
  });

  /** Outcome of one key on a fresh target of each kind: what ran, and whether the default was prevented. */
  const outcome = (log: string[], k: string, code: string, mods: Mods, target: EventTarget): string => {
    log.length = 0;
    const e = press(k, code, { mod: true, ...mods }, target);
    return `${log.join(',') || '-'}${e.defaultPrevented ? ' prevented' : ''}`;
  };

  const targets = () => {
    const preview = document.createElement('div');
    preview.className = 'mdr-preview';
    const p = document.createElement('p');
    preview.appendChild(p);
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmContent = document.createElement('div');
    cmContent.setAttribute('contenteditable', 'true');
    cm.appendChild(cmContent);
    document.body.append(preview, cm);
    return { body: document.body, preview: p, editor: cmContent };
  };

  it('a key whose label names nothing is not read by its position when the label is a Latin letter, or ASCII meeting ⌘, ⌘= ⌘-', () => {
    const { log } = setup();
    const t = targets();
    const none: Array<[string, string, string, Mods]> = [
      ['Dvorak ⌘W', 'w', 'Comma', {}],              // was: 设置 (the window could not be closed from the keyboard)
      ['Dvorak ⌘]', ']', 'Equal', {}],              // was: 增大字号 (CodeMirror indents)
      ['Dvorak ⌘[', '[', 'Minus', {}],              // was: 减小字号 (CodeMirror outdents)
      ['Dvorak ⌘C', 'c', 'KeyI', {}],               // 0.2.1 too: 斜体 instead of copy
      ['Bépo ⌘G', 'g', 'Comma', {}],                // was: 设置 (CodeMirror's find-next)
      ['French-Mac ⌘⇧-', '_', 'Equal', { shift: true }], // was: 增大字号
      ['AZERTY ⌘W', 'w', 'KeyZ', {}],               // 0.2.1 too: 撤销 instead of closing the window
      ['AZERTY ⌘;', ';', 'Comma', {}],              // was: 设置
    ];
    for (const [name, k, code, mods] of none) {
      for (const [tn, el] of Object.entries(t)) expect(outcome(log, k, code, mods, el), `${name} in ${tn}`).toBe('-');
    }
  });

  it('labels still win and the position still serves labels outside ASCII: Cyrillic, the AZERTY digit row, numpad and Shift +', () => {
    const { log } = setup();
    const t = targets();
    const cases: Array<[string, string, string, Mods, string]> = [
      ['Russian ⌘Б', 'б', 'Comma', {}, 'run:view.settings prevented'],
      ['Cyrillic ⌘S', 'ы', 'KeyS', {}, 'run:file.save prevented'],
      ['US ⌘=', '=', 'Equal', {}, 'run:view.fontLarger prevented'],
      ['US ⌘⇧= reported as +', '+', 'Equal', { shift: true }, 'run:view.fontLarger prevented'],
      ['US ⌘⇧= reported as =', '=', 'Equal', { shift: true }, 'run:view.fontLarger prevented'],
      ['numpad ⌘+', '+', 'NumpadAdd', {}, 'run:view.fontLarger prevented'],
      ['US ⌘-', '-', 'Minus', {}, 'run:view.fontSmaller prevented'],
      ['US ⌘,', ',', 'Comma', {}, 'run:view.settings prevented'],
      ['AZERTY Ctrl+6', '-', 'Digit6', {}, 'run:view.fontSmaller prevented'],
      ['German ⌘-', '-', 'Slash', {}, 'run:view.fontSmaller prevented'],
      ['JIS ⌘⇧;', '+', 'Semicolon', { shift: true }, 'run:view.fontLarger prevented'],
      ['Dvorak ⌘S', 's', 'Semicolon', {}, 'run:file.save prevented'],
    ];
    for (const [name, k, code, mods, want] of cases) {
      for (const [tn, el] of Object.entries(t)) expect(outcome(log, k, code, mods, el), `${name} in ${tn}`).toBe(want);
    }
    // Editor-scope keys keep their routes: by label (Turkish-F B on the US ',' key) and, for a label outside ASCII
    // letters, by position (AZERTY '&' on the US 1 key).
    expect(outcome(log, 'b', 'Comma', {}, t.preview)).toBe('editorCommand:edit.bold prevented');
    expect(outcome(log, '&', 'Digit1', {}, t.preview)).toBe('editorCommand:edit.heading1 prevented');
    expect(outcome(log, '&', 'Digit1', {}, t.editor)).toBe('-');
    expect(outcome(log, 'я', 'KeyZ', {}, t.preview)).toBe('history:undo prevented');
  });
});
