import { describe, expect, test } from "bun:test";
import { focusEditor, registerEditorFocus, registerRevealHandler, requestReveal, type RevealTarget } from "./active-editor";

const target = (line: number): RevealTarget => ({ line });

describe("reveal handlers", () => {
  test("a request reaches only the handler of that document", () => {
    const calls: string[] = [];
    const off1 = registerRevealHandler("db:1", () => calls.push("1"));
    const off2 = registerRevealHandler("db:2", () => calls.push("2"));
    requestReveal("db:2", target(3));
    expect(calls).toEqual(["2"]);
    off1();
    off2();
  });

  test("unregistering one document leaves the other working", () => {
    const calls: string[] = [];
    const off1 = registerRevealHandler("db:1", () => calls.push("1"));
    const off2 = registerRevealHandler("db:2", () => calls.push("2"));
    off1();
    requestReveal("db:2", target(0));
    expect(calls).toEqual(["2"]);
    off2();
  });

  test("an earlier unregister does not remove a later registration for the same document", () => {
    const calls: string[] = [];
    const offOld = registerRevealHandler("db:5", () => calls.push("old"));
    const offNew = registerRevealHandler("db:5", () => calls.push("new"));
    offOld();
    requestReveal("db:5", target(0));
    expect(calls).toEqual(["new"]);
    offNew();
  });

  test("a request for an unmounted document runs when its handler registers", async () => {
    const got: RevealTarget[] = [];
    requestReveal("db:9", target(7));
    const off = registerRevealHandler("db:9", t => got.push(t));
    expect(got).toEqual([]);
    await new Promise(r => setTimeout(r, 60));
    expect(got).toEqual([target(7)]);
    off();
  });
});

describe("editor focus", () => {
  test("reaches the editor of that document and reports whether it took focus", () => {
    const calls: string[] = [];
    const off1 = registerEditorFocus("db:1", () => { calls.push("1"); return true; });
    const off2 = registerEditorFocus("db:2", () => { calls.push("2"); return false; });
    expect(focusEditor("db:1")).toBe("focused");
    expect(focusEditor("db:2")).toBe("no-source");
    expect(calls).toEqual(["1", "2"]);
    off1();
    off2();
  });

  test("a document without a mounted editor is not mounted", () => {
    expect(focusEditor("db:404")).toBe("not-mounted");
  });

  test("an earlier unregister does not remove a later registration for the same document", () => {
    const offOld = registerEditorFocus("db:7", () => false);
    const offNew = registerEditorFocus("db:7", () => true);
    offOld();
    expect(focusEditor("db:7")).toBe("focused");
    offNew();
    expect(focusEditor("db:7")).toBe("not-mounted");
  });
});
