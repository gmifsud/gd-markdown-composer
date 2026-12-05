interface ScrollBox {
  scrollTop: number;
  addEventListener(type: string, listener: () => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Calls `onGrow` whenever the box's content changes size; returns how to stop. */
type ObserveContent<T> = (el: T, onGrow: () => void) => () => void;

const observeContent: ObserveContent<HTMLElement> = (el, onGrow) => {
  const observer = new ResizeObserver(onGrow);
  Array.from(el.children).forEach(child => observer.observe(child));
  return () => observer.disconnect();
};

const USER_SCROLLS = ["wheel", "pointerdown", "keydown", "touchmove"];

/**
 * Scrolls `el` to `top`. Content that is still loading (images, diagrams) can
 * make that position unreachable at first, so it tries again as the content
 * grows, until it gets there or the user scrolls. `stop` returns whether it
 * was still trying.
 */
export function restoreScroll(el: HTMLElement, top: number): { stop(): boolean };
export function restoreScroll<T extends ScrollBox>(el: T, top: number, observe: ObserveContent<T>): { stop(): boolean };
export function restoreScroll(el: HTMLElement, top: number, observe: ObserveContent<HTMLElement> = observeContent) {
  let trying = true;
  let unobserve = () => {};
  const finish = () => {
    trying = false;
    unobserve();
    USER_SCROLLS.forEach(type => el.removeEventListener(type, finish));
  };
  const attempt = () => {
    if (!trying) return;
    el.scrollTop = top;
    // Browsers round scroll positions to device pixels.
    if (Math.abs(el.scrollTop - top) <= 1) finish();
  };
  attempt();
  if (trying) {
    USER_SCROLLS.forEach(type => el.addEventListener(type, finish, { passive: true }));
    unobserve = observe(el, attempt);
  }
  return {
    stop() {
      const unfinished = trying;
      finish();
      return unfinished;
    },
  };
}
