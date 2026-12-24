// src/editor/cmTheme.ts — CodeMirror theme built from the --mdr-* design tokens (tokens.css, E4).
// One spec serves both light and dark because the tokens flip; the `dark` flag only switches
// CodeMirror's own defaults (.cm-dark) so the Compartment can toggle it.
import { EditorView } from '@codemirror/view';
import { HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import type { Extension } from '@codemirror/state';
import { CODE_COLOURS } from './codeColours';

/** All code, as in the preview. */
const codeFont = { fontFamily: 'var(--mdr-content-font-mono)', fontSize: '0.92em' };
/** Inline code, and the code of a fence without a language or with a name that is new to the editor (codeColours.ts). */
const code = {
  ...codeFont,
  color: 'var(--mdr-code-fg)',
  backgroundColor: 'var(--mdr-code-bg)',
  borderRadius: '3px',
};

const spec = {
  '&': { backgroundColor: 'var(--mdr-bg)', color: 'var(--mdr-fg)' },
  // Reading typography (CONTRACT §12.1): the editor text is the preview size minus 1px (15px by default);
  // the line numbers inherit its size and line height so they stay row-aligned, but not its family (below).
  '.cm-scroller': {
    fontFamily: 'var(--mdr-content-font)',
    fontSize: 'calc(var(--mdr-content-font-size) - 1px)',
    lineHeight: 'var(--mdr-content-line-height)',
  },
  '.cm-content': { caretColor: 'var(--mdr-fg)', padding: '12px 0' },
  '.cm-line': { padding: '0 16px 0 8px' },
  '.cm-gutters': {
    backgroundColor: 'var(--mdr-bg)',
    color: 'var(--mdr-fg-muted)',
    borderRight: '1px solid var(--mdr-border)',
  },
  // The UI family: the 宋体 / 楷体 stacks start with Georgia, whose old-style figures made the numbers bob up and down
  // from row to row. At the defaults the content font is this same family, so nothing changes there.
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 12px', minWidth: '36px', fontFamily: 'var(--mdr-font-sans)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--mdr-active-line)', color: 'var(--mdr-fg)' },
  '.cm-activeLine': { backgroundColor: 'var(--mdr-active-line)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--mdr-fg)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--mdr-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--mdr-selection)' },
  '.cm-searchMatch .cm-selectionMatch': { backgroundColor: 'transparent' },
  '.cm-searchMatch': { backgroundColor: 'var(--mdr-selection)', outline: '1px solid var(--mdr-accent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--mdr-accent)', color: 'var(--mdr-accent-fg)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--mdr-selection)',
    outline: '1px solid var(--mdr-border)',
  },
  '.cm-nonmatchingBracket': { color: 'var(--mdr-danger)' },
  '.cm-panels': { backgroundColor: 'var(--mdr-bg-elevated)', color: 'var(--mdr-fg)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--mdr-border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--mdr-border)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--mdr-bg-elevated)',
    color: 'var(--mdr-fg)',
    border: '1px solid var(--mdr-border)',
    boxShadow: 'var(--mdr-shadow)',
  },
  // Code in a fence with a language (codeColours.ts), in the preview's colours (styles/hljs.css).
  ...Object.fromEntries(CODE_COLOURS.map((c) => [`.cm-hl-${c}`, { color: `var(--hl-${c})` }])),
  '.cm-hl-comment': { color: 'var(--hl-comment)', fontStyle: 'italic' },
  '.cm-hl-plain': { ...codeFont, color: 'var(--mdr-code-fg)' },
  '.cm-hl-code': code,
  // They are the innermost spans, so the found text and a bracket without its partner need their colours (above) again.
  '.cm-searchMatch-selected [class*="cm-hl-"]': { color: 'var(--mdr-accent-fg)', backgroundColor: 'transparent' },
  '.cm-nonmatchingBracket [class*="cm-hl-"]': { color: 'var(--mdr-danger)' },
};

const light = EditorView.theme(spec, { dark: false });
const dark = EditorView.theme(spec, { dark: true });

/** Theme extension for the given mode; used as the content of the theme Compartment. */
export function cmTheme(isDark: boolean): Extension {
  return isDark ? dark : light;
}

/** The look of the Markdown itself; the code of a fence with a language gets its colours from codeColours.ts. */
export const mdHighlightStyle = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '700', fontSize: '1.5em' },
  { tag: t.heading2, fontWeight: '700', fontSize: '1.3em' },
  { tag: t.heading3, fontWeight: '700', fontSize: '1.15em' },
  { tag: [t.heading4, t.heading5, t.heading6, t.heading], fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--mdr-link)', textDecoration: 'underline' },
  { tag: t.url, color: 'var(--mdr-link)' },
  { tag: t.monospace, ...code },
  { tag: t.quote, color: 'var(--mdr-fg-muted)' },
  { tag: t.contentSeparator, color: 'var(--mdr-fg-muted)' },
  { tag: t.labelName, color: 'var(--mdr-fg-muted)' },
  { tag: t.processingInstruction, color: 'var(--mdr-accent)' },
]);
