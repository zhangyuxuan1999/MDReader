// src/app/loadGuard.ts — the app's side of public/load-guard.js (CONTRACT §12.15): the page is loaded anew when a file of it did not
// arrive, but never when something was typed or opened.

/** Said once when the preview's file does not come, and there until it does. */
export const NOT_LOADED = '预览没有加载出来。请保存后刷新页面，或重启应用';

/** What public/load-guard.js offers the app; there is none in the desktop app. */
export interface LoadGuard {
  /** ms to wait before this page may be loaded anew, -1: it has been often enough. */
  nextTry(): number;
  /** Loads the page anew; `stay` is called if it stays after all (something was begun, or nothing came of it). */
  reload(stay: () => void): void;
  /** Set by App once it runs: is there nothing typed or opened that would be lost? */
  untouched?: () => boolean;
}

export const loadGuard = (): LoadGuard | undefined => (window as Window & { mdrGuard?: LoadGuard }).mdrGuard;
