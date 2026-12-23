// @vitest-environment jsdom
// test/sanitize-instruction.test.ts — CONTRACT §12.14 (g): a comment or a processing instruction in raw HTML takes nothing
// else with it, neither in the preview nor in the export. Up to 0.3.2 a paragraph, heading or table cell with a comment
// and a written-out `<T` was gone without a word, and one with `<?form …>` was an error block. The edit code's sanitizer
// is as it was, so rule T refuses to edit such a block.
// Chromium makes a node named "form" of `<?form …>`, on which DOMPurify throws "Illegal invocation"; jsdom reads a comment
// and does not, so that is reproduced here. bench/verify/r7-fn-san.mjs and r7-c7-san.mjs have the real one.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dompurify', async (importOriginal) => {
  const module = await importOriginal<typeof import('dompurify')>();
  module.default.addHook('beforeSanitizeElements', (n) => {
    const { nodeType, data = '' } = n as Node & { data?: string };
    if (nodeType === 8 && /^\?form/i.test(data)) throw new TypeError('Illegal invocation');
    if (nodeType === 3 && data.includes('BROKEN')) throw new Error('other');
  });
  return module;
});

import { sanitizeForView, sanitizeHtmlString, sanitizeToFragment } from '../src/preview/sanitize';
import { sanitizerKept } from '../src/preview/fidelity';

const text = (f: DocumentFragment): string => {
  const d = document.createElement('div');
  d.appendChild(f);
  return d.innerHTML;
};
/** Both ways out give the same. */
function shown(html: string): string {
  const out = text(sanitizeForView(html));
  expect(sanitizeHtmlString(html), html).toBe(out);
  return out;
}

describe('a comment next to a written-out <', () => {
  it('goes alone', () => {
    for (const [html, want] of [
      ['<p>Vec&lt;T&gt; <!-- note --> list</p>', '<p>Vec&lt;T&gt;  list</p>'],
      ['<p>if a &lt;b <!-- note --> then</p>', '<p>if a &lt;b  then</p>'],
      ['<h1>Title &lt;T&gt;<!-- x --></h1>', '<h1>Title &lt;T&gt;</h1>'],
      ['<table><tbody><tr><td>Map&lt;K&gt;<!-- n --></td><td>c</td></tr></tbody></table>', '<table><tbody><tr><td>Map&lt;K&gt;</td><td>c</td></tr></tbody></table>'],
      ['<p>&lt;T&gt; <?php note ?> and </ this> too</p>', '<p>&lt;T&gt;  and  too</p>'],
      ['<p>a</p><template><p>&lt;T&gt;<!-- n --></p></template>', '<p>a</p><template><p>&lt;T&gt;</p></template>'],
      ['<p>plain <!-- <b>x</b> --> text</p>', '<p>plain  text</p>'],
      ['<!-- alone -->', ''],
    ]) expect(shown(html), html).toBe(want);
  });

  it('control: the edit code sees what it saw, and refuses the block', () => {
    expect(text(sanitizeToFragment('<p>Vec&lt;T&gt; <!-- note --> list</p>'))).toBe('');
    expect(text(sanitizeToFragment('<p>plain <!-- note --> text</p>'))).toBe('<p>plain  text</p>');
    expect(sanitizerKept('Vec\\<T> <!-- note --> list')).toBe(false);
    expect(sanitizerKept('plain <!-- note --> text')).toBe(false);
    expect(sanitizerKept('Vec\\<T> list')).toBe(true);
  });
});

describe('what is unwrapped is moved once', () => {
  const before = Element.prototype.before;
  afterEach(() => { Element.prototype.before = before; });
  /** `more` runs after each move; a page that does not end would stop the run here. */
  const watch = (more: (e: Element) => void): void => {
    let calls = 0;
    Element.prototype.before = function (this: Element, ...nodes: (Node | string)[]) {
      if (++calls > 1000) throw new Error('no end');
      before.apply(this, nodes);
      more(this);
    };
  };

  it('also when something new comes into it at every move, as into a <selectedcontent> in Chromium', () => {
    watch((e) => { e.append('new'); });
    expect(shown('<p>a <icon>1<b>2</b>3</icon> z <card><icon>4</icon></card></p>')).toBe('<p>a 1<b>2</b>3 z 4</p>');
  });

  it('a form whose fields have the names of what the code reads', () => {
    watch(() => {});
    const fields = ['nodeType', 'firstChild', 'childNodes', 'before', 'remove'].map((n) => `<input name="${n}">`).join('');
    expect(shown(`<p>a</p><form id="f">${fields}<path>x</path></form><input name="nodeType" form="f"><p>c <file>d</file></p>`)).toMatch(/^<p>a<\/p>.*<p>c d<\/p>$/);
  });
});

describe('a processing instruction named form', () => {
  it('is left out; everything around it stays', () => {
    for (const [html, want] of [
      ['<p>a <?form ?> b</p>', '<p>a  b</p>'],
      ['<p>a <?FORM x="1"> b</p>', '<p>a  b</p>'],
      ['<p>Vec&lt;T&gt; <?form ?> list</p>', '<p>Vec&lt;T&gt;  list</p>'],
      ['<ul><li>one <?form a?><?form b?> two</li><li><em>three</em></li></ul>', '<ul><li>one  two</li><li><em>three</em></li></ul>'],
      ['<p>a</p><template><i>x</i><?form ?></template>', '<p>a</p><template><i>x</i></template>'],
      ['<p>none</p>', '<p>none</p>'],
    ]) expect(shown(html), html).toBe(want);
  });

  it('text that only looks like one stays as written', () => {
    const html = '<p><?form ?> <span title="call <?form a?> here">s</span></p>';
    const span = (h: string): string | null => { const d = document.createElement('div'); d.innerHTML = h; return d.querySelector('span')!.getAttribute('title'); };
    expect(span(text(sanitizeForView(html)))).toBe('call <?form a?> here');
    expect(span(sanitizeHtmlString(html))).toBe('call <?form a?> here');
  });

  it('and what follows it is sanitized as ever', () => {
    const out = shown('<p><?form ?><!-- <T --><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">x</a><script>alert(1)</script></p>');
    expect(out).toContain('<img src="x">');
    expect(out).not.toMatch(/onerror|javascript:|script/i);
  });

  it('the edit code still refuses such a block, and any other failure is still thrown', () => {
    expect(() => sanitizeToFragment('<p>a <?form ?> b</p>')).toThrow('Illegal invocation');
    expect(sanitizerKept('a <?form ?> b')).toBe(false);
    for (const html of ['<p>BROKEN</p>', '<p>BROKEN <!-- x --></p>']) {
      expect(() => sanitizeForView(html)).toThrow('other');
      expect(() => sanitizeHtmlString(html)).toThrow('other');
    }
    // …and leaves nothing behind
    expect(text(sanitizeToFragment('<p>Vec&lt;T&gt; <!-- note --> list</p>'))).toBe('');
  });
});
