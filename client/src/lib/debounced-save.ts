interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Coalesces a burst of changes into one save after `delayMs` of quiet.
 * `flush` saves a pending change immediately (page hide or unload).
 */
export function createDebouncedSave(save: () => void, delayMs: number, timers: Timers = browserTimers) {
  let handle: unknown = null;
  const run = () => {
    handle = null;
    save();
  };
  return {
    schedule() {
      if (handle !== null) timers.clear(handle);
      handle = timers.set(run, delayMs);
    },
    flush() {
      if (handle === null) return;
      timers.clear(handle);
      run();
    },
  };
}
