// src/preview/sanitize.ts — the single DOMPurify configuration for mounted block HTML (SPEC §5.5).
import DOMPurify, { type Config } from 'dompurify';
import { nearestSlug, slugify } from '../shared/slug';

/** URLs with a scheme (http:, mailto:, …) or protocol-relative ones open in a new tab. */
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const BASE: Config = {
  USE_PROFILES: { html: true, mathMl: true, svg: true },
  // DOMPurify's MathML profile omits <semantics>/<annotation>, which are exactly the wrapper KaTeX puts
  // its MathML in: stripping them keeps the annotation's TeX **text** as a stray text node directly under
  // <math>, so the block's textContent (copy, select, find, screen readers) carried every formula's source
  // outside the clipped .katex-mathml box. Both tags are inert containers — <annotation> holds text and its
  // children are still sanitized against the allowlist — so allowing them restores KaTeX's own output.
  ADD_TAGS: ['semantics', 'annotation'],
  ADD_ATTR: ['data-l', 'data-lang', 'target', 'encoding'],
  FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['onerror', 'onload'],
};
const CONFIG: Config & { RETURN_DOM_FRAGMENT: true } = { ...BASE, RETURN_DOM_FRAGMENT: true };
/** For the exported file. SANITIZE_DOM takes away an id that is also a property of `document` or of a form, so that no script
 *  reads the element for it: `## Links`, `## Scripts`, `## Title`. That file has no script, but links to its headings. */
const STRING_CONFIG: Config & { RETURN_DOM_FRAGMENT: false; RETURN_DOM: false } = { ...BASE, RETURN_DOM_FRAGMENT: false, RETURN_DOM: false, SANITIZE_DOM: false };

/** Attribute names the app's own code gives meaning to inside a block (the serializer's placeholders, the edit
 *  session's markers): the worker emits none of them, so any that arrive came from the document (CONTRACT §11,
 *  U10 d). The wrapper's `data-mdr-x` is set by createPreview outside the sanitized fragment. */
const RESERVED_ATTR = /^data-(?:md|md-block|mdr-.*)$/is;
DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
  if (RESERVED_ATTR.test(data.attrName)) data.keepAttr = false;
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    const href = node.getAttribute('href');
    if (href && EXTERNAL_RE.test(href)) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  } else if (node.tagName === 'INPUT' && (node.getAttribute('type') || '').toLowerCase() !== 'checkbox') {
    node.remove();
  }
});

/** Sanitizes worker-rendered HTML into a fragment ready for `replaceChildren`. For HTML that DOMPurify cannot parse into
 *  a body (a block that is `<!div>` alone, or starts with `<frameset>`) it returns null, which `replaceChildren` would
 *  show as the word "null" (J23): such a block shows nothing. */
export function sanitizeToFragment(html: string): DocumentFragment {
  return (DOMPurify.sanitize(html, CONFIG) as DocumentFragment | null) ?? document.createDocumentFragment();
}

/** Two things that a reader would miss text for are taken out of DOMPurify's own (inert) tree before it looks at anything
 *  in it (CONTRACT §12.14 (g), (n)).
 *
 *  A comment or a processing instruction (`<!-- … -->`, `<?php … ?>`) shows nothing, and DOMPurify takes both out. But it
 *  judges an element before what is in it, and two of its tests go wrong on them:
 *  - an element without child elements goes as a whole when both its text and its markup hold `<` and a letter, `/` or
 *    `!`; the comment is enough for the markup, so `Vec&lt;T&gt; <!-- note --> …` lost its paragraph, up to 0.3.2;
 *  - Chromium names the node of `<?form …>` "form", and the test for clobbered forms throws on it (SAN).
 *
 *  A tag that HTML does not know (`<file>`) shows nothing, and DOMPurify leaves what is in it. But a name that SVG or MathML
 *  have (`<path>`, `<text>`, `Option<Symbol>`) it allows, there, and in HTML it takes such an element out with all that is in
 *  it: the rest of the paragraph, or all between `<text>` and `</text>`. */
function prepare(root: Node): void {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_PROCESSING_INSTRUCTION | NodeFilter.SHOW_ELEMENT);
  const out: ChildNode[] = [];
  while (walk.nextNode()) {
    const n = walk.currentNode as ChildNode;
    if (!(n instanceof Element) || n instanceof HTMLUnknownElement) out.push(n);   // (`n.nodeType` can be a field of a <form>)
  }
  // The outer one first: what an inner one holds is moved once. A copy of its list, since Chromium puts new nodes into a
  // <selectedcontent> at every change of the chosen <option>: `while (n.firstChild)` did not end.
  for (const n of out) {
    for (const child of [...n.childNodes]) n.before(child);
    n.remove();
  }
}
function prepared<T>(sanitize: (html: string) => T, html: string, also?: (root: Element) => void): T {
  let root = true;   // the first node DOMPurify visits holds all others, but for the content of templates
  const first = (node: Node): void => { if (root) { root = false; prepare(node); also?.(node as Element); } };
  DOMPurify.addHook('beforeSanitizeElements', first);
  DOMPurify.addHook('beforeSanitizeShadowDOM', prepare);
  try {
    return sanitize(html);
  } finally {
    DOMPurify.removeHook('beforeSanitizeElements', first);
    DOMPurify.removeHook('beforeSanitizeShadowDOM', prepare);
  }
}

/** What the preview mounts. fidelity.ts keeps `sanitizeToFragment`: rule T refuses to edit a block with a comment, an
 *  instruction or such a name, as an edit would write the source back without it. */
export function sanitizeForView(html: string): DocumentFragment {
  return prepared(sanitizeToFragment, html);
}

/** In the exported file a link finds only what is named exactly so, but in the preview also the heading that it means
 *  (nearestSlug): it gets the id of that one (CONTRACT §12.14 (o)). */
function pointLinks(root: Element): void {
  const attr = (e: Element, name: string): string => Element.prototype.getAttribute.call(e, name) ?? '';   // (a <form>'s fields can hide it)
  const names = new Set([...root.querySelectorAll('[id]')].map((e) => attr(e, 'id')));
  for (const a of root.querySelectorAll('a[name]')) names.add(attr(a, 'name'));
  const slugs = [...root.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')].map((h) => h.id);
  const nearest = nearestSlug(slugs);
  for (const a of root.querySelectorAll('a[href^="#"]')) {
    const link = attr(a, 'href').slice(1);
    let name = link;
    try { name = decodeURIComponent(link); } catch { /* as it is */ }
    if (/^(?:top)?$/i.test(name) || names.has(link) || names.has(name)) continue;
    const i = nearest(slugify(name));
    if (i >= 0) a.setAttribute('href', `#${slugs[i]}`);
  }
}

/** Same configuration but for the ids, string in / string out — for the standalone HTML export (CONTRACT §6). `whole`: this
 *  is a document, not a piece of one, so its links can be compared with its headings. */
export function sanitizeHtmlString(html: string, whole = false): string {
  return prepared((h) => DOMPurify.sanitize(h, STRING_CONFIG), html, whole ? pointLinks : undefined);
}
