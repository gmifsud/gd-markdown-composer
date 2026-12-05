import { isMap, isScalar, isSeq, parseAllDocuments, parseDocument, stringify as stringifyYaml } from "yaml";

/**
 * JSON and YAML helpers: sort keys and convert between the two. None of them
 * may change what a file means. Each one checks its own result and refuses
 * (throws, with a message for the user) instead of losing data.
 */

const compareKeys = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Significant digits a double keeps exactly enough to round-trip any decimal. */
const MAX_DIGITS = 17;

/**
 * Why rewriting this JSON through JavaScript would change it, or null when it
 * wouldn't: numbers JavaScript can't hold exactly, and duplicate keys (only
 * the last would survive). Assumes valid JSON.
 */
export function jsonLossRisk(text: string): string | null {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      // Skip the string, escapes included.
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c !== "-" && (c < "0" || c > "9")) continue;
    const token = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i))?.[0];
    if (!token) continue;
    i += token.length - 1;
    const [mantissa] = token.replace("-", "").split(/[eE]/);
    if (!mantissa.includes(".") && !/[eE]/.test(token)) {
      if (BigInt(mantissa) > BigInt(Number.MAX_SAFE_INTEGER)) {
        return `It contains a number too large for JavaScript to keep exactly (${token}).`;
      }
    } else if (mantissa.replace(".", "").replace(/^0+/, "").replace(/0+$/, "").length > MAX_DIGITS) {
      return `It contains a number with more precision than JavaScript keeps (${token}).`;
    }
  }
  const duplicate = parseDocument(text, { uniqueKeys: true }).errors.find(e => e.code === "DUPLICATE_KEY");
  if (duplicate) return "It has duplicate keys; only the last value of each would be kept.";
  return null;
}

function parseJsonSafely(text: string): unknown {
  const value = JSON.parse(text);
  const risk = jsonLossRisk(text);
  if (risk) throw new Error(risk);
  return value;
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => compareKeys(a, b))
        .map(([key, v]) => [key, sortValue(v)]),
    );
  }
  return value;
}

/** The indentation the text already uses (its first indented line); two spaces if none. */
function indentOf(text: string): string {
  return /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";
}

/** Sorts object keys at every level (item2 before item10); arrays keep their order. */
export function sortJsonKeys(text: string): string {
  const sorted = sortValue(parseJsonSafely(text));
  return JSON.stringify(sorted, null, indentOf(text)) + (text.endsWith("\n") ? "\n" : "");
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length
    && ka.every(k => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function sortYamlNode(node: unknown) {
  if (isMap(node)) {
    const keyOf = (k: unknown) => (isScalar(k) ? String(k.value) : String(k));
    node.items.sort((p, q) => compareKeys(keyOf(p.key), keyOf(q.key)));
    node.items.forEach(pair => sortYamlNode(pair.value));
  } else if (isSeq(node)) {
    node.items.forEach(sortYamlNode);
  }
}

const firstError = (docs: { errors: { message: string }[] }[]) => docs.flatMap(d => d.errors)[0];
const shortMessage = (message: string) => message.split("\n")[0].replace(/:$/, "");

/**
 * Sorts mapping keys at every level of every document. Comments move with
 * their keys. Refuses when the result would mean something else, for example
 * an alias that would come before its anchor.
 */
export function sortYamlKeys(text: string): string {
  const docs = parseAllDocuments(text);
  if (!Array.isArray(docs)) throw new Error("This doesn't look like YAML.");
  const error = firstError(docs);
  if (error) throw new Error(shortMessage(error.message));
  const before = docs.map(doc => doc.toJS());
  let result: string;
  try {
    docs.forEach(doc => sortYamlNode(doc.contents));
    result = docs.map(doc => doc.toString({ indent: 2, lineWidth: 0 })).join("");
  } catch {
    throw new Error("Sorting would change what this YAML means (an alias would come before its anchor).");
  }
  const again = parseAllDocuments(result);
  const same = Array.isArray(again) && !firstError(again)
    && deepEqual(again.map(doc => doc.toJS()), before);
  if (!same) throw new Error("Sorting would change what this YAML means (an alias would come before its anchor).");
  return result;
}

/** The same data as YAML. */
export function jsonToYaml(text: string): string {
  return stringifyYaml(parseJsonSafely(text), { lineWidth: 0 });
}

/** Turns YAML's big-integer values back into numbers, refusing any too large to keep exactly. */
function withExactNumbers(value: unknown): unknown {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error(`It contains a number too large for JSON in JavaScript to keep exactly (${value}).`);
    }
    return Number(value);
  }
  if (Array.isArray(value)) return value.map(withExactNumbers);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withExactNumbers(v)]));
  }
  return value;
}

/** The same data as JSON (one document only; comments can't be kept). */
export function yamlToJson(text: string): string {
  const docs = parseAllDocuments(text, { intAsBigInt: true });
  if (!Array.isArray(docs)) throw new Error("This doesn't look like YAML.");
  const error = firstError(docs);
  if (error) throw new Error(shortMessage(error.message));
  if (docs.length !== 1) throw new Error(`This file has ${docs.length} documents; a JSON file holds one.`);
  const value = withExactNumbers(docs[0].toJS());
  const json = JSON.stringify(value, null, 2);
  if (json === undefined || !deepEqual(JSON.parse(json), value)) {
    throw new Error("Some values can't be written as JSON (such as .inf or .nan).");
  }
  return json + "\n";
}
