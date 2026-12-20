// @vitest-environment jsdom
// test/fs-editor-typography.test.ts — CONTRACT §12.3 (Editor): beforeTypography() / afterTypography() of createEditor, and
// what topVisible() / scrollToLine() do about CodeMirror's pending measure (review fix round).
// jsdom lays nothing out, so the scroller's clientHeight is 0 (= hidden) unless a test gives it a height.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redoDepth, undo, undoDepth } from '@codemirror/commands';
import { StateEffect, type TransactionSpec } from '@codemirror/state';
import { createBus } from '../src/shared/bus';
import { createEditor, type DisposableEditorApi } from '../src/editor/createEditor';
import { createFakeRegistry, installLayoutStubs } from './editor.helpers';

installLayoutStubs();

const editors: DisposableEditorApi[] = [];
const DOC = Array.from({ length: 40 }, (_, i) => `line ${i + 1} with some words`).join('\n');

function setup(doc = DOC): DisposableEditorApi {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const editor = createEditor({ parent, bus: createBus(), registry: createFakeRegistry(), theme: 'light' }) as DisposableEditorApi;
  editor.setDoc(doc);
  editors.push(editor);
  return editor;
}

/** A laid-out scroller of `h` px (0 = display:none). */
function setHeight(editor: DisposableEditorApi, h: number): void {
  Object.defineProperty(editor.view.scrollDOM, 'clientHeight', { configurable: true, get: () => h });
}

/** The effects of each view.dispatch call (afterTypography passes one spec with an array of effects). */
function spyDispatch(editor: DisposableEditorApi): () => StateEffect<unknown>[][] {
  const spy = vi.spyOn(editor.view, 'dispatch');
  return () => spy.mock.calls.map((args) => [(args[0] as TransactionSpec).effects ?? []].flat() as StateEffect<unknown>[]);
}

/** Classes the theme facet puts on .cm-editor: they change exactly when the facet does. */
const themeClasses = (editor: DisposableEditorApi): string[] => editor.view.dom.className.split(/\s+/).filter((c) => c && c !== 'cm-focused').sort();

afterEach(() => {
  for (const e of editors.splice(0)) e.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('createEditor: typography relayout', () => {
  it('afterTypography() changes the theme facet every time, alternating two themes, also after setDoc', () => {
    const editor = setup();
    const a = themeClasses(editor);
    editor.afterTypography();
    const b = themeClasses(editor);
    expect(b).not.toEqual(a);
    // Exactly one class swapped for another.
    expect(a.filter((c) => !b.includes(c))).toHaveLength(1);
    expect(b.filter((c) => !a.includes(c))).toHaveLength(1);
    editor.afterTypography();
    expect(themeClasses(editor)).toEqual(a);
    editor.afterTypography();
    expect(themeClasses(editor)).toEqual(b);
    // setDoc rebuilds the extensions with the current theme, and the compartment still swaps afterwards.
    editor.setDoc('fresh\ndocument');
    expect(themeClasses(editor)).toEqual(b);
    editor.afterTypography();
    expect(themeClasses(editor)).toEqual(a);
    editor.setDoc(DOC);
    editor.afterTypography();
    expect(themeClasses(editor)).toEqual(b);
  });

  it('keeps the document, the selection, the version and the history, visible or hidden', () => {
    const editor = setup();
    editor.view.dispatch({ changes: { from: 0, insert: 'typed ' }, userEvent: 'input.type' });
    editor.view.dispatch({ selection: { anchor: 3, head: 9 } });
    const changes = vi.fn();
    editor.onChanges(changes);
    const look = () => ({
      text: editor.getText(),
      selection: editor.view.state.selection.toJSON(),
      version: editor.version,
      undo: undoDepth(editor.view.state),
      redo: redoDepth(editor.view.state),
      lineNow: editor.lineNow?.(5, editor.version - 1),
    });
    const before = look();
    for (const h of [0, 600, 0, 600]) {
      setHeight(editor, h);
      editor.beforeTypography();
      editor.afterTypography();
      editor.afterTypography();
      expect(look()).toEqual(before);
    }
    expect(changes).not.toHaveBeenCalled();
    // The typed text is still the one undo step it was.
    expect(undo(editor.view)).toBe(true);
    expect(editor.getText()).toBe(DOC);
  });

  it('hidden: no snapshot is taken and no scroll effect is dispatched', () => {
    const editor = setup();
    const snapshot = vi.spyOn(editor.view, 'scrollSnapshot');
    const dispatched = spyDispatch(editor);
    editor.beforeTypography();
    editor.afterTypography();
    expect(snapshot).not.toHaveBeenCalled();
    expect(dispatched()).toHaveLength(1);
    expect(dispatched()[0]).toHaveLength(1);
  });

  it('visible: the snapshot rides in the same dispatch as the theme swap; one per burst', () => {
    const editor = setup();
    setHeight(editor, 600);
    const marker = StateEffect.define<number>();
    let n = 0;
    const snapshot = vi.spyOn(editor.view, 'scrollSnapshot').mockImplementation(() => marker.of(++n) as unknown as ReturnType<typeof editor.view.scrollSnapshot>);
    const dispatched = spyDispatch(editor);
    editor.beforeTypography();
    editor.beforeTypography();   // a snapshot is pending: the first one is kept
    expect(snapshot).toHaveBeenCalledTimes(1);
    editor.afterTypography();
    expect(dispatched()).toHaveLength(1);
    const [first] = dispatched();
    expect(first).toHaveLength(2);
    expect(first[1].is(marker) && first[1].value).toBe(1);
    // A later change of the same burst (no beforeTypography) only swaps the theme.
    editor.afterTypography();
    expect(dispatched()[1]).toHaveLength(1);
    // The next burst takes a new snapshot.
    editor.beforeTypography();
    editor.afterTypography();
    expect(snapshot).toHaveBeenCalledTimes(2);
    const third = dispatched()[2];
    expect(third).toHaveLength(2);
    expect(third[1].is(marker) && third[1].value).toBe(2);
  });

  it('the real view.scrollSnapshot() effect is the one dispatched', () => {
    const editor = setup();
    setHeight(editor, 600);
    const snapshot = vi.spyOn(editor.view, 'scrollSnapshot');
    const dispatched = spyDispatch(editor);
    editor.beforeTypography();
    editor.afterTypography();
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(dispatched()[0][1]).toBe(snapshot.mock.results[0].value);
  });

  it('a snapshot is dropped when the editor is hidden by the time of afterTypography(), or by setDoc', () => {
    const editor = setup();
    const dispatched = spyDispatch(editor);
    setHeight(editor, 600);
    editor.beforeTypography();
    setHeight(editor, 0);
    editor.afterTypography();
    setHeight(editor, 600);
    editor.afterTypography();
    expect(dispatched().map((fx) => fx.length)).toEqual([1, 1]);
    editor.beforeTypography();
    editor.setDoc('another\ndocument');
    editor.afterTypography();
    expect(dispatched().at(-1)).toHaveLength(1);
  });

  // Review fix round (FIX 1): a size step and a mode switch before the next frame. After the step (or just after the
  // pane was shown) CodeMirror has a measure pending that rebuilds its height map and moves scrollTop back onto the line
  // being read; topVisible() must let it run before it reads scrollTop, and a scroll written by scrollToLine() must be
  // measured even before CodeMirror's IntersectionObserver has reported the editor in view.
  /** Logs every read and write of the scroller's scrollTop (the value is kept as jsdom keeps it). */
  function traceScrollTop(editor: DisposableEditorApi, log: string[]): void {
    let v = editor.view.scrollDOM.scrollTop;
    Object.defineProperty(editor.view.scrollDOM, 'scrollTop', {
      configurable: true,
      get: () => {
        log.push('read scrollTop');
        return v;
      },
      set: (x: number) => {
        log.push(`write scrollTop ${x}`);
        v = x;
      },
    });
  }

  it('topVisible() runs the pending measure before it reads scrollTop', () => {
    const editor = setup();
    setHeight(editor, 600);
    editor.afterTypography();             // a typography change: a measure is pending
    const log: string[] = [];
    const measure = vi.spyOn(editor.view, 'measure').mockImplementation(() => {
      log.push('measure');
    });
    traceScrollTop(editor, log);
    editor.topVisible();
    expect(measure).toHaveBeenCalled();
    expect(log[0]).toBe('measure');
    expect(log).toContain('read scrollTop');
  });

  it('topVisible() of a hidden editor answers from the last visible read without measuring', () => {
    const editor = setup();
    setHeight(editor, 600);
    const first = editor.topVisible();
    setHeight(editor, 0);
    editor.afterTypography();
    const measure = vi.spyOn(editor.view, 'measure');
    expect(editor.topVisible()).toEqual(first);
    expect(measure).not.toHaveBeenCalled();
  });

  it('scrollToLine() asks CodeMirror for a measure after it writes scrollTop', () => {
    const editor = setup();
    setHeight(editor, 600);
    const log: string[] = [];
    traceScrollTop(editor, log);
    const request = vi.spyOn(editor.view, 'requestMeasure').mockImplementation(() => {
      log.push('requestMeasure');
    });
    editor.scrollToLine(5, 0.5);
    expect(request).toHaveBeenCalledTimes(1);
    expect(log.filter((s) => s !== 'read scrollTop')).toEqual([expect.stringMatching(/^write scrollTop /), 'requestMeasure']);
    // An argument scrollToLine ignores asks for nothing.
    editor.scrollToLine(Number.NaN);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('after dispose both are no-ops', () => {
    const editor = setup();
    setHeight(editor, 600);
    const snapshot = vi.spyOn(editor.view, 'scrollSnapshot');
    editor.dispose();
    const dispatched = spyDispatch(editor);
    expect(() => {
      editor.beforeTypography();
      editor.afterTypography();
    }).not.toThrow();
    expect(snapshot).not.toHaveBeenCalled();
    expect(dispatched()).toHaveLength(0);
  });
});
