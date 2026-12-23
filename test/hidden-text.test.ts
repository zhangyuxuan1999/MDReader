// @vitest-environment jsdom
// test/hidden-text.test.ts — CONTRACT §12.14 (n): a tag written out in a text takes no text with it. Up to 0.3.2 all that
// followed `<title>` in a list was missing in the preview, in an exported file all up to its end, and so was the rest of the
// paragraph after `<video>` or `<path>`. And the outline has the names of the headings as they are drawn.
import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_OPTIONS, type FromWorker, type OutlineEntry } from '../src/shared/types';
import { sanitizeForView, sanitizeHtmlString, sanitizeToFragment } from '../src/preview/sanitize';
import { sanitizerKept } from '../src/preview/fidelity';
import { createMarkdown } from '../src/worker/md';
import { createRenderCore } from '../src/worker/core';
import { resolveAnchor } from '../src/preview/interactions';
import { buildOutline, headingText, slugify } from '../src/worker/outline';
import { buildBlocks } from '../src/worker/segmenter';

const mdk = createMarkdown(DEFAULT_RENDER_OPTIONS);
const inner = (f: DocumentFragment | string): HTMLElement => {
  const d = document.createElement('div');
  if (typeof f === 'string') d.innerHTML = f; else d.appendChild(f);
  return d;
};
/** What a reader sees of `md`, one line for each block element: in the preview, and the same in the export. */
function seen(md: string): string {
  const of = (d: HTMLElement): string => {
    for (const e of Array.from(d.querySelectorAll('details:not([open])'))) e.replaceWith(`${e.querySelector('summary')?.textContent ?? ''}+`);   // (folded)
    for (const e of Array.from(d.querySelectorAll('title, script, style, template, video, audio, canvas, dialog, option, svg, math, noscript, selectedcontent, rp'))) e.remove();
    return d.textContent!.split('\n').map((l) => l.trim()).filter(Boolean).join(' | ');
  };
  const view = of(inner(sanitizeForView(mdk.renderBlock(md, { references: {} }).html)));
  expect(of(inner(sanitizeHtmlString(mdk.renderDocument(md, {}, new Map())))), md).toBe(view);
  return view;
}

const SWALLOW = ['title', 'textarea', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'script', 'plaintext', 'template', 'frameset'];
const HIDE = ['audio', 'canvas', 'datalist', 'details', 'dialog', 'math', 'meter', 'noscript', 'option', 'progress', 'rp', 'selectedcontent', 'svg', 'video'];
const UNKNOWN = ['path', 'text', 'desc', 'symbol', 'mask', 'view', 'line', 'filter', 'pattern', 'metadata', 'part', 'mi', 'mtext', 'file'];

describe('a tag that its text does not close', () => {
  it.each([...SWALLOW, ...HIDE])('<%s> is shown as it is written, and all that follows it', (x) => {
    expect(seen(`- one\n- the <${x}> element\n- two **b**\n\nafter`)).toBe(`one | the <${x}> element | two b | after`);
    expect(seen(`Use <${x.toUpperCase()}/> or <${x} /> here`)).toBe(`Use <${x.toUpperCase()}/> or <${x} /> here`);
    expect(seen(`# The <${x}> tag\n\n| <${x}> | b |\n|---|---|\n| c | d |`)).toBe(`The <${x}> tag | <${x}> | b | c | d`);
  });

  it('at the start of a line, where it opens a block of HTML', () => {
    expect(seen('<title> is the name of a page\nin **its** tab\n\nand more')).toBe('<title> is the name of a page | in **its** tab | and more');
    expect(seen('<dialog> is new\n\nand more')).toBe('<dialog> is new | and more');
    expect(seen('<div>\n<TITLE> is shown\n</div>')).toBe('<TITLE> is shown');
    expect(seen('<div>\n<style>\n.a { }\n\n.b { }\n</div>\n\nafter')).toBe('<style> | .a { } | .b { } | after');
  });

  it('closed in another paragraph, item or cell only: not closed', () => {
    expect(seen('- a <title> b\n- c </title> d')).toBe('a <title> b | c  d');
    expect(seen('| <script> | </script> x |\n|---|---|\n| a | b |')).toBe('<script> | x | a | b');
    expect(seen('one <template> two\n\nthree\n\n</template> four')).toBe('one <template> two | three | four');
  });

  it('and one that is not finished, as with an empty line in a value', () => {
    expect(seen('<iframe srcdoc="<p>one</p>\n\nafter')).toBe('<iframe srcdoc="one | after');
    expect(seen('<div>\n<video src="a.mp4\n\nafter')).toBe('<video src="a.mp4 | after');
    expect(seen('<details open="\n\nafter')).toBe('<details open=" | after');
    expect(seen('<iframe srcdoc="<p>one</p>\n\n<p>two</p>"></iframe>\n\nafter')).toBe('after');   // (it is, further on)
  });

  it('with attributes: one that would swallow the rest is text, <video src="…"> is a video', () => {
    expect(seen('a <iframe src="https://a.test/?x=1&y=2"> b')).toBe('a <iframe src="https://a.test/?x=1&y=2"> b');
    expect(mdk.renderBlock('a <video src="v.mp4" controls> b', { references: {} }).html).toBe('<p data-l="0">a <video src="v.mp4" controls> b</p>\n');
  });

  it('a <video src="…"> that opens a block ends with it: all after it would be in the video, in an exported file', () => {
    expect(seen('<video src="v.mp4" controls>\n\nafter **it**\n\n- one')).toBe('after it | one');
    expect(seen('<svg width="9">\n<path d="M0 0"/>\n\nafter\n\n<dialog open> x\n\nand more')).toBe('after | <dialog open> x | and more');
    const over = '<video controls>\n\n<source src="a.mp4">\n\n</video>\n\nafter';   // closed further on: it goes on to there
    expect(inner(sanitizeHtmlString(mdk.renderDocument(over, {}, new Map()))).querySelector('video > source')).not.toBeNull();
    expect(seen(over)).toBe('after');
    expect(seen('<video src="v.mp4" controls>\n\n- one\n\n  </video>\n\nafter')).toBe('one | after');   // (that one ends nothing outside its item)
    expect(seen('<video src="v.mp4" controls>\n\n</video> ends it, in a paragraph\n\nafter')).toBe('ends it, in a paragraph | after');   // (nor this one)
    const each = '<video a>\n\n<video b>\n\nx\n\n</video>\n\n<div>\n<audio c><video d>\n</div>\n';
    expect(mdk.renderDocument(each, {}, new Map())).toBe('<video data-l="0" a>\n</video><video data-l="2" b>\n<p data-l="4">x</p>\n</video>\n<div data-l="8">\n<audio c><video d>\n</div>\n</video></audio>');
    expect(seen('1. Open it.\n\n   <video src="a.mp4" controls>\n\n   Then press.\n\n2. Next\n\n> <video src="a.mp4">\n>\n> in it\n\nafter')).toBe('Open it. | Then press. | Next | in it | after');
  });

  it('… and in an item with a list below it, with its line', () => {
    expect(seen('- one <video src="a.mp4" controls> two\n  - three\n- four')).toBe('one | three | four');
    expect(mdk.renderBlock('- a <audio x="1"> <Video y="2"> <title> b\n', { references: {} }).html).toBe('<ul>\n<li data-l="0">a <audio x="1"> <Video y="2"> &lt;title&gt; b</video></audio></li>\n</ul>\n');
  });

  it('<details> and <dialog> can be closed in another text, and are not when nothing does', () => {
    const fold = '<details>\n<summary>Title</summary>\n\nin **it**\n\n</details>\n';
    for (const [md, want] of [
      [`${fold}\nafter`, 'Title+ | after'],
      ['<details>\n\nin it\n\n</details>\n\nafter', '+ | after'],
      ['<details><summary>Title</summary>\n\n- one\n- two</details>\n\nafter', 'Title+ | after'],
      ['<details>\n\n- one\n- > two</details>\n\nafter', '+ | after'],   // (the end of an outer one can stand in an inner text)
      ['- a\n\n  <details>\n  <summary>Title</summary>\n\n  in it\n\n  </details>\n- b', 'a | Title+ | b'],
      ['<details>\n<summary>One</summary>\n\n<details>\n<summary>Two</summary>\n\nin it\n\n</details>\n</details>\n\nafter', 'One+ | after'],
      ['Some <details><summary>Title</summary> in it\n\n</details>\n\nafter', 'Some Title+ | after'],
      ['<dialog>\n\nin it</dialog>\n\nafter', 'after'],
    ]) {
      expect(seen(md), md).toBe(want);
      expect(sanitizerKept(md), md).toBe(true);
    }
    expect(seen(`The <details> element folds.\n\n${fold}\n<details> does.\n\nafter`)).toBe('The <details> element folds. | Title+ | <details> does. | after');
    expect(seen('<details> is new\n\nand **more**\n\n- one\n- <details open> two')).toBe('<details> is new | and more | one | <details open> two');
    expect(seen('- <details> opens it\n- </details> closes it\n\n> <dialog>\n\n</dialog>\n\nafter')).toBe('<details> opens it | closes it | <dialog> | after');
    expect(seen('Try <details><summary>Title</summary>in it</details>: the <details> element folds.\n\nafter')).toBe('Try Title+: the <details> element folds. | after');
    expect(seen('<ul>\n<li>The <details> element</li>\n<li><details>\n<!-- <b> -->\n<summary>Title</summary>in it</details></li>\n</ul>\n\nafter')).toBe('The <details> element | Title+ | after');
    expect(seen('The <details> and its <summary>Title</summary>.\n\nafter')).toBe('The Title+');   // (as one whose end is missing)
    expect(seen('Use <details> and <summary> for it.\n\nThe <dialog id="a"> element.\n\nafter')).toBe('Use <details> and  for it. | The <dialog id="a"> element. | after');
    expect(seen('<details>\n<summary>Title</summary>\n\nin it\n\nand the rest')).toBe('Title+');   // (its end is missing: folded, to be opened)
  });

  it('written as empty with attributes: it is, and hides nothing', () => {
    expect(seen('- a <iframe src="https://a.test/" /> b\n- c')).toBe('a  b | c');
    expect(seen('<p align="center">\n<script src="x.js" />\n<b>bold</b>\n</p>')).toBe('bold');
    const video = inner(sanitizeForView(mdk.renderBlock('a <video src="v.mp4" controls /> b', { references: {} }).html));
    expect(video.innerHTML).toBe('<p data-l="0">a <video src="v.mp4" controls=""></video> b</p>\n');
  });
});

describe('in a block of raw HTML the tags are the ones that a browser finds', () => {
  it('code with an empty line in it, of which only the first part is in the block', () => {
    for (const [md, want] of [
      ['<div>\n<style>\np { }\n\nb { }\n</style>\n<p>text</p>\n</div>\n\nafter', 'text | after'],
      ['<div>\n<style scoped>\n    .a th {\n        color: red;\n    }\n\n    .a td {\n        color: red;\n    }\n</style>\n<table>\n<tr><td>1</td></tr>\n</table>\n</div>\n\nafter', '1 | after'],   // (pandas, in a notebook saved as Markdown)
      ['<div>\n<style>\n.a { }\n\n* { margin: 0 }\n</style>\n</div>\n\nafter', 'after'],   // (a list, to Markdown)
      ['<div id="a"></div>\n<script>\na();\n\nb(); </script>\n\nafter', 'after'],
      ['<div>\n<script>\na();\n\nb();\n</script>\n<style>\n.a { }\n\n.b { }\n</style>\ntext\n</div>', 'text'],
      ['<div>\n    <style>\n        .a { }\n\n        .b { }\n    </style>\n    <b>Bold</b>\n</div>\n\nafter', 'Bold | after'],   // (indented code, to Markdown)
      ['<div>   <div id="c"></div>   <script type="text/javascript">   draw(function(){\n\nvar a = "<b>";\nif (a) {{\n    b();\n}}\n\n                   })   </script>   </div>\n\nafter', 'after'],   // (Plotly)
      ['<div><span>Map</span><iframe srcdoc="&lt;html&gt;\n    \n    &lt;p a=&quot;b&quot;&gt;\n    \n&lt;/html&gt;" style="width:100%"></iframe></div>\n\nafter', 'Map | after'],   // (Folium)
      ['<iframe src="https://a.test/" width="9">\n\n</iframe>\n\nafter', 'after'],
      ['<div>\n    <script>\n    a();\n\n    b();\n    </script>\n</div>\n\nafter\n\n<div>\n</script>\n</div>\n\nend', 'after | end'],   // (the nearest one ends it)
      ['<div>\n<script>\na();\n\n> b();\n> </script>\n\nafter', 'after'],
      ['<p>The <script> tag:</p>\n\n    <script src="a.js"></script>\n\nafter', 'The <script> tag: | <script src="a.js"></script> | after'],
      ['<div>\n<iframe src="a" />\n\ntext\n\n</iframe>\n</div>\n\nafter', 'text | after'],
      ['- <script> starts it\n- </script> ends it', '<script> starts it | ends it'],
      ['- <p>the <script> tag</p>\n- </script> ends it\n\nafter', 'the <script> tag | ends it | after'],
      ['<p>the <script> tag</p>\n\nand\n\n<div>\n<script>\na();\n\nb();\n</script>\n</div>\n\nafter', 'the <script> tag | and | after'],
      // The first one has all up to the end, tags too, also of its own name:
      ['<div>\n<script>\nw(\'<script src="a.js"><\\/script>\');\n\nb();\n</script>\n</div>\n\nafter', 'after'],
      ['<div>\n<style>\n/* the <style> of x */\n\n.b { }\n</style>\n</div>\n\nafter', 'after'],
      ['<div>\n<style>\n.a { }\n\n/* the <style> of x */\n</style>\n</div>\n\nafter', 'after'],
      ["<div>\n<script>\na();\n\n    b('<iframe></iframe>');\n    </script>\nin\n</div>\n\nafter", 'in | after'],
      ['<div>\n<script>\na();\n\n    w(\'<script src="a.js"><\\/script>\');\n    </script>\nin\n</div>\n\nafter', 'in | after'],
      ['<div>\n<b>x</b> <style>\n\n        /* the <style> of x */\n</style>\nin</div>\n\nafter', 'x | in | after'],
      ['<p>The <script> tag is:\n\n    <b> <script src="a.js"></script>\n\nafter', 'The <script> tag is: | <b> <script src="a.js"></script> | after'],
      ['<ul>\n<li>the <script> tag\n<li>the <style> tag\n</ul>\n\nand\n\n<div><script>x()</script> it</div>\n\nafter', 'the <script> tag | the <style> tag | and | it | after'],
      ['<div>\nthe <style> tag\n</div>\n\n<script>\na("<style>.a{}</style>");\n    </script>\n\nafter', 'the <style> tag | after'],
      ['<div>\nthe <style> tag\n\nand\n</div>\n\n<p>A <style>.a{}</style> b</p>\n\nafter', 'the <style> tag | and | A  b | after'],
      ['<div>\n<style>\nis a tag\n</div>\n\n<p><b>a</b> </style> b</p>', '<style> | is a tag | a  b'],
      ['<div>\n<script> see //a.test </div>\n\n</script>\n\nafter', 'after'],
      ['<div>\n<script> see https://a.test </div>\n\n</script>\n\nafter', '<script> see https://a.test | after'],
      ['<div>\n<iframe> is a tag\n\nand\n</div>\n\n<p></iframe></p>\n\nafter', '<iframe> is a tag | and | after'],
      ['<div>\n<iframe src="a">\n\ntext\n\n<span>Map -> </span><iframe src="b"></iframe></div>\n\nafter', 'text | Map -> | after'],
      // Markdown ends a block that begins so at the end tag of another, too:
      ['<script type="text/x-template">\n<b>x</b>\n<pre>a</pre>\n<i></i>\n\n<i></i></script>\n\nafter', 'after'],
      ['<style>\n\n.a { }   /* <pre>a</pre> */\n\nafter', 'after'],
      ['<script> and <style>x</style> are tags\n\nafter', '<script> and  are tags | after'],
      ['<script>\n\nA tag, and\n\n<b>a</b> <pre>block</pre>\n\nafter', '<script> | A tag, and | a block | after'],
      ['<div>\n<script>\na(); // <title>\n\nb("<video>");\n\n<div>c <title></div>\n\nd();\n</script>\n<b>the <title> tag</b>\n</div>\n\nafter', 'the <title> tag | after'],
      ['<div>\n<script>\na();\n\nb();\n</script> the <title> tag\n</div>\n\nafter', 'the <title> tag | after'],
      ['<div>\n<style>\n.a { }\n\n<p></style><script>\nb();\n\nc();\n</script></p>in\n</div>\n\nafter', 'in | after'],   // (one after the other)
      ['<div><video src="a.mp4"><script>\na();\n\nb();\n</script>\ntext\n</div>\n\nafter', 'text | after'],   // (the end of the video is not put into the code)
      // Only written, though an end comes: the element that it is in ends on its line.
      ['<p>Start with <script></p>\n\n<p>and end with </script></p>\n\nafter', 'Start with <script> | and end with | after'],
      ['<p>Start with <script>, <b>then</b> <i></i></p>\n\n<p>and end with </script></p>\n\nafter', 'Start with <script>, then | and end with | after'],
      ['<p><script></p><p><script></p><p>x</p>\n\ny</script>\n\nafter', '<script><script>x | y | after'],
      ["<div><script>x('</div>');\n\ny();\n</script></div>\n\nafter", 'after'],
      ['<div><script>x = <b>y</b>;\n\ny();\n</script></div>\n\nafter', 'after'],
      ['<div>\n<script>\n// before the </div>\nx();\n\ny();\n</script>\n</div>\n\nafter', 'after'],
      ['<div>\n<script>\nlet t = `</b>`;\n\nb();\n</script>\nin\n</div>\n\nafter', 'in | after'],
      ['<script>\nlet t = `\n</pre>`;\n</script>\n\nafter', 'after'],   // (nothing is before it: it cannot be in an element)
      ['<div>\n<style>\n.a { }\n\n<p><iframe src="a"> // </style>\n<script>\nb();\n\nc();\n</script></p>in\n</div>\n\na <title>\n\n<p></iframe></p>\n\nafter', 'in | a <title> | after'],
      ['<div><script> loads <div>x</div> code</div>\n\nand\n\n<p></script></p>\n\nafter', '<script> loads x code | and | after'],
      ['<script>\na();\n\nb("<style>");\n</script>\n<p>in</p>\n\nmid\n\n<p></style></p>\n\nafter', 'in | mid | after'],
      ['<dialog open>\n\ntext\n\n<div>\n<script>\na();\n\nw("</dialog>");\n\nb();\n</script>\n</div>\n\nafter', '<dialog open> | text | after'],
      ['<dialog open>\n\ntext\n\n<div>\n<script>\na();\n\nw("</dialog>"); </script> in\n\nafter', '<dialog open> | text | in | after'],
      ['<dialog open>\n\ntext\n\n<div>\n<script>\na = (\n\n<div>"</dialog>"</div>)\n</script>\nin\n</div>\n\nafter', '<dialog open> | text | in | after'],
      ['<div>\n<script>\na();\n\nb();\n\nafter', '<script> | a(); | b(); | after'],
      ['<iframe src="x">\n\nafter', 'after'],                       // (meant as one: it holds nothing)
      ['<p>add <iframe src="a"> here</p>\n\nafter', 'add  here | after'],
      ['<p>add <iframe> here</p>\n\nafter', 'add <iframe> here | after'],
    ]) {
      expect(seen(md), md).toBe(want);
      expect(sanitizerKept(md), md).toBe(false);
    }
  });

  it('code that Markdown cuts at the end tag of another, in its first block', () => {
    expect(seen('<script type="a">\nvar s = "</pre>";')).toBe('');
    expect(seen('<script>\nvar s = "</pre>";')).toBe('');
    // the tag must be the first in its block, and its first line code
    expect(seen('<style media="x">a{}</style> the <script> tag')).toBe('the <script> tag');
    expect(seen('<script> and <pre>x</pre>')).toBe('<script> and x');
  });

  it('a comment with an empty line in it: up to 0.3.2 it hid all that followed, in an exported file', () => {
    for (const [md, want] of [
      ['<div>\n<!--\na\n\nb\n-->\nin\n</div>\n\nafter', 'in | after'],
      ['<div>\n<!--\na <title> <script>\n\n<script> </script> b -->\nin\n</div>\n\nafter', 'in | after'],
      ['<div>\n<!--\n# a\n\n- b\n-->\n</div>\n\nafter', 'after'],
      ['<div>\n<!--\n\n| b |\n|---|\n| c --> d |\n\n</div>\n\nafter', 'd | after'],
      ['<div>\n<!--\n\n    b\n    -->\n<b>in</b>\n</div>\n\nafter', 'in | after'],
      ['<div>\n<!--\n\n<p>b --> in</p>\n</div>\n\nafter', 'in | after'],
      ['<div>\n<!--\n\nb <!-- c --> in\n</div>\n\nafter', 'in | after'],
      ['<div>\n<!--\n\n```\nA --> B\n```\n\nc `-->` d\n\n*e -->* in a <title> & b\n</div>\n\nafter', 'in a <title> & b | after'],
      ['<div>\n<!-- never closed <title>\n\nin\n</div>\n\nafter', 'in | after'],
      ['- <div><!-- a\n- b -->\n\nafter', 'b --> | after'],
      ['<div><!--> in <!--->\n<!-- a --!> in\n\n-->\n</div>', 'in | in | -->'],
      ['<!--\n\na\n\n-->\n\nafter', 'after'],
    ]) expect(seen(md), md).toBe(want);
    expect(mdk.renderDocument('<div>\n<!-- a\n\nb --> c & <b>d</b>\n</div>\n', {}, new Map())).toBe('<div data-l="0">\n<!-- a\n<p data-l="3">--> c &amp; <b>d</b></p>\n</div>\n');
  });

  it('not the ones in a comment, in the value of an attribute, or in the code itself', () => {
    for (const [md, want] of [
      ['<!-- TODO: replace the <iframe with a link -->\n\nnext', 'next'],
      ['<!-- was: <b>x</b> and <iframe here -->\n\nnext', 'next'],
      ['<div><iframe><!--</iframe> words</div>\n\nnext', 'words | next'],   // (no comment, in there: text)
      ['<div><title><!-- <script> </title> words</div>\n\nnext\n\n<div></script>x</div>', 'words | next | x'],
      ['<p><title>a</title> <title> b</p>\n\nnext', '<title> b | next'],
      // Two of a name, one end tag: it ends the second one when the first is only written
      ['<div>\n<title> is a tag:\n<title>x</title>\n</div>\n\nnext', '<title> is a tag: | next'],
      ['<table>\n<tr><td>a <title> b</td><td>c</td></tr>\n<tr><td><Title>x</Title> d</td></tr>\n</table>\n\nnext', 'a <title> bc | d | next'],
      ['<ul>\n<li><script> runs</li>\n<li>the <script> tag</li>\n<li><script>x()</script>it</li>\n</ul>\n\nnext', '<script> runs | the <script> tag | it | next'],
      ['<p>an <iframe>: <iframe src="a">b</iframe> c</p>\n\nnext', 'an <iframe>:  c | next'],
      ['<div><script>w("</div><script src=1><\\/script>"); // <script>\n</script> c</div>\n\nnext', 'c | next'],
      ['<div><style>/* <style> </div> */ </style> c <script>x()</script> d</div>\n\nnext', 'c  d | next'],
      ['<noframes><!-- </noframes><noembed><!-- </noembed><xmp><!-- </xmp> words\n\nnext', 'words | next'],
      ['<p><img src="x.png" alt="1 > 0, <script goes"> words</p>\n\nnext', 'words | next'],
      ["<p title='1 > 0, <script goes'>words</p>\n\nnext", 'words | next'],
      ['<div>\n<script> and <title>\n</div>\n\nnext', '<script> and <title> | next'],
      ['<p>the <title\n\nnext', 'the <title | next'],
      ['<!-- <script src="old.js" -->\n<p>words</p>\n\nnext', 'words | next'],
      ['<!-- <title> -->\nwords\n\nnext', 'words | next'],
      ['<div>\n<!-- never closed <title>\n</div>\n', ''],
      ['<div>\n<?x <title y ?>\nwords</div>\n\nnext', 'words | next'],
      ['<p><img src="x.png" alt="where the <script goes"> words</p>\n\nnext', 'words | next'],
      ["<p title='a <title> \"'>words</p>\n\nnext", 'words | next'],
      ["<script>window.jQuery || document.write('<script src=\"js/jquery.min.js\"><\\/script>')</script>\n\nnext", 'next'],
      ['<style>\n/* the <style> of the page */\n.a { }\n</style>\n\nnext', 'next'],
      ['<script>\nvar s = "<title ", c = "<!--";\n</script>\n<title>\n\nnext', '<title> | next'],
      ['<div>\n<script src="a.js" />\nwords\n<script>b()</script>\n</div>', 'words'],
    ]) expect(seen(md), md).toBe(want);
  });

  it('a drawing with an empty line in it', () => {
    const svg = '<svg>\n  <rect width="5"/>\n\n  <rect width="6"/>\n</svg>\n\nafter';
    expect(seen(svg)).toBe('after');
    expect(inner(sanitizeHtmlString(mdk.renderDocument(svg, {}, new Map()))).querySelectorAll('svg > rect')).toHaveLength(2);
    expect(inner(sanitizeForView(mdk.renderBlock('<svg>\n  <rect width="5"/>\n', { references: {} }).html)).querySelectorAll('svg > rect')).toHaveLength(1);
    expect(seen('<math>\n<mi>a</mi>\n\nafter')).toBe('after');
    expect(seen('<p>\nan <svg> picture\n</p>\n\n<svg>\n\nafter')).toBe('an <svg> picture | <svg> | after');
    expect(seen('<p>\nan <svg> or <b>picture</b>\n</p>\n\n<p><svg></p>\n\n<p><video> <audio> <canvas></p>\n\nafter')).toBe('an <svg> or picture | <svg> | <video> <audio> <canvas> | after');
    for (const x of ['video', 'canvas', 'svg']) {   // (nothing of it in the block: only a later one tells)
      expect(inner(sanitizeHtmlString(mdk.renderDocument(`<${x}>\n\n<b>in it</b>\n\n</${x}>\n\nafter`, {}, new Map()))).textContent!.trim(), x).toMatch(/^(?:in it\s+)?after$/);
    }
  });

  it('the slots of a slide: the text in them is to be read', () => {
    expect(seen('<template v-slot:left>\n\n## Left\n\n</template>\n<template v-slot:right>\n\nOn the *right*\n\n</template>\n\nafter')).toBe('Left | On the right | after');
    expect(seen('Use <template v-slot:left> for it')).toBe('Use <template v-slot:left> for it');
  });
});

describe('what is closed, and all else, is as it was', () => {
  it('the renderer changes nothing', () => {
    for (const [md, html] of [
      ['a <title>x</title> b', '<p data-l="0">a <title>x</title> b</p>\n'],
      ['a <SCRIPT>x()</script > b', '<p data-l="0">a <SCRIPT>x()</script > b</p>\n'],
      ['<style>\n.a { }\n\n.b { }\n</style>\n', '<style data-l="0">\n.a { }\n\n.b { }\n</style>\n'],
      ['<svg viewBox="0 0 9 9"><title>Logo</title><path d="M0 0"/></svg>\n', '<p data-l="0"><svg viewBox="0 0 9 9"><title>Logo</title><path d="M0 0"/></svg></p>\n'],
      ['a <b>x</b> <file> <titles> <br/> `<title>` \\<title> &lt;title>', '<p data-l="0">a <b>x</b> <file> <titles> <br/> <code>&lt;title&gt;</code> &lt;title&gt; &lt;title&gt;</p>\n'],
      ['```html\n<title>\n```\n', '<pre class="md-code" data-l="0" data-lang="html"><code class="hljs language-html"><span class="hljs-tag">&lt;<span class="hljs-name">title</span>&gt;</span>\n</code></pre>\n'],
      ['漢<ruby>字<rp>(<rt>ji<rp>)</ruby>', '<p data-l="0">漢<ruby>字<rp>(<rt>ji<rp>)</ruby></p>\n'],
      ['<div><ruby>字<rp>(<rt>ji<rp>)</ruby></div>\n', '<div data-l="0"><ruby>字<rp>(<rt>ji<rp>)</ruby></div>\n'],
    ]) expect(mdk.renderBlock(md, { references: {} }).html, md).toBe(html);
  });

  it('several of a name in a text: each end tag closes the nearest one before it', () => {
    for (const [md, html = md] of [
      ['<title><title></title>', '&lt;title&gt;<title></title>'],
      ['<dialog><dialog></dialog></dialog>'],
      ['<title></title><title>', '<title></title>&lt;title&gt;'],
      ['<title><style></title></style>'],
      ['</title><title>', '</title>&lt;title&gt;'],
      ['<iframe src="a" /><iframe></iframe>', '<iframe src="a" /></iframe><iframe></iframe>'],
      ['<plaintext></plaintext>', '&lt;plaintext&gt;</plaintext>'],
      ['<plaintext class="x" />', '&lt;plaintext class=&quot;x&quot; /&gt;'],
      ['<svg><svg id="a"/></svg>'],
      ['<math><math id="a"/></math>'],
      ['<select><option>a<option>b</select>'],
      ['<option>a<option>b', '&lt;option&gt;a&lt;option&gt;b'],
      ['<!-- <title> --><titles><b><constructor><svg width="1" />'],
    ]) expect(mdk.renderBlock(`a ${md}`, { references: {} }).html, md).toBe(`<p data-l="0">a ${html}</p>\n`);
  });
});

it('many comments, quotes and scripts that nothing closes take no time', () => {
  // (renderDocument: the preview takes no block of more than 200 000 characters)
  const quick = (md: string, what: string): void => {
    const t = performance.now();
    mdk.renderDocument(md, {}, new Map());
    expect(performance.now() - t, what).toBeLessThan(3000);
  };
  for (const x of ['<!-- ', '<!-- > ', '<a b="', "<a b='", '<script> ', 'x <script> ', '<script><b> ', '<p><script></p>', '<script> /* // ', '<title> ', '<style><title> ', '<video> ', '<svg><g> ', '<details> ', '</details> ', '<b a=1 ']) {
    for (const end of ['', '</i></script></style></title></svg></video>']) {
      quick(`<div>\n${x.repeat(20_000)}${end}\n</div>\n`, x + end);
    }
  }
  for (const x of ['<p><script></p>\n\n', '<p><script></p>\n\n<p><style></p>\n\n', '<div><!-- \n\n', '<div><script>\n\n', '<b> <!--\n\ntext\n\n', '<p><script></p>', '<p><!--\n\nx -->\n\n']) {
    for (const end of ['', 'text </script> </style> -->', '<p></script></style> --></p>']) {
      quick(`${x.repeat(6000)}\n\n${'words\n\n'.repeat(3000)}${end}`, x + end);
    }
  }
  for (const x of ['<script> ', '<b></b><script> ', '<style><b></b> ']) quick(`<p>${x.repeat(20_000)}</p>\n\n<p></script></style></p>`, `${x}in one element, the end in another`);
}, 60_000);

describe('a name that SVG or MathML have', () => {
  it.each(UNKNOWN)('<%s> shows nothing, like any that HTML does not know, and what it holds stays', (x) => {
    expect(seen(`git checkout <branch> -- <${x}> restores **it**\n\nafter`)).toBe('git checkout  --  restores it | after');
    expect(seen(`an Option<${x}>, or none`)).toBe('an Option, or none');
    expect(seen(`<${x}>\nHello *there*\n</${x}>\n\nafter`)).toBe('Hello *there* | after');
    expect(seen(`<${x} id="a">in <b>it</b></${x}> x`)).toBe('in it x');
  });

  it('in a drawing it is what it was', () => {
    const svg = '<svg viewBox="0 0 9 9" data-l="0"><g><path d="M0 0"></path><text x="1">label</text></g></svg>';
    expect(inner(sanitizeForView(svg)).innerHTML).toBe(svg);
    const math = '<math><mrow><mi>x</mi><mo>=</mo><mn>1</mn></mrow></math>';
    expect(inner(sanitizeForView(math)).innerHTML).toBe(math);
  });

  it('what it holds is sanitized as ever', () => {
    const out = inner(sanitizeForView('<p>a <path><text onclick="x()"><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">l</a><script>s()</script><path></path></text></path></p>')).innerHTML;
    expect(out).toBe('<p>a <img src="x"><a>l</a></p>');
    expect(sanitizeHtmlString('<p>a <path><svg><path><style><img src=x onerror=alert(1)></style></path></svg></path></p>')).not.toMatch(/onerror|<style/i);
  });
});

describe('the edit code', () => {
  it('refuses a block with such a tag: it would be written back as text', () => {
    for (const md of ['a <title> b', '<title> b', 'a <video> b', 'a <iframe src="x" /> b', 'a <path> b', '- a <video src="a.mp4" controls> b\n  - c', '<div><video src="a.mp4" controls></div>']) expect(sanitizerKept(md), md).toBe(false);
    for (const md of ['a \\<title> b', 'a `<title>` b', 'a <b>c</b> b', 'a < b']) expect(sanitizerKept(md), md).toBe(true);
    expect(inner(sanitizeToFragment('<p>a <path>b</path></p>')).innerHTML).toBe('<p>a </p>');   // (its own sanitizer is as it was)
  });
});

describe('the name of a heading in the outline', () => {
  /** The heading as it is drawn. (An image shows no text; a formula is drawn, so none here.) */
  const drawn = (line: string): string => inner(sanitizeForView(mdk.renderBlock(line, { references: {} }).html)).textContent!.trim();

  it('is the text that is drawn', () => {
    for (const [s, want] of [
      ['snake_case_name', 'snake_case_name'], ['`max_tokens` and `user_id`', 'max_tokens and user_id'], ['`<Button>`', '<Button>'],
      ['The `<title>` tag', 'The <title> tag'], ['The <title> tag', 'The <title> tag'], ['Use <path> here', 'Use  here'],
      ['`Vec<T>` and `a*b*c`', 'Vec<T> and a*b*c'], ['``a ` b`` two', 'a ` b two'], ['`&lt;x&gt;` &lt;y&gt;', '&lt;x&gt; <y>'],
      ['2 * 3 * 4 and ~5 min', '2 * 3 * 4 and ~5 min'], ['*em*, __strong__, ~~gone~~', 'em, strong, gone'], ['__init__ and `__init__`', 'init and __init__'],
      ['[link `<a>`](https://a.test/_x_) x', 'link <a> x'], ['`[x](y)` and `![x](y)`', '[x](y) and ![x](y)'], ['an `unclosed _tick', 'an `unclosed _tick'],
      ['See <https://a.test/a_b>', 'See https://a.test/a_b'], ['Read [this](a.md) now', 'Read this now'], ['C\\# and F\\#', 'C# and F#'], ['\\`not code\\` \\*', '`not code` *'], ['a < b and c > d', 'a < b and c > d'], ['C:\\dir\\_x_', 'C:\\dir_x_'],
    ]) {
      expect(headingText(`## ${s} ##`), s).toBe(want);
      expect(drawn(`## ${s} ##`), s).toBe(want);
    }
  });

  it('a formula keeps its TeX, an image has none', () => {
    expect(headingText('# Energy $E_0=mc^2$ and $$x_1$$')).toBe('Energy $E_0=mc^2$ and $$x_1$$');
    expect(headingText('# ![a_b](x_y.png) Logo')).toBe('Logo');
    expect(headingText('# The product $a*b*c$')).toBe('The product $a*b*c$');
    expect(headingText('# Price $5 and *then* 6$')).toBe('Price $5 and then 6$');
  });

  it('over several lines, underlined: one text', () => {
    const lines = ['A *long', '  heading* with `a_b`  ', 'and\\', '#3', '===', '', '#no space', '---', '', 'two ', '  plain lines', '---'];
    let id = 1;
    expect(buildOutline(buildBlocks(lines, () => id++), lines).entries.map((e) => e.text)).toEqual(['A long heading with a_b and #3', '#no space', 'two plain lines']);
  });

  it('of a line with more than 2000 characters, the first part', () => {
    expect(headingText(`# ${'*a* '.repeat(600)}`)).toBe('a '.repeat(500).trim());
    expect(headingText(`# ${'plain '.repeat(600)}`)).toBe('plain '.repeat(600).trim());
  });

  it('with reference links: a link when the document defines it, and again when a definition is typed or goes', async () => {
    const msgs: FromWorker[] = [];
    const core = createRenderCore((m) => { msgs.push(m); });
    core.handle({ type: 'init', options: DEFAULT_RENDER_OPTIONS });
    const names = async (): Promise<string[]> => {
      await new Promise((f) => setTimeout(f, 30));   // (edits are taken in one task)
      const last = msgs.filter((m) => m.type === 'outline').at(-1) as { items: OutlineEntry[] };
      return last.items.map((e) => `${e.line} ${e.text} #${e.slug}`);
    };
    const text = '# Vite [![npm][badge]][url]\n\n## [1.0.0] - 2026-12-22\n\nThe [text][Url]\nof two lines\n---\n\n<div>\n\n### In [HTML][url] too\n\n</div>\n\n## [a](b) [ ] c\n' + '\nwords\n'.repeat(6);   // (no heading near the definitions)
    core.handle({ type: 'setDoc', docId: 'a', version: 1, text });
    const raw = ['1 Vite [![npm][badge]][url] #vite-npmbadgeurl', '3 [1.0.0] - 2026-12-22 #100---2026-12-22', '5 The [text][Url] of two lines #the-texturl-of-two-lines', '11 In [HTML][url] too #in-htmlurl-too', '15 a [ ] c #a---c'];
    expect(await names()).toEqual(raw);
    const defs = '\n[url]: https://a.test/\n[badge]: https://a.test/b.svg\n[1.0.0]: https://a.test/1\n';
    core.handle({ type: 'edit', version: 2, changes: [{ from: text.length, to: text.length, insert: defs }] });
    expect(await names()).toEqual(['1 Vite #vite', '3 1.0.0 - 2026-12-22 #100---2026-12-22', '5 The text of two lines #the-text-of-two-lines', '11 In HTML too #in-html-too', '15 a [ ] c #a---c']);
    const one = text.length + defs.indexOf('1.0.0]');
    core.handle({ type: 'edit', version: 3, changes: [{ from: one, to: one + 5, insert: '1.0.1' }] });   // (no line more or less)
    expect((await names())[1]).toBe(raw[1]);
    core.handle({ type: 'edit', version: 4, changes: [{ from: text.length, to: text.length + defs.length, insert: '' }] });
    expect(await names()).toEqual(raw);
  });

  it('gives the anchors that links to it use', () => {
    const items = ['x', 'हिन्दी शीर्षक', '⚙\uFE0F Settings', '① 准备 工作', 'A & B', 'Cafe\u0301', '⚙\uFE0F'].map((s, i) => ({ level: 1, text: s, slug: slugify(s), line: i + 1, blockId: i }) as OutlineEntry);
    expect(items.map((e) => e.slug)).toEqual(['x', 'हिन्दी-शीर्षक', '\uFE0F-settings', '①-准备-工作', 'a--b', 'cafe\u0301', '\uFE0F']);   // (GitHub's, but for the ①)
    for (const [link, line] of [['%E0%A4%B9%E0%A4%BF%E0%A4%A8%E0%A5%8D%E0%A4%A6%E0%A5%80-%E0%A4%B6%E0%A5%80%E0%A4%B0%E0%A5%8D%E0%A4%B7%E0%A4%95', 2], ['%EF%B8%8F-settings', 3], ['-settings', 3], ['settings', 3], ['-准备-工作', 4], ['a-b', 5], ['cafe', 6], ['X', 1], ['y', undefined], ['--', undefined]] as const) {
      expect(resolveAnchor(items, link), link).toBe(line);
    }
    for (const [line, slug] of [['## max_tokens', 'max_tokens'], ['## `user_id`', 'user_id'], ['## The `<title>` tag', 'the-title-tag'], ['## 2 * 3', '2--3'], ['## `__init__`', '__init__']]) {
      expect(slugify(headingText(line))).toBe(slug);
    }
  });

  it('random ones, as they are drawn', () => {
    let seed = 7;
    const r = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const bits = ['a', 'b_c', '_', '__', '*', '**', '`', '``', '<b>', '</b>', '<title>', '<x', '>', ' ', ' ', '[', '](u)', '\\', '&amp;', '&', '~~', '~', '!', '字', '1', '<path>', '#', '(', ')', '"'];
    for (let i = 0; i < 4000; i++) {
      const s = 'H ' + Array.from({ length: 1 + r(12) }, () => bits[r(bits.length)]).join('') + ' e';
      expect(headingText(`# ${s}`), s).toBe(drawn(`# ${s}`));
    }
  });
});
