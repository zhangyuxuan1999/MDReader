// @vitest-environment jsdom
// test/fs-tooltip.test.ts — CONTRACT §12.5: the toolbar's fast tooltip (src/app/tooltip.ts) over the real
// toolbar and a file chip shaped like App's. Fake timers; pointer events are dispatched the way Chromium
// sends them for a move (pointerout on the element left, then pointerover on the element entered).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { installTooltips } from '../src/app/tooltip';
import { createToolbar, setToolbarFontSize } from '../src/editor/toolbar';
import { formatShortcut } from '../src/shared/keys';
import { createFakeRegistry } from './editor.helpers';

type Tips = ReturnType<typeof installTooltips>;
let tips: Tips | null = null;

function setup() {
  const header = document.createElement('header');
  header.className = 'mdr-toolbar';
  const editor = document.createElement('div');   // outside the scope
  const overlay = document.createElement('div');
  overlay.className = 'mdr-overlay';
  document.body.append(header, editor, overlay);
  const registry = createFakeRegistry();
  registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run() {} });
  registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() {} });
  registry.register({ id: 'view.fontSmaller', title: '减小字号', shortcut: 'Mod--', scope: 'global', run() {} });
  const toolbar = createToolbar(header, registry);
  // The file chip as App builds it: span children, its recent-files menu appended inside it while open.
  const chip = document.createElement('span');
  chip.className = 'mdr-toolbar__file';
  chip.dataset.tip = '最近文件';
  const dot = document.createElement('span');
  const name = document.createElement('span');
  name.textContent = 'a.md';
  chip.append(dot, name);
  header.appendChild(chip);
  tips = installTooltips(header, overlay);
  const btn = (id: string) => header.querySelector<HTMLButtonElement>(`.mdr-toolbar__btn[data-cmd="${id}"]`)!;
  const tip = () => overlay.querySelector<HTMLElement>('.mdr-tooltip');
  /** The tooltip when it is on screen, else null. */
  const shown = () => { const t = tip(); return t && !t.hidden ? t : null; };
  const label = () => shown()?.firstChild?.textContent ?? null;
  const key = () => { const k = shown()?.querySelector<HTMLElement>('.mdr-tooltip__key'); return k && !k.hidden ? k.textContent : null; };
  return { header, editor, overlay, registry, toolbar, chip, dot, name, btn, tip, shown, label, key };
}

/** A pointer move from `from` (null: from outside the window) to `to` (null: out of the window). */
function move(from: Element | null, to: Element | null, pointerType = 'mouse'): void {
  from?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: to, pointerType }));
  to?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: from, pointerType }));
}
const tick = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.replaceChildren();
});
afterEach(() => {
  tips?.dispose();
  tips = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('timing', () => {
  it('nothing at 399 ms; at 400 ms the tip shows the command title and its formatted shortcut', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(399);
    expect(s.tip()).toBeNull();   // created lazily, at the first show
    tick(1);
    const t = s.shown()!;
    expect(t).not.toBeNull();
    expect(s.label()).toBe('保存');
    expect(s.key()).toBe(formatShortcut('Mod-s'));
    expect(t.textContent).toBe('保存' + formatShortcut('Mod-s'));
    expect(t.parentElement).toBe(s.overlay);
    expect(t.className).not.toMatch(/toolbar/);
    expect(t.hasAttribute('data-cmd')).toBe(false);
    expect(t.getAttribute('aria-hidden')).toBe('true');
    expect(t.getAttribute('role')).toBe('presentation');
    expect(t.classList.contains('is-visible')).toBe(true);
  });

  it('while one is on screen a neighbour swaps at once; a target without a shortcut shows no key', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    move(s.btn('file.save'), s.btn('edit.bold'));
    expect(s.label()).toBe('加粗');
    expect(s.key()).toBe(formatShortcut('Mod-b'));
    move(s.btn('edit.bold'), s.chip);
    expect(s.label()).toBe('最近文件');
    expect(s.key()).toBeNull();
    expect(s.shown()!.textContent).toBe('最近文件');
    expect(s.overlay.querySelectorAll('.mdr-tooltip')).toHaveLength(1);
  });

  it('crossing a gap within the leave grace keeps the tip and swaps; returning to the same target keeps it', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    move(s.btn('file.save'), s.header);   // the 4 px gap between two buttons
    tick(60);
    move(s.header, s.btn('edit.bold'));
    expect(s.label()).toBe('加粗');
    tick(300);
    expect(s.label()).toBe('加粗');       // the grace timer was cancelled by the swap
    move(s.btn('edit.bold'), s.header);
    tick(90);
    move(s.header, s.btn('edit.bold'));   // back on it within the grace
    tick(500);
    expect(s.label()).toBe('加粗');
  });

  it('leaving to empty space hides after 100 ms; re-entering within 500 ms shows after 50 ms; later it is 400 again', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    move(s.btn('file.save'), s.header);
    tick(99);
    expect(s.shown()).not.toBeNull();
    tick(1);
    expect(s.shown()).toBeNull();
    tick(300);
    move(s.header, s.btn('edit.bold'));
    tick(49);
    expect(s.shown()).toBeNull();
    tick(1);
    expect(s.label()).toBe('加粗');

    // Leave again, wait out the warm window: a cold delay.
    move(s.btn('edit.bold'), s.editor);
    tick(100);
    expect(s.shown()).toBeNull();
    tick(500);
    move(s.editor, s.btn('file.save'));
    tick(399);
    expect(s.shown()).toBeNull();
    tick(1);
    expect(s.label()).toBe('保存');
  });

  it('a target passed over before its delay shows nothing and starts no warm window', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(200);
    move(s.btn('file.save'), s.editor);
    tick(1000);
    expect(s.tip()).toBeNull();
    move(s.editor, s.btn('edit.bold'));
    tick(399);
    expect(s.tip()).toBeNull();
    tick(1);
    expect(s.label()).toBe('加粗');
  });

  it('moving between a target and its own child is neither a leave nor an enter (the file chip)', () => {
    const s = setup();
    move(s.editor, s.name);
    tick(200);
    move(s.name, s.dot);    // child to child: the delay goes on
    tick(100);
    move(s.dot, s.chip);    // child to the target itself
    tick(99);
    expect(s.shown()).toBeNull();
    tick(1);
    expect(s.label()).toBe('最近文件');
    move(s.chip, s.name);
    tick(1000);
    expect(s.label()).toBe('最近文件');   // no grace timer was started
  });
});

describe('what hides it', () => {
  it('pointerdown hides it, ends the warm window and suppresses that target until the pointer leaves it', () => {
    const s = setup();
    const save = s.btn('file.save');
    move(s.editor, save);
    tick(400);
    save.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    expect(s.shown()).toBeNull();
    // Still on it (pointerover again, e.g. from its own icon): suppressed.
    save.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: save.firstElementChild, pointerType: 'mouse' }));
    tick(1000);
    expect(s.shown()).toBeNull();
    // Left and re-entered: a cold delay (the press ended the warm window).
    move(save, s.header);
    move(s.header, save);
    tick(399);
    expect(s.shown()).toBeNull();
    tick(1);
    expect(s.label()).toBe('保存');
  });

  describe('an overlay the press opened (设置, the palette) and closed under a pointer that did not move', () => {
    /** Pointer events at a point, the way Chromium sends them (clientX / clientY of the pointer). */
    const at = (x: number, y: number) => ({ bubbles: true, pointerType: 'mouse', clientX: x, clientY: y });
    /** The press opens an overlay under the pointer: pointerout to it (the backdrop is the overlay's child). */
    const pressOpening = (s: ReturnType<typeof setup>, el: HTMLElement): HTMLElement => {
      move(s.editor, el);
      tick(400);
      el.dispatchEvent(new PointerEvent('pointerdown', at(100, 20)));
      expect(s.shown()).toBeNull();
      const backdrop = document.createElement('div');
      backdrop.className = 'mdr-settings-backdrop';
      s.overlay.appendChild(backdrop);
      el.dispatchEvent(new PointerEvent('pointerout', { ...at(100, 20), relatedTarget: backdrop }));
      backdrop.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: el }));
      return backdrop;
    };

    it('back on the button at the press point: no tip pops up by itself', () => {
      const s = setup();
      const gear = s.btn('view.settings');
      const backdrop = pressOpening(s, gear);
      tick(2000);
      // Closed (Escape): the backdrop goes and the button is under the pointer again, the old node gone.
      backdrop.remove();
      gear.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: null }));
      tick(600);
      expect(s.shown()).toBeNull();
      // Within 3 px is still the same point.
      gear.dispatchEvent(new PointerEvent('pointerover', { ...at(102, 21), relatedTarget: gear.firstElementChild }));
      tick(600);
      expect(s.shown()).toBeNull();
    });

    it('…then moved 7 px on it: a real return, the tip comes after the full delay', () => {
      const s = setup();
      const gear = s.btn('view.settings');
      pressOpening(s, gear).remove();
      gear.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: null }));
      tick(600);
      expect(s.shown()).toBeNull();
      gear.dispatchEvent(new PointerEvent('pointerover', { ...at(107, 20), relatedTarget: gear.firstElementChild }));
      tick(399);
      expect(s.shown()).toBeNull();
      tick(1);
      expect(s.label()).toBe('设置…');
    });

    it('the pointer left the window meanwhile (pointerout to nothing): still no tip at the press point', () => {
      const s = setup();
      const gear = s.btn('view.settings');
      move(s.editor, gear);
      gear.dispatchEvent(new PointerEvent('pointerdown', at(100, 20)));
      gear.dispatchEvent(new PointerEvent('pointerout', { ...at(100, 20), relatedTarget: null }));
      gear.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: null }));
      tick(600);
      expect(s.shown()).toBeNull();
    });

    it('a real leave to the toolbar and a re-entry, even at the press point, shows the tip', () => {
      const s = setup();
      const save = s.btn('file.save');
      move(s.editor, save);
      save.dispatchEvent(new PointerEvent('pointerdown', at(100, 20)));
      save.dispatchEvent(new PointerEvent('pointerout', { ...at(100, 20), relatedTarget: s.header }));
      s.header.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: save }));
      s.header.dispatchEvent(new PointerEvent('pointerout', { ...at(100, 20), relatedTarget: save }));
      save.dispatchEvent(new PointerEvent('pointerover', { ...at(100, 20), relatedTarget: s.header }));
      tick(399);
      expect(s.shown()).toBeNull();
      tick(1);
      expect(s.label()).toBe('保存');
    });
  });

  it('a pointerdown cancels a pending show; the suppression is that target only', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(200);
    s.btn('file.save').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    tick(1000);
    expect(s.tip()).toBeNull();
    move(s.btn('file.save'), s.btn('edit.bold'));
    tick(400);
    expect(s.label()).toBe('加粗');
  });

  it.each([
    ['a key (any key, never prevented)', () => {
      const ev = new KeyboardEvent('keydown', { key: 'Shift', bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }],
    ['window blur', () => { window.dispatchEvent(new FocusEvent('blur')); }],
    ['a wheel', () => { document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 })); }],
    ['a resize', () => { window.dispatchEvent(new Event('resize')); }],
    ['visibilitychange', () => { document.dispatchEvent(new Event('visibilitychange')); }],
  ])('%s hides it and ends the warm window', (_name, fire) => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    expect(s.shown()).not.toBeNull();
    fire();
    expect(s.shown()).toBeNull();
    // A pending show is cancelled too.
    move(s.btn('file.save'), s.btn('edit.bold'));
    tick(200);
    fire();
    tick(1000);
    expect(s.shown()).toBeNull();
    // After a leave (warm), the event ends the warm window: the next target waits the full delay.
    move(s.btn('edit.bold'), s.btn('file.save'));
    tick(400);
    move(s.btn('file.save'), s.editor);
    tick(100);
    fire();
    move(s.editor, s.btn('edit.bold'));
    tick(50);
    expect(s.shown()).toBeNull();
    tick(350);
    expect(s.label()).toBe('加粗');
  });

  it('hide() (for App) hides at once', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    tips!.hide();
    expect(s.shown()).toBeNull();
  });
});

describe('keyboard focus', () => {
  it('a :focus-visible focus shows the tip after 400 ms; focusout hides it; a mouse focus shows nothing', () => {
    const s = setup();
    // The browser decides :focus-visible (keyboard vs pointer); jsdom's heuristic does not follow a
    // scripted focus, so each element answers what Chromium would.
    const focusVisible = (el: Element, v: boolean) =>
      vi.spyOn(el, 'matches').mockImplementation((sel: string) => (sel === ':focus-visible' ? v : Element.prototype.matches.call(el, sel)));
    const bold = s.btn('edit.bold');
    focusVisible(bold, true);   // reached with Tab
    bold.focus();
    expect(document.activeElement).toBe(bold);
    tick(399);
    expect(s.shown()).toBeNull();
    tick(1);
    expect(s.label()).toBe('加粗');
    bold.blur();
    expect(s.shown()).toBeNull();

    s.chip.tabIndex = 0;
    focusVisible(s.chip, false);   // focused by a click
    s.chip.focus();
    expect(document.activeElement).toBe(s.chip);
    tick(1000);
    expect(s.shown()).toBeNull();
  });
});

describe('what never shows a tip', () => {
  it('touch pointers', () => {
    const s = setup();
    move(s.editor, s.btn('file.save'), 'touch');
    tick(1000);
    expect(s.tip()).toBeNull();
  });

  it('a target whose popup is open (aria-expanded) and the chip\'s open menu', () => {
    const s = setup();
    s.chip.setAttribute('aria-expanded', 'true');
    const menu = document.createElement('ul');
    menu.className = 'mdr-recent';
    const item = document.createElement('li');
    item.textContent = 'b.md';
    menu.appendChild(item);
    s.chip.appendChild(menu);
    move(s.editor, s.name);
    tick(1000);
    expect(s.tip()).toBeNull();
    s.chip.setAttribute('aria-expanded', 'false');
    move(s.name, item);   // inside the chip, but in its menu
    move(s.editor, item);
    tick(1000);
    expect(s.tip()).toBeNull();
    move(item, s.name);   // back on the chip itself (menu closed in the meantime would be the App's)
    tick(400);
    expect(s.label()).toBe('最近文件');
  });

  it('an element without data-tip, or one outside the scope', () => {
    const s = setup();
    const outside = document.createElement('button');
    outside.dataset.tip = 'x';
    s.editor.appendChild(outside);
    move(null, s.header);
    move(s.header, outside);
    tick(1000);
    expect(s.tip()).toBeNull();
  });
});

describe('targets and text', () => {
  it('disabled and aria-disabled buttons still get their tips', () => {
    const s = setup();
    const edit = s.btn('view.mode.edit');   // unregistered: disabled
    expect(edit.disabled).toBe(true);
    move(s.editor, edit);
    tick(400);
    expect(s.label()).toBe('编辑');
    expect(s.key()).toBeNull();
    setToolbarFontSize(s.toolbar, { size: 12, base: 16, min: 12, max: 32 });
    const smaller = s.btn('view.fontSmaller');
    expect(smaller.getAttribute('aria-disabled')).toBe('true');
    move(edit, smaller);
    expect(s.label()).toBe('减小字号');
    expect(s.key()).toBe(formatShortcut('Mod--'));
  });

  it('a change of the shown target\'s data-tip / data-tip-key refreshes the visible text', async () => {
    const s = setup();
    const value = s.header.querySelector<HTMLElement>('.mdr-toolbar__value')!;
    move(s.editor, value);
    tick(400);
    expect(s.label()).toBe('字号 16（默认）');
    setToolbarFontSize(s.toolbar, { size: 18, base: 16, min: 12, max: 32 });   // ⌘= from the native menu
    await Promise.resolve();
    expect(s.label()).toBe('当前窗口临时字号 18 · 点按恢复为 16');

    move(value, s.btn('file.save'));
    expect(s.key()).toBe(formatShortcut('Mod-s'));
    s.registry.register({ id: 'file.save', title: '另存', shortcut: 'Mod-Shift-s', scope: 'global', run() {} });
    await Promise.resolve();
    expect(s.label()).toBe('另存');
    expect(s.key()).toBe(formatShortcut('Mod-Shift-s'));
    s.registry.register({ id: 'file.save', title: '下载', scope: 'global', run() {} });
    await Promise.resolve();
    expect(s.label()).toBe('下载');
    expect(s.key()).toBeNull();
    // Only the shown target is watched: a hidden tip is not brought back by a change.
    tips!.hide();
    setToolbarFontSize(s.toolbar, { size: 20, base: 16, min: 12, max: 32 });
    await Promise.resolve();
    expect(s.shown()).toBeNull();
  });

  it('a change of data-tip-key alone on the shown target refreshes the key', async () => {
    const s = setup();
    const save = s.btn('file.save');
    move(s.editor, save);
    tick(400);
    expect(s.key()).toBe(formatShortcut('Mod-s'));
    save.dataset.tipKey = 'XKEY';
    await Promise.resolve();
    expect(s.label()).toBe('保存');
    expect(s.key()).toBe('XKEY');
    delete save.dataset.tipKey;
    await Promise.resolve();
    expect(s.label()).toBe('保存');
    expect(s.key()).toBeNull();
  });

  it('the shown target losing data-tip hides the tip at once', async () => {
    const s = setup();
    move(s.editor, s.btn('file.save'));
    tick(400);
    expect(s.shown()).not.toBeNull();
    s.btn('file.save').removeAttribute('data-tip');
    await Promise.resolve();
    expect(s.shown()).toBeNull();
  });

  it('position: below the target (+6 px), centred, clamped 8 px inside the window; one layout read per show', () => {
    const s = setup();
    const save = s.btn('file.save');
    let rect = { left: 100, width: 28, top: 8, bottom: 36, right: 128, height: 28, x: 100, y: 8 };
    const rectSpy = vi.spyOn(save, 'getBoundingClientRect').mockImplementation(() => ({ ...rect, toJSON: () => rect }) as DOMRect);
    const widthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60);
    move(s.editor, save);
    tick(400);
    expect(s.shown()!.style.transform).toBe('translate(84px, 42px)');   // 114 − 30, 36 + 6
    expect(rectSpy).toHaveBeenCalledTimes(1);
    expect(widthSpy).toHaveBeenCalledTimes(1);

    tips!.hide();
    rect = { ...rect, left: 0, right: 28, x: 0 };
    move(save, s.header);
    move(s.header, save);
    tick(400);
    expect(s.shown()!.style.transform).toBe('translate(8px, 42px)');

    tips!.hide();
    rect = { ...rect, left: window.innerWidth - 20, right: window.innerWidth + 8, x: window.innerWidth - 20 };
    move(save, s.header);
    move(s.header, save);
    tick(400);
    expect(s.shown()!.style.transform).toBe(`translate(${window.innerWidth - 60 - 8}px, 42px)`);
  });
});

describe('dispose', () => {
  it('removes the element, every listener, timer and observer', async () => {
    const added: string[] = [];
    const removed: string[] = [];
    const key = (t: EventTarget, type: string, fn: unknown, o: unknown) =>
      `${t === window ? 'window' : t === document ? 'document' : 'scope'}|${type}|${typeof o === 'boolean' ? o : !!(o as { capture?: boolean } | undefined)?.capture}|${fns.indexOf(fn) < 0 ? fns.push(fn) - 1 : fns.indexOf(fn)}`;
    const fns: unknown[] = [];
    for (const target of [window, document, HTMLElement.prototype] as EventTarget[]) {
      const add = target.addEventListener;
      const rem = target.removeEventListener;
      vi.spyOn(target, 'addEventListener').mockImplementation(function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        if (this === window || this === document || (this as Element).matches?.('header')) added.push(key(this, type, fn, o));
        return add.call(this, type, fn as EventListener, o as AddEventListenerOptions);
      });
      vi.spyOn(target, 'removeEventListener').mockImplementation(function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        if (this === window || this === document || (this as Element).matches?.('header')) removed.push(key(this, type, fn, o));
        return rem.call(this, type, fn as EventListener, o as EventListenerOptions);
      });
    }
    const s = setup();
    const mine = added.filter((k) => /\|(pointer|focus|keydown|wheel|blur|resize|visibilitychange)/.test(k));
    expect(mine.length).toBeGreaterThanOrEqual(10);
    move(s.editor, s.btn('file.save'));
    tick(400);
    const t = s.shown()!;
    move(s.btn('file.save'), s.header);   // a grace timer armed
    move(s.editor, s.btn('edit.bold'));
    tips!.dispose();
    tips = null;
    expect(t.isConnected).toBe(false);
    expect(s.overlay.querySelector('.mdr-tooltip')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    for (const k of mine) expect(removed, k).toContain(k);

    // Nothing comes back: no listener, no observer.
    move(s.header, s.btn('file.save'));
    s.btn('file.save').focus();
    tick(1000);
    setToolbarFontSize(s.toolbar, { size: 20, base: 16, min: 12, max: 32 });
    await Promise.resolve();
    expect(s.overlay.querySelector('.mdr-tooltip')).toBeNull();
  });
});

describe('tooltip.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/tooltip.css'), 'utf8');
  const rule = (selector: string): string => {
    const i = css.indexOf(`\n${selector} {`);
    expect(i, `rule ${selector} not found`).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf('}', i));
  };

  it('pointer-events none through a (0,2,0) selector that beats .mdr-overlay > *', () => {
    expect(rule('.mdr-overlay > .mdr-tooltip')).toMatch(/pointer-events\s*:\s*none/);
  });

  it('the elevated surface in both themes (not inverted), z-index 1100, 12px/1.4 sans, nowrap, capped width', () => {
    const r = rule('.mdr-tooltip');
    expect(r).toMatch(/position\s*:\s*fixed/);
    expect(r).toMatch(/z-index\s*:\s*1100/);
    expect(r).toMatch(/background\s*:\s*var\(--mdr-bg-elevated\)/);
    expect(r).toMatch(/[^-]color\s*:\s*var\(--mdr-fg\)/);
    expect(r).toMatch(/border\s*:\s*1px solid var\(--mdr-border\)/);
    expect(r).toMatch(/box-shadow\s*:\s*var\(--mdr-shadow\)/);
    expect(r).toMatch(/font\s*:\s*12px\/1\.4 var\(--mdr-font-sans\)/);
    expect(r).toMatch(/white-space\s*:\s*nowrap/);
    expect(r).toMatch(/max-width\s*:\s*min\(320px,\s*calc\(100vw - 16px\)\)/);
    expect(r).toMatch(/transition\s*:\s*opacity 120ms/);
    expect(rule('.mdr-tooltip__key')).toMatch(/opacity\s*:\s*0\.7/);
    expect(rule('.mdr-tooltip__key')).toMatch(/margin-left\s*:\s*8px/);
  });

  it('no literal colours; no fade under prefers-reduced-motion', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.mdr-tooltip\s*\{\s*transition\s*:\s*none/);
  });
});
