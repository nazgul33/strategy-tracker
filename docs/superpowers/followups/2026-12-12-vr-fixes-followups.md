# The VR audit fixes: followups

Decisions: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (the owner's rulings 1 to 14, the controller's rulings R1 to R18, the register of every finding, Addendum A).
Plan: `docs/superpowers/plans/2026-12-12-vr-fixes.md`.
Agent docs: [VR](../../agentic_dev/strategies/vr/README.md), [the shared pending web pieces](../../agentic_dev/shared/pending-web.md), [the capture queue and the bot](../../agentic_dev/shared/capture-and-bot.md), [the migrations](../../agentic_dev/shared/migrations.md), [the smoke](../../agentic_dev/testing/e2e-mr-vr.md).

Issues: the PR closes #123, #125, #126, #128, #145 and #178 (178.b stays), and #122 partly (122.d and 122.e stay open), and the VR items of #129, #136, #181, #230, #257 and #263; each partly closed issue gets a comment naming what is left (the token cannot comment, so the owner or the controller does it). The Korean texts go to the owner's review (#224).

## Deploy notes

- **Migration 0048** (`apps/server/db/migrations/0048_vr_fixes_foundation.sql`): seven `vr_cycles` money columns become BIGINT (`v_cents`, `band_min_cents`, `band_max_cents`, `open_pool_cents`, `buy_budget_cents`, `eval_cents`, `pool_before_cents`); two new tables, `vr_day_notices` (run, day, kind: the once-a-day claims) and `vr_idempotency_keys` (run, key, route, body hash, entity id; an index on `created_at`). Its last statement is hand-appended after a `--> statement-breakpoint`: `INSERT IGNORE INTO vr_day_notices (run_id, day, kind) SELECT run_id, start_date, 'vr-cycle' FROM vr_cycles;`, the backfill that marks every cycle open before the deploy as announced. Pinned by `apps/server/test/migration-sql-vr-fixes.test.ts` (regenerating the migration drops the statement).
- **Migration 0049** (`apps/server/db/migrations/0049_vr_identity.sql`): nullable `order_type` VARCHAR 32, `ordered_shares` INT and `order_time` CHAR 8 on `vr_fills` and `vr_pending_fills`; the `vr_capture_shown` table (what each screenshot showed) with two indexes. Its last statement is hand-appended: `ALTER TABLE vr_idempotency_keys MODIFY COLUMN idem_key varchar(64) COLLATE ascii_bin NOT NULL;`, because the key column was case-insensitive (Drizzle cannot express a collation). Pinned by `apps/server/test/migration-sql-vr-identity.test.ts` (statement count, the hand statement last, no DROP or RENAME); `apps/server/test/db-vr-identity.test.ts` shows two keys that differ only in case are two keys.
- **0048 and the morning-message change (E3) must ship in one deploy.** The cycle message is now sent once per cycle, guarded by the `vr-cycle` row of `vr_day_notices`; a morning run re-sends the message of a cycle that has no row. The backfill is what stops every open cycle's message from being sent once more on the first morning after the deploy. Do not deploy the code without the migration or the reverse.
- **The vision prompt now asks for the order time** (주문시간, `orderTime`, `HH:MM:SS`) for all three strategies (`packages/ingest/src/prompt.ts`); only VR stores it. Screenshots read before the deploy have no identity: their fills keep the heuristic rules (the fills stored before the deploy have null identity columns).
- The server start-up sweeps gain two steps: a claimed but unfinished parked photo is re-queued and asked about again (the owner gets `capture-requeued` once per chat), and VR idempotency keys older than 24 hours are deleted.
- New HTTP error codes: `vr-pending-changed` (409), `invalid-order-price` (422), `idempotency-key-reused` (409), `invalid-idempotency-key` (400); `run-closed` (409) now also answers on VR fills, cash, settings, waiting-row edits, confirms, Confirm all and a pinned upload. `POST /api/vr/runs/:id/pending/confirm-all` needs the body `{ seen: { rowIds, replaceFillIds } }` of the new preview (`GET` on the same address); an old web bundle that posts without it gets 409 `vr-pending-changed`, so the web and the server ship together.
- **`vrShownFrom` (a new `settings` key)**: the first start after the deploy stores the highest `captures.id`; Confirm all replaces nothing on a (day, side) whose newest screenshot is at or below it (those screenshots have no shown records). Deleting the key makes the next start store the then-highest id; do not set it by hand lower than the last screenshot read before the deploy.
- An unhandled error on any route now answers `{ "error": "internal" }` with 500 (JSON, not plain text).

## What was built, with the tests that prove it

- **T0a, the foundation**: the migration above, `requireOpenVrRun`, `parseOrderPriceField`, the day-notice and idempotency repositories. `apps/server/test/vr-order-price-field.test.ts`, `apps/server/test/migration-sql-vr-fixes.test.ts`, `apps/server/test/db-vr.test.ts`.
- **T0b, one matcher per strategy** (owner ruling 7): IB's `capture-match.ts` is self-contained and frozen; VR's `MatchRules` is gone. `apps/server/test/ib-capture-match.test.ts` (unchanged IB assertions), `apps/server/test/vr-capture-match.test.ts`.
- **T0c, the shared pending web pieces and IB's guards on VR** (#178, 128.c, 128.d, 128.f): `usePendingList`, `usePendingActions`, `PendingRowDialog`, `PendingRowActions`, `ConfirmAllSummary`, `pendingText`. `apps/web/src/components/pending/PendingRowDialog.test.tsx`, `apps/web/src/components/pending/usePendingActions.test.tsx`, `apps/web/src/components/pending/usePendingList.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`, `apps/web/src/components/vr/VrPendingPanelDialog.test.tsx`; the IB suites unchanged.
- **T0d, doc mismatches, test gaps and JSON 500s**: `sha256` to `apps/server/src/domain/hash.ts`, `app.onError`. `apps/server/test/http-vr-fills.test.ts`, `apps/server/test/http-vr-runs.test.ts`, `apps/server/test/db-vr-pending.test.ts`, `apps/web/src/pages/VrRunZone.test.tsx`.
- **T0e, web robustness**: the result link on the same address, an unknown capture event, Korean `vr.colWaiting`. `apps/web/src/pages/VrRunUpload.test.tsx`, `apps/web/src/uploadlines.events.test.ts`.
- **A2, the VR matcher** (122.a, 122.c, 123.a, 123.c, the swapped-price and impossible-price marks, R10): group-count keep, market fills, near-day marks within 5 trading days, a dropped fill leads its twin group, order independence. `apps/server/test/vr-capture-match.test.ts`, `apps/server/test/vr-capture-match-passes.test.ts` (permutation rows).
- **B1, waiting rows show current marks** (123.e, N1, R5): `vrShownMarks`, `seen: { marked }` on a single confirm, order-price edits, an edit that sends the date marks it read, a closed run refuses. `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/vr-pending.test.ts`, `apps/server/test/vr-pending-edit.test.ts`, `apps/server/test/http-vr-pending.test.ts`.
- **B2, B3, Confirm all replaces by day and side** (ruling 6, R1 to R4, R11, R12, R15): the plan, the preview, `confirmReplacing`, the answer with `skippedSuperseded` and `skippedFuture`; B3 keeps the fills a screenshot showed. `apps/server/test/vr-pending-all.test.ts`, `apps/server/test/vr-pending-all-shown.test.ts`, `apps/server/test/http-vr-pending.test.ts`, `apps/server/test/db-vr-pending.test.ts`.
- **C1, input limits and closed runs** (S2, S3, S6a, 257.e2, ruling 3, ruling 12): price cap, date floor, sign before range, ticker trimmed and upper-cased, `requireOpenVrRunNow` under the lock on every fill, cash and settings write. `apps/server/test/http-vr-fills.test.ts`, `apps/server/test/http-vr-cash.test.ts`, `apps/server/test/http-vr-runs.test.ts`.
- **C2, an order price on typed fills** (122.b, 124.b): `apps/server/test/http-vr-fills.test.ts`, `apps/server/test/vr-capture-match-passes.test.ts`, `apps/server/test/db-vr.test.ts`.
- **C3, idempotency keys** (S6d, R8): `apps/server/test/http-vr-idempotency.test.ts`, `apps/server/test/db-vr.test.ts`.
- **D1, cycle drift and the sell ladder** (126, E3 of the audit, 136.a): `cycleDrift`, remaining sell rungs trimmed to the shares held less one, the last close read with `latestClose`. `apps/server/test/vr-view.test.ts`, `apps/server/test/http-vr-runs.test.ts`, `apps/server/test/bars-db.test.ts`.
- **D2, a doc split** (`confirm-all.md` out of `capture.md`, which was over its cap): `scripts/agentic-docs.test.ts`.
- **E1, a parked photo survives a crash** (145.a, 181.a): `finish`, `requeueUnfinished`, the boot step, the keyboard on a failed read. `apps/server/test/wire-capture-requeue.test.ts`, `apps/server/test/wire-capture-queue-failures.test.ts`, `apps/server/test/boot-sweeps.test.ts`, `apps/server/test/db-vr-pending.test.ts`.
- **E2, the morning waits for reads in flight** (E2 and N1 of the audit, 145.b, 145.c, 257.f, R7): `makeCaptureInflight`, `waitForReads`, the hold causes, `remindParked`, a closed pinned VR run refuses uploads. `apps/server/test/capture-inflight.test.ts`, `apps/server/test/vr-day-wait.test.ts`, `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day-notices.test.ts`.
- **E3, once-a-day messages and schedule wording** (125, 126.d, N3, ruling 5, ruling 9): `sendVrNoticeOnce`, the lost cycle message re-sent, the overdue, short and re-anchored lines. `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day-schedule.test.ts`, `apps/server/test/split-hold-jobs.test.ts`, `packages/telegram/test/vr.test.ts`.
- **F1, `/status` and `/orders`** (T1 to T4): paused runs, the waiting count, the buy line of a no-share run, the held marker (fails closed). `apps/server/test/wire-vr-status.test.ts`, `packages/telegram/test/vr.test.ts`, `apps/server/test/vr-split-pipeline.test.ts`.
- **G1, VR web** (W1 to W5, W11, W13 to W15, 257.a): the buy instruction wording, closed runs, four-decimal closes, stale dialogs, client limits, split cash rows. `apps/web/src/pages/VrRunClosed.test.tsx`, `apps/web/src/components/vr/VrFillsPanelStale.test.tsx`, `apps/web/src/components/vr/VrCashPanel.test.tsx`, `apps/web/src/components/vr/VrCreateForm.test.tsx`.
- **G2, the Pending tab and the Confirm-all preview** (R9): `apps/web/src/components/vr/VrPendingConfirmAllPreview.test.tsx`, `apps/web/src/components/vr/VrPendingPanelGuards.test.tsx`, `apps/web/src/components/vr/VrPendingDialogOrderPrice.test.tsx`.
- **G3, the Fills tab** (124.d): order price column and field, the drift note, one idempotency key per dialog open. `apps/web/src/components/vr/VrFillDialogOrderPrice.test.tsx`, `apps/web/src/components/vr/VrDialogKeys.test.tsx`, `apps/web/src/pages/VrRunDrift.test.tsx`, `apps/server/test/vr-view.test.ts` (`inOpen`).
- **H1, split-hold Telegram polish** (257.b to 257.d, 257.g): `apps/server/test/split-hold-actions.test.ts`, `apps/server/test/http-run-splits.test.ts`, `apps/server/test/split-notice-held.test.ts`, `packages/telegram/test/i18n-split-holds.test.ts`.
- **K1, the order time** (Addendum A, ruling 14): `packages/ingest/test/extract-order.test.ts`.
- **K2, identity columns and what a screenshot showed** (R16, migration 0049): `apps/server/test/migration-sql-vr-identity.test.ts`, `apps/server/test/db-vr-identity.test.ts`, `apps/server/test/vr-fakes.test.ts`.
- **K3, identity at intake** (R13, R14, R17, R18): `apps/server/test/vr-capture-match-identity.test.ts`, `apps/server/test/vr-capture-identity.test.ts`, `apps/server/test/vr-pending.test.ts` (a confirmed row's fill keeps its identity).
- **M1a to M1d, review minors**: server (`apps/server/test/vr-idempotency-ttl.test.ts`, `apps/server/test/vr-create-ticker.test.ts`, `apps/server/test/vr-fakes-guards.test.ts`, `apps/server/test/db-vr-shown-guard.test.ts`), tests (the file splits and the added cases), web (`apps/web/src/components/vr/VrPendingConfirmAll.test.tsx`, `apps/web/src/components/vr/VrCashPanel.test.tsx`) and docs.
- **Z1, integration, smoke, design record**: `scripts/e2e-vr-capture.ts` (rows found by side and order price, no screenshot stored for an upload whose fills are all dropped, no Telegram message for the shared-ticker uploads), `scripts/e2e-vr-closed.ts` (Confirm all with its preview and a stale `seen`; a closed run is a record), `scripts/e2e-dashboard.ts` (name, ticker, status and waiting count compared; a paused VR run with an older close), `scripts/e2e-photo.ts` (`pngOf`, `formOf` shared with `scripts/e2e-web-upload.ts`). 1739 assertions became 1775.

## Rulings made in the build (each with its cost if wrong)

R1 to R10 and R13 to R16 are in the decisions file; R11 and R12 (made in B2) and R17 and R18 are appended to its Addendum.

- **R11** The screenshot is the truth for its (day, side) including its rows already confirmed one by one: those rows' booked fills stay (matched by value). Cost: a typed fill equal to a confirmed row survives the replace.
- **R12** Rows dated after today stay waiting, counted `skippedFuture`. Cost: one more field.
- **R17** An "updates" shown record carries the id of the entry updated (`fillId` or `pendingId`); the updating row is found by identity among the same capture's waiting rows of that day and side. Cost: if a screenshot repeats an identity, the first such row is taken.
- **R18** When both the incoming fill and the entry are identified with different identities, the heuristic never drops; marks still apply. Cost: a misread time leaves one marked row to reject instead of silently dropping a real fill.
- Others made on the way, from the ledger: a closed run refuses before the idempotency lookup, so a replay after a close gets 409 `run-closed`, not the stored id; Confirm all's interim web (a one-click post of the preview's ids) lived only on the branch until G2, so the branch never ships without G2; E2 prefixes the queued-hold line with `{name}  {ticker} — ` like every other hold line; F1's `/orders` treats an unreadable hold as held (fails closed); T0c's `keepOpenOnSplit409` keeps IB closing on every 409 and VR's dialog open on a split hold; `sendVrLadderAgain` on a due cycle runs the morning step instead of sending the old ladder (outside 07:30 to 16:00 New York it sends nothing and the next morning rolls).

## Deferred, and accepted limits

From the register's D rows and the decisions:
- **#186** the keep question and the Vision review page for VR; **122.e** storing dropped fills; **143.a** renaming the `Vr*` web pieces IB reuses (T0c shared the pending ones only); **178.b** `dropImageIfDone` duplicated (with #186).
- **124.a** undo reject; **124.c** the badge naming the entry a mark cites; **122.d** named drops in replies. **S6c** roll deposits stay editable.
- **123.b** the ladder-membership check of a swapped price (R10); **123.d** a misread with no order price comes back plain (the multi-day view and typed fills without an order price keep the old rules); **123.g** a twin group can end with every row marked.
- **181.b** screenshot dates are read as New York dates; **181.c** a fee read as 0 stays 0 (owner ruling 12); **252.a** a split notice whose send fails is not retried; **257.h** the owner's `README.md` still says MR and VR are not adjusted for a split; **257.i** the Korean texts of G15 (#224).
- **SP.a to SP.c and C.a, C.b, C.g, C.i**: the accepted limits listed under "Known limits" in `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md` and `docs/superpowers/followups/2026-11-26-vr-capture-followups.md`; those that still hold are in `docs/agentic_dev/strategies/vr/capture.md` under Known limits.
- New limits the build accepted (also in the topic files): market orders are never identified (see the open questions); a view without the order time or type keeps the heuristic rules; a client is stricter than the server on a huge order price; a typed fill's order price cannot be corrected on the Pending tab (use `PUT /api/vr/runs/:id/fills/:fillId`); the by-value match of a confirmed row to its booked fill can pick the wrong fill after the owner edits or deletes that fill; the claim-then-send design loses a cycle notice on a crash between the claim and the record (a crash between the cycle row and the claim sends it again); a stale keyed replay can still happen once when the 24-hour sweep fails.

## Review minors left

See #280; done in the VR leftovers (`docs/superpowers/followups/2026-12-13-vr-leftovers-followups.md`).

Not fixed by M1a to M1d (each verified against the ledger):
- F1: `/orders` reads each VR run's split answers twice.
- H1: the stale-press reply text still sends the owner elsewhere while buttons are attached.
- C1: a typed-fill body is parsed (422) before the closed check (a closed run answers 422 on a bad body, 409 on a good one; documented in the route's error order); `addVrFill` parses with the cost rate read before the lock.
- C2: no intake-level test of a typed fill's order price; an odd `.sort()` assertion in one C2 test.
- C3: the key transactions in `apps/server/src/db/repos-vr.ts` (`vrFillRepo.insert`, `vrCashRepo.insert`) repeat one block.
- A2: the "entries without an order price first" rule in pass 3 only has the order-independence tests added in the A2 fix round, no test of its own.
- E2: a claimed row of an unpinned photo is worded as a question in the hold message.
- E3: the hold message's wording after the re-anchor day has passed (see the open questions).
- B3: a redundant `inRange` filter in `apps/server/src/domain/vr/pending-plan.ts`.
- K3: the comment in `apps/server/src/domain/vr/capture-identity.ts` ("each takes an entry before an unidentified fill can") says more than the sort guarantees (it breaks ties inside the canonical order only; the docs say so).
- T0a: `-0` clears an order price (harmless); a `utcDate` helper is duplicated; `INSERT IGNORE` is optional for the day-notice put. T0c: the `readPriceUsd` re-export in `apps/web/src/components/vr/vrText.ts` is still imported from `./vrText` by `VrLadders`, `VrSummary`, `VrFillsPanel` and `VrCyclesPanel` (the Pending panels import it from `apps/web/src/components/pending/pendingText.ts`); pointing those four at `pendingText` and dropping the re-export is optional tidying.
- M1a: the "pinned to another run" test of the VR zero-share answer uses a run id that does not exist; the guard test in `apps/server/test/db-vr-shown-guard.test.ts` uses an unspecific `.rejects.toThrow()`; a few long comment lines in `apps/server/src/pipeline/split-hold-jobs.ts`.
- M1b: a near-day test in a year the calendar does not cover compares the same date and no weekday holiday case exists; the 7(b) tests of `apps/server/test/vr-pending-all-shown.test.ts` pass by the construction of the keys; unused `confirmAll` helper and imports in `apps/server/test/vr-capture-identity.test.ts`; the finish-throws test could assert the exact reply.
- M1c: the Cancel test should also assert the panel error survives and the dialog is closed; there is no "note absent after a successful split read" assertion; a failed Confirm-all preview keeps the earlier summary (not documented).

## Korean texts for the owner's review (#224)

Web, `apps/web/src/i18n/ko.json` (new, unless marked changed):
- `pendingRowAction`: "{fill} {action}"
- `upload.unknownEvent`: "이 결과를 보려면 페이지를 새로 고치세요."
- `vr.colWaiting` (changed): "대기 건수"
- `vr.buyInstruction` (changed): "{shares}주를 매수하세요(목표 {amount} ÷ {date} 종가 {close})."
- `vr.closedNoOrders`: "종료된 런이라 주문이 없습니다."
- `vr.feeTooLarge`: "수수료가 너무 큽니다(최대 $21,474,836.47)."
- `vr.cashKindSplit`: "분할"
- `vr.splitCashNote`: "주식 분할로 생긴 단주 대신 받은 현금입니다."
- `vr.splitCashReadFailed`: "분할로 받은 단주 대금 내역을 읽지 못해 이 목록에 표시하지 못했습니다."
- `vr.created` (changed, the id moved to a link): "VR 런이 생성되었습니다:"
- `vr.confirmAllPreviewTitle`: "모두 확인: 기록 전 검토"
- `vr.confirmAllPreviewBook`: "기록할 대기 체결 ({n}건):"
- `vr.confirmAllReplaces`: "같은 날짜, 같은 매수/매도 구분의 기록된 체결을 삭제하고 위 체결로 교체합니다 ({n}건):"
- `vr.confirmAllReplaced`: "교체됨: {n}건."
- `vr.confirmAllSuperseded`: "같은 날짜와 매수/매도 구분을 더 최신 스크린샷이 다루고 있어 대기로 남긴 이전 스크린샷의 체결: {n}건."
- `vr.confirmAllOutsideCycle`: "현재 사이클 시작일 이전이라 대기로 남긴 체결: {n}건."
- `vr.confirmAllFuture`: "오늘 이후 날짜라 대기로 남긴 체결: {n}건."
- `vr.confirmAllNothing`: "모두 확인으로 기록할 수 있는 대기 체결이 없습니다."
- `vr.confirmAllOrderPrice`: "주문단가 {price}"
- `vr.cycleDrift`: "이 사이클은 {open}주로 시작했습니다. 장부는 사이클 자체 체결을 제외하고 지금 {expected}주입니다. 남은 사다리는 시작 수량을 기준으로 유지되며, 매도 단계는 보유 수량을 넘지 않도록 제한됩니다."
- `vr.pendingDateConfirmHint`: "저장하면 이 날짜가 확인됩니다."
- `vr.confirmAllMaybeBooked`: "응답을 받지 못했지만 모두 확인이 이미 기록되었을 수 있습니다. 아래 목록을 확인하세요."
- `vr.deleteOpeningFillNote`: "대신 수정하세요. 삭제한 뒤 다시 입력하면 사다리에 포함되어 계산됩니다."
- `vr.earlierCycleNote` (changed): "저장했습니다. 이 항목은 현재 사이클 시작 전 날짜이므로 이전 사이클의 V 값은 다시 계산되지 않으며, 현재 사이클의 사다리는 시작 수량을 기준으로 유지됩니다."
- `vrErr.invalid-order-price`: "주문단가는 $0 초과, 소수점 4자리 이하로 입력하거나 비워 두세요."
- `vrErr.idempotency-key-reused`: "이 창에서 앞서 저장한 항목이 이미 기록되었습니다. 창을 닫고 목록을 확인한 뒤에 다시 추가하세요."
- `vrErr.invalid-idempotency-key`: "저장 키가 올바르지 않습니다. 창을 닫고 다시 시도하세요."
- `vrErr.vr-pending-changed`: "마지막으로 확인한 뒤 대기 중인 체결이 바뀌었습니다(새 스크린샷, 수정 또는 직접 입력한 체결). 아무것도 기록되지 않았습니다. 아래 목록을 확인한 뒤 다시 시도하세요."
- Removed (unused since the Confirm-all rework): `vr.confirmAllLeftDuplicates`, `vr.confirmAllRefusedHead`, `vr.confirmAllRefusedRow`.

Telegram, `packages/telegram/src/i18n-capture.ts`, `packages/telegram/src/i18n-vr.ts` and `packages/telegram/src/i18n-split-holds.ts` (new, unless marked changed):
- `capture-requeued`: "서버가 멈췄을 때 읽고 있던 스크린샷이 대기열로 돌아왔습니다 ({n}건). 다시 읽겠습니다. 런을 지정하지 않은 스크린샷은 전략을 먼저 다시 묻겠습니다."
- `vr-cycle-held-queued`: "{name}  {ticker} — 이 런의 스크린샷이 대기열에 있고 읽는 중입니다. 반영될 때까지 사이클 진행을 기다립니다."
- `vr-cycle-held-overdue`: "사이클 진행 예정일은 {due}였습니다. {reanchor}에도 보류 중이면 보류가 풀린 날부터 일정이 다시 시작되며, 건너뛴 사이클의 입금은 반영되지 않습니다."
- `vr-cycle-reanchored`: "일정이 오늘부터 다시 시작되었습니다. 다음 사이클은 {next}에 시작합니다."
- `vr-cycle-short`: "이번 사이클은 기간이 짧습니다. 다음 사이클은 원래 일정대로 {next}에 시작합니다."
- `vr-cycle-held` and `vr-cycle-held-question` (changed, one sentence appended to each): "대기 항목이 모두 없어지면 웹 앱에서 '아침 파이프라인 실행'을 눌러 오늘 바로 이어서 진행할 수 있습니다."
- `vr-paused-line`: "일시정지 중입니다."
- `vr-waiting`: "확인을 기다리는 체결: {n}건"
- `vr-orders-held`: "분할로 보류 중입니다. 이 주문을 쓰기 전에 런 페이지에서 분할에 답하세요."
- `split-hold-taken-back`: "{ticker} 분할 답변을 취소했습니다. 그 뒤에 보낸 주문 사다리는 더 이상 유효하지 않으며, 런은 다시 보류됩니다."
- `split-notice-none-new`: "이 분할 이전에 시작한 런 중 보류되는 런은 없습니다."

## Open questions for the owner

- **False-alarm marks between identified rows of different identities.** Twin marks and the shown marks (`vrShownMarks`) still mark two identified rows that share a day and an order price but have different identities (two orders at one price). Intake never drops them (R18), but the row shows "possible duplicate" and a single Confirm asks for a second look. Make identified rows of different identities exempt from those marks?
- **Market orders are never identified.** A market order's order price of 0 is stored as null, so no entry of it can carry the order price an identity needs, and its screenshots keep the heuristic rules. Accept, or give market orders an identity without the price (day, type, quantity, time)?
- **The hold message after the re-anchor day has passed.** The message names the due day and the re-anchor day; once the re-anchor day is in the past, the text still reads as a warning about a future date. Reword for that case, or leave it?
- **Should Confirm all also remove the older screenshot's waiting rows it superseded?** Today they stay waiting (`skippedSuperseded`) and the owner rejects them one by one; removing them would save clicks but decide for the owner.
