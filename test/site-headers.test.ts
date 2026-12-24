// CONTRACT §12.15: the browser may keep the site's own files for a year, and nothing that is answered under another name.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Plugin } from 'vite';
import { MAX_RULES, siteHeaders } from '../scripts/site-headers';
import config from '../vite.config';

const file = (name: string, size = 10_000): { name: string; size: number } => ({ name, size });
const paths = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('/'));

describe('siteHeaders', () => {
  it('has a rule for each file under assets/, and none that also covers other names', () => {
    const text = siteHeaders([file('index.html'), file('load-guard.js'), file('assets/index-AAAAAAAA.js', 9), file('assets/index-BBBBBBBB.css', 8), file('assets/render.worker-CCCCCCCC.js', 7)]);
    expect(paths(text)).toEqual(['/assets/index-AAAAAAAA.js', '/assets/index-BBBBBBBB.css', '/assets/render.worker-CCCCCCCC.js']);
    expect(text).not.toMatch(/^\/.*[*:]/m);
    expect(text.match(/^\tCache-Control: public, max-age=31536000, immutable$/gm)).toHaveLength(3);
  });

  it('keeps to the number of rules Cloudflare reads: the biggest files, without the font formats nobody asks for', () => {
    const many = Array.from({ length: 150 }, (_, i) => file(`assets/f${i}.js`, i));
    const text = siteHeaders([...many, file('assets/KaTeX.ttf', 9e9), file('assets/KaTeX.woff', 9e9), file('assets/KaTeX.woff2', 9e9)]);
    expect(paths(text)).toHaveLength(MAX_RULES);
    expect(paths(text).slice(0, 3)).toEqual(['/assets/KaTeX.woff2', '/assets/f149.js', '/assets/f148.js']);
  });
});

describe('the build', () => {
  it('writes _headers from its own files, and public/ has none that could take its place', () => {
    const plugin = (config.plugins as Plugin[]).find((p) => p.name === 'mdr:site-headers')!;
    const out: Array<{ type: string; fileName?: string; source?: unknown }> = [];
    const bundle = {
      a: { type: 'chunk', fileName: 'assets/index-AAAAAAAA.js', code: 'x' },
      b: { type: 'asset', fileName: 'assets/render.worker-CCCCCCCC.js', source: 'xyz' },
      c: { type: 'asset', fileName: 'index.html', source: '<!doctype html>' },
    };
    (plugin.generateBundle as unknown as (this: unknown, o: unknown, b: unknown) => void).call({ emitFile: (f: never) => out.push(f) }, {}, bundle);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: 'asset', fileName: '_headers' });
    expect(paths(String(out[0].source))).toEqual(['/assets/render.worker-CCCCCCCC.js', '/assets/index-AAAAAAAA.js']);
    expect(existsSync('public/_headers')).toBe(false);
  });
});
