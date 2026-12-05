import { Facet, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { LanguageDescription, foldGutter, foldKeymap, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";

/**
 * Scripts and other code files (.ps1, .py, .sh, .ts, Dockerfile…) open as
 * "text" files; their language comes from the file name. @codemirror/
 * language-data knows about 150 languages and loads each one on demand, as its
 * own chunk, so only the languages of files actually opened are downloaded.
 */

/** The language of a file, from its name (or path); null when unknown. */
export function scriptLanguage(fileName: string | undefined): LanguageDescription | null {
  if (!fileName) return null;
  const name = fileName.replace(/^.*[\\/]/, "");
  return LanguageDescription.matchFilename(languages, name);
}

/** Loads a file's language. Afterwards `scriptLanguage(name).support` is set, so editors can use it at once. */
export async function loadScriptLanguage(fileName: string | undefined): Promise<LanguageSupport | null> {
  const description = scriptLanguage(fileName);
  return description ? description.load() : null;
}

/** True when an editor has the code-editing tools (`codeEditing`). */
export const codeTools = Facet.define<boolean, boolean>({ combine: values => values.some(Boolean) });

/**
 * Editing help for code and data (not Markdown or unrecognised plain text,
 * which are prose): brackets and quotes close themselves, and blocks fold
 * from the gutter or with Ctrl+Shift+[ and ].
 */
export function codeEditing(): Extension {
  return [
    codeTools.of(true),
    closeBrackets(),
    foldGutter(),
    keymap.of([...closeBracketsKeymap, ...foldKeymap]),
  ];
}
