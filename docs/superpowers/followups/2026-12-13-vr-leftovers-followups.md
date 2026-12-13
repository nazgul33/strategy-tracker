# VR leftovers: followups

Decisions: `docs/superpowers/decisions/2026-12-13-vr-leftovers.md`. Plan: `docs/superpowers/plans/2026-12-13-vr-leftovers.md`. Branch `fix/vr-leftovers` (from `main` at `64e9b365`).

## Built, per task
- **P0** (`721b353b`): the trade date is part of Confirm all's order identity, which closes the cross-day limit of #279; the vision prompt names 매매일 (trade date) over 결제일 (settlement date); new `scripts/check-vision-samples.ts` checks the sample screenshots against a live model.
- **S1** (#280 server, test, script and doc items): 280.1, 280.2, 280.4 (the body is read after the closed check, inside the lock), 280.5, 280.6a (a leading `-` is refused), 280.6b (`utcStampDate`), 280.7 (known limit), 280.9 (`split-hold-figures-changed`), 280.13, 280.15, 280.16b and d, 280.18, 280.19, 280.20, 280.24, 280.26.
- **R1** (#124.a, #280.11, #280.17): the Rejected list on the VR Pending tab with "Back to waiting" (`GET .../pending/rejected`, `POST .../pending/:pid/restore`, 409 `vr-not-rejected`); `web.md` split into `web.md` and `web-pending.md`; `readPriceUsd` re-export removed; two web tests added.
- **M1** (#122.b, #122.c, #281 Q2, #123.b, #123.d1, #123.d2, #123.d3/d4/g as known limits): a typed fill without an order price no longer drops another rung's fill; market orders get an identity (`none`); the near-identity mark; exact copies within one screenshot are kept once; mark C-prime.
- **N1** (#122.d, #123.h, #124.c, #124.e): the heuristic drops are named (up to 5, then "and N more"); marks carry their kind, day, shares and order price (migration 0051); Confirm all leaves near-day and impossible rows waiting (`skippedMarked`) and books one of two exact copies; an edit re-derives the marks of the row and its same-capture day and side siblings.

## Deploy notes
- Migration `0051_vr_mark_kinds.sql` adds four nullable columns to `vr_pending_fills` (`dup_kind`, `dup_on`, `dup_shares`, `dup_order_price`), next to the existing `dup_price`. Rows stored before keep today's badge text.
- The vision prompt now names 매매일. `scripts/check-vision-samples.ts` passed 12/12 against the owner's model with both the old and the new prompt.
- Reload the web app after the deploy (new Pending tab and catalogs).

## Deferred
- **122.e** Bringing a dropped fill back needs the dropped fills stored: waits for its own spec with #186.
- Noted by the reviewers, not fixed:
  - M1: near identity keys on the order time to the second, so two real orders placed in one second with equal type and quantity mark each other (a safe-direction false alarm, can cite a rejected row).
  - M1: a stored-null limit price counts as `none`.
  - N1: a `near-day` mark does not say whether the cited entry was booked, waiting or rejected, so the text says "booked, waiting or rejected on another day".
  - N1: a single Confirm of an exact copy is not refused (the badge and the `seen` guard are the warning); Confirm all books one of the two.
  - N1: an `impossible` row on a (day, side) that otherwise books leaves that day short of the fill until the owner fixes or confirms it.
  - N1: an edit re-runs the matcher with the capture's other waiting rows as incoming fills, so an edited row can be marked where a lone run would drop it (safe direction).
  - R1: the Rejected list is scoped by trade date and by when the row was taken in, not by when it was rejected; a restored row has usually lost its screenshot link.
  - `docs/agentic_dev/strategies/vr/capture.md` is near its cap (24735 of 25600 bytes): the next change there needs a split.
  - `apps/server/test/db-vr-pending.test.ts` (about 500 lines) and `apps/server/test/http-vr-pending.test.ts` could be split.
  - 280.10 (#281) and 280.23 are closed with pointers; 280.8, .12, .16c, .21, .22, .25 were fixed in `de5e2e11`.

## New Korean texts for the owner's review
The Korean is the implementers'. Keys are the catalog keys (web: `apps/web/src/i18n`; Telegram: `packages/telegram/src/i18n-capture.ts` and the split-hold catalog).

| Key | en | ko |
| --- | --- | --- |
| `vr.rejectedTitle` | Rejected | 반려된 체결 |
| `vr.rejectedHint` | (the Rejected list's hint) | 현재 사이클의 반려된 체결입니다(사이클이 아직 없으면 최근 50건). 반려한 체결은 이후 스크린샷에서 다시 읽히지 않으므로, 실수로 반려했다면 여기서 되돌리세요. |
| `vr.rejectedEmpty` | (no rejected fills) | 반려된 체결이 없습니다. |
| `vr.rejectedRestore` | Back to waiting | 대기로 되돌리기 |
| `vr.rejectedClosed` | (closed run: cannot be brought back) | 종료된 런입니다. 반려한 체결은 되돌릴 수 없습니다. |
| `vrErr.vr-not-rejected` | This fill is no longer rejected: it was already brought back. | 이 체결은 더 이상 반려 상태가 아닙니다. 이미 대기로 되돌려졌습니다. |
| `upload.vrDropped` (reworded) | (also repeated in the same screenshot) | {count}건은 이 런에 이미 기록되었거나 대기 중이거나 반려된 체결이거나 같은 스크린샷에 반복된 체결이라 다시 추가하지 않았습니다. |
| `upload.vrDroppedFill` | (a named dropped fill) | {date} {side} {shares}주 @ ${price}{order}: {entry}와(과) 같은 것으로 보아 제외했습니다. |
| `upload.vrDroppedMore` | and N more | …외 {count}건. |
| `upload.vrEntryBooked` / `Waiting` / `Rejected` | a booked fill / a waiting row / a rejected row | 기록된 체결 / 확인 대기 중인 행 / 반려된 행 |
| `upload.vrOrderPart`, `vr.pendingDupOrder` | (order price) | (주문가 ${price}) |
| `vr.confirmAllMarked` | (rows left waiting: another day's fill, impossible price, repeat of a row; the day's booked fills are replaced without them) | 다른 날짜의 같은 체결이거나 불가능한 가격으로 표시되었거나 같은 스크린샷의 다른 행과 똑같아 대기로 남긴 체결: {n}건. 해당 날짜와 매수/매도 구분의 기록된 체결은 이 체결 없이 교체됩니다. |
| `vr.pendingDupBooked` | (possible duplicate of a booked fill) | 기록된 체결과 중복 가능: {shares}주 @ {price} ({date}){order} |
| `vr.pendingDupWaiting` | (of a waiting row) | 대기 중인 행과 중복 가능: {shares}주 @ {price} ({date}){order} |
| `vr.pendingDupRejected` | (of a rejected row) | 반려된 행과 중복 가능: {shares}주 @ {price} ({date}){order} |
| `vr.pendingDupTwin` | (of another row of the screenshot) | 같은 스크린샷의 다른 행과 중복 가능: {shares}주 @ {price}{order} |
| `vr.pendingDupNearDay` | (same fill on another day) | 다른 날짜({date})에 같은 체결이 기록되었거나 대기 중이거나 반려되었습니다: {shares}주 @ {price}{order}. 날짜를 확인하세요 |
| `vr.pendingDupImpossible` | (price outside its own order price) | 가격 {price}이(가) 자신의 주문가 {orderPrice}을(를) 벗어났습니다. 가격을 확인하세요 |
| `vr-capture-dropped` (reworded) | Not added again, as already booked, waiting or rejected, or repeated in this screenshot: {n}. | 이미 기록되었거나 확인 대기 중이거나 반려되었거나 같은 스크린샷에 반복된 체결 {n}건은 다시 추가하지 않았습니다. |
| `vr-capture-none` (reworded) | VR run #{id} {ticker}: nothing new to confirm. Fills in this screenshot not added again (already booked, waiting or rejected, or repeated in it): {n}. | VR 런 #{id} {ticker}: 새로 확인할 체결이 없습니다. 이 스크린샷의 체결 {n}건은 이미 기록되었거나 확인 대기 중이거나 반려되었거나 같은 스크린샷에 반복되어 다시 추가하지 않았습니다. |
| `vr-capture-dropped-fill` | • {side} {shares} @ ${price} on {date}{order}: taken as the same as {entry}. | • {date} {side} {shares}주 @ ${price}{order}: {entry}와(과) 같은 것으로 보아 제외했습니다. |
| `vr-capture-dropped-more` | …and {n} more. | …외 {n}건. |
| `vr-capture-entry-booked` / `-waiting` / `-rejected` | a booked fill / a waiting row / a rejected row | 기록된 체결 / 확인 대기 중인 행 / 반려된 행 |
| `vr-capture-order-part` | (order price ${price}) | (주문가 ${price}) |
| `vr-capture-side-buy` / `-sell` | Buy / Sell | 매수 / 매도 |
| `split-hold-figures` (reworded) | Current figures: shares after {after} (from {before}), cash in lieu {cash}. Press Confirm below to answer with them, or answer on the run's page. | 현재 수치: 분할 후 수량 {after}주 ({before}주에서), 현금 정산 {cash}. 아래 확인을 눌러 이 수치로 답하거나 런 페이지에서 답하세요. |
| `split-hold-figures-changed` | The figures changed since this question was sent. | 이 질문을 보낸 뒤 수치가 바뀌었습니다. |
