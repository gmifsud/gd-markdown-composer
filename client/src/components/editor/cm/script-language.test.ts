import { expect, test } from "bun:test";
import { language } from "@codemirror/language";
import { toggleComment } from "@codemirror/commands";
import { createEditorState, docText, type SourceEditorConfig } from "./editor-state";
import { codeTools, loadScriptLanguage, scriptLanguage } from "./script-language";

const cfg: SourceEditorConfig = {
  fileType: "text",
  readOnly: false,
  wrap: false,
  compact: false,
  frontMatterHidden: false,
  onUnfoldFrontMatter() {},
  onDocChange() {},
};

test("the language is found from the file name", () => {
  expect(scriptLanguage("deploy.ps1")?.name).toBe("PowerShell");
  expect(scriptLanguage("C:\\scripts\\tools.psm1")?.name).toBe("PowerShell");
  expect(scriptLanguage("/home/me/run.py")?.name).toBe("Python");
  expect(scriptLanguage("build.sh")?.name).toBe("Shell");
  expect(scriptLanguage("app.ts")?.name).toBe("TypeScript");
  expect(scriptLanguage("Dockerfile")?.name).toBe("Dockerfile");
  expect(scriptLanguage("notes.xyz")).toBeNull();
  expect(scriptLanguage(undefined)).toBeNull();
});

test("a language that hasn't loaded yet leaves the file plain, without errors", () => {
  // Rust is never loaded in these tests.
  expect(createEditorState("fn main() {}", { ...cfg, fileName: "lib.rs" }).facet(language)).toBeNull();
});

test("once loaded, a script is parsed as its language", async () => {
  await loadScriptLanguage("run.py");
  expect(createEditorState("x = 1", { ...cfg, fileName: "run.py" }).facet(language)?.name).toBe("python");
  expect(await loadScriptLanguage("notes.xyz")).toBeNull();
});

/** Runs Ctrl+/ on the whole document. */
function commentAll(text: string, fileName: string) {
  let state = createEditorState(text, { ...cfg, fileName });
  state = state.update({ selection: { anchor: 0, head: state.doc.length } }).state;
  toggleComment({ state, dispatch: tr => { state = tr.state; } });
  return docText(state);
}

test("Ctrl+/ comments lines out in the script's own syntax, and back in", async () => {
  await Promise.all(["a.py", "a.ps1", "a.sh", "a.ts"].map(loadScriptLanguage));
  expect(commentAll("x = 1", "a.py")).toBe("# x = 1");
  expect(commentAll("Write-Host 1", "a.ps1")).toBe("# Write-Host 1");
  expect(commentAll("echo 1", "a.sh")).toBe("# echo 1");
  expect(commentAll("let x = 1;", "a.ts")).toBe("// let x = 1;");
  expect(commentAll("# x = 1", "a.py")).toBe("x = 1");
});

test("CRLF scripts stay CRLF when commented", async () => {
  await loadScriptLanguage("a.py");
  expect(commentAll("a = 1\r\nb = 2\r\n", "a.py")).toBe("# a = 1\r\n# b = 2\r\n");
});

test("code gets auto-closing brackets and folding; Markdown prose doesn't", () => {
  const tools = (fileType: SourceEditorConfig["fileType"], fileName?: string) =>
    createEditorState("", { ...cfg, fileType, fileName }).facet(codeTools);
  expect(tools("text", "run.py")).toBe(true);
  expect(tools("json")).toBe(true);
  expect(tools("yaml")).toBe(true);
  expect(tools("md")).toBe(false);
  // Plain text with no known language is prose too.
  expect(tools("text", "notes.txt")).toBe(false);
});
