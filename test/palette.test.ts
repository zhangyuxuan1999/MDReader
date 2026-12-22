// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPalette, disposePalette, filterCommands, fuzzyScore, runnableFirst, setPaletteFocusFallback } from '../src/editor/palette';
import { createToolbar, disposeToolbar, setToolbarTheme } from '../src/editor/toolbar';
import { createFakeRegistry } from './editor.helpers';
import type { Command } from '../src/shared/types';

const cmds: Command[] = [
  { id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run() {} },
  { id: 'file.saveAs', title: '另存为', shortcut: 'Mod-Shift-s', scope: 'global', run() {} },
  { id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() {} },
  { id: 'view.toggleTheme', title: '切换主题', scope: 'global', run() {}, enabled: () => false },
];

beforeEach(() => {
  document.body.replaceChildren();
});

describe('fuzzy matching', () => {
  it('matches subsequences and prefers tighter matches', () => {
    expect(fuzzyScore('sv', 'file.save')).toBeGreaterThanOrEqual(0);
    expect(fuzzyScore('xyz', 'file.save')).toBe(-1);
    expect(fuzzyScore('save', 'file.save')).toBeLessThan(fuzzyScore('sae', 'file.save'));
  });

  it('filters over title and id, case-insensitively, keeping everything for an empty query', () => {
    expect(filterCommands(cmds, '')).toEqual(cmds);
    expect(filterCommands(cmds, '保存').map((c) => c.id)).toEqual(['file.save']);
    expect(filterCommands(cmds, 'SAVE').map((c) => c.id)).toEqual(['file.save', 'file.saveAs']);
    expect(filterCommands(cmds, 'theme').map((c) => c.id)).toEqual(['view.toggleTheme']);
  });

  it('runnableFirst: the runnable commands first, then those whose enabled() is false, each group in its own order', () => {
    expect(runnableFirst(cmds).map((c) => c.id)).toEqual(['file.save', 'file.saveAs', 'edit.bold', 'view.toggleTheme']);
    expect(runnableFirst([cmds[3], cmds[0], cmds[2]]).map((c) => c.id)).toEqual(['file.save', 'edit.bold', 'view.toggleTheme']);
    expect(runnableFirst(cmds.slice(0, 3))).toEqual(cmds.slice(0, 3));
    expect(runnableFirst([])).toEqual([]);
  });
});

describe('createPalette', () => {
  function setup() {
    const overlay = document.createElement('div');
    document.body.appendChild(overlay);
    const registry = createFakeRegistry();
    for (const c of cmds) registry.register(c);
    const editorFocus = document.createElement('div');
    editorFocus.tabIndex = 0;
    document.body.appendChild(editorFocus);
    editorFocus.focus();
    const palette = createPalette(overlay, registry);
    const root = overlay.querySelector<HTMLElement>('.mdr-palette')!;
    const input = root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
    const items = () => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item')];
    return { registry, palette, root, input, items, editorFocus };
  }

  it('is hidden by default and lists every command on open', () => {
    const { palette, root, input, items } = setup();
    expect(root.hidden).toBe(true);
    expect(palette.isOpen()).toBe(false);
    palette.open();
    expect(root.hidden).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(items().map((li) => li.dataset.cmd)).toEqual(cmds.map((c) => c.id));
    expect(items()[0].classList.contains('is-active')).toBe(true);
    expect(items()[0].querySelector('kbd')?.textContent).toMatch(/S$/);
    expect(items()[3].classList.contains('is-disabled')).toBe(true);
  });

  it('its field takes no text replacement from the system (CONTRACT §12.13)', () => {
    expect(setup().input.getAttribute('autocorrect')).toBe('off');
  });

  it('filters while typing, navigates with arrows and runs with Enter, then refocuses', () => {
    const { palette, registry, input, items, editorFocus } = setup();
    palette.open();
    input.value = 'save';
    input.dispatchEvent(new Event('input'));
    expect(items().map((li) => li.dataset.cmd)).toEqual(['file.save', 'file.saveAs']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(items()[1].classList.contains('is-active')).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(items()[0].classList.contains('is-active')).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(registry.ran).toEqual(['file.saveAs']);
    expect(palette.isOpen()).toBe(false);
    expect(document.activeElement).toBe(editorFocus);
  });

  describe('the pointer', () => {
    /** The pointer at a place on the screen, over `el`: what the browser sends when it moved there, and also when `el`
     *  came to lie under it at rest (Chromium: a mouseover; Safari: a mousemove too). */
    const at = (y: number, el: Element): void => {
      for (const type of ['mouseover', 'mousemove']) el.dispatchEvent(new MouseEvent(type, { bubbles: true, screenX: 400, screenY: y }));
    };
    const key = (input: HTMLElement, k: string): void => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    };
    const type = (input: HTMLInputElement, text: string): void => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    };
    const active = (items: () => HTMLElement[]): number[] => items().flatMap((li, i) => (li.classList.contains('is-active') ? [i] : []));

    it('moving to an item makes it the Enter target', () => {
      const { palette, registry, input, items } = setup();
      palette.open();
      expect(active(items)).toEqual([0]);
      at(200, items()[1]);
      at(201, items()[2]);
      expect(active(items)).toEqual([2]);
      key(input, 'Enter');
      expect(registry.ran).toEqual(['edit.bold']);
    });

    it('at rest it chooses nothing: not as the palette opens over it, nor as letters filter the list, nor as ↑ ↓ move on', () => {
      const { palette, registry, input, items } = setup();
      palette.open();
      at(200, items()[2]);
      expect(active(items)).toEqual([0]);
      type(input, 'save');
      at(200, items()[1]);
      expect(active(items)).toEqual([0]);
      key(input, 'Enter');
      expect(registry.ran).toEqual(['file.save']);

      palette.open();
      at(200, items()[3]);
      for (const [k, want] of [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowUp', 1]] as const) {
        key(input, k);
        at(200, items()[3]);
        expect(active(items), k).toEqual([want]);
      }
      key(input, 'Enter');
      expect(registry.ran).toEqual(['file.save', 'file.saveAs']);
    });

    it('the entry it moved to is the target until the next letter: the first match again, until it moves again', () => {
      const { palette, input, items } = setup();
      palette.open();
      at(200, items()[2]);
      at(201, items()[2]);
      expect(active(items)).toEqual([2]);
      type(input, 'e');
      at(201, items()[2]);
      expect(active(items)).toEqual([0]);
      at(202, items()[2]);
      expect(active(items)).toEqual([2]);
    });

    it('its first event after the palette opened, or after it left the palette, only says where it rests', () => {
      const { palette, root, items } = setup();
      palette.open();
      at(200, items()[1]);
      at(210, items()[1]);
      expect(active(items)).toEqual([1]);
      // It moved while the palette was closed; the next opening finds it elsewhere.
      palette.close();
      palette.open();
      at(300, items()[3]);
      expect(active(items)).toEqual([0]);
      // To the menu bar, a question above the palette or another window, and back over the list.
      root.dispatchEvent(new MouseEvent('mouseleave'));
      at(400, items()[2]);
      expect(active(items)).toEqual([0]);
      at(401, items()[2]);
      expect(active(items)).toEqual([2]);
    });

    it('the wheel turned over the list chooses the entry that comes under it; ↑ ↓ scrolling the list do not', () => {
      const { palette, root, input, items } = setup();
      const list = root.querySelector<HTMLElement>('.mdr-palette__list')!;
      palette.open();
      at(200, items()[1]);
      list.scrollTop = 33;
      at(200, items()[2]);
      expect(active(items)).toEqual([2]);
      for (const li of items()) li.scrollIntoView = () => { list.scrollTop = 66; };
      key(input, 'ArrowDown');
      expect(list.scrollTop).toBe(66);
      at(200, items()[1]);
      expect(active(items)).toEqual([3]);
    });

    it('the list starts at its top when the palette opens and at every letter: the first entry, the target, shows', () => {
      const { palette, root, input, items } = setup();
      const list = root.querySelector<HTMLElement>('.mdr-palette__list')!;
      palette.open();
      at(200, items()[1]);
      list.scrollTop = 66;
      at(200, items()[3]);
      expect(active(items)).toEqual([3]);
      type(input, 'e');
      expect(list.scrollTop).toBe(0);
      at(200, items()[1]);   // the list went back by itself, the pointer still rests
      expect(active(items)).toEqual([0]);
      list.scrollTop = 66;
      palette.close();
      palette.open();
      expect(list.scrollTop).toBe(0);
    });

    it('a click at rest runs the entry; a dimmed one it only highlights, and Enter does nothing there', () => {
      const { palette, registry, input, items } = setup();
      palette.open();
      at(200, items()[3]);
      items()[3].dispatchEvent(new MouseEvent('click', { bubbles: true, screenX: 400, screenY: 200 }));
      expect(palette.isOpen()).toBe(true);
      expect(active(items)).toEqual([3]);
      key(input, 'Enter');
      expect(registry.ran).toEqual([]);
      items()[1].dispatchEvent(new MouseEvent('click', { bubbles: true, screenX: 400, screenY: 200 }));
      expect(registry.ran).toEqual(['file.saveAs']);
      expect(palette.isOpen()).toBe(false);
    });

    it('the entry it chose stays chosen when the list is read again (a mode chosen in the native menu)', () => {
      const { palette, root, registry, items } = setup();
      const chosen = () => root.querySelector<HTMLElement>('.is-active')!.dataset.cmd;
      palette.open();
      at(200, items()[2]);
      at(201, items()[2]);
      registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
      expect(items().map((li) => li.dataset.cmd)).toEqual(['file.save', 'file.saveAs', 'edit.bold', 'file.new', 'view.toggleTheme']);
      expect(chosen()).toBe('edit.bold');
      palette.close();
      palette.open();
      items()[4].dispatchEvent(new MouseEvent('click', { bubbles: true }));   // dimmed: chosen, not run
      registry.register({ id: 'file.open', title: '打开', scope: 'global', run() {} });
      expect(items()).toHaveLength(6);
      expect(chosen()).toBe('view.toggleTheme');
    });
  });

  /** A CodeMirror-shaped focus target (the editor's fallback). */
  const cmContent = (): HTMLElement => {
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const content = document.createElement('div');
    content.className = 'cm-content';
    content.tabIndex = 0;
    cm.appendChild(content);
    document.body.appendChild(cm);
    return content;
  };
  const press = (el: Element, k: string): void => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  };

  it('leaves the focus on <body> when it was there before open (the preview was clicked): Space keeps paging it', () => {
    const { palette, input, items, registry, editorFocus } = setup();
    const content = cmContent();
    // Closed by Escape, by the backdrop, by close(), by a global command: the editor never takes the keyboard.
    const ways: Array<[string, () => void]> = [
      ['Escape', () => press(input, 'Escape')],
      ['the backdrop', () => {
        const root = input.closest<HTMLElement>('.mdr-palette')!;
        root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      }],
      ['close()', () => palette.close()],
      ['a global command (Enter)', () => press(input, 'Enter')], // 保存 is the first item
      ['a global command (click)', () => items()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))],
    ];
    for (const [way, close] of ways) {
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement, way).toBe(document.body);
      palette.open();
      expect(document.activeElement, way).toBe(input);
      close();
      expect(palette.isOpen(), way).toBe(false);
      // Hidden, the input would keep the focus in jsdom (and until the next style update in a browser): blurred.
      expect(document.activeElement, way).toBe(document.body);
    }
    expect(registry.ran).toEqual(['file.save', 'file.save']);
    expect(document.activeElement).not.toBe(content);
    expect(editorFocus.isConnected).toBe(true);
  });

  it('an editor command chosen while <body> had the focus focuses the editor first, as before', () => {
    const { palette, input, items, registry, editorFocus } = setup();
    const content = cmContent();
    let focusedWhenRun: Element | null = null;
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() { focusedWhenRun = document.activeElement; } });
    editorFocus.blur();
    palette.open();
    input.value = '加粗';
    input.dispatchEvent(new Event('input'));
    expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.bold']);
    press(input, 'Enter');
    expect(palette.isOpen()).toBe(false);
    expect(registry.ran).toEqual(['edit.bold']);
    expect(focusedWhenRun).toBe(content);
    expect(document.activeElement).toBe(content);
  });

  it('gives the focus back to the element focused before open, or to the editor when that element is gone', () => {
    const { palette, input, editorFocus } = setup();
    const content = cmContent();
    palette.open();
    press(input, 'Escape');
    expect(document.activeElement).toBe(editorFocus);

    palette.open();
    editorFocus.remove(); // e.g. a preview-edit session committed meanwhile
    press(input, 'Escape');
    expect(document.activeElement).toBe(content);
  });

  it('that element still in the document but no longer focusable (a session block, ended as the palette took the focus): the editor', () => {
    const { palette, root, input, items, registry } = setup();
    const content = cmContent();
    let focusedWhenRun: Element | null = null;
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() { focusedWhenRun = document.activeElement; } });
    const ways: Array<[string, () => void]> = [
      ['Escape', () => press(input, 'Escape')],
      ['the backdrop', () => root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))],
      ['close()', () => palette.close()],
      ['a global command (Enter)', () => press(input, 'Enter')], // 保存 is the first item
      ['an editor command (加粗)', () => {
        input.value = '加粗';
        input.dispatchEvent(new Event('input'));
        expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.bold']);
        press(input, 'Enter');
      }],
    ];
    const blocks = (): HTMLElement => {
      const block = document.createElement('section');
      block.setAttribute('contenteditable', 'true');
      document.body.appendChild(block);
      block.focus();
      expect(document.activeElement).toBe(block);
      return block;
    };
    for (const [way, close] of ways) {
      const block = blocks();
      palette.open();
      // The session ends on its focusout and re-renders the block in place: still there, no longer editable.
      block.removeAttribute('contenteditable');
      close();
      expect(palette.isOpen(), way).toBe(false);
      expect(block.isConnected, way).toBe(true);
      expect(document.activeElement, way).toBe(content);
      block.remove();
    }
    expect(registry.ran).toEqual(['file.save', 'edit.bold']);
    expect(focusedWhenRun).toBe(content); // the editor had it before 加粗 ran

    // 预览: the editor cannot take it either, and the hidden palette lets go of it.
    content.removeAttribute('tabindex');
    const block = blocks();
    palette.open();
    block.removeAttribute('contenteditable');
    press(input, 'Escape');
    expect(document.activeElement).toBe(document.body);
  });

  it('App\'s hook (setPaletteFocusFallback) replaces that fallback: given the element and whether an editor command runs next, before it runs; null puts the editor back', () => {
    const { palette, root, input, items, registry, editorFocus } = setup();
    const content = cmContent();
    const order: string[] = [];
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() { order.push('run edit.bold'); } });
    registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run() { order.push('run file.save'); } });
    // App's decision is its own (CONTRACT §12.6); this one leaves the focus where it is (on <body> after the close).
    const hook = vi.fn((prev: Element, editorCommand: boolean) => { order.push(`hook ${prev.tagName} ${editorCommand}`); });
    setPaletteFocusFallback(palette, hook);
    // [way, the closing action, whether an editor command runs, what runs after the hook]
    const ways: Array<[string, () => void, boolean, string[]]> = [
      ['Escape', () => press(input, 'Escape'), false, []],
      ['the backdrop', () => root.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), false, []],
      ['close()', () => palette.close(), false, []],
      ['a global command (Enter)', () => press(input, 'Enter'), false, ['run file.save']], // 保存 is the first item
      ['an editor command (加粗)', () => {
        input.value = '加粗';
        input.dispatchEvent(new Event('input'));
        expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.bold']);
        press(input, 'Enter');
      }, true, ['run edit.bold']],
    ];
    for (const [way, close, editorCommand, then] of ways) {
      const block = document.createElement('section');
      block.setAttribute('contenteditable', 'true');
      document.body.appendChild(block);
      block.focus();
      palette.open();
      block.removeAttribute('contenteditable'); // the session ended on its focusout: still there, no longer focusable
      order.length = 0;
      close();
      expect(palette.isOpen(), way).toBe(false);
      expect(hook, way).toHaveBeenLastCalledWith(block, editorCommand);
      expect(order, way).toEqual([`hook SECTION ${editorCommand}`, ...then]); // before the command
      // Not the palette's own fallback; and the hidden palette still lets go of the focus.
      expect(document.activeElement, way).toBe(document.body);
      block.remove();
    }
    expect(hook).toHaveBeenCalledTimes(ways.length);

    // An element that left the document: given to the hook too.
    editorFocus.focus();
    palette.open();
    editorFocus.remove();
    press(input, 'Escape');
    expect(hook).toHaveBeenLastCalledWith(editorFocus, false);
    expect(hook).toHaveBeenCalledTimes(ways.length + 1);

    // Not for an element that takes the focus back, nor from <body>, nor when the focus went elsewhere meanwhile.
    const other = document.createElement('button');
    document.body.appendChild(other);
    other.focus();
    palette.open();
    press(input, 'Escape');
    expect(document.activeElement).toBe(other);
    other.blur();
    palette.open();
    press(input, 'Escape');
    expect(document.activeElement).toBe(document.body);
    palette.open();
    input.value = '加粗';
    input.dispatchEvent(new Event('input'));
    press(input, 'Enter');
    expect(document.activeElement).toBe(content); // an editor command from <body>: the editor, as before
    palette.open();
    const question = document.createElement('button');
    document.body.appendChild(question);
    question.focus();
    palette.close();
    expect(document.activeElement).toBe(question);
    expect(hook).toHaveBeenCalledTimes(ways.length + 1);

    // null: the palette's own fallback again (the editor's content).
    setPaletteFocusFallback(palette, null);
    const block = document.createElement('section');
    block.setAttribute('contenteditable', 'true');
    document.body.appendChild(block);
    block.focus();
    palette.open();
    block.removeAttribute('contenteditable');
    press(input, 'Escape');
    expect(document.activeElement).toBe(content);
    expect(hook).toHaveBeenCalledTimes(ways.length + 1);
    // An unknown palette is ignored.
    expect(() => setPaletteFocusFallback({ open() {}, close() {}, isOpen: () => false }, hook)).not.toThrow();
  });

  it('a hook that focuses the editor gets the keyboard there, an editor command then running with it', () => {
    const { palette, input, items, registry } = setup();
    const content = cmContent();
    let focusedWhenRun: Element | null = null;
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() { focusedWhenRun = document.activeElement; } });
    setPaletteFocusFallback(palette, () => content.focus());
    const block = document.createElement('section');
    block.setAttribute('contenteditable', 'true');
    document.body.appendChild(block);
    block.focus();
    palette.open();
    block.removeAttribute('contenteditable');
    input.value = '加粗';
    input.dispatchEvent(new Event('input'));
    expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.bold']);
    press(input, 'Enter');
    expect(focusedWhenRun).toBe(content);
    expect(document.activeElement).toBe(content);
  });

  it('when neither that element nor the editor can take the focus (预览 hides the editor), the hidden palette lets go of it', () => {
    const { palette, input, editorFocus } = setup();
    const content = cmContent();
    content.removeAttribute('tabindex'); // not focusable, as the hidden editor in 预览
    palette.open();
    editorFocus.remove();
    press(input, 'Escape');
    expect(palette.isOpen()).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves the focus alone when something outside the palette took it meanwhile', () => {
    const { palette, editorFocus } = setup();
    const other = document.createElement('button');
    document.body.appendChild(other);
    palette.open();
    other.focus(); // e.g. a question dialog raised while the palette was open
    palette.close();
    expect(document.activeElement).toBe(other);
    expect(editorFocus.isConnected).toBe(true);
  });

  it('dispose removes the palette element and its listeners', () => {
    const { palette, root, registry } = setup();
    palette.open();
    disposePalette(palette);
    expect(root.isConnected).toBe(false);
    expect(document.querySelector('.mdr-palette')).toBeNull();
    root.querySelector<HTMLElement>('.mdr-palette__item')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(registry.ran).toEqual([]);
  });

  // CONTRACT §12.11: in 预览 every editor command is disabled; registered before the global ones, they would take the
  // first entries, and Enter as the palette opens would do nothing.
  it('lists a command that may not run now dimmed after the runnable ones, whatever the registry order; Enter runs the first entry; a change while open re-reads the list', () => {
    const overlay = document.createElement('div');
    document.body.appendChild(overlay);
    const registry = createFakeRegistry();
    let may = false;
    registry.register({ id: 'edit.heading1', title: '标题 1', shortcut: 'Mod-1', scope: 'editor', run() {}, enabled: () => may });
    for (const c of cmds) registry.register(c);
    const palette = createPalette(overlay, registry);
    const root = overlay.querySelector<HTMLElement>('.mdr-palette')!;
    const input = root.querySelector<HTMLInputElement>('.mdr-palette__input')!;
    const items = () => [...root.querySelectorAll<HTMLElement>('.mdr-palette__item')];
    palette.open();
    expect(items().map((li) => li.dataset.cmd)).toEqual(['file.save', 'file.saveAs', 'edit.bold', 'edit.heading1', 'view.toggleTheme']);
    expect(items().map((li) => li.classList.contains('is-disabled'))).toEqual([false, false, false, true, true]);
    expect(items()[0].classList.contains('is-active')).toBe(true);
    // A query that finds only a disabled one lists it dimmed; Enter does nothing, the palette stays open.
    input.value = '标题';
    input.dispatchEvent(new Event('input'));
    expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.heading1']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(registry.ran).toEqual([]);
    expect(palette.isOpen()).toBe(true);
    // It may run now (App: the mode changed under the open palette): the list is read again, the query kept.
    may = true;
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    expect(input.value).toBe('标题');
    expect(items().map((li) => li.dataset.cmd)).toEqual(['edit.heading1']);
    expect(items()[0].classList.contains('is-disabled')).toBe(false);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(registry.ran).toEqual(['edit.heading1']);
    // Closed, a change re-reads nothing; the next open does.
    may = false;
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    palette.open();
    expect(items().map((li) => li.dataset.cmd).slice(0, 4)).toEqual(['file.save', 'file.saveAs', 'edit.bold', 'file.new']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(registry.ran).toEqual(['edit.heading1', 'file.save']);
    disposePalette(palette);
  });

  it('an input method composing in the field keeps its keys: Enter runs nothing, Escape does not close, ↑ ↓ do not move the highlight; the same keys after it act', () => {
    // Chromium and Firefox say isComposing; Safari sends the key after compositionend, with keyCode 229 only.
    for (const ime of [{ isComposing: true }, { keyCode: 229 }] as KeyboardEventInit[]) {
      const { palette, registry, input, items } = setup();
      const send = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
        const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
        input.dispatchEvent(e);
        return e;
      };
      const active = (): number => items().findIndex((li) => li.classList.contains('is-active'));
      palette.open();
      send('ArrowDown');
      for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab']) {
        const what = `${key} ${JSON.stringify(ime)}`;
        expect(send(key, ime).defaultPrevented, what).toBe(false);
        expect(palette.isOpen(), what).toBe(true);
        expect(active(), what).toBe(1);
        expect(registry.ran, what).toEqual([]);
      }
      const chosen = items()[1].dataset.cmd!;
      expect(send('Enter').defaultPrevented).toBe(true);
      expect(registry.ran).toEqual([chosen]);
      expect(palette.isOpen()).toBe(false);
      palette.open();
      expect(send('Escape').defaultPrevented).toBe(true);
      expect(palette.isOpen()).toBe(false);
      disposePalette(palette);
    }
  });

  it('Escape closes, click runs, disabled items do not run', () => {
    const { palette, registry, input, items } = setup();
    palette.open();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(palette.isOpen()).toBe(false);
    palette.open();
    items()[3].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(registry.ran).toEqual([]);
    expect(palette.isOpen()).toBe(true);
    items()[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(registry.ran).toEqual(['edit.bold']);
    expect(palette.isOpen()).toBe(false);
  });
});

describe('createToolbar', () => {
  it('creates buttons with data-cmd, labels with shortcuts, enabled state and mode highlighting', () => {
    const header = document.createElement('header');
    document.body.appendChild(header);
    const registry = createFakeRegistry();
    for (const c of cmds) registry.register(c);
    const toolbar = createToolbar(header, registry);
    const btn = (id: string) => header.querySelector<HTMLButtonElement>(`.mdr-toolbar__btn[data-cmd="${id}"]`)!;
    expect(btn('file.save').getAttribute('aria-label')).toMatch(/^保存 \(.*S\)$/);
    expect(btn('file.save').hasAttribute('title')).toBe(false);   // the fast tooltip reads data-tip (CONTRACT §12.4)
    expect(btn('file.save').querySelector('svg')).not.toBeNull();
    // Registered but enabled() false: aria-disabled, never `disabled` (focusable; CONTRACT §12.11). Not registered: disabled.
    expect(btn('view.toggleTheme').getAttribute('aria-disabled')).toBe('true');
    expect(btn('view.toggleTheme').disabled).toBe(false);
    expect(btn('view.mode.edit').disabled).toBe(true); // not registered yet
    registry.register({ id: 'view.mode.edit', title: '编辑', scope: 'global', run() {} });
    expect(btn('view.mode.edit').disabled).toBe(false);
    expect(header.querySelectorAll('.mdr-toolbar__sep').length).toBe(4);

    toolbar.setMode('split');
    expect(btn('view.mode.split').classList.contains('is-active')).toBe(true);
    expect(btn('view.mode.edit').classList.contains('is-active')).toBe(false);
    toolbar.setDirty(true);
    expect(btn('file.save').classList.contains('is-dirty')).toBe(true);
    toolbar.setTocVisible(true);
    expect(btn('view.toggleToc').getAttribute('aria-pressed')).toBe('true');

    btn('file.save').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(registry.ran).toEqual(['file.save']);
  });

  it('setToolbarTheme swaps the theme icon and reflects it in aria-pressed', () => {
    const header = document.createElement('header');
    document.body.appendChild(header);
    const registry = createFakeRegistry();
    const toolbar = createToolbar(header, registry);
    const btn = header.querySelector<HTMLButtonElement>('.mdr-toolbar__btn[data-cmd="view.toggleTheme"]')!;
    setToolbarTheme(toolbar, 'light');
    const light = btn.innerHTML;
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.classList.contains('is-active')).toBe(false);
    setToolbarTheme(toolbar, 'dark');
    expect(btn.innerHTML).not.toBe(light);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.classList.contains('is-active')).toBe(true);
    setToolbarTheme(toolbar, 'light');
    expect(btn.innerHTML).toBe(light);
    // A refresh (registry change) must not undo the icon swap.
    setToolbarTheme(toolbar, 'dark');
    const dark = btn.innerHTML;
    registry.register({ id: 'view.toggleTheme', title: '切换主题', scope: 'global', run() {} });
    expect(btn.innerHTML).toBe(dark);
  });

  it('disposeToolbar releases the registry subscription and removes the buttons', () => {
    const header = document.createElement('header');
    document.body.appendChild(header);
    const registry = createFakeRegistry();
    const toolbar = createToolbar(header, registry);
    const save = header.querySelector<HTMLButtonElement>('.mdr-toolbar__btn[data-cmd="file.save"]')!;
    const before = save.getAttribute('aria-label');
    expect(before).toBe('保存');
    disposeToolbar(toolbar);
    expect(header.querySelectorAll('.mdr-toolbar__btn').length).toBe(0);
    expect(header.querySelectorAll('.mdr-toolbar__sep').length).toBe(0);
    expect(header.querySelectorAll('.mdr-toolbar__tail, .mdr-toolbar__group, .mdr-toolbar__value').length).toBe(0);
    expect(header.childElementCount).toBe(0);
    registry.register({ id: 'file.save', title: '保存X', scope: 'global', run() {} });
    expect(save.getAttribute('aria-label')).toBe(before);   // the detached toolbar is no longer driven by the registry
    expect(save.dataset.tip).toBe('保存');
    expect(() => { toolbar.setMode('split'); toolbar.setDirty(true); toolbar.setTocVisible(false); }).not.toThrow();
  });
});
