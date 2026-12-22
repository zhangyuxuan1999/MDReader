// src/app/registry.ts — command registry shared by toolbar, palette, shortcuts and CM keymap.
// Registration is idempotent by id (re-registering replaces) and notifies onChange listeners
// synchronously so keymaps/toolbars can refresh.
import type { Command, CommandId, CommandRegistry } from '../shared/types';

export interface CommandRegistryOptions {
  /** Whether `c` may run now, asked on top of its own enabled() (CONTRACT §12.11: App's answer is no for an editor
   *  command in 预览). With it, every stored command's enabled() asks it too, so the palette (dims), the toolbar
   *  (aria-disabled) and run() (refuses) read one answer; call changed() when that answer may have changed. */
  available?(c: Command): boolean;
}

export interface AppCommandRegistry extends CommandRegistry {
  /** Runs the onChange listeners without a registration: what available() answers may have changed (the mode, a
   *  preview-edit session), so the toolbar and the shortcut bindings read enabled() again. */
  changed(): void;
}

export function createCommandRegistry(o: CommandRegistryOptions = {}): AppCommandRegistry {
  const commands = new Map<CommandId, Command>();
  const listeners = new Set<() => void>();
  const { available } = o;

  const notify = (): void => {
    for (const fn of Array.from(listeners)) fn();
  };

  /** The command as stored: as registered, or with enabled() asking available() first (its own enabled() still counts,
   *  called on the registered object, as before). */
  const stored = (c: Command): Command => {
    if (!available) return c;
    const own = c.enabled;
    return { ...c, enabled: () => available(c) && (own ? own.call(c) !== false : true) };
  };

  return {
    register(c) {
      commands.set(c.id, stored(c));
      notify();
    },
    get: (id) => commands.get(id),
    run(id) {
      const c = commands.get(id);
      if (!c || c.enabled?.() === false) return false;
      try {
        const r = c.run();
        if (r instanceof Promise) r.catch((err: unknown) => console.error(`[registry] ${id} failed`, err));
      } catch (err) {
        console.error(`[registry] ${id} threw`, err);
      }
      return true;
    },
    list: () => Array.from(commands.values()),
    onChange(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    changed: notify,
  };
}
