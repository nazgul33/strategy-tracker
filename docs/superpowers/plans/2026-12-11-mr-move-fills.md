# Move fills between buckets, and choose a manual fill's bucket — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner can move ticked fills of one mean-reversion bucket to another bucket (books only, orders untouched), and can choose the bucket of any manual fill, defaulting to Automatic.

**Architecture:** A new domain write `moveFills` (own file) re-points the ticked fills' `bucket_idx` under the run lock, replays the history with `rebuildState`, saves, and books an `adjust` row (`fill-move`) for any cash difference; a new route exposes it; a new web dialog drives it from the Fills tab. The booking gains one rule (a buy into a chosen empty bucket starts it), and the add-fill dialog shows a bucket select for buys.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, React + Vite + Tailwind; `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-11-mr-move-sell-design.md`

## Global Constraints

- Mean-reversion runs only; web only (no Telegram action, no Telegram text).
- A move never changes any order (status, cancel reason, nothing announced); "Orders are never reopened" (`docs/agentic_dev/strategies/mr/edits.md`) stays true.
- A move that the replay refuses writes nothing and answers 422 with the replay's code; the split gate answers 409 `split-held` / `split-answered`.
- Refusal codes, exact: `invalid-body` (400), `no-run` (404), `no-fill`, `mixed-buckets`, `same-bucket`, `invalid-bucket`, `move-planned-since` (422).
- `move-planned-since`: bucket A or B has an order of any kind or status with `tradeDate` strictly after the earliest ticked fill's `filledOn`.
- Cash difference after the replay: one `adjust` ledger row with ref `{ fillIds, bookedOn, reason: 'fill-move' }`; the answer carries `deltaCents`.
- Success body: `{ ok: true, moved: number, deltaCents: number }`.
- Manual fill bucket select defaults to Automatic for both sides; buy options: Automatic, "add to bucket N" (held, mergeable as of today), "start bucket N" (empty).
- Every user-facing text through `apps/web/src/i18n/en.json` + `ko.json` (G12 Korean terms: 기록 for booked, 반려 for reject); no Hanzi or Cyrillic.
- No source file over ~300 lines; money in bigint myriadths; docs updated in the same task (fact format, `Code:` lines; checker `scripts/agentic-docs.test.ts` passes).

## Review Focus

- Ticking A's first buy but not A's later sell (A's sells then have nothing to sell): the replay refuses with its own code and nothing is written. Test in Task 1.
- Moving a buy into a held B: the replay merges it at the weighted average and B keeps its first buy date; moving it into an empty B starts B with the buy's date. Test in Task 1.
- A fill deleted or moved by another tab meanwhile (stale ids): 422 `no-fill`, nothing written. Test in Task 1.
- Duplicate ids in `fillIds`, an empty list, a non-integer `toBucket`: 400 `invalid-body`. Test in Task 2.
- A buy into a chosen bucket that is `force_sell` as of today keeps refusing `bucket-not-mergeable`; into a chosen empty bucket it starts it; the Automatic path is unchanged. Test in Task 3.

---

### Task 1: The move write (`moveFills`) and the fill repository's bucket update

**Files:**
- Create: `apps/server/src/domain/move-fills.ts`
- Modify: `apps/server/src/domain/repo-types.ts` (`FillRepo`), `apps/server/src/db/repos.ts` (the fill repository), the fill fakes (`apps/server/test/booking-fakes.ts` and any other fake that implements `FillRepo`; `bun run typecheck` names them)
- Test: `apps/server/test/move-fills.test.ts`, `apps/server/test/db-move-fills.test.ts` (DB-gated)

**Interfaces:**
- Produces: `FillRepo.moveToBucket(runId: number, fillIds: readonly number[], bucketIdx: number): Promise<void>` (one `UPDATE mr_fills SET bucket_idx = ? WHERE run_id = ? AND id IN (...)`).
- Produces: `moveFills(runId: number, input: { fillIds: number[]; toBucket: number }, deps: FillBookingDeps): Promise<{ moved: number; deltaCents: number }>` in `move-fills.ts`, under `withRunLock`.

- [ ] **Step 1: Write the failing tests** in `move-fills.test.ts` (fakes, as `rebooking-delete.test.ts` builds them):
  - `moves a sell from bucket A to bucket B`: A and B each hold 10 sh; the sell (10 sh) booked on A; move it to B → A held 10, B empty, cash unchanged, `deltaCents` 0, `moved` 1, every order row deep-equal to before.
  - `moves a buy into an empty bucket`: buy on bucket 0, move to bucket 2 (empty) → bucket 2 held with the buy's date, bucket 0 empty.
  - `merges a moved buy into a held bucket`: bucket 1 held at 10.00 x 10, move a 10 sh buy at 12.00 from bucket 0 → bucket 1 holds 20 at 11.00, keeps its first buy date.
  - `moves several fills of one bucket` (a buy and its partial sell) → both on B, A empty.
  - `refuses with the replay's code and writes nothing` when A's first buy is ticked without A's later sell (assert the thrown `DomainError` kind equals what `applySellFill` throws on an empty bucket; state, fills and ledger unchanged).
  - `refuses no-fill` for an id not of this run or not existing; `mixed-buckets`; `same-bucket`; `invalid-bucket` (toBucket >= bucket count or < 0).
  - `refuses move-planned-since` when A (or B) has an order dated after the earliest ticked fill's date; `allows orders dated the fill's own day`.
  - `books one fill-move adjust row` on a seeded run whose stored cash differs from its history: ledger gets `{ kind: 'adjust', amountCents: delta, ref: JSON with reason 'fill-move' }` and the answer carries the same `deltaCents`.
  - `refuses split-answered` for a fill dated before an answered split (use the split fixtures of `rebooking.test.ts` / `run-split-answer-fixture.ts`).
- [ ] **Step 2: Run** `bun test apps/server/test/move-fills.test.ts` — expected FAIL (`moveFills` not defined).
- [ ] **Step 3: Implement** `FillRepo.moveToBucket` (repository + every fake) and `moveFills`. Order inside the lock: read history (`byIdAsc(listForRun)`), resolve ticked fills (`no-fill` when any is missing), check one source bucket (`mixed-buckets`), `same-bucket`, `invalid-bucket` against the stored state's bucket count, `mrSplitGate(repos, runId, dates, deps.today)` with every ticked date, read orders `listForRunFrom(runId, earliest)` and refuse `move-planned-since` for A or B with `tradeDate > earliest`, replay `rebuildState(patched, run.poolCents, deps.today, buckets, await repos.runSplitRepo.listForRun(runId))` (a throw propagates before any write), then write: `moveToBucket`, `saveState`, and the `adjust` row when `delta !== 0`. No `retireLegs`, no `notifyBookingOutcome`.
- [ ] **Step 4: Write** `db-move-fills.test.ts` (DB-gated like `db-*.test.ts`): `moveToBucket` moves only the given ids of the given run and leaves another run's fill with the same id range untouched.
- [ ] **Step 5: Run** `bun test apps/server/test/move-fills.test.ts` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-move-fills.test.ts` — expected PASS.
- [ ] **Step 6: Commit** `feat: move ticked fills of one MR bucket to another, books only (#103)`.

### Task 2: The move route and its docs

**Files:**
- Modify: `apps/server/src/http/routes/fills.ts`
- Modify: `docs/agentic_dev/strategies/mr/edits.md` (new section "Moving fills to another bucket"; keep "Orders are never reopened" true and say a move changes no order), `docs/agentic_dev/strategies/mr/api.md` (route row)
- Test: `apps/server/test/http-fill-move.test.ts`

**Interfaces:**
- Consumes: `moveFills` (Task 1).
- Produces: `POST /api/runs/:id/fills/move` body `{ fillIds: number[]; toBucket: number }` → `{ ok: true, moved, deltaCents }`.

- [ ] **Step 1: Write the failing tests**: 200 with `{ ok: true, moved: 1, deltaCents: 0 }` on a valid move; 400 `invalid-body` for a missing body, an empty `fillIds`, a duplicate id, a non-integer id, a non-integer `toBucket`; 404 `no-run`; 422 for each domain refusal (one representative `mixed-buckets`); 409 `split-answered`.
- [ ] **Step 2: Run** `bun test apps/server/test/http-fill-move.test.ts` — expected FAIL (404 route).
- [ ] **Step 3: Implement** the handler in `fillsRouter`, registered before the `/:fillId` routes; map `DomainError` as the edit does (`isSplitConflict(e) ? 409 : 422`).
- [ ] **Step 4: Run** the test file and `bun test scripts/` (docs checker) — expected PASS.
- [ ] **Step 5: Commit** `feat: POST /api/runs/:id/fills/move (#103)`.

### Task 3: A manual buy into a chosen bucket

**Files:**
- Modify: `apps/server/src/domain/booking.ts` (the buy branch of `bookUnlocked`), `docs/agentic_dev/strategies/mr/booking.md` (the manual fill's bucket)
- Test: `apps/server/test/booking-buy-bucket.test.ts`

**Interfaces:**
- Produces: `bookUnlocked` with `input.bucketIdx` set on a buy: held bucket → merge (`addBuyFill`, as today; `bucket-not-mergeable` when `force_sell` as of today); empty bucket → `applyBuyFill` into that index with `ages[idx] = bucketAge(filledOn, today)`; index out of range → `bucket-not-found`.

- [ ] **Step 1: Write the failing tests**: `a buy into a chosen empty bucket starts it` (bucket 2 empty, others empty too → the fill and state land on bucket 2, not on the next free bucket 0); `a buy into a chosen held bucket merges` (unchanged behavior, pin it); `a buy into a chosen force_sell bucket refuses bucket-not-mergeable`; `an automatic buy still takes the same-day bucket or the next free one` (pin); `POST /api/runs/:id/fills with side buy and bucketIdx 2 books into bucket 2` (route passes `bucketIdx` through; adjust the route only if it drops it).
- [ ] **Step 2: Run** `bun test apps/server/test/booking-buy-bucket.test.ts` — expected FAIL on the empty-bucket case (today an empty chosen bucket throws from `addBuyFill`).
- [ ] **Step 3: Implement**: in the buy branch, when `input.bucketIdx != null` and that bucket is `empty`, take the start path (`applyBuyFill` into `input.bucketIdx`) instead of the merge path.
- [ ] **Step 4: Run** the test file and `bun test apps/server/test/booking*.test.ts` — expected PASS.
- [ ] **Step 5: Commit** `feat: a manual buy can start a chosen empty bucket (#103)`.

### Task 4: The Move fills dialog on the Fills tab

**Files:**
- Create: `apps/web/src/components/forms/MoveFillsDialog.tsx`, `apps/web/src/components/forms/MoveFillsDialog.test.tsx`
- Modify: `apps/web/src/api.ts` + `apps/web/src/api.types.ts` (client `moveFills`), `apps/web/src/components/FillTable.tsx` (per-row "Move…" action), `apps/web/src/components/RunPanels.tsx` (a "Move fills" button above the table, the dialog, the result line), `apps/web/src/i18n/en.json` + `ko.json`, `apps/web/src/errortext.ts` (the new refusal codes), `docs/agentic_dev/strategies/mr/web.md`

**Interfaces:**
- Consumes: the route (Task 2).
- Produces: `api.moveFills(runId: number, body: { fillIds: number[]; toBucket: number }): Promise<{ ok: true; moved: number; deltaCents: number }>`; `<MoveFillsDialog runId fills buckets initialBucket? initialFillId? onClose onMoved />`.

- [ ] **Step 1: Write the failing tests** in `MoveFillsDialog.test.tsx` and `api.fills.test.ts`:
  - the client POSTs `/api/runs/4/fills/move` with `{ fillIds: [9], toBucket: 2 }`;
  - opened from a row: bucket A preselected, that fill ticked, A's fills listed oldest first with date, side, shares, price, fee;
  - opened from the "Move fills" button: no bucket chosen; the source select lists only buckets that have fills; picking A lists its fills unticked;
  - the target select lists every bucket except A with its state and shares ("Bucket 3 · empty", "Bucket 2 · 40 sh");
  - Move is disabled until a fill is ticked and a target chosen; Move posts the ticked ids; on success `onMoved` gets the answer;
  - a 422 refusal shows its worded text (`move-planned-since`) and keeps the dialog open;
  - the result line after a move reads "Moved {n} fills from bucket {from} to bucket {to}. Orders were not changed: cancel or add orders by hand if they no longer fit." (and the edit's cash-off wording when `deltaCents` is not 0).
- [ ] **Step 2: Run** `bun test apps/web/src/components/forms/MoveFillsDialog.test.tsx apps/web/src/api.fills.test.ts` — expected FAIL.
- [ ] **Step 3: Implement** the client, the dialog (the shared `Modal`, as `FillDialog` uses), the row action and the button, en/ko keys (Korean: "기록" for booked; short labels), the error texts for `mixed-buckets`, `same-bucket`, `invalid-bucket`, `move-planned-since`.
- [ ] **Step 4: Run** `bun test apps/web` — expected PASS; `bun test scripts/` for the docs.
- [ ] **Step 5: Commit** `feat: Move fills dialog on the MR Fills tab (#103)`.

### Task 5: The add-fill dialog's bucket select for buys

**Files:**
- Modify: `apps/web/src/components/forms/FillDialog.tsx` (show the select for both sides), `apps/web/src/components/forms/fillDialogInput.ts` (`buildManualInput` sends `bucketIdx` for a buy too), `apps/web/src/components/forms/BucketSelect.tsx` (buy options), `apps/web/src/api.types.ts` (`ManualFillInput.bucketIdx` comment), en/ko keys, `docs/agentic_dev/strategies/mr/web.md`
- Test: `apps/web/src/components/forms/FillDialogBuyBucket.test.tsx`

**Interfaces:**
- Consumes: Task 3's booking rule.
- Produces: `BucketSelect` with a `side: 'buy' | 'sell'` mode; buy options are Automatic, then `add to bucket N` for buckets held and not `force_sell`, then `start bucket N` for empty buckets.

- [ ] **Step 1: Write the failing tests**: the add dialog with side Buy shows the bucket select defaulting to Automatic; options list "Add to bucket 1 · 10 sh" for a held bucket and "Start bucket 3" for an empty one, no `force_sell` bucket; choosing "Start bucket 3" posts `bucketIdx: 3`; Automatic posts no `bucketIdx`; the sell options are unchanged (existing tests stay green).
- [ ] **Step 2: Run** `bun test apps/web/src/components/forms/FillDialogBuyBucket.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement**; keep `FillDialog.tsx` under ~300 lines (move option building into `BucketSelect` or a helper).
- [ ] **Step 4: Run** `bun test apps/web` — expected PASS.
- [ ] **Step 5: Commit** `feat: choose the bucket of a manual buy, Automatic by default (#103)`.

### Task 6: The operator smoke and the whole-suite check

**Files:**
- Modify: `scripts/e2e.ts` (call the step), a new `scripts/e2e-move-fills.ts` (the step), `docs/agentic_dev/testing/` topic that lists the smoke stories

- [ ] **Step 1: Add** a smoke step: on an MR run with two held buckets, book a sell (it lands on one bucket by attribution), `POST .../fills/move` it to the other, assert the books (`GET /api/runs/:id` buckets) and that every order row is unchanged; then a manual buy with `bucketIdx` of an empty bucket lands there.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — expected `e2e OK` (the `checkPriceBars` intermittent failure, #258, may need one re-run).
- [ ] **Step 3: Run** `bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `bun run typecheck` — all pass, output pristine.
- [ ] **Step 4: Commit** `test: the smoke moves a sell between buckets and books a buy into a chosen bucket (#103)`.
