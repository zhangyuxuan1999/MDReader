// src/app/workerClient.ts — main-thread side of the render worker (SPEC §8 "WorkerClient").
// Throttles `viewport` (≤ 1 / 100 ms, last wins), coalesces `need` per animation frame, tracks
// exportHtml requests, and restarts the worker on crash / fatal error / 10 s structure silence
// (RATE limited to ≤ 3 per rolling minute: the client reports a fatal onError and stops spawning while
// the window is full, but schedules one retry for the moment it drains — never a permanent give-up).
// A restart replays init, setDoc
// (from onRestart), the accumulated setOptions and the draft enable state so the new worker behaves
// exactly like the one it replaces. A worker whose own file does not arrive is not a crash: `notLoaded`.
import {
  DEFAULT_RENDER_OPTIONS,
  type CreateWorkerClient,
  type FromWorker,
  type Line,
  type RenderOptions,
  type TextChange,
  type ToWorker,
} from '../shared/types';
import { isFromWorker } from '../shared/protocol';
import { T } from '../shared/i18n';
import workerUrl from '../worker/render.worker.ts?worker&url';
import { loadGuard, NOT_LOADED } from './loadGuard';

export const VIEWPORT_THROTTLE_MS = 100;
export const SILENCE_MS = 10_000;
export const MAX_RESTARTS = 3;
export const RESTART_WINDOW_MS = 60_000;
/** A worker killed by the OS fires no `error` event. While a `need`/`viewport` request is unanswered
 *  the client pings after this long and restarts if the ping is not answered either (SILENCE_MS total).
 *  The ping is a repeated `init` (the worker answers it with `ready` and keeps its cache), so a worker
 *  that is merely quiet — an unknown id, a viewport with nothing left to do — is never restarted. */
export const PING_AFTER_MS = 8_000;
export const PING_WAIT_MS = SILENCE_MS - PING_AFTER_MS;
/** Pauses before the worker's file is asked for again when it did not arrive; after these, once every RESTART_WINDOW_MS. */
export const LOAD_WAITS: readonly number[] = [0, 1000, 2000, 4000, 8000, 15_000];
/** When it is said that the preview did not load. By the clock, a little after the last of these tries has begun: on a line that hangs
 *  one try takes up to two minutes. */
export const SAY_AFTER_MS = 35_000;

interface PendingExport { resolve(html: string): void; reject(err: Error): void }

/** What the site answers for `url` just now; null: nothing. It answers for a file it does not have with its page (`html`). */
async function answer(url: string, cache: RequestCache): Promise<{ html: boolean; text: string } | null> {
  try {
    const r = await fetch(url, { cache, signal: AbortSignal.timeout?.(RESTART_WINDOW_MS) });
    const text = await r.text();
    return r.ok ? { html: (r.headers.get('content-type') ?? '').includes('html'), text } : null;
  } catch {
    return null;
  }
}

/** Does the site have another version of the page by now, one that starts with another script than this one? */
async function outdated(): Promise<boolean> {
  // (the app's own script, by its address: an extension may have put a module of its own before it)
  const src = document.querySelector('script[type="module"][src^="./assets/"]')?.getAttribute('src');
  const page = src ? await answer(location.href, 'no-store') : null;
  return !!page?.html && page.text.includes('type="module"') && !page.text.includes(src!);
}

const raf: (fn: () => void) => number =
  typeof requestAnimationFrame === 'function' ? (fn) => requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16) as unknown as number;

export const createWorkerClient: CreateWorkerClient = (h, options = DEFAULT_RENDER_OPTIONS) => {
  let worker: Worker | null = null;
  let disposed = false;
  /** True while the rolling window is full: no worker is running and a retry is scheduled for the
   *  moment the oldest restart ages out. NOT a permanent latch — see `restart`. */
  let coolingDown = false;
  let retryTimer = 0;
  const restartTimes: number[] = [];
  /** Has the running worker said anything? One that has not, and fails without a message, never loaded. */
  let answered = false;
  let loadTries = 0;
  let told = false;

  let silenceTimer = 0;
  let vpPending: { firstLine: Line; lastLine: Line } | null = null;
  let vpTimer = 0;
  let vpSentAt = -Infinity;
  const needIds = new Set<number>();
  let needFrame = 0;
  let exportSeq = 0;
  let resyncPending = false;
  let resyncFrame = 0;
  const exports = new Map<number, PendingExport>();
  /** Session state replayed after a restart (the new worker starts from init defaults). */
  let optionOverrides: Partial<RenderOptions> | null = null;
  let draftEnabled = false;
  /** Last window the PREVIEW asked for — recorded when the request arrives, not when the throttle lets it
   *  out. A restarted worker is a fresh instance whose viewport defaults to {1,1}, and the preview only
   *  re-emits `viewport` when the window's first/last line changes, so without this replay the new worker
   *  auto-pushes nothing and every mounted block stays `.is-stale` until the user scrolls far enough.
   *  Recording it at flush time was the s07b race (findings-final): the newest window can still be sitting
   *  in the 100 ms throttle when the worker dies, `kill()` drops it, and the replay then re-armed the NEW
   *  worker with a window the user left seconds ago (observed: `viewport(1,84)` while both panes were at
   *  line 3000, so every edit at the cursor rendered outside the auto-push window). */
  let lastViewport: { firstLine: Line; lastLine: Line } | null = null;

  const post = (m: ToWorker): void => {
    worker?.postMessage(m);
  };

  const clearSilence = (): void => {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = 0;
  };
  const armSilence = (): void => {
    clearSilence();
    if (!worker) return; // none to wait for: the next one is given the document anyway
    // (one that has never said a word is still on its way, on a slow line: `notLoaded` waits longer for its file)
    silenceTimer = window.setTimeout(() => { if (answered) restart('no structure within 10 s'); else notLoaded(); }, SILENCE_MS);
  };

  // ---- request watchdog: a reader who only scrolls never sends setDoc/edit, so the structure-silence
  // timer above would never notice a worker that died without an error event. Any outgoing request
  // arms this watchdog; ANY incoming message disarms it (the worker is alive), so it only ever fires
  // for a worker that has gone completely silent while the preview is waiting for HTML.
  let waitingSince = 0;
  let watchTimer = 0;
  const clearWatch = (): void => {
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = 0;
    waitingSince = 0;
  };
  const afterPing = (): void => {
    watchTimer = 0;
    if (waitingSince === 0) return; // the ping (or anything else) came back: the worker is alive
    restart('renderer unresponsive: no reply to a render request within 10 s');
  };
  const onWatchDue = (): void => {
    watchTimer = 0;
    if (waitingSince === 0) return;
    // Ping with the *effective* options so the worker's markdown instance is unchanged by the probe.
    post({ type: 'init', options: { ...options, ...optionOverrides } });
    watchTimer = window.setTimeout(afterPing, PING_WAIT_MS);
  };
  const armWatch = (): void => {
    if (!worker || waitingSince !== 0 || watchTimer) return;
    waitingSince = Date.now();
    watchTimer = window.setTimeout(onWatchDue, PING_AFTER_MS);
  };

  const onMessage = (e: MessageEvent): void => {
    const m: unknown = e.data;
    if (!isFromWorker(m)) return;
    // Any message proves the worker is alive — including `ready` from the watchdog's own ping.
    clearWatch();
    answered = true;
    loadTries = 0;
    told = false;
    dispatch(m);
  };

  const dispatch = (m: FromWorker): void => {
    switch (m.type) {
      case 'ready':
        return;
      case 'structure':
        clearSilence();
        h.onStructure(m);
        return;
      // CONTRACT §7: after an edit flush the worker answers with a delta instead of a full structure.
      // It ends the same silence window — it is the reply to the `edit` that armed it.
      case 'structureDelta':
        clearSilence();
        h.onStructureDelta(m);
        return;
      case 'outline':
        h.onOutline(m.items);
        return;
      case 'html':
        h.onHtml(m);
        return;
      case 'idle':
        h.onIdle(m.version);
        return;
      case 'draftSaved':
        h.onDraftSaved(m.docId, m.version, m.at);
        return;
      case 'exportHtml': {
        const p = exports.get(m.requestId);
        exports.delete(m.requestId);
        p?.resolve(m.html);
        return;
      }
      case 'error':
        h.onError(m.message, m.fatal);
        if (m.fatal) restart(m.message);
        return;
    }
  };

  const rejectExports = (reason: string): void => {
    for (const p of exports.values()) p.reject(new Error(reason));
    exports.clear();
  };

  const kill = (): void => {
    clearSilence();
    clearWatch();
    if (vpTimer) clearTimeout(vpTimer);
    vpTimer = 0;
    vpPending = null;
    needIds.clear();
    needFrame = 0;
    // A restart answers with a full `structure` by itself, which is exactly what a resync asks for.
    resyncPending = false;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      worker = null;
    }
  };

  const spawn = (): void => {
    const w = new Worker(new URL(workerUrl, import.meta.url), { type: 'module' });
    answered = false;
    w.onmessage = onMessage;
    w.onerror = (ev) => {
      ev.preventDefault?.();
      if (answered || ev.message) restart(ev.message || 'worker error');
      else notLoaded();
    };
    worker = w;
    post({ type: 'init', options });
  };

  /** Starts a worker in the place of the one before: with its options, the current document, the window and the drafts. */
  const takeOver = (): void => {
    spawn();
    if (optionOverrides) post({ type: 'setOptions', options: optionOverrides });
    const d = h.onRestart();
    api.setDoc(d.docId, d.version, d.text);
    // Replay the window unthrottled, before anything else: setDoc reset the new worker's to {1,1}, and
    // the preview has no reason to repeat a window it already sent. `vpSentAt` moves with it so the next
    // genuine window change is throttled against this post rather than against the dead worker's.
    if (lastViewport) {
      post({ type: 'viewport', firstLine: lastViewport.firstLine, lastLine: lastViewport.lastLine });
      vpSentAt = Date.now();
    }
    if (draftEnabled) post({ type: 'draft', action: 'enable' });
  };

  /** The worker's own file did not arrive: a new version of the site is just being put out (public/load-guard.js looks after the
   *  files of index.html), or the network dropped it. Ask for it past the browser's cache, which may hold a wrong answer under
   *  its name, and start again. Not a crash: it neither counts against MAX_RESTARTS nor says 渲染器已重启. */
  const notLoaded = (): void => {
    if (disposed) return;
    const n = loadTries++;
    console.warn(`[workerClient] the render worker did not load (${n + 1})`);
    kill();
    rejectExports('renderer unavailable');
    if (n === 0) window.setTimeout(() => { if (loadTries && !disposed) tellNotLoaded(); }, SAY_AFTER_MS);
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => { retryTimer = 0; void loadAgain(); }, LOAD_WAITS[n] ?? RESTART_WINDOW_MS);
  };
  const loadAgain = async (): Promise<void> => {
    const there = await answer(new URL(workerUrl, import.meta.url).href, 'reload').then((r) => r !== null && !r.html);
    const old = !there && await outdated();
    if (disposed || worker) return;
    if (there) { takeOver(); return; }
    // An outdated page never gets its file again. Loading the new one costs nothing as long as nothing was typed or opened.
    const guard = loadGuard();
    const untouched = (): boolean => guard?.untouched?.() ?? true;
    const stay = (): void => {
      if (disposed) return;
      if (old) tellNotLoaded();
      notLoaded();
    };
    const wait = old && untouched() ? guard?.nextTry() ?? -1 : -1;
    if (!guard || wait < 0) { stay(); return; }
    retryTimer = window.setTimeout(() => { retryTimer = 0; if (untouched()) guard.reload(stay); else stay(); }, wait);
  };
  const tellNotLoaded = (): void => {
    if (!told) h.onError(NOT_LOADED, true);
    told = true;
  };

  const restart = (reason: string): void => {
    if (disposed) return;
    console.warn('[workerClient] restarting render worker:', reason);
    const now = Date.now();
    while (restartTimes.length && now - restartTimes[0] > RESTART_WINDOW_MS) restartTimes.shift();
    kill();
    rejectExports('renderer restarted');
    if (restartTimes.length >= MAX_RESTARTS) {
      // SPEC §8/§9 specify a RATE limit ("≤ 3 restarts per minute"), not a one-way latch: a crash loop
      // must stop hammering, but an app that is quiet for a minute has to be able to heal itself.
      // The oldest restart in the window ages out at restartTimes[0] + RESTART_WINDOW_MS; schedule the
      // next attempt for then instead of refusing forever.
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        restart('restart window reopened');
      }, Math.max(1, restartTimes[0] + RESTART_WINDOW_MS - now + 1));
      // One fatal notice per exhausted window, not one per refused attempt.
      if (!coolingDown) {
        coolingDown = true;
        h.onError(T.rendererFailed, true);
      }
      return;
    }
    coolingDown = false;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = 0;
    restartTimes.push(now);
    takeOver();
    h.onError(T.rendererRestarted, false);
  };

  const flushViewport = (): void => {
    vpTimer = 0;
    if (!vpPending) return;
    post({ type: 'viewport', firstLine: vpPending.firstLine, lastLine: vpPending.lastLine });
    vpPending = null;
    vpSentAt = Date.now();
    armWatch();
  };

  const flushNeed = (): void => {
    needFrame = 0;
    if (needIds.size === 0) return;
    post({ type: 'need', ids: Array.from(needIds) });
    needIds.clear();
    armWatch();
  };

  /** CONTRACT §8. The preview calls `resync()` when it cannot apply a `structureDelta`; the worker answers
   *  with a full `structure` for the current version. Coalesced per frame so a burst of rejected deltas
   *  costs one message, and armed with the request watchdog like any other outgoing request. */
  const flushResync = (): void => {
    resyncFrame = 0;
    if (!resyncPending) return;
    resyncPending = false;
    post({ type: 'resync' });
    armWatch();
  };

  const api = {
    setDoc(docId: string, version: number, text: string) {
      post({ type: 'setDoc', docId, version, text });
      armSilence();
    },
    edit(version: number, changes: TextChange[]) {
      post({ type: 'edit', version, changes });
      armSilence();
    },
    viewport(firstLine: Line, lastLine: Line) {
      vpPending = { firstLine, lastLine };
      lastViewport = vpPending;   // survives the throttle AND a restart that drops the pending message
      if (vpTimer) return;
      const wait = VIEWPORT_THROTTLE_MS - (Date.now() - vpSentAt);
      if (wait <= 0) flushViewport();
      else vpTimer = window.setTimeout(flushViewport, wait);
    },
    need(ids: number[]) {
      for (const id of ids) needIds.add(id);
      if (!needFrame && needIds.size > 0) needFrame = raf(flushNeed);
    },
    setOptions(o: Partial<RenderOptions>) {
      optionOverrides = { ...optionOverrides, ...o };
      post({ type: 'setOptions', options: o });
    },
    draft(action: 'enable' | 'disable' | 'clear' | 'flush') {
      if (action === 'enable') draftEnabled = true;
      else if (action === 'disable') draftEnabled = false;
      post({ type: 'draft', action });
    },
    exportHtml() {
      if (!worker) return Promise.reject(new Error('renderer unavailable'));
      const requestId = ++exportSeq;
      return new Promise<string>((resolve, reject) => {
        exports.set(requestId, { resolve, reject });
        // 'html' output (CONTRACT §6): a standalone export must never show a formula twice offline.
        post({ type: 'exportHtml', requestId, mathOutput: 'html' });
      });
    },
    resync() {
      resyncPending = true;
      if (!resyncFrame) resyncFrame = raf(flushResync);
    },
    dispose() {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = 0;
      kill();
      rejectExports('disposed');
    },
  };

  spawn();
  return api;
};
