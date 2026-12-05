/**
 * Lines up the columns of every Markdown (GFM) table: cells are padded to
 * their column's width and aligned as the delimiter row says (:--, :-:, --:).
 * Cell text is never changed or dropped: short rows get empty cells, extra
 * cells are kept as they are. Tables in fenced code and front matter are left
 * alone. Positions are offsets in the text as given (editor positions when it
 * comes from the editor).
 */

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

type Align = "none" | "left" | "center" | "right";

interface Line {
  text: string;
  start: number;
  /** The line break after it ("" for the last line). */
  eol: string;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DELIMITER_CELL = /^:?-+:?$/;

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  const re = /(.*?)(\r\n|\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m.index < text.length) {
    lines.push({ text: m[1], start: m.index, eol: m[2] });
    if (!m[2]) break;
  }
  return lines;
}

/** Cells of a table row, split on pipes that aren't escaped (\|). */
function cellsOf(row: string): string[] {
  let s = row.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cell += "\\|"; i++; continue; }
    if (s[i] === "|") { cells.push(cell.trim()); cell = ""; continue; }
    cell += s[i];
  }
  cells.push(cell.trim());
  return cells;
}

const hasPipe = (line: string) => /(^|[^\\])\|/.test(line);

function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : left ? "left" : "none";
}

function pad(text: string, width: number, align: Align): string {
  const space = width - text.length;
  if (space <= 0) return text;
  if (align === "right") return " ".repeat(space) + text;
  if (align === "center") {
    const before = Math.floor(space / 2);
    return " ".repeat(before) + text + " ".repeat(space - before);
  }
  return text + " ".repeat(space);
}

function delimiter(width: number, align: Align): string {
  if (align === "center") return ":" + "-".repeat(width - 2) + ":";
  if (align === "left") return ":" + "-".repeat(width - 1);
  if (align === "right") return "-".repeat(width - 1) + ":";
  return "-".repeat(width);
}

function formatTable(rows: string[], indent: string): string[] {
  // cellsOf trims each row's own leading space, however much indent it has.
  const [header, delim, ...body] = rows.map(cellsOf);
  const aligns = delim.map(alignOf);
  const columns = header.length;
  const widths = header.map((_, c) => Math.max(3, ...[header, ...body].map(r => (r[c] ?? "").length)));
  const render = (cells: string[]) => {
    const fitted = widths.map((w, c) => pad(cells[c] ?? "", w, aligns[c]));
    return `${indent}| ${[...fitted, ...cells.slice(columns)].join(" | ")} |`;
  };
  return [render(header), `${indent}| ${widths.map((w, c) => delimiter(w, aligns[c])).join(" | ")} |`, ...body.map(render)];
}

/** The tables in the text, as ranges of line indexes (first: header, last: last row). */
function findTables(lines: Line[]): { first: number; last: number }[] {
  const tables: { first: number; last: number }[] = [];
  let i = 0;
  // YAML front matter at the very top.
  if (lines[0]?.text.trim() === "---") {
    const end = lines.findIndex((l, n) => n > 0 && /^(---|\.\.\.)\s*$/.test(l.text));
    if (end > 0) i = end + 1;
  }
  let fence: string | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i].text;
    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch) { fence = fenceMatch[1]; continue; }

    const next = lines[i + 1]?.text;
    if (!hasPipe(line) || next === undefined) continue;
    const header = cellsOf(line);
    const delim = cellsOf(next);
    if (delim.length !== header.length || !delim.every(c => DELIMITER_CELL.test(c))) continue;

    let last = i + 1;
    while (last + 1 < lines.length && lines[last + 1].text.trim() && hasPipe(lines[last + 1].text)) last++;
    tables.push({ first: i, last });
    i = last;
  }
  return tables;
}

/** How many tables the text has (in Markdown, not in code blocks or front matter). */
export function countTables(text: string): number {
  return findTables(linesOf(text)).length;
}

/** One edit per table whose layout changes. */
export function tableEdits(text: string): TextEdit[] {
  const lines = linesOf(text);
  const edits: TextEdit[] = [];
  for (const { first, last } of findTables(lines)) {
    const indent = /^\s*/.exec(lines[first].text)![0];
    const rows = lines.slice(first, last + 1).map(l => l.text);
    const eol = lines[first].eol || "\n";
    const from = lines[first].start;
    const to = lines[last].start + lines[last].text.length;
    const insert = formatTable(rows, indent).join(eol);
    if (insert !== text.slice(from, to)) edits.push({ from, to, insert });
  }
  return edits;
}

/** The text with every table lined up. */
export function formatTables(text: string): string {
  return tableEdits(text).reduceRight((out, e) => out.slice(0, e.from) + e.insert + out.slice(e.to), text);
}
