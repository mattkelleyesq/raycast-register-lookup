# Register Lookup - Raycast extension (v1)

Search the vault Execution Register by ID (e.g. `AI-110`) or keyword, from a
local JSON file. Read-only, local-only, no network calls, no telemetry.

## What it does

- One command: **Search Register** (Cmd+Space, type the command name, then an
  ID or keyword). An optional launch argument (`raycast://extensions/.../search-register?arguments=...`)
  pre-fills the search with an ID.
- Exact ID matches float to the top, then ID prefix, then title / next-action
  keyword matches. Empty search lists all rows by ID.
- Detail pane shows domain, type, stage, status, ruling, next action,
  waiting-on, cadence, last evidence.
- Actions: Enter copies `AI-110 - <title>`; Cmd+Shift+C copies the full
  detail; Cmd+O opens the evidence file when the row's evidence is a real
  vault-relative file path (otherwise it shows a toast, never a crash);
  Cmd+R reloads the register.

## Data source (in order)

1. The file in the **Register JSON** preference (default
   `~/vault/personal-os/execution-os-block2/execution-register-v1.json`)
2. `<vault>/personal-os/execution-os-block2/register-core.json`
3. `<vault>/personal-os/execution-register.md` (FULL TABLE, columns mapped
   by header text)

The file is re-read on every command open, so the next regenerate is live
immediately. If no candidate can be read or parsed, the list shows an error
naming every path that was tried.

## Install on the Mac

Prerequisites: macOS, Raycast installed and signed in, Node.js 22+.

```bash
cd raycast-register-lookup/extension
npm install
npm run dev        # imports the extension into Raycast, hot-reloads on save
```

`npm run dev` leaves the extension installed after you stop it. To install
a built copy instead:

```bash
npm run build      # validates a production build into dist/
```

Then in Raycast run **Import Extension** and pick this folder. No Store
publication: this is a personal extension, installed locally only.

If the vault is not at `~/vault`, open the extension's preferences in
Raycast (Search Register -> Configure Command) and set **Vault Folder**;
**Register JSON** can point at a specific file instead.

The `author` field in `package.json` is `matt_kelley`, Matt's Raycast
handle, and `npm run lint` passes clean.

## Verify on the Mac (QA checklist)

1. `AI-110` returns "Gemini Batch Triage Runner - local schema-bound batch
   extraction script", status UNKNOWN, ruling RULING QUEUE, next action
   "Check whether Cloud Billing is linked to the AI Studio project…"
2. `AI-115` returns "Provider routing layer revision - AI Studio as a
   distinct scoped entry".
3. Keyword `gemini batch` returns AI-110 as the first hit.
4. `ZZ-999` shows the empty state ("No match"), no crash.
5. After a register regenerate, Cmd+R reloads and shows the new rows; with
   Wi-Fi off, search still works (the file is local).

## Development on this bench

```bash
npm install
npm test           # node:test via tsx, parser + ranking + fallback tests
npm run build      # ray build
npm run lint       # ray lint
```

## Scope (locked Dec 8, 2026)

Execution Register only, all rows including 1P- rows. No build-queue, no
iOS, no Notion, no hosted copy, no Store publication, no editing or ruling
from Raycast. The only test data in this repo is the 4 verified AI- rows in
`src/lib/__fixtures__/sample-register.json`.
