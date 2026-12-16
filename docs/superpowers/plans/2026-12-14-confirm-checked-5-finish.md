# Confirm checked — Wave 5: Finish

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new e2e story, the demo uploads, a narrow-layout and accessibility pass over the three strategies, the docs sweep and design record, and the owner's test server running on the LAN with a walkthrough. No push, no PR.

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D33, D34, D36–D40, D46, section N item 5; decision 11). Global Constraints, Review Focus, plan calls (P5, P6) and the coverage matrix: [the index](2026-12-14-confirm-checked.md).

Tasks: F1 ∥ F2 ∥ F3; F4 after them; F5 last, alone. Wave gate between F4 and F5.

---

### Task F1: The e2e story `scripts/e2e-confirm-checked.ts` (D46)

Implementer: `anthropic/claude-sonnet-5-5`, high.

**Files:**
- Create: `scripts/e2e-confirm-checked.ts` (`checkConfirmChecked(ctx, dayDeps, httpDeps, seeded, db)`), called last from `scripts/e2e.ts`
- Docs: the story in `docs/agentic_dev/testing/e2e-mr-vr.md` (or, if that file would pass 25600 bytes, a new `docs/agentic_dev/testing/e2e-confirm-checked.md` with a row in `docs/agentic_dev/testing/README.md`), its place in `docs/agentic_dev/testing/e2e-order.md`

Its own tickers (`CCVR`, `CCIB`, `CCMR`), so it disturbs no other story. Checks (each an `ok(...)`):
- VR: three screenshots of one buy day (rows 1–14, 10–24, 20–30 of a 30-rung ladder) through `POST /api/captures`; `GET .../pending/view` shows one group with 30 left lines and shots 1–3; three typed fills equal to rungs 3–5 show as `same`; the press with New ticked answers `done`, `booked 27`, `cleared 3`; no row of the day waits; every fill booked before still exists; the three typed fills now carry their rows' order identity; a fourth screenshot of the same day showing rungs 3–5 leaves no waiting row and no marked row for them (the intake drops them against the stamped fills; call 9).
- IB: an assumed day (the 04:30 job, a stored close) settled by ticking its filled orders: the answer `settled 1`, the day `manual`, `resent` true; the Undo route undoes it.
- MR: an open correction applied (both boxes) and an older fill of another bucket deleted in one day: `applied 1`, `deleted 1`; a refused booking in a second day of the same press leaves that day's delete unwritten (DB rollback, D-MR1).

- [ ] **Step 1:** Write the story and register it.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → PASS with the new checks printed; `bun run typecheck`; `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 3: Commit** `test: e2e story for Confirm checked in VR, IB and MR`.

---

### Task F2: Demo uploads, AGENTS.md and the testing docs (D36, D37 uploads, D39)

Implementer: `anthropic/claude-sonnet-5-5`, medium.

**Files:**
- Create: `scripts/demo-pending-uploads.ts`
- Modify: `scripts/demo-pending-serve.ts` (writes the upload images and the samples into `apps/web/dist/demo-uploads/` after the build, registers their answers with the fake endpoint, prints per story which file to upload and what it adds), `scripts/demo-pending-vision.test.ts`, `AGENTS.md` (under "Commands": `bun --no-env-file scripts/demo-pending.ts [database] [--at <ISO instant>]` and `bun --no-env-file scripts/demo-pending-serve.ts [database] [--port <n>]`, each with a link to `docs/agentic_dev/testing/demo-pending.md`), `docs/agentic_dev/testing/demo-pending.md`

**Interfaces — Produces:**

```ts
/** Two upload images per strategy, built from the demo database: each answer adds rows to the day the story's group is on now (read from the view routes or the repositories), so the uploads stay right whatever the hour (plan call P5). */
export function demoUploads(read: { vrBuyDay: string; vrSellDay: string; ibRowsDay: string; mrDay: string; tickers: { vr: string; ib: string; mr: string } }): Promise<StoryImage[]>
```

The VR pair: `vr-next-shot.png` shows rungs 3–5 again plus one new rung of the buy day (once the owner has confirmed the day, rungs 3–5 leave no waiting or marked row, only the new rung waits: call 9), `vr-late-sell.png` adds a row to the sell day. IB: two rows on the screenshot day (one `update`, one `new`). MR: a row on `DEMOM`'s day (`new`) and one that grows an order (a new correction).

- [ ] **Step 1: Write the failing test** in `scripts/demo-pending-vision.test.ts`: `the upload answers add rows to the days given and carry the strategy's ticker`; `every upload image is distinct from every story image and every sample`.
- [ ] **Step 2: Run it to see it fail** — `bun test scripts/demo-pending-vision.test.ts`.
- [ ] **Step 3: Implement**; update AGENTS.md and the testing doc.
- [ ] **Step 4: Run** `bun test scripts/demo-pending-vision.test.ts scripts/demo-pending-serve.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS (AGENTS.md stays under 32768 bytes).
- [ ] **Step 5: Commit** `feat: demo uploads for the pending demo; AGENTS.md demo commands`.

---

### Task F3: Narrow layout and accessibility over the three strategies (D33, D34)

Implementer: `anthropic/claude-fable-5-2`.

**Files:**
- Modify: `apps/web/src/components/vr/VrReview.test.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`, `apps/web/src/components/forms/MrReview.test.tsx` (new tests below), and whatever adapter or shared component the tests show wrong (`apps/web/src/components/pending/*`, the three adapters), the catalogs if a label is missing
- Docs: `docs/agentic_dev/shared/pending-review-web.md` (what the pass settled)

- [ ] **Step 1: Write the failing tests** (stub `window.matchMedia` for narrow):
  - in each of the three files: `narrow: each line is a card, strip on top, left above right, the strategy's columns read straight down`; `every box's label names the action and the fill in the strategy's words` (VR "(shot 2)", IB "(assumed)" and "Book as filled: Buy 4 MOC on …", MR the bucket); `the toolbar scrolls sideways and keeps its counts; the footer stays reachable`.
  - `MrReview.test.tsx`: `the bucket picker is reachable by keyboard after its box, and choosing a bucket does not toggle the box`.
  - `IbReview.test.tsx`: `an assumed group's head and its Nothing filled box are labelled with the day`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/vr/VrReview.test.tsx apps/web/src/components/ib/IbReview.test.tsx apps/web/src/components/forms/MrReview.test.tsx`.
- [ ] **Step 3: Fix** what they show.
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `fix: pending review narrow layout and labels in all three strategies`.

---

### Task F4: Docs sweep and design record (D38–D40)

Implementer: `anthropic/claude-sonnet-5-5`, medium. After F1–F3.

**Files:**
- Modify: `docs/agentic_dev/shared/design-record.md`, `docs/agentic_dev/strategies/vr/design-record.md`, `docs/agentic_dev/strategies/mr/design-record.md`, `docs/agentic_dev/strategies/ib/history.md`, `docs/agentic_dev/testing/design-record.md` (one line each for the spec, this plan and the followups file); `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md` (the spec's Known limits, plan call P1, the spec contradiction D-MR2/D23 as resolved, anything the waves left open); `docs/agentic_dev/shared/README.md` and every folder index (rows present, under 8192 bytes); every topic file of D38/D39 not yet updated

- [ ] **Step 1: Check** — `rg -n "confirmAllVrPending|previewVrConfirmAll|confirmAllIbPending|IbConfirmAllAborted|ConfirmAllSummary|VrPendingRowTable|IbPendingRows|PendingTable|CorrectionList|DefaultFeePrompt|ensureVrShownFrom|confirm-all" docs/agentic_dev apps scripts` → hits only in `## Removed or legacy` sections; every D38 file exists and is linked from its index; each `## Known limits` line links the followups file.
- [ ] **Step 2: Run** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 3: Commit** `docs: confirm-checked design record, followups and the docs sweep`.

---

## Wave 5 gate (before F5)

- [ ] `bun test` · `bun run typecheck` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — all PASS.
- [ ] Whole-branch review (Opus) over all five waves against the spec and the index's coverage matrix: every row's tests exist under the names given and pass.

---

### Task F5: The owner's test server and the walkthrough (D36, D37, decision 11)

Implementer: `anthropic/claude-sonnet-5-5`, medium. Last, alone, after the wave 5 gate. Runs from the worktree root `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/confirm-checked`.

Rules: explicit env only (`bun --no-env-file`, `serveEnv`); no `.env` is read, written or created; no production database or setting is touched; only `st_demo_*` databases on `mysql://root:test@127.0.0.1:3307`; no firewall or system setting is changed; no `git push`, no `gh pr create`.

**Files:**
- Create: `docs/superpowers/plans/2026-12-14-confirm-checked-walkthrough.md`

- [ ] **Step 1: The database container** — `docker ps --filter name=st-mariadb-test --format '{{.Status}}'` shows `Up`; if it is stopped, `docker start st-mariadb-test`; if it does not exist, create it with the command in the index's "Commands" and wait until `docker exec st-mariadb-test mariadb -uroot -ptest -e 'select 1'` answers.
- [ ] **Step 2: Build the web** — `bun install` then `bun run --cwd apps/web build` → `apps/web/dist/index.html` exists.
- [ ] **Step 3: Seed** — `bun --no-env-file scripts/demo-pending.ts st_demo_pending` → every VR, IB and MR check passes, the check count and "data right until …" are printed. A failed check stops the task: report it, do not start the server.
- [ ] **Step 4: Serve** (background) — `bun --no-env-file scripts/demo-pending-serve.ts st_demo_pending --port 8090`. Note the printed password, the upload URLs and the server's PID.
- [ ] **Step 5: Verify**
  - `lsof -nP -iTCP:8090 -sTCP:LISTEN` shows `*:8090` (all interfaces). If it shows `127.0.0.1:8090`, stop and report (do not change `apps/server/src/main.ts`).
  - `LAN=$(ipconfig getifaddr en0 || ipconfig getifaddr en1)`; `curl -s -o /dev/null -w '%{http_code}' http://$LAN:8090/` → `200`.
  - `curl -s -c /private/var/folders/yq/gll5h8h137z_8nzs1tq3gr1r0000gn/T/opencode/demo-cookie -H 'content-type: application/json' -d '{"password":"<printed>"}' http://127.0.0.1:8090/api/login` → a token; with that cookie, `GET /api/vr/runs/<DEMOV id>/pending/view`, `GET /api/ib/runs/<DEMOK id>/pending/view` and `GET /api/pending/view` each answer 200 with groups.
  - `curl -s -o /dev/null -w '%{http_code}' http://$LAN:8090/demo-uploads/vr-next-shot.png` → `200`.
  - The env of the server process has no `TELEGRAM_` or `VISION_` key: `ps eww <PID> | tr ' ' '\n' | grep -E '^(TELEGRAM|VISION)_'` prints nothing.
  - If the LAN check fails while the local one passes, note in the report that macOS may be asking to allow incoming connections for `bun` (the owner answers that prompt); do not change the firewall.
- [ ] **Step 6: Write the walkthrough** `docs/superpowers/plans/2026-12-14-confirm-checked-walkthrough.md`:
  - head: the URL (`http://<LAN address>:8090/`), the password, until when the demo data stay right, how to stop (`kill <PID>`) and rebuild (steps 3–4), the upload URLs;
  - one section per coverage-matrix row (Dec 1–13, Call 1–10, KL1–3), each three lines — **Open** (the page and run, e.g. `#/vr/runs/<id>` Pending tab), **Click** (the buttons or boxes), **You should see** (the kinds, counts, notes, greyed reasons or results the seed checked, in the words the page shows) — plus the owner's edge cases of the index (the owner's example layout on DEMOV's buy day, the 30 rungs over three shots, a stale page: open the tab in two browser tabs, press in one then the other; a refused day keeping its ticks; IB oldest first and Nothing filled; the two IB asks; MR `not-last`; the four-decimal price; the fee rule on rung 25; the undated row);
  - a closing "Uploads to try" list: each file, the page to upload it on, what it adds.
- [ ] **Step 7: Commit** `docs: confirm-checked walkthrough for the owner's try` (only the walkthrough file).
- [ ] **Step 8: Stop and report** to the controller: the URL and LAN address, the password, the PID, the check count, the walkthrough path, anything that did not verify. Leave the server running. No push, no PR.
