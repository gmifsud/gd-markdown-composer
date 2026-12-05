import { test, expect } from "bun:test";
import { createDebouncedSave } from "./debounced-save";

/** A hand-driven timer, so the test controls when the delay "elapses". */
function manualTimers() {
  let next: (() => void) | null = null;
  return {
    timers: {
      set: (fn: () => void) => { next = fn; return 1; },
      clear: () => { next = null; },
    },
    elapse: () => { const fn = next; next = null; fn?.(); },
    pending: () => next !== null,
  };
}

test("several changes in a burst are saved once, after the delay", () => {
  const t = manualTimers();
  let saves = 0;
  const saver = createDebouncedSave(() => { saves++; }, 300, t.timers);
  saver.schedule();
  saver.schedule();
  saver.schedule();
  expect(saves).toBe(0);
  t.elapse();
  expect(saves).toBe(1);
});

test("flush saves a pending change at once, and only once", () => {
  const t = manualTimers();
  let saves = 0;
  const saver = createDebouncedSave(() => { saves++; }, 300, t.timers);
  saver.schedule();
  saver.flush();
  expect(saves).toBe(1);
  expect(t.pending()).toBe(false);
  saver.flush();
  expect(saves).toBe(1);
});
