# Shared vision review Implementation Plan

> **As built:** the build differs from this plan in places (migration numbers, extra routes, rulings); see the "As built" section at the end of the spec before following any task text.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One record per vision call, per fill read and per decision for MR, IB and VR; a Vision review page with an accuracy summary for all three; VR's keep question and set-aside fills (#186, #122.e); account masking before any screenshot is stored; test samples pulled from production.

**Architecture:** Three shared tables (`vision_calls`, `capture_reads`, `vision_reviews`) replace MR's and IB's read columns and review tables; one record writer runs inside every decision's transaction; one image rule, one route set and one web flow serve all strategies. Masking is a shared `maskBands` applied on Telegram arrival (a mask call on the reader lane) and with the web read. Nine tasks in six waves, one worktree each, from `feat/shared-vision-review`.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, grammY, React.

**Spec:** `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (approved 2026-12-13; read it before your task — its section numbers are cited below).

## Global Constraints

- English only in code, comments and docs; Korean only in ko catalogs; every new user-facing string in en and ko; no Hanzi or Cyrillic.
- Price bigint myriadths, fee integer cents; no floats for money. No source file over about 300 lines; a doc topic over 25600 bytes is split.
- A behaviour change updates its `docs/agentic_dev/...` topic file in the same commit; `Code:` symbols move with code; `bun test` (docs checker included) passes on every commit.
- Migrations via `bun run --cwd apps/server db:generate`; hand-written data statements pinned in a `migration-sql*` test (AGENTS.md).
- No unmasked screenshot is ever stored, logged or returned (spec, Anti-goals). Production never writes into the repository.
- MR and IB booking rules do not change (spec, Anti-goals).
- `fetch` injectable in tests; the Telegram update loop never waits for a vision call.

## Review Focus

1. A VR row rejected, restored, then confirmed has two decision rows; the card and the summary use the confirm (V1 test).
2. A read that fails before any capture exists (timeout, empty) is counted in its strategy's summary (R1 test `a failed read is a call with its outcome and strategy`; P1 summary test).
3. A Telegram photo whose mask call fails is not parked, nothing is stored, the owner gets the "could not be checked" line (K2 test).
4. The 0052 data move on a database with MR rows from before read values existed, IB undated reads and VR rows (D1 DB test).
5. Deleting a card removes the image only; the summary's numbers do not change (P1 test).

## Waves

| Wave | Tasks |
| --- | --- |
| 1 | D1 shared tables and the data move · K1 the mask function and the prompt's privacy part |
| 2 | R1 calls and reads at intake (MR, IB) |
| 3 | R2 one decision writer, one image rule, one route set (MR, IB) |
| 4 | V1 VR records, keep question, set-aside · K2 masking on arrival and with the web read |
| 5 | P1 the shared page and the summary · D2 drop the old columns |
| 6 | S1 test samples · then Z1 docs and the whole-branch review |

---

### Task D1: Shared tables and the data move (spec 1)

**Files:**
- Create: `apps/server/src/db/schema-vision.ts` (`visionCalls`, `captureReads`, `visionReviews`, re-exported from `apps/server/src/db/schema.ts`); `apps/server/src/domain/vision-records-types.ts`; `apps/server/src/db/repos-vision-records.ts`; `apps/server/test/vision-records-fakes.ts`
- Modify: `apps/server/src/db/schema.ts` (`captures`: `visionCallId`, `masked`, `sampleMarkedAt`)
- Migration: `apps/server/db/migrations/0052_*.sql` (generated DDL + hand-written `INSERT … SELECT` data move; old tables and columns stay until D2)
- Test: `apps/server/test/migration-sql-vision-records.test.ts`, `apps/server/test/db-migration-0052.test.ts` (scratch DB `st_mig52_*`, pattern of `apps/server/test/db-migration-0046.test.ts`), `apps/server/test/db-vision-records.test.ts`

**Interfaces — Produces:**
- `type ReadDisposition = 'row' | 'duplicate' | 'copy' | 'conflict' | 'set-aside' | 'other-ticker' | 'invalid'`; `type CallOutcome = 'ok' | 'empty' | 'unparseable' | 'incompatible' | 'http' | 'timeout' | 'not-configured'`; `type PendingStrategy = 'mr' | 'ib' | 'vr'`.
- `NewVisionCall { source: 'telegram'|'web'; purpose: 'read'|'mask'; strategy: PendingStrategy|null; runId: number|null; model: string; promptVersion: string; outcome: CallOutcome; detail: string|null; fills: number; ms: number; imageHash: string }`.
- `NewCaptureRead { visionCallId: number; captureId: number|null; position: number; side; ticker; shares; price: bigint; fee: number|null; filledOn: ISODate|null; orderType: string|null; orderPrice: bigint|null; orderPriceRead: boolean; orderedShares: number|null; orderTime: string|null; disposition: ReadDisposition; pendingStrategy: PendingStrategy|null; pendingId: number|null; correctionId: number|null; cites: ReadCites|null; setAsideUntil: ISODate|null; legacy?: boolean }` and `CaptureReadRow` (+ `id`, `sampleExpected`, `createdAt`).
- `NewVisionDecision { readId: number; captureId: number|null; runId: number; outcome: 'confirmed'|'rejected'; final: FinalValues|null; feeOverridden: boolean }` and `VisionDecisionRow` (+ `id`, `decidedAt`).
- Repos (all accept an optional Drizzle `tx` as first argument where they write): `visionCallRepo.insert(c): Promise<number>`; `captureReadRepo.insertMany(tx, reads): Promise<number[]>`, `forPending(strategy, ids): Promise<Map<number, CaptureReadRow>>`, `listForCaptures(ids)`, `listSetAside(runId, today)`, `update(tx, id, patch)`; `visionDecisionRepo.insert(tx, d): Promise<number>`, `latestForReads(ids): Promise<Map<number, VisionDecisionRow>>`. Fakes with the same surface.

- [ ] **Step 1: Write the failing tests**
  - `db-vision-records.test.ts`: `a call, its reads and two decisions of one read round-trip; latestForReads returns the later`; `forPending finds a read by (strategy, pending id) and the pair is unique`.
  - `db-migration-0052.test.ts` (rows seeded on the 0051 schema, then 0052 applied): `an MR row with read values becomes a read with disposition row and its review a decision`; `an MR row from before read values existed gets no read`; `an IB undated read has filled_on null`; `a VR row becomes a legacy read`; `every mr/ib review is moved and linked to its read`.
  - `migration-sql-vision-records.test.ts` pins the hand-written statements.
- [ ] **Step 2: Run them, see them fail** — `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-vision-records.test.ts apps/server/test/db-migration-0052.test.ts apps/server/test/migration-sql-vision-records.test.ts` → FAIL (tables missing).
- [ ] **Step 3: Implement** the schema, generate 0052, append the data move (one `vision_calls` row per capture that has reads, `model = 'unknown'`, `prompt_version = 'unknown'`, `outcome = 'ok'`), the repos and fakes.
- [ ] **Step 4: Run them, see them pass**; `bun test`, `bun run typecheck`.
- [ ] **Step 5: Docs** — a new `docs/agentic_dev/shared/vision-records.md` (the three tables; README row), `docs/agentic_dev/shared/migrations-2.md` (0052). **Commit** `feat: shared vision calls, reads and decisions tables (migration 0052)`.

### Task K1: The mask function and the prompt's privacy part (spec 3)

**Files:**
- Create: `apps/server/src/domain/mask-bands.ts`, `apps/server/test/mask-bands.test.ts`
- Modify: `packages/ingest/src/prompt.ts`, `packages/ingest/src/extract.ts` (`ExtractResult` gains `private: PrivateBox[]`), `packages/ingest/test/`, `scripts/check-vision-samples.ts` and its test (mask expectations), `apps/server/package.json` (the image library)

**Interfaces — Produces:**
- `interface PrivateBox { what: 'account number' | 'holder name'; box: [number, number, number, number] }` (0–1000) exported from `@st/ingest`.
- `maskBands(image: { bytes: Uint8Array; mime: string }, boxes: PrivateBox[]): Promise<{ bytes: Uint8Array; mime: string; masked: boolean } | { error: 'undecodable' }>` — full-width band per box, `y1..y2` plus 1% of the height above and below; JPEG re-encoded at quality 90; type kept.
- `promptVersion(): string` in `packages/ingest/src/prompt.ts` — first 12 hex of SHA-256 of the prompt text (without the "Today is" line).

- [ ] **Step 1: Failing tests** — `mask-bands.test.ts`: `a band over 140..165 of a 1000x2000 PNG blacks out rows 260..350 across the full width and nothing else`; `JPEG keeps its type`; `no boxes returns masked false and identical bytes`; `an undecodable type returns undecodable`. Ingest: `extractFills returns private boxes and drops invalid ones`; `promptVersion is 12 hex and stable`. Check script: `IMG_2103 expects a band covering 14–16.5% of the height; cropped samples expect none`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** (library: `sharp` if it installs and runs under Bun in the Docker image — check `docker build` — else pure-JS decoders; say which in the report).
- [ ] **Step 4: Run, see them pass**; `bun test`, `bun run typecheck`; the controller runs `scripts/check-vision-samples.ts` against the live model.
- [ ] **Step 5: Docs** — `docs/agentic_dev/shared/capture-routing.md` (the privacy part of the read), `docs/agentic_dev/testing/tools.md` (the check script's mask check). **Commit** `feat: the vision read reports account rows; maskBands blacks them out`.

### Task R1: Calls and reads at intake for MR and IB (spec 2, after D1)

**Files:** `apps/server/src/wire/capture-route.ts` (`makeCaptureRouting`: one `visionCallRepo.insert` per read, whatever its outcome, before routing; fills no capture took written as reads with `captureId` null and `other-ticker`), `apps/server/src/domain/booking.ts` (`ingestCapture`), `apps/server/src/domain/capture-dedup.ts` (disposition per fill: `row`, `duplicate`, `conflict` with `correctionId`, `invalid`), `apps/server/src/domain/ib/capture.ts` (`ingestIbCapture`), the repos' insert transactions (MR pending insert, `ibPendingRepo.insertMany`) gain the reads; `captures.vision_call_id` set; tests.

**Interfaces — Consumes:** D1's repos and types. **Produces:** `RouteDeps.recordCall(c: NewVisionCall): Promise<number>`; every MR and IB intake writes one read per fill it was handed, in its rows' transaction; the old `detected_*` columns are still written too (D2 stops it).

- [ ] **Step 1: Failing tests** — `a failed read is a call with its outcome and strategy` (timeout, empty, unparseable; no capture); `an MR screenshot's fills become reads with row, duplicate and conflict dispositions in the rows' transaction`; `an IB intake writes one read per fill linked to its pending row`; `a pinned screenshot's other-ticker fill is a read with no capture`; `the same screenshot sent again writes a call and no reads`.
- [ ] **Steps 2–4:** run (fail), implement, run (pass); `bun test`, typecheck, DB files touched, e2e smoke.
- [ ] **Step 5: Docs** — `vision-records.md` (intake), `docs/agentic_dev/strategies/mr/capture.md`, `docs/agentic_dev/strategies/ib/capture.md`. **Commit** `feat: every vision call and every fill read is recorded at intake (MR, IB)`.

### Task R2: One decision writer, one image rule, one route set (spec 2, after R1)

**Files:**
- Create: `apps/server/src/domain/vision-records.ts` (`freezeDecision`, `isEditedRead`, `dropImageIfDone`), `apps/server/src/http/routes/vision-reviews.ts` (shared routes; replaces the GET/DELETE in `apps/server/src/http/routes/vision-review.ts`, which keeps the image route)
- Modify: MR `apps/server/src/domain/confirm-pending.ts` (confirm and reject each one transaction with `freezeDecision`), `apps/server/src/domain/corrections.ts` (`applyCorrection` → `confirmed` with the proposed values; `dismissCorrection` → `rejected`, both for a correction with a read), IB `apps/server/src/db/repos-ib-pending.ts` (`freeze` → `freezeDecision`), `apps/server/src/domain/ib/pending.ts`, `pending-list.ts` (`edited` via `isEditedRead`), MR pending list (`edited`, `detected` from the read), `apps/server/src/db/repos-vision.ts` (`sweepOrphans` by the one image rule; records never deleted), `apps/server/src/wire/boot-sweeps.ts` (remove `refreezeKept`), `apps/web/src/components/forms/KeepNotices.tsx` and the MR confirm answer (no `archived: false` any more), `apps/web/src/visionreviewsources.ts` and the API clients (one source per strategy over `?strategy=`)
- Delete: `apps/server/src/http/routes/ib-vision-review.ts`, `apps/server/src/db/repos-ib-vision.ts`, `apps/server/src/domain/vision-review.ts` (`refreezeKept`, `freezeReview`) once unused

**Interfaces — Produces:**
- `freezeDecision(tx, d: NewVisionDecision, keep: boolean): Promise<void>` (writes the decision; raises `capture_images.keep` when asked and the image exists; never blocked by a missing image).
- `isEditedRead(read: CaptureReadRow, final: FinalValues, feeOverridden: boolean): boolean` (spec 2's rule).
- `dropImageIfDone(captureId: number, deps: { liveRows(captureId): Promise<boolean>; listedSetAside(captureId): Promise<boolean>; isKept; isSample; deleteImage }): Promise<void>`.
- `GET /api/vision-reviews?strategy=mr|ib|vr` → `{ entries }` (shared builder: each kept capture with its reads and their latest decisions); `DELETE /api/vision-reviews/:captureId` (image only; 409 `sample-marked`).

- [ ] **Step 1: Failing tests** — `an MR confirm writes its decision in the same transaction (a failing decision write leaves the row waiting)`; `an MR reject writes rejected`; `an applied MR correction is confirmed with the proposed values; a dismissed one rejected`; `an IB confirm and Confirm all write decisions; Confirm all never keeps`; `isEditedRead: fee counts only when read or set`; `deleting a card removes the image only; reads and decisions stay`; `the orphan sweep never deletes records`; `GET ?strategy=ib returns IB's kept captures`.
- [ ] **Steps 2–4:** run, implement, run; `bun test`, typecheck, DB files touched, e2e smoke.
- [ ] **Step 5: Docs** — `vision-records.md`, `docs/agentic_dev/shared/vision-review.md`, `docs/agentic_dev/strategies/ib/vision-review.md`, MR `capture.md`, `docs/agentic_dev/shared/capture-and-bot.md` (boot sweeps). **Commit** `refactor: one decision writer, image rule and review routes for MR and IB`.

### Task V1: VR records, keep question, set-aside fills (spec 2, 4; after R2)

**Files:** `apps/server/src/domain/vr/capture.ts` (`ingestVrCapture`: reads with dispositions — `row`, `duplicate`, `copy`, `set-aside` with `cites` and `setAsideUntil` = last day of the VR cycle of its trade date, or the current cycle when undated; an all-dropped screenshot stored when a read is set aside), `apps/server/src/domain/vr/pending.ts` (confirm, reject, Confirm all, restore write decisions via `freezeDecision`; `keepImage`), `apps/server/src/domain/vr/pending-support.ts` (shared `dropImageIfDone`), new `apps/server/src/domain/vr/pending-set-aside.ts` (`listSetAside`, `bringBackSetAside`), `apps/server/src/http/routes/vr-pending.ts` (`keepImage`; `GET .../pending/set-aside`; `POST .../pending/set-aside/:readId/bring-back`), the VR list (`imageKept`, `edited`), the reply wording (`apps/server/src/wire/vr-capture-message.ts`, `apps/web/src/uploadlines.ts`: "set aside: bring it back on the Pending tab"), web: `useKeepAsk` made generic and used by VR's decide, new `apps/web/src/components/vr/VrSetAsideList.tsx`, en/ko.

**Interfaces — Consumes:** R2's `freezeDecision`, `dropImageIfDone`, `isEditedRead`; D1's `captureReadRepo.listSetAside`. **Produces:** `bringBackSetAside(run, readId, deps): Promise<{ pendingId: number }>` (under the run lock; 409 `run-closed`, 404 unknown, 409 `vr-not-set-aside`).

- [ ] **Step 1: Failing tests** — Review Focus 1 (`a restored row decided again has two decisions; the latest wins`); `a guess drop is a set-aside read until its cycle's last day`; `an all-dropped screenshot with a set-aside read keeps its image until the read is no longer listed`; `bring back creates a marked waiting row and keeps the shown record`; `a VR reject with keepImage raises keep`; `Confirm all writes decisions and never keeps`; web: `VR asks the keep question on an edited confirm and on a reject`; `the Set aside list brings a read back`; `a VR capture read again lists only the newest call's set-aside reads`.
- [ ] **Steps 2–4:** run, implement, run; full gate incl. e2e.
- [ ] **Step 5: Docs** — VR `capture.md`, `capture-rows.md`, `web-pending.md`, `api.md`, `states.md`, `docs/agentic_dev/shared/pending-web.md` (`useKeepAsk` shared). **Commit** `feat: VR keeps its reads and decisions, asks the keep question, sets guess drops aside (#186, #122)`.

### Task K2: Masking on arrival and with the web read (spec 3; after K1 and R1)

**Files:** `apps/server/src/wire/capture-queue.ts` / `capture-lane.ts` (a mask job on the chat's lane before `repo.park`; the photo held in memory and counted in `captureInflight`; a pinned photo too), `apps/server/src/wire/capture-route.ts` (the web path applies the read's `private` boxes before `storeCaptureImage`; the Telegram path stores the already-masked bytes), `apps/server/src/domain/capture-image.ts` (stores only masked bytes; `captures.masked`), a `vision_calls` row with `purpose = 'mask'`, `packages/telegram/src/i18n-capture.ts` (`capture-not-checked`: en "The screenshot could not be checked for personal data, so it was not kept. Send it again." / ko), the web upload refusal for an undecodable type, tests.

**Interfaces — Consumes:** K1's `maskBands`, `PrivateBox`, `promptVersion`; R1's `recordCall`.

- [ ] **Step 1: Failing tests** — Review Focus 3 (`a failed mask call parks nothing, stores nothing and sends capture-not-checked`); `a Telegram photo is parked masked (the parked bytes differ from the original where the band is)`; `the bot answers another update while a mask call runs`; `photos are parked in arrival order`; `the web upload stores the masked image and sets masked`; `an undecodable image is refused, not stored`; `a mask call is a vision_calls row with purpose mask`.
- [ ] **Steps 2–4:** run, implement, run; full gate incl. e2e.
- [ ] **Step 5: Docs** — `capture-and-bot.md`, `capture-lane.md`, `capture-upload.md`, `capture-routing.md`. **Commit** `feat: screenshots are masked before they are stored, on Telegram and the web`.

### Task D2: Drop the old read columns and review tables (spec 1; after R2, V1 and K2)

**Files:** schema (`mr_pending_fills.detected_*`, `detected_at`, `fee_override`; `ib_pending_fills.detected_*`, `detected_at`; tables `mr_vision_reviews`, `ib_vision_reviews`), migration 0053 (generated), every remaining reader and writer (grep `detected`, `mrVisionReviews`, `ibVisionReviews`), fakes, `migrations-2.md`.

- [ ] **Step 1:** grep proves no reader is left except the ones this task removes; **Steps 2–4:** generate 0053, `bun test`, typecheck, the DB suite, e2e. **Commit** `refactor: drop the per-strategy read columns and review tables (migration 0053)`.

### Task P1: The shared page and the accuracy summary (spec 5; after V1)

**Files:** `apps/server/src/domain/vision-summary.ts` (`summarize(strategy, from, to, deps): Promise<VisionSummary>`), `GET /api/vision-reviews/summary` in `apps/server/src/http/routes/vision-reviews.ts`, `apps/web/src/routes.ts` and `apps/web/src/App.tsx` (VR's page; one lookup by strategy), `apps/web/src/pages/VisionReview.tsx` + a new `apps/web/src/components/VisionSummary.tsx`, `apps/web/src/components/VisionReviewEntry.tsx` (model, prompt version, masked note, sample badge), en/ko.

**Interfaces — Produces:** `VisionSummary { calls: number; failed: Record<'empty'|'unparseable'|'incompatible'|'http'|'timeout', number>; fills: number; rows: number; bookedAsRead: number; bookedEdited: number; editedBy: Record<'side'|'shares'|'price'|'date'|'fee'|'orderPrice', number>; rejected: number; conflicts: { applied: number; dismissed: number }; setAside: number; duplicates: number; mask: { calls: number; failed: number }; byVersion: Array<{ model: string; promptVersion: string } & Omit<VisionSummary, 'byVersion'|'mask'>> }`; periods `7`, `30`, `90`, `all` days.

- [ ] **Step 1: Failing tests** — `summary counts a failed read under its strategy`; `a fill decided twice counts by its latest decision`; `legacy reads are excluded`; Review Focus 5 (`deleting a card leaves the summary unchanged`); `byVersion splits when two models appear`; web: `#/vr/vision-review renders the shared page`; `the summary shows the period's counts and the per-field line`; `a card shows model, prompt version, masked note and sample badge`.
- [ ] **Steps 2–4:** run, implement, run; full gate.
- [ ] **Step 5: Docs** — `vision-review.md`, `web-shell.md` (VR's page is no longer "not available"), `vision-records.md`. **Commit** `feat: one Vision review page with an accuracy summary for MR, IB and VR`.

### Task S1: Test samples (spec 6; after P1 and K2)

**Files:** routes `POST`/`DELETE /api/vision-reviews/:captureId/sample`, `POST /api/vision-reviews/:captureId/mask` (`{ rects: [x, y, w, h][] }` in image pixels → `maskBands`-style fill, replaces the stored bytes), `GET /api/vision-samples`; web `apps/web/src/components/VisionSamplePopup.tsx` (warning, image, drawing tool, expected list with include checkboxes per spec 6's rules, Mark as sample), en/ko; `resources/trade_images/expected.json` (the table moved from `scripts/check-vision-samples-expected.ts`), `scripts/check-vision-samples.ts` (`compareRead` "at least these" mode for pulled samples), `scripts/pull-vision-samples.ts` (`SAMPLES_SERVER_URL`, `APP_PASSWORD`; never prints either; downloads unmarked-in-repo samples to `resources/trade_images/samples/<captureId>.<ext>`; `--skip <captureId>`), tests (no network).

- [ ] **Step 1: Failing tests** — `marking stores sample_marked_at and the chosen reads and keeps the image`; `a marked capture cannot be deleted from the page (409 sample-marked)`; `manual masking replaces the stored bytes; the original is not kept`; `GET /api/vision-samples lists expected fills per spec 6`; `compareRead at-least mode passes with extra fills and fails on a missing one`; `pull writes the image and appends expected.json, skips --skip ids, prints no secret` (a fake server); web: `the popup warns, shows the image, pre-ticks per the rules, marks`.
- [ ] **Steps 2–4:** run, implement, run; full gate.
- [ ] **Step 5: Docs** — `vision-review.md`, `docs/agentic_dev/testing/tools.md`. **Commit** `feat: mark a kept screenshot as a test sample and pull samples into the repository`.

### Task Z1: Docs and followups

`docs/superpowers/followups/2026-12-13-shared-vision-review-followups.md` (built, deploy notes: 0052 then 0053, a backup before deploy, the extra mask call per Telegram photo, the image library; deferred; Korean texts), design-record lines (shared, MR, VR, IB history), the spec's as-built notes. **Commit** `docs: shared vision review design record and followups`.
