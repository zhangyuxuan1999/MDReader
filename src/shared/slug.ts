// src/shared/slug.ts — the ONE heading-slug rule, shared by the worker (which mints the slugs stored in
// OutlineEntry.slug and in the exported HTML ids) and the preview (which normalises a `#fragment` before
// looking it up). resolveAnchor depends on the two being byte-identical, so there must be exactly one
// implementation: lower-case, whitespace runs to '-', everything but letters/marks/digits/'_'/'-' dropped. (Marks, as
// GitHub does: the vowels of Hindi or Thai, an accent of its own, and the U+FE0F of many emoji. CONTRACT §12.14 (o).)
// The leading/trailing trim is a no-op for the worker (headingText already trims) and matters only for a
// hand-written fragment such as `#%20foo`.
export function slugify(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{M}\p{N}_-]/gu, '');
}

const withoutMarks = (slug: string): string => slug.replace(/\p{M}/gu, '');
const lettersOnly = (slug: string): string => slug.replace(/[^\p{L}\p{Nd}]/gu, '');

/** Finds the heading that a link means which is not written exactly like one: its index in `slugs`, or -1. The first whose
 *  slug differs from it in marks only (nobody types the U+FE0F of an emoji); else the first that begins with it; else the
 *  first with the same letters and digits, since other programs make anchors with fewer hyphens, or without `①`. */
export function nearestSlug(slugs: readonly string[]): (slug: string) => number {
  const unmarked = slugs.map(withoutMarks);
  const letters = slugs.map(lettersOnly);
  return (slug) => {
    if (!slug) return -1;
    let i = slugs.indexOf(slug);
    if (i < 0 && withoutMarks(slug)) i = unmarked.indexOf(withoutMarks(slug));
    if (i < 0) i = slugs.findIndex((s) => s.startsWith(`${slug}-`));
    if (i < 0 && lettersOnly(slug)) i = letters.indexOf(lettersOnly(slug));
    return i;
  };
}
