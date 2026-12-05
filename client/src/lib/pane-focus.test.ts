import { describe, expect, test } from "bun:test";
import { focusPlaceOf, requestPaneFocus, shouldTakeDomFocus, takePaneFocusRequest } from "./pane-focus";

/** A stand-in for an element: `pane` is the id on its closest `[data-pane-id]` ancestor, if any. */
const el = (pane: string | null) => ({
  closest: (selector: string) => {
    expect(selector).toBe("[data-pane-id]");
    return pane === null ? null : { getAttribute: (name: string) => (name === "data-pane-id" ? pane : null) };
  },
});

describe("focusPlaceOf", () => {
  const body = el(null);

  test("nothing focused, or the body, is nowhere", () => {
    expect(focusPlaceOf(null, body)).toBe("none");
    expect(focusPlaceOf(body, body)).toBe("none");
  });

  test("an element inside a pane is in that pane", () => {
    expect(focusPlaceOf(el("p2"), body)).toEqual({ pane: "p2" });
  });

  test("an element outside every pane (explorer, dialog, palette) is outside", () => {
    expect(focusPlaceOf(el(null), body)).toBe("outside");
  });
});

describe("pane focus requests", () => {
  test("are taken once, with the pane focus was in", () => {
    requestPaneFocus({ pane: "p1" }, 1000);
    expect(takePaneFocusRequest(1010)).toEqual({ from: "p1", at: 1000 });
    expect(takePaneFocusRequest(1020)).toBeNull();
  });

  test("record no pane when focus was outside the panes or nowhere", () => {
    requestPaneFocus("outside", 0);
    expect(takePaneFocusRequest(0)?.from).toBeNull();
    requestPaneFocus("none", 0);
    expect(takePaneFocusRequest(0)?.from).toBeNull();
  });

  test("a stale request (its action changed nothing) is dropped", () => {
    requestPaneFocus({ pane: "p1" }, 0);
    expect(takePaneFocusRequest(5000)).toBeNull();
    expect(takePaneFocusRequest(5001)).toBeNull();
  });

  test("an explicit request (Focus Pane N) says so", () => {
    requestPaneFocus("outside", 0, true);
    expect(takePaneFocusRequest(0)).toEqual({ from: null, at: 0, explicit: true });
    requestPaneFocus({ pane: "p1" }, 0);
    expect(takePaneFocusRequest(0)?.explicit).toBeUndefined();
  });

  test("a newer request replaces an older one", () => {
    requestPaneFocus({ pane: "p1" }, 0);
    requestPaneFocus("outside", 10);
    expect(takePaneFocusRequest(20)).toEqual({ from: null, at: 10 });
  });
});

describe("shouldTakeDomFocus", () => {
  const fromP1 = { from: "p1", at: 0 };
  const fromOutside = { from: null, at: 0 };
  const explicit = { from: null, at: 0, explicit: true };

  test("focus in another pane moves to the newly focused one, request or not", () => {
    expect(shouldTakeDomFocus("p2", { pane: "p1" }, null)).toBe(true);
    expect(shouldTakeDomFocus("p2", { pane: "p1" }, fromP1)).toBe(true);
  });

  test("focus already inside the pane stays", () => {
    expect(shouldTakeDomFocus("p2", { pane: "p2" }, null)).toBe(false);
    expect(shouldTakeDomFocus("p2", { pane: "p2" }, fromP1)).toBe(false);
  });

  test("focus outside every pane is never taken", () => {
    expect(shouldTakeDomFocus("p2", "outside", null)).toBe(false);
    expect(shouldTakeDomFocus("p2", "outside", fromP1)).toBe(false);
  });

  test("an explicit request (Focus Pane N) takes focus from outside the panes, or from nowhere", () => {
    expect(shouldTakeDomFocus("p2", "outside", explicit)).toBe(true);
    expect(shouldTakeDomFocus("p2", "none", explicit)).toBe(true);
    expect(shouldTakeDomFocus("p2", { pane: "p1" }, explicit)).toBe(true);
    // Already there: nothing to do.
    expect(shouldTakeDomFocus("p2", { pane: "p2" }, explicit)).toBe(false);
  });

  test("lost focus is taken only if the action started with focus in a pane", () => {
    // A split or join removed the element that had focus.
    expect(shouldTakeDomFocus("p2", "none", fromP1)).toBe(true);
    // Joining back into the same pane id: its old editor is gone all the same.
    expect(shouldTakeDomFocus("p1", "none", fromP1)).toBe(true);
    // Start-up, or a pane closing: nothing asked for the caret.
    expect(shouldTakeDomFocus("p2", "none", null)).toBe(false);
    expect(shouldTakeDomFocus("p2", "none", fromOutside)).toBe(false);
  });
});
