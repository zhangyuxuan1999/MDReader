// src/preview/relayout.ts — the one door through which App tells a preview that the reading typography is about to
// change (CONTRACT §12.3). A side table instead of a PreviewApi member: PreviewApi is frozen, and eight full-App test
// files factory-mock createPreview.ts and scrollSync.ts, so App must never need a new export of those modules (a
// missing export of a mocked module throws). This module is never mocked, and a preview that never registered — a
// mock — simply ignores the request.
import type { PreviewApi } from '../shared/types';

const relayouts = new WeakMap<PreviewApi, () => void>();

/** createPreview registers its request function under the API object it returns; the returned function removes it
 *  again (preview.dispose). */
export function registerPreviewRelayout(preview: PreviewApi, request: () => void): () => void {
  relayouts.set(preview, request);
  return () => {
    if (relayouts.get(preview) === request) relayouts.delete(preview);
  };
}

/**
 * Call in the same task as the typography write (`--mdr-content-*` on documentElement), BEFORE the write: the preview
 * captures its reading position from the old layout now and relays out in the next animation frame (a burst of calls
 * coalesces into one pass). Never relays out synchronously, so a key handler can call it. While the pane is hidden it
 * only notes that a relayout is due when the pane is shown. No-op for a preview that is unknown or disposed.
 */
export function requestPreviewRelayout(preview: PreviewApi): void {
  relayouts.get(preview)?.();
}
