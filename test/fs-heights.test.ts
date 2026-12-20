// test/fs-heights.test.ts — CONTRACT §12.3 "Estimates": estimateHeight takes the reading typography (TypeMetrics).
// The default metrics must give exactly the 0.2.1 estimates for every block kind (nothing changes for a reader who
// never touches the font size); other metrics scale headings / rules / code with the font size and prose-like blocks
// with the line height.
import { describe, expect, it } from 'vitest';
import { DEFAULT_METRICS, estimateHeight, type TypeMetrics } from '../src/preview/heights';
import { BlockKind } from '../src/shared/types';

/** The estimate of 0.2.1 (src/preview/heights.ts before §12), verbatim. */
function estimate021(kind: number, lines: number): number {
  let h: number;
  switch (kind) {
    case BlockKind.Heading: h = 48; break;
    case BlockKind.Hr: h = 32; break;
    case BlockKind.Code: h = 24 + 23 * lines; break;
    case BlockKind.Table: h = 36 * lines; break;
    default: h = 28 * lines;
  }
  return h < 28 ? 28 : h;
}

const KINDS = Object.values(BlockKind);

describe('estimateHeight and TypeMetrics (CONTRACT §12.3)', () => {
  it('DEFAULT_METRICS is 16 px type on a 28 px line (the token defaults) and cannot be changed', () => {
    expect(DEFAULT_METRICS).toEqual({ em: 16, line: 28 });
    expect(Object.isFrozen(DEFAULT_METRICS)).toBe(true);
  });

  it('the default metrics give exactly the 0.2.1 estimates, for every kind and line count', () => {
    expect(KINDS.length).toBe(9);
    for (const kind of KINDS) {
      for (let n = 0; n <= 60; n++) {
        const want = estimate021(kind, n);
        expect(estimateHeight(kind, n), `kind ${kind} × ${n}`).toBe(want);
        expect(estimateHeight(kind, n, DEFAULT_METRICS), `kind ${kind} × ${n}`).toBe(want);
        expect(estimateHeight(kind, n, { em: 16, line: 28 }), `kind ${kind} × ${n}`).toBe(want);
      }
    }
    // the table of SPEC §5.3, as test/preview.heights.test.ts pins it
    expect(estimateHeight(BlockKind.Heading, 1)).toBe(48);
    expect(estimateHeight(BlockKind.Code, 10)).toBe(254);
    expect(estimateHeight(BlockKind.Prose, 0)).toBe(28);
  });

  it('a larger font: headings, rules and code scale with the size; prose, lists, quotes and tables with the line', () => {
    const m: TypeMetrics = { em: 20, line: 35 };   // 20 px × 1.75
    expect(estimateHeight(BlockKind.Heading, 1, m)).toBe(60);
    expect(estimateHeight(BlockKind.Heading, 3, m)).toBe(60);        // one heading line whatever its source lines
    expect(estimateHeight(BlockKind.Hr, 1, m)).toBe(40);
    expect(estimateHeight(BlockKind.Code, 10, m)).toBe((24 + 230) * 1.25);
    expect(estimateHeight(BlockKind.Table, 3, m)).toBe(36 * 3 * 1.25);
    for (const k of [BlockKind.Prose, BlockKind.List, BlockKind.Quote, BlockKind.Html, BlockKind.Math]) {
      expect(estimateHeight(k, 3, m), `kind ${k}`).toBe(105);
    }
  });

  it('the line height alone moves prose-like blocks and tables, not headings, rules or code', () => {
    const m: TypeMetrics = { em: 16, line: 32 };   // 16 px × 2 (宽松)
    expect(estimateHeight(BlockKind.Prose, 3, m)).toBe(96);
    expect(estimateHeight(BlockKind.Table, 7, m)).toBeCloseTo(36 * 7 * 32 / 28, 10);
    expect(estimateHeight(BlockKind.Heading, 1, m)).toBe(48);
    expect(estimateHeight(BlockKind.Hr, 1, m)).toBe(32);
    expect(estimateHeight(BlockKind.Code, 4, m)).toBe(24 + 92);
  });

  it('the floor is one line of the current line height', () => {
    const small: TypeMetrics = { em: 12, line: 24 };   // 12 px × 2
    expect(estimateHeight(BlockKind.Prose, 0, small)).toBe(24);
    expect(estimateHeight(BlockKind.Code, 0, small)).toBe(24);           // 24 × 0.75 = 18 < one line
    expect(estimateHeight(BlockKind.Hr, 1, small)).toBe(24);
    expect(estimateHeight(BlockKind.Heading, 1, small)).toBe(36);
    const big: TypeMetrics = { em: 32, line: 48 };     // 32 px × 1.5
    expect(estimateHeight(BlockKind.Prose, 0, big)).toBe(48);
    expect(estimateHeight(BlockKind.Hr, 1, big)).toBe(64);
    expect(estimateHeight(BlockKind.Heading, 1, big)).toBe(96);
    expect(estimateHeight(BlockKind.Code, 2, big)).toBe((24 + 46) * 2);
  });

  it('every size and line height Settings offers gives positive, finite estimates that grow with the size', () => {
    for (const ratio of [1.5, 1.75, 2]) {
      let prev = 0;
      for (let em = 12; em <= 32; em++) {
        const m = { em, line: em * ratio };
        for (const kind of KINDS) {
          const h = estimateHeight(kind, 5, m);
          expect(Number.isFinite(h) && h >= m.line, `kind ${kind} at ${em}px × ${ratio}`).toBe(true);
        }
        const prose = estimateHeight(BlockKind.Prose, 5, m);
        expect(prose).toBeGreaterThan(prev);
        prev = prose;
      }
    }
  });
});
