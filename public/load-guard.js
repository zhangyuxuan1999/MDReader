// public/load-guard.js — what the page does when one of its own files does not arrive.
//
// While a new version of the site is being put out, old and new servers answer side by side for some seconds: the page can name a
// file that the server asked next does not have, or no longer has. The page then stayed blank, and up to 0.3.3 even after every
// reload, because the browser had been told to keep the wrong answer for a year. So: when a file index.html names fails to load,
// ask for all of them again past the browser's cache and load the page anew, a few times with growing pauses; if that does not
// help either, say so instead of showing nothing. A page in which something was typed or opened is never loaded anew by itself.
//
// A classic script and a file of its own for the reason theme-boot.js is one (the desktop shell's CSP). index.html loads it first,
// so that no failure is missed. It is done when the page has loaded: a file that fails later on is the app's to handle.
(function () {
  // The desktop app reads its files from its own package: they are always there.
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;

  var ASSETS = new URL('assets/', document.currentScript.src).href;
  var KEY = 'mdr.loadTries';                         // sessionStorage: "<number of tries> <time of the last>"
  var WAITS = [0, 1000, 2000, 4000, 8000, 15000];    // ms before each try: half a minute in all
  var FORGET_MS = 120000;                            // tries older than this belong to an earlier trouble
  var PATIENCE_MS = 30000;                           // no answer is waited for longer than this
  var SAY_MS = 2500;                                 // a blank page for longer than this needs a word
  var OPENED = Date.now();                           // (by the clock the tries are noted by: performance.timeOrigin has its own)
  var BEGUN = ['keydown', 'beforeinput', 'paste', 'pointerdown', 'drop'];
  var failed = false;
  var bare = false;                                  // it was the stylesheet
  var trying = false;                                // something is still going to happen by itself
  var timer = 0;                                     // ... and when
  var leftAt = -Infinity;                            // when the visitor last set out for another page
  var box = null;
  var once = false;                                  // where nothing can be noted: this page has had its try
  // Comes when every file has arrived or failed, but not when the loading was broken off: by Stop, or in Safari by leaving.
  var loaded = new Promise(function (done) { addEventListener('load', done); });

  /** Shared with the app, which looks after its preview's file the same way (src/app/workerClient.ts). Once it runs it adds
   *  `untouched()`: is there nothing typed or opened that would be lost (src/app/App.ts)? */
  var guard = window.mdrGuard = { nextTry: nextTry, reload: reload };

  function ours(url) {
    return typeof url === 'string' && url.indexOf(ASSETS) === 0;
  }

  /** The app runs and has its style, so nothing is missing after all: Safari asks again for a module whose preload has failed. */
  function whole() { return !!guard.untouched && !bare; }
  function busy() { return !!guard.untouched && !guard.untouched(); }

  /** Counts a try: ms to wait before the page is loaded anew, or -1 when it has been often enough. Where nothing can be noted, a
   *  page that is a reloaded one already may not try again. Page and app have one count, so nothing goes round and round. */
  function nextTry() {
    try {
      var m = /^(\d+) (\d+)$/.exec(sessionStorage.getItem(KEY) || '');
      // Up to the start of this page: however long a file takes to fail, or the page stands there, it is the same trouble.
      var n = m && !(OPENED - m[2] >= FORGET_MS) ? +m[1] : 0;
      if (n >= WAITS.length) return -1;
      sessionStorage.setItem(KEY, (n + 1) + ' ' + Date.now());
      return WAITS[n];
    } catch (e) {
      var nav = performance.getEntriesByType('navigation')[0];
      if (once || !nav || nav.type === 'reload') return -1;
      once = true;
      return 0;
    }
  }

  /** Loads the page anew; `stay` is called if this one stays after all. Until the new page is here the old one still takes what is
   *  typed and opened, and nobody asks about that any more (`beforeunload` is over). So where the app runs, whatever a visitor
   *  begins now keeps this page; and so does half a minute without an answer (no line, or Stop). */
  function reload(stay) {
    var left = leftAt + PATIENCE_MS - Date.now();
    if (left > 0) { setTimeout(stay, left); return; }   // on the way to another page: they are not fetched back
    var over = setTimeout(keep, PATIENCE_MS);
    function begun() { if (guard.untouched) keep(); }
    function keep() {
      clearTimeout(over);
      BEGUN.forEach(function (e) { removeEventListener(e, begun, true); });
      window.stop();
      leftAt = -Infinity;                            // (it was this page's own reload)
      stay();
    }
    BEGUN.forEach(function (e) { addEventListener(e, begun, true); });
    location.reload();
  }

  /** Every file index.html names, past the browser's cache (the new answer takes the place of the one it kept); then the page. */
  function loadAnew(byHand) {
    var all = byHand ? [] : [loaded];
    document.querySelectorAll('script[src], link[href]').forEach(function (el) {
      var url = el.src || el.href;
      if (ours(url)) all.push(fetch(url, { cache: 'reload' }).then(function (r) { return r.blob(); }).catch(function () {}));
    });
    var late = new Promise(function (done) { setTimeout(done, PATIENCE_MS); });
    Promise.race([Promise.all(all), late]).then(function () {
      if (byHand) { location.reload(); return; }     // (the app asks first if there is something to save)
      if (!whole() && !busy()) { reload(tryAgain); return; }
      failed = !whole();
      trying = false;
      say();
    });
  }

  /** The next try, or the last word when it has been often enough. */
  function tryAgain() {
    var wait = nextTry();
    trying = wait >= 0;
    if (trying) timer = setTimeout(loadAnew, wait);
    setTimeout(say, trying && wait < 2000 ? SAY_MS : 0);
  }

  /** What is the matter, what happens next, and a button that does it now. */
  function say() {
    if (whole()) {
      if (box) box.remove();
      box = null;
      return;
    }
    if (!box) {
      box = document.createElement('div');
      // In the middle of a blank page, but at the foot where only the style is missing: the editor comes a moment after the box.
      box.style.cssText = 'position:fixed;' + (bare ? 'bottom:24px' : 'top:28%') + ';left:0;right:0;margin:0 auto;'
        + 'box-sizing:border-box;width:max-content;max-width:min(400px,calc(100vw - 48px));padding:20px 24px;'
        + 'border:1px solid GrayText;border-radius:12px;z-index:2147483647;'
        + 'font:15px/1.6 system-ui,sans-serif;text-align:center;color:CanvasText;background:Canvas';
      box.style.colorScheme = document.documentElement.dataset.theme || 'light dark';
      box.appendChild(document.createElement('span'));
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = '重新加载';
      button.style.cssText = 'display:block;margin:14px auto 0;padding:4px 16px;font:inherit';
      button.onclick = function () {
        button.disabled = true;
        box.firstChild.textContent = '正在重新加载…';
        setTimeout(function () { button.disabled = false; say(); }, 5000);   // still here: no line, stopped, or asked and stayed
        try { sessionStorage.removeItem(KEY); } catch (e) { /* nothing was noted */ }
        loadAnew(true);
      };
      box.appendChild(button);
      (document.body || document.documentElement).appendChild(box);
    }
    box.setAttribute('role', trying ? 'status' : 'alert');
    box.firstChild.textContent = '网页没有加载完整。可能刚好在更新，也可能是网络不稳定。'
      + (trying ? '正在自动重试…' : busy() ? '请保存后重新加载。' : '请稍后再试。');
  }

  function missing() {
    if (failed || whole()) return;                   // (a running app has preloads of its own)
    failed = true;
    // What a page notes that Chrome prepares before it is opened is gone when it is loaded anew: its tries cannot be counted.
    if (document.prerendering) document.addEventListener('prerenderingchange', tryAgain, { once: true });
    else tryAgain();
  }

  function onError(ev) {
    var el = ev.target;
    if ((el.tagName !== 'SCRIPT' && el.tagName !== 'LINK') || !ours(el.src || el.href)) return;
    if (el.rel === 'stylesheet') bare = true;
    missing();
  }

  /** A stylesheet that is answered with a page counts as loaded in Chrome, only there is nothing in it. */
  function onLoad(ev) {
    var el = ev.target;
    if (el.tagName !== 'LINK' || el.rel !== 'stylesheet' || !ours(el.href) || !el.sheet || el.sheet.cssRules.length) return;
    bare = true;
    missing();
  }

  /** Back from another page, and this one is as it was left. */
  function onBack(ev) {
    if (!ev.persisted) return;
    leftAt = -Infinity;
    if (!failed) return;
    clearTimeout(timer);
    trying = true;
    say();
    loadAnew();
  }

  // Capture: neither event bubbles, and `load` does not reach the window at all.
  addEventListener('error', onError, true);
  document.addEventListener('load', onLoad, true);
  addEventListener('beforeunload', function () { leftAt = Date.now(); });
  addEventListener('pageshow', onBack);
  addEventListener('load', function () {
    removeEventListener('error', onError, true);
    document.removeEventListener('load', onLoad, true);
  });
})();
