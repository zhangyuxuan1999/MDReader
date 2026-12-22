// bench/verify/ux/13-recent-altclick.mjs — (a) recent-files dropdown clipped by the toolbar chip's
// overflow:hidden (legacy backend, no fakes: the menu always contains at least 打开文件…); (b) Alt+click
// on heading / quote / code / table / nested list with the real (percent-encoded) anchor href;
// (c) palette focus return + hover; (d) theme button state; (e) external link attrs.
// Run: node bench/verify/ux/13-recent-altclick.mjs
// Screenshots go to $MDR_UX_SHOTS, by default a directory under the system temp dir (fix round 4b: they were written
// into the main checkout's tracked bench/verify/ux/shots).
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, open, loadText, cursor, lineText, step, expect, check, finish, sleep, getFailures } from './lib.mjs';

const OUT = process.env.MDR_UX_SHOTS || path.join(os.tmpdir(), 'mdreader-ux-shots');
mkdirSync(OUT, { recursive: true });
const { browser, context, page, errors } = await launch();
await context.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
await open(page, '?mode=split');
const lineOf = (needle) => page.evaluate((n) => { const d = window.__mdr.app.editor.view.state.doc; for (let i = 1; i <= d.lines; i++) if (d.line(i).text.startsWith(n)) return i; return -1; }, needle);

// ---------------------------------------------------------------- recent menu clipping
await step('Recent-files dropdown is actually visible and clickable (not clipped by .mdr-toolbar__file overflow:hidden)', async () => {
  await page.click('.mdr-toolbar__file');
  await page.waitForSelector('.mdr-recent', { timeout: 2000 });
  await sleep(100);
  const info = await page.evaluate(() => {
    const ul = document.querySelector('.mdr-recent');
    const li = ul.querySelector('.mdr-recent__item');
    const r = li.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    const chip = li.closest('.mdr-toolbar__file');
    const cr = chip.getBoundingClientRect();
    return {
      liRect: [r.x, r.y, r.width, r.height].map((n) => +n.toFixed(0)),
      chipRect: [cr.x, cr.y, cr.width, cr.height].map((n) => +n.toFixed(0)),
      chipOverflow: getComputedStyle(chip).overflow,
      hitTarget: hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : null,
      hitIsMenu: !!hit?.closest('.mdr-recent'),
      checkVisibility: li.checkVisibility?.({ visibilityProperty: true, contentVisibilityAuto: true }),
    };
  });
  await page.screenshot({ path: `${OUT}/recent-menu-legacy-open.png`, clip: { x: 900, y: 0, width: 500, height: 140 } });
  // Real mouse click attempt with a short timeout
  let clicked = 'ok';
  try {
    await page.click('.mdr-recent__item', { timeout: 2500 });
  } catch (e) {
    clicked = e.message.split('\n')[0];
  }
  expect(info.hitIsMenu, `elementFromPoint at the menu item centre is ${info.hitTarget}; li rect ${info.liRect}, chip rect ${info.chipRect} (overflow ${info.chipOverflow}); click: ${clicked}`);
  return JSON.stringify(info);
});
await page.keyboard.press('Escape');
await page.mouse.click(600, 400);

// ---------------------------------------------------------------- Alt+click precision
const DOC = `# 一\n\n[去二](#二)\n\n${Array.from({ length: 120 }, (_, i) => `段落 ${i}`).join('\n\n')}\n\n## 二\n\n> 引用一行\n> 引用二行\n\n\`\`\`js\nlet a = 1;\nlet b = 2;\n\`\`\`\n\n| h | v |\n|---|---|\n| r1 | x |\n| r2 | y |\n\n- 甲\n  - 乙\n- [ ] 父任务\n  - [ ] 子任务一\n  - [x] 子任务二\n\n尾段。\n`;
await loadText(page, DOC, 'alt.md');
await step('Alt+click on heading / quote / code / table row / nested list item moves the cursor to the right line', async () => {
  const href = await page.evaluate(() => document.querySelector('.mdr-preview a[href^="#"]').getAttribute('href'));
  await page.locator(`.mdr-preview a[href="${href}"]`).click();
  await sleep(400);
  const targets = [
    ['h2', '## 二', 'h2'],
    ['blockquote p', '> 引用一行', 'quote'],
    ['pre code', '```js', 'code fence start'],
    ['table tbody tr:nth-child(2) td', '| r2 | y |', 'table row 2'],
    // `li:has-text` also matches the OUTER li (the nested one is its descendant): match the li whose
    // own normalized text is exactly the item's, so the click lands on the nested item.
    ['li:text-is("乙")', '  - 乙', 'nested li'],
    ['li:text-is("子任务二")', '  - [x] 子任务二', 'nested task li'],
    ['p:has-text("尾段")', '尾段。', 'last paragraph'],
  ];
  const out = [];
  for (const [sel, expectedText, label] of targets) {
    const want = await lineOf(expectedText);
    try {
      const loc = page.locator(`.mdr-preview ${sel}`).last();
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
      await sleep(150);
      await page.evaluate(() => window.__mdr.waitIdle());
      await loc.click({ modifiers: ['Alt'], position: { x: 8, y: 6 }, timeout: 4000 });
      await sleep(200);
      const c = await cursor(page);
      const lt = await lineText(page, c.line);
      const ok = c.line === want || (label === 'table row 2' && Math.abs(c.line - want) <= 3);
      check(`Alt+click ${label} → line ${want} ("${expectedText}")`, ok, `cursor line ${c.line} "${lt}"`);
      out.push(`${label}:${c.line}/${want}`);
    } catch (e) {
      check(`Alt+click ${label} → line ${want} ("${expectedText}")`, false, `click failed: ${e.message.split('\n')[0]}`);
      out.push(`${label}:ERR`);
    }
  }
  return out.join(' ');
});

// ---------------------------------------------------------------- palette focus return / hover
// Fix round 4b. The dev server turns preview editing on (its test hooks are installed), so the click on the preview starts
// a preview-edit session and the focus before ⇧⌘P is the session's block. The palette's opening ends the session (a
// timer after the block's focusout), and Escape then leaves the focus on body with the session not resumed (CONTRACT
// §12.6 (c)). The step waits until the session has started and until it has ended before Escape: pressed at once,
// Escape could close the palette before the session ended, and the block took the focus back with the session still on
// (the race round 4 found; 0.2.1 does the same). Then the same from the preview with no session (preview editing
// switched off with its toolbar button, then back on): the focus was on body before open and stays there (§12.6 (a));
// 0.2.1 gave the editor the focus there.
const focusAt = () => page.evaluate(() => {
  const a = document.activeElement;
  return {
    at: a === document.body ? 'BODY' : `${a?.tagName}.${a?.className}`,
    body: a === document.body,
    editing: !!document.querySelector('.md-block.is-editing'),
    palette: !document.querySelector('.mdr-palette')?.hidden,
  };
});
await step('Palette opened via toolbar button (focus on button) → Esc returns focus somewhere useful', async () => {
  await page.click('.mdr-preview', { position: { x: 300, y: 300 } });
  const started = await page.waitForFunction(() => !!document.activeElement?.matches?.('section.md-block.is-editing'), null, { timeout: 3000 }).then(() => true, () => false);
  const before = await focusAt();
  expect(started, `the click on the preview started no preview-edit session (focus ${before.at})`);
  await page.keyboard.press('Meta+Shift+p');
  await page.waitForSelector('.mdr-palette:not([hidden])');
  const ended = await page.waitForFunction(() => !document.querySelector('.md-block.is-editing'), null, { timeout: 3000 }).then(() => true, () => false);
  expect(ended, 'the preview-edit session did not end when the palette took the focus');
  await page.keyboard.press('Escape');
  await sleep(50);
  const after = await focusAt();
  check('Esc from a palette opened from a preview-edit session block leaves the focus on body, the session not resumed (CONTRACT §12.6 (c))',
    after.body && !after.editing && !after.palette, `before ${before.at} → after ${JSON.stringify(after)}`);
  // No session: preview editing off through the app's own toggle, then back on.
  const toggle = '.mdr-toolbar [data-cmd="view.togglePreviewEdit"]';
  const pressed = (v) => page.waitForFunction(([sel, want]) => document.querySelector(sel)?.getAttribute('aria-pressed') === want, [toggle, v], { timeout: 4000 });
  await page.click(toggle);
  await pressed('false');
  await page.click('.mdr-preview', { position: { x: 300, y: 300 } });
  await sleep(150);
  const before2 = await focusAt();
  await page.keyboard.press('Meta+Shift+p');
  await page.waitForSelector('.mdr-palette:not([hidden])');
  await page.keyboard.press('Escape');
  await sleep(50);
  const after2 = await focusAt();
  await page.click(toggle);
  await pressed('true');
  check('Esc from a palette opened from the preview with no session (preview editing off) leaves the focus on body (CONTRACT §12.6 (a); 0.2.1 focused the editor)',
    before2.body && !before2.editing && after2.body && !after2.palette, `before ${before2.at} → after ${JSON.stringify(after2)}`);
  return `session: before ${before.at} → after ${after.at}; no session: before ${before2.at} → after ${after2.at}`;
});
await step('Palette: hovering an item makes it the active target (mouse + keyboard consistency)', async () => {
  await page.evaluate(() => window.__mdr.app.editor.view.focus());
  await page.keyboard.press('Meta+Shift+p');
  await page.waitForSelector('.mdr-palette:not([hidden])');
  await page.keyboard.type('标题');
  const box = await page.locator('.mdr-palette__item').nth(3).boundingBox();
  for (const x of [28, 30]) await page.mouse.move(box.x + x, box.y + box.height / 2);   // it moves: at rest it chooses nothing (CONTRACT §12.12)
  await sleep(100);
  const active = await page.evaluate(() => document.querySelector('.mdr-palette__item.is-active .mdr-palette__title')?.textContent);
  const hovered = await page.evaluate(() => document.querySelectorAll('.mdr-palette__item')[3].querySelector('.mdr-palette__title').textContent);
  await page.keyboard.press('Escape');
  check('Hovered palette item becomes is-active', active === hovered, `active "${active}", hovered "${hovered}"`);
});

// ---------------------------------------------------------------- theme button reflects state
await step('Theme toolbar button reflects the current theme (aria-pressed / icon change)', async () => {
  const before = await page.evaluate(() => { const b = document.querySelector('[data-cmd="view.toggleTheme"]'); return { pressed: b.getAttribute('aria-pressed'), title: b.getAttribute('aria-label'), svg: b.querySelector('svg')?.outerHTML.length }; });
  await page.click('[data-cmd="view.toggleTheme"]');
  await sleep(60);
  const after = await page.evaluate(() => { const b = document.querySelector('[data-cmd="view.toggleTheme"]'); return { pressed: b.getAttribute('aria-pressed'), title: b.getAttribute('aria-label'), svg: b.querySelector('svg')?.outerHTML.length, theme: document.documentElement.dataset.theme }; });
  await page.click('[data-cmd="view.toggleTheme"]');
  check('Theme button changes state (aria-pressed or icon) when theme flips', before.pressed !== after.pressed || before.svg !== after.svg, `before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
  return `${JSON.stringify(before)} → ${JSON.stringify(after)}`;
});

// ---------------------------------------------------------------- external link attrs + relative toast
await loadText(page, '[外](https://example.com/a) [相对](./b.md) [邮件](mailto:a@b.c)\n', 'links.md');
await step('External links have target=_blank rel=noopener; relative link shows toast; mailto not blocked', async () => {
  const attrs = await page.evaluate(() => [...document.querySelectorAll('.mdr-preview a')].map((a) => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel })));
  const ext = attrs[0];
  expect(ext.target === '_blank' && /noopener/.test(ext.rel), JSON.stringify(attrs));
  await page.locator('.mdr-preview a[href="./b.md"]').click();
  await sleep(100);
  const t = await page.evaluate(() => [...document.querySelectorAll('.mdr-toast__text')].map((e) => e.textContent));
  expect(t.includes('暂不支持打开相对链接'), `toasts ${t}`);
  return JSON.stringify(attrs);
});

finish('13-recent-altclick', errors);
await browser.close();
process.exit(getFailures() ? 1 : 0);
