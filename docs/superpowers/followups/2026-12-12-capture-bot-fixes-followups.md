# Capture and bot robustness (group 1): followups

Decisions: `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md` (the owner's rulings 1 to 14, the controller's rulings R1 to R4, the register of every finding, the amendments made during review).
Plan: `docs/superpowers/plans/2026-12-12-capture-bot-fixes.md`.
Agent docs: [the capture queue and the bot](../../agentic_dev/shared/capture-and-bot.md), [the reader lane](../../agentic_dev/shared/capture-lane.md), [capture routing and vision](../../agentic_dev/shared/capture-routing.md), [MR screenshot fills](../../agentic_dev/strategies/mr/README.md), [VR](../../agentic_dev/strategies/vr/README.md), [IB](../../agentic_dev/strategies/ib/README.md).

Issues: #146, #114, #127 and #100 (the items below name the findings each task closes); #148 (threading) and #281 (market orders) stay open.

## What was built

- **Q1, reads off the update loop** (146.a, 114.b, 146.b, NEW-1, NEW-4, 114.c): a per-chat FIFO reader lane (`apps/server/src/wire/capture-lane.ts`) and a reader (`apps/server/src/wire/capture-queue-read.ts`) with the `typing` action every 4 s; the handlers only claim and queue; a pinned photo is always parked first; a new photo's question is asked at once; a read counts in `captureInflight` from its claim (R2).
- **P1, photo download** (146.c, NEW-5): one 30 s deadline for `getFile` and the download, an 8 MiB cap by `file_size`, `content-length` and the streamed body, an injectable `fetchImpl`; every failure is `photo-download-failed`.
- **P2, vision bodies** (114.d, 114.g): `readCapped` (`packages/ingest/src/read-capped.ts`) caps a 200 reply at 1 MB (`incompatible`, `response body too large`) and an error body at 64 KB; the capture doc was split (`docs/agentic_dev/shared/capture-routing.md`).
- **M1, MR identity storage** (100 MR, N3): migration 0050 stores the order time on pending rows and fills and the proposed shares on a correction; buys now store their order evidence too; the `capture_choices (chat_id, created_at)` index (148).
- **M2, MR identity matching** (100 MR, N1, N2): `matchCapturedFills` identifies a fill by side, date read, order type, ordered shares, order price (0 included) and order time; a read with more shares of a booked order is a correction proposing the new shares, price and fee; fewer shares is dropped as an older view; against a waiting row it is a conflict line; several booked fills of one order are compared by their sum and flagged.
- **I1, IB hint** (100 IB): a kept row that grows a partly booked order says so (`grownFrom`) and names the edit-and-reject path; booking is unchanged.
- **V1, VR single Confirm** (100 VR, N5): a single Confirm of a row that updates a booked fill replaces that fill, as Confirm all does; the list and the web say so (`updatesFill`); 409 `vr-pending-changed` when the fill is gone.
- **Q2, failures and shutdown** (127.a to 127.d, N1, N2, NEW-2): the fallback reply says whether anything was taken in; one failed MR fill message no longer drops the rest; an unasked question is asked at the end of every morning pipeline run (ruling 8); a stranded claim is re-queued in the morning and on a press; `answer` is guarded by the cutoff; shutdown waits up to 8 s for reads in flight.
- **Z1, docs**: this file, the amendments, the design-record lines, the splits of `docs/agentic_dev/strategies/vr/capture.md` (the waiting rows moved to `docs/agentic_dev/strategies/vr/capture-rows.md`) and `docs/agentic_dev/shared/migrations.md` (0040 on moved to `docs/agentic_dev/shared/migrations-2.md`), and the smoke story of a grown MR order (`scripts/e2e-order-type.ts`).

## Deploy notes

- **Migration 0050** (`apps/server/db/migrations/0050_mr_identity.sql`): three nullable columns (`mr_pending_fills.detected_order_time`, `mr_fills.order_time`, `mr_fill_corrections.proposed_shares`) and the index `capture_choices_chat_created_idx` on `capture_choices (chat_id, created_at)`. Safe on existing rows; fills booked before it have no identity and keep the old rules.
- No environment changes.
- Shutdown now waits up to 8 s for reads in flight before it closes the database; Docker's default 10 s grace suffices. The settings read for the limit is raced against 1 s.

## Deferred

- V1 Minor 6: `listVrPending` reads the run's fills twice (`loadShownMarks` and `loadUpdatedFills`); pass the fills in when it matters.
- Q2 Minors 3 to 5: a re-queued row is asked again with no explanation (the second take-in is a duplicate, so booking is safe); `requeueUnfinished` takes an unindexed `SELECT ... FOR UPDATE` on every photo and blocking check (negligible for a 24 h single-owner table); a one-line comment in the sweep would help.
- Final review Minor 1: a pinned row the morning re-opens is read on the owner's next photo, message or press (or at boot); its run stays held as queued until then.
- M1 Minor 5: `apps/server/src/db/schema.ts` is over about 300 lines; move the MR tables to `schema-mr.ts` when a later task touches it.
- P1, P2 and Q1: no Minors left.
- The audit's NEW-3: the web upload's read is not cancelled when the browser disconnects.
- 127 N3: the strategy question can be sent twice for a photo whose take-in finished but whose `finish` failed.
- #148: replies are not threaded to their photo.
- #281: VR and IB market-order identity (an order price of 0 is stored as null there, so such fills keep the heuristic rules).
- #104: the cumulative 체결수량 assumption (mPOP's filled quantity is cumulative per order, ruling 10) is built on VR's assumption and is to be verified with a real sample.

## Korean texts for the owner's review

New in this branch (`git diff 0b106035..HEAD`). Telegram texts are in `packages/telegram/src/i18n-capture.ts`, web texts in `apps/web/src/i18n/`.

| Key | en | ko |
| --- | --- | --- |
| `capture-conflict-grew` | ⚠️ Conflict: {side} {ticker} on {date} — the screenshot shows {shares} sh @ ${extracted}, but pending row #{id} has {from} sh @ ${dupPrice}. Resolve that row first: edit it to {shares} sh in the web app and confirm it, or confirm it and send this screenshot again. | ⚠️ 충돌: {date} {ticker} {side} — 스크린샷에는 {shares}주 @ ${extracted}, 대기 중 행 #{id}에는 {from}주 @ ${dupPrice}입니다. 먼저 해당 행을 처리하세요: 웹 앱에서 {shares}주로 수정한 뒤 확인하거나, 확인한 뒤 이 스크린샷을 다시 보내세요. |
| `capture-conflict-grew-booked` | ⚠️ Conflict: {side} {ticker} on {date} — the screenshot shows {shares} sh @ ${extracted}, but booked fill #{id} has {from} sh @ ${dupPrice}. Correction listed in Pending. | ⚠️ 충돌: {date} {ticker} {side} — 스크린샷에는 {shares}주 @ ${extracted}, 기록된 체결 #{id}에는 {from}주 @ ${dupPrice}입니다. 수정 제안은 '확인 대기'에서 처리하세요. |
| `capture-conflict-grew-dismissed` | ℹ️ {side} {ticker} on {date} — booked fill #{id}: {from} → {shares} sh @ ${extracted}. You dismissed this correction before; not listed again. | ℹ️ {date} {ticker} {side} — 기록된 체결 #{id}: {from} → {shares}주 @ ${extracted}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. |
| `capture-conflict-several` | ⚠️ Conflict: {side} {ticker} on {date} — the screenshot shows {shares} sh @ ${extracted}, but this order is booked in {count} fills ({from} sh in all, the first is #{id}). Check the fills yourself; no correction was made. | ⚠️ 충돌: {date} {ticker} {side} — 스크린샷에는 {shares}주 @ ${extracted}, 이 주문은 체결 {count}건(합계 {from}주, 첫 번째는 #{id})으로 기록되어 있습니다. 체결을 직접 확인하세요. 수정 제안은 만들지 않았습니다. |
| `capture-choice-reply-failed-none` | The reply about this {strategy} screenshot could not be sent. It added no new pending fills. | {strategy} 스크린샷에 대한 답장을 보내지 못했습니다. 새로 확인 대기 중인 체결은 추가되지 않았습니다. |
| `upload.conflictGrew` | {side} {ticker} on {date} — read {shares} sh @ ${extracted}, but pending row #{id} has {from} sh @ ${dupPrice}. Resolve that row first: edit it to {shares} sh in the web app and confirm it, or confirm it and send this screenshot again. | {date} {ticker} {side} — 읽은 값 {shares}주 @ ${extracted}, 대기 중 행 #{id}은(는) {from}주 @ ${dupPrice}. 먼저 해당 행을 처리하세요: 웹 앱에서 {shares}주로 수정한 뒤 확인하거나, 확인한 뒤 이 스크린샷을 다시 보내세요. |
| `upload.conflictGrewBooked` | {side} {ticker} on {date} — read {shares} sh @ ${extracted}, but booked fill #{id} has {from} sh @ ${dupPrice}. Correction listed in Pending. | {date} {ticker} {side} — 읽은 값 {shares}주 @ ${extracted}, 기록된 체결 #{id}은(는) {from}주 @ ${dupPrice}. 수정 제안은 '확인 대기'에서 처리하세요. |
| `upload.conflictGrewDismissed` | {side} {ticker} on {date} — booked fill #{id}: {from} → {shares} sh @ ${extracted}. You dismissed this correction before; not listed again. | {date} {ticker} {side} — 기록된 체결 #{id}: {from} → {shares}주 @ ${extracted}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. |
| `upload.conflictSeveral` | {side} {ticker} on {date} — read {shares} sh @ ${extracted}, but this order is booked in {count} fills ({from} sh in all, the first is #{id}). Check the fills yourself; no correction was made. | {date} {ticker} {side} — 읽은 값 {shares}주 @ ${extracted}, 이 주문은 체결 {count}건(합계 {from}주, 첫 번째는 #{id})으로 기록되어 있습니다. 체결을 직접 확인하세요. 수정 제안은 만들지 않았습니다. |
| `ib.pendingRows.grown` | {booked} shares of this order are already booked; Confirm books {n} more. Edit the booked fill to {n} and reject this row instead. | 이 주문은 {booked}주가 이미 기록되어 있습니다. 확인하면 {n}주가 추가로 기록됩니다. 대신 기록된 체결을 {n}주로 수정하고 이 행은 반려하세요. |
| `vr.pendingUpdatesFill` | updates the booked fill of {shares} shares: Confirm replaces it | 기록된 {shares}주 체결을 갱신함: 확인하면 그 체결을 대체합니다 |

The Korean texts quote the Pending tab as '확인 대기'; check that it matches the name of that tab in the Korean web catalog.
