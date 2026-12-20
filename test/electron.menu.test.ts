// The zh-CN application menu template (CONTRACT §10).
// The load-bearing property: a command the renderer already binds must NOT register its accelerator
// natively, or ⌘S would save twice.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildMenuTemplate, customMenuItems } from '../electron/menu.mjs';

const build = (isDev = false) => {
  const send = vi.fn();
  const template = buildMenuTemplate({ appName: 'MDReader', send, isDev, isMac: true });
  return { send, template, items: customMenuItems(template) };
};

const topLabels = (template: any[]) => template.map((m) => m.label);
const byId = (items: any[], id: string) => items.find((i) => i.id === id);
const submenuOf = (template: any[], label: string) => template.find((m) => m.label === label).submenu as any[];

/** Every command id a native menu item must expose: the CommandIds of src/shared/types.ts plus the
 *  two shell-only history ids (src/app/native.ts EDIT_UNDO / EDIT_REDO — 撤销 / 重做 are custom items
 *  because AppKit's redo role cannot drive CodeMirror's history). */
const EXPECTED_COMMANDS = [
  'file.new', 'file.open', 'file.save', 'file.saveAs', 'file.exportHtml',
  'edit.undo', 'edit.redo',
  'edit.find', 'edit.gotoLine',
  'edit.bold', 'edit.italic', 'edit.code', 'edit.link',
  'edit.heading1', 'edit.heading2', 'edit.heading3', 'edit.heading4', 'edit.heading5', 'edit.heading6',
  'edit.paragraph', 'edit.toggleTask',
  'view.mode.edit', 'view.mode.split', 'view.mode.preview', 'view.cycleMode',
  'view.toggleToc', 'view.toggleTheme', 'view.palette', 'view.mountAll',
  'view.togglePreviewEdit',
  'view.settings', 'view.fontLarger', 'view.fontSmaller', 'view.fontReset',
];

describe('buildMenuTemplate', () => {
  it('has the zh-CN top level menus in order', () => {
    const { template } = build();
    expect(topLabels(template)).toEqual(['MDReader', '文件', '编辑', '格式', '视图', '窗口']);
  });

  it('exposes every CommandId exactly once', () => {
    const { items } = build();
    const ids = items.map((i) => i.id);
    expect([...ids].sort()).toEqual([...EXPECTED_COMMANDS].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('clicking an item sends its CommandId through the bridge', () => {
    const { send, items } = build();
    byId(items, 'file.save').click();
    byId(items, 'edit.heading3').click();
    byId(items, 'edit.redo').click();
    expect(send.mock.calls.map((c) => c[0])).toEqual(['file.save', 'edit.heading3', 'edit.redo']);
  });

  it('never registers an accelerator the renderer already binds', () => {
    const { items } = build();
    // src/app/App.ts + src/editor/commands.ts register a shortcut for everything except file.new;
    // ⌘Z / ⇧⌘Z are CodeMirror's own historyKeymap, which is equally a renderer binding.
    const rendererBound = EXPECTED_COMMANDS.filter((id) => id !== 'file.new');
    for (const id of rendererBound) {
      expect(byId(items, id).registerAccelerator, `${id} must not register its accelerator`).toBe(false);
    }
    // file.new is registered by the renderer WITHOUT a shortcut, so the menu owns ⌘N.
    expect(byId(items, 'file.new').registerAccelerator).toBe(true);
    expect(byId(items, 'file.new').accelerator).toBe('CmdOrCtrl+N');
  });

  it('mirrors the renderer accelerators exactly', () => {
    const { items } = build();
    const expected: Record<string, string> = {
      'file.open': 'CmdOrCtrl+O',
      'file.save': 'CmdOrCtrl+S',
      'file.saveAs': 'Shift+CmdOrCtrl+S',
      'edit.undo': 'CmdOrCtrl+Z',
      'edit.redo': 'Shift+CmdOrCtrl+Z',
      'edit.find': 'CmdOrCtrl+F',
      'edit.gotoLine': 'Alt+CmdOrCtrl+G',
      'edit.bold': 'CmdOrCtrl+B',
      'edit.italic': 'CmdOrCtrl+I',
      'edit.code': 'CmdOrCtrl+E',
      'edit.link': 'CmdOrCtrl+K',
      'edit.paragraph': 'CmdOrCtrl+0',
      'edit.toggleTask': 'Shift+CmdOrCtrl+X',
      'view.cycleMode': 'CmdOrCtrl+/',
      'view.toggleToc': 'Shift+CmdOrCtrl+O',
      'view.toggleTheme': 'Shift+CmdOrCtrl+L',
      'view.palette': 'Shift+CmdOrCtrl+P',
      'view.togglePreviewEdit': 'Shift+CmdOrCtrl+E',
      // CONTRACT §12.7: the renderer registers Mod-, / Mod-= / Mod-- (⌘+ and the numpad + are renderer
      // aliases of Mod-= in src/app/shortcuts.ts; 'Plus' would display ⌘+ but mirror no shortcut).
      'view.settings': 'CmdOrCtrl+,',
      'view.fontLarger': 'CmdOrCtrl+=',
      'view.fontSmaller': 'CmdOrCtrl+-',
    };
    for (const [id, accel] of Object.entries(expected)) expect(byId(items, id).accelerator).toBe(accel);
    for (let n = 1; n <= 6; n++) expect(byId(items, `edit.heading${n}`).accelerator).toBe(`CmdOrCtrl+${n}`);
    // Commands with no renderer shortcut get no accelerator either (恢复默认字号: ⌘0 is 正文).
    for (const id of ['file.exportHtml', 'view.mode.edit', 'view.mode.split', 'view.mode.preview', 'view.mountAll', 'view.fontReset']) {
      expect(byId(items, id).accelerator).toBeUndefined();
    }
  });

  it('keeps the standard roles (they own their own accelerators)', () => {
    const { template } = build();
    const roles = (label: string) => submenuOf(template, label).map((i) => i.role).filter(Boolean);
    expect(roles('MDReader')).toEqual(expect.arrayContaining(['about', 'hide', 'hideOthers', 'unhide', 'quit']));
    expect(roles('文件')).toEqual(expect.arrayContaining(['recentDocuments', 'close']));
    // 撤销 / 重做 are deliberately NOT roles: Chromium's Redo editor command cannot reach
    // CodeMirror 6's history, so 编辑 → 重做 was a dead menu item. They are custom items that the
    // renderer answers with CodeMirror's undo/redo (electron/menu.mjs, src/app/native.ts).
    expect(roles('编辑')).toEqual(['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll']);
    expect(roles('窗口')).toEqual(['minimize', 'zoom', 'front']);
    for (const item of submenuOf(template, '编辑')) {
      if (item.role) expect(item.registerAccelerator).toBeUndefined();
    }
  });

  it('打开最近 uses the native recentDocuments role', () => {
    const { template } = build();
    const recent = submenuOf(template, '文件').find((i) => i.role === 'recentDocuments');
    expect(recent.label).toBe('打开最近');
    expect(recent.submenu[0].role).toBe('clearRecentDocuments');
  });

  it('adds reload / devtools only in dev', () => {
    expect(submenuOf(build(false).template, '视图').some((i) => i.role === 'toggleDevTools')).toBe(false);
    expect(submenuOf(build(true).template, '视图').some((i) => i.role === 'toggleDevTools')).toBe(true);
    expect(submenuOf(build(true).template, '视图').some((i) => i.role === 'reload')).toBe(true);
  });

  it('视图 → 预览可编辑 sends view.togglePreviewEdit, shows ⇧⌘E and leaves the key to the renderer', () => {
    const { send, template, items } = build();
    const view = submenuOf(template, '视图');
    const item = view.find((i) => i.id === 'view.togglePreviewEdit');
    expect(item.label).toBe('预览可编辑（实验性）'); // release decision for 0.2.0: marked experimental
    expect(item.accelerator).toBe('Shift+CmdOrCtrl+E');
    // The renderer binds Mod-Shift-e itself (src/app/App.ts): registering it natively would toggle twice.
    expect(item.registerAccelerator).toBe(false);
    // A plain command item: the renderer owns the on/off state (no checkbox that could drift).
    expect(item.type).toBeUndefined();
    // Sits with the mode items, right after 切换模式.
    const ids = view.map((i) => i.id);
    expect(ids.indexOf('view.togglePreviewEdit')).toBe(ids.indexOf('view.cycleMode') + 1);
    byId(items, 'view.togglePreviewEdit').click();
    expect(send).toHaveBeenCalledWith('view.togglePreviewEdit');
  });

  it('drops the app menu and mac-only items off macOS', () => {
    const template = buildMenuTemplate({ appName: 'MDReader', send: () => {}, isMac: false });
    expect(topLabels(template)).toEqual(['文件', '编辑', '格式', '视图', '窗口']);
    expect(submenuOf(template, '编辑').some((i) => i.role === 'pasteAndMatchStyle')).toBe(false);
    expect(submenuOf(template, '窗口').some((i) => i.role === 'front')).toBe(false);
    // The command set is unchanged.
    expect(customMenuItems(template).map((i) => i.id).sort()).toEqual([...EXPECTED_COMMANDS].sort());
  });

  it('never assigns the same accelerator twice', () => {
    const { template, items } = build(true);
    const all: string[] = items.map((i) => i.accelerator).filter(Boolean);
    const roleAccels = template
      .flatMap((m: any) => m.submenu || [])
      .filter((i: any) => i.role)
      .map((i: any) => i.accelerator)
      .filter(Boolean);
    const combined = [...all, ...roleAccels];
    expect(new Set(combined).size).toBe(combined.length);
    // Off macOS too, where 设置… moves into 文件.
    const other = customMenuItems(buildMenuTemplate({ appName: 'MDReader', send: () => {}, isDev: true, isMac: false }));
    const otherAccels: string[] = other.map((i: any) => i.accelerator).filter(Boolean);
    expect(new Set(otherAccels).size).toBe(otherAccels.length);
  });

  // ---------------------------------------------------------------- CONTRACT §12.7
  it('MDReader → 设置… sits right under 关于 between two separators (macOS), ⌘, shown, the key left to the renderer', () => {
    const { send, template } = build();
    const app = submenuOf(template, 'MDReader');
    const at = app.findIndex((i) => i.id === 'view.settings');
    expect(app[0].role).toBe('about');
    expect(at).toBe(2);
    expect(app[1].type).toBe('separator');
    expect(app[3].type).toBe('separator');
    expect(app[4].role).toBe('services');
    expect(app[at]).toMatchObject({ label: '设置…', accelerator: 'CmdOrCtrl+,', registerAccelerator: false });
    expect(app[at].type).toBeUndefined();
    // Nowhere else on macOS.
    for (const label of ['文件', '编辑', '格式', '视图', '窗口']) {
      expect(submenuOf(template, label).some((i) => i.id === 'view.settings')).toBe(false);
    }
    app[at].click();
    expect(send.mock.calls).toEqual([['view.settings']]);
  });

  it('off macOS 设置… is in 文件, in its own group after 导出 HTML…', () => {
    const send = vi.fn();
    const template = buildMenuTemplate({ appName: 'MDReader', send, isMac: false });
    const file = submenuOf(template, '文件');
    const at = file.findIndex((i) => i.id === 'view.settings');
    expect(at).toBeGreaterThan(file.findIndex((i) => i.id === 'file.exportHtml'));
    expect(file.slice(at - 2, at + 3).map((i) => i.id ?? i.type ?? i.role))
      .toEqual(['file.exportHtml', 'separator', 'view.settings', 'separator', 'close']);
    expect(file[at]).toMatchObject({ label: '设置…', accelerator: 'CmdOrCtrl+,', registerAccelerator: false });
    expect(customMenuItems(template).filter((i: any) => i.id === 'view.settings')).toHaveLength(1);
    file[at].click();
    expect(send).toHaveBeenCalledWith('view.settings');
    // macOS keeps 文件 as it was.
    expect(submenuOf(build().template, '文件').map((i) => i.id ?? i.type ?? i.role))
      .toEqual(['file.new', 'file.open', 'recentDocuments', 'separator', 'file.save', 'file.saveAs', 'file.exportHtml', 'separator', 'close']);
  });

  it('视图 → 增大字号 / 减小字号 / 恢复默认字号 follow 全部渲染 as their own group', () => {
    for (const isDev of [false, true]) {
      const { send, template } = build(isDev);
      const view = submenuOf(template, '视图');
      const at = view.findIndex((i) => i.id === 'view.mountAll');
      expect(view.slice(at, at + 5).map((i) => i.id ?? i.type))
        .toEqual(['view.mountAll', 'separator', 'view.fontLarger', 'view.fontSmaller', 'view.fontReset']);
      expect(view[at + 2]).toMatchObject({ label: '增大字号', accelerator: 'CmdOrCtrl+=', registerAccelerator: false });
      expect(view[at + 3]).toMatchObject({ label: '减小字号', accelerator: 'CmdOrCtrl+-', registerAccelerator: false });
      expect(view[at + 4]).toMatchObject({ label: '恢复默认字号', registerAccelerator: false });
      expect(view[at + 4].accelerator).toBeUndefined();
      for (const i of view.slice(at + 2, at + 5)) expect(i.type).toBeUndefined(); // plain items, no checkbox
      // The dev-only items stay last.
      expect(view.slice(at + 5).map((i) => i.role ?? i.type)).toEqual(isDev ? ['separator', 'reload', 'toggleDevTools'] : []);
      // Nothing was put between 切换模式 and 预览可编辑.
      const ids = view.map((i) => i.id);
      expect(ids.indexOf('view.togglePreviewEdit')).toBe(ids.indexOf('view.cycleMode') + 1);
      for (const i of view.slice(at + 2, at + 5)) i.click();
      expect(send.mock.calls).toEqual([['view.fontLarger'], ['view.fontSmaller'], ['view.fontReset']]);
    }
    // The same items off macOS.
    const other = submenuOf(buildMenuTemplate({ appName: 'MDReader', send: () => {}, isMac: false }), '视图');
    expect(other.filter((i) => /^view\.font/.test(i.id ?? '')).map((i) => i.label)).toEqual(['增大字号', '减小字号', '恢复默认字号']);
  });
});

// electron/main.mjs imports 'electron' and cannot be loaded here: its two §12.7 promises are pinned on the source.
describe('electron/main.mjs (source)', () => {
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const code = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();

  it('设置… works with no window: view.settings is a WINDOWLESS command (like 打开…)', () => {
    const m = /const WINDOWLESS_COMMANDS = new Set\(\[([^\]]*)\]\)/.exec(src);
    expect(m).not.toBeNull();
    const ids = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(ids.sort()).toEqual(['file.new', 'file.open', 'view.settings']);
  });

  it('before-quit flushes DOM storage as its very first statement', () => {
    const start = src.indexOf("app.on('before-quit', (e) => {");
    expect(start).toBeGreaterThan(-1);
    const body = code(src.slice(start + "app.on('before-quit', (e) => {".length, src.indexOf('quitting = true;', start)));
    expect(body).toBe('if (app.isReady()) { try { session.defaultSession.flushStorageData(); } catch { } }');
  });
});
