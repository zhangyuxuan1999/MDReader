// scripts/site-headers.ts — the text of dist/_headers: the response headers of the deployed page (Cloudflare Workers static
// assets). The build writes it (vite.config.ts), because it depends on which files there are.
//
// The files under /assets/ are named by their content hash and never change, so a browser may keep them for a year. But the site
// answers for a file it does NOT have with index.html (wrangler.toml, not_found_handling), and while a new version is being put
// out, old and new servers answer side by side for some seconds. Up to 0.3.3 one rule covered all of /assets/*: the wrong answer
// was to be kept for a year as well, and whoever opened the page in those seconds had a blank page from then on, however often
// they reloaded it. So every file that is there gets a rule of its own, and any other name gets none: such an answer has
// Cloudflare's default (public, max-age=0, must-revalidate), and the next visit asks again.

/** Cloudflare reads 100 rules of a _headers file and skips the rest. */
export const MAX_RULES = 100;

const HEAD = `# Written by the build (scripts/site-headers.ts); do not edit.
# One rule per file, never /assets/*: a name that is not there must not be kept by the browser.
`;

/** A rule for each file under assets/, the biggest first; what is over the limit is only asked about again on each use. Without
 *  the .ttf and .woff copies of the formula fonts: every browser that can run the page takes the .woff2 ones. */
export function siteHeaders(files: ReadonlyArray<{ name: string; size: number }>): string {
  const kept = files
    .filter((f) => f.name.startsWith('assets/') && !/\.(?:ttf|woff)$/.test(f.name))
    .sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : 1))
    .slice(0, MAX_RULES);
  return HEAD + kept.map((f) => `/${f.name}\n\tCache-Control: public, max-age=31536000, immutable\n`).join('');
}
