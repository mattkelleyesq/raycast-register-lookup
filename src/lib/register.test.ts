// Tests for src/lib/register.ts. Run: npm test
// Fixtures: the 4 verified AI- rows in __fixtures__/sample-register.json,
// plus synthetic rows invented for this test file only (IDs AI-900+).
// No real register data beyond those 4 rows is committed here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  copyLine,
  defaultCandidatePaths,
  detailMarkdown,
  expandHome,
  loadRegister,
  normalizeJsonRow,
  parseJsonRegister,
  parseMarkdownRegister,
  rankRows,
  resolveEvidencePath,
  type RegisterRow,
} from "./register";

const samplePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "__fixtures__/sample-register.json",
);

async function loadSample(): Promise<RegisterRow[]> {
  return parseJsonRegister(await readFile(samplePath, "utf8"));
}

// Synthetic register-core-shaped rows (invented, not from the vault).
const coreRows = [
  {
    id: "AI-900",
    asset: "Synthetic core row with trigger",
    status: "RUNNING",
    ruling: "KEEP",
    evidence_path: "synthetic/evidence-900.md",
    cadence: "daily",
    last_evidence: "2026-12-01",
    carry: null,
    trigger_class: "T0 MACHINE",
    waiting_on: "AI-901",
    trigger_proposed: "Run the synthetic check each morning",
    stage: "Running",
  },
  {
    id: "AI-901",
    asset: "Synthetic core row, no trigger",
    status: "UNKNOWN",
    ruling: "FIX",
    evidence_path: "none",
    cadence: "",
    last_evidence: "",
    carry: null,
    trigger_class: "",
    waiting_on: "",
    trigger_proposed: "",
    stage: "Idea",
  },
];

// Synthetic markdown FULL TABLE (invented rows, header-mapped columns).
const markdownTable = [
  "# EXECUTION REGISTER",
  "",
  "## FULL TABLE (2 rows, 12 columns)",
  "| ID | Domain | Asset | Type | Status | Last evidence | Ruling (proposed) | Trigger class | Trigger (proposed) | Carry | Evidence path | Next action / position |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|",
  "| AI-902 | AI/Vault | Synthetic markdown row | build | PARTIAL | 2026-12-02 | FIX | T5 ONE-SHOT | do the synthetic thing |  | synthetic/md-902.md | finish the synthetic thing |",
  "| AI-903 | AI/Vault | Second synthetic markdown row | decision | DORMANT | 2026-11-01 | KILL |  |  |  | none |  |",
  "",
].join("\n");

describe("parseJsonRegister - sample (verified AI- rows)", () => {
  it("parses the 4 sample rows", async () => {
    const rows = await loadSample();
    assert.equal(rows.length, 4);
    assert.deepEqual(
      rows.map((r) => r.id),
      ["AI-109", "AI-110", "AI-111", "AI-115"],
    );
  });

  it("maps AI-110 title and next action verbatim", async () => {
    const rows = await loadSample();
    const row = rows.find((r) => r.id === "AI-110");
    assert.equal(
      row?.title,
      "Gemini Batch Triage Runner - local schema-bound batch extraction script",
    );
    assert.equal(
      row?.nextAction,
      "Check whether Cloud Billing is linked to the AI Studio project (hard prerequisite, blocks everything else)",
    );
    assert.equal(row?.ruling, "RULING QUEUE");
    assert.equal(row?.status, "UNKNOWN");
  });
});

describe("normalizeJsonRow - register-core shape", () => {
  it("uses trigger_proposed as the next action and keeps stage/waiting_on", () => {
    const row = normalizeJsonRow(coreRows[0]);
    assert.equal(row?.nextAction, "Run the synthetic check each morning");
    assert.equal(row?.stage, "Running");
    assert.equal(row?.waitingOn, "AI-901");
    assert.equal(row?.domain, "");
    assert.equal(row?.type, "");
  });

  it("turns 'none' evidence into an empty string", () => {
    assert.equal(normalizeJsonRow(coreRows[1])?.evidence, "");
  });

  it("rejects rows without a valid ID", () => {
    assert.equal(normalizeJsonRow({ asset: "no id" }), null);
    assert.equal(normalizeJsonRow({ id: "not-an-id", asset: "x" }), null);
  });
});

describe("parseJsonRegister - errors", () => {
  it("throws a clear error on malformed JSON", () => {
    assert.throws(() => parseJsonRegister("{not json"), /not valid JSON/);
  });

  it("throws a clear error when the JSON is not a row list", () => {
    assert.throws(
      () => parseJsonRegister('{"hello": 1}'),
      /not a list of rows/,
    );
  });

  it("throws when no rows have a valid ID", () => {
    assert.throws(
      () => parseJsonRegister('[{"asset": "x"}]'),
      /no rows with a valid ID/,
    );
  });

  it("accepts a { rows: [...] } wrapper and dedupes by ID", () => {
    const rows = parseJsonRegister(
      JSON.stringify({ rows: [...coreRows, coreRows[0]] }),
    );
    assert.equal(rows.length, 2);
  });
});

describe("parseMarkdownRegister", () => {
  it("parses the FULL TABLE by header, with correct columns", () => {
    const rows = parseMarkdownRegister(markdownTable);
    assert.equal(rows.length, 2);
    const row = rows.find((r) => r.id === "AI-902");
    assert.equal(row?.title, "Synthetic markdown row");
    assert.equal(row?.domain, "AI/Vault");
    assert.equal(row?.type, "build");
    assert.equal(row?.status, "PARTIAL");
    assert.equal(row?.ruling, "FIX");
    assert.equal(row?.nextAction, "finish the synthetic thing");
    assert.equal(row?.evidence, "synthetic/md-902.md");
    assert.equal(row?.lastEvidence, "2026-12-02");
  });

  it("throws a clear error when there is no ID + Asset table", () => {
    assert.throws(
      () => parseMarkdownRegister("# nothing here\n"),
      /no table with ID \+ Asset/,
    );
  });
});

describe("rankRows", () => {
  it("exact ID wins: AI-110 first", async () => {
    const rows = await loadSample();
    assert.equal(rankRows(rows, "AI-110")[0]?.id, "AI-110");
    assert.equal(rankRows(rows, "ai-110")[0]?.id, "AI-110");
  });

  it("keyword 'gemini batch' finds AI-110 first", async () => {
    const rows = await loadSample();
    assert.equal(rankRows(rows, "gemini batch")[0]?.id, "AI-110");
  });

  it("prefix ID matches rank above keyword matches, in ID order", async () => {
    const rows = await loadSample();
    // "AI-11" is a prefix of both AI-110 and AI-111; both score the same,
    // so ID order decides, and both outrank any keyword hit.
    assert.deepEqual(
      rankRows(rows, "AI-11").map((r) => r.id),
      ["AI-110", "AI-111", "AI-115"],
    );
  });

  it("miss returns an empty list, no crash", async () => {
    const rows = await loadSample();
    assert.deepEqual(rankRows(rows, "ZZ-999"), []);
    assert.deepEqual(rankRows(rows, "zzzz"), []);
  });

  it("empty query returns all rows sorted by ID", async () => {
    const rows = await loadSample();
    assert.deepEqual(
      rankRows(rows, "").map((r) => r.id),
      ["AI-109", "AI-110", "AI-111", "AI-115"],
    );
  });
});

describe("loadRegister - disk fallbacks", () => {
  it("missing files produce an error naming the expected paths", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "reg-missing-"));
    await assert.rejects(
      () =>
        loadRegister({
          registerPath: path.join(dir, "nope.json"),
          vaultPath: dir,
        }),
      (error: Error) =>
        /Could not load the Execution Register/.test(error.message) &&
        error.message.includes("nope.json"),
    );
  });

  it("falls back to register-core.json when the v1 file is absent", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "reg-fallback-"));
    const block = path.join(dir, "personal-os/execution-os-block2");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(block, { recursive: true });
    await writeFile(
      path.join(block, "register-core.json"),
      JSON.stringify(coreRows),
    );
    const result = await loadRegister({ vaultPath: dir });
    assert.equal(result.rows.length, 2);
    assert.equal(result.sourceKind, "json");
    assert.ok(result.sourcePath.endsWith("register-core.json"));
  });

  it("falls back to the markdown register when both JSON files are absent", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "reg-md-"));
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(dir, "personal-os"), { recursive: true });
    await writeFile(
      path.join(dir, "personal-os/execution-register.md"),
      markdownTable,
    );
    const result = await loadRegister({ vaultPath: dir });
    assert.equal(result.rows.length, 2);
    assert.equal(result.sourceKind, "markdown");
  });

  it("a malformed v1 file falls through to the next candidate", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "reg-bad-"));
    const block = path.join(dir, "personal-os/execution-os-block2");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(block, { recursive: true });
    await writeFile(path.join(block, "execution-register-v1.json"), "{broken");
    await writeFile(
      path.join(block, "register-core.json"),
      JSON.stringify(coreRows),
    );
    const result = await loadRegister({ vaultPath: dir });
    assert.equal(result.rows.length, 2);
    assert.ok(result.sourcePath.endsWith("register-core.json"));
  });
});

describe("presentation helpers", () => {
  it("copyLine is 'ID - title'", async () => {
    const rows = await loadSample();
    assert.equal(
      copyLine(rows[1]),
      "AI-110 - Gemini Batch Triage Runner - local schema-bound batch extraction script",
    );
  });

  it("detailMarkdown includes the key fields and omits empty ones", async () => {
    const rows = await loadSample();
    const md = detailMarkdown(rows[1]);
    assert.match(md, /# AI-110/);
    assert.match(md, /Next action/);
    assert.doesNotMatch(md, /Waiting on/);
  });

  it("resolveEvidencePath resolves vault-relative .md paths and rejects descriptions", () => {
    const withFile: RegisterRow = {
      ...(normalizeJsonRow(coreRows[0]) as RegisterRow),
    };
    assert.equal(
      resolveEvidencePath(withFile, "~/vault"),
      path.join(expandHome("~/vault"), "synthetic/evidence-900.md"),
    );
    const descriptive: RegisterRow = {
      ...withFile,
      evidence: "4 reports 6/28, 7/16",
    };
    assert.equal(resolveEvidencePath(descriptive, "~/vault"), null);
    const same: RegisterRow = { ...withFile, evidence: "same" };
    assert.equal(resolveEvidencePath(same, "~/vault"), null);
  });

  it("defaultCandidatePaths are the three locked locations, in order", () => {
    assert.deepEqual(defaultCandidatePaths("~/vault"), [
      path.join(
        expandHome("~/vault"),
        "personal-os/execution-os-block2/execution-register-v1.json",
      ),
      path.join(
        expandHome("~/vault"),
        "personal-os/execution-os-block2/register-core.json",
      ),
      path.join(expandHome("~/vault"), "personal-os/execution-register.md"),
    ]);
  });
});
