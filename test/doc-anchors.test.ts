// @vitest-environment jsdom
// test/doc-anchors.test.ts — links inside a document, to places that its own HTML names (CONTRACT §12.14 (o)): where the
// name is, what comes before it (a heading) and after it (#top, the beginning of a heading), and the click in the preview.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview } from '../src/preview/createPreview';
import { htmlAnchor, resolveAnchor } from '../src/preview/interactions';
import { sanitizeForView, sanitizeHtmlString } from '../src/preview/sanitize';
import { createBus } from '../src/shared/bus';
import { nearestSlug, slugify } from '../src/shared/slug';
import { BlockKind, type OutlineEntry } from '../src/shared/types';
import { htmlMsg, structureFrom } from './fixtures/fakeWorker';

const one = (): number => 1;   // (all of the text is one block)
const VS = String.fromCharCode(0xfe0f);   // what makes a character an emoji: in the text, and not to be seen

describe('htmlAnchor: the line of the tag with this id or name', () => {
  it.each([
    ['one\n<a name="x"></a>', 2],
    ['one\n\n<a id="x">', 3],
    ["<a id='x'>", 1],
    ['<a id=x>', 1],
    ['<a name=x/>', 1],
    ['<A NAME = "x">', 1],
    ['<p align="center" id="x">', 1],
    ['<div\n  class="a"\n  id="x"\n>', 3],                       // (the line it is on, in a tag over several)
    ['text <span id="y"></span> and <span id="x">', 1],
    ['<a data-id="x">', undefined],
    ['<a href="#x">', undefined],
    ['<a id="xy"> <a id="yx"> <a id=xy>', undefined],
    ['id="x"', undefined],
    ['a < b id="x"', undefined],
    ['<b> id="x"', undefined],
    ['write \\<a id="x">', undefined],
  ])('%j → %s', (text, line) => {
    expect(htmlAnchor(text, 'x', one)).toBe(line);
  });

  it('a name with characters that a pattern reads otherwise', () => {
    for (const name of ['a.b', 'c++', '(1)', 'f[0]', 'a|b', '$x', 'x\\y', '第一节', 'a b']) {
      expect(htmlAnchor(`<a id="aXb">\n<a id="${name}">`, name, one), name).toBe(2);
    }
  });

  it('not in a block of code, where it is only written', () => {
    const text = '```html\n<a id="x"></a>\n```\n\n<a id="x"></a>';
    expect(htmlAnchor(text, 'x', (line) => (line <= 3 ? undefined : 5))).toBe(5);
    expect(htmlAnchor(text, 'x', () => undefined)).toBeUndefined();
  });

  it.each([
    ['1. step\n\n   ```html\n   <a id="x">\n   ```\n\n<a id="x">', 7],
    ['- ```html\n  <a id="x">\n  ```\n- <a id="x">', 4],
    ['> ~~~\n> <a id="x">\n> ~~~\n> <a id="x">', 4],
    ['- a\n  ````\n  ```\n  <a id="x">\n  ````\n  <a id="x">', 6],
    ['- a\n  ```\n  <a id="x">', undefined],
    ['1. ~~~\n   <a id="x">\n   ~~~\n2. <a id="x">', 4],
    ['`<a id="x">` and\n<a id="x">', 2],
    ['`` ` <a id="x"> `` and\n<a id="x">', 2],
    ['a `code\nspan <a id="x">` and\n<a id="x">', 3],
    ['```a``` and\n<a id="x">\n```b```', 2],
    ['a ` alone\n\n<a id="x">\n\nand ` another', 3],
    ['a \\` written <a id="x"> \\`', 1],
    ['`` two <a id="x"> ` one', 1],
    ['` one `` two <a id="x">` and\n<a id="x">', 2],
    ['`one`<a id="x">', 1],
    ['<!-- <a id="x"> -->\n<a id="x">', 2],
    ['<!--\n\n`\n<a id="x">\n-->\n<a id="x"> `', 6],
    ['<!-- never closed <a id="x">', undefined],
    ['`<!--` and\n<a id="x">', 2],
    ['`a` <a\n  id="x"> `b`', 2],
  ])('not where it is only written: %j → %s', (text, line) => {
    expect(htmlAnchor(text, 'x', one)).toBe(line);
    // The same in a later block: what is before it has no say, a fence or a comment that is never closed.
    const before = '```\n<!-- `\n\n';
    expect(htmlAnchor(before + text, 'x', (l) => (l <= 3 ? undefined : 4))).toBe(line === undefined ? undefined : line + 3);
  });

  it('each block for itself', () => {
    const text = '- `<a id="x">`\n\n\\` <!-- <a id="x">\n\n<b>\n\n-->\n<a id="x">';
    expect(htmlAnchor(text, 'x', (l) => [1, 1, 3, 3, 5, 5, 7, 7][l - 1])).toBe(8);
    expect(htmlAnchor('- `<a id="x">` <!--\n\n<a id="x">', 'x', (l) => [1, 1, 3][l - 1])).toBe(3);   // (its item ends that one)
  });

  it('a long text of `<` is no trouble', () => {
    const t0 = performance.now();
    expect(htmlAnchor('<a '.repeat(200_000) + 'x '.repeat(200_000), 'x', one)).toBeUndefined();
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('nor are many that are only written', () => {
    const t0 = performance.now();
    expect(htmlAnchor('- `<a id="x">` words\n'.repeat(20_000), 'x', one)).toBeUndefined();
    expect(htmlAnchor('- `<a id="x">` words\n'.repeat(20_000), 'x', () => undefined)).toBeUndefined();
    expect(htmlAnchor('`<a id="x">` words\n\n'.repeat(20_000), 'x', (line) => line)).toBeUndefined();
    expect(htmlAnchor('` `` <!-'.repeat(20_000) + '`<a id="x">`', 'x', one)).toBeUndefined();
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('resolveAnchor: a heading, else the name, else the top, else the beginning of a heading', () => {
  const items = ['Install', 'Usage notes', 'Usage', 'Topics', '⚙', '& more'].map((s, i) => ({ level: 1, text: s, slug: slugify(s), line: 10 * (i + 1), blockId: i }) as OutlineEntry);
  const own = (name: string): number | undefined => ({ install: 1, usa: 2, 'my place': 3, Top: 4, '': 5, Usage: 6 })[name];
  it.each([
    ['install', 10], ['Install', 10], ['usage', 30], ['Usage', 6], ['TOPICS', 40], ['more', 60], ['usa', 2], ['my%20place', 3], ['Top', 4],
    ['top', 1], ['TOP', 1], ['', 1], ['usage-n', undefined], ['usagenotes', 20], ['%E2%9A%99', undefined], ['nothing', undefined], ['%', undefined],
  ])('#%s → %s', (link, line) => {
    expect(resolveAnchor(items, link, own)).toBe(line);
  });
  it('without a way to ask for names: headings and the top', () => {
    expect(resolveAnchor(items, 'usage')).toBe(30);
    expect(resolveAnchor(items, 'my%20place')).toBeUndefined();
    expect(resolveAnchor(items, 'usage-notes')).toBe(20);
    expect(resolveAnchor([{ ...items[0], slug: 'top-ten' }], 'top')).toBe(1);
    expect(resolveAnchor([{ ...items[0], slug: 'other-ten' }], 'other')).toBe(10);
  });
});

describe('nearestSlug: the heading that a link means', () => {
  it.each([
    ['warning', 0], [String.fromCharCode(0x301), -1], ['-warning', 1], [`${VS}-warning`, 1], ['setup', 2], ['to-do', 3], ['to', 3], ['todo', 3], ['a', 6], ['a1', 5], ['a-', 6], ['-', -1], ['', -1], ['b', -1], [VS, 4], ['tod', -1],
  ])('%j → %s', (slug, i) => {
    const slugs = ['Warning', `⚠${VS} Warning`, `⚙${VS} Setup`, 'To do', `⚙${VS}`, 'A 1', 'a'].map(slugify);
    expect(nearestSlug(slugs)(slug)).toBe(i);
    expect(nearestSlug([])(slug)).toBe(-1);
  });
  it('the one that differs in marks only before one that begins so, and that one before one with the same letters', () => {
    expect(nearestSlug(['-warning-x', `${VS}-warning`])('-warning')).toBe(1);
    expect(nearestSlug(['t-o', 'to-do'])('to')).toBe(1);
  });
  it('in the preview: the heading with the emoji, though another has the same letters', () => {
    const items = ['Warning', `⚠${VS} Warning`].map((s, i) => ({ slug: slugify(s), line: i + 1 }) as OutlineEntry);
    expect([resolveAnchor(items, '-warning'), resolveAnchor(items, 'warning'), resolveAnchor(items, '--warning')]).toEqual([2, 1, 1]);
  });
});

describe('a link in an exported file, which finds only what is named exactly so', () => {
  const file = (body: string): string[] => {
    const box = document.createElement('div');
    box.innerHTML = sanitizeHtmlString(body, true);
    return [...box.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);
  };
  const heads = ['Usage', `❤${VS} Thanks`, 'max_tokens limit', '第一节 开始'].map((s) => `<h2 id="${slugify(s)}">x</h2>`).join('') + '<h2>no id</h2><p id="Own-1"></p><a name="own2"></a><b name="own3"></b>';
  it.each([
    ['usage', 'usage'], ['Usage', 'usage'], ['-thanks', `${VS}-thanks`], ['thanks', `${VS}-thanks`], ['max_tokens', 'max_tokens-limit'], ['maxtokenslimit', 'max_tokens-limit'],
    ['%E7%AC%AC%E4%B8%80%E8%8A%82', '第一节-开始'],
    ['Own-1', 'Own-1'], ['own2', 'own2'], ['own3', 'own3'], ['gone', 'gone'], ['', ''], ['top', 'top'], ['Top', 'Top'], ['%', '%'],
    ['%E7%AC%AC%E4%B8%80%E8%8A%82-%E5%BC%80%E5%A7%8B', '%E7%AC%AC%E4%B8%80%E8%8A%82-%E5%BC%80%E5%A7%8B'],   // (it does find that)
  ])('#%s → #%s', (link, now) => {
    expect(file(`<a href="#${link}">y</a>${heads}`)).toEqual([`#${now}`]);
  });
  it('what a browser finds: an id, or the name of an <a>', () => {
    expect(file(`<a href="#Usage">y</a><a name="Usage"></a>${heads}`)).toEqual(['#Usage']);
    expect(file(`<a href="#Usage">y</a><b name="Usage"></b>${heads}`)).toEqual(['#usage']);
    expect(file('<a href="#Caf%C3%A9">y</a><p id="Caf%C3%A9"></p><h2 id="café">x</h2>')).toEqual(['#Caf%C3%A9']);
    expect(file('<a href="#top">y</a><h2 id="top-speed">x</h2>')).toEqual(['#top']);
  });
  it('no other link, and not in a piece of a document', () => {
    expect(file(`<a href="https://a.test/#Usage">y</a><a href="b.md#Usage">y</a>${heads}`)).toEqual(['https://a.test/#Usage', 'b.md#Usage']);
    expect(sanitizeHtmlString('<h2 id="usage">x</h2><a href="#Usage">y</a>')).toBe('<h2 id="usage">x</h2><a href="#Usage">y</a>');
  });
  it('with a form whose fields are named like what the code asks for', () => {
    expect(file(`<form id="Usage"><input name="getAttribute"><input name="id"></form><a href="#Usage">y</a>${heads}`)).toEqual(['#Usage']);
  });
  it('thousands of links that find nothing are no trouble', () => {
    const t0 = performance.now();
    const many = Array.from({ length: 2000 }, (_, i) => `<h2 id="head-${i}">x</h2><a href="#_Toc${i}">y</a>`).join('');
    expect(file(many)[1999]).toBe('#_Toc1999');
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe('an anchor that is also a property of `document` or of a form', () => {
  it('stays in an exported file, which has no script, and is taken out of the page', () => {
    for (const id of ['links', 'scripts', 'title', 'body', 'action', 'usage']) {
      expect(sanitizeHtmlString(`<h2 id="${id}">x</h2><a name="${id}" onclick="y()">z</a>`)).toBe(`<h2 id="${id}">x</h2><a name="${id}">z</a>`);
      expect(sanitizeForView(`<h2 id="${id}">x</h2>`).firstElementChild!.id, id).toBe(id === 'usage' ? id : '');
    }
  });
});

describe('a click in the preview', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

  it('goes to the line of the name in the source, though its block is not in the document; one in code is passed over', () => {
    const lines = ['[go](#faq) [no](#gone) [up](#)', '', '    indented:', '    <a id="faq"></a>', '', '', 'words', '<a id="faq"></a> here', ''];
    const parent = document.body.appendChild(document.createElement('div'));
    const bus = createBus();
    const went: number[] = [];
    bus.on('nav:gotoLine', (e) => { if (e.source === 'link') went.push(e.line); });
    const pv = createPreview({
      parent, bus, request: () => {}, viewport: () => {}, resync: () => {},
      source: { read: (start, count) => lines.slice(start - 1, start - 1 + count).join('\n'), replace: () => {} },
    });
    Object.defineProperty(pv.el, 'clientHeight', { value: 800, configurable: true });
    pv.applyStructure(structureFrom([[1, 2], [2, 4, BlockKind.Code], [3, 3]]));
    vi.advanceTimersByTime(17);
    pv.applyHtml(htmlMsg([{ id: 1, flags: 0, payload: '<p data-l="0"><a href="#faq">go</a> <a href="#gone">no</a> <a href="#">up</a></p>' }]));
    vi.advanceTimersByTime(17);
    for (const a of pv.el.querySelectorAll('a')) a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(went).toEqual([8, 1]);
    pv.dispose();
  });
});
