// bench/verify/fs-stack.mjs — CONTRACT §12.7 (fix round 4c): CodeMirror's own layers stay below the overlay and the
// app's menus. 查找 (⌘F, at the top of the editor) and 跳转到行 (⌘⌥G, at its bottom) are CodeMirror panels: .cm-panels,
// sticky, z-index 300 in @codemirror/view's base theme. Until fix round 4c .cm-editor formed no stacking context, so an
// open panel was drawn above the whole .mdr-overlay (z-index 100), the recent-files menu (50), the drag-over veil (60)
// and the narrow window's TOC drawer (70), and took their clicks. On the live dev page in Chromium:
//   1. hit order: with either panel open, in 编辑 and 分栏, elementFromPoint at a 3×3 grid inside the overlap of the
//      panel and each of: the palette (its dimmed root; its box in a 420 px tall window), 设置 (its 编辑 and its 分栏
//      placement, at 1400×900 and 1000×600), a question (a dirty drop), a toast (a refused drop), the recent-files menu,
//      the drag-over veil, the narrow window's TOC drawer; and every toolbar tooltip (查找, TOC open and closed). The
//      tooltip and the veil take no pointer events: the check lifts that while it hit-tests (hit testing follows the
//      paint order). Every point must hit the overlay or menu, none the panel. Pairs that do not overlap at these sizes
//      are printed as INFO (not counted); the pairs that must overlap are listed (a setup check).
//   2. the real mouse, page.mouse.click at a point where the control and the 查找 panel overlap (the pointerdown's
//      target is recorded): 设置's title row (编辑 and 分栏 placement) and its first control (跟随系统, from 深色); a
//      palette item (显示/隐藏目录); a question's 取消 and 丢弃 (960×320); the recent-files menu's first item (打开…: the
//      file picker is asked for — stubbed, it answers "cancelled"); a TOC entry in the narrow drawer (编辑 and 分栏: the
//      editor's caret goes to that heading). Each click reaches its control; the find field takes neither the focus
//      nor, where the focus stays in the overlay, the typed text. While a question is up, letters do not reach the find
//      field, and a click on the find field, on 全部替换 or on the 跳转到行 field lands on the question's backdrop, which
//      does nothing (CONTRACT §12.7, since the outside-press round: the question stays up with the focus on its 取消):
//      no mousedown or click reaches the panel and the document is not changed; Escape then answers 取消 and the focus
//      is back in the editor, where it was before the question (fix round 4d; until then Chromium focused what lay under
//      the pointer once the backdrop was gone: the find field, or body over 全部替换).
//   3. 设置 centred in a 640×420 window, the 行高 segment focused from the keyboard and a toast over it: the toast is
//      drawn above the segment (the panel is a stacking context of its own), and the segment's focus ring is still
//      drawn above its neighbour.
//   4. nothing else moves: the editor pane's pixels (light and dark, 编辑 and 分栏; 查找 closed / open, 跳转到行 open;
//      a selection and the caret line, then a peer line) are byte-identical with the editor's isolation switched off by
//      an injected rule, and the 查找 panel stays where it is while the text scrolls under it.
//   5. fix round 4d, a click on a question's backdrop, outside its box (CONTRACT §12.7): the dirty load question (a drop)
//      is answered once with Escape and once, in the same state, with page.mouse.click at a point of the backdrop over
//      some element: 查找's field and 下一个 (the keyboard in the editor), the editor's text (the keyboard in the find
//      field), the palette's list and input, 设置's 跟随系统 (from 深色), 正文字体, 默认字号, 完成, title and own backdrop,
//      and with neither open the editor's text, the preview's text, a toolbar button, a TOC entry, a toast's × and its
//      text; with nothing focused (body) a toolbar button, a TOC entry, the editor's text and the preview's text (分栏,
//      1400×900). The point must be outside the box with the backdrop on top there. Since the outside-press round the
//      click does nothing (CONTRACT §12.7): the question stays up with the focus on its 取消 and nothing changes; Escape
//      then answers 取消 (the document and its title as they were), and the focus ends where Escape alone leaves it: on
//      the element focused before the question. Nothing else changes: the editor's selection, the find field, the
//      palette's input, the theme, the TOC, the toasts, both panes' scroll positions; no command runs. The key typed next
//      lands where it lands after Escape alone: a letter in the editor at its caret, in the find field or in the palette's input (whose
//      Escape then closes it); Tab inside 设置 (its trap), whose Escape then closes it; with nothing focused, Tab to the
//      toolbar's first button. Until fix round 4d the backdrop's mousedown was not default-prevented: once the backdrop
//      was gone Chromium focused what was under the pointer (or body), and with nothing focused it moved the point Tab
//      starts from to the point pressed (Tab went to the element after it: 斜体 after 加粗, the next TOC entry).
//      A click inside the box (its text, its padding) answers nothing and stays the browser's: the question stays up and
//      the focus moves from 取消 to the box (the nearest focusable element); Escape then answers 取消, focus in the editor.
//   6. fix round 4e, a press on an overlay's backdrop with any mouse button (CONTRACT §12.7): the dirty load question's,
//      the palette's and 设置's backdrop, outside the box, pressed with the right button, with ⌃ and the left button
//      (page.mouse), and — over the editor's text and a preview link — with the middle, back and forward buttons (CDP
//      Input.dispatchMouseEvent: about:blank, then the app twice, then back, so both history directions exist), over: the
//      editor's text (the keyboard in the editor, its caret on line 5), 查找's field (open; 编辑 for 设置, which hangs over
//      the editor in 分栏), the preview's text, a preview link, the toolbar's 加粗 and 新建; and a question's over 设置's
//      跟随系统 (深色 chosen) and 默认字号 and over the palette's list. Each against Escape in the same state. Since the
//      outside-press round (CONTRACT §12.7) a press outside a question or 设置 does nothing — the overlay stays up with
//      the keyboard where it was and nothing changes; Escape then answers or closes it — and the palette closes on the
//      press as on Escape. Either way no event of the press reaches the page (recorded at the document's capture phase
//      outside .mdr-overlay), no command runs but Escape's, every contextmenu of the press is default-prevented (no
//      menu), no history navigation, no new page; the focus ends where Escape alone leaves it and nothing else changes
//      (the editor's and the page's selection, the document, the theme, the size, the find field, the palette's input);
//      a letter typed next lands where it lands after Escape alone. Until fix round 4e every press acted
//      on its mousedown: Chromium then sent the contextmenu, hit-tested again, to what lay under the pointer (it selected
//      the word there and took the focus: the next letter replaced it, or the find field's query), and the back / forward
//      buttons' mouseup left the page. Inside the palette's box: a left, right, ⌃-left or middle press on an item, the
//      list's padding or the box's edge leaves the search field with the keyboard (a letter lands there), selects and runs
//      nothing and offers no context menu, while a click on an item still runs it, hover still moves the selection, the
//      wheel and the list's scrollbar (dragged, in a browser that shows scrollbars) still scroll it and a drag in the
//      field still selects its text.
//      Fix round 4f (v4e:check, mutant MPa6): the palette's root stays in the document between uses, and a press pending
//      when it closes or opens is dropped (CONTRACT §12.7). A middle press on its backdrop over the editor's text is held
//      while Escape closes it and ⌘⇧P opens it again, then released on the backdrop; and, in v4e:check's order, released
//      while it is closed, then a second middle press on the page is held while ⌘⇧P opens it and released on the
//      backdrop. The release answers nothing: the palette stays up with the keyboard in its field, nothing changes, no
//      command runs but ⌘⇧P's; a letter then lands in the field and Escape closes it, the focus back in the editor. (No
//      browser sequence on macOS reaches the other rule fix round 4f pins, a contextmenu elsewhere dropping a press that
//      waits for its contextmenu (mutant MP11): Chromium sends a right or ⌃-left press's contextmenu to the backdrop right
//      after its mousedown, so no press waits for one; test/fs-overlay-press.test.ts plays it in the Windows order.)
//      Fix round 4g (v4f:check's heldprobe, mutants MX1, MX1b, MX2, MX3 and MX3b): the same held press while the palette
//      closes otherwise — Enter on 查找 (an editor command: it closes with close(true) and 查找 opens with the keyboard
//      in its field, where Escape later gives it back) and ⌘, (设置 opens as it closes; Escape closes 设置) — then ⌘⇧P
//      and the release on the backdrop: it answers nothing, and no command runs but those keys'. And a middle press held
//      on the question's, the palette's and 设置's backdrop over the editor's text while the keyboard's menu key sends a
//      contextmenu to the focused element in the box (not dropped: the release answers as Escape does), while a right
//      press lands inside the box (dropped: the release answers nothing, Escape then answers), and while a left press
//      lands on the backdrop (dropped, and the left press acts at once: the overlay is gone right after its mousedown);
//      each against Escape in the same state. Since the outside-press round these held-press cases apply to the palette
//      only: for a question and 设置 the menu key, the right press inside the box and the left press on the backdrop do
//      nothing, and Escape then answers as Escape alone does.
//   7. fix round 4e, the keyboard: from the discard question (取消 focused) and from the palette, Tab ×1..4 and Shift-Tab
//      ×1..4, and the same with ⌥ (Chromium on macOS moves the focus on ⌥Tab too, links included), keep the focus on
//      the question's buttons (取消 ⇄ 丢弃) or in the palette's search field; then ⌘B, ⌘=, ⌘O and a letter change nothing
//      behind (the document, its title, the size, the theme, the mode; no file picker, no command) and the overlay
//      stays up with the focus where it was (the letter in the palette's field); Enter is the overlay's own (the
//      question answers with the focused button, the palette runs its selected item). With the focus on <body> while
//      the question, the palette or 设置 is open, ⌘B, ⌘=, ⌘O, ⌘Z and ⌘/ do nothing behind it; ⌘, in the palette's case
//      opens 设置. Until fix round 4e two Tabs reached <body> and a third the toolbar's 新建: ⌘B bolded the document behind
//      the question, ⌘= changed the size, Enter ran 新建.
//   8. the outside-press round, a double-click outside (CONTRACT §12.7): page.mouse.dblclick on the backdrop of the dirty
//      load question, the palette and 设置, over the editor's text, the toolbar's 加粗 and a preview task box (分栏,
//      1400×900). A question and 设置 stay up with the keyboard where it was and nothing changes; Escape then answers or
//      closes them as Escape alone does. The palette closes on the first press as on Escape, the focus back in the
//      editor, and its second press is swallowed: no word is selected, 加粗 does not run, the task box is not ticked, and
//      no event of either press reaches the page. A control: with no overlay up a single click at the same point acts
//      there (the selection moves, 加粗 runs, the box is ticked). Until the outside-press round the second press of a
//      double-click landed on the page (as in 0.2.1).
// Run: MDR_PORT=<dev server> node bench/verify/fs-stack.mjs [screenshot dir]   (default <os tmpdir>/mdr-fs-stack)
//      MDR_FS_STACK_ONLY=<regex>: only the sections (§1, §1b, §2 …, §8) whose name matches.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = process.env.MDR_PORT;
if (!port) {
  console.log('pass MDR_PORT');
  process.exit(2);
}
const BASE = `http://localhost:${port}/`;
const OUT = process.argv[2] ?? join(tmpdir(), 'mdr-fs-stack');
mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (cond, what, detail) => {
  if (!cond) failures++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const info = (what, detail) => console.log(`INFO ${what}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
const raf2 = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

// 40 sections: the TOC fills a narrow drawer from top to bottom, the text fills the editor behind both panels.
const DOC = ['# 叠放测试', '', ...Array.from({ length: 40 }, (_, i) => [`## 第 ${i + 1} 节`, '', `para ${i + 1} 这是第 ${i + 1} 节的正文，足够长以便占满编辑器的宽度。para`, '']).flat()].join('\n');

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await context.addInitScript(() => {
  // 打开… in the recent-files menu asks for the FSA picker: count the request and answer as a cancelled picker does.
  window.__pickerCalls = 0;
  window.showOpenFilePicker = async () => {
    window.__pickerCalls++;
    throw new DOMException('The user aborted a request.', 'AbortError');
  };
  // The element every real pointerdown lands on (hit testing, not the DOM), and every mousedown / click in a panel.
  window.__downs = [];
  window.__inPanel = [];
  window.addEventListener('pointerdown', (e) => { window.__downs.push(e.composedPath()[0]); }, true);
  for (const type of ['mousedown', 'click']) {
    window.addEventListener(type, (e) => {
      const t = e.composedPath()[0];
      if ((t.nodeType === 1 ? t : t.parentElement)?.closest('.cm-panels')) window.__inPanel.push(type);
    }, true);
  }
  // §6, §8: the events of a press that reach the page — the document's own listeners see them (nothing stopped them at
  // the window first) and their target is no part of an overlay.
  window.__page6 = [];
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'contextmenu', 'click', 'auxclick', 'dblclick']) {
    document.addEventListener(type, (e) => {
      const n = e.composedPath()[0];
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      if (el && !el.closest('.mdr-overlay')) window.__page6.push(`${type}@${el === document.body ? 'body' : `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`}/${e.button}`);
    }, true);
  }
  // §6: every mouse event of a press, where it went (hit testing), and whether it ended up default-prevented.
  window.__ev6 = [];
  for (const type of ['mousedown', 'mouseup', 'contextmenu', 'auxclick', 'click']) {
    window.addEventListener(type, (e) => {
      const n = e.composedPath()[0];
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      const target = !el ? String(n?.nodeName) : el === document.body ? 'body'
        : el.classList.contains('mdr-dialog-backdrop') ? 'Q-backdrop' : el.classList.contains('mdr-palette') ? 'P-backdrop'
        : el.classList.contains('mdr-settings-backdrop') ? 'S-backdrop' : `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`;
      const rec = { t: type, target, button: e.button };
      window.__ev6.push(rec);
      setTimeout(() => { rec.prevented = e.defaultPrevented; }, 0);
    }, true);
  }
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

// ---------------------------------------------------------------- page helpers
/** Closes every overlay and menu, the veil and the toasts. */
const closeAll = async () => {
  for (let i = 0; i < 5; i++) {
    const up = await page.evaluate(() => {
      const pal = document.querySelector('.mdr-palette');
      return { d: !!document.querySelector('.mdr-dialog'), s: !!document.querySelector('.mdr-settings'), p: !!pal && !pal.hidden, r: !!document.querySelector('.mdr-recent') };
    });
    if (!up.d && !up.s && !up.p && !up.r) break;
    if (up.d) await page.evaluate(() => document.querySelector('.mdr-dialog')?.focus());
    else if (up.p) await page.evaluate(() => document.querySelector('.mdr-palette__input')?.focus());
    else if (up.r) await page.evaluate(() => document.querySelector('.mdr-toolbar__file')?.focus());
    else if (up.s) await page.evaluate(() => document.querySelector('.mdr-settings')?.focus());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => {
    for (const x of document.querySelectorAll('.mdr-toast__close')) x.click();
    const app = document.querySelector('.mdr-app');
    while (app.classList.contains('is-dragover')) app.dispatchEvent(new DragEvent('dragleave', { bubbles: true }));
  });
};
/** A fresh document at a window size, mode and TOC state, nothing open, the focus nowhere. */
const resetApp = async ({ w, h, mode, toc, doc = DOC }) => {
  await closeAll();
  // CodeMirror's search field commits a changed query on blur: let it do so now, not inside the next document load.
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.setViewportSize({ width: w, height: h });
  // The (max-width: 900px) query's change event closes a narrow TOC drawer: let it arrive before the TOC is set.
  await page.waitForFunction((narrow) => matchMedia('(max-width: 900px)').matches === narrow, w <= 900);
  await raf2(page);
  await page.waitForTimeout(120);
  await page.evaluate((t) => window.__mdr.loadText(t, 'stack.md'), doc);
  await page.evaluate((m) => window.__mdr.mode(m), mode);
  if ((await page.evaluate(() => window.__mdr.app.layout.isTocVisible())) !== toc) await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc'));
  await page.mouse.move(w - 2, h - 2); // the status bar's corner: no tooltip, no hover
  await page.waitForTimeout(300);
};
/** Opens 查找 (query "para", replacement "XX") or 跳转到行 with the real keys, then the reader is back in the text. */
const openPanel = async (which) => {
  await page.evaluate(() => window.__mdr.app.editor.view.focus());
  await page.keyboard.press(which === 'find' ? 'Meta+KeyF' : 'Meta+Alt+KeyG');
  await page.waitForSelector(which === 'find' ? '.cm-panels-top .cm-search' : '.cm-panels-bottom .cm-goto-line', { timeout: 3000 });
  if (which === 'find') {
    await page.keyboard.type('para');
    await page.evaluate(() => {
      const r = document.querySelector('.cm-search input[name=replace]');
      r.value = 'XX';
      r.dispatchEvent(new Event('change'));
    });
  }
  await page.evaluate(() => window.__mdr.app.editor.view.focus());
  await page.waitForTimeout(150);
};
const drop = (name, type, text) =>
  page.evaluate(([name, type, text]) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], name, { type }));
    const el = document.querySelector('.mdr-app');
    for (const t of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, [name, type, text]);
const dirty = async () => {
  await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'dirty' } }); });
  await page.waitForFunction(() => document.title.startsWith('●')); // the unsaved mark, so `before` below has it
};

/** elementFromPoint at a 3×3 grid inside panel ∩ target. `lift`: the target takes no pointer events (tooltip, veil). */
const hitGrid = (panelSel, targetSel, lift) =>
  page.evaluate(([panelSel, targetSel, lift]) => {
    const panel = document.querySelector(panelSel);
    const tgt = document.querySelector(targetSel);
    if (!panel || !tgt) return { error: `missing ${!panel ? panelSel : targetSel}` };
    const p = panel.getBoundingClientRect();
    let t = tgt.getBoundingClientRect();
    if (lift === 'veil') t = new DOMRect(t.left + 6, t.top + 6, t.width - 12, t.height - 12); // inset: 6px
    const L = Math.max(p.left, t.left), T = Math.max(p.top, t.top), R = Math.min(p.right, t.right), B = Math.min(p.bottom, t.bottom);
    const R4 = (r) => [r.left, r.top, r.right, r.bottom].map(Math.round);
    if (R - L < 3 || B - T < 3) return { panel: R4(p), target: R4(t), inter: null };
    let undo = () => {};
    if (lift === 'tooltip') {
      const old = tgt.style.pointerEvents;
      tgt.style.pointerEvents = 'auto';
      undo = () => { tgt.style.pointerEvents = old; };
    } else if (lift === 'veil') {
      const st = document.createElement('style');
      st.textContent = '.mdr-app.is-dragover::after { pointer-events: auto !important; }';
      document.head.append(st);
      undo = () => st.remove();
    }
    const samples = [];
    for (const fx of [0.15, 0.5, 0.85]) {
      for (const fy of [0.15, 0.5, 0.85]) {
        const x = L + 1 + (R - L - 2) * fx, y = T + 1 + (B - T - 2) * fy;
        const el = document.elementFromPoint(x, y);
        const onTarget = lift === 'veil' ? el === tgt : !!el && (el === tgt || tgt.contains(el));
        samples.push({ x: Math.round(x), y: Math.round(y), hit: el ? el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') : null, onTarget, inPanel: !!el?.closest('.cm-panels') });
      }
    }
    undo();
    return { panel: R4(p), target: R4(t), inter: [L, T, R, B].map(Math.round), onTop: samples.filter((s) => s.onTarget).length, covered: samples.filter((s) => s.inPanel).length, hits: [...new Set(samples.map((s) => s.hit))] };
  }, [panelSel, targetSel, lift]);

/** Screenshot of the overlap with a margin. */
const shot = async (name, inter) => {
  if (!inter) return;
  const vp = page.viewportSize();
  const x = Math.max(0, inter[0] - 30), y = Math.max(0, inter[1] - 30);
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x, y, width: Math.min(vp.width - x, inter[2] - inter[0] + 60), height: Math.min(vp.height - y, inter[3] - inter[1] + 60) } });
};

/** Centre of (the first element matching `sel`) ∩ (the panel), or null. */
const overlapPoint = (sel, panelSel = '.cm-panels-top', index = 0) =>
  page.evaluate(([sel, panelSel, index]) => {
    const el = document.querySelectorAll(sel)[index];
    const panel = document.querySelector(panelSel);
    if (!el || !panel) return null;
    const a = el.getBoundingClientRect(), p = panel.getBoundingClientRect();
    const L = Math.max(a.left, p.left), T = Math.max(a.top, p.top), R = Math.min(a.right, p.right), B = Math.min(a.bottom, p.bottom);
    if (R - L < 3 || B - T < 3) return null;
    const x = (L + R) / 2, y = (T + B) / 2;
    const at = document.elementFromPoint(x, y);
    return { x, y, text: el.textContent.trim().slice(0, 20), inter: [L, T, R, B].map(Math.round), elementFromPoint: at ? at.tagName.toLowerCase() + '.' + String(at.className).split(' ')[0] : null };
  }, [sel, panelSel, index]);

/** Where the recorded pointerdowns landed, where the focus is, and the state around them. */
const state = () =>
  page.evaluate(() => {
    const where = (n) => {
      const e = n?.nodeType === 1 ? n : n?.parentElement;
      if (!e) return 'none';
      if (e.closest('.cm-panels')) return 'panel';
      if (e.closest('.mdr-dialog-backdrop')) return e.closest('.mdr-dialog__btn') ? `question button ${e.closest('.mdr-dialog__btn').textContent}` : e.closest('.mdr-dialog') ? 'question box' : 'question backdrop';
      if (e.closest('.mdr-settings')) return 'settings';
      if (e.closest('.mdr-palette__item')) return 'palette item';
      if (e.closest('.mdr-palette')) return 'palette';
      if (e.closest('.mdr-recent__item')) return 'recent item';
      if (e.closest('.mdr-toc__item')) return 'toc item';
      if (e.closest('.mdr-pane--toc')) return 'toc';
      if (e.closest('.cm-content')) return 'editor';
      return e === document.body ? 'body' : e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0];
    };
    const app = window.__mdr.app;
    const v = app.editor.view;
    const pal = document.querySelector('.mdr-palette');
    const find = document.querySelector('.cm-search input[name=search]');
    const out = {
      downs: window.__downs.map(where),
      active: where(document.activeElement),
      find: find ? find.value : null,
      settings: !!document.querySelector('.mdr-settings'),
      palette: !!pal && !pal.hidden,
      question: !!document.querySelector('.mdr-dialog'),
      recent: !!document.querySelector('.mdr-recent'),
      toc: app.layout.isTocVisible(),
      head: v.state.doc.lineAt(v.state.selection.main.head).number,
      title: document.title,
      text: app.getText(),
      theme: app.theme.get(),
      picker: window.__pickerCalls,
      inPanel: window.__inPanel,
    };
    window.__downs = [];
    window.__inPanel = [];
    return out;
  });
const clearDowns = () => page.evaluate(() => { window.__downs = []; window.__inPanel = []; });
/** Runs one part of the check; an exception there is one failure, and the next part still runs. */
const ONLY = process.env.MDR_FS_STACK_ONLY ? new RegExp(process.env.MDR_FS_STACK_ONLY) : null;
const section = async (name, fn) => {
  if (ONLY && !ONLY.test(name)) return;
  try {
    await fn();
  } catch (err) {
    failures++;
    const up = await page
      .evaluate(() => ({ question: !!document.querySelector('.mdr-dialog'), settings: !!document.querySelector('.mdr-settings'), palette: document.querySelector('.mdr-palette')?.hidden === false, recent: !!document.querySelector('.mdr-recent'), focus: document.activeElement?.className ?? null }))
      .catch(() => null);
    console.log(`FAIL ${name}: threw — ${String(err?.message ?? err).split('\n')[0]} — ${JSON.stringify(up)}`);
    await closeAll().catch(() => {});
  }
};

try {
  await page.goto(`${BASE}?mode=split`);
  await page.waitForFunction(() => !!window.__mdr?.app, null, { timeout: 60000 });

  // ---- 1. hit order: every overlay and menu against both panels, in 编辑 and 分栏
  const OVERLAYS = [
    ['the palette', { w: 1400, h: 900 }, async () => { await page.keyboard.press('Meta+Shift+KeyP'); await page.waitForSelector('.mdr-palette:not([hidden])'); return ['.mdr-palette']; }],
    ['the palette box (420 px tall)', { w: 1400, h: 420 }, async () => { await page.keyboard.press('Meta+Shift+KeyP'); await page.waitForSelector('.mdr-palette:not([hidden])'); return ['.mdr-palette__box']; }],
    ['设置', { w: 1400, h: 900 }, async () => { await page.keyboard.press('Meta+Comma'); await page.waitForSelector('.mdr-settings'); await raf2(page); return ['.mdr-settings']; }],
    ['设置 (1000×600)', { w: 1000, h: 600 }, async () => { await page.keyboard.press('Meta+Comma'); await page.waitForSelector('.mdr-settings'); await raf2(page); return ['.mdr-settings']; }],
    ['a question', { w: 1400, h: 900 }, async () => { await dirty(); await drop('dropped.md', 'text/markdown', '# Dropped\n'); await page.waitForSelector('.mdr-dialog'); return ['.mdr-dialog-backdrop']; }],
    ['a toast', { w: 1400, h: 900 }, async () => { await drop('x.png', 'image/png', 'PNG'); await page.waitForSelector('.mdr-toast'); await page.waitForTimeout(250); return ['.mdr-toast']; }],
    ['the recent-files menu', { w: 1400, h: 900 }, async () => {
      const b = await page.locator('.mdr-toolbar__file').boundingBox();
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await page.waitForSelector('.mdr-recent');
      return ['.mdr-recent'];
    }],
    ['the drag-over veil', { w: 1400, h: 900 }, async () => {
      await page.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File(['x'], 'v.md', { type: 'text/markdown' }));
        document.querySelector('.mdr-app').dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      });
      return ['.mdr-app', 'veil'];
    }],
    ['the narrow TOC drawer', { w: 800, h: 600, toc: false }, async () => {
      await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc'));
      await page.waitForFunction(() => window.__mdr.app.layout.isTocVisible());
      await raf2(page);
      return ['.mdr-pane--toc'];
    }],
  ];
  // Pairs that overlap at these sizes (measured): each must be checked, not skipped.
  const MUST = new Set([
    ...['the palette', 'the palette box (420 px tall)', '设置', '设置 (1000×600)', 'a question', 'the recent-files menu', 'the drag-over veil', 'the narrow TOC drawer'].map((o) => `查找 编辑 ${o}`),
    ...['the palette', 'the palette box (420 px tall)', '设置', '设置 (1000×600)', 'a question', 'the drag-over veil', 'the narrow TOC drawer'].map((o) => `查找 分栏 ${o}`),
    ...['the palette', '设置 (1000×600)', 'a question', 'a toast', 'the drag-over veil', 'the narrow TOC drawer'].flatMap((o) => [`跳转到行 编辑 ${o}`, `跳转到行 分栏 ${o}`]),
  ]);
  await section('§1', async () => {
    for (const panel of ['find', 'goto']) {
      for (const mode of ['edit', 'split']) {
        for (const [overlay, size, open] of OVERLAYS) {
          const name = `${panel === 'find' ? '查找' : '跳转到行'} ${mode === 'edit' ? '编辑' : '分栏'} ${overlay}`;
          await resetApp({ w: size.w, h: size.h, mode, toc: size.toc ?? true });
          await openPanel(panel);
          const [sel, lift] = await open();
          const r = await hitGrid(panel === 'find' ? '.cm-panels-top' : '.cm-panels-bottom', sel, lift);
          if (r.error) ok(false, `§1 ${name}: setup`, r);
          else if (!r.inter) {
            if (MUST.has(name)) ok(false, `§1 ${name}: setup — the two overlap at ${size.w}×${size.h}`, r);
            else info(`§1 ${name}: no overlap at ${size.w}×${size.h}`, { panel: r.panel, target: r.target });
          } else {
            ok(r.onTop === 9 && r.covered === 0, `§1 ${name}: elementFromPoint at 9 points of the overlap hits ${overlay}, never the panel`, { inter: r.inter, onTop: r.onTop, covered: r.covered, hits: r.hits });
            await shot(`s1-${panel}-${mode}-${overlay.replace(/[^\w一-龥]+/g, '_')}`, r.inter);
          }
          if (lift === 'veil') await page.evaluate(() => document.querySelector('.mdr-app').dispatchEvent(new DragEvent('dragleave', { bubbles: true })));
        }
      }
    }
  });

  // ---- 1b. every toolbar tooltip over the 查找 panel (TOC open and closed, 编辑 and 分栏)
  await section('§1b', async () => {
    for (const mode of ['edit', 'split']) {
      for (const toc of [true, false]) {
        await resetApp({ w: 1400, h: 900, mode, toc });
        await openPanel('find');
        const targets = await page.evaluate(() => [...document.querySelectorAll('.mdr-toolbar [data-tip]')].map((e) => {
          const r = e.getBoundingClientRect();
          return { tip: e.dataset.tip, x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }));
        const over = [];
        const under = [];
        let first = true;
        for (const t of targets) {
          await page.mouse.move(t.x, t.y);
          await page.waitForTimeout(first ? 700 : 260);
          first = false;
          const shown = await page.evaluate(() => document.querySelector('.mdr-tooltip.is-visible')?.textContent ?? null);
          if (!shown) {
            ok(false, `§1b ${mode} TOC ${toc ? 'open' : 'closed'}: the tooltip of ${t.tip} shows`);
            continue;
          }
          const r = await hitGrid('.cm-panels-top', '.mdr-tooltip', 'tooltip');
          if (!r.inter) continue;
          (r.onTop === 9 && r.covered === 0 ? over : under).push(shown);
          if (r.covered) await shot(`s1b-${mode}-${toc ? 'toc' : 'notoc'}-${under.length}`, r.inter);
        }
        ok(over.length + under.length >= 10 && under.length === 0, `§1b ${mode === 'edit' ? '编辑' : '分栏'}, TOC ${toc ? 'open' : 'closed'}: every tooltip that falls over the 查找 panel is drawn above it (${over.length + under.length} of ${targets.length} fall over it)`, { under, over: over.length });
        await page.mouse.move(1398, 898);
        await page.waitForTimeout(250);
      }
    }
  });

  // ---- 2. the real mouse where a control and the 查找 panel overlap
  // 设置's title row, in its 编辑 placement (top right) and its 分栏 placement (over the editor).
  await section('§2 设置 title row', async () => {
    for (const mode of ['edit', 'split']) {
      const name = `§2 设置 (${mode === 'edit' ? '编辑, top right' : '分栏, over the editor'})`;
      await resetApp({ w: 1400, h: 900, mode, toc: true });
      await openPanel('find');
      await page.keyboard.press('Meta+Comma');
      await page.waitForSelector('.mdr-settings');
      await raf2(page);
      const pt = await overlapPoint('.mdr-settings__title');
      if (!pt) {
        ok(false, `${name}: setup — its title row overlaps the 查找 panel`);
        continue;
      }
      await clearDowns();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(150);
      const s1 = await state();
      ok(s1.downs.length === 1 && s1.downs[0] === 'settings' && s1.active === 'settings' && s1.settings, `${name}: a click on its title row where the 查找 panel is lands in 设置, which keeps the focus`, { pt, ...s1, text: undefined });
      await page.keyboard.type('q');
      await page.waitForTimeout(150);
      const s2 = await state();
      ok(s2.find === 'para' && s2.text === s1.text && s2.active === 'settings', `${name}: a typed letter reaches neither the find field nor the document`, { find: s2.find, active: s2.active });
    }
  });
  // 设置's first control (主题 跟随系统) where it overlaps the panel (1000×600, 分栏: the panel is three rows tall).
  await section('§2 设置 first control', async () => {
    const name = '§2 设置 first control (1000×600, 分栏)';
    await resetApp({ w: 1000, h: 600, mode: 'split', toc: true });
    await page.evaluate(() => window.__mdr.app.theme.set('dark'));
    await openPanel('find');
    await page.keyboard.press('Meta+Comma');
    await page.waitForSelector('.mdr-settings');
    await raf2(page);
    const pt = await overlapPoint('.mdr-settings__seg-item');
    if (!pt) ok(false, `${name}: setup — 跟随系统 overlaps the 查找 panel`);
    else {
      await clearDowns();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(200);
      const s = await state();
      ok(pt.text === '跟随系统' && s.downs[0] === 'settings' && s.theme === 'system' && s.active === 'settings', `${name}: a click on 跟随系统 where the 查找 panel is selects it (深色 → 跟随系统); the focus stays in 设置`, { pt, downs: s.downs, theme: s.theme, active: s.active });
    }
    await page.evaluate(() => window.__mdr.app.theme.set('system'));
  });
  // A palette item (显示/隐藏目录) where it overlaps the panel (1400×420, 分栏).
  await section('§2 palette item', async () => {
    const name = '§2 palette item (1400×420, 分栏)';
    await resetApp({ w: 1400, h: 420, mode: 'split', toc: true });
    await openPanel('find');
    await page.keyboard.press('Meta+Shift+KeyP');
    await page.waitForSelector('.mdr-palette:not([hidden])');
    await page.keyboard.type('目录');
    await page.waitForTimeout(200);
    const pt = await overlapPoint('.mdr-palette__item');
    if (!pt) ok(false, `${name}: setup — the first item overlaps the 查找 panel`);
    else {
      await page.evaluate(() => {
        const reg = window.__mdr.app.registry;
        const run = reg.run;
        window.__ran = [];
        window.__run = run;
        reg.run = function (id, ...rest) {
          window.__ran.push(id);
          return run.call(this, id, ...rest);
        };
      });
      await clearDowns();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(250);
      const s = await state();
      const ran = await page.evaluate(() => {
        window.__mdr.app.registry.run = window.__run;
        return window.__ran;
      });
      ok(pt.text.startsWith('显示/隐藏目录') && s.downs[0] === 'palette item' && ran.join() === 'view.toggleToc' && !s.palette && !s.toc && s.active !== 'panel' && s.find === 'para',
        `${name}: a click on 显示/隐藏目录 where the 查找 panel is runs it (the TOC closes) and closes the palette; the find field does not take the focus`, { pt, downs: s.downs, ran, palette: s.palette, toc: s.toc, active: s.active });
    }
  });
  // A question's 取消 and 丢弃 where they overlap the panel (960×320, 分栏: the panel is four rows tall).
  await section('§2 question buttons', async () => {
    for (const answer of ['取消', '丢弃']) {
      const name = `§2 question ${answer} (960×320, 分栏)`;
      await resetApp({ w: 960, h: 320, mode: 'split', toc: true });
      await openPanel('find');
      await dirty();
      const before = await state();
      await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
      await page.waitForSelector('.mdr-dialog');
      const idx = await page.evaluate((a) => [...document.querySelectorAll('.mdr-dialog__btn')].findIndex((b) => b.textContent === a), answer);
      const pt = await overlapPoint('.mdr-dialog__btn', '.cm-panels-top', idx);
      if (!pt) {
        ok(false, `${name}: setup — ${answer} overlaps the 查找 panel`);
        continue;
      }
      await clearDowns();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(700);
      const s = await state();
      // 取消 keeps the document and 查找 as they were; 丢弃 shows dropped.md, a new editor state without the panel.
      const effect = answer === '取消' ? s.text === before.text && s.title === before.title && s.find === 'para' : s.title === 'dropped.md' && s.text.startsWith('# Dropped') && s.find === null;
      ok(s.downs[0] === `question button ${answer}` && s.inPanel.length === 0 && !s.question && effect, `${name}: a click on ${answer} where the 查找 panel is answers the question (${answer === '取消' ? 'the document and 查找 as they were' : 'dropped.md shown'}); no mousedown or click reaches the panel`, { pt, downs: s.downs, inPanel: s.inPanel, question: s.question, title: s.title, find: s.find });
    }
  });
  // While a question is up: the keyboard and the mouse do not reach either panel. A mousedown on the question's backdrop
  // answers 取消 (dialogs.ts) and is default-prevented (fix round 4d), so the focus goes back to the editor, as after
  // Escape; until then the backdrop was gone before the mousedown's default action, and Chromium focused what was under
  // the pointer (§5 checks the other places).
  await section('§2 question up', async () => {
    const name = '§2 question up (1400×900, 分栏)';
    await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
    await openPanel('find');
    await openPanel('goto');
    await dirty();
    const before = await state();
    for (const [target, sel] of [['the find field', '.cm-search input[name=search]'], ['全部替换', '.cm-search button[name=replaceAll]'], ['the 跳转到行 field', '.cm-goto-line input']]) {
      await page.evaluate(() => window.__mdr.app.editor.view.focus());
      await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
      await page.waitForSelector('.mdr-dialog');
      if (target === 'the find field') {
        await page.keyboard.type('zz');
        await page.waitForTimeout(150);
        const s0 = await state();
        ok(s0.question && s0.find === 'para' && s0.text === before.text, `${name}: letters typed while the question is up reach neither the find field nor the document`, { find: s0.find, active: s0.active });
      }
      const at = await page.evaluate((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      }, sel);
      if (!at) {
        ok(false, `${name}: setup — ${target} is on the page`);
        await closeAll();
        continue;
      }
      await clearDowns();
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(400);
      const s = await state();
      ok(s.downs[0] === 'question backdrop' && s.inPanel.length === 0 && s.find === 'para' && s.text === before.text && s.title === before.title && s.question,
        `${name}: a click on ${target} lands on the question's backdrop and does nothing (CONTRACT §12.7): the question stays up, no mousedown or click reaches the panel, nothing is replaced, the document is as it was`, { at, downs: s.downs, inPanel: s.inPanel, find: s.find, question: s.question, changed: s.text !== before.text });
      ok(s.active === 'question button 取消', `${name}: the question keeps the keyboard on 取消`, { active: s.active });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      const e = await state();
      ok(!e.question && e.active === 'editor' && e.text === before.text, `${name}: Escape then answers 取消, the focus back in the editor, where it was before the question`, { question: e.question, active: e.active });
      if (e.question) await closeAll();
    }
  });
  // The recent-files menu's first item (打开…), 编辑: the menu hangs over the editor's top right.
  await section('§2 recent-files menu', async () => {
    const name = '§2 recent-files menu (1400×900, 编辑)';
    await resetApp({ w: 1400, h: 900, mode: 'edit', toc: true });
    await openPanel('find');
    const b = await page.locator('.mdr-toolbar__file').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForSelector('.mdr-recent');
    const pt = await overlapPoint('.mdr-recent__item');
    if (!pt) ok(false, `${name}: setup — 打开… overlaps the 查找 panel`);
    else {
      const p0 = (await state()).picker;
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(400);
      const s = await state();
      ok(pt.text.startsWith('打开') && s.downs[0] === 'recent item' && s.picker === p0 + 1 && !s.recent && s.active !== 'panel' && s.find === 'para',
        `${name}: a click on 打开… where the 查找 panel is asks for the file picker and closes the menu; the find field does not take the focus`, { pt, downs: s.downs, picker: s.picker - p0, recent: s.recent, active: s.active });
    }
  });
  // A TOC entry in the narrow window's drawer (800×600), 编辑 and 分栏: the caret goes to that heading.
  await section('§2 narrow TOC drawer', async () => {
    for (const mode of ['edit', 'split']) {
      const name = `§2 narrow TOC drawer (800×600, ${mode === 'edit' ? '编辑' : '分栏'})`;
      await resetApp({ w: 800, h: 600, mode, toc: false });
      await openPanel('find');
      await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc'));
      await page.waitForFunction(() => window.__mdr.app.layout.isTocVisible());
      await raf2(page);
      // The last entry that lies over the panel and is not line 1.
      const pick = await page.evaluate(() => {
        const p = document.querySelector('.cm-panels-top').getBoundingClientRect();
        const items = [...document.querySelectorAll('.mdr-toc__item')];
        let best = -1;
        items.forEach((a, i) => {
          const r = a.getBoundingClientRect();
          if (r.top >= p.top && r.bottom <= p.bottom && Number(a.dataset.line) > 1) best = i;
        });
        return best;
      });
      const pt = pick >= 0 ? await overlapPoint('.mdr-toc__item', '.cm-panels-top', pick) : null;
      if (!pt) {
        ok(false, `${name}: setup — a TOC entry lies over the 查找 panel`);
        continue;
      }
      const line = await page.evaluate((i) => Number(document.querySelectorAll('.mdr-toc__item')[i].dataset.line), pick);
      const s0 = await state();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(500);
      const s = await state();
      ok(s.downs[0] === 'toc item' && s0.head !== line && s.head === line && !s.toc && s.active !== 'panel' && s.find === 'para',
        `${name}: a click on 「${pt.text}」 where the 查找 panel is goes to line ${line} and closes the drawer; the find field does not take the focus`, { pt, downs: s.downs, head: [s0.head, s.head], toc: s.toc, active: s.active });
    }
  });

  // ---- 3. a toast over a keyboard-focused 设置 segment (640×420, 设置 centred)
  await section('§3', async () => {
    const name = '§3 设置 centred (640×420)';
    await resetApp({ w: 640, h: 420, mode: 'split', toc: false });
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Meta+Comma');
    await page.waitForSelector('.mdr-settings');
    await raf2(page);
    // Keep the 行高 segment cleanly in view for the focus-ring pixel check; overlap with the toast is arranged below
    // from the live rects of .mdr-settings__body and .mdr-toast.
    const seg = await page.evaluate(() => {
      const input = document.querySelector('.mdr-settings input[type=radio][name$="-lh"]:checked');
      const label = input.closest('.mdr-settings__seg-item');
      label.scrollIntoView({ block: 'center' });
      return { centred: document.querySelector('.mdr-settings-backdrop').classList.contains('is-centred'), text: label.textContent };
    });
    await raf2(page);
    await page.keyboard.press('Shift'); // keyboard modality: the focus below shows its ring (:focus-visible)
    const ring = await page.evaluate(() => {
      const input = document.querySelector('.mdr-settings input[type=radio][name$="-lh"]:checked');
      input.focus();
      const label = input.closest('.mdr-settings__seg-item');
      const next = label.nextElementSibling;
      const r = label.getBoundingClientRect();
      return { focusVisible: label.matches(':has(:focus-visible)'), next: next?.textContent ?? null, nextChecked: !!next?.querySelector(':checked'), x: Math.floor(r.right) + 3, y: Math.round(r.top + r.height / 2), accent: getComputedStyle(document.documentElement).getPropertyValue('--mdr-accent').trim() };
    });
    await raf2(page);
    // The ring (2px, 2px out) is drawn over the right-hand neighbour: the pixel 3px right of the segment is the accent.
    const px = await page.screenshot({ clip: { x: ring.x, y: ring.y, width: 1, height: 1 } });
    const rgb = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    }, px.toString('base64'));
    const accentRgb = await page.evaluate((v) => {
      const d = document.createElement('div');
      d.style.color = v;
      document.body.append(d);
      const m = getComputedStyle(d).color.match(/\d+/g).map(Number).slice(0, 3);
      d.remove();
      return m;
    }, ring.accent);
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
    ok(seg.centred && ring.focusVisible && !ring.nextChecked && near(rgb, accentRgb), `${name}: the focused 行高 segment (${seg.text}) shows its focus ring over its neighbour ${ring.next}`, { ...ring, pixel: rgb, accentRgb });
    await page.screenshot({ path: join(OUT, 's3-ring.png'), clip: { x: Math.max(0, ring.x - 160), y: Math.max(0, ring.y - 30), width: 260, height: 60 } });
    await drop('x.png', 'image/png', 'PNG');
    await page.waitForSelector('.mdr-toast');
    await page.waitForTimeout(300);
    // Scroll the panel's body from the measured rects so the focused segment overlaps the visible part of the toast
    // inside .mdr-settings__body. When 楷体-简 is installed the install-hint note under 正文字体 is absent and 行高 sits
    // above the toast even at scrollTop 0; revealing empty 自定义… fields above it (no pref written) gives scroll slack
    // independent of installed fonts and toast height.
    await page.evaluate(() => {
      const body = document.querySelector('.mdr-settings__body');
      const label = document.querySelector('.mdr-settings input[type=radio][name$="-lh"]:checked').closest('.mdr-settings__seg-item');
      const toast = document.querySelector('.mdr-toast');
      const scrollToOverlap = () => {
        const b = body.getBoundingClientRect(), t = toast.getBoundingClientRect(), a = label.getBoundingClientRect();
        const bandT = Math.max(b.top, t.top), bandB = Math.min(b.bottom, t.bottom);
        if (bandB - bandT < 3) return false;
        const targetY = Math.min(Math.max((bandT + bandB) / 2, b.top + a.height / 2), b.bottom - a.height / 2);
        body.scrollTop += a.top + a.height / 2 - targetY;
        const a2 = label.getBoundingClientRect();
        const L = Math.max(a2.left, t.left, b.left), T = Math.max(a2.top, t.top, b.top);
        const R = Math.min(a2.right, t.right, b.right), B = Math.min(a2.bottom, t.bottom, b.bottom);
        return R - L >= 3 && B - T >= 3 && a2.top + a2.height / 2 >= targetY - 1;
      };
      if (!scrollToOverlap()) {
        for (const sel of document.querySelectorAll('.mdr-settings__select')) {
          if (sel.value === 'custom') continue;
          sel.value = 'custom';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          if (scrollToOverlap()) break;
        }
      }
    });
    await raf2(page);
    const hit = await page.evaluate(() => {
      const body = document.querySelector('.mdr-settings__body');
      const label = document.querySelector('.mdr-settings input[type=radio][name$="-lh"]:checked').closest('.mdr-settings__seg-item');
      const toast = document.querySelector('.mdr-toast');
      const b = body.getBoundingClientRect(), a = label.getBoundingClientRect(), t = toast.getBoundingClientRect();
      const L = Math.max(a.left, t.left, b.left), T = Math.max(a.top, t.top, b.top), R = Math.min(a.right, t.right, b.right), B = Math.min(a.bottom, t.bottom, b.bottom);
      if (R - L < 3 || B - T < 3) return { inter: null, body: [b.left, b.top, b.right, b.bottom].map(Math.round), seg: [a.left, a.top, a.right, a.bottom].map(Math.round), toast: [t.left, t.top, t.right, t.bottom].map(Math.round) };
      const pts = [];
      for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
        const el = document.elementFromPoint(L + (R - L) * fx, T + (B - T) * fy);
        pts.push(el?.closest('.mdr-toast') ? 'toast' : el?.closest('.mdr-settings__seg-item') ? 'segment' : el ? el.tagName.toLowerCase() : null);
      }
      return { inter: [L, T, R, B].map(Math.round), pts, focusVisible: label.matches(':has(:focus-visible)'), settings: !!document.querySelector('.mdr-settings') };
    });
    if (!hit.inter) info(`${name}: setup — the toast does not overlap the focused segment (skipped)`, hit);
    else {
      ok(hit.focusVisible && hit.settings && hit.pts.every((p) => p === 'toast'), `${name}: a toast over the focused 行高 segment is drawn above it (elementFromPoint at 9 points of the overlap)`, hit);
      await page.screenshot({ path: join(OUT, 's3-toast.png'), clip: { x: Math.max(0, hit.inter[0] - 60), y: Math.max(0, hit.inter[1] - 40), width: 320, height: 100 } });
    }
  });

  // ---- 4. nothing else moves: the editor pane with and without its isolation; the 查找 panel stays put
  const NOISO = '.cm-editor { isolation: auto !important; }';
  await section('§4', async () => {
    for (const theme of ['light', 'dark']) {
      for (const mode of ['split', 'edit']) {
        await resetApp({ w: 1400, h: 900, mode, toc: true });
        await page.evaluate((t) => window.__mdr.app.theme.set(t), theme);
        await page.waitForTimeout(200);
        const noIso = (off) =>
          page.evaluate(([off, css]) => {
            if (!off) return document.getElementById('fs-stack-noiso')?.remove();
            const st = document.createElement('style');
            st.id = 'fs-stack-noiso';
            st.textContent = css;
            document.head.append(st);
          }, [off, NOISO]);
        for (const panels of ['none', 'find', 'find+goto']) {
          if (panels === 'find') await openPanel('find');
          if (panels === 'find+goto') await openPanel('goto');
          for (const marks of ['selection', 'peer line']) {
            await page.evaluate((marks) => {
              const app = window.__mdr.app;
              const v = app.editor.view;
              const l = v.state.doc.line(7);
              v.focus();
              v.dispatch({ selection: { anchor: l.from + 2, head: l.from + 9 } });
              if (marks === 'peer line') app.editor.setPeerLine(11);
            }, marks);
            await raf2(page);
            const clip = await page.evaluate(() => {
              const r = document.querySelector('.mdr-pane--editor').getBoundingClientRect();
              return { x: r.left, y: r.top, width: r.width, height: r.height };
            });
            // One switch off and on first: a freshly opened panel's first re-raster can move a few text pixels by one
            // level (measured: 34 pixels, ±1, once, the same with the isolation on or off), which is not what is compared.
            await noIso(true);
            await raf2(page);
            await noIso(false);
            await raf2(page);
            const a = await page.screenshot({ clip, animations: 'disabled' });
            await noIso(true);
            await raf2(page);
            const b = await page.screenshot({ clip, animations: 'disabled' });
            await noIso(false);
            await raf2(page);
            const iso = await page.evaluate(() => getComputedStyle(document.querySelector('.cm-editor')).isolation);
            ok(a.equals(b), `§4 ${theme} ${mode === 'edit' ? '编辑' : '分栏'}, panels: ${panels}, ${marks}: the editor pane's pixels are the same with its isolation (${iso}) switched off`, a.equals(b) ? undefined : { bytes: [a.length, b.length] });
            if (!a.equals(b)) await page.screenshot({ path: join(OUT, `s4-${theme}-${mode}-${panels}-${marks.replace(' ', '_')}.png`), clip });
          }
        }
        // 查找 stays at the top of the editor while the text scrolls under it.
        const s = await page.evaluate(async () => {
          const v = window.__mdr.app.editor.view;
          const p = () => { const r = document.querySelector('.cm-panels-top').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
          const before = p();
          const t0 = v.scrollDOM.scrollTop;
          v.scrollDOM.scrollTop = t0 > 600 ? 0 : v.scrollDOM.scrollHeight;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return { before, after: p(), scrolled: v.scrollDOM.scrollTop - t0, paneTop: Math.round(document.querySelector('.mdr-pane--editor').getBoundingClientRect().top) };
        });
        ok(Math.abs(s.scrolled) > 600 && JSON.stringify(s.before) === JSON.stringify(s.after) && s.before[1] === s.paneTop, `§4 ${theme} ${mode === 'edit' ? '编辑' : '分栏'}: the 查找 panel stays at the top of the editor while the text scrolls ${Math.abs(s.scrolled)}px under it`, s);
      }
    }
  });
  // ---- 5. a click on a question's backdrop, outside its box: the focus ends where Escape leaves it (fix round 4d)
  /** The keyboard's place, and everything a press on the backdrop could change. */
  const bstate = () =>
    page.evaluate(() => {
      const name = (e) => {
        if (!e || e === document.body) return 'body';
        if (e.classList.contains('cm-content')) return 'the editor';
        if (e.matches('.cm-search input[name=search]')) return 'the find field';
        if (e.closest('.cm-panels')) return `查找: ${e.name || e.tagName.toLowerCase()}`;
        if (e.classList.contains('mdr-palette__input')) return "the palette's input";
        if (e.closest('.mdr-palette')) return `the palette: ${String(e.className).split(' ')[0] || e.tagName}`;
        if (e.classList.contains('mdr-settings')) return '设置 (its root)';
        if (e.closest('.mdr-settings')) return `设置: ${e.tagName.toLowerCase()}${e.type ? `[${e.type}]` : ''} ${(e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? e.textContent ?? '').trim().slice(0, 12)}`;
        if (e.closest('.mdr-dialog-backdrop')) return `the question: ${e.textContent.slice(0, 8)}`;
        const label = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 12);
        return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}${label ? ` "${label}"` : ''}`;
      };
      const app = window.__mdr.app;
      const v = app.editor.view;
      const sel = v.state.selection.main;
      const pal = document.querySelector('.mdr-palette');
      const find = document.querySelector('.cm-search input[name=search]');
      return {
        focus: name(document.activeElement),
        sel: [sel.anchor, sel.head],
        text: app.getText(),
        title: document.title,
        find: find ? find.value : null,
        palette: !!pal && !pal.hidden ? document.querySelector('.mdr-palette__input').value : null,
        settings: !!document.querySelector('.mdr-settings'),
        question: !!document.querySelector('.mdr-dialog'),
        theme: app.theme.get(),
        toc: app.layout.isTocVisible(),
        toasts: document.querySelectorAll('.mdr-toast').length,
        scroll: [Math.round(v.scrollDOM.scrollTop), Math.round(document.querySelector('.mdr-preview').scrollTop)],
      };
    });
  /** A point of a visible element of `sel` (the `index`-th that qualifies) outside the question's box, and whether the
   *  question's backdrop is what is hit there. */
  const backdropPoint = (sel, index = 0) =>
    page.evaluate(([sel, index]) => {
      const box = document.querySelector('.mdr-dialog').getBoundingClientRect();
      let n = 0;
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const x = r.left + Math.min(r.width / 2, 40);
        const y = r.top + r.height / 2;
        const outside = x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2;
        if (!outside || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        if (n++ < index) continue;
        const at = document.elementFromPoint(x, y);
        return { x: Math.round(x), y: Math.round(y), label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 16), onBackdrop: !!at && at.classList.contains('mdr-dialog-backdrop') };
      }
      return null;
    }, [sel, index]);
  /** Both panes at the top, and still there for 10 frames: after a load of the same text the editor keeps its scroll
   *  position and scroll sync moves the preview a few hundred ms later, which is not what §5 compares. */
  const panesAtTop = () =>
    page.evaluate(async () => {
      const ed = window.__mdr.app.editor.view.scrollDOM;
      const pv = document.querySelector('.mdr-preview');
      let still = 0;
      for (let i = 0; i < 240 && still < 10; i++) {
        if (ed.scrollTop !== 0 || pv.scrollTop !== 0) {
          ed.scrollTop = 0;
          pv.scrollTop = 0;
          still = 0;
        } else still++;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return still >= 10;
    });
  /** The line:column (1-based line) where `b` first differs from `a`. */
  const firstDiff = (a, b) => {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const head = a.slice(0, i).split('\n');
    return `${head.length}:${head[head.length - 1].length}`;
  };
  // [state, the key typed after the answer, where it must land, a key that then closes the overlay]
  const B5_STATES = {
    '查找, the keyboard in the editor': { setup: () => openPanel('find'), key: 'k', lands: 'the document at 5:3' },
    '查找, the keyboard in the find field': {
      setup: async () => {
        await openPanel('find');
        await page.evaluate(() => document.querySelector('.cm-search input[name=search]').focus());
      },
      key: 'k',
      lands: 'the find field (para → parak)',
    },
    'the palette': {
      setup: async () => {
        await page.keyboard.press('Meta+Shift+KeyP');
        await page.waitForSelector('.mdr-palette:not([hidden])');
      },
      key: 'k',
      lands: "the palette's input ( → k)",
      closes: 'palette',
    },
    设置: {
      setup: async () => {
        await page.evaluate(() => window.__mdr.app.theme.set('dark'));
        await page.keyboard.press('Meta+Comma');
        await page.waitForSelector('.mdr-settings');
        await raf2(page);
      },
      key: 'Tab',
      lands: 'a control of 设置 (its Tab trap)',
      closes: 'settings',
    },
    'no overlay': { setup: async () => {}, key: 'k', lands: 'the document at 5:3' },
    // The keyboard nowhere (body). Tab then goes where Chromium's sequential focus navigation starts: after Escape, the
    // toolbar's first button. Until fix round 4d the press on the backdrop moved that start to the point pressed.
    'nothing focused': {
      setup: () => page.evaluate(() => document.activeElement?.blur?.()),
      key: 'Tab',
      lands: 'the focus, on button.mdr-toolbar__btn "新建"',
    },
    'a toast': {
      setup: async () => {
        await drop('x.png', 'image/png', 'PNG');
        await page.waitForSelector('.mdr-toast');
        await page.waitForTimeout(300);
      },
      key: 'k',
      lands: 'the document at 5:3',
    },
  };
  const B5_CASES = [
    ['查找, the keyboard in the editor', 'the find field', '.cm-search input[name=search]'],
    ['查找, the keyboard in the editor', "查找's 下一个", '.cm-search button[name=next]'],
    ['查找, the keyboard in the find field', "the editor's text", '.cm-line', 12],
    ['the palette', 'its list', '.mdr-palette__item'],
    ['the palette', 'its input', '.mdr-palette__input'],
    ['设置', '跟随系统 (深色 chosen)', '.mdr-settings__seg-item'],
    ['设置', '正文字体', '.mdr-settings__select'],
    ['设置', '默认字号', '.mdr-settings__number'],
    ['设置', '完成', '.mdr-settings__foot .mdr-settings__btn--primary'],
    ['设置', 'its title', '.mdr-settings__title'],
    ['设置', 'its own backdrop, over the preview', '.mdr-preview p', 6],
    ['no overlay', "the editor's text", '.cm-line', 12],
    ['no overlay', "the preview's text", '.mdr-preview p', 6],
    ['no overlay', 'a toolbar button (加粗)', '.mdr-toolbar [data-cmd="edit.bold"]'],
    ['no overlay', 'a TOC entry', '.mdr-toc__item', 3],
    ['nothing focused', 'a toolbar button (加粗)', '.mdr-toolbar [data-cmd="edit.bold"]'],
    ['nothing focused', 'a TOC entry', '.mdr-toc__item', 3],
    ['nothing focused', "the editor's text", '.cm-line', 12],
    ['nothing focused', "the preview's text", '.mdr-preview p', 6],
    ['a toast', 'its ×', '.mdr-toast__close'],
    ['a toast', 'its text', '.mdr-toast__text'],
  ];
  await section('§5 backdrop', async () => {
    await page.evaluate(() => window.__mdr.app.theme.set('system'));
    for (const [stateName, target, sel, index] of B5_CASES) {
      const st = B5_STATES[stateName];
      const name = `§5 ${stateName}: a click on the question's backdrop over ${target}`;
      const runs = {};
      for (const how of ['Escape', 'click']) {
        await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
        await dirty();
        // The keyboard in the editor, its caret on line 5, column 3; then the state.
        await page.evaluate(() => {
          const v = window.__mdr.app.editor.view;
          v.focus();
          v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
        });
        const atTop = await panesAtTop();
        await st.setup();
        await page.waitForTimeout(200);
        const before = { ...(await bstate()), atTop };
        await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
        await page.waitForSelector('.mdr-dialog');
        await page.waitForTimeout(150);
        let pt = null;
        await page.evaluate(() => {
          const reg = window.__mdr.app.registry;
          window.__fs5 = { ran: [], run: reg.run };
          reg.run = function (id, ...rest) {
            window.__fs5.ran.push(id);
            return window.__fs5.run.call(this, id, ...rest);
          };
        });
        let mid = null;
        if (how === 'Escape') await page.keyboard.press('Escape'); // the question's own key: its default button has the focus
        else {
          pt = await backdropPoint(sel, index ?? 0);
          if (pt?.onBackdrop) {
            // The click does nothing (CONTRACT §12.7); Escape then answers, as in the other run.
            await page.mouse.click(pt.x, pt.y);
            await page.waitForTimeout(400);
            mid = { ...(await bstate()), ran: await page.evaluate(() => [...window.__fs5.ran]) };
            await page.keyboard.press('Escape');
          }
        }
        await page.waitForTimeout(400);
        const after = await bstate();
        const ran = await page.evaluate(() => {
          window.__mdr.app.registry.run = window.__fs5.run;
          const r = window.__fs5.ran;
          delete window.__fs5;
          return r;
        });
        // The next key, and where it went.
        if (st.key === 'Tab') await page.keyboard.press('Tab');
        else await page.keyboard.type(st.key);
        await page.waitForTimeout(250);
        const keyed = await bstate();
        let lands = 'nowhere';
        if (keyed.text !== after.text) lands = `the document at ${firstDiff(after.text, keyed.text)}`;
        else if (keyed.find !== after.find) lands = `the find field (${after.find} → ${keyed.find})`;
        else if (keyed.palette !== after.palette) lands = `the palette's input (${after.palette} → ${keyed.palette})`;
        else if (keyed.focus.startsWith('设置: ')) lands = 'a control of 设置 (its Tab trap)';
        else if (keyed.focus !== after.focus) lands = `the focus, on ${keyed.focus}`;
        let closed = null;
        if (st.closes) {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(250);
          const c = await bstate();
          closed = st.closes === 'palette' ? c.palette === null : !c.settings;
        }
        runs[how] = { before, mid, after, ran, pt, lands, closed, keyFocus: keyed.focus };
        if (stateName === '设置') await page.evaluate(() => window.__mdr.app.theme.set('system'));
      }
      const e = runs.Escape;
      const c = runs.click;
      if (!c.pt?.onBackdrop) {
        ok(false, `${name}: setup — a point of ${target} outside the question's box, with the backdrop on top there`, c.pt);
        continue;
      }
      const same5 = (r) => ({ sel: r.sel, text: r.text, title: r.title, find: r.find, palette: r.palette, settings: r.settings, theme: r.theme, toc: r.toc, toasts: r.toasts, scroll: r.scroll });
      ok(!!c.mid && c.mid.question && c.mid.focus === 'the question: 取消' && JSON.stringify(same5(c.mid)) === JSON.stringify(same5(c.before)) && c.mid.ran.length === 0,
        `${name}: does nothing (CONTRACT §12.7) — the question stays up with the keyboard on 取消, nothing behind it changes, no command runs`, { pt: c.pt, mid: c.mid && { question: c.mid.question, focus: c.mid.focus, ran: c.mid.ran } });
      ok(!c.after.question && c.after.text === c.before.text && c.after.title === c.before.title && c.ran.length === 0,
        `${name}: Escape then answers 取消 — the question is gone, the document and its title as they were; no command runs`, { question: c.after.question, title: c.after.title, ran: c.ran });
      ok(e.after.focus === e.before.focus && c.after.focus === e.after.focus,
        `${name}: the focus ends where Escape alone leaves it, on the element focused before the question (${e.before.focus})`, { pt: c.pt, escape: e.after.focus, click: c.after.focus });
      const same = (r) => ({ sel: r.sel, find: r.find, palette: r.palette, settings: r.settings, theme: r.theme, toc: r.toc, toasts: r.toasts, scroll: r.scroll });
      ok(c.before.atTop && e.before.atTop && JSON.stringify(same(c.after)) === JSON.stringify(same(c.before)) && JSON.stringify(same(e.after)) === JSON.stringify(same(e.before)),
        `${name}: nothing else changes (the editor's selection, the find field, the palette's input, 设置, the theme, the TOC, the toasts, both panes' scroll positions, from the top)`, { atTop: [e.before.atTop, c.before.atTop], before: same(c.before), click: same(c.after), escape: same(e.after) });
      ok(e.lands === st.lands && c.lands === e.lands && (!st.closes || (e.closed && c.closed)),
        `${name}: the next key (${st.key}) lands where it does after Escape alone: ${st.lands}${st.closes ? `; Escape then closes ${st.closes === 'palette' ? 'the palette' : '设置'}` : ''}`, { escape: e.lands, click: c.lands, closed: [e.closed, c.closed], keyFocus: c.keyFocus });
    }
  });
  // Inside the box a press stays the browser's (dialogs.ts answers only a mousedown on the backdrop itself).
  await section('§5 inside the box', async () => {
    const name = "§5 a click inside the question's box";
    await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
    await dirty();
    await page.evaluate(() => {
      const v = window.__mdr.app.editor.view;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
    });
    const before = await bstate();
    await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
    await page.waitForSelector('.mdr-dialog');
    await page.waitForTimeout(150);
    for (const [part, sel] of [['its text', '.mdr-dialog__text'], ['its padding', '.mdr-dialog']]) {
      // The keyboard back on the question's default button (取消), so the press below has somewhere to move it from.
      await page.evaluate(() => document.querySelector('.mdr-dialog__btn:not(.mdr-dialog__btn--primary):not(.mdr-dialog__btn--danger)')?.focus());
      const pt = await page.evaluate((sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        // The text: its middle. The box: a point of its padding (20 px at the top, 22 px at the left).
        const p = sel === '.mdr-dialog' ? { x: r.left + 14, y: r.top + 10 } : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        const at = document.elementFromPoint(p.x, p.y);
        return { ...p, hit: at === document.querySelector(sel), from: document.activeElement?.textContent ?? null };
      }, sel);
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(300);
      const s = await bstate();
      // The press is the browser's: it moves the focus to the nearest focusable element, the box itself (tabindex -1).
      const onBox = await page.evaluate(() => document.activeElement === document.querySelector('.mdr-dialog'));
      ok(pt.hit && pt.from === '取消' && s.question && onBox && s.text === before.text,
        `${name}: a click on ${part} answers nothing — the question stays up, and the press is the browser's (not prevented): it moved the focus from 取消 to the box`, { pt, focus: s.focus, onBox, question: s.question });
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const s = await bstate();
    ok(!s.question && s.focus === 'the editor' && s.text === before.text && JSON.stringify(s.sel) === JSON.stringify(before.sel),
      `${name}: Escape then answers 取消, and the focus is back in the editor with its caret where it was`, { focus: s.focus, question: s.question, sel: [before.sel, s.sel] });
  });

  // ---- 6. fix round 4e: a press on a backdrop with any mouse button answers or closes it as Escape does (CONTRACT §12.7)
  let navs = 0;
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navs++;
  });
  const newPages = [];
  context.on('page', (p) => newPages.push(p.url()));
  const cdp = await context.newCDPSession(page);
  /** about:blank ← the app (p=0) → the app (p=1): a back and a forward entry, so the back / forward buttons have somewhere
   *  to go (until fix round 4e their mouseup on the backdrop navigated). */
  const withHistory = async () => {
    await page.goto('about:blank');
    for (const url of [`${BASE}?mode=split&p=0`, `${BASE}?mode=split&p=1`]) {
      await page.goto(url);
      await page.waitForFunction(() => !!window.__mdr?.app, null, { timeout: 60000 });
    }
    await page.goBack();
    await page.waitForFunction(() => !!window.__mdr?.app, null, { timeout: 60000 });
    await page.evaluate(() => { window.__alive6 = true; });
    navs = 0;
  };
  const alive = () => page.evaluate(() => window.__alive6 === true).catch(() => false);
  // Two sections with a link in their paragraph, so the preview has links to press over.
  const DOC6 = ['# 遮罩测试', '', ...Array.from({ length: 40 }, (_, i) => [`## 第 ${i + 1} 节`, '', `para ${i + 1} 这是第 ${i + 1} 节的正文，足够长以便占满编辑器的宽度。${i % 2 === 0 ? `[链接 ${i + 1}](https://example.com/p${i + 1}) 之后` : ''}para`, '']).flat()].join('\n');
  const BOX6 = { question: '.mdr-dialog', palette: '.mdr-palette__box', settings: '.mdr-settings' };
  const BACKDROP6 = { question: 'mdr-dialog-backdrop', palette: 'mdr-palette', settings: 'mdr-settings-backdrop' };
  /** A point of an element of `sel` outside the overlay's box where that overlay's backdrop is what is hit. */
  const pointOver = (overlay, sel) =>
    page.evaluate(([boxSel, bdCls, sel]) => {
      const box = document.querySelector(boxSel).getBoundingClientRect();
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        if (el.matches('.cm-line, p') && el.textContent.trim().length < 8) continue;
        for (const dx of [Math.min(r.width / 2, 40), r.width / 2]) {
          const x = r.left + dx;
          const y = r.top + r.height / 2;
          const outside = x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2;
          if (!outside || x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue;
          const at = document.elementFromPoint(x, y);
          if (!at?.classList.contains(bdCls)) continue;
          return { x: Math.round(x), y: Math.round(y), label: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 14) };
        }
      }
      return null;
    }, [BOX6[overlay], BACKDROP6[overlay], sel]);
  /** A real press: page.mouse with the right / middle button or Control held (⌃-left); back / forward through CDP
   *  (Playwright's mouse has no such buttons). */
  const press6 = async (how, pt) => {
    if (how === 'back' || how === 'forward') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none', buttons: 0 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: how, buttons: how === 'back' ? 8 : 16, clickCount: 1 });
      await page.waitForTimeout(60);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: how, buttons: 0, clickCount: 1 });
      return;
    }
    await page.mouse.move(pt.x, pt.y);
    if (how === 'ctrl-left') await page.keyboard.down('Control');
    const button = how === 'right' ? 'right' : how === 'middle' ? 'middle' : 'left';
    await page.mouse.down({ button });
    await page.waitForTimeout(60);
    await page.mouse.up({ button });
    if (how === 'ctrl-left') await page.keyboard.up('Control');
  };
  /** Everything a press could change, and where the keyboard is. */
  const s6 = () =>
    page.evaluate(() => {
      const nm = (e) => {
        if (!e || e === document.body) return 'body';
        if (e.classList.contains('cm-content')) return 'the editor';
        if (e.matches('.cm-search input[name=search]')) return 'the find field';
        if (e.closest('.cm-panels')) return `查找: ${e.name || e.tagName}`;
        if (e.classList.contains('mdr-palette__input')) return "the palette's input";
        if (e.closest('.mdr-palette')) return `the palette: ${String(e.className).split(' ')[0] || e.tagName}`;
        if (e.classList.contains('mdr-settings')) return '设置 (its root)';
        if (e.closest('.mdr-settings')) return `设置: ${e.tagName.toLowerCase()}${e.type ? `[${e.type}]` : ''}`;
        if (e.classList.contains('mdr-dialog')) return 'the question (its box)';
        if (e.closest('.mdr-dialog')) return `the question: ${e.textContent}`;
        const label = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 10);
        return `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}${label ? ` "${label}"` : ''}`;
      };
      const app = window.__mdr.app;
      const v = app.editor.view;
      const pal = document.querySelector('.mdr-palette');
      const find = document.querySelector('.cm-search input[name=search]');
      return {
        focus: nm(document.activeElement),
        sel: [v.state.selection.main.anchor, v.state.selection.main.head],
        winSel: String(getSelection()).slice(0, 30),
        text: app.getText(),
        title: document.title,
        theme: app.theme.get(),
        size: app.typography.state().size,
        question: !!document.querySelector('.mdr-dialog'),
        palette: !!pal && !pal.hidden,
        pval: pal && !pal.hidden ? document.querySelector('.mdr-palette__input').value : null,
        settings: !!document.querySelector('.mdr-settings'),
        find: find ? find.value : null,
        picker: window.__pickerCalls,
      };
    });
  /** Where a typed letter went between two states. */
  const landed = (a, b) => {
    if (b.text !== a.text) return `the document at ${firstDiff(a.text, b.text)}${a.text.length + 1 - b.text.length > 0 ? ` (replacing ${a.text.length + 1 - b.text.length})` : ''}`;
    if (b.find !== a.find) return `the find field (${a.find} → ${b.find})`;
    if (b.pval !== a.pval) return `the palette's input (${a.pval} → ${b.pval})`;
    if (b.focus !== a.focus) return `the focus, on ${b.focus}`;
    return 'nowhere';
  };
  const spyOn6 = () =>
    page.evaluate(() => {
      const reg = window.__mdr.app.registry;
      window.__spy6 = { ran: [], run: reg.run };
      reg.run = function (id, ...rest) {
        window.__spy6.ran.push(id);
        return window.__spy6.run.call(this, id, ...rest);
      };
      window.__ev6 = [];
      window.__page6 = [];
    });
  const spyOff6 = () =>
    page.evaluate(() => {
      const s = window.__spy6;
      if (!s) return { ran: [], ev: [], page: [] };
      window.__mdr.app.registry.run = s.run;
      delete window.__spy6;
      return { ran: s.ran, ev: window.__ev6.map((e) => `${e.t}@${e.target}/${e.button}${e.prevented ? '!' : ''}`), page: [...window.__page6] };
    });
  // [overlay pressed, the overlay under it, the place pressed over, its selector, 查找 open, mode, the presses]
  const ALL6 = ['right', 'ctrl-left', 'middle', 'back', 'forward'];
  const MENU6 = ['right', 'ctrl-left'];
  const P6 = [];
  for (const overlay of ['question', 'palette', 'settings']) {
    P6.push(
      [overlay, null, "the editor's text", '.cm-line:nth-child(n+12)', false, 'split', ALL6],
      // 设置 hangs over the editor in 分栏 (its 分栏 placement): over the find field in 编辑.
      [overlay, null, 'the find field', '.cm-search input[name=search]', true, overlay === 'settings' ? 'edit' : 'split', MENU6],
      [overlay, null, "the preview's text", '.mdr-preview p', false, 'split', MENU6],
      [overlay, null, 'a preview link', '.mdr-preview a[href^="https"]', false, 'split', ALL6],
      [overlay, null, 'a toolbar button (加粗)', '.mdr-toolbar [data-cmd="edit.bold"]', false, 'split', MENU6],
      [overlay, null, 'a toolbar button (新建)', '.mdr-toolbar [data-cmd="file.new"]', false, 'split', MENU6],
    );
  }
  P6.push(
    ['question', 'settings', "设置's 跟随系统 (深色 chosen)", '.mdr-settings__seg-item', false, 'split', MENU6],
    ['question', 'settings', "设置's 默认字号", '.mdr-settings__number', false, 'split', MENU6],
    ['question', 'palette', "the palette's list", '.mdr-palette__item', false, 'split', ['right', 'ctrl-left', 'middle']],
  );
  const NAME6 = { question: "the question's", palette: "the palette's", settings: "设置's" };
  const HOW6 = { right: 'a right press', 'ctrl-left': 'a ⌃-left press', middle: 'a middle press', back: 'a back-button press', forward: 'a forward-button press' };
  await section('§6 presses by button', async () => {
    await withHistory();
    for (const [overlay, under, place, sel, needsFind, mode, hows] of P6) {
      const runs = {};
      for (const how of ['Escape', ...hows]) {
        if (!(await alive())) await withHistory();
        newPages.length = 0;
        await resetApp({ w: 1400, h: 900, mode, toc: true, doc: DOC6 });
        await page.evaluate(() => { window.__mdr.app.theme.set('system'); window.__mdr.app.typography.resetWindow(); });
        if (overlay === 'question') await dirty();
        if (needsFind) await openPanel('find');
        await page.evaluate(() => {
          const v = window.__mdr.app.editor.view;
          v.focus();
          v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
        });
        await panesAtTop();
        if (under === 'settings') {
          await page.evaluate(() => window.__mdr.app.theme.set('dark'));
          await page.keyboard.press('Meta+Comma');
          await page.waitForSelector('.mdr-settings');
          await raf2(page);
        }
        if (under === 'palette' || overlay === 'palette') {
          await page.keyboard.press('Meta+Shift+KeyP');
          await page.waitForSelector('.mdr-palette:not([hidden])');
        }
        if (overlay === 'question') {
          await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
          await page.waitForSelector('.mdr-dialog');
        }
        if (overlay === 'settings') {
          await page.keyboard.press('Meta+Comma');
          await page.waitForSelector('.mdr-settings');
          await raf2(page);
        }
        await page.waitForTimeout(200);
        const before = await s6();
        await spyOn6();
        let pt = null;
        let mid = null;
        if (how === 'Escape') await page.keyboard.press('Escape');
        else {
          pt = await pointOver(overlay, sel);
          if (pt) await press6(how, pt);
          // A question and 设置: the press does nothing (CONTRACT §12.7); Escape then answers, as in the other run.
          if (pt && overlay !== 'palette') {
            await page.waitForTimeout(400);
            if (await alive()) {
              mid = await s6();
              await page.keyboard.press('Escape');
            }
          }
        }
        await page.waitForTimeout(400);
        if (!(await alive())) {
          runs[how] = { pt, navigated: true, newPages: [...newPages] };
          continue;
        }
        const after = await s6();
        const spy = await spyOff6();
        await page.keyboard.type('k');
        await page.waitForTimeout(250);
        const keyed = await s6();
        runs[how] = { pt, before, mid, after, ran: spy.ran, ev: spy.ev, page: spy.page, menu: spy.ev.filter((e) => e.startsWith('contextmenu') && !e.endsWith('!')), newPages: [...newPages], navs, lands: landed(after, keyed) };
      }
      const e = runs.Escape;
      const upIn = (s) => (overlay === 'question' ? s.question : overlay === 'palette' ? s.palette : s.settings);
      const closedBy = (r) => !upIn(r.after);
      const underUp = (r) => (under === 'settings' ? r.after.settings : under === 'palette' ? r.after.palette : null);
      const same = (r) => ({ sel: r.after.sel, winSel: r.after.winSel, text: r.after.text, title: r.after.title, theme: r.after.theme, size: r.after.size, find: r.after.find, pval: r.after.pval, picker: r.after.picker });
      const sameS = (s) => ({ sel: s.sel, winSel: s.winSel, text: s.text, title: s.title, theme: s.theme, size: s.size, find: s.find, pval: s.pval, picker: s.picker });
      for (const how of hows) {
        const r = runs[how];
        const name = `§6 ${NAME6[overlay]} backdrop${under ? ` (over ${under === 'settings' ? '设置' : 'the palette'})` : ''}, ${HOW6[how]} over ${place}${mode === 'edit' ? ' (编辑)' : ''}`;
        if (!r.pt) {
          ok(false, `${name}: setup — a point of ${place} outside the box, with the backdrop on top there`, r.pt);
          continue;
        }
        if (r.navigated) {
          ok(false, `${name}: the page stays (no history navigation)`, { pt: r.pt, newPages: r.newPages });
          continue;
        }
        if (overlay !== 'palette') {
          ok(!!r.mid && upIn(r.mid) && r.mid.focus === r.before.focus && JSON.stringify(sameS(r.mid)) === JSON.stringify(sameS(r.before)),
            `${name}: does nothing (CONTRACT §12.7) — ${overlay === 'question' ? 'the question stays up' : '设置 stays open'} with the keyboard where it was (${r.before.focus}), nothing changes behind it`,
            { pt: r.pt, mid: r.mid && { up: upIn(r.mid), focus: r.mid.focus, ...sameS(r.mid) }, before: { focus: r.before.focus, ...sameS(r.before) } });
        }
        ok(closedBy(r) && closedBy(e) && underUp(r) === underUp(e) && r.ran.length === 0 && r.newPages.length === 0 && r.navs === 0 && r.menu.length === 0 && r.page.length === 0,
          `${name}: ${overlay === 'question' ? 'Escape then answers 取消' : overlay === 'settings' ? 'Escape then closes it' : 'closes as Escape does'}${under ? `, ${under === 'settings' ? '设置' : 'the palette'} still up` : ''}; nothing under the pointer is activated (no command, no context menu, no link followed, no new page) and no event of the press reaches the page`,
          { pt: r.pt, ran: r.ran, menu: r.menu, newPages: r.newPages, navs: r.navs, page: r.page, ev: r.ev.join(' ') });
        ok(r.after.focus === e.after.focus && JSON.stringify(same(r)) === JSON.stringify(same(e)),
          `${name}: the focus ends where Escape leaves it (${e.after.focus}), and nothing else changes (the editor's selection, the page's selection, the document, the theme, the size, the find field, the palette's input)`,
          { escape: { focus: e.after.focus, ...same(e) }, press: { focus: r.after.focus, ...same(r) } });
        ok(r.lands === e.lands, `${name}: a letter typed next lands where it does after Escape: ${e.lands}`, { escape: e.lands, press: r.lands });
      }
    }
    await page.evaluate(() => window.__mdr.app.theme.set('system'));
  });

  // Inside the palette's box a press keeps the keyboard in the search field, and the box still works with the mouse.
  await section('§6 inside the palette box', async () => {
    const open6 = async () => {
      await resetApp({ w: 1400, h: 700, mode: 'split', toc: true });
      await page.evaluate(() => window.__mdr.app.editor.view.focus());
      await page.keyboard.press('Meta+Shift+KeyP');
      await page.waitForSelector('.mdr-palette:not([hidden])');
      await page.waitForTimeout(100);
      await spyOn6();
    };
    const ps = () =>
      page.evaluate(() => {
        const a = document.activeElement;
        const pal = document.querySelector('.mdr-palette');
        return {
          focus: a === document.body ? 'body' : a.classList.contains('mdr-palette__input') ? "the palette's input" : String(a.className || a.tagName),
          open: !pal.hidden,
          value: document.querySelector('.mdr-palette__input').value,
          winSel: String(getSelection()),
          active: [...document.querySelectorAll('.mdr-palette__item')].findIndex((li) => li.classList.contains('is-active')),
          scrollTop: document.querySelector('.mdr-palette__list').scrollTop,
        };
      });
    const SPOTS = {
      'an item': () => page.evaluate(() => { const r = document.querySelectorAll('.mdr-palette__item')[1].getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; }),
      "the list's padding": () => page.evaluate(() => { const r = document.querySelector('.mdr-palette__list').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 2 }; }),
      "the box's edge": () => page.evaluate(() => { const r = document.querySelector('.mdr-palette__box').getBoundingClientRect(); return { x: r.left + 0.5, y: r.top + 20 }; }),
    };
    for (const [spot, where] of Object.entries(SPOTS)) {
      for (const how of ['left', 'right', 'ctrl-left', 'middle']) {
        await open6();
        const pt = await where();
        if (how === 'left' && spot === 'an item') {
          await page.mouse.click(pt.x, pt.y);
          await page.waitForTimeout(200);
          const s = await ps();
          const spy = await spyOff6();
          ok(!s.open && spy.ran.length === 1, `§6 a click on ${spot} inside the palette's box still runs it and closes the palette`, { s, ran: spy.ran });
          continue;
        }
        await press6(how, pt);
        await page.waitForTimeout(150);
        const s1 = await ps();
        const spy = await spyOff6();
        await page.keyboard.type('k');
        await page.waitForTimeout(100);
        const s2 = await ps();
        const menu = spy.ev.filter((e) => e.startsWith('contextmenu') && !e.endsWith('!'));
        ok(s1.open && s1.focus === "the palette's input" && spy.ran.length === 0 && s1.winSel === '' && menu.length === 0 && s2.value === 'k',
          `§6 ${HOW6[how] ?? 'a left press'} on ${spot} inside the palette's box: the palette stays, the search field keeps the keyboard, nothing is selected, run or offered a context menu; a letter lands in the field`,
          { s1, ran: spy.ran, menu, typed: s2.value });
      }
    }
    // Hover moves the selection; the wheel scrolls the list; the field's text can be selected with the mouse.
    await open6();
    const it3 = await page.evaluate(() => { const r = document.querySelectorAll('.mdr-palette__item')[3].getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; });
    await page.mouse.move(it3.x - 2, it3.y);   // the first event since the palette opened may only say where it rests (§12.12)
    await page.mouse.move(it3.x, it3.y);
    await page.waitForTimeout(100);
    ok((await ps()).active === 3, '§6 hover over an item still moves the palette\'s selection to it', await ps());
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(300);
    const w = await ps();
    ok(w.scrollTop > 0 && w.focus === "the palette's input", "§6 the wheel still scrolls the palette's list, the field keeps the keyboard", w);
    await page.keyboard.type('abcdef');
    const f = await page.evaluate(() => {
      const i = document.querySelector('.mdr-palette__input');
      const r = i.getBoundingClientRect();
      const cs = getComputedStyle(i);
      const c = document.createElement('canvas').getContext('2d');
      c.font = `${cs.fontSize} ${cs.fontFamily}`;
      return { l: r.left, t: r.top, h: r.height, textX: parseFloat(cs.paddingLeft) + c.measureText('abc').width };
    });
    await page.mouse.move(f.l + 15, f.t + f.h / 2);
    await page.mouse.down();
    await page.mouse.move(f.l + f.textX + 2, f.t + f.h / 2, { steps: 5 });
    await page.mouse.up();
    const sel = await page.evaluate(() => { const i = document.querySelector('.mdr-palette__input'); return [i.selectionStart, i.selectionEnd, document.activeElement === i]; });
    ok(sel[2] && sel[1] - sel[0] >= 2, "§6 a mouse drag in the palette's field still selects its text", sel);
    await spyOff6();
    await closeAll();
    // The list's scrollbar: Playwright's headless Chromium hides scrollbars, so this one runs in a browser that shows them.
    const b2 = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      const p2 = await b2.newPage({ viewport: { width: 1400, height: 700 } });
      await p2.goto(`${BASE}?mode=split`);
      await p2.waitForFunction(() => !!window.__mdr?.app, null, { timeout: 60000 });
      await p2.evaluate(() => window.__mdr.app.editor.view.focus());
      await p2.keyboard.press('Meta+Shift+KeyP');
      await p2.waitForSelector('.mdr-palette:not([hidden])');
      await p2.waitForTimeout(150);
      const g = await p2.evaluate(() => { const l = document.querySelector('.mdr-palette__list'); const r = l.getBoundingClientRect(); return { sb: l.offsetWidth - l.clientWidth, right: r.right, top: r.top, scrollTop: l.scrollTop }; });
      if (g.sb > 0) {
        const x = g.right - g.sb / 2 - 1;
        await p2.mouse.move(x, g.top + 12);
        await p2.mouse.down();
        await p2.mouse.move(x, g.top + 92, { steps: 8 });
        await p2.mouse.up();
        await p2.waitForTimeout(150);
        const a = await p2.evaluate(() => ({ scrollTop: document.querySelector('.mdr-palette__list').scrollTop, input: document.activeElement === document.querySelector('.mdr-palette__input'), open: !document.querySelector('.mdr-palette').hidden }));
        ok(a.scrollTop > g.scrollTop + 20 && a.input && a.open, `§6 a drag of the palette list's scrollbar (${g.sb} px wide) still scrolls it; the palette stays with the field focused`, { before: g.scrollTop, ...a });
      } else ok(false, "§6 setup: the palette's list shows a classic scrollbar in a browser that does not hide them", g);
    } finally {
      await b2.close();
    }
  });

  // Fix round 4f (v4e:check, mutant MPa6): a press held across the palette's close and reopen never acts on its release.
  // Fix round 4g (v4f:check's heldprobe P1 and P3, mutants MX1 and MX1b): whatever closes it, not only Escape — Enter on
  // 查找 (edit.find, an editor command: the palette closes with close(true) and 查找 opens with the keyboard in its
  // field), or ⌘, (设置 opens as the palette closes; Escape then closes 设置).
  // [how it closes while the button is held, the name's middle part, the commands run, where Escape leaves the keyboard]
  const HELD6 = [
    ['escape', 'Escape while it is held, ⌘⇧P while it is still held, then the release on the backdrop', 'view.palette', 'the editor'],
    ['escape-second', 'Escape while it is held, the release while it is closed, then a second middle press on the page held while ⌘⇧P opens it, released on the backdrop', 'view.palette', 'the editor'],
    ['enter-find', '查找 (an editor command) run from it with Enter while it is held, ⌘⇧P while it is still held, then the release on the backdrop', 'edit.find,view.palette', 'the find field'],
    ['settings', '⌘, while it is held (设置 opens as the palette closes), Escape on 设置, ⌘⇧P while it is still held, then the release on the backdrop', 'view.settings,view.palette', 'the editor'],
  ];
  const RAN6 = { 'view.palette': "⌘⇧P's", 'edit.find,view.palette': "查找's and ⌘⇧P's", 'view.settings,view.palette': "设置's and ⌘⇧P's" };
  const SETUP6 = {
    escape: 'Escape closes it while the button is held (the editor has the keyboard)',
    'enter-find': "Enter runs 查找 and closes it while the button is held (查找's field has the keyboard)",
    settings: '⌘, opens 设置 and closes it while the button is held, Escape closes 设置 (the editor has the keyboard)',
  };
  await section('§6 a press held across the palette closing and opening again', async () => {
    for (const [how, what, ran, back] of HELD6) {
      const name = `§6 the palette: a middle press on its backdrop over the editor's text, ${what}`;
      await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
      await page.evaluate(() => {
        const v = window.__mdr.app.editor.view;
        v.focus();
        v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
      });
      await page.keyboard.press('Meta+Shift+KeyP');
      await page.waitForSelector('.mdr-palette:not([hidden])');
      await page.waitForTimeout(150);
      const pt = await pointOver('palette', '.cm-line:nth-child(n+12)');
      if (!pt) {
        ok(false, `${name}: setup — a point of the editor's text outside the box, with the backdrop on top there`);
        await closeAll();
        continue;
      }
      await page.mouse.move(pt.x, pt.y);
      await page.waitForTimeout(100);
      await spyOn6();
      await page.mouse.down({ button: 'middle' });
      await page.waitForTimeout(80);
      let picked = null;
      let mid = null;
      if (how === 'enter-find') {
        await page.keyboard.type('edit.find');
        await page.waitForTimeout(100);
        picked = await page.evaluate(() => document.querySelector('.mdr-palette__item.is-active')?.dataset.cmd ?? null);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.cm-panels-top .cm-search');
      } else if (how === 'settings') {
        await page.keyboard.press('Meta+Comma');
        await page.waitForSelector('.mdr-settings');
        await raf2(page);
        mid = await s6();
        await page.keyboard.press('Escape');
        await page.waitForSelector('.mdr-settings', { state: 'detached' });
      } else await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const closed = await s6();
      if (how === 'escape-second') {
        await page.mouse.up({ button: 'middle' });
        await page.waitForTimeout(100);
        await page.mouse.down({ button: 'middle' });
        await page.waitForTimeout(80);
      }
      await page.keyboard.press('Meta+Shift+KeyP');
      await page.waitForSelector('.mdr-palette:not([hidden])');
      await page.waitForTimeout(150);
      const reopened = await s6();
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('mdr-palette') ?? false, pt);
      await page.mouse.up({ button: 'middle' });
      await page.waitForTimeout(400);
      const after = await s6();
      const spy = await spyOff6();
      await page.keyboard.type('k');
      await page.waitForTimeout(150);
      const keyed = await s6();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const escaped = await s6();
      const onBackdrop = spy.ev.filter((x) => /^(mousedown|contextmenu)@P-backdrop/.test(x));
      const closedOk = how === 'enter-find' ? picked === 'edit.find' && closed.focus === 'the find field'
        : how === 'settings' ? !mid.palette && mid.settings && mid.focus.startsWith('设置') && !closed.settings && closed.focus === 'the editor'
          : closed.focus === 'the editor';
      ok(!closed.palette && closedOk && reopened.palette && reopened.focus === "the palette's input" && hit,
        `${name}: setup — ${SETUP6[how === 'escape-second' ? 'escape' : how]}, ⌘⇧P opens it again, the release is over its backdrop`,
        { pt, picked, mid: mid && { palette: mid.palette, settings: mid.settings, focus: mid.focus }, closed: { palette: closed.palette, settings: closed.settings, focus: closed.focus }, reopened: { palette: reopened.palette, focus: reopened.focus }, hit });
      const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(reopened[k]));
      ok(after.palette && changed.length === 0 && spy.ran.join() === ran && onBackdrop.length > 0 && onBackdrop.every((x) => x.endsWith('!')),
        `${name}: the release answers nothing — the palette stays up with the keyboard in its search field, nothing changes behind it, no command runs but ${RAN6[ran]}, every mousedown on its backdrop is prevented`,
        { changed, after: { palette: after.palette, focus: after.focus, sel: after.sel, pval: after.pval }, ran: spy.ran, ev: spy.ev.join(' ') });
      ok(keyed.palette && keyed.pval === 'k' && keyed.text === reopened.text && !escaped.palette && escaped.focus === back,
        `${name}: a letter typed next lands in its field, and Escape then closes it with the focus back in ${back === 'the editor' ? 'the editor' : "查找's field"}`,
        { keyed: { palette: keyed.palette, pval: keyed.pval }, escaped: { palette: escaped.palette, focus: escaped.focus } });
    }
    await closeAll();
  });

  // Fix round 4g (v4f:check's heldprobe P4–P6, mutants MX2, MX3 and MX3b): a middle press held on the backdrop of the
  // question, the palette or 设置, over the editor's text (the keyboard in the editor before the overlay opened), while
  //   - the keyboard's menu key sends a contextmenu to the focused element in the box: that does not drop the press,
  //     whose release on the backdrop then answers as Escape does;
  //   - a right press inside the box (the question's text, a palette item, 设置's title): that drops the press, whose
  //     release on the backdrop answers nothing; the overlay stays up and Escape then answers it;
  //   - a left press on the backdrop: that drops the press and acts at once, as Escape; the overlay is gone right after
  //     its mousedown.
  // Each against Escape in the same state.
  const HOLD6 = [
    ['menu-key', "the keyboard's menu key while it is held (a contextmenu on the focused element in the box), then the release on the backdrop"],
    ['right-inside', 'a right press inside the box while it is held, then the release on the backdrop'],
    ['left', 'a left press on the backdrop while it is held, then both released'],
  ];
  const INSIDE6 = { question: '.mdr-dialog__text', palette: '.mdr-palette__item', settings: '.mdr-settings__title' };
  await section('§6 a press held while the menu key, a right press inside the box or a left press on the backdrop comes', async () => {
    for (const overlay of ['question', 'palette', 'settings']) {
      const upOf = (s) => (overlay === 'question' ? s.question : overlay === 'palette' ? s.palette : s.settings);
      const runs = {};
      for (const how of ['Escape', ...HOLD6.map(([h]) => h)]) {
        await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
        await page.evaluate(() => { window.__mdr.app.theme.set('system'); window.__mdr.app.typography.resetWindow(); });
        if (overlay === 'question') await dirty();
        await page.evaluate(() => {
          const v = window.__mdr.app.editor.view;
          v.focus();
          v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
        });
        await panesAtTop();
        if (overlay === 'question') {
          await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
          await page.waitForSelector('.mdr-dialog');
        } else if (overlay === 'palette') {
          await page.keyboard.press('Meta+Shift+KeyP');
          await page.waitForSelector('.mdr-palette:not([hidden])');
        } else {
          await page.keyboard.press('Meta+Comma');
          await page.waitForSelector('.mdr-settings');
          await raf2(page);
        }
        await page.waitForTimeout(200);
        const before = await s6();
        await spyOn6();
        let pt = null;
        let inPt = null;
        let held = null; // the state just before the release (after the left press's mousedown, for 'left')
        if (how === 'Escape') await page.keyboard.press('Escape');
        else {
          pt = await pointOver(overlay, '.cm-line:nth-child(n+12)');
          if (pt) {
            await page.mouse.move(pt.x, pt.y);
            await page.waitForTimeout(100);
            await page.mouse.down({ button: 'middle' });
            await page.waitForTimeout(80);
            if (how === 'menu-key') {
              await page.keyboard.press('ContextMenu');
              await page.waitForTimeout(150);
            } else if (how === 'right-inside') {
              inPt = await page.evaluate((sel) => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return { x: Math.round(r.left + Math.min(r.width / 2, 30)), y: Math.round(r.top + r.height / 2) };
              }, INSIDE6[overlay]);
              await page.mouse.move(inPt.x, inPt.y, { steps: 3 });
              await page.mouse.down({ button: 'right' });
              await page.waitForTimeout(80);
              await page.mouse.up({ button: 'right' });
              await page.waitForTimeout(80);
              await page.mouse.move(pt.x, pt.y, { steps: 3 });
              await page.waitForTimeout(80);
            } else {
              await page.mouse.down({ button: 'left' });
              await page.waitForTimeout(60);
              held = await s6();
              await page.mouse.up({ button: 'left' });
              await page.waitForTimeout(80);
            }
            held ??= await s6();
            await page.mouse.up({ button: 'middle' });
          }
        }
        await page.waitForTimeout(400);
        const after = await s6();
        const spy = await spyOff6();
        let escaped = null;
        if ((how === 'right-inside' || (overlay !== 'palette' && how !== 'Escape')) && upOf(after)) {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(250);
          escaped = await s6();
        }
        await page.keyboard.type('k');
        await page.waitForTimeout(250);
        const keyed = await s6();
        runs[how] = { pt, inPt, before, held, after, escaped, ran: spy.ran, ev: spy.ev, page: spy.page, lands: landed(escaped ?? after, keyed) };
      }
      const e = runs.Escape;
      const same = (s, winSel = true) => ({ sel: s.sel, ...(winSel ? { winSel: s.winSel } : {}), text: s.text, title: s.title, theme: s.theme, size: s.size, find: s.find, pval: s.pval, picker: s.picker });
      const answers = overlay === 'question' ? 'answers 取消' : 'closes';
      // A question and 设置 (CONTRACT §12.7, since the outside-press round): no press outside does anything, whatever
      // comes while it is held; Escape then answers. Their setup checks are the palette's.
      const shield = overlay !== 'palette';
      for (const [how, what] of HOLD6) {
        const r = runs[how];
        const name = `§6 ${NAME6[overlay]} backdrop, a middle press over the editor's text, ${what}`;
        if (!r.pt) {
          ok(false, `${name}: setup — a point of the editor's text outside the box, with the backdrop on top there`, r.pt);
          continue;
        }
        const ev = r.ev.join(' ');
        if (shield) {
          if (how === 'menu-key') {
            const menus = r.ev.filter((x) => x.startsWith('contextmenu@'));
            ok(upOf(r.held) && menus.length === 1 && /\/-1!?$/.test(menus[0]) && !/backdrop/.test(menus[0]),
              `${name}: setup — the menu key sends one contextmenu, to the focused element in the box (button -1), and the overlay is still up`, { menus, ev });
          } else if (how === 'right-inside') {
            ok(upOf(r.held) && r.ev.some((x) => /^mousedown@(?!.-backdrop).*\/2/.test(x)),
              `${name}: setup — the right press's mousedown lands inside the box (${INSIDE6[overlay]}), and the overlay is still up`, { inPt: r.inPt, ev });
          }
          ok(upOf(r.held) && upOf(r.after) && r.ran.length === 0 && r.page.length === 0 && JSON.stringify(same(r.after, false)) === JSON.stringify(same(r.before, false)) && (how === 'right-inside' || r.after.focus === r.before.focus),
            `${name}: nothing — the overlay stays up${how === 'right-inside' ? '' : ' with the keyboard where it was'}, nothing changes behind it, no command runs, no event of the presses reaches the page`,
            { ran: r.ran, page: r.page, before: { focus: r.before.focus, ...same(r.before, false) }, held: { up: upOf(r.held), focus: r.held.focus }, after: { up: upOf(r.after), focus: r.after.focus, ...same(r.after, false) }, ev });
          ok(!!r.escaped && !upOf(r.escaped) && r.escaped.focus === e.after.focus && JSON.stringify(same(r.escaped, false)) === JSON.stringify(same(e.after, false)),
            `${name}: Escape then ${answers === 'closes' ? 'closes it' : 'answers 取消'}, the focus where Escape alone leaves it (${e.after.focus})`,
            { escaped: r.escaped && { up: upOf(r.escaped), focus: r.escaped.focus, ...same(r.escaped, false) } });
        } else if (how === 'menu-key') {
          const menus = r.ev.filter((x) => x.startsWith('contextmenu@'));
          ok(upOf(r.held) && menus.length === 1 && /\/-1!?$/.test(menus[0]) && !/backdrop/.test(menus[0]),
            `${name}: setup — the menu key sends one contextmenu, to the focused element in the box (button -1), and the overlay is still up`, { menus, ev });
          ok(!upOf(r.after) && r.ran.length === 0 && r.after.focus === e.after.focus && JSON.stringify(same(r.after)) === JSON.stringify(same(e.after)),
            `${name}: the press is not dropped — its release on the backdrop ${answers} as Escape does, the focus ends where Escape leaves it (${e.after.focus}), nothing else changes, no command runs`,
            { ran: r.ran, escape: { focus: e.after.focus, ...same(e.after) }, press: { up: upOf(r.after), focus: r.after.focus, ...same(r.after) }, ev });
        } else if (how === 'right-inside') {
          ok(upOf(r.held) && r.ev.some((x) => /^mousedown@(?!.-backdrop).*\/2/.test(x)),
            `${name}: setup — the right press's mousedown lands inside the box (${INSIDE6[overlay]}), and the overlay is still up`, { inPt: r.inPt, ev });
          ok(upOf(r.after) && r.ran.length === 0 && JSON.stringify(same(r.after, false)) === JSON.stringify(same(r.before, false)),
            `${name}: the right press drops it — the release on the backdrop answers nothing, the overlay stays up, nothing changes behind it, no command runs`,
            { ran: r.ran, before: same(r.before, false), after: { up: upOf(r.after), focus: r.after.focus, ...same(r.after, false) }, ev });
          ok(!!r.escaped && !upOf(r.escaped) && r.escaped.focus === e.after.focus && JSON.stringify(same(r.escaped, false)) === JSON.stringify(same(e.after, false)),
            `${name}: Escape then ${answers === 'closes' ? 'closes it' : 'answers 取消'}, the focus where Escape leaves it (${e.after.focus})`,
            { escaped: r.escaped && { up: upOf(r.escaped), focus: r.escaped.focus, ...same(r.escaped, false) } });
        } else {
          ok(!upOf(r.held) && r.ran.length === 0,
            `${name}: the left press drops it and acts at once — the overlay is gone right after its mousedown, no command runs`, { held: { up: upOf(r.held), focus: r.held.focus }, ran: r.ran, ev });
          ok(r.after.focus === e.after.focus && JSON.stringify(same(r.after)) === JSON.stringify(same(e.after)),
            `${name}: the focus ends where Escape leaves it (${e.after.focus}), and nothing else changes once both buttons are up`,
            { escape: { focus: e.after.focus, ...same(e.after) }, press: { focus: r.after.focus, ...same(r.after) } });
        }
        ok(r.lands === e.lands, `${name}: a letter typed next lands where it does after Escape: ${e.lands}`, { escape: e.lands, press: r.lands });
      }
    }
    await closeAll();
  });

  // ---- 7. fix round 4e: the keyboard stays in a question and in the palette, and the topmost overlay owns the app's keys
  // wherever the focus is.
  const k7 = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      const app = window.__mdr.app;
      const pal = document.querySelector('.mdr-palette');
      const where = !a || a === document.body ? 'body'
        : a.closest('.mdr-dialog') ? (a.classList.contains('mdr-dialog') ? 'the question (its box)' : `the question: ${a.textContent}`)
        : a.classList.contains('mdr-palette__input') ? "the palette's input"
        : a.closest('.mdr-palette') ? `the palette: ${String(a.className).split(' ')[0]}`
        : a.closest('.mdr-settings') ? '设置'
        : a.classList.contains('cm-content') ? 'the editor'
        : `${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]} "${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 8)}"`;
      return {
        focus: where,
        text: app.getText(),
        title: document.title,
        size: app.typography.state().size,
        theme: app.theme.get(),
        mode: app.layout.getMode(),
        picker: window.__pickerCalls,
        question: !!document.querySelector('.mdr-dialog'),
        palette: !!pal && !pal.hidden,
        pval: pal && !pal.hidden ? document.querySelector('.mdr-palette__input').value : null,
        settings: !!document.querySelector('.mdr-settings'),
        active: pal && !pal.hidden ? document.querySelector('.mdr-palette__item.is-active')?.dataset.cmd ?? null : null,
      };
    });
  const behind = (s) => ({ text: s.text, title: s.title, size: s.size, theme: s.theme, mode: s.mode, picker: s.picker });
  const open7 = async (overlay) => {
    await resetApp({ w: 1400, h: 900, mode: 'split', toc: true });
    await page.evaluate(() => { window.__mdr.app.typography.resetWindow(); window.__mdr.app.theme.set('system'); });
    if (overlay === 'question') await dirty();
    await page.evaluate(() => {
      const v = window.__mdr.app.editor.view;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
    });
    if (overlay === 'question') {
      await drop('dropped.md', 'text/markdown', '# Dropped\n');
      await page.waitForSelector('.mdr-dialog');
    } else if (overlay === 'palette') {
      await page.keyboard.press('Meta+Shift+KeyP');
      await page.waitForSelector('.mdr-palette:not([hidden])');
    } else {
      await page.keyboard.press('Meta+Comma');
      await page.waitForSelector('.mdr-settings');
      await raf2(page);
    }
    await page.waitForTimeout(150);
  };
  await section('§7 Tab stays in the overlay', async () => {
    // ⌥Tab is Tab to Chromium on macOS (it moves the focus too, links included), so it is trapped the same way.
    const TABS7 = [['Tab', 'Tab', false], ['Shift-Tab', 'Shift+Tab', true], ['⌥Tab', 'Alt+Tab', false], ['⇧⌥Tab', 'Shift+Alt+Tab', true]];
    for (const overlay of ['question', 'palette']) {
      for (const [tabName, tabKeys, shift] of TABS7) {
        for (const n of [1, 2, 3, 4]) {
          const name = `§7 ${overlay === 'question' ? 'the discard question' : 'the palette'}, ${tabName} ×${n}`;
          await open7(overlay);
          const s0 = await k7();
          const path = [];
          for (let i = 0; i < n; i++) {
            await page.keyboard.press(tabKeys);
            await page.waitForTimeout(60);
            path.push((await k7()).focus);
          }
          const inside = overlay === 'question' ? (f) => /^the question: (取消|丢弃)$/.test(f) : (f) => f === "the palette's input";
          // The question cycles 取消 ⇄ 丢弃 (取消 has the focus first: a destructive question).
          const expected = overlay === 'question' ? Array.from({ length: n }, (_, i) => ((i + 1) % 2 === 1 ? 'the question: 丢弃' : 'the question: 取消')) : Array(n).fill("the palette's input");
          ok(path.every(inside) && JSON.stringify(path) === JSON.stringify(expected), `${name}: the focus stays ${overlay === 'question' ? 'on its buttons, round' : 'in the search field'}`, { path, expected });
          await page.evaluate(() => { const reg = window.__mdr.app.registry; window.__spy7 = { ran: [], run: reg.run }; reg.run = function (id, ...r) { window.__spy7.ran.push(id); return window.__spy7.run.call(this, id, ...r); }; });
          const steps = [];
          for (const [label, keys] of [['⌘B', 'Meta+KeyB'], ['⌘=', 'Meta+Equal'], ['⌘O', 'Meta+KeyO'], ['a letter', 'k']]) {
            const a = await k7();
            if (keys === 'k') await page.keyboard.type('k');
            else await page.keyboard.press(keys);
            await page.waitForTimeout(120);
            const b = await k7();
            const up = overlay === 'question' ? b.question : b.palette;
            const field = keys === 'k' && overlay === 'palette' ? b.pval === `${a.pval}k` : b.pval === a.pval;
            steps.push({ label, ok: up && b.focus === a.focus && JSON.stringify(behind(b)) === JSON.stringify(behind(a)) && field, focus: b.focus, pval: b.pval, up });
          }
          const ran = await page.evaluate(() => window.__spy7.ran.slice());
          ok(steps.every((x) => x.ok) && ran.length === 0, `${name}, then ⌘B, ⌘=, ⌘O and a letter: nothing behind changes (the document, its title, the size, the theme, the mode, no file picker), no command runs, the overlay stays up with the focus where it was${overlay === 'palette' ? ' (the letter in its field)' : ''}`, { steps, ran });
          // Enter is the overlay's own: the question answers with the button that has the focus; the palette runs its
          // selected item (the field cleared first).
          if (overlay === 'palette') {
            await page.keyboard.press('Backspace');
            await page.waitForTimeout(60);
          }
          const a = await k7();
          await page.keyboard.press('Enter');
          await page.waitForTimeout(400);
          const b = await k7();
          const ranEnter = await page.evaluate(() => { const s = window.__spy7; window.__mdr.app.registry.run = s.run; delete window.__spy7; return s.ran; });
          if (overlay === 'question') {
            const discard = a.focus === 'the question: 丢弃';
            ok(!b.question && (discard ? b.title === 'dropped.md' && b.text.startsWith('# Dropped') : b.text === s0.text && b.title === s0.title) && ranEnter.length === 0,
              `${name}, then Enter: the question answers with the button that has the focus (${a.focus.slice(14)}), nothing else runs`, { focus: a.focus, title: b.title, ran: ranEnter });
          } else {
            ok(!b.palette && ranEnter.length === 1 && ranEnter[0] === a.active, `${name}, then Enter: the palette runs its selected item (${a.active}), nothing else`, { active: a.active, ran: ranEnter });
          }
        }
      }
    }
  });
  await section('§7 the topmost overlay owns the keys', async () => {
    for (const overlay of ['question', 'palette', 'settings']) {
      const name = `§7 ${overlay === 'question' ? 'the discard question' : overlay === 'palette' ? 'the palette' : '设置'} open, the focus on <body>`;
      await open7(overlay);
      await page.evaluate(() => document.activeElement?.blur());
      await page.evaluate(() => { const reg = window.__mdr.app.registry; window.__spy7 = { ran: [], run: reg.run }; reg.run = function (id, ...r) { window.__spy7.ran.push(id); return window.__spy7.run.call(this, id, ...r); }; });
      const steps = [];
      for (const [label, keys] of [['⌘B', 'Meta+KeyB'], ['⌘=', 'Meta+Equal'], ['⌘O', 'Meta+KeyO'], ['⌘Z', 'Meta+KeyZ'], ['⌘/', 'Meta+Slash']]) {
        const a = await k7();
        await page.keyboard.press(keys);
        await page.waitForTimeout(120);
        const b = await k7();
        const up = overlay === 'question' ? b.question : overlay === 'palette' ? b.palette : b.settings;
        steps.push({ label, ok: up && b.focus === 'body' && JSON.stringify(behind(b)) === JSON.stringify(behind(a)), focus: b.focus, up, changed: Object.keys(behind(a)).filter((k) => behind(a)[k] !== behind(b)[k]) });
      }
      const ran = await page.evaluate(() => { const s = window.__spy7; window.__mdr.app.registry.run = s.run; delete window.__spy7; return s.ran; });
      ok(steps.every((x) => x.ok) && ran.length === 0, `${name}: ⌘B, ⌘=, ⌘O, ⌘Z and ⌘/ do nothing behind it (no edit, no undo, no size, no file picker, no mode change), no command runs`, { steps, ran });
    }
    // The palette topmost: ⌘, from <body> opens 设置 (the one key that runs; the command closes the palette).
    await open7('palette');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Meta+Comma');
    await page.waitForTimeout(300);
    const s = await k7();
    ok(!s.palette && s.settings, '§7 the palette open, the focus on <body>: ⌘, closes it and opens 设置', s);
    await closeAll();
  });

  // ---- 8. the outside-press round (CONTRACT §12.7, §12.10): a real double-click outside an overlay (page.mouse.dblclick:
  // the second press's mousedown has detail 2). Until then the first press answered a question or closed the overlay and
  // the second landed on what lay under the pointer: it selected a word of the editor's text, ran a toolbar button,
  // ticked a preview task box. A single click at the same point with no overlay up must change something there (the
  // place is live).
  const DOC8 = ['# 双击测试', '', ...Array.from({ length: 30 }, (_, i) => [`## 第 ${i + 1} 节`, '', `- [ ] 任务 ${i + 1} 这是一个足够长的任务`, '', `para ${i + 1} 这是第 ${i + 1} 节的正文，足够长以便占满编辑器的宽度。para`, '']).flat()].join('\n');
  const P8 = [
    ["the editor's text", '.cm-line:nth-child(n+12)'],
    ['a toolbar button (加粗)', '.mdr-toolbar [data-cmd="edit.bold"]'],
    ['a preview task box', '.mdr-preview input[type=checkbox]'],
  ];
  const ready8 = async (overlay) => {
    await resetApp({ w: 1400, h: 900, mode: 'split', toc: true, doc: DOC8 });
    await page.evaluate(() => { window.__mdr.app.theme.set('system'); window.__mdr.app.typography.resetWindow(); });
    if (overlay === 'question') await dirty();
    await page.evaluate(() => {
      const v = window.__mdr.app.editor.view;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(5).from + 3 } });
    });
    await panesAtTop();
    if (overlay === 'question') {
      await drop('dropped.md', 'text/markdown', '# Dropped\n\ndropped text\n');
      await page.waitForSelector('.mdr-dialog');
    } else if (overlay === 'palette') {
      await page.keyboard.press('Meta+Shift+KeyP');
      await page.waitForSelector('.mdr-palette:not([hidden])');
    } else if (overlay === 'settings') {
      await page.keyboard.press('Meta+Comma');
      await page.waitForSelector('.mdr-settings');
      await raf2(page);
    }
    await page.waitForTimeout(200);
  };
  await section('§8 a double-click outside', async () => {
    const pts = {};
    for (const overlay of ['question', 'palette', 'settings']) {
      const upIn = (s) => (overlay === 'question' ? s.question : overlay === 'palette' ? s.palette : s.settings);
      const sameS = (s) => ({ sel: s.sel, winSel: s.winSel, text: s.text, title: s.title, theme: s.theme, size: s.size, find: s.find, picker: s.picker });
      for (const [place, sel] of P8) {
        const name = `§8 ${NAME6[overlay]} backdrop, a double-click over ${place}`;
        await ready8(overlay);
        const before = await s6();
        const pt = await pointOver(overlay, sel);
        if (!pt) {
          ok(false, `${name}: setup — a point of ${place} outside the box, with the backdrop on top there`);
          continue;
        }
        pts[place] ??= pt;
        await spyOn6();
        await page.mouse.dblclick(pt.x, pt.y);
        await page.waitForTimeout(400);
        const mid = await s6();
        const spy = await spyOff6();
        const downs = spy.ev.filter((x) => x.startsWith('mousedown@'));
        ok(downs.length === 2, `${name}: setup — two presses`, { ev: spy.ev.join(' ') });
        if (overlay === 'palette') {
          ok(!mid.palette && mid.focus === 'the editor' && JSON.stringify(sameS(mid)) === JSON.stringify(sameS(before)) && spy.ran.length === 0 && spy.page.length === 0,
            `${name}: the first press closes it as Escape does (the focus back in the editor); the second reaches nothing — no word selected, no command, no task ticked, the document as it was, no event of either press reaches the page`,
            { pt, focus: mid.focus, ran: spy.ran, page: spy.page, changed: Object.keys(sameS(before)).filter((k) => JSON.stringify(sameS(before)[k]) !== JSON.stringify(sameS(mid)[k])), ev: spy.ev.join(' ') });
        } else {
          ok(upIn(mid) && mid.focus === before.focus && JSON.stringify(sameS(mid)) === JSON.stringify(sameS(before)) && spy.ran.length === 0 && spy.page.length === 0,
            `${name}: nothing — ${overlay === 'question' ? 'the question stays up' : '设置 stays open'} with the keyboard where it was (${before.focus}); no word selected, no command, no task ticked, the document as it was, no event of either press reaches the page`,
            { pt, up: upIn(mid), focus: mid.focus, ran: spy.ran, page: spy.page, changed: Object.keys(sameS(before)).filter((k) => JSON.stringify(sameS(before)[k]) !== JSON.stringify(sameS(mid)[k])), ev: spy.ev.join(' ') });
          await page.keyboard.press('Escape');
          await page.waitForTimeout(250);
          const esc = await s6();
          ok(!upIn(esc) && esc.focus === 'the editor' && esc.text === before.text,
            `${name}: Escape then ${overlay === 'question' ? 'answers 取消' : 'closes it'}, the focus back in the editor`, { up: upIn(esc), focus: esc.focus });
        }
      }
    }
    // The places are live: with no overlay up, one click at the same point changes something there.
    for (const [place, sel] of P8) {
      const pt = pts[place];
      if (!pt) continue;
      await ready8(null);
      const before = await s6();
      const hit = await page.evaluate(([x, y, sel]) => !!document.elementFromPoint(x, y)?.closest(sel), [pt.x, pt.y, sel]);
      await spyOn6();
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(400);
      const after = await s6();
      const spy = await spyOff6();
      const changed = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      ok(hit && (spy.ran.length > 0 || changed.includes('text') || changed.includes('sel')),
        `§8 control: with no overlay up, a click at that point of ${place} acts there (a command runs, the document or the caret changes)`, { pt, hit, ran: spy.ran, changed });
    }
    await closeAll();
  });

  await page.evaluate(() => window.__mdr.app.theme.set('system'));
  ok(errors.length === 0, 'no page errors', errors);
} catch (err) {
  failures++;
  console.log('FAIL', err);
} finally {
  await browser.close();
}
console.log(failures ? `${failures} FAILED` : 'all ok', `— screenshots in ${OUT}`);
process.exit(failures ? 1 : 0);
