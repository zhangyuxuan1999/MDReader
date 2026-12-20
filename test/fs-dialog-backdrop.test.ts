// @vitest-environment jsdom
// test/fs-dialog-backdrop.test.ts — CONTRACT §12.7 (fix round 4d): a click on a question's backdrop, outside its box,
// answers 取消 (the cancel id) as Escape does, and the focus ends where Escape leaves it: on the element focused before
// the question, which src/app/dialogs.ts gives the focus back. The backdrop answers on its mousedown, and the browser
// runs that mousedown's default action after the handler, when the backdrop is already gone. Until fix round 4d
// Chromium then moved the focus to what lay under the pointer. Measured on the live page (bench/verify/fs-stack.mjs §5):
//   - over the find field, the find field took it;
//   - over the editor's text, the editor took it, with its caret moved to the pointer;
//   - over 设置's 默认字号 field, that field took it;
//   - over the palette's list or input, 设置's other parts, the preview, the toolbar, the TOC or a toast, body took it.
// The palette or 设置 then stayed open without the keyboard: Escape, the arrows and the Tab trap no longer reached it.
// Since fix round 4d that mousedown is default-prevented. jsdom runs no default action, so `press()` plays it: after a
// mousedown that was NOT default-prevented the focus goes to `under`, the element under the pointer once the backdrop is
// gone, or, with nothing focusable there, to body. A mousedown inside the box (its text, its padding, the row of
// buttons, a button) stays the browser's: not prevented, no answer; a click on a button answers as before.
import { afterEach, describe, expect, it } from 'vitest';
import { chooseDialog, confirmDialog } from '../src/app/dialogs';

afterEach(() => {
  document.body.replaceChildren();
});

/** The page around a question: an overlay (where App raises it) and the elements a reader's focus can be on. jsdom
 *  cannot focus a contenteditable, so the editor's content is a div with tabindex -1, as 设置's root is. */
function page() {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement = document.body, focusable = false): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    el.className = cls;
    if (focusable) el.tabIndex = -1;
    parent.append(el);
    return el;
  };
  const editor = make('div', 'cm-content', document.body, true);
  const find = make('input', 'cm-textfield');
  const overlay = make('div', 'mdr-overlay');
  const settings = make('div', 'mdr-settings', overlay, true);
  const sizeField = make('input', 'mdr-settings__number', settings);
  sizeField.type = 'number';
  const palette = make('div', 'mdr-palette', overlay);
  const paletteInput = make('input', 'mdr-palette__input', palette);
  return { overlay, editor, find, settings, sizeField, paletteInput };
}
type Page = ReturnType<typeof page>;

/** A mouse press as Chromium handles it: the mousedown on `target`, then its default action, unless that was prevented:
 *  the focus goes to `under` (null: nothing focusable under the pointer, so body). */
function press(target: Element, under: HTMLElement | null): MouseEvent {
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1 });
  target.dispatchEvent(down);
  if (!down.defaultPrevented) {
    if (under) under.focus();
    else (document.activeElement as HTMLElement | null)?.blur?.();
  }
  return down;
}

/** Whether a promise has settled, read after the pending reactions ran. */
function watch<T>(p: Promise<T>): { done: boolean; value?: T } {
  const s: { done: boolean; value?: T } = { done: false };
  void p.then((v) => {
    s.done = true;
    s.value = v;
  });
  return s;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

const focusName = (pg: Page): string => {
  const a = document.activeElement;
  if (!a || a === document.body) return 'body';
  for (const [k, el] of Object.entries(pg)) if (el === a) return k;
  return a.className || a.tagName;
};

interface Question {
  name: string;
  ask: (overlay: HTMLElement) => Promise<string | boolean>;
  /** What Escape and a click outside the box answer. */
  cancel: string | boolean;
  /** A button of the question, and what a click on it answers. */
  answerLabel: string;
  answer: string | boolean;
}
// The discard question (取消 / 丢弃, danger: 取消 has the focus; the draft question is built the same way), a plain
// confirmDialog (no danger: the confirm button has the focus; the app asks none today, the default differs), and the
// desktop close question (不保存 / 取消 / 保存, the default 保存, the cancel id 'cancel').
const QUESTIONS: Question[] = [
  { name: 'confirmDialog, the discard question (danger)', ask: (o) => confirmDialog(o, { text: '当前文档尚未保存，是否放弃更改？', ok: '丢弃', danger: true }), cancel: false, answerLabel: '丢弃', answer: true },
  { name: 'confirmDialog, a plain question', ask: (o) => confirmDialog(o, { text: 'x', ok: '确定' }), cancel: false, answerLabel: '确定', answer: true },
  {
    name: 'chooseDialog, the desktop close question',
    ask: (o) => chooseDialog(o, {
      text: '「a.md」有未保存的更改。',
      choices: [
        { id: 'discard', label: '不保存', kind: 'danger' },
        { id: 'cancel', label: '取消' },
        { id: 'save', label: '保存', kind: 'primary' },
      ],
      defaultId: 'save',
      cancelId: 'cancel',
    }),
    cancel: 'cancel',
    answerLabel: '保存',
    answer: 'save',
  },
];

// [what, the element focused before the question, the element under the pointer once the backdrop is gone]
const PLACES: Array<[string, (p: Page) => HTMLElement | null, (p: Page) => HTMLElement | null]> = [
  ['查找 open, the keyboard in the editor; a click over the find field', (p) => p.editor, (p) => p.find],
  ['the keyboard in the find field; a click over the editor\'s text', (p) => p.find, (p) => p.editor],
  ['the palette open (its input focused); a click over its list', (p) => p.paletteInput, () => null],
  ['设置 open (its root focused); a click over its 默认字号 field', (p) => p.settings, (p) => p.sizeField],
  ['设置 open (its root focused); a click over its title or 完成', (p) => p.settings, () => null],
  ['no overlay, the keyboard in the editor; a click over the preview, the toolbar or a toast', (p) => p.editor, () => null],
  ['nothing focused (body); a click over the editor\'s text', () => null, (p) => p.editor],
];

describe('a click on a question\'s backdrop answers the cancel id and leaves the focus where Escape does (CONTRACT §12.7, fix round 4d)', () => {
  for (const q of QUESTIONS) {
    describe(q.name, () => {
      it.each(PLACES)('%s', async (_what, before, under) => {
        const answerBy = async (how: 'Escape' | 'backdrop') => {
          document.body.replaceChildren();
          const pg = page();
          const prev = before(pg);
          if (prev) prev.focus();
          else (document.activeElement as HTMLElement | null)?.blur?.();
          const want = prev ? focusName(pg) : 'body';
          expect(focusName(pg), 'setup').toBe(want);
          const p = q.ask(pg.overlay);
          const backdrop = pg.overlay.querySelector('.mdr-dialog-backdrop')!;
          expect(backdrop.contains(document.activeElement), 'the question has the focus').toBe(true);
          let prevented: boolean | null = null;
          if (how === 'Escape') {
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          } else {
            const down = press(backdrop, under(pg));
            prevented = down.defaultPrevented;
          }
          const value = await p;
          return { value, focus: focusName(pg), want, prevented, gone: !pg.overlay.querySelector('.mdr-dialog-backdrop') };
        };
        const esc = await answerBy('Escape');
        const click = await answerBy('backdrop');
        expect(esc).toEqual({ value: q.cancel, focus: esc.want, want: esc.want, prevented: null, gone: true });
        expect(click.prevented, 'the backdrop\'s mousedown is default-prevented').toBe(true);
        expect(click.value, 'answers the cancel id').toBe(q.cancel);
        expect(click.gone).toBe(true);
        expect(click.focus, 'the focus ends where Escape leaves it: the element focused before the question').toBe(esc.focus);
      });

      it('a mousedown inside the box (its text, its padding, the row of buttons, a button) is neither prevented nor answered; a click on a button answers as before', async () => {
        const pg = page();
        pg.paletteInput.focus();
        const p = q.ask(pg.overlay);
        const s = watch(p);
        const box = pg.overlay.querySelector<HTMLElement>('.mdr-dialog')!;
        const parts: Array<[string, Element]> = [
          ['its text', box.querySelector('.mdr-dialog__text')!],
          ['its padding (the box)', box],
          ['the row of buttons', box.querySelector('.mdr-dialog__actions')!],
          ...[...box.querySelectorAll('.mdr-dialog__btn')].map((b): [string, Element] => [`the button ${b.textContent}`, b]),
        ];
        for (const [what, el] of parts) {
          const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1 });
          expect(el.dispatchEvent(down), `${what}: not prevented`).toBe(true);
          expect(down.defaultPrevented, what).toBe(false);
          await flush();
          expect(s.done, `${what}: no answer`).toBe(false);
          expect(pg.overlay.querySelector('.mdr-dialog-backdrop'), `${what}: the question stays`).not.toBeNull();
        }
        // A click on one of its own buttons answers it, and the focus goes back as before.
        const btn = [...box.querySelectorAll<HTMLButtonElement>('.mdr-dialog__btn')].find((b) => b.textContent === q.answerLabel)!;
        btn.click();
        expect(await p).toBe(q.answer);
        expect(pg.overlay.querySelector('.mdr-dialog-backdrop')).toBeNull();
        expect(document.activeElement).toBe(pg.paletteInput);
      });
    });
  }

  it('the answer comes from the mousedown itself: nothing waits for a mouseup or a click (no click follows in Chromium: its mousedown node is gone)', async () => {
    const pg = page();
    pg.editor.focus();
    const p = confirmDialog(pg.overlay, { text: 'x', ok: '丢弃', danger: true });
    const s = watch(p);
    const backdrop = pg.overlay.querySelector('.mdr-dialog-backdrop')!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    expect(backdrop.dispatchEvent(down)).toBe(false);
    expect(backdrop.isConnected).toBe(false);
    expect(document.activeElement).toBe(pg.editor);
    await flush();
    expect(s).toEqual({ done: true, value: false });
  });
});
