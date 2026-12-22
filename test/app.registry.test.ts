import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/app/registry';
import type { Command } from '../src/shared/types';

const cmd = (over: Partial<Command> = {}): Command => ({ id: 'file.save', title: '保存', scope: 'global', run: () => {}, ...over });

describe('createCommandRegistry', () => {
  it('registers, gets and lists commands (re-register replaces)', () => {
    const r = createCommandRegistry();
    r.register(cmd());
    r.register(cmd({ id: 'file.open', title: '打开' }));
    r.register(cmd({ title: '保存 v2' }));
    expect(r.get('file.save')?.title).toBe('保存 v2');
    expect(r.list().map((c) => c.id)).toEqual(['file.save', 'file.open']);
    expect(r.get('edit.bold')).toBeUndefined();
  });

  it('run() executes enabled commands and reports unknown/disabled ones', () => {
    const r = createCommandRegistry();
    const run = vi.fn();
    r.register(cmd({ run }));
    r.register(cmd({ id: 'file.open', run, enabled: () => false }));
    expect(r.run('file.save')).toBe(true);
    expect(r.run('file.open')).toBe(false);
    expect(r.run('edit.bold')).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('run() survives throwing and rejecting commands', async () => {
    const r = createCommandRegistry();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    r.register(cmd({ run: () => { throw new Error('boom'); } }));
    r.register(cmd({ id: 'file.open', run: () => Promise.reject(new Error('async boom')) }));
    expect(r.run('file.save')).toBe(true);
    expect(r.run('file.open')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(err).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });

  it('onChange fires on register and can be unsubscribed', () => {
    const r = createCommandRegistry();
    const fn = vi.fn();
    const off = r.onChange(fn);
    r.register(cmd());
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    r.register(cmd({ id: 'file.open' }));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // CONTRACT §12.11: App's rule for whether a command may run now (预览 runs no editor command). With `available`, every
  // registered command's enabled() asks it too, so the palette (dims), the toolbar (aria-disabled) and run() (refuses)
  // read one answer; `changed()` runs the onChange listeners when that answer may have changed (the mode, a session).
  it('available: part of every enabled(), read on each call; run() refuses; changed() notifies; a command\'s own enabled() still counts', () => {
    let here = true;
    const seen: string[] = [];
    const r = createCommandRegistry({ available: (c) => { seen.push(c.id); return c.scope !== 'editor' || here; } });
    const run = vi.fn();
    r.register(cmd({ id: 'edit.bold', title: '加粗', scope: 'editor', run }));
    r.register(cmd({ id: 'file.save', run }));
    r.register(cmd({ id: 'file.open', run, enabled: () => false }));
    expect(r.get('edit.bold')!.enabled!()).toBe(true);
    expect(r.run('edit.bold')).toBe(true);
    here = false;
    expect(r.get('edit.bold')!.enabled!()).toBe(false);
    expect(r.list().find((c) => c.id === 'edit.bold')!.enabled!()).toBe(false);
    expect(r.run('edit.bold')).toBe(false);
    expect(r.run('file.save')).toBe(true);           // available says yes to a global command
    expect(r.run('file.open')).toBe(false);          // its own enabled() still says no
    expect(r.get('file.open')!.enabled!()).toBe(false);
    expect(run).toHaveBeenCalledTimes(2);
    expect(seen).toContain('edit.bold');
    // The stored command keeps everything else it was registered with.
    expect(r.get('edit.bold')).toMatchObject({ id: 'edit.bold', title: '加粗', scope: 'editor' });
    const fn = vi.fn();
    r.onChange(fn);
    r.changed();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('without available: commands are stored as registered (enabled untouched), and changed() still notifies', () => {
    const r = createCommandRegistry();
    const c = cmd();
    r.register(c);
    expect(r.get('file.save')).toBe(c);
    expect(r.get('file.save')!.enabled).toBeUndefined();
    const fn = vi.fn();
    r.onChange(fn);
    r.changed();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
