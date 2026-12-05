import { expect, test } from "bun:test";
import { restoreScroll } from "./restore-scroll";

/** A scroll box whose scrollTop is limited by its content, as in a browser. */
function box(max: number) {
  const listeners = new Map<string, () => void>();
  let top = 0;
  let grew: () => void = () => {};
  return {
    el: {
      get scrollTop() { return top; },
      set scrollTop(v: number) { top = Math.max(0, Math.min(v, max)); },
      addEventListener: (type: string, fn: () => void) => { listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); },
    },
    observe: (_el: unknown, fn: () => void) => { grew = fn; return () => { grew = () => {}; }; },
    grow: (to: number) => { max = to; grew(); },
    fire: (type: string) => listeners.get(type)?.(),
    listening: () => listeners.size > 0,
  };
}

test("goes straight to a reachable position", () => {
  const b = box(1000);
  const r = restoreScroll(b.el, 300, b.observe);
  expect(b.el.scrollTop).toBe(300);
  expect(r.stop()).toBe(false);
  expect(b.listening()).toBe(false);
});

test("keeps trying while content is still loading", () => {
  const b = box(100);
  const r = restoreScroll(b.el, 300, b.observe);
  expect(b.el.scrollTop).toBe(100);
  b.grow(250);
  expect(b.el.scrollTop).toBe(250);
  b.grow(800);
  expect(b.el.scrollTop).toBe(300);
  expect(r.stop()).toBe(false);
});

test("the user scrolling takes over", () => {
  const b = box(100);
  const r = restoreScroll(b.el, 300, b.observe);
  b.fire("wheel");
  b.grow(800);
  expect(b.el.scrollTop).toBe(100);
  expect(r.stop()).toBe(false);
});

test("stop reports that the position wasn't reached yet", () => {
  const b = box(100);
  const r = restoreScroll(b.el, 300, b.observe);
  expect(r.stop()).toBe(true);
  b.grow(800);
  expect(b.el.scrollTop).toBe(100);
});
