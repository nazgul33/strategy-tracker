# IB Keep Image and Vision Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Infinite Buying screenshot can be kept when its fill was edited or rejected, and `#/ib/vision-review` lists the kept ones with what was read next to what was booked.

**Architecture:** Mean reversion's feature, repeated with IB's own tables. A waiting IB fill freezes what the intake read (`detected_*` on `ib_pending_fills`); every decision writes one frozen record (`ib_vision_reviews`) and, when asked, raises `capture_images.keep`, all inside the decision's own transaction; the image and its records are deleted when the last waiting fill of a capture is decided, unless kept. The web reuses `KeepImagePrompt` and the Vision review page's components.

**Tech Stack:** Bun, TypeScript, Hono, drizzle-orm on MariaDB, React. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-01-ib-vision-review-design.md`

## Global Constraints

- English only in code, comments, commits and docs; no Chinese or Cyrillic characters. User-facing text goes through the en/ko catalogs; this plan adds no new text except in Task 6, where the English is verbatim and the implementer writes the Korean with the catalog's terms ("확정" confirm a waiting fill, "기록" book, "반려" reject, "스크린샷").
- No source or test file over ~300 lines; split by responsibility, never drop an assertion to meet the limit. `packages/*` never import `apps/*`.
- Money is bigint myriadths, fees integer cents; never a float.
- **Keeping never changes what is booked or refused.** A confirm with `keepImage` books, refuses and resends exactly as one without.
- **A refused decision keeps nothing and records nothing**: the keep flag and the frozen record are written in the decision's transaction (`ibPendingRepo.confirm`, `confirmMany`, `reject`).
- **The keep flag is only ever raised.** A kept image is never deleted by a later decision, by "Confirm all" or by the start-up sweep; only `DELETE /api/ib/vision-reviews/:captureId` removes it.
- **"Edited" means the owner changed something**: the row has `detected_at` and its side, shares, price, date or fee differ from the values it started with. A row from before migration `0026` (`detected_at` null) is never edited. A row that arrived without a date and keeps the day the intake gave it is not edited.
- **The two Vision review pages stay apart**: mean reversion's routes never list or delete a capture that has no MR record; IB's never one that has no IB record.
- "Confirm all" never keeps and takes no `keepImage`.
- Value Rebalancing is not touched: `#/vr/vision-review` stays "not available yet".
- Migration `0026` is plain `bun run --cwd apps/server db:generate` output, pinned by a test.
- Commit style `feat|fix|docs|test|refactor|chore:`. Run from the repo root: `bun test`, `bun run typecheck`; DB suites with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`; the smoke with that variable and `bun scripts/e2e.ts`. Every task that touches the server runs the smoke before committing. Write no file outside the repository.

## Review Focus

1. **A refused confirm that asked to keep.** `ib-settle-first` or 409 `ib-pending-changed` with `keepImage: true`: the image is not kept, no record exists, the row still waits. (Task 2)
2. **A row from before the migration** (`detected_at` null): it lists with `edited: false`, confirms without a prompt, and its record has every read value null. (Tasks 1, 2)
3. **A kept screenshot with several fills, decided over time**: the first is confirmed with keep, a sibling is rejected without keep days later, "Confirm all" books a third, the server restarts (the sweep runs): the image and all three records are still there. (Tasks 2, 3)
4. **The other strategy's page**: `DELETE /api/vision-reviews/<an IB kept capture>` answers 404 and deletes nothing; `GET /api/vision-reviews` does not list it, also when more than 1000 IB captures are kept. (Task 3)
5. **The prompt closed without a choice** (Escape, the close button): no request is sent and the row's buttons work again. (Task 4)

---

### Task 1: What was read is frozen on the waiting fill

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ibPendingFills`; new `ibVisionReviews`), `apps/server/db/migrations/0026_*.sql` + `meta/` (generated), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/test/ib-pending-fakes.ts`
- Create: `apps/server/src/domain/ib/pending-review.ts`, `apps/server/test/ib-pending-review.test.ts`, `apps/server/test/migration-sql-ib-vision.test.ts`
- Test: `apps/server/test/db-ib-pending.test.ts`, `apps/server/test/ib-fakes-pending.test.ts`, `apps/server/test/ib-pending.test.ts`

**Interfaces:**
- Produces:
  - `ib_pending_fills` columns `detected_side` varchar(8), `detected_shares` int, `detected_price` bigint, `detected_fee` int, `detected_filled_on` date, `detected_at` timestamp, all nullable.
  - Table `ib_vision_reviews`, defined in `schema-ib.ts` with the column types of `mr_vision_reviews` (`schema.ts`): `id`, `run_id`, `capture_id`, `pending_fill_id` (unique index `ib_vision_reviews_pending_fill_unique`), `ticker`, `outcome` (`confirmed` | `rejected`), `detected_side`, `detected_shares`, `detected_price`, `detected_filled_on`, `detected_fee`, `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `edited`, `fee_overridden`, `created_at`; index `ib_vision_reviews_capture_idx` on `capture_id`.
  - `IbPendingRow` gains `detectedSide: 'buy' | 'sell' | null; detectedShares: number | null; detectedPrice: bigint | null; detectedFee: number | null; detectedFilledOn: ISODate | null; detectedAt: string | null`. `NewIbPending` omits these six: `insertMany` writes them from each row's own `side`, `shares`, `price`, `fee`, `filledOn` and the database's current time.
  - `isIbEdited(row: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'detectedSide' | 'detectedShares' | 'detectedPrice' | 'detectedFee' | 'detectedFilledOn' | 'detectedAt'>): boolean` in `domain/ib/pending-review.ts`.
  - `IbPendingView.edited: boolean` (the list route's rows carry it).

- [ ] **Step 1: Failing tests for `isIbEdited`** in `ib-pending-review.test.ts`, one case each: `detectedAt` null → false whatever differs; nothing changed → false; side, shares, price, date changed → true each; fee read 12 and cleared to null → true; fee read null and typed 12 → true; fee null and null → false.
- [ ] **Step 2: Run** `bun test apps/server/test/ib-pending-review.test.ts`: fails (module missing).
- [ ] **Step 3: Schema, migration, types.** Edit `schema-ib.ts`, run `bun run --cwd apps/server db:generate`, name nothing by hand. Pin the whole generated SQL in `migration-sql-ib-vision.test.ts` (the form of `migration-sql-ib-pending.test.ts`).
- [ ] **Step 4: Repo and fake.** `insertMany` writes the detected columns; `update` does not touch them. The fake in `ib-pending-fakes.ts` does the same with a fixed timestamp string. DB test: after `insertMany` and an `update` of every field, the six detected columns hold the inserted values and `detected_at` is not null. Fake test: the same.
- [ ] **Step 5: `isIbEdited` and the list.** `listIbPendingDays` adds `edited: isIbEdited(r)`. Tests in `ib-pending.test.ts`: a fresh row lists `edited: false`; after `editIbPending` changes its price, `true`; an undated row (`dateRead: false`) untouched, `false`; the detected fields are not in the view.
- [ ] **Step 6: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke (`e2e OK`).
- [ ] **Step 7: Commit** `feat: a waiting IB fill keeps what was read from the screenshot`.

### Task 2: Every decision writes a frozen record, and can keep the screenshot

**Files:**
- Modify: `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/domain/ib/pending.ts`, `pending-all.ts`, `pending-list.ts` (`IbPendingDeps`), `pending-review.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/test/ib-pending-fakes.ts`, `apps/server/test/http-fakes.ts` (if the fake image repo lives there)
- Create: `apps/server/src/db/repos-ib-vision.ts`, `apps/server/test/ib-pending-keep.test.ts`, `apps/server/test/http-ib-pending-keep.test.ts`
- Test: `apps/server/test/db-ib-pending.test.ts`

**Interfaces:**
- Consumes: Task 1's columns, `isIbEdited`.
- Produces:
  - `NewIbVisionReview` and `IbVisionReviewRow = NewIbVisionReview & { id: number; createdAt: string }` in `repo-types.ts`, fields as the table (camelCase).
  - `reviewOf(row: IbPendingRow, ticker: string, outcome: 'confirmed' | 'rejected', fill: Pick<NewIbFill, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'> | null): NewIbVisionReview` in `pending-review.ts`. Read values: the row's `detected*`, with `detectedFilledOn` null when `row.dateRead` is false. Final values: the fill's (null for a reject). `edited: isIbEdited(row)`. `feeOverridden`: confirmed, `detectedAt` not null and `row.fee !== row.detectedFee`.
  - `IbPendingRepo.confirm(runId, id, fill, extra: { review: NewIbVisionReview; keep: boolean })`, `confirmMany(runId, items: { id: number; fill: NewIbFill; review: NewIbVisionReview }[])`, `reject(runId, id, extra: { review: NewIbVisionReview; keep: boolean })`. Each, in its one transaction and only when the guarded flip matched: the fill (confirm), the record, and for `keep` an `UPDATE capture_images SET keep = true WHERE capture_id = review.captureId`.
  - `ibVisionReviewRepo` (`repos-ib-vision.ts`, part of `IbRepos`): `listForCaptures(captureIds: number[]): Promise<IbVisionReviewRow[]>`, `deleteFor(captureId: number): Promise<void>`.
  - `confirmIbPending(run, id, deps, seen?: IbSeen, keepImage = false)`, `rejectIbPending(run, id, deps, keepImage = false)`.
  - `IbPendingDeps.repos` gains `ibVisionReviewRepo` and `captureImageRepo.isKept(captureId): Promise<boolean>`.
  - `dropImageIfDone(captureId, deps)`: when no row of the capture waits and the capture is not kept, deletes its image and its IB records; otherwise nothing.
  - Routes: `POST …/pending/:pid/confirm` reads `keepImage === true` next to `seen`; `POST …/pending/:pid/reject` reads `keepImage === true` from its body (no body is "do not keep").

- [ ] **Step 1: Failing domain tests** in `ib-pending-keep.test.ts` (on the fakes; use `confirmSetup` of `ib-pending-confirm-fixture.ts`, extended as needed):
  - confirm of an edited row with `keepImage: true`, the capture's only row: image kept and present; one record `outcome: 'confirmed'`, `edited: true`, read price the original, final price the edited one, final fee the booked fee;
  - confirm without keep, the capture's last row: image deleted, no record left for the capture (also the records of siblings decided earlier);
  - reject with keep: record `outcome: 'rejected'`, final values null, image kept;
  - Review Focus 1: `ib-settle-first` with keep, and `ib-pending-changed` with keep: image not kept, no record, row pending;
  - Review Focus 3 (the domain half): three rows of one capture: confirm with keep, reject without, then `confirmAllIbPending` books the third: image kept, three records;
  - `confirmAllIbPending` alone on a two-row capture: both records written inside the day's transaction, then image and records deleted (nothing kept);
  - Review Focus 2: a row with `detectedAt` null confirmed: record has every read value null and `edited: false`;
  - an undated row confirmed unchanged: record's `detectedFilledOn` null, `edited: false`;
  - `feeOverridden`: true for a typed fee against a read null; false when untouched.
- [ ] **Step 2: Run** them: fail.
- [ ] **Step 3: Implement** the repo methods (real and fake), `reviewOf`, the two domain functions, `dropImageIfDone`, `confirmDay` in `pending-all.ts` (it passes each row's record; never keep), the routes.
- [ ] **Step 4: DB tests** in `db-ib-pending.test.ts`: `confirm` with keep writes fill, record and flag; a fill that cannot be stored rolls back the flip, the record and the flag; `confirm` on a row not waiting writes none of the three; `confirmMany` writes one record per row and rolls all back when one row is not waiting; `reject` with keep.
- [ ] **Step 5: HTTP tests** in `http-ib-pending-keep.test.ts`: `keepImage: true` on confirm and on reject is honoured; `keepImage: 'yes'` and a missing body are "do not keep"; the answers' shapes and statuses are unchanged (201 `{ fillId, resent }`, 204).
- [ ] **Step 6: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke.
- [ ] **Step 7: Commit** `feat: an IB screenshot decision is recorded and can keep the screenshot`.

### Task 3: The Vision review routes for IB, and the two pages kept apart

**Files:**
- Create: `apps/server/src/http/routes/ib-vision-review.ts`, `apps/server/test/http-ib-vision-review.test.ts`
- Modify: `apps/server/src/db/repos-vision.ts`, `apps/server/src/db/repos-ib-vision.ts`, `apps/server/src/http/routes/vision-review.ts`, `apps/server/src/http/app.ts` (mount), `apps/server/src/domain/repo-types.ts` or wherever `captureImageRepo`'s surface is typed, the fakes
- Test: `apps/server/test/db-vision-janitor.test.ts`, `apps/server/test/http-vision-review*.test.ts` (existing MR tests), a DB test for the new repo methods

**Interfaces:**
- Consumes: `ibVisionReviewRepo.listForCaptures`, `capture_images.keep`.
- Produces:
  - `captureImageRepo.listKept(limit)` lists only kept captures that have a row in `mr_vision_reviews` (the limit applies after that filter); `captureImageRepo.listKeptIb(limit)` the same for `ib_vision_reviews`. Both newest first, the listing shape unchanged.
  - `ibVisionReviewRepo.discard(captureId): Promise<boolean>`: one transaction; false, nothing deleted, unless the capture is kept and has an IB record; otherwise deletes the image and the capture's IB records.
  - `sweepOrphans` also deletes the `ib_vision_reviews` rows of every capture it sweeps.
  - `GET /api/ib/vision-reviews` → `{ entries }`, each `{ captureId, runId, ticker, createdAt, mime, byteLen, fills: [{ id, outcome, edited, feeOverridden, detected: { side, shares, price, filledOn, fee }, final: … | null }] }` (the shape of `GET /api/vision-reviews`; share `fillDto` and the sort, do not copy them), capped at 1000 captures.
  - `DELETE /api/ib/vision-reviews/:captureId` → `{ ok: true }`, or 404 `{ error: 'not-found' }`.
  - `DELETE /api/vision-reviews/:captureId` answers 404 for a kept capture with no MR record.

- [ ] **Step 1: Failing HTTP tests**: the IB list (two kept captures newest first, fills oldest first, a rejected fill's `final` null, prices as decimal strings); the IB delete (kept IB capture: image and records gone; unknown id, an unkept capture, an MR kept capture: 404, nothing deleted); Review Focus 4 on the MR routes (an IB kept capture is not listed and its delete is 404 with the image still there).
- [ ] **Step 2: Run**: fail.
- [ ] **Step 3: Implement** repos, routes, mount.
- [ ] **Step 4: DB tests**: `listKept` and `listKeptIb` each with kept captures of both strategies and a limit of 1 (the limit counts its own strategy's only); `discard` both ways; `sweepOrphans`: an unkept image with no waiting row is swept with its IB records; a kept one with IB records stays (Review Focus 3, the restart half).
- [ ] **Step 5: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke.
- [ ] **Step 6: Commit** `feat: Vision review routes for IB screenshots`.

### Task 4: Web: the keep prompt on the Pending tab

**Files:**
- Modify: `apps/web/src/api.ib.pending.types.ts`, `apps/web/src/api.ib.ts`, `apps/web/src/components/ib/IbPendingRows.tsx`, `apps/web/src/testing/ibPending.ts`
- Create: `apps/web/src/components/ib/IbPendingRowsKeep.test.tsx`
- Test: `apps/web/src/api.ib.test.ts`

**Interfaces:**
- Consumes: the list's `edited`; the routes' `keepImage`.
- Produces: `IbPendingDto.edited: boolean`; `ibApi.confirmPending(id, row, keepImage?: boolean)` (the body gains `keepImage: true` only when asked); `ibApi.rejectPending(id, pendingId, keepImage?: boolean)` (a body `{ keepImage: true }` only when asked).

- [ ] **Step 1: Failing tests** in `IbPendingRowsKeep.test.tsx` (the fetch stub matches by substring in declaration order: `/pending/…/confirm` before `/pending`):
  - Confirm on a row with `edited: true, hasImage: true` shows `KeepImagePrompt` (title `keepImageEditedTitle`) and sends nothing yet; "Keep for review" sends the confirm with `keepImage: true` and the unchanged `seen`; "Discard" sends it without `keepImage`;
  - Reject on any row with `hasImage: true` shows the prompt (title `keepImageRejectTitle`); each button sends the reject accordingly;
  - Confirm on a row with `edited: false` sends at once, no prompt;
  - a row with `hasImage: false`: no prompt for either action;
  - Review Focus 5: the prompt dismissed: no request, and the row's Confirm is enabled and works afterwards;
  - while the prompt is open the panel is not busy (the settle buttons stay enabled), and once a choice is made the existing busy rules apply.
- [ ] **Step 2: Run**: fail.
- [ ] **Step 3: Implement.** The prompt state lives in `IbPendingRows` (`{ row, action } | null`); `decide` takes the keep choice. `api.ib.test.ts`: the two bodies with and without keep.
- [ ] **Step 4: Verify.** `bun test apps/web`, `bun run typecheck`.
- [ ] **Step 5: Commit** `feat: the IB Pending tab offers to keep a screenshot`.

### Task 5: Web: the IB Vision review page

**Files:**
- Modify: `apps/web/src/routes.ts`, `apps/web/src/App.tsx`, `apps/web/src/pages/VisionReview.tsx`, `apps/web/src/components/VisionReviewEntry.tsx` (the run link), `apps/web/src/api.ib.ts`
- Create: `apps/web/src/pages/IbVisionReview.test.tsx`
- Test: `apps/web/src/routes.test.ts`, `apps/web/src/AppIb.test.tsx`, `apps/web/src/AppMenu.test.tsx`, the existing `VisionReview` tests

**Interfaces:**
- Consumes: `GET /api/ib/vision-reviews`, `DELETE /api/ib/vision-reviews/:captureId`, `VisionReviewEntryDto`.
- Produces: `ibApi.listVisionReviews(): Promise<VisionReviewEntryDto[]>`, `ibApi.deleteVisionReview(captureId: number): Promise<void>`; `VisionReviewPage` takes `{ source: { list(): Promise<VisionReviewEntryDto[]>; remove(captureId: number): Promise<void> }; runHref(runId: number): string }` (mean reversion passes its own; nothing of its behaviour changes); route `{ page: 'visionReview', strategy: 'mr' | 'ib' }` for `#/mr/vision-review` and `#/ib/vision-review`. `#/vr/vision-review`, `#/vr/sim` and `#/ib/sim` stay `unavailable`.

- [ ] **Step 1: Failing tests**: `routes.test.ts` (the three addresses above); `IbVisionReview.test.tsx` (the list renders an entry with read against booked, the run link is `#/ib/<id>`, Delete calls the IB route and the entry goes, an empty list shows the page's empty note, the image comes from `/api/captures/<id>/image`); `AppIb.test.tsx` (the IB menu's Vision review opens the page, not "not available yet").
- [ ] **Step 2: Run**: fail.
- [ ] **Step 3: Implement.** No new text: the page's existing keys.
- [ ] **Step 4: Verify.** `bun test apps/web`, `bun run typecheck`; the existing mean-reversion Vision review tests pass unchanged except for the props they now pass.
- [ ] **Step 5: Commit** `feat: the Vision review page for IB`.

### Task 6: Three small fixes from the issues

**Files:**
- Modify: `apps/server/src/domain/ib/capture.ts` (#173), `apps/server/src/domain/ib/pending-days.ts` and `apps/server/src/db/repos-ib.ts` (#181), `apps/web/src/i18n/en.json`, `ko.json`, `packages/telegram/src/i18n-ib-capture.ts` if it holds the same wording (#177)
- Test: `apps/server/test/ib-capture.test.ts`, `apps/server/test/ib-pending-days.test.ts`, `apps/server/test/db-ib-sent.test.ts` or the DB test of the day log, the web catalog tests

**Interfaces:**
- Produces:
  - #173: the outcome of `ingestIbCapture` counts in `possibleDuplicates` every new row that the list would show marked: the matcher's marks plus the loose marks (`looseMarks` of `pending-labels.ts`, with the day's orders and booked fills the intake already loads). `labels` is unchanged.
  - #181: `loadDaysExpected` reads a day's newest sent row through a repository method that selects `orders_json` (and what `ordersOf` needs) only, not `state_json` or `explain_json`. `latestForDate` stays for its other callers.
  - #177, English verbatim: `ib.pendingLabelCount.differs`: `{n} differing from the order`; `ib.confirmAll.maybeBooked`: `Some of them may have been booked.`; `ibErr.ib-not-pending`: `That screenshot fill was already confirmed or rejected.` The Telegram text for the same label count gets the same wording if it reads "that differ".

- [ ] **Step 1: Failing tests.** #173: the day-total story (a booked fill of 24 with no kind, a screenshot of two fills of 12): the outcome has `possibleDuplicates: 2`; a screenshot for a day with no loose fill: unchanged counts. #181: the fake day-log repo records which method `loadDaysExpected` called; the DB test asserts the new method's rows equal `latestForDate`'s for the same days and kinds, for a day with a `morning` and a later `resend` row.
- [ ] **Step 2: Run**: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** `bun test`, `bun run typecheck`, the DB suites, the smoke (its assertions on these three texts and counts change only for these reasons: list each).
- [ ] **Step 5: Commit** `fix: the screenshot reply counts every possible duplicate; lighter read of sent orders; three wordings`.

### Task 7: Smoke, demo seed, documents

**Files:**
- Modify: `scripts/e2e-ib-capture*.ts` (a new module `scripts/e2e-ib-capture-keep.ts` if one would pass ~300 lines), `scripts/e2e-ib-stories.ts` or the caller, `scripts/demo-seed-capture.ts`, `scripts/demo-seed-verify.ts`, `AGENTS.md`, `README.md`
- Create: `docs/superpowers/followups/2026-12-01-ib-vision-review-followups.md`

- [ ] **Step 1: Smoke step**, through the real routes on the scratch database: a screenshot with two fills for the IBCP run; the first is edited (`PUT`) and confirmed with `keepImage: true`; `GET /api/ib/vision-reviews` lists the capture with one fill (`edited: true`, the read price, the booked price); the second is rejected without keep and the entry now has two fills and the image is still served; `GET /api/vision-reviews` does not list it and `DELETE /api/vision-reviews/<id>` is 404; `DELETE /api/ib/vision-reviews/<id>` removes it and the image is 404; a second screenshot decided without keep leaves no entry and no image. Break one expectation to see the step fail, then restore it.
- [ ] **Step 2: Demo seed (#179).** The uploads send a real picture: one file from `resources/trade_images/` read from disk (the fake vision answer still decides the fills). Run G gains one kept screenshot with an edited, confirmed fill and a rejected sibling; the verification checks it through `GET /api/ib/vision-reviews`. Run `bun scripts/demo-seed.ts --at 2026-11-30T10:00:00-05:00`, then drop its database (`docker exec st-mariadb-test mariadb -uroot -ptest -e "DROP DATABASE IF EXISTS st_demo_ib"`).
- [ ] **Step 3: Documents.** `AGENTS.md`: the overview sentence (IB Vision review is built; VR's and both sims still show "not available yet"), the repo map (every file this plan adds), the migrations paragraph (`0026`, plain generated, where pinned), and the IB screenshot bullets: the detected columns and `isIbEdited`, the frozen record and the keep flag written in the decision's transaction, `dropImageIfDone` and the sweep, the four routes and the MR routes' two changes, the web prompt's rule. Write each sentence from the code and name the file and line it rests on in the report. `README.md`: the owner's view in the screenshot section (when the prompt appears, what the page shows, that "Confirm all" never asks). The followups file: where the build departs from the design, known limits, what is left open.
- [ ] **Step 4: Verify.** The smoke twice (`e2e OK`, the new assertion count), `bun test`, `bun run typecheck`, the DB suites.
- [ ] **Step 5: Commits** `test: IB keep image and Vision review in the operator smoke`, `chore: the demo seed uploads real pictures and keeps one`, `docs: IB Vision review in AGENTS.md, the README and the followups`.
