// @vitest-environment jsdom
// test/fs-toolbar.test.ts — CONTRACT §12.4: the toolbar's tail (4th separator, 字号 group, gear), the
// window font-size control, and the move from native `title` tooltips to data-tip / data-tip-key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createToolbar, disposeToolbar, setToolbarEditorRouter, setToolbarFontSize, setToolbarTipKey } from '../src/editor/toolbar';
import { formatShortcut } from '../src/shared/keys';
import { createFakeRegistry } from './editor.helpers';
import type { CommandId } from '../src/shared/types';

/** The 18 buttons of 0.2.1, in their order; they must keep it. */
const OLD_18: CommandId[] = [
  'file.new', 'file.open', 'file.save',
  'edit.bold', 'edit.italic', 'edit.code', 'edit.link', 'edit.heading1', 'edit.heading2', 'edit.heading3',
  'view.mode.edit', 'view.mode.split', 'view.mode.preview', 'view.togglePreviewEdit',
  'view.toggleToc', 'view.toggleTheme', 'view.palette', 'file.exportHtml',
];
/** What App registers in wave 2 (CONTRACT §12.7). */
const FONT_CMDS = [
  { id: 'view.settings', title: '设置…', shortcut: 'Mod-,' },
  { id: 'view.fontLarger', title: '增大字号', shortcut: 'Mod-=' },
  { id: 'view.fontSmaller', title: '减小字号', shortcut: 'Mod--' },
  { id: 'view.fontReset', title: '恢复默认字号', shortcut: undefined },
] as const;

function setup(o: { register?: boolean } = {}) {
  const header = document.createElement('header');
  header.className = 'mdr-toolbar';
  document.body.appendChild(header);
  const registry = createFakeRegistry();
  if (o.register !== false) {
    for (const c of FONT_CMDS) registry.register({ ...c, scope: 'global', run() {} });
  }
  const toolbar = createToolbar(header, registry);
  const btn = (id: string) => header.querySelector<HTMLButtonElement>(`.mdr-toolbar__btn[data-cmd="${id}"]`)!;
  const value = () => header.querySelector<HTMLButtonElement>('.mdr-toolbar__value')!;
  const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { header, registry, toolbar, btn, value, click };
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('toolbar tail (CONTRACT §12.4)', () => {
  it('one span.mdr-toolbar__tail after 导出 HTML holds the 4th separator, the 字号 group and the gear', () => {
    const { header, btn, value } = setup();
    const tail = header.querySelector<HTMLElement>('.mdr-toolbar__tail')!;
    expect(tail).not.toBeNull();
    expect(header.querySelectorAll('.mdr-toolbar__tail')).toHaveLength(1);
    expect(tail.parentElement).toBe(header);
    expect(tail.tagName).toBe('SPAN');
    expect(tail.previousElementSibling).toBe(btn('file.exportHtml'));
    expect(header.lastElementChild).toBe(tail);   // App appends the file chip after it
    expect([...tail.children].map((c) => `${c.tagName}.${c.className}`)).toEqual([
      'SPAN.mdr-toolbar__sep', 'SPAN.mdr-toolbar__group mdr-toolbar__font', 'BUTTON.mdr-toolbar__btn',
    ]);
    expect(tail.lastElementChild).toBe(btn('view.settings'));
    expect(header.querySelectorAll('.mdr-toolbar__sep')).toHaveLength(4);

    const group = tail.querySelector<HTMLElement>('.mdr-toolbar__font')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('字号');
    expect([...group.children]).toEqual([btn('view.fontSmaller'), value(), btn('view.fontLarger')]);
    expect(value().dataset.cmd).toBe('view.fontReset');
    expect(value().type).toBe('button');
    expect(value().classList.contains('mdr-toolbar__btn')).toBe(false);
    expect(btn('view.fontSmaller').type).toBe('button');
  });

  it('the existing 18 buttons keep their order and stay direct children of the header; the 3 new ones come last', () => {
    const { header } = setup();
    const ids = [...header.querySelectorAll<HTMLElement>('.mdr-toolbar__btn')].map((b) => b.dataset.cmd);
    expect(ids).toEqual([...OLD_18, 'view.fontSmaller', 'view.fontLarger', 'view.settings']);
    const direct = [...header.children].filter((c) => c.classList.contains('mdr-toolbar__btn')).map((c) => (c as HTMLElement).dataset.cmd);
    expect(direct).toEqual(OLD_18);
  });

  it('A− and A+ are a small and a large bold "A"; the gear is a stroked path', () => {
    const { btn } = setup();
    const a = (id: string) => btn(id).querySelector('svg text')!;
    expect(a('view.fontSmaller').textContent).toBe('A');
    expect(a('view.fontLarger').textContent).toBe('A');
    expect(a('view.fontSmaller').getAttribute('font-weight')).toBe('700');
    expect(Number(a('view.fontSmaller').getAttribute('font-size'))).toBeLessThan(Number(a('view.fontLarger').getAttribute('font-size')));
    expect(btn('view.settings').querySelector('svg path')).not.toBeNull();
    expect(btn('view.settings').querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('labels and tips (no native title)', () => {
  it('no title attribute anywhere; data-tip = title, data-tip-key = formatShortcut, aria-label = the old title text', () => {
    const { header, registry, btn } = setup();
    registry.register({ id: 'file.save', title: '保存', shortcut: 'Mod-s', scope: 'global', run() {} });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() {} });
    registry.register({ id: 'view.mode.edit', title: '编辑', scope: 'global', run() {} });
    expect(header.querySelectorAll('[title]')).toHaveLength(0);

    const s = formatShortcut('Mod-s');
    expect(btn('file.save').dataset.tip).toBe('保存');
    expect(btn('file.save').dataset.tipKey).toBe(s);
    expect(btn('file.save').getAttribute('aria-label')).toBe(`保存 (${s})`);
    expect(btn('edit.bold').getAttribute('aria-label')).toBe(`加粗 (${formatShortcut('Mod-b')})`);
    // No shortcut: no data-tip-key attribute at all, the label is the title.
    expect(btn('view.mode.edit').dataset.tip).toBe('编辑');
    expect(btn('view.mode.edit').hasAttribute('data-tip-key')).toBe(false);
    expect(btn('view.mode.edit').getAttribute('aria-label')).toBe('编辑');
    // The new commands, as App registers them.
    expect(btn('view.fontLarger').dataset.tip).toBe('增大字号');
    expect(btn('view.fontLarger').dataset.tipKey).toBe(formatShortcut('Mod-='));
    expect(btn('view.fontLarger').getAttribute('aria-label')).toBe(`增大字号 (${formatShortcut('Mod-=')})`);
    expect(btn('view.fontSmaller').getAttribute('aria-label')).toBe(`减小字号 (${formatShortcut('Mod--')})`);
    expect(btn('view.settings').dataset.tip).toBe('设置…');
    expect(btn('view.settings').getAttribute('aria-label')).toBe(`设置… (${formatShortcut('Mod-,')})`);

    // A re-registration without the shortcut drops the key attribute (refresh follows the registry).
    registry.register({ id: 'file.save', title: '下载', scope: 'global', run() {} });
    expect(btn('file.save').dataset.tip).toBe('下载');
    expect(btn('file.save').hasAttribute('data-tip-key')).toBe(false);
    expect(btn('file.save').getAttribute('aria-label')).toBe('下载');
    expect(header.querySelectorAll('[title]')).toHaveLength(0);
  });

  it('before registration: the fallback title as tip and label, no key, disabled', () => {
    const { header, btn } = setup({ register: false });
    expect(header.querySelectorAll('[title]')).toHaveLength(0);
    for (const [id, title] of [['file.save', '保存'], ['view.fontSmaller', '减小字号'], ['view.fontLarger', '增大字号'], ['view.settings', '设置…']]) {
      expect(btn(id).dataset.tip).toBe(title);
      expect(btn(id).getAttribute('aria-label')).toBe(title);
      expect(btn(id).hasAttribute('data-tip-key')).toBe(false);
      expect(btn(id).disabled).toBe(true);
    }
  });
});

describe('a key shown in a tip only (setToolbarTipKey: the desktop\'s 新建 ⌘N, CONTRACT §12.4)', () => {
  it('data-tip-key shows it; aria-label stays the title alone; the registry gets no shortcut; null takes it away', () => {
    const { registry, toolbar, btn } = setup();
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    expect(btn('file.new').hasAttribute('data-tip-key')).toBe(false);
    setToolbarTipKey(toolbar, 'file.new', 'Mod-n');
    expect(btn('file.new').dataset.tip).toBe('新建');
    expect(btn('file.new').dataset.tipKey).toBe(formatShortcut('Mod-n'));
    // 0.2.1's title of the desktop 新建 button, byte for byte: no key in it.
    expect(btn('file.new').getAttribute('aria-label')).toBe('新建');
    expect(registry.get('file.new')?.shortcut).toBeUndefined();
    // It survives the registry's refreshes (a re-registration, any onChange).
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    expect(btn('file.new').dataset.tipKey).toBe(formatShortcut('Mod-n'));
    expect(btn('file.new').getAttribute('aria-label')).toBe('新建');
    // A shortcut of the command's own wins, in the tip and the label.
    registry.register({ id: 'file.new', title: '新建', shortcut: 'Mod-Alt-n', scope: 'global', run() {} });
    expect(btn('file.new').dataset.tipKey).toBe(formatShortcut('Mod-Alt-n'));
    expect(btn('file.new').getAttribute('aria-label')).toBe(`新建 (${formatShortcut('Mod-Alt-n')})`);
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    setToolbarTipKey(toolbar, 'file.new', null);
    expect(btn('file.new').hasAttribute('data-tip-key')).toBe(false);
    expect(btn('file.new').getAttribute('aria-label')).toBe('新建');
    // Only that button; nothing for a button the bar does not have; no-op after dispose.
    expect(btn('file.open').hasAttribute('data-tip-key')).toBe(false);
    expect(() => setToolbarTipKey(toolbar, 'view.mountAll', 'Mod-m')).not.toThrow();
    disposeToolbar(toolbar);
    expect(() => setToolbarTipKey(toolbar, 'file.new', 'Mod-n')).not.toThrow();
  });

  it('display only: no key is bound — a click still runs the command once, a keydown of the key runs nothing', () => {
    const { registry, toolbar, btn, click } = setup();
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    setToolbarTipKey(toolbar, 'file.new', 'Mod-n');
    const e = new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
    btn('file.new').dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(registry.ran).toEqual([]);
    click(btn('file.new'));
    expect(registry.ran).toEqual(['file.new']);
  });
});

describe('a command that may not run now (enabled() false — an editor command in 预览, CONTRACT §12.11)', () => {
  it('its button is aria-disabled, never `disabled` (it keeps the focus); it follows the registry; a click neither runs it nor reaches App\'s router', () => {
    const { toolbar, registry, btn, click } = setup();
    let may = false;
    const routed: string[] = [];
    setToolbarEditorRouter(toolbar, (id) => { routed.push(id); return false; });
    registry.register({ id: 'edit.bold', title: '加粗', shortcut: 'Mod-b', scope: 'editor', run() {}, enabled: () => may });
    expect(btn('edit.bold').getAttribute('aria-disabled')).toBe('true');
    expect(btn('edit.bold').disabled).toBe(false);
    expect(btn('edit.bold').getAttribute('aria-label')).toBe(`加粗 (${formatShortcut('Mod-b')})`);
    btn('edit.bold').focus();
    click(btn('edit.bold'));
    expect(registry.ran).toEqual([]);
    expect(routed).toEqual([]);
    expect(document.activeElement).toBe(btn('edit.bold'));
    // It may run now (App calls registry.changed(); here any registration notifies): live again.
    may = true;
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    expect(btn('edit.bold').hasAttribute('aria-disabled')).toBe(false);
    click(btn('edit.bold'));
    expect(routed).toEqual(['edit.bold']);
    expect(registry.ran).toEqual(['edit.bold']);
    disposeToolbar(toolbar);
  });

  it('the two reasons are kept apart: a refresh never clears A− at its bound, leaving the bound never clears a command that may not run', () => {
    const { toolbar, registry, btn } = setup();
    setToolbarFontSize(toolbar, { size: 12, base: 16, min: 12, max: 32 });
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });   // a refresh
    expect(btn('view.fontSmaller').getAttribute('aria-disabled')).toBe('true');
    let may = false;
    registry.register({ id: 'view.fontSmaller', title: '减小字号', shortcut: 'Mod--', scope: 'global', run() {}, enabled: () => may });
    expect(btn('view.fontSmaller').getAttribute('aria-disabled')).toBe('true');
    setToolbarFontSize(toolbar, { size: 14, base: 16, min: 12, max: 32 });   // off the bound, still not runnable
    expect(btn('view.fontSmaller').getAttribute('aria-disabled')).toBe('true');
    may = true;
    registry.register({ id: 'file.new', title: '新建', scope: 'global', run() {} });
    expect(btn('view.fontSmaller').hasAttribute('aria-disabled')).toBe(false);
    expect(btn('view.fontSmaller').disabled).toBe(false);
    disposeToolbar(toolbar);
  });
});

describe('the 字号 control', () => {
  it('until App calls setToolbarFontSize it shows 16, not modified, nothing at a bound', () => {
    const { btn, value } = setup({ register: false });
    expect(value().textContent).toBe('16');
    expect(value().classList.contains('is-modified')).toBe(false);
    expect(value().dataset.tip).toBe('字号 16（默认）');
    expect(value().getAttribute('aria-label')).toBe('字号 16（默认）');
    expect(value().disabled).toBe(false);   // kept out of refresh(): an unregistered view.fontReset does not disable it
    expect(btn('view.fontSmaller').hasAttribute('aria-disabled')).toBe(false);
    expect(btn('view.fontLarger').hasAttribute('aria-disabled')).toBe(false);
  });

  it('setToolbarFontSize: the number, .is-modified while the window differs from Settings, the tips, the bounds', () => {
    const { toolbar, btn, value, registry } = setup();
    setToolbarFontSize(toolbar, { size: 18, base: 16, min: 12, max: 32 });
    expect(value().textContent).toBe('18');
    expect(value().classList.contains('is-modified')).toBe(true);
    expect(value().dataset.tip).toBe('当前窗口临时字号 18 · 点按恢复为 16');
    expect(value().getAttribute('aria-label')).toBe('当前窗口临时字号 18 · 点按恢复为 16');
    expect(value().hasAttribute('data-tip-key')).toBe(false);

    // Lower bound: A− is aria-disabled, never `disabled` (keyboard focus stays on it).
    setToolbarFontSize(toolbar, { size: 12, base: 16, min: 12, max: 32 });
    expect(btn('view.fontSmaller').getAttribute('aria-disabled')).toBe('true');
    expect(btn('view.fontSmaller').disabled).toBe(false);
    expect(btn('view.fontSmaller').hasAttribute('disabled')).toBe(false);
    expect(btn('view.fontLarger').hasAttribute('aria-disabled')).toBe(false);

    // Upper bound at the Settings size: not modified.
    setToolbarFontSize(toolbar, { size: 32, base: 32, min: 12, max: 32 });
    expect(value().textContent).toBe('32');
    expect(value().classList.contains('is-modified')).toBe(false);
    expect(value().dataset.tip).toBe('字号 32（默认）');
    expect(btn('view.fontLarger').getAttribute('aria-disabled')).toBe('true');
    expect(btn('view.fontSmaller').hasAttribute('aria-disabled')).toBe(false);

    // A registry change (refresh) leaves the value and the bounds alone.
    registry.register({ id: 'view.fontReset', title: '恢复默认字号X', scope: 'global', run() {}, enabled: () => false });
    expect(value().dataset.tip).toBe('字号 32（默认）');
    expect(value().disabled).toBe(false);
    expect(btn('view.fontLarger').getAttribute('aria-disabled')).toBe('true');

    setToolbarFontSize(toolbar, { size: 16, base: 16, min: 12, max: 32 });
    expect(btn('view.fontSmaller').hasAttribute('aria-disabled')).toBe(false);
    expect(btn('view.fontLarger').hasAttribute('aria-disabled')).toBe(false);
    expect(value().textContent).toBe('16');
  });

  it('clicks go through registry.run; the value runs view.fontReset only while modified; aria-disabled clicks do nothing', () => {
    const { toolbar, btn, value, registry, click } = setup();
    click(btn('view.fontLarger'));
    click(btn('view.fontSmaller'));
    click(btn('view.settings'));
    expect(registry.ran).toEqual(['view.fontLarger', 'view.fontSmaller', 'view.settings']);
    click(value());   // not modified: a label, not an action
    expect(registry.ran).toHaveLength(3);

    setToolbarFontSize(toolbar, { size: 18, base: 16, min: 12, max: 32 });
    click(value());
    expect(registry.ran.slice(3)).toEqual(['view.fontReset']);

    setToolbarFontSize(toolbar, { size: 32, base: 16, min: 12, max: 32 });
    click(btn('view.fontLarger'));   // at the bound
    expect(registry.ran).toHaveLength(4);
    click(btn('view.fontSmaller'));
    expect(registry.ran.slice(4)).toEqual(['view.fontSmaller']);
    setToolbarFontSize(toolbar, { size: 12, base: 12, min: 12, max: 32 });
    click(btn('view.fontSmaller'));
    click(value());
    expect(registry.ran).toHaveLength(5);
  });

  it('mousedown is default-prevented on A−, the value, A+ and the gear: a click never moves focus', () => {
    const { btn, value } = setup();
    for (const el of [btn('view.fontSmaller'), value(), btn('view.fontLarger'), btn('view.settings')]) {
      const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      expect(ev.defaultPrevented, (el as HTMLElement).dataset.cmd).toBe(true);
    }
  });

  it('disposeToolbar removes the tail, the group, the value and the gear; later accessor calls are no-ops', () => {
    const { header, toolbar, value, registry, click } = setup();
    const v = value();
    disposeToolbar(toolbar);
    expect(header.childElementCount).toBe(0);
    expect(v.isConnected).toBe(false);
    expect(() => setToolbarFontSize(toolbar, { size: 20, base: 16, min: 12, max: 32 })).not.toThrow();
    expect(v.textContent).toBe('16');
    expect(v.classList.contains('is-modified')).toBe(false);
    click(v);
    expect(registry.ran).toEqual([]);
  });
});

describe('a wrapped toolbar never starts or ends a line with a separator', () => {
  /** A ResizeObserver whose deliveries the test triggers. */
  class FakeRO {
    static all: FakeRO[] = [];
    observed: Element[] = [];
    constructor(readonly cb: ResizeObserverCallback) {
      FakeRO.all.push(this);
    }
    observe(el: Element): void {
      this.observed.push(el);
    }
    unobserve(): void {}
    disconnect(): void {
      this.observed = [];
    }
    deliver(): void {
      this.cb([], this as unknown as ResizeObserver);
    }
  }
  /** The geometry log: 'r' for a layout read, 'w' for a class write, in order. */
  let log: string[] = [];
  beforeEach(() => {
    FakeRO.all = [];
    log = [];
    vi.stubGlobal('ResizeObserver', FakeRO);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The toolbar plus App's file chip after it. */
  function wrapped() {
    const s = setup();
    const chip = document.createElement('span');
    chip.className = 'mdr-toolbar__file';
    s.header.appendChild(chip);
    const kids = () => [...s.header.children] as HTMLElement[];
    const seps = () => kids().filter((k) => k.classList.contains('mdr-toolbar__sep'));
    const tail = s.header.querySelector<HTMLElement>('.mdr-toolbar__tail')!;
    const tailSep = tail.firstElementChild as HTMLElement;
    /** Puts kids()[i] on line lineOf(el, i), as offsetTop / offsetHeight with align-items: center (28 px buttons,
     *  18 px separators, 30 px a line). Transforms and visibility do not move offsetTop: neither does this. */
    const lay = (lineOf: (el: HTMLElement, i: number) => number): void => {
      kids().forEach((el, i) => {
        const line = lineOf(el, i);
        const h = el.classList.contains('mdr-toolbar__sep') ? 18 : 28;
        Object.defineProperty(el, 'offsetTop', { configurable: true, get: () => (log.push('r'), 3 + line * 30 + (28 - h) / 2) });
        Object.defineProperty(el, 'offsetHeight', { configurable: true, get: () => (log.push('r'), h) });
      });
    };
    const ro = (): FakeRO => {
      expect(FakeRO.all).toHaveLength(1);
      return FakeRO.all[0];
    };
    const marked = (cls: 'is-line-start' | 'is-line-end' | 'is-pulled') =>
      [...s.header.querySelectorAll<HTMLElement>(`.${cls}`)].map((el) => el.dataset.cmd ?? el.className.replace(` ${cls}`, ''));
    return { ...s, chip, kids, seps, tail, tailSep, lay, ro, marked };
  }

  it('watches the header and the tail, from creation', () => {
    const w = wrapped();
    expect(w.ro().observed).toEqual([w.header, w.tail]);
  });

  it('one line: nothing hidden, nothing moved', () => {
    const w = wrapped();
    w.lay(() => 0);
    w.ro().deliver();
    expect(w.marked('is-line-start')).toEqual([]);
    expect(w.marked('is-line-end')).toEqual([]);
    expect(w.marked('is-pulled')).toEqual([]);
  });

  it('the tail starts line 2 (about 635–770 px): its separator is not drawn and the tail is drawn over its box', () => {
    const w = wrapped();
    const t = w.kids().indexOf(w.tail);
    w.lay((_el, i) => (i < t ? 0 : 1)); // the chip follows the tail on line 2
    w.ro().deliver();
    expect(w.header.querySelectorAll('.is-line-start')).toHaveLength(1);
    expect(w.tailSep.classList.contains('is-line-start')).toBe(true);
    expect([...w.header.querySelectorAll('.is-pulled')]).toEqual([w.tail]);
    expect(w.chip.className).toBe('mdr-toolbar__file');
    // The direct separators all sit inside line 1.
    for (const sep of w.seps()) expect(sep.classList.contains('is-line-start')).toBe(false);
  });

  it('a direct separator starts a line (about 490–505 px): hidden, the rest of its line drawn over it, the chip stays', () => {
    const w = wrapped();
    const third = w.kids().indexOf(w.seps()[2]);
    const t = w.kids().indexOf(w.tail);
    w.lay((_el, i) => (i < third ? 0 : 1));
    w.ro().deliver();
    expect([...w.header.querySelectorAll('.is-line-start')]).toEqual([w.seps()[2]]);
    const after = w.kids().slice(third + 1, t + 1); // 目录 … 导出 HTML and the tail; not the chip
    expect([...w.header.querySelectorAll('.is-pulled')]).toEqual(after);
    expect(after.at(-1)).toBe(w.tail);
    expect(w.tailSep.classList.contains('is-line-start')).toBe(false); // inside its line: drawn
    expect(w.chip.classList.contains('is-pulled')).toBe(false);

    // Three lines: the second separator leads line 2, the tail line 3.
    const second = w.kids().indexOf(w.seps()[1]);
    w.lay((_el, i) => (i < second ? 0 : i < t ? 1 : 2));
    w.ro().deliver();
    expect([...w.header.querySelectorAll('.is-line-start')]).toEqual([w.seps()[1], w.tailSep]);
    expect([...w.header.querySelectorAll('.is-pulled')]).toEqual([...w.kids().slice(second + 1, t), w.tail]);
    // A separator that starts a line never ends the one above: the item before it is a button.
    expect(w.header.querySelectorAll('.is-line-end')).toHaveLength(0);
  });

  it('a direct separator ends a line (about 507–538 px): hidden, nothing moved, the next line starts with its button', () => {
    const w = wrapped();
    const third = w.kids().indexOf(w.seps()[2]);
    const t = w.kids().indexOf(w.tail);
    w.lay((_el, i) => (i <= third ? 0 : 1)); // 目录 starts line 2
    w.ro().deliver();
    expect([...w.header.querySelectorAll('.is-line-end')]).toEqual([w.seps()[2]]);
    expect(w.marked('is-line-end')).toEqual(['mdr-toolbar__sep']);
    expect(w.header.querySelectorAll('.is-line-start, .is-pulled')).toHaveLength(0); // the tail's separator is inside line 2
    expect(w.seps()[2].classList.contains('is-line-start')).toBe(false);
    for (const sep of [w.seps()[0], w.seps()[1], w.tailSep]) expect(sep.classList.contains('is-line-end')).toBe(false);

    // Three lines: the second separator ends line 1, the tail starts line 3 (its separator hidden and pulled over).
    const second = w.kids().indexOf(w.seps()[1]);
    w.lay((_el, i) => (i <= second ? 0 : i < t ? 1 : 2));
    w.ro().deliver();
    expect([...w.header.querySelectorAll('.is-line-end')]).toEqual([w.seps()[1]]);
    expect([...w.header.querySelectorAll('.is-line-start')]).toEqual([w.tailSep]);
    expect([...w.header.querySelectorAll('.is-pulled')]).toEqual([w.tail]);

    // Both at once: the first separator ends line 1, the third one starts line 3.
    const first = w.kids().indexOf(w.seps()[0]);
    w.lay((_el, i) => (i <= first ? 0 : i < third ? 1 : 2));
    w.ro().deliver();
    expect([...w.header.querySelectorAll('.is-line-end')]).toEqual([w.seps()[0]]);
    expect([...w.header.querySelectorAll('.is-line-start')]).toEqual([w.seps()[2]]);
    expect([...w.header.querySelectorAll('.is-pulled')]).toEqual(w.kids().slice(third + 1, t + 1));

    // One line again: every mark goes.
    w.lay(() => 0);
    w.ro().deliver();
    expect(w.header.querySelectorAll('.is-line-start, .is-line-end, .is-pulled')).toHaveLength(0);
  });

  it('decided from the layout alone, reads before writes: delivered again it changes nothing; one line again clears it', () => {
    const w = wrapped();
    const t = w.kids().indexOf(w.tail);
    w.lay((_el, i) => (i < t ? 0 : 1));
    const toggle = DOMTokenList.prototype.toggle;
    vi.spyOn(DOMTokenList.prototype, 'toggle').mockImplementation(function (this: DOMTokenList, ...a: [string, boolean?]) {
      log.push('w');
      return toggle.apply(this, a);
    });
    w.ro().deliver();
    const first = log.join('');
    expect(first).toMatch(/^r+w+$/); // every layout read before the first class write: nothing forces a layout
    const html = w.header.innerHTML;
    log = [];
    w.ro().deliver();
    expect(log.join('')).toBe(first);
    expect(w.header.innerHTML).toBe(html);

    w.lay(() => 0);
    w.ro().deliver();
    expect(w.header.querySelectorAll('.is-line-start, .is-line-end, .is-pulled')).toHaveLength(0);
  });

  it('dispose disconnects the observer; without ResizeObserver nothing is marked and nothing throws', () => {
    const w = wrapped();
    disposeToolbar(w.toolbar);
    expect(w.ro().observed).toEqual([]);

    vi.stubGlobal('ResizeObserver', undefined);
    document.body.replaceChildren();
    FakeRO.all = [];
    const s = setup();
    expect(FakeRO.all).toEqual([]);
    expect(s.header.querySelectorAll('.is-line-start, .is-line-end, .is-pulled')).toHaveLength(0);
    expect(() => disposeToolbar(s.toolbar)).not.toThrow();
  });

  it('editor.css: hidden without losing its box (at a line start and at a line end), and drawn over by exactly the separator plus one gap', () => {
    const editorCss = readFileSync(resolve(process.cwd(), 'src/styles/editor.css'), 'utf8');
    const layoutCss = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8');
    const rule = (css: string, selector: string): string => {
      const i = css.indexOf(`\n${selector} {`);
      expect(i, `rule ${selector} not found`).toBeGreaterThan(-1);
      return css.slice(i, css.indexOf('}', i));
    };
    const hidden = rule(editorCss, '.mdr-toolbar__sep.is-line-start');
    expect(hidden).toMatch(/visibility\s*:\s*hidden/);
    expect(hidden).not.toMatch(/display|width|margin/); // the layout must not depend on the state it toggles
    // At a line end the same: hidden, its box kept, nothing moved.
    const end = rule(editorCss, '.mdr-toolbar__sep.is-line-end');
    expect(end).toMatch(/visibility\s*:\s*hidden/);
    expect(end).not.toMatch(/display|width|margin|transform|position/);
    const pulled = rule(editorCss, '.mdr-toolbar .is-pulled');
    const shift = Number(/transform\s*:\s*translateX\(-(\d+)px\)/.exec(pulled)?.[1]);
    expect(pulled).not.toMatch(/display|width|margin|position/);
    const sep = rule(editorCss, '.mdr-toolbar__sep');
    const width = Number(/\bwidth\s*:\s*(\d+)px/.exec(sep)?.[1]);
    const margin = Number(/\bmargin\s*:\s*0\s+(\d+)px/.exec(sep)?.[1]);
    const gap = Number(/\bgap\s*:\s*(\d+)px/.exec(rule(layoutCss, '.mdr-toolbar'))?.[1]);
    const tailGap = Number(/\bgap\s*:\s*(\d+)px/.exec(rule(editorCss, '.mdr-toolbar__tail'))?.[1]);
    expect(tailGap).toBe(gap); // the same pull serves a direct separator and the tail's own
    expect(shift).toBe(width + 2 * margin + gap);
    expect(shift).toBe(15);
  });
});
