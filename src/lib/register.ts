// Pure parsing + ranking for the vault Execution Register.
// No Raycast imports here: this module is unit-tested with plain Node.
// Data sources, in priority order (see loadRegister):
//   1. execution-register-v1.json  - full register (~900 rows), rich fields
//   2. register-core.json          - lighter fallback (167 rows, no domain/type,
//                                     trigger_proposed is the next-action proxy)
//   3. execution-register.md      - "FULL TABLE" section, header-mapped columns
// Read-only. No network. The file is re-read on every command open.

import { promises as fs } from "node:fs";
import path from "node:path";

export interface RegisterRow {
  id: string;
  title: string;
  domain: string;
  type: string;
  status: string;
  ruling: string;
  stage: string;
  nextAction: string;
  evidence: string;
  waitingOn: string;
  cadence: string;
  lastEvidence: string;
  triggerClass: string;
  carry: string;
}

export interface RegisterLoadResult {
  rows: RegisterRow[];
  /** Absolute path of the file that actually supplied the rows. */
  sourcePath: string;
  /** "json" | "markdown" */
  sourceKind: "json" | "markdown";
}

const ID_RE = /^[A-Z0-9]+-\d+$/;
const EMPTY_VALUES = new Set(["", "none", "none ever", "n/a", "-"]);

function clean(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  return EMPTY_VALUES.has(text.toLowerCase()) ? "" : text;
}

/** Map one raw JSON row (either register shape) onto the canonical row. */
export function normalizeJsonRow(raw: unknown): RegisterRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = clean(r.id);
  if (!ID_RE.test(id)) return null;
  return {
    id,
    title: clean(r.asset ?? r.title ?? r.name),
    domain: clean(r.domain),
    type: clean(r.type),
    status: clean(r.status),
    ruling: clean(r.ruling ?? r.verdict),
    stage: clean(r.stage),
    // register-core.json has no next_action; trigger_proposed is its proxy.
    nextAction: clean(r.next_action ?? r.next_step ?? r.trigger_proposed),
    evidence: clean(r.evidence ?? r.evidence_path),
    waitingOn: clean(r.waiting_on),
    cadence: clean(r.cadence),
    lastEvidence: clean(r.last_evidence),
    triggerClass: clean(r.trigger_class),
    carry: clean(r.carry),
  };
}

/** Parse a JSON register document: a bare array, or { rows: [...] }. */
export function parseJsonRegister(text: string): RegisterRow[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Register JSON is not valid JSON.");
  }
  const list = Array.isArray(data)
    ? data
    : (data as Record<string, unknown>)?.rows;
  if (!Array.isArray(list)) {
    throw new Error(
      "Register JSON is not a list of rows (expected an array, or an object with a 'rows' array).",
    );
  }
  const rows = list
    .map(normalizeJsonRow)
    .filter((r): r is RegisterRow => r !== null);
  if (rows.length === 0) {
    throw new Error(
      "Register JSON parsed, but it contains no rows with a valid ID (e.g. AI-110).",
    );
  }
  return dedupe(rows);
}

/** Normalise a markdown table header cell for column matching. */
function headerKey(cell: string): string {
  return cell
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Header text (normalised) -> canonical field. The FULL TABLE header is:
// ID | Domain | Asset | Type | Status | Last evidence | Ruling (proposed) |
// Trigger class | Trigger (proposed) | Carry | Evidence path | Next action / position
const MD_COLUMNS: Record<string, keyof RegisterRow> = {
  id: "id",
  domain: "domain",
  asset: "title",
  type: "type",
  status: "status",
  "last evidence": "lastEvidence",
  "ruling proposed": "ruling",
  ruling: "ruling",
  "trigger class": "triggerClass",
  "trigger proposed": "nextAction",
  carry: "carry",
  "evidence path": "evidence",
  "next action position": "nextAction",
  "next action": "nextAction",
};

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Parse the markdown register. The file contains several tables (short
 * summary tables plus the FULL TABLE); every table whose header contains
 * both "ID" and "Asset" is parsed, and the widest one wins - that is the
 * FULL TABLE (12 columns). Columns are mapped by header text, so a column
 * reorder or an added column does not break parsing.
 */
export function parseMarkdownRegister(text: string): RegisterRow[] {
  const lines = text.split(/\r?\n/);
  let columnMap: Map<number, keyof RegisterRow> | null = null;
  let currentRows: RegisterRow[] = [];
  let bestRows: RegisterRow[] = [];
  let bestColumns = 0;

  const flushTable = () => {
    if (columnMap && currentRows.length > 0 && columnMap.size > bestColumns) {
      bestColumns = columnMap.size;
      bestRows = currentRows;
    }
    columnMap = null;
    currentRows = [];
  };

  for (const line of lines) {
    if (!line.trimStart().startsWith("|")) {
      flushTable();
      continue;
    }
    const cells = splitTableRow(line);
    if (cells.length < 2) continue;
    if (cells.every((c) => /^[-: ]*$/.test(c))) continue; // separator row

    const keys = cells.map(headerKey);
    if (keys.includes("id") && keys.includes("asset")) {
      // A new table header starts a new table.
      flushTable();
      columnMap = new Map();
      keys.forEach((key, index) => {
        const field = MD_COLUMNS[key];
        if (field) columnMap!.set(index, field);
      });
      continue;
    }
    if (!columnMap) continue;

    const raw: Record<string, string> = {};
    for (const [index, field] of columnMap) {
      // Later columns win when two headers map to the same field
      // (e.g. "Trigger (proposed)" and "Next action / position" both
      // feed nextAction; the dedicated Next-action column is last).
      raw[field] = cells[index] ?? "";
    }
    if (!ID_RE.test(raw.id ?? "")) continue;
    currentRows.push({
      id: clean(raw.id),
      title: clean(raw.title),
      domain: clean(raw.domain),
      type: clean(raw.type),
      status: clean(raw.status),
      ruling: clean(raw.ruling),
      stage: clean(raw.stage),
      nextAction: clean(raw.nextAction),
      evidence: clean(raw.evidence),
      waitingOn: clean(raw.waitingOn),
      cadence: clean(raw.cadence),
      lastEvidence: clean(raw.lastEvidence),
      triggerClass: clean(raw.triggerClass),
      carry: clean(raw.carry),
    });
  }
  flushTable();

  if (bestRows.length === 0) {
    throw new Error(
      "Markdown register parsed, but no table with ID + Asset columns yielded rows.",
    );
  }
  return dedupe(bestRows);
}

function dedupe(rows: RegisterRow[]): RegisterRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

export function expandHome(filePath: string): string {
  if (filePath.startsWith("~/")) {
    return path.join(process.env.HOME ?? "", filePath.slice(2));
  }
  return filePath;
}

export function defaultCandidatePaths(vaultPath: string): string[] {
  const vault = expandHome(vaultPath);
  return [
    path.join(
      vault,
      "personal-os/execution-os-block2/execution-register-v1.json",
    ),
    path.join(vault, "personal-os/execution-os-block2/register-core.json"),
    path.join(vault, "personal-os/execution-register.md"),
  ];
}

export interface LoadOptions {
  /** Explicit register file (from the file preference). Takes priority. */
  registerPath?: string;
  /** Vault folder (from the directory preference). Used for fallbacks. */
  vaultPath?: string;
}

/**
 * Load the register from disk, trying candidates in order. A file that
 * exists but fails to parse is skipped with its error recorded; if no
 * candidate works, the thrown error names every path that was tried.
 */
export async function loadRegister(
  options: LoadOptions = {},
): Promise<RegisterLoadResult> {
  const vaultPath = options.vaultPath?.trim() || "~/vault";
  const candidates: string[] = [];
  if (options.registerPath?.trim())
    candidates.push(expandHome(options.registerPath.trim()));
  for (const p of defaultCandidatePaths(vaultPath)) {
    if (!candidates.includes(p)) candidates.push(p);
  }

  const failures: string[] = [];
  for (const candidate of candidates) {
    let text: string;
    try {
      text = await fs.readFile(candidate, "utf8");
    } catch {
      failures.push(`${candidate} (not found)`);
      continue;
    }
    try {
      const rows = candidate.endsWith(".md")
        ? parseMarkdownRegister(text)
        : parseJsonRegister(text);
      return {
        rows,
        sourcePath: candidate,
        sourceKind: candidate.endsWith(".md") ? "markdown" : "json",
      };
    } catch (error) {
      failures.push(
        `${candidate} (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }
  throw new Error(
    "Could not load the Execution Register from any of these locations:\n" +
      failures.map((f) => `- ${f}`).join("\n"),
  );
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

function subsequenceScore(needle: string, haystack: string): number {
  // Cheap fuzzy match: every needle char appears in order in the haystack.
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j++;
  }
  return j === needle.length ? 1 : 0;
}

export function scoreRow(row: RegisterRow, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const id = row.id.toLowerCase();
  if (id === q) return 100;
  if (id.startsWith(q)) return 90;
  if (id.includes(q)) return 80;

  const title = row.title.toLowerCase();
  const domain = row.domain.toLowerCase();
  const next = row.nextAction.toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);

  if (words.length > 1) {
    const haystack = `${title} ${domain} ${next}`;
    if (words.every((w) => title.includes(w))) return 75;
    if (words.every((w) => haystack.includes(w))) return 70;
    return 0;
  }

  if (title.startsWith(q)) return 60;
  if (title.includes(q)) return 55;
  if (domain.includes(q) || next.includes(q)) return 45;
  if (subsequenceScore(q, title.replace(/[^a-z0-9]/g, ""))) return 30;
  if (subsequenceScore(q, id.replace("-", ""))) return 25;
  return 0;
}

/** Rank rows for a query: exact ID first, then prefix, then title/keyword. */
export function rankRows(rows: RegisterRow[], query: string): RegisterRow[] {
  const q = query.trim();
  if (!q) return [...rows].sort((a, b) => a.id.localeCompare(b.id));
  return rows
    .map((row) => ({ row, score: scoreRow(row, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id))
    .map((entry) => entry.row);
}

// ---------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------

export function copyLine(row: RegisterRow): string {
  return row.title ? `${row.id} - ${row.title}` : row.id;
}

export function detailMarkdown(row: RegisterRow): string {
  const lines = [`# ${row.id}`, "", row.title ? `**${row.title}**` : "", ""];
  const fields: [string, string][] = [
    ["Domain", row.domain],
    ["Type", row.type],
    ["Stage", row.stage],
    ["Status", row.status],
    ["Ruling", row.ruling],
    ["Next action", row.nextAction],
    ["Waiting on", row.waitingOn],
    ["Evidence", row.evidence],
    ["Cadence", row.cadence],
    ["Last evidence", row.lastEvidence],
  ];
  for (const [label, value] of fields) {
    if (value) lines.push(`**${label}:** ${value}`);
  }
  return lines.join("\n");
}

export function fullDetailText(row: RegisterRow): string {
  return `${copyLine(row)}\n${detailMarkdown(row).replace(/^# .*\n/, "")}`.trim();
}

/**
 * Resolve an evidence value to a vault-relative file path, or null when the
 * value is not a file path (e.g. "same", "4 reports", a description).
 * Only values that look like a relative path to a real file type count.
 */
export function resolveEvidencePath(
  row: RegisterRow,
  vaultPath: string,
): string | null {
  const evidence = row.evidence.trim();
  if (!evidence) return null;
  if (/^(same|none|no vault file.*|not fired|verbal .*)$/i.test(evidence))
    return null;
  const candidate = evidence.split(/\s+/)[0];
  if (!/\.(md|txt|pdf|json|docx|png|jpg)$/i.test(candidate)) return null;
  if (path.isAbsolute(candidate)) return candidate;
  if (candidate.includes("/"))
    return path.join(expandHome(vaultPath), candidate);
  return null;
}
