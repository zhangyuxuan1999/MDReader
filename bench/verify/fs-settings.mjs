// bench/verify/fs-settings.mjs — the 设置 panel (CONTRACT §12.6, src/app/settingsPanel.ts) on the live dev page in
// Chromium. It does not need App's wiring: the panel is created through a dynamic import of the source module with
// the app's own theme (__mdr.app.theme), the app's typography when AppHandle has one, else a createTypography()
// instance (else a stand-in writing the same --mdr-content-* variables), and anchor = the toolbar's rect. Checks:
//   1. keyboard only: open focuses the root; the Tab order; Tab / Shift-Tab wrap; the arrow keys in the 主题 and 行高
//      groups change the theme / the preview's line height; + and the number field (Enter) change the preview text
//      behind the panel; ⌘, keeps it open; Escape closes it and the focus goes back to the editor;
//   2. a click on the hint text or on the 文字 heading keeps the focus in the panel: Escape still closes it, and ⌘O /
//      ⇧⌘L do nothing behind it (shortcuts.ts OWNED_BY_OVERLAY);
//   3. light and dark at 640×420 (centred; the body scrolls), 1000×700 and 1400×900 (under the toolbar at the right;
//      share of the reading column left visible): nothing clipped, 13px text; one screenshot each, plus the 640×420
//      body scrolled to its end and a 1000×700 shot with the window-size line, the custom field and its note.
//   4. focus at close, with App's own panel (⌘,) and the palette (⇧⌘P), 分栏, 预览可编辑 off: the reader wheels the
//      preview and clicks its text (the focus stays on <body>), opens and closes — Escape, 完成, or (the palette) a
//      click outside; a click outside 设置 does nothing (CONTRACT §12.7, since the outside-press round: it stays open
//      with the keyboard) and Escape then closes it. The focus stays on <body>; Space and PageDown never edit the
//      document (no 未保存) and nothing jumps back; after Escape alone they page the preview (after 完成 / a click
//      outside they may do nothing). The editor focused before ⌘,
//      gets the focus back; ⌘B after a close from <body> still bolds (and is undone). A toast raised while 设置 is open
//      is above its backdrop: its × takes the click, the panel stays open with the keyboard. The wheel stays blocked.
//      A live preview-edit session (预览可编辑 on; medium.md, the preview at about 3000 px, CodeMirror's caret on line 1,
//      or already in the session's block) when ⌘, or ⇧⌘P opens: the open ends it and its block stays, no longer
//      editable. Closed by Escape, 完成 or a click outside then Escape (the palette: Escape, a click outside), then Space and three
//      letters: in 分栏 and 预览, whether the session wrote a letter or nothing and wherever CodeMirror's caret is (fix
//      round 3), the focus stays on <body>, the caret does not move, nothing is typed, nothing jumps, and after Escape
//      Space pages the preview. The same after a letter typed in the 3rd item of a 120-item list (round 2 sent the next
//      keys to the list's end, both panes jumping about 2900 px). 标题 1 and 加粗 chosen in the palette from such a block
//      change that block (its first line, or the caret's line when the session wrote), never line 1, and nothing jumps.
//      预览 with 标题 1 is a counted check (CONTRACT §12.11): listed dimmed, Enter does nothing, the palette stays open
//      (up to 0.3.0 an INFO line, not counted). ⌘Z puts the text back.
//   5. 分栏 with the TOC closed, light and dark at 760×600, 1000×700 and 1440×900: App's panel hangs over the editor
//      (12 px in from its left edge, 8 px under the toolbar), unclipped, and the preview's text column stays ≥ 60 %
//      in view; one screenshot each.
//   6. a markdown file dropped while 设置 (⌘,) or the palette (⇧⌘P) is open (fix round 4), on what is under the pointer
//      there (the panel's backdrop, the palette), in 分栏 and 预览, with this window's temporary size at +1: a clean
//      document → the overlay closes and the file is shown, the editor has the focus in 分栏 and nothing in 预览 (a typed
//      letter goes into the new document in 分栏, nowhere in 预览); a dirty one → the 丢弃 question first, with the
//      overlay still open under it; 取消 leaves the overlay open with the focus inside it and the document as it was
//      (Escape then closes it), 丢弃 closes it and shows the file. The window keeps its mode and its size. (A synthetic
//      drop event with a real DataTransfer: App's window-capture listener takes it as it takes the OS's.) Fix round 4b:
//      the question is answered with the mouse (page.mouse.click at the centre of 取消 / 丢弃, which elementFromPoint must
//      give back as that button: the question is drawn above the palette); the click runs no command (the registry is
//      watched) and changes nothing in the document; after 取消 the text and the editor's version are unchanged, the focus
//      is back in the palette's input (in the panel for 设置), and ⌘Z after Escape removes only the edit made before the
//      drop (the undo history is unchanged).
// Run: MDR_PORT=<dev server> node bench/verify/fs-settings.mjs [screenshot dir]   (default <os tmpdir>/mdr-fs-settings)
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
const OUT = process.argv[2] ?? join(tmpdir(), 'mdr-fs-settings');
mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (cond, what, detail) => {
  if (!cond) failures++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
};
const raf2 = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
let chooserOpened = false;
page.on('filechooser', () => {
  chooserOpened = true;
});

/** Creates window.__fs = { panel, typography, source } the way App wires the panel. */
const install = () =>
  page.evaluate(async () => {
    const { createSettingsPanel } = await import('/src/app/settingsPanel.ts');
    const typo = await import('/src/app/typography.ts');
    const app = window.__mdr.app;
    let typography = app.typography;
    let source = 'app';
    if (!typography) {
      try {
        typography = typo.createTypography();
        source = 'createTypography';
      } catch {
        // Stand-in (createTypography not implemented yet): size and line height only.
        const D = { fontSize: 16, lineHeight: 1.75, bodyFont: 'default', codeFont: 'default' };
        let prefs = { ...D };
        let offset = 0;
        const fns = new Set();
        const state = () => ({ prefs: { ...prefs }, offset, size: prefs.fontSize + offset });
        const css = () => {
          const st = document.documentElement.style;
          const size = prefs.fontSize + offset;
          if (size === 16) st.removeProperty('--mdr-content-font-size');
          else st.setProperty('--mdr-content-font-size', `${size}px`);
          if (prefs.lineHeight === 1.75) st.removeProperty('--mdr-content-line-height');
          else st.setProperty('--mdr-content-line-height', String(prefs.lineHeight));
        };
        const commit = (p, o) => {
          const before = JSON.stringify(state());
          prefs = p;
          offset = Math.min(32 - p.fontSize, Math.max(12 - p.fontSize, o));
          if (JSON.stringify(state()) === before) return;
          css();
          for (const f of [...fns]) f(state());
        };
        typography = {
          state,
          step: (d) => {
            const s = prefs.fontSize + offset + d;
            if (s >= 12 && s <= 32) commit(prefs, offset + d);
          },
          resetWindow: () => commit(prefs, 0),
          setPrefs: (p) => commit({ ...prefs, ...p }, 'fontSize' in p ? 0 : offset),
          resetPrefs: () => commit({ ...D }, 0),
          onChange: (f) => (fns.add(f), () => fns.delete(f)),
          setHooks() {},
          dispose() {},
        };
        source = 'stand-in';
      }
    }
    // previewEdit adapter over the running app: the bus announces the true state, the command flips it.
    let on = document.querySelector('[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true';
    const fns = new Set();
    const offBus = app.bus.on('previewEdit:changed', (v) => {
      on = v;
      for (const f of [...fns]) f(v);
    });
    const previewEdit = {
      isOn: () => on,
      set: (v) => {
        if (v !== on) app.registry.run('view.togglePreviewEdit');
      },
      onChange: (f) => (fns.add(f), () => fns.delete(f)),
    };
    const toolbar = document.querySelector('.mdr-toolbar');
    const panel = createSettingsPanel({
      overlay: document.querySelector('.mdr-overlay'),
      theme: app.theme,
      typography,
      previewEdit,
      anchor: () => toolbar.getBoundingClientRect(),
      // As App: 分栏 hangs the panel over the editor pane.
      align: () => (app.layout.getMode() === 'split' ? { left: document.querySelector('.mdr-pane--editor').getBoundingClientRect().left } : null),
      restoreFocus: () => document.querySelector('.cm-content')?.focus(),
    });
    window.__fs = { panel, typography, source, offBus };
    return source;
  });

/** The focused element, named the way a screen reader would introduce it. */
const focused = () =>
  page.evaluate(() => {
    const el = document.activeElement;
    const root = document.querySelector('.mdr-settings');
    if (!el || el === document.body) return 'body';
    if (el === root) return 'ROOT';
    if (!root?.contains(el)) return `outside:${el.className || el.tagName}`;
    const group = el.closest('[role="radiogroup"]');
    const groupName = group ? `${document.getElementById(group.getAttribute('aria-labelledby'))?.textContent}/` : '';
    const name = el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.textContent;
    return `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ''}:${groupName}${(name ?? '').trim()}`;
  });
const previewType = () =>
  page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.mdr-preview__body'));
    return { size: cs.fontSize, line: cs.lineHeight };
  });
const isOpen = () => page.evaluate(() => window.__fs.panel.isOpen());
const open = async () => {
  await page.evaluate(() => window.__fs.panel.open());
  await raf2(page);
};

try {
  await page.goto(`${BASE}?doc=/test-data/medium.md&mode=split`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__mdr?.app && window.__mdr.version() > 0 && !!document.querySelector('.mdr-preview__body .md-block'), null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const source = await install();
  console.log(`typography: ${source}`);

  // ---- 1. keyboard only
  await page.click('.cm-content');
  const cost = await page.evaluate(() => {
    const t0 = performance.now();
    window.__fs.panel.open();
    const t1 = performance.now();
    window.__fs.panel.close();
    const t2 = performance.now();
    window.__fs.panel.open();
    return { openMs: +(t1 - t0).toFixed(2), closeMs: +(t2 - t1).toFixed(2) };
  });
  console.log(`open (build, font probes, append, focus) ${cost.openMs} ms; close ${cost.closeMs} ms`);
  await raf2(page);
  ok((await focused()) === 'ROOT', 'open focuses the panel root', await focused());
  const options = await page.evaluate(() =>
    [...document.querySelectorAll('.mdr-settings__select')].map((s) => [...s.options].map((o) => o.text + (o.disabled ? ' [disabled]' : ''))),
  );
  console.log('options:', JSON.stringify(options));
  const kaiOff = options[0].includes('楷体（未安装） [disabled]');
  const kaiHint = await page.evaluate(() => [...document.querySelectorAll('.mdr-settings__note')].some((n) => n.offsetParent && n.textContent.startsWith('楷体')));
  ok(kaiOff === kaiHint, '楷体 is disabled exactly when its hint shows', { kaiOff, kaiHint });
  const order = [];
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    order.push(await focused());
  }
  const want = [
    'input[radio]:主题/跟随系统',
    'select[select-one]:正文字体',
    'select[select-one]:代码字体',
    'button[button]:减小默认字号',
    'input[number]:默认字号',
    'button[button]:增大默认字号',
    'input[radio]:行高/标准',
    'button[button]:将字体、默认字号、行高恢复为初始设置',
    'input[checkbox]:预览可编辑（实验性）',
    'button[button]:完成',
  ];
  ok(JSON.stringify(order.slice(0, 10)) === JSON.stringify(want), 'Tab order', order.slice(0, 10));
  ok(order[10] === want[0] && order[11] === want[1], 'Tab wraps from 完成 to the first control', order.slice(10, 12));
  for (let i = 0; i < 12 && (await focused()) !== want[0]; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  ok((await focused()) === want[9], 'Shift-Tab wraps from the first control to 完成', await focused());

  // Arrow keys in the 主题 group (from the first stop).
  await page.keyboard.press('Tab');
  const themes = [];
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) {
    await page.keyboard.press(k);
    themes.push(await page.evaluate(() => [window.__mdr.app.theme.get(), document.documentElement.dataset.theme].join('/')));
  }
  const sys = await page.evaluate(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  ok(JSON.stringify(themes) === JSON.stringify(['light/light', 'dark/dark', 'light/light', `system/${sys}`]), 'arrow keys walk 主题 and apply it', themes);

  // Arrow keys in the 行高 group: the preview's line height follows.
  while (!(await focused()).startsWith('input[radio]:行高')) await page.keyboard.press('Tab');
  const lh0 = await previewType();
  await page.keyboard.press('ArrowRight');
  const lh1 = await previewType();
  await page.keyboard.press('ArrowLeft');
  const lh2 = await previewType();
  ok(lh0.line === '28px' && lh1.line === '32px' && lh2.line === '28px', '行高 宽松 / 标准 by arrow keys changes the preview line height', [lh0.line, lh1.line, lh2.line]);

  // The size: + (Space), then the number field (typed, applied on Enter only).
  await page.keyboard.press('Shift+Tab');
  ok((await focused()) === 'button[button]:增大默认字号', 'Shift-Tab reaches 增大默认字号', await focused());
  await page.keyboard.press('Space');
  const s1 = await previewType();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('22');
  const s2 = await previewType();
  await page.keyboard.press('Enter');
  const s3 = await previewType();
  ok(s1.size === '17px' && s2.size === '17px' && s3.size === '22px', '+ and the number field (on Enter, not per keystroke) change the text behind', [s1.size, s2.size, s3.size]);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('16');
  await page.keyboard.press('Tab'); // blur applies too
  ok((await previewType()).size === '16px', 'blur applies the number', (await previewType()).size);
  await page.keyboard.press('Meta+Comma');
  ok((await isOpen()) && (await focused()) === 'button[button]:增大默认字号', '⌘, keeps the panel open and the focus where it is', await focused());
  await page.keyboard.press('Escape');
  const back = await page.evaluate(() => document.activeElement?.classList.contains('cm-content'));
  ok(!(await isOpen()) && back, 'Escape closes and the focus returns to the editor', back);

  // ---- 2. a click on the panel's text
  await open();
  await page.click('.mdr-settings__hint', { position: { x: 30, y: 6 } });
  ok((await focused()) === 'ROOT', 'a click on the hint text leaves the focus on the panel', await focused());
  await page.keyboard.press('Escape');
  ok(!(await isOpen()), 'Escape after that click closes the panel');
  await open();
  const theme0 = await page.evaluate(() => window.__mdr.app.theme.get());
  await page.getByRole('heading', { name: '文字' }).click();
  ok((await focused()) === 'ROOT', 'a click on the 文字 heading leaves the focus on the panel', await focused());
  // Every global shortcut ends in registry.run: record what runs while the keys are pressed.
  await page.evaluate(() => {
    const reg = window.__mdr.app.registry;
    const run = reg.run;
    window.__ran = [];
    reg.run = (id, ...rest) => {
      window.__ran.push(id);
      return run.call(reg, id, ...rest);
    };
    window.__unpatch = () => {
      reg.run = run;
    };
  });
  await page.keyboard.press('Meta+o');
  await page.keyboard.press('Meta+Shift+l');
  await page.waitForTimeout(400);
  const behind = await page.evaluate(() => {
    window.__unpatch();
    return { ran: window.__ran, theme: window.__mdr.app.theme.get() };
  });
  ok(!chooserOpened && behind.ran.length === 0 && behind.theme === theme0 && (await isOpen()), '⌘O / ⇧⌘L do nothing behind the panel', { chooserOpened, ...behind, theme0 });
  await page.keyboard.press('Escape');

  // ---- 3. placement, both themes, three sizes
  await page.evaluate(() => window.__mdr.mode('preview'));
  for (const theme of ['light', 'dark']) {
    for (const [w, h] of [[640, 420], [1000, 700], [1400, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate((t) => window.__mdr.app.theme.set(t), theme);
      await page.waitForTimeout(250);
      await open();
      const m = await page.evaluate(() => {
        const root = document.querySelector('.mdr-settings');
        const body = root.querySelector('.mdr-settings__body');
        const r = root.getBoundingClientRect();
        const col = document.querySelector('.mdr-preview__body').getBoundingClientRect();
        const bar = document.querySelector('.mdr-toolbar').getBoundingClientRect();
        const covered = Math.max(0, Math.min(col.right, r.right) - Math.max(col.left, r.left));
        // What a centred panel (the pre-challenge design) would have left visible, for comparison.
        const cw = Math.min(440, innerWidth - 32);
        const cl = (innerWidth - cw) / 2;
        const centredCovered = Math.max(0, Math.min(col.right, cl + cw) - Math.max(col.left, cl));
        return {
          centred: root.parentElement.classList.contains('is-centred'),
          rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
          toolbarBottom: Math.round(bar.bottom),
          scrolls: body.scrollHeight > body.clientHeight,
          bodyHeight: body.clientHeight,
          fontSize: getComputedStyle(root).fontSize,
          column: [Math.round(col.left), Math.round(col.right)],
          lineStartsVisible: r.left > col.left + 40,
          columnVisible: Math.round((100 * (col.width - covered)) / col.width),
          centredWouldLeave: Math.round((100 * (col.width - centredCovered)) / col.width),
          titleColour: getComputedStyle(root.querySelector('.mdr-settings__title')).color,
          background: getComputedStyle(root).backgroundColor,
        };
      });
      const inside = m.rect[0] >= 0 && m.rect[1] >= 0 && m.rect[2] <= w && m.rect[3] <= h;
      const placed = w < 720 ? m.centred : !m.centred && m.rect[1] === m.toolbarBottom + 8 && m.rect[2] === w - 12;
      ok(inside && placed && m.fontSize === '13px', `${theme} ${w}×${h}: placed, unclipped, 13px`, m);
      if (h <= 420) ok(m.scrolls, `${theme} ${w}×${h}: the body scrolls`, m.bodyHeight);
      if (w >= 720) {
        ok(
          m.lineStartsVisible && m.columnVisible >= 40 && m.columnVisible > m.centredWouldLeave,
          `${theme} ${w}×${h}: the reading column stays in view (line starts and ≥ 40 %)`,
          `${m.columnVisible}% visible (a centred panel: ${m.centredWouldLeave}%)`,
        );
      }
      await page.screenshot({ path: join(OUT, `settings-${theme}-${w}x${h}.png`) });
      if (w === 1000) {
        // Keyboard focus rings: the checked 主题 radio, then the 正文字体 select.
        await page.keyboard.press('Tab');
        await page.screenshot({ path: join(OUT, `settings-${theme}-${w}x${h}-focus-radio.png`), clip: { x: m.rect[0], y: m.rect[1], width: 400, height: 260 } });
        await page.keyboard.press('Tab');
        await page.screenshot({ path: join(OUT, `settings-${theme}-${w}x${h}-focus-select.png`), clip: { x: m.rect[0], y: m.rect[1], width: 400, height: 260 } });
      }
      if (h <= 420) {
        await page.evaluate(() => {
          const b = document.querySelector('.mdr-settings__body');
          b.scrollTop = b.scrollHeight;
        });
        await raf2(page);
        await page.screenshot({ path: join(OUT, `settings-${theme}-${w}x${h}-scrolled.png`) });
      }
      await page.keyboard.press('Escape');
    }
  }

  // The states: the window size differs from the default, 自定义… with a family that is not installed.
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.evaluate(() => window.__mdr.app.theme.set('light'));
  await page.evaluate(() => {
    window.__fs.typography.step(1);
    window.__fs.typography.step(1);
  });
  await open();
  const line = await page.evaluate(() => document.querySelector('.mdr-settings__window')?.textContent);
  ok(line === '当前窗口临时为 18设为默认', 'the window-size line', line);
  // CONTRACT §12.9: A+ ×2, then 行高 宽松 keeps the window's 18 (a line-height change keeps the offset).
  await page.locator('.mdr-settings__seg-item', { hasText: '宽松' }).click();
  const lhKeep = await page.evaluate(() => ({
    size: getComputedStyle(document.querySelector('.mdr-preview__body')).fontSize,
    line: document.querySelector('.mdr-settings__window')?.textContent ?? null,
    lineHeight: window.__fs.typography.state().prefs.lineHeight,
  }));
  ok(
    lhKeep.size === '18px' && lhKeep.line === '当前窗口临时为 18设为默认' && lhKeep.lineHeight === 2,
    'A+ ×2 then 行高 宽松 keeps the window size 18',
    lhKeep,
  );
  await page.selectOption('.mdr-settings__select >> nth=0', 'custom');
  await page.fill('input[aria-label="自定义正文字体"]', 'No Such Font 42');
  await page.keyboard.press('Enter');
  const note = await page.evaluate(() => [...document.querySelectorAll('.mdr-settings__note')].filter((n) => n.offsetParent).map((n) => n.textContent));
  ok(note.includes('未找到该字体，正在使用系统默认'), 'a family that is not installed is reported', note);
  await page.screenshot({ path: join(OUT, 'settings-light-1000x700-states.png') });
  await page.getByRole('button', { name: '设为默认' }).click();
  const after = await page.evaluate(() => ({
    line: !!document.querySelector('.mdr-settings__window'),
    size: getComputedStyle(document.querySelector('.mdr-preview__body')).fontSize,
    focusOnRoot: document.activeElement === document.querySelector('.mdr-settings'),
  }));
  ok(!after.line && after.size === '18px' && after.focusOnRoot, '设为默认 keeps the size, drops the line, focus on the panel', after);
  await page.getByRole('button', { name: '将字体、默认字号、行高恢复为初始设置' }).click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    window.__mdr.app.theme.set('system');
    window.__fs.panel.dispose();
    window.__fs.offBus();
    if (window.__fs.source === 'createTypography') window.__fs.typography.dispose();
  });

  // ---- 4. focus at close (App's own panel and the palette), from <body>
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.evaluate(() => window.__mdr.mode('split'));
  await page.waitForTimeout(400);
  const editOn = () => page.evaluate(() => document.querySelector('[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true');
  const editWasOn = await editOn();
  // 预览可编辑 is off by default (0.2.0): a click on the preview's text then takes no focus.
  if (editWasOn) {
    await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit'));
    await page.waitForTimeout(300);
  }
  const appPanel = () => page.evaluate(() => !!document.querySelector('.mdr-settings'));
  const snap = () =>
    page.evaluate(() => {
      const t = window.__mdr.app.getText();
      let hash = 0;
      for (let i = 0; i < t.length; i++) hash = (hash * 31 + t.charCodeAt(i)) | 0;
      const a = document.activeElement;
      return {
        hash,
        len: t.length,
        unsaved: (document.querySelector('.mdr-statusbar')?.textContent ?? '').includes('未保存'),
        preview: Math.round(document.querySelector('.mdr-preview').scrollTop),
        editor: Math.round(document.querySelector('.cm-scroller').scrollTop),
        focus: !a || a === document.body ? 'body' : a.classList.contains('cm-content') ? 'editor' : a.className || a.tagName,
      };
    });
  /** The pointer over the preview: a wheel, then a click on a paragraph of its text. */
  const readPreview = async () => {
    const pane = await page.locator('.mdr-preview').boundingBox();
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(400);
    const at = await page.evaluate(() => {
      const box = document.querySelector('.mdr-preview').getBoundingClientRect();
      const el = [...document.querySelectorAll('.mdr-preview__body p')].find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > box.top + 60 && r.bottom < box.bottom - 60 && r.width > 120;
      });
      const r = el.getBoundingClientRect();
      return { x: r.left + 40, y: r.top + Math.min(8, r.height / 2) };
    });
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(200);
  };
  const keysAfterClose = async (s0, how) => {
    const s1 = await snap();
    await page.keyboard.press('Space');
    await page.waitForTimeout(350);
    const s2 = await snap();
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(350);
    const s3 = await snap();
    const all = [s1, s2, s3];
    const untouched = all.every((s) => s.hash === s0.hash && s.len === s0.len && !s.unsaved);
    const noJump = all.every((s) => s.preview >= s0.preview - 2 && s.editor >= s0.editor - 2);
    const paged = s2.preview > s1.preview + 200 && s3.preview > s2.preview + 200;
    const detail = { before: s0, closed: s1, space: s2, pageDown: s3 };
    return { focusBody: s1.focus === 'body', untouched, noJump, paged, detail, how };
  };
  /** Whether the last click outside 设置 left it open with the keyboard (CONTRACT §12.7: a press outside does nothing). */
  let stayed = null;
  const closeWays = [
    ['Escape', () => page.keyboard.press('Escape'), true],
    ['完成', () => page.getByRole('button', { name: '完成' }).click(), false],
    [
      'a click outside (on the preview: nothing), then Escape',
      async () => {
        const b = await page.locator('.mdr-preview').boundingBox();
        await page.mouse.click(b.x + b.width - 60, b.y + b.height - 60);
        await page.waitForTimeout(200);
        stayed = (await appPanel()) && (await page.evaluate(() => document.activeElement === document.querySelector('.mdr-settings')));
        await page.keyboard.press('Escape');
      },
      false,
    ],
  ];
  for (const [way, close, mustPage] of closeWays) {
    await readPreview();
    const s0 = await snap();
    await page.keyboard.press('Meta+Comma');
    await page.waitForTimeout(200);
    const opened = (await appPanel()) && (await page.evaluate(() => document.activeElement === document.querySelector('.mdr-settings')));
    await close();
    await page.waitForTimeout(200);
    const closed = !(await appPanel());
    const r = await keysAfterClose(s0, way);
    const outside = way.startsWith('a click outside');
    ok(
      s0.focus === 'body' && opened && closed && r.focusBody && r.untouched && r.noJump && (!mustPage || r.paged) && (!outside || stayed === true),
      `设置 (⌘,) closed by ${way} from <body>: ${outside ? 'the click leaves it open with the keyboard; ' : ''}the focus stays on <body>, Space / PageDown ${mustPage ? 'page the preview' : 'never edit'}, no 未保存, no jump`,
      { paged: r.paged, ...(outside ? { stayed } : {}), ...r.detail },
    );
  }
  // The editor focused before ⌘,: it gets the focus back.
  await page.click('.cm-content');
  await page.keyboard.press('Meta+Comma');
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
  ok((await snap()).focus === 'editor', '设置 closed after ⌘, from the editor: the editor has the focus again', (await snap()).focus);

  // The palette, the same rule.
  for (const [way, close, mustPage] of [
    ['Escape', () => page.keyboard.press('Escape'), true],
    [
      'a click on its backdrop',
      async () => {
        const b = await page.locator('.mdr-preview').boundingBox();
        await page.mouse.click(b.x + b.width - 60, b.y + b.height - 60);
      },
      false,
    ],
  ]) {
    await readPreview();
    const s0 = await snap();
    await page.keyboard.press('Meta+Shift+P');
    await page.waitForTimeout(200);
    const opened = await page.evaluate(() => !document.querySelector('.mdr-palette').hidden && document.activeElement === document.querySelector('.mdr-palette__input'));
    await close();
    await page.waitForTimeout(200);
    const closed = await page.evaluate(() => document.querySelector('.mdr-palette').hidden);
    const r = await keysAfterClose(s0, way);
    ok(
      s0.focus === 'body' && opened && closed && r.focusBody && r.untouched && r.noJump && (!mustPage || r.paged),
      `the palette (⇧⌘P) closed by ${way} from <body>: the focus stays on <body>, Space / PageDown ${mustPage ? 'page the preview' : 'never edit'}, no 未保存, no jump`,
      { paged: r.paged, ...r.detail },
    );
  }

  // A toast raised while 设置 is open: above the backdrop, its × takes the click, the panel keeps the keyboard.
  await page.click('.cm-content');
  await page.keyboard.press('Meta+Comma');
  await page.waitForTimeout(150);
  await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit')); // ⌘⇧E from the menu: its toast
  await page.waitForTimeout(500);
  const toast = await page.evaluate(() => {
    const x = [...document.querySelectorAll('.mdr-toast__close')].pop();
    if (!x) return null;
    const r = x.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return { cx, cy, hit: document.elementFromPoint(cx, cy)?.closest('.mdr-toast, .mdr-settings-backdrop')?.className ?? null, n: document.querySelectorAll('.mdr-toast').length };
  });
  if (toast) await page.mouse.click(toast.cx, toast.cy);
  await page.waitForTimeout(250);
  const afterToast = await page.evaluate(() => ({
    toasts: document.querySelectorAll('.mdr-toast').length,
    open: !!document.querySelector('.mdr-settings'),
    focusInside: !!document.querySelector('.mdr-settings')?.contains(document.activeElement),
  }));
  ok(
    !!toast && /mdr-toast/.test(toast.hit) && afterToast.toasts === toast.n - 1 && afterToast.open && afterToast.focusInside,
    'a toast raised while 设置 is open: above the backdrop, its × closes it, the panel stays open with the focus',
    { toast, afterToast },
  );
  // The wheel stays blocked behind the panel (aria-modal).
  const pv0 = await page.evaluate(() => document.querySelector('.mdr-preview').scrollTop);
  const pane = await page.locator('.mdr-preview').boundingBox();
  await page.mouse.move(pane.x + pane.width - 40, pane.y + pane.height - 40);
  await page.mouse.wheel(0, 800);
  await page.waitForTimeout(300);
  const pv1 = await page.evaluate(() => document.querySelector('.mdr-preview').scrollTop);
  ok(pv1 === pv0, 'the wheel over the backdrop does not scroll the preview (aria-modal)', { pv0, pv1 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit')); // back
  await page.waitForTimeout(300);
  ok(!(await editOn()), '预览可编辑 back off');

  // ⌘B after a close from <body> still bolds (shortcuts.ts routes editor keys from <body>), then ⌘Z undoes it.
  await readPreview();
  const sel = await page.evaluate(() => {
    const v = window.__mdr.app.editor.view;
    for (let n = 1; n <= v.state.doc.lines; n++) {
      const line = v.state.doc.line(n);
      const m = /^\p{L}{4}/u.exec(line.text);
      if (m) {
        v.dispatch({ selection: { anchor: line.from, head: line.from + 4 } });
        return { from: line.from, word: m[0] };
      }
    }
    return null;
  });
  const s0 = await snap();
  await page.keyboard.press('Meta+Comma');
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const fromBody = s0.focus === 'body' && (await snap()).focus === 'body';
  await page.keyboard.press('Meta+b');
  await page.waitForTimeout(250);
  const bolded = await page.evaluate((s) => window.__mdr.app.getText().slice(s.from, s.from + 8) === `**${s.word}**`, sel);
  const focusAfterB = (await snap()).focus;
  await page.keyboard.press('Meta+z');
  await page.waitForTimeout(250);
  const restored = (await snap()).hash === s0.hash;
  ok(!!sel && fromBody && bolded && focusAfterB === 'editor' && restored, '⌘B after a close from <body> bolds the selection in the editor (⌘Z undoes it)', { sel, fromBody, bolded, focusAfterB, restored });
  // A live preview-edit session (预览可编辑 on) when 设置 or the palette opens: the open ends it (⌘, commits it first, the
  // palette's input takes its focus), and its block stays in the document, no longer editable, so no longer focusable.
  // The keyboard then stays on <body> (CONTRACT §12.6 (c), fix round 3), whatever the session did and wherever
  // CodeMirror's caret is: Space pages the preview after Escape, letters type nothing, nothing jumps. Round 1 gave the
  // editor the focus at its old caret (line 1 after opening a file): Space typed there and threw both panes about
  // 3000 px to the top. Round 2 gave it the focus when that caret was in the block — after a session that wrote, the
  // caret is at the end of the written block, so the next keys went there (165 characters from the edit point; in a long
  // list 117 lines below it, both panes jumping), and a caret that was already in the block (nothing written) took a
  // Space into the document. An editor command chosen in the palette from such a block acts on that block (CONTRACT
  // §11: the caret goes to its first line unless it is in it already, without a scroll), never at the old caret (0.2.1
  // and round 1: 标题 1 took line 1's heading off; 加粗 put **** there and threw the editor to the top). medium.md,
  // 1400×900, the preview at about 3000 px.
  await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit'));
  await page.waitForFunction(() => document.querySelector('[data-cmd="view.togglePreviewEdit"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 30000 });
  await page.waitForTimeout(300);
  // Its toast out of the way (a click outside must land on the backdrop).
  for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
  await page.waitForTimeout(200);
  /** CodeMirror's caret to line 1 (no scroll), the preview wheeled to about 3000 px, then a click 40 px into a paragraph
   *  in view: a session starts there, its block focused. `typed`: one letter typed in it, which the session writes to the
   *  source (CodeMirror's caret then moves to the end of the written block). `caretIn`: CodeMirror's caret put into that
   *  paragraph's first line (column 5, no scroll) before the click, as a reader who had clicked that line in the editor. */
  const startSession = async (typed, caretIn = false) => {
    await page.evaluate(() => window.__mdr.app.editor.view.dispatch({ selection: { anchor: 0 } }));
    const pane = await page.locator('.mdr-preview').boundingBox();
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height * 0.8);
    const now = await page.evaluate(() => document.querySelector('.mdr-preview').scrollTop);
    if (Math.abs(3000 - now) > 1) await page.mouse.wheel(0, 3000 - now);
    await page.waitForTimeout(450);
    const at = await page.evaluate((caretIn) => {
      const box = document.querySelector('.mdr-preview').getBoundingClientRect();
      const el = [...document.querySelectorAll('.mdr-preview__body p')].find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > box.top + 60 && r.bottom < box.bottom - 60 && r.width > 120 && (e.textContent ?? '').trim().length > 20;
      });
      if (caretIn) {
        const info = window.__mdr.app.preview.blockOfElement(el);
        const v = window.__mdr.app.editor.view;
        const line = v.state.doc.line(info.startLine);
        v.dispatch({ selection: { anchor: line.from + Math.min(5, line.length) } });
      }
      const r = el.getBoundingClientRect();
      return { x: r.left + 40, y: r.top + Math.min(8, r.height / 2) };
    }, caretIn);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(600);
    const sess = await page.evaluate(() => {
      const a = document.activeElement;
      window.__fsBlock = a;
      const info = a ? window.__mdr.app.preview.blockOfElement(a) : null;
      return { editable: !!a?.isContentEditable, startLine: info?.startLine ?? -1, lineCount: info?.lineCount ?? 0 };
    });
    if (typed) {
      await page.keyboard.type('Q');
      await page.waitForTimeout(400);
    }
    const caret = await page.evaluate(() => {
      const v = window.__mdr.app.editor.view;
      const h = v.state.selection.main.head;
      return { head: h, line: v.state.doc.lineAt(h).number };
    });
    return { ...sess, ...caret, inBlock: caret.line >= sess.startLine && caret.line < sess.startLine + sess.lineCount };
  };
  const afterClose = () =>
    page.evaluate(() => {
      const b = window.__fsBlock;
      const v = window.__mdr.app.editor.view;
      const a = document.activeElement;
      const h = v.state.selection.main.head;
      return {
        focus: !a || a === document.body ? 'body' : a.classList.contains('cm-content') ? 'editor' : a.className || a.tagName,
        head: h,
        line: v.state.doc.lineAt(h).number,
        block: { connected: !!b?.isConnected, editable: !!b?.isContentEditable },
        overlay: !!document.querySelector('.mdr-settings') || !!document.querySelector('.mdr-palette:not([hidden])'),
      };
    });
  /** A point outside the open overlay's box where a click lands on its backdrop. */
  const outsidePoint = () =>
    page.evaluate(() => {
      const box = (document.querySelector('.mdr-settings') ?? document.querySelector('.mdr-palette__box')).getBoundingClientRect();
      const W = innerWidth;
      const H = innerHeight;
      const ok = [[W - 60, H - 80], [60, H - 80], [W / 2, H - 70], [60, 220]].find(([x, y]) => (x < box.left || x > box.right || y < box.top || y > box.bottom) && /mdr-settings-backdrop|mdr-palette(?!__)/.test(document.elementFromPoint(x, y)?.className ?? ''));
      return ok ? { x: ok[0], y: ok[1] } : null;
    });
  /** The lines of the text that differ from `before` (at most 4), numbered as in `before`. */
  const changedLines = (before) =>
    page.evaluate((b) => {
      const a = b.split('\n');
      const n = window.__mdr.app.getText().split('\n');
      const out = [];
      for (let i = 0; i < Math.max(a.length, n.length) && out.length < 4; i++) if (a[i] !== n[i]) out.push(i + 1);
      return out;
    }, before);
  const fullText = () => page.evaluate(() => window.__mdr.app.getText());
  /** ⌘Z until the text is `hash` again (at most 5 steps): the editor's own history, or with the focus on <body> the
   *  quiet route of 预览可编辑 (App's historyOutside). */
  const undoTo = async (hash) => {
    for (let i = 0; i < 5 && (await snap()).hash !== hash; i++) {
      await page.keyboard.press('Meta+z');
      await page.waitForTimeout(250);
    }
    return (await snap()).hash === hash;
  };
  /** No pane went up by more than `tol` px between a and b (Space may page down). */
  const noJumpUp = (a, b, tol = 2) => b.preview >= a.preview - tol && b.editor >= a.editor - tol;
  /** Neither pane moved by more than `tol` px between a and b. */
  const still = (a, b, tol = 120) => Math.abs(b.preview - a.preview) <= tol && Math.abs(b.editor - a.editor) <= tol;
  const sessionCases = [];
  // A click outside 设置 does nothing (CONTRACT §12.7, since the outside-press round): Escape then closes it. The palette
  // still closes on a click outside.
  const OUTSIDE_THEN_ESCAPE = 'a click outside (nothing), then Escape';
  for (const typed of [false, true]) {
    for (const way of ['Escape', '完成', OUTSIDE_THEN_ESCAPE]) sessionCases.push({ kind: '设置 (⌘,)', mode: 'split', way, typed });
    for (const way of ['Escape', 'a click outside']) sessionCases.push({ kind: 'the palette (⇧⌘P)', mode: 'split', way, typed });
  }
  // CodeMirror's caret already in the block, nothing written (round 2 read it as "the session wrote" and gave the editor
  // the keyboard: Space went into the document).
  for (const kind of ['设置 (⌘,)', 'the palette (⇧⌘P)']) sessionCases.push({ kind, mode: 'split', way: 'Escape', typed: false, caretIn: true });
  for (const way of ['Escape', '完成', OUTSIDE_THEN_ESCAPE]) sessionCases.push({ kind: '设置 (⌘,)', mode: 'preview', way, typed: false });
  sessionCases.push({ kind: '设置 (⌘,)', mode: 'preview', way: 'Escape', typed: true });
  for (const typed of [false, true]) sessionCases.push({ kind: 'the palette (⇧⌘P)', mode: 'preview', way: 'Escape', typed });
  for (const typed of [false, true]) {
    for (const cmd of ['标题 1', '加粗']) sessionCases.push({ kind: 'the palette (⇧⌘P)', mode: 'split', way: cmd, typed, cmd: true });
  }
  // 预览 (CONTRACT §12.11, 2026-12-20): the palette lists an editor command dimmed and Enter does nothing. Up to 0.3.0 it ran
  // at CodeMirror's caret on the hidden editor (fix round 2: kept, reported here as INFO, not counted).
  sessionCases.push({ kind: 'the palette (⇧⌘P)', mode: 'preview', way: '标题 1', typed: false, cmd: true, info: true });
  for (const c of sessionCases) {
    const { kind, mode, way, typed } = c;
    const caretIn = !!c.caretIn;
    await page.evaluate((m) => window.__mdr.mode(m), mode);
    await page.waitForTimeout(400);
    const base = await snap();
    const sess = await startSession(typed, caretIn);
    const before = await fullText();
    const s0 = await snap();
    const settings = kind.startsWith('设置');
    await page.keyboard.press(settings ? 'Meta+Comma' : 'Meta+Shift+P');
    await page.waitForTimeout(400);
    const opened = await page.evaluate(
      (st) => {
        const b = window.__fsBlock;
        const open = st ? document.activeElement === document.querySelector('.mdr-settings') : document.activeElement === document.querySelector('.mdr-palette__input');
        return { open, block: { connected: !!b?.isConnected, editable: !!b?.isContentEditable } };
      },
      settings,
    );
    let pt = null;
    let ran = null;
    let stayedOpen = null;
    if (way === 'Escape') await page.keyboard.press('Escape');
    else if (way === '完成') await page.getByRole('button', { name: '完成' }).click();
    else if (way === 'a click outside' || way === OUTSIDE_THEN_ESCAPE) {
      pt = await outsidePoint();
      if (pt) await page.mouse.click(pt.x, pt.y);
      if (way === OUTSIDE_THEN_ESCAPE) {
        await page.waitForTimeout(250);
        stayedOpen = await page.evaluate(() => !!document.querySelector('.mdr-settings') && document.activeElement === document.querySelector('.mdr-settings'));
        await page.keyboard.press('Escape');
      }
    } else {
      await page.keyboard.type(way);
      await page.waitForTimeout(200);
      ran = await page.evaluate(() => document.querySelector('.mdr-palette__item.is-active')?.dataset.cmd ?? null);
      await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(450);
    const r = await afterClose();
    const s1 = await snap();
    const lines = await changedLines(before);
    const setup = sess.editable && sess.startLine > 0 && sess.inBlock === (typed || caretIn) && opened.open && opened.block.connected && !opened.block.editable && !r.overlay && (!way.startsWith('a click outside') || !!pt) && (way !== OUTSIDE_THEN_ESCAPE || stayedOpen === true);
    const where = mode === 'split' ? '分栏' : '预览';
    const sessWhat = typed
      ? 'that wrote a letter (the caret at the end of the written block)'
      : caretIn
        ? 'that wrote nothing, CodeMirror\'s caret already in its block'
        : 'that wrote nothing (the caret on line 1)';
    if (c.cmd) {
      // Where the command's change lands: the caret's line in the block (typed), else the block's first line.
      const want = typed ? sess.line : sess.startLine;
      const what = `${kind} ${way} in a live session in ${where} ${sessWhat}: the change lands on line ${typed ? sess.line + ' (the caret)' : sess.startLine + ' (the block\'s first)'}, not line 1; the editor has the focus; nothing jumps`;
      const detail = { ran, session: sess, changedLines: lines, after: r, from: s0, to: s1 };
      if (c.info) {
        const dimmed = await page.evaluate(() => !!document.querySelector('.mdr-palette__item.is-active.is-disabled'));
        ok(sess.editable && opened.open && ran === 'edit.heading1' && dimmed && r.overlay && /mdr-palette__input/.test(r.focus) && lines.length === 0,
          `${kind} ${way} in a live session in 预览 ${sessWhat}: listed dimmed, Enter does nothing, the palette stays open (CONTRACT §12.11)`, detail);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
      } else {
        ok(setup && ran === (way === '加粗' ? 'edit.bold' : 'edit.heading1') && lines.length === 1 && lines[0] === want && r.focus === 'editor' && still(s0, s1), what, detail);
      }
      ok(await undoTo(base.hash), `${kind} ${way} in ${where}: ⌘Z puts the text back`);
      continue;
    }
    // A close: then Space, then three letters.
    await page.keyboard.press('Space');
    await page.waitForTimeout(600);
    const s2 = await snap();
    await page.keyboard.type('xyz');
    await page.waitForTimeout(450);
    const s3 = await snap();
    const headAfter = await page.evaluate(() => window.__mdr.app.editor.view.state.selection.main.head);
    const mustPage = way === 'Escape';
    const pass =
      setup && r.focus === 'body' && r.head === sess.head && headAfter === sess.head &&
      s1.hash === s0.hash && s2.hash === s0.hash && s3.hash === s0.hash && (typed || !s3.unsaved) && s3.focus === 'body' &&
      noJumpUp(s1, s2) && still(s2, s3, 2) && (!mustPage || s2.preview > s1.preview + 200);
    ok(
      pass,
      `${kind} in a live session in ${where} ${sessWhat}, closed by ${way}: the focus stays on <body>, the caret not moved, Space ${mustPage ? 'pages the preview' : 'never edits'}, letters type nothing, nothing jumps`,
      { session: sess, opened, after: r, closed: s1, space: s2, letters: s3, headAfter, typedChars: s3.len - s1.len },
    );
    if (typed || s3.hash !== base.hash) ok(await undoTo(base.hash), `${kind} ${way} in ${where}: ⌘Z puts the text back`);
  }

  // A tall block: a letter typed in the 3rd item of a 120-item list. The session's write leaves CodeMirror's caret at the
  // end of the list, 117 lines below the letter; round 2 gave the editor the keyboard there, and the next keys landed on
  // the list's last item with both panes jumping (preview about +2900 px, editor about +2450 px). Now <body>: the
  // letters type nothing and nothing scrolls.
  const listItems = Array.from({ length: 120 }, (_, i) => `- 列表项 ${i + 1}：这是一个用于测试的列表项`).join('\n');
  const longList = `# 长列表\n\n开头的段落，用来占位。\n\n${listItems}\n\n结尾的段落。\n`;
  await page.evaluate(() => window.__mdr.mode('split'));
  for (const kind of ['设置 (⌘,)', 'the palette (⇧⌘P)']) {
    await page.evaluate((t) => window.__mdr.loadText(t, 'long-list.md'), longList);
    await page.waitForTimeout(1500);
    // The preview keeps its place across a document switch: wheeled back to the top, where the list's 3rd item is.
    const pv = await page.locator('.mdr-preview').boundingBox();
    await page.mouse.move(pv.x + pv.width / 2, pv.y + pv.height / 2);
    for (let i = 0; i < 6 && (await page.evaluate(() => document.querySelector('.mdr-preview').scrollTop)) > 0; i++) {
      await page.mouse.wheel(0, -4000);
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(400);
    const li = await page.evaluate(() => {
      const el = document.querySelectorAll('.mdr-preview__body li')[2];
      const r = el.getBoundingClientRect();
      const x = r.left + 30;
      const y = (r.top + r.bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: hit === el || el.contains(hit) ? 'li' : (hit?.className || hit?.tagName || null) };
    });
    await page.mouse.click(li.x, li.y);
    await page.waitForTimeout(600);
    const sess = await page.evaluate(() => {
      const a = document.activeElement;
      window.__fsBlock = a;
      const info = a ? window.__mdr.app.preview.blockOfElement(a) : null;
      return { editable: !!a?.isContentEditable, startLine: info?.startLine ?? -1, lineCount: info?.lineCount ?? 0 };
    });
    await page.keyboard.type('Q');
    await page.waitForTimeout(500);
    const caret = await page.evaluate(() => {
      const v = window.__mdr.app.editor.view;
      const h = v.state.selection.main.head;
      return { head: h, line: v.state.doc.lineAt(h).number };
    });
    const s0 = await snap();
    await page.keyboard.press(kind.startsWith('设置') ? 'Meta+Comma' : 'Meta+Shift+P');
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    const r = await afterClose();
    const s1 = await snap();
    await page.keyboard.type('xyz');
    await page.waitForTimeout(600);
    const s2 = await snap();
    const qLine = await page.evaluate(() => window.__mdr.app.getText().split('\n').findIndex((l) => l.includes('Q')) + 1);
    ok(
      sess.editable && sess.lineCount >= 120 && qLine === sess.startLine + 2 && caret.line >= qLine + 100 &&
        r.focus === 'body' && !r.overlay && r.head === caret.head && s1.hash === s0.hash && s2.hash === s0.hash && still(s0, s1, 2) && still(s1, s2, 2),
      `${kind} after a letter typed in the 3rd item of a 120-item list (CodeMirror's caret at the list's end, line ${caret.line}): Escape leaves the focus on <body>, letters type nothing, neither pane moves`,
      { click: li, session: sess, caret, qLine, after: r, open: s0, closed: s1, letters: s2 },
    );
  }
  await page.evaluate(async () => {
    const res = await fetch('/test-data/medium.md');
    await window.__mdr.loadText(await res.text(), 'medium.md');
  });
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__mdr.mode('split'));
  await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit')); // back off
  await page.waitForTimeout(300);
  ok(!(await editOn()), '预览可编辑 back off after the session cases');
  for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
  if (editWasOn) await page.evaluate(() => window.__mdr.app.registry.run('view.togglePreviewEdit'));

  // ---- 5. 分栏, TOC closed: App's panel over the editor, the preview's text column in view
  const tocWas = await page.evaluate(() => window.__mdr.app.layout.isTocVisible());
  if (tocWas) await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc'));
  for (const theme of ['light', 'dark']) {
    for (const [w, h] of [[760, 600], [1000, 700], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate((t) => window.__mdr.app.theme.set(t), theme);
      await page.waitForTimeout(300);
      await page.click('.cm-content');
      await page.keyboard.press('Meta+Comma');
      await raf2(page);
      const m = await page.evaluate(() => {
        const root = document.querySelector('.mdr-settings');
        const r = root.getBoundingClientRect();
        const ed = document.querySelector('.mdr-pane--editor').getBoundingClientRect();
        const pv = document.querySelector('.mdr-pane--preview').getBoundingClientRect();
        const body = document.querySelector('.mdr-preview__body').getBoundingClientRect();
        // The text column as far as the preview pane shows it.
        const colL = Math.max(body.left, pv.left);
        const colR = Math.min(body.right, pv.right);
        const covered = Math.max(0, Math.min(colR, r.right) - Math.max(colL, r.left));
        const bar = document.querySelector('.mdr-toolbar').getBoundingClientRect();
        const want = Math.max(12, Math.min(innerWidth - 12 - Math.min(400, innerWidth - 24), Math.round(ed.left) + 12));
        return {
          mode: window.__mdr.app.layout.getMode(),
          toc: window.__mdr.app.layout.isTocVisible(),
          aligned: root.classList.contains('is-aligned'),
          rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
          want,
          editor: [Math.round(ed.left), Math.round(ed.right)],
          column: [Math.round(colL), Math.round(colR)],
          toolbarBottom: Math.round(bar.bottom),
          columnVisible: Math.round((100 * (colR - colL - covered)) / (colR - colL)),
        };
      });
      const inside = m.rect[0] >= 0 && m.rect[1] >= 0 && m.rect[2] <= w && m.rect[3] <= h;
      const placed = m.mode === 'split' && !m.toc && m.aligned && m.rect[0] === m.want && m.rect[1] === m.toolbarBottom + 8;
      ok(inside && placed && m.columnVisible >= 60, `分栏 ${theme} ${w}×${h}: over the editor, unclipped, the preview's text column ≥ 60 % in view`, m);
      await page.screenshot({ path: join(OUT, `settings-split-${theme}-${w}x${h}.png`) });
      await page.keyboard.press('Escape');
    }
  }
  if (tocWas) await page.evaluate(() => window.__mdr.app.registry.run('view.toggleToc'));
  await page.evaluate(() => window.__mdr.app.theme.set('system'));

  // ---- 6. a file dropped while 设置 or the palette is open (fix round 4)
  await page.setViewportSize({ width: 1280, height: 800 });
  const dropState = () =>
    page.evaluate(() => {
      const s = document.querySelector('.mdr-settings');
      const pal = document.querySelector('.mdr-palette');
      const a = document.activeElement;
      return {
        title: document.title,
        doc: window.__mdr.app.getText().slice(0, 24),
        settings: !!s,
        palette: !!pal && !pal.hidden,
        inOverlay: (!!s && s.contains(a)) || (!!pal && !pal.hidden && pal.contains(a)),
        paletteInput: !!pal && !pal.hidden && !!a?.classList.contains('mdr-palette__input'),
        active: !a || a === document.body ? 'body' : a.classList.contains('cm-content') ? 'editor' : a.tagName + (a.className ? '.' + String(a.className).split(' ')[0] : ''),
        dialog: document.querySelector('.mdr-dialog')?.textContent ?? null,
        mode: window.__mdr.app.layout.getMode(),
        size: window.__mdr.app.typography.state().size,
      };
    });
  const DROPPED = '# Dropped\n\ndropped text\n';
  for (const overlay of ['设置', 'the palette']) {
    for (const [mode, dirty] of [['split', 'clean'], ['preview', 'clean'], ['split', '丢弃'], ['split', '取消'], ['preview', '丢弃']]) {
      const name = `§6 ${overlay} ${mode} ${dirty}`;
      // Whatever a failed case before left open goes first (each case starts with no overlay and no question).
      for (let i = 0; i < 3; i++) {
        const left = await dropState();
        if (!left.settings && !left.palette && !left.dialog) break;
        // A question left up answers Escape only while it has the focus (a palette item that ran under it took the focus).
        if (left.dialog) await page.evaluate(() => document.querySelector('.mdr-dialog')?.focus());
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
      }
      await page.evaluate(() => window.__mdr.loadText('# 拖入前\n\n正文\n', 'before.md'));
      await page.evaluate((m) => window.__mdr.mode(m), mode);
      await page.evaluate(() => window.__mdr.app.typography.resetWindow());
      await page.evaluate(() => window.__mdr.app.registry.run('view.fontLarger')); // this window's temporary size
      await page.waitForTimeout(300);
      if (dirty !== 'clean') await page.evaluate(() => { const v = window.__mdr.app.editor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'more' } }); });
      if (mode === 'split') await page.evaluate(() => window.__mdr.app.editor.view.focus());
      else await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press(overlay === '设置' ? 'Meta+Comma' : 'Meta+Shift+KeyP');
      await page.waitForTimeout(300);
      const s0 = await dropState();
      const size0 = s0.size;
      const under = await page.evaluate((text) => {
        const el = document.elementFromPoint(40, 400);
        const dt = new DataTransfer();
        dt.items.add(new File([text], 'dropped.md', { type: 'text/markdown' }));
        for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        return String(el.className).split(' ')[0];
      }, DROPPED);
      await page.waitForTimeout(900);
      let s1 = await dropState();
      if (!(s0.settings || s0.palette) || !s0.inOverlay) {
        ok(false, `${name}: setup — the overlay open with the focus inside it`, s0);
        continue;
      }
      if (dirty !== 'clean') {
        ok(!!s1.dialog && (s1.settings || s1.palette) && s1.doc.startsWith('# 拖入前'), `${name}: dropped on ${under}: the 丢弃 question first, the overlay still open under it, the document as it was`, s1);
        // Fix round 4b: answered with the mouse, a real click at the centre of the button. Until then the question had no
        // z-index and was drawn under the palette (1000): elementFromPoint there gave a palette item, and the click ran it
        // (标题 6 reached the document) while the question stayed up.
        const buttons = await page.evaluate(() => [...document.querySelectorAll('.mdr-dialog__btn')].map((b) => {
          const r = b.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          const el = document.elementFromPoint(x, y);
          const item = el?.closest('.mdr-palette__item');
          return { label: b.textContent, x, y, hit: !!el && (el === b || b.contains(el)), at: item ? `palette item ${item.textContent}` : el ? el.tagName + '.' + String(el.className).split(' ')[0] : null };
        }));
        ok(buttons.length === 2 && buttons.every((b) => b.hit), `${name}: elementFromPoint at the centre of 取消 and of 丢弃 returns that button`, buttons);
        // Every command run (the palette runs its items through the registry) and every change of the document from the
        // click on; the load itself (setDoc) is not a change.
        await page.evaluate(() => {
          const app = window.__mdr.app;
          const run = app.registry.run;
          const fx = { ran: [], changes: 0, version: app.editor.version, text: app.getText(), run };
          app.registry.run = function (id, ...rest) {
            fx.ran.push(id);
            return run.call(this, id, ...rest);
          };
          fx.off = app.editor.onChanges(() => { fx.changes++; });
          window.__fs6 = fx;
        });
        const target = buttons.find((b) => b.label === dirty) ?? buttons[0];
        await page.mouse.click(target.x, target.y);
        await page.waitForTimeout(900);
        s1 = await dropState();
        const spy = await page.evaluate(() => {
          const app = window.__mdr.app;
          const fx = window.__fs6;
          fx.off();
          app.registry.run = fx.run;
          delete window.__fs6;
          return { ran: fx.ran, changes: fx.changes, versionSame: app.editor.version === fx.version, textSame: app.getText() === fx.text };
        });
        ok(spy.ran.length === 0 && spy.changes === 0, `${name}: the click on ${dirty} ran no command and changed nothing in the document${dirty === '丢弃' ? ' before the load' : ''}`, spy);
        if (dirty === '取消') {
          ok(spy.versionSame && spy.textSame && (overlay === '设置' || s1.paletteInput), `${name}: after 取消 the text and the editor's version are unchanged${overlay === '设置' ? '' : '; the focus is in the palette\'s input'}`, { spy, after: s1 });
        }
      }
      if (dirty === '取消') {
        ok((s1.settings || s1.palette) && s1.inOverlay && !s1.dialog && s1.doc.startsWith('# 拖入前') && /^● /.test(s1.title), `${name}: 取消 leaves the overlay open with the focus inside it and the document as it was`, s1);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
        const s2 = await dropState();
        ok(!s2.settings && !s2.palette, `${name}: Escape then closes it`, s2);
        // The undo history holds exactly the edit made before the drop: ⌘Z takes it back, a second ⌘Z changes nothing.
        await page.keyboard.press('Meta+KeyZ');
        await page.waitForTimeout(200);
        const u1 = await page.evaluate(() => window.__mdr.app.getText());
        await page.keyboard.press('Meta+KeyZ');
        await page.waitForTimeout(200);
        const u2 = await page.evaluate(() => window.__mdr.app.getText());
        ok(s2.active === 'editor' && u1 === '# 拖入前\n\n正文\n' && u2 === u1, `${name}: the undo history is unchanged (⌘Z in the editor removes only the edit made before the drop)`, { focus: s2.active, u1, u2 });
      } else {
        const want = mode === 'split' ? s1.active === 'editor' : s1.active !== 'editor' && !s1.inOverlay;
        ok(s1.title === 'dropped.md' && s1.doc === DROPPED.slice(0, 24) && !s1.settings && !s1.palette && !s1.dialog && want && s1.mode === mode && s1.size === size0,
          `${name}: dropped on ${under}: the overlay closed and dropped.md shown; ${mode === 'split' ? 'the editor has' : 'nothing has'} the focus; mode and size ${size0} kept`, { before: s0, after: s1 });
        await page.keyboard.type('q');
        await page.waitForTimeout(300);
        const s2 = await dropState();
        ok(mode === 'split' ? s2.doc.startsWith('q# Dropped') : s2.doc === DROPPED.slice(0, 24) && !/^● /.test(s2.title), `${name}: a typed letter goes ${mode === 'split' ? 'into the new document' : 'nowhere'}`, s2);
      }
      for (const x of await page.locator('.mdr-toast__close').all()) await x.click().catch(() => {});
    }
  }
  await page.evaluate(() => window.__mdr.app.typography.resetWindow());
  await page.evaluate(() => window.__mdr.mode('split'));
  ok(errors.length === 0, 'no page errors', errors);
} catch (err) {
  failures++;
  console.log('FAIL', err);
} finally {
  await browser.close();
}
console.log(failures ? `${failures} FAILED` : 'all ok', `— screenshots in ${OUT}`);
process.exit(failures ? 1 : 0);
