import { expect, test } from "bun:test";
import { holdDocument, isDocumentHeld, subscribeHandoff } from "./editor-handoff";

/** A promise and the functions that settle it. */
function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

test("a document is held from holdDocument until it is released", () => {
  const key = {};
  expect(isDocumentHeld(key)).toBe(false);
  const release = holdDocument(key);
  expect(isDocumentHeld(key)).toBe(true);
  release();
  expect(isDocumentHeld(key)).toBe(false);
});

test("release with nothing to wait for lets go at once and tells subscribers", () => {
  const key = {};
  let calls = 0;
  const off = subscribeHandoff(() => calls++);
  try {
    holdDocument(key)(null);
    expect(isDocumentHeld(key)).toBe(false);
    expect(calls).toBe(1);
  } finally {
    off();
  }
});

test("release waits for the save it is given to settle", async () => {
  const key = {};
  const save = deferred();
  let calls = 0;
  const off = subscribeHandoff(() => calls++);
  try {
    holdDocument(key)(save.promise);
    await tick();
    expect(isDocumentHeld(key)).toBe(true);
    expect(calls).toBe(0);
    save.resolve();
    await tick();
    expect(isDocumentHeld(key)).toBe(false);
    expect(calls).toBe(1);
  } finally {
    off();
  }
});

test("a save that fails also lets go", async () => {
  const key = {};
  const save = deferred();
  holdDocument(key)(save.promise);
  save.reject(new Error("offline"));
  await tick();
  expect(isDocumentHeld(key)).toBe(false);
});

test("a save that never settles lets go after the timeout", async () => {
  const key = {};
  const never = new Promise<void>(() => {});
  holdDocument(key)(never, 20);
  await tick(5);
  expect(isDocumentHeld(key)).toBe(true);
  await tick(40);
  expect(isDocumentHeld(key)).toBe(false);
});

test("a save that settles after the timeout doesn't release a later hold", async () => {
  const key = {};
  const save = deferred();
  holdDocument(key)(save.promise, 10);
  await tick(30);
  expect(isDocumentHeld(key)).toBe(false);
  // The next editor for the document mounts and holds it.
  const next = holdDocument(key);
  save.resolve();
  await tick();
  expect(isDocumentHeld(key)).toBe(true);
  next();
  expect(isDocumentHeld(key)).toBe(false);
});

test("two holds on one document: held until both let go; releasing twice counts once", () => {
  const key = {};
  const a = holdDocument(key);
  const b = holdDocument(key);
  a();
  a();
  expect(isDocumentHeld(key)).toBe(true);
  b();
  expect(isDocumentHeld(key)).toBe(false);
});

test("documents are told apart by object, not by content", () => {
  const key = { uri: "db:1" };
  const release = holdDocument(key);
  expect(isDocumentHeld({ uri: "db:1" })).toBe(false);
  release();
});

test("an unsubscribed listener hears nothing more", () => {
  let calls = 0;
  const off = subscribeHandoff(() => calls++);
  off();
  holdDocument({})();
  expect(calls).toBe(0);
});
