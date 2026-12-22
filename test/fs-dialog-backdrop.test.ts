// @vitest-environment jsdom
// test/fs-dialog-backdrop.test.ts — CONTRACT §12.7: a press on a question's backdrop, outside its box, does nothing
// (since the outside-press round, 2026-12-20, after mainstream software: a macOS alert or sheet, a Windows message box and
// a modal HTML dialog all stay up when the window behind them is clicked; the question has 取消 and Escape). The
// question stays up and keeps the keyboard on the button it focused; Escape then answers the cancel id and gives the
// focus back to the element focused before the question, as before.
// The press must also not move the focus behind the question: Chromium runs a mousedown's default action after the
// handlers, and it moves the focus to what lies under the pointer. Measured on the live page in fix round 4d
// (bench/verify/fs-stack.mjs §5), when the backdrop still answered and went away on the mousedown:
//   - over the find field, the find field took it;
//   - over the editor's text, the editor took it, with its caret moved to the pointer;
//   - over 设置's 默认字号 field, that field took it;
//   - over the palette's list or input, 设置's other parts, the preview, the toolbar, the TOC or a toast, body took it.
// The backdrop's mousedown is default-prevented (src/editor/overlayPress.ts, installBackdropShield). jsdom runs no
// default action, so `press()` plays it: after a mousedown that was NOT default-prevented the focus goes to `under`, the
// element under the pointer, or, with nothing focusable there, to body. Until this round the question answered the
// cancel id on that mousedown (fix round 4d).
// A mousedown inside the box (its text, its padding, the row of buttons, a button) stays the browser's: not prevented, no
// answer; a click on a button answers as before.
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

/** A primary click as Chromium handles it on `target`: mousedown, then its default action unless that was prevented (the
 *  focus goes to `under`; null: nothing focusable under the pointer, so body), mouseup, click. `detail`: the click count;
 *  `t`: the events' timeStamp (jsdom's own by default). Returns whether the mousedown and the mouseup were prevented. */
function press(target: Element, under: HTMLElement | null, detail = 1, t?: number): { down: boolean; up: boolean } {
  const init = { bubbles: true, cancelable: true, button: 0, detail };
  const at = <E extends Event>(e: E): E => {
    if (t !== undefined) Object.defineProperty(e, 'timeStamp', { value: t });
    return e;
  };
  const down = at(new MouseEvent('mousedown', { ...init, buttons: 1 }));
  target.dispatchEvent(down);
  if (!down.defaultPrevented) {
    if (under) under.focus();
    else (document.activeElement as HTMLElement | null)?.blur?.();
  }
  const up = at(new MouseEvent('mouseup', { ...init, buttons: 0 }));
  target.dispatchEvent(up);
  if (target.isConnected) target.dispatchEvent(at(new MouseEvent('click', { ...init, buttons: 0 })));
  if (target.isConnected && detail === 2) target.dispatchEvent(at(new MouseEvent('dblclick', { ...init, buttons: 0 })));
  return { down: down.defaultPrevented, up: up.defaultPrevented };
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
  /** What Escape answers (a click outside the box answers nothing). */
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

describe('a click on a question\'s backdrop does nothing: the question stays up with the keyboard; Escape then answers and leaves the focus where it did (CONTRACT §12.7)', () => {
  for (const q of QUESTIONS) {
    describe(q.name, () => {
      it.each(PLACES)('%s', async (_what, before, under) => {
        const ask = () => {
          document.body.replaceChildren();
          const pg = page();
          const prev = before(pg);
          if (prev) prev.focus();
          else (document.activeElement as HTMLElement | null)?.blur?.();
          const want = prev ? focusName(pg) : 'body';
          expect(focusName(pg), 'setup').toBe(want);
          const p = q.ask(pg.overlay);
          const backdrop = pg.overlay.querySelector('.mdr-dialog-backdrop')!;
          const asked = document.activeElement;
          expect(backdrop.contains(asked), 'the question has the focus').toBe(true);
          return { pg, p, s: watch(p), backdrop, asked, want };
        };
        const escape = async (pg: Page, p: Promise<string | boolean>) => {
          document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          return { value: await p, focus: focusName(pg), gone: !pg.overlay.querySelector('.mdr-dialog-backdrop') };
        };
        const a = ask();
        const esc = await escape(a.pg, a.p);
        expect(esc).toEqual({ value: q.cancel, focus: a.want, gone: true });

        const b = ask();
        const click = press(b.backdrop, under(b.pg), 1, 1000);
        const dbl = press(b.backdrop, under(b.pg), 2, 1200);
        await flush();
        expect(click, 'the backdrop\'s mousedown and mouseup are default-prevented').toEqual({ down: true, up: true });
        expect(dbl, 'so are those of a double-click\'s second press').toEqual({ down: true, up: true });
        expect(b.s.done, 'no answer').toBe(false);
        expect(b.backdrop.isConnected, 'the question stays up').toBe(true);
        expect(document.activeElement, 'the keyboard stays on the button it focused').toBe(b.asked);
        const after = await escape(b.pg, b.p);
        expect(after, 'Escape then answers as it does without the click, and the focus ends where it does').toEqual(esc);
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

  it('a double-click outside, with the keyboard in the editor: nothing; the question keeps the keyboard, the editor gets nothing', async () => {
    const pg = page();
    pg.editor.focus();
    const p = confirmDialog(pg.overlay, { text: 'x', ok: '丢弃', danger: true });
    const s = watch(p);
    const backdrop = pg.overlay.querySelector('.mdr-dialog-backdrop')!;
    const asked = document.activeElement;
    const seen: string[] = [];
    const onPage = (e: Event): void => {
      if (!(e.target as Element).closest('.mdr-overlay')) seen.push(e.type);
    };
    const TYPES = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick'];
    for (const t of TYPES) document.addEventListener(t, onPage, true);
    try {
      expect(press(backdrop, pg.editor, 1, 1000)).toEqual({ down: true, up: true });
      expect(press(backdrop, pg.editor, 2, 1200)).toEqual({ down: true, up: true });
      await flush();
      expect(s.done).toBe(false);
      expect(backdrop.isConnected).toBe(true);
      expect(document.activeElement).toBe(asked);
      expect(seen, 'no event reached the page').toEqual([]);
    } finally {
      for (const t of TYPES) document.removeEventListener(t, onPage, true);
    }
    asked!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(await p).toBe(false);
    expect(document.activeElement).toBe(pg.editor);
  });
});
