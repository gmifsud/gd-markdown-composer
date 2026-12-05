import { test, expect } from "bun:test";
import {
  flushAllPendingSaves, flushPendingSave, registerPendingSave, saveFocused, setFocusedSave, type PendingSaveSource,
} from "./pending-saves";

function fake(paused: boolean, uri?: string, { dirty = true, ok = true } = {}) {
  const calls = { flush: 0 };
  const source: PendingSaveSource = {
    uri,
    isDirty: () => dirty,
    isPaused: () => paused,
    flush: async () => { calls.flush++; return ok; },
    flushOnUnload: () => true,
  };
  return { source, calls };
}

test("flushAllPendingSaves({ skipPaused }) skips a dirty source paused by a conflict", async () => {
  const normal = fake(false);
  const paused = fake(true);
  const off = [registerPendingSave(normal.source), registerPendingSave(paused.source)];
  try {
    expect(await flushAllPendingSaves({ skipPaused: true })).toBe(true);
    expect(normal.calls.flush).toBe(1);
    expect(paused.calls.flush).toBe(0);
  } finally {
    off.forEach(f => f());
  }
});

test("flushAllPendingSaves() without options flushes paused sources too", async () => {
  const normal = fake(false);
  const paused = fake(true);
  const off = [registerPendingSave(normal.source), registerPendingSave(paused.source)];
  try {
    await flushAllPendingSaves();
    expect(normal.calls.flush).toBe(1);
    expect(paused.calls.flush).toBe(1);
  } finally {
    off.forEach(f => f());
  }
});

test("saveFocused runs the focused save once, and nothing after it is cleared", async () => {
  let n = 0;
  setFocusedSave(async () => { n++; return true; });
  expect(await saveFocused()).toBe(true);
  expect(n).toBe(1);
  setFocusedSave(null);
  expect(await saveFocused()).toBe(true);
  expect(n).toBe(1);
});

test("flushPendingSave(uri) flushes only that document's editors, wherever they are", async () => {
  const moved = fake(false, "file:/a/x.md");
  const other = fake(false, "file:/a/y.md");
  const pausedElsewhere = fake(true, "db:3");
  const off = [moved, other, pausedElsewhere].map(f => registerPendingSave(f.source));
  try {
    expect(await flushPendingSave("file:/a/x.md")).toBe(true);
    expect(moved.calls.flush).toBe(1);
    expect(other.calls.flush).toBe(0);
    expect(pausedElsewhere.calls.flush).toBe(0);
  } finally {
    off.forEach(f => f());
  }
});

test("flushPendingSave(uri) waits on a clean editor too (a save may still be on its way)", async () => {
  const clean = fake(false, "db:1", { dirty: false });
  const off = registerPendingSave(clean.source);
  try {
    expect(await flushPendingSave("db:1")).toBe(true);
    expect(clean.calls.flush).toBe(1);
  } finally {
    off();
  }
});

test("flushPendingSave(uri) resolves false when that document couldn't be saved, true when nothing shows it", async () => {
  const failing = fake(true, "db:1", { ok: false });
  const off = registerPendingSave(failing.source);
  try {
    expect(await flushPendingSave("db:1")).toBe(false);
    expect(await flushPendingSave("db:2")).toBe(true);
  } finally {
    off();
  }
});
