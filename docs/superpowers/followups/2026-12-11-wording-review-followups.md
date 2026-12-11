# The wording review (G12): followups

Spec: `docs/superpowers/specs/2026-12-11-wording-review-design.md`. Plan: `docs/superpowers/plans/2026-12-11-wording-review.md`. Branch `g12-wording` from main `6afe707`;
commits `6a4c16b` (the English texts and four conditions), `59647d7` and `134c8e7` (the Korean terms), `90d6af6` (this record), then the final review's fixes (the owner's decisions below; table C). No migration, no data change,
`IB_ENGINE_VERSION` untouched.

## 1. What changed per spec item, and the test that proves it

| # | Change | Test |
| --- | --- | --- |
| 1 | `ib.assumed.outcome.uncertain`, `ib.explain.assumed-uncertain`, Telegram `ib-assumed-uncertain`: "the stored prices do not show it reached while the order was live" (true for a row whose high reached the price, and for a day with no stored high; 177.5's wording). No code. | `apps/web/src/components/ib/ibAssumedText.test.ts` (and `.Seen`), `IbExplainAssumed.test.tsx`, `explainAssumed.test.ts`, `IbPendingPanel.test.tsx`; `packages/telegram/test/ib-assumed-days.test.ts`, `ib-assumed-candles.test.ts`, `ib-assumed-cap.test.ts`; `apps/server/test/http-ib-log-assumed.test.ts`, `ib-day-assumed-cap.test.ts` |
| 2 | New `ib.assumed.flag.misfitSplit`; `IbPendingPanel` shows it for a `misfit` day while `detail.plan.blocked === 'split-books'`; other places keep `ib.assumed.flag.misfit`. | `IbPendingPanel.test.tsx` (split-books, paused, a no-close day while split-books) |
| 3 | `ib.fill.settlesOpen` no longer says "wait for the close"; it points at Edit and book once the day has ended. | `ibFillWarning.test.ts`, `ibFillWarningEarly.test.ts`, `IbFillDialogWarn.test.tsx`, `IbFillDialogPlace.test.tsx` |
| 4 | `splitAnswerText` names the cash like `correctionSetText`; new `ib.corrManualCashOnly` ("0 shares, cash $12.34") and `ib.corrManualNoShares` ("no shares"); `manualText` in `apps/web/src/components/ib/ibEntryText.ts`. | `ibEntryTextManual.test.ts` (new), `IbManualDialogCash.test.tsx` |
| 5 | New Telegram `ib-split-answer-first`; the `catch` of `answerSplit` (`apps/server/src/wire/ib-actions.ts`) maps `ib-split-answer-first` to it. | `apps/server/test/wire-ib-actions.test.ts` (reply text, nothing logged) |
| 6 | `calendar-no-run` removed; `runsText` (`apps/server/src/wire/split-calendar-notice.ts`) reads `split-recorded-none`. | `apps/server/test/split-calendar-notice*.test.ts` (plain, held, gone), `packages/telegram/test/i18n-split-calendar.test.ts`; the smoke helper `noRun` in `scripts/e2e-split-calendar-kit.ts` |
| 7 | `ib-assumed-older`, `ib-assumed-older-one`: "wait to be settled" (168.2). | `packages/telegram/test/ib-assumed-days.test.ts`, `apps/server/test/wire-ib-status.test.ts` |
| 8 | `ib.pendingRunLine(One)`, `ib-status-assumed(-one)` in one wording; the ko of `ib-paused-day(-one)` is "확정을 기다리는 날" (#161 (a)). | `IbRuns.test.tsx`, `IbPending.test.tsx`; `packages/telegram/test/ib.test.ts`, `ib-paused.test.ts`; `apps/server/test/wire-ib-status.test.ts` |
| 9 | `ib.assumed.filledAsConfirm` names the waiting screenshot fills and "reject them afterwards" (177.6). | `IbPendingPanel.test.tsx` (ASK) |
| 10 | `upload.ibPossibleDuplicates` and `ib-capture-possible-dup`: the day-with-no-orders sentence (#185). | `uploadlines.ib.test.ts`; `apps/server/test/wire-ib-capture-message.test.ts` |
| 11 | `ib.takeProfitTypeHint` says Normal is valid pre-market through after-hours and LOC fills only at the close (#142). | no dedicated test; the catalog tests (`apps/web/src/catalog.test.ts`: same keys, same placeholders, sorted) pin the key in both files |

Amended at the final review (owner; section 2, table C): items 1 and 9 changed in the build (the Korean "주문이 유효한 동안"; the new `ib.assumed.filledAsConfirm` text "…that match a fill booked here will then show as "already booked": reject those"); `ASK` in `IbPendingPanel.test.tsx` follows.

Other: `ib.split.answerManual` was unused after item 4 (`splitAnswerText` reads `ib.corrManualCash*`); **removed** from `apps/web/src/i18n/en.json` and `ko.json`, and its one
test line in `IbSplitDialogReplace.test.tsx` (the only other reference). `docs/agentic_dev/strategies/ib/assumed.md` (the `uncertain` rule) and `splits.md` follow the new texts.

## 2. Korean keys changed (for the owner's #224 review)

Notes for the owner:
- The sweep also covered **거절** (a synonym of 거부 for reject): two keys had it and both became 반려 (table B below). No 거절 meaning "refuse" exists.
- **"The order is final" strings** first kept 확정; the owner decided at the final review that they read 주문 내용이 최종 확정되었습니다 (table C).
- `recalcDone.adjusted` now says 기록 (not 반영) for a cash adjustment, because its English says "an adjustment was booked". Revert this one key if you read 반영 as "applied".
- Where "check before confirming" was "확정하기 전에 확인하세요", it is now "확인하기 전에 살펴보세요" / "살펴본 뒤 확인하세요" (살펴보다 for "check", so 확인 stands for confirm only).
- Mean reversion's Telegram confirm keys (`capture-date-substituted`, `capture-date-after-today`, `capture-needs-bucket`, `capture-buys-several`, `confirm-err-*`) also used 확정 for a pending fill and follow the term (확인).
- `ib.sim.err.no-candles` and `not-enough-bars` also change 에게 → 에 (a provider as a place).
- Kept on purpose (C2), by term:
  - **Settle an IB day: 확정 kept** (the reserved meaning). Web: `ib.assumed.banner`, `ib.assumed.bannerOne`, `ib.pendingRunLine`, `ib.pendingRunLineOne` (days waiting to be settled); `ib.assumed.dialogHintNoClose`, `ib.blocked.unsettled`, `ib.blocked.unsettledClose`, `ib.confirmAll.cycleEndBlocked`, `ib.confirmAll.leftSettledByHand`, `ib.fill.settlesAssumed`, `ib.fill.settlesAssumedOne`, `ib.fill.settlesOpen`, `ib.fill.unsettles`, `ib.pendingRows.booksNoKindSettles`, `ib.settingsNote` ("확정하지 않은 날"), `ib.undo.*` (blocked.books, blocked.ended, blocked.endsCycle, body, confirm, done, line, title), `ibErr.ib-cycle-end-blocked`, `ibErr.ib-settle-first`, `ibErr.ib-settle-has-later`, `ibErr.ib-settle-not-latest`, `ibErr.ib-undo-ends-cycle`: each says a day is (not yet) settled. The parts of `ib.pendingRows.settledByHand` and `ib.pendingRows.settlesOpen` that say "이 날이 확정" also stay (only their fill-confirm phrase changed). Telegram: the `ib-assumed-*` days lines (62, 66, 70, 74, 78, 82, 97, 107, 113, 114, 117, 121, 154 of `i18n-ib-assumed.ts`: "확정을 기다리는 날", "…기록해서 확정하세요", "이 날들을 확정하세요"), `i18n-ib-take-profit.ts` (two "{date}은(는) 이미 확정되어": the day is settled), `i18n-ib.ts` skipped-order texts (98, 102, 106: "가정하고 있는 날을 확정하면 다음 사이클이 시작": settle a day).
  - **Booked: 반영 kept where it means "counted / taken into account / applied"**: `ib.assumed.bookNothingConfirm`, `ib.assumed.notCountedYet`, `ib.assumed.notCountedYetEarly` (assumed fills not counted); `ib.blocked.splitMerge`, `ib.splitMerge.apartConfirm`, `ib.splitMerge.text`, `ib.splitMerge.title`, Telegram `ib-split-merge-ask`, `ib-skipped-split-merge` and `i18n.ts` line 267 (a split counted twice); `ib.cash.hint`, `vr.depositHint` (applies from a cycle); `ib.cycleEnd.why.saleBeforeClose`, `ib.cycleEnd.why.waitClose`, Telegram `ib-cycle-end-why-wait-close` and `ib-cycle-end-why-sale-before-close` (an assumed fill counted; a close being in); `ib.fill.earlyLost`, `ib.fill.settlesAssumed*`, `ib.fill.settlesEarly`, `ib.fill.settlesOpen` ("종가가 반영된 뒤"), `ib.fill.takeProfitOtherOrderDay` ("그날이 반영될 때": the day counted); `ib.fillDateHint` (a fill takes effect in the next orders); `ib.laterSplitClosed` (a closed run does not take the split into account); `ib.ordersSentBefore` (tomorrow's assumption takes the order into account); `ib.pendingRows.booksNoKindSettles` (assumed fills no longer counted); `ib.summary.planBasis` (the position before today's fills are counted); `ibErr.ib-early-sale-lost`; Telegram `ib-orders-early-misfit` (`i18n-ib.ts` line 36: "맞지 않아 반영하지 않았습니다": not counted) and `capture-vision-timeout` ("아무것도 반영하지 않았습니다": nothing taken in).
  - **Reject: 거부 kept where it means "refuse"**: `captureErr.http-413` (HTTP 413 refusal), `settings.splits.refusal`, `settings.splits.refusalKeep`, `settings.splits.refusalKept`, Telegram `i18n-price-bars.ts` lines 43 and 47, `i18n-split-calendar.ts` lines 46, 50 and 65 (the split calendar refuses a read).
  - **Provider**: no remaining 시세 데이터 제공처 or 가격 제공자; the existing 가격 제공처 strings were unchanged.
  - **Holding: 보유 주식 kept in VR texts and shared ones**: Telegram `vr-side-sell-none` and `vr-no-ladder` (VR keeps its own "보유 주식").
  - **예약 (final review)**: no Korean string with 예약 meaning a scheduled order or a reservation exists in the two catalogs; every one meant a booked fill and became 기록 (table C).
- English changed for two keys: `simErr.market-data:http` "The price provider returned an error or could not be reached. Try again in a moment." and `simErr.market-data:no-data` "The price provider has no prices for this ticker and date range. Check the ticker spelling."

### A. Task 1 keys (the texts of spec items 1 to 11; Korean as in the spec)

| Key | Before (ko) | After (ko) |
| --- | --- | --- |
| web `ib.assumed.outcome.uncertain` | 불확실 (그날 저장된 가격 중 도달한 것이 없음) | 불확실 (저장된 가격으로는 주문이 살아 있는 동안 도달하지 않음) |
| web `ib.explain.assumed-uncertain` | {date}: {kind} {shares}주 @ {price} 주문: 그날 저장된 가격 중 도달한 것이 없어 미체결로 가정합니다. | {date}: {kind} {shares}주 @ {price} 주문: 저장된 가격으로는 주문이 살아 있는 동안 도달하지 않아 미체결로 가정합니다. |
| Telegram `ib-assumed-uncertain` |   불확실  {side} {type} {shares}주 @ {price} ({kind}): 그날 저장된 가격 중 이 가격에 도달한 것이 없습니다. 체결되었다면 익절 체결로 기록하세요. | 불확실  {side} {type} {shares}주 @ {price} ({kind}): 저장된 가격으로는 주문이 살아 있는 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요. |
| web `ib.assumed.flag.misfitSplit` (new) | - | 가정한 분할 때문에 장부가 0 아래로 내려가 이 날은 아무것도 가정하지 않습니다. 먼저 위에서 분할에 답한 뒤 이 날의 체결을 기록하세요. |
| web `ib.fill.settlesOpen` | 이 체결을 기록하면 {date} 날짜가 확정되어, 종가가 반영된 뒤에도 그날의 다른 주문은 가정하지 않습니다. 함께 기록하려면 종가가 반영될 때까지 기다린 뒤 확인 대기 탭에서 수정 후 기록을 사용하세요. (the web `ib.pendingRows.settlesOpen`, table B, is a different key) | 이 체결을 기록하면 {date} 날짜가 확정되어, 종가가 반영된 뒤에도 그날의 다른 주문은 가정하지 않습니다. 함께 기록하려면 그날 장이 끝난 뒤 확인 대기 탭에서 수정 후 기록을 사용하세요. |
| web `ib.corrManualCashOnly` (new) | - | {shares}주, 현금 {cash} |
| web `ib.corrManualNoShares` (new) | - | 보유 수량 없음 |
| Telegram `ib-split-answer-first` (new) | - | {name}  {ticker} — 기록하지 않았습니다: {date}의 {num}대 {den} 분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님. |
| Telegram `calendar-no-run` | 이 종목을 거래하는 런이 없습니다. | removed; `split-recorded-none` ("이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.") is used |
| Telegram `ib-assumed-older` | 그 이전 {n}일({from} ~ {to})도 체결 여부를 가정하고 있습니다. 런 페이지를 확인하세요. | 그 이전 {n}일({from} ~ {to})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요. |
| Telegram `ib-assumed-older-one` | 그 이전 1일({from})도 체결 여부를 가정하고 있습니다. 런 페이지를 확인하세요. | 그 이전 1일({from})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요. |
| web `ib.pendingRunLine` | 확정할 날 {n}일 | 확정을 기다리는 날 {n}일 |
| web `ib.pendingRunLineOne` | 확정할 날 1일 | 확정을 기다리는 날 1일 |
| Telegram `ib-status-assumed` | 런 페이지에서 확정할 날이 {n}일 있습니다. | 런 페이지에서 확정을 기다리는 날이 {n}일 있습니다. |
| Telegram `ib-status-assumed-one` | 런 페이지에서 확정할 날이 1일 있습니다. | 런 페이지에서 확정을 기다리는 날이 1일 있습니다. |
| Telegram `ib-paused-day`, `ib-paused-day-one` | …런 페이지에서 확정할 날이 {n}일 있습니다. / …확정할 날이 1일 있습니다. | …런 페이지에서 확정을 기다리는 날이 {n}일 있습니다. / …확정을 기다리는 날이 1일 있습니다. |
| web `ib.assumed.filledAsConfirm` | 이 날들의 가정한 체결을 지금 그대로 기록할까요? 불확실한 주문은 기록하지 않습니다. | 이 날들의 가정한 체결을 지금 그대로 기록할까요? 불확실한 주문은 기록하지 않습니다. 이 날들에 아직 대기 중인 스크린샷 체결은 그 뒤 이미 기록됨으로 표시되니 반려하세요. |
| web `upload.ibPossibleDuplicates` | 중복일 수 있다고 표시한 체결: {count}건. 확인하기 전에 비교해 보세요. | 중복일 수 있다고 표시한 체결: {count}건. 확인하기 전에 비교해 보세요. 주문을 보내지 않은 날에는 그쪽의 기록된 체결이 모두 비교 대상입니다. |
| Telegram `ib-capture-possible-dup` | {n}건은 중복일 수 있어 표시해 두었습니다 — 확정하기 전에 확인하세요. | (the added sentence is Task 1's; the term change is in table B) |
| web `ib.takeProfitTypeHint` | 일반은 지정가 주문, LOC는 종가 지정가 주문입니다. | 일반은 프리마켓부터 애프터마켓까지 유효한 지정가 주문이고, LOC는 종가에만 체결되는 종가 지정가 주문입니다. |

The Telegram `ib-assumed-older*`, `ib-status-assumed*` and `ib-paused-day*` rows were then not touched by Task 2.

### B. Task 2 keys (the term sweep: 59 keys, then 2 for 거절; "before" is the text after Task 1, "after" the final one)

| File | Key | Before (ko) | After (ko) | Rule |
| --- | --- | --- | --- | --- |
| `apps/web/src/i18n/ko.json` | `ib.confirmAll.heldRow` | {fill}: 같은 날의 {other}이(가) 거부되어 기록되지 않았습니다 (하루의 체결은 한꺼번에 기록됩니다). | {fill}: 같은 날의 {other}이(가) 반려되어 기록되지 않았습니다 (하루의 체결은 한꺼번에 기록됩니다). | reject a fill: 거부 → 반려 |
| `apps/web/src/i18n/ko.json` | `ib.pendingLabelHint.already-booked` | 이 체결이 맞는 주문에는 이미 기록된 체결이 있습니다. 반려하세요. 그 주문이 실제로 두 번 체결된 경우에만 확정하세요. | 이 체결이 맞는 주문에는 이미 기록된 체결이 있습니다. 반려하세요. 그 주문이 실제로 두 번 체결된 경우에만 확인하세요. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingPage.empty` | 대기 중인 것이 없습니다: 체결 여부를 가정하고 있는 날도, 확정할 스크린샷 체결도 없습니다. | 대기 중인 것이 없습니다: 체결 여부를 가정하고 있는 날도, 확인할 스크린샷 체결도 없습니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.confirmAll` | 예상대로인 체결 모두 확정 | 예상대로인 체결 모두 확인 | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.notInConfirmAll` | "예상대로인 체결 모두 확정"으로는 기록되지 않습니다. 직접 확정하거나 반려하세요. | "예상대로인 체결 모두 확인"으로는 기록되지 않습니다. 직접 확인하거나 반려하세요. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.notInConfirmAllKind` | "예상대로인 체결 모두 확정"으로는 기록되지 않습니다. 해당 주문을 맞춰진 주문과 다르게 바꾸었습니다. | "예상대로인 체결 모두 확인"으로는 기록되지 않습니다. 해당 주문을 맞춰진 주문과 다르게 바꾸었습니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.oneByOne` | 확정은 하나씩 따로 기록되며, 그때마다 바뀐 주문이 전송될 수 있습니다. 이 날의 체결을 함께 기록하려면 "예상대로인 체결 모두 확정"을 사용하세요. | 확인은 하나씩 따로 기록되며, 그때마다 바뀐 주문이 전송될 수 있습니다. 이 날의 체결을 함께 기록하려면 "예상대로인 체결 모두 확인"을 사용하세요. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.possibleDuplicate` | {price}에 체결된 항목(기록됨, 대기 중 또는 거부됨)과 중복 가능 | {price}에 체결된 항목(기록됨, 대기 중 또는 반려됨)과 중복 가능 | reject a fill: 거부 → 반려 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.replaces` | 스크린샷 체결을 확정하면 이 날의 가정이 대체됩니다. | 스크린샷 체결을 확인하면 이 날의 가정이 대체됩니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.settledByHand` | "예상대로인 체결 모두 확정"으로는 기록되지 않습니다. 이 날은 "수정 후 기록"으로 확정했습니다. 빠뜨린 체결이라면 직접 확정하세요. | "예상대로인 체결 모두 확인"으로는 기록되지 않습니다. 이 날은 "수정 후 기록"으로 확정했습니다. 빠뜨린 체결이라면 직접 확인하세요. | confirm a fill: 확정 → 확인 (the day settled by hand keeps 확정) |
| `apps/web/src/i18n/ko.json` | `ib.pendingRows.settlesOpen` | 여기서 체결을 확정하면 종가가 나오기 전에 이 날이 확정되어, 이 날의 다른 주문은 더 이상 가정되지 않습니다. 익절 주문에 맞춘 체결은 그렇지 않습니다. | 여기서 체결을 확인하면 종가가 나오기 전에 이 날이 확정되어, 이 날의 다른 주문은 더 이상 가정되지 않습니다. 익절 주문에 맞춘 체결은 그렇지 않습니다. | confirm a fill: 확정 → 확인 (the day settles keeps 확정) |
| `apps/web/src/i18n/ko.json` | `ib.waiting.banner` | 스크린샷 체결 {n}건이 확정을 기다리고 있습니다. | 스크린샷 체결 {n}건이 확인을 기다리고 있습니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ib.waiting.bannerOne` | 스크린샷 체결 1건이 확정을 기다리고 있습니다. | 스크린샷 체결 1건이 확인을 기다리고 있습니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ibErr.ib-confirm-day-held` | 기록되지 않음: 같은 날의 다른 체결이 거부되었습니다. | 기록되지 않음: 같은 날의 다른 체결이 반려되었습니다. | reject a fill: 거부 → 반려 |
| `apps/web/src/i18n/ko.json` | `ibErr.ib-not-pending` | 그 스크린샷 체결은 이미 확정되었거나 반려되었습니다. | 그 스크린샷 체결은 이미 확인되었거나 반려되었습니다. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `ibErr.ib-pending-changed` | 이 체결은 더 이상 페이지에 표시된 내용과 같지 않습니다. 목록을 다시 읽었으니, 살펴본 뒤에 확정하세요. | 이 체결은 더 이상 페이지에 표시된 내용과 같지 않습니다. 목록을 다시 읽었으니, 살펴본 뒤에 확인하세요. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `manualSubmitted` | 추가되었습니다 — 확인 후 반영됩니다 | 추가되었습니다 — 확인 후 기록됩니다 | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `pendingConfirmed` | 반영됨 | 기록됨 | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `recalcDone.adjusted` | 현금 잔고가 {delta}만큼 어긋나 조정을 장부에 반영했습니다. 시드한 런에서는 정상이며, 이전 버전에서 풀을 편집한 런에서는 한 번 발생할 수 있습니다. | 현금 잔고가 {delta}만큼 어긋나 조정을 장부에 기록했습니다. 시드한 런에서는 정상이며, 이전 버전에서 풀을 편집한 런에서는 한 번 발생할 수 있습니다. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `upload.bookedEarlier` | 이 이미지의 체결은 이전에 이미 확정되었습니다 — 아래 항목은 중복일 수 있으니 확인 후 확정하세요. | 이 이미지의 체결은 이전에 이미 확인되었습니다 — 아래 항목은 중복일 수 있으니 살펴본 뒤 확인하세요. | confirm a fill: 확정 → 확인 |
| `apps/web/src/i18n/ko.json` | `upload.ibDropped` | {count}건은 이 런에 이미 반영되었거나 대기 중이거나 반려된 체결이라 다시 추가하지 않았습니다. | {count}건은 이 런에 이미 기록되었거나 대기 중이거나 반려된 체결이라 다시 추가하지 않았습니다. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `upload.vrDropped` | {count}건은 이 런에 이미 반영되었거나 대기 중이거나 반려된 체결이라 다시 추가하지 않았습니다. | {count}건은 이 런에 이미 기록되었거나 대기 중이거나 반려된 체결이라 다시 추가하지 않았습니다. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `visionReviewEmpty` | 검토용으로 보관한 스크린샷이 아직 없습니다. 수정한 체결을 확인하거나 체결을 거부할 때 보관 여부를 묻습니다. | 검토용으로 보관한 스크린샷이 아직 없습니다. 수정한 체결을 확인하거나 체결을 반려할 때 보관 여부를 묻습니다. | reject a fill: 거부 → 반려 |
| `apps/web/src/i18n/ko.json` | `visionReviewIntro` | 검토용으로 보관한 스크린샷입니다. 체결마다 Vision이 읽은 값과 실제 반영한 값을 보여 주며, 바뀐 항목은 강조됩니다. | 검토용으로 보관한 스크린샷입니다. 체결마다 Vision이 읽은 값과 실제 기록한 값을 보여 주며, 바뀐 항목은 강조됩니다. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `vr.confirmAllBooked` | 반영됨: {n}건. | 기록됨: {n}건. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `vr.confirmAllMaybeBooked` | 실패하기 전에 일부 체결이 반영되었을 수 있습니다. 아래 목록을 확인하세요. | 실패하기 전에 일부 체결이 기록되었을 수 있습니다. 아래 목록을 확인하세요. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `vr.confirmAllRefusedHead` | 반영되지 않음: {n}건. | 기록되지 않음: {n}건. | fill booked: 반영 → 기록 |
| `apps/web/src/i18n/ko.json` | `vr.pendingPossibleDuplicate` | {price}에 체결된 항목(기록됨, 대기 중 또는 거부됨)과 중복 가능 | {price}에 체결된 항목(기록됨, 대기 중 또는 반려됨)과 중복 가능 | reject a fill: 거부 → 반려 |
| `apps/web/src/i18n/ko.json` | `ib.sim.err.marketData` | 가격 제공자에 연결할 수 없습니다. 다시 시도하세요. | 가격 제공처에 연결할 수 없습니다. 다시 시도하세요. | price provider |
| `apps/web/src/i18n/ko.json` | `ib.sim.err.no-candles` | 가격 제공자에게 이 종목의 장중 캔들이 없습니다. | 가격 제공처에 이 종목의 장중 캔들이 없습니다. | price provider (에게 → 에) |
| `apps/web/src/i18n/ko.json` | `ib.sim.err.not-enough-bars` | 가격 제공자에게 이 기간의 일별 가격이 없습니다. | 가격 제공처에 이 기간의 일별 가격이 없습니다. | price provider (에게 → 에) |
| `apps/web/src/i18n/ko.json` | `ib.sim.err.unknown-symbol` | 가격 제공자가 이 종목 코드를 알지 못합니다. | 가격 제공처가 이 종목 코드를 알지 못합니다. | price provider |
| `apps/web/src/i18n/ko.json` | `simErr.market-data:http` | 시세 데이터 제공처가 오류를 반환했거나 연결할 수 없습니다. 잠시 후 다시 시도하세요. | 가격 제공처가 오류를 반환했거나 연결할 수 없습니다. 잠시 후 다시 시도하세요. | price provider |
| `apps/web/src/i18n/ko.json` | `simErr.market-data:no-data` | 시세 데이터 제공처에 이 티커와 기간의 가격이 없습니다. 티커 철자를 확인하세요. | 가격 제공처에 이 티커와 기간의 가격이 없습니다. 티커 철자를 확인하세요. | price provider |
| `apps/web/src/i18n/ko.json` | `ib.splitAssumed.textFlat` | 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다. | 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 수량이 없습니다. | IB holding: 보유 주식 → 보유 수량 |
| `apps/web/src/i18n/ko.json` | `ib.splitAssumed.textOwnerFlat` | {date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다. | {date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 수량이 없습니다. | IB holding |
| `apps/web/src/i18n/ko.json` | `ib.cycleEnd.why.rowsWaiting` | {date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 확인 대기 탭에서 확인하거나 거절하세요 | …먼저 확인 대기 탭에서 확인하거나 반려하세요 | reject a fill: 거절 → 반려 |
| `packages/telegram/src/i18n-ib-capture.ts` | `ib-capture-waiting` | IB 런 #{id} {ticker}: 체결 {n}건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확정하세요. | IB 런 #{id} {ticker}: 체결 {n}건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확인하세요. | confirm a fill: 확정 → 확인 |
| `packages/telegram/src/i18n-ib-capture.ts` | `ib-capture-dropped` | 이미 기록되었거나 확인 대기 중이거나 거부된 체결 {n}건은 제외했습니다. | 이미 기록되었거나 확인 대기 중이거나 반려된 체결 {n}건은 제외했습니다. | reject a fill: 거부 → 반려 |
| `packages/telegram/src/i18n-ib-capture.ts` | `ib-capture-possible-dup` | {n}건은 중복일 수 있어 표시해 두었습니다 — 확정하기 전에 확인하세요. 주문을 보내지 않은 날에는 그쪽의 기록된 체결이 모두 비교 대상입니다. | {n}건은 중복일 수 있어 표시해 두었습니다 — 확인하기 전에 살펴보세요. 주문을 보내지 않은 날에는 그쪽의 기록된 체결이 모두 비교 대상입니다. | confirm a fill: 확정 → 확인 |
| `packages/telegram/src/i18n-ib-capture.ts` | `ib-capture-none` | IB 런 #{id} {ticker}: 새로 확인할 체결이 없습니다. 이 스크린샷의 체결 {n}건은 이미 기록되었거나 확인 대기 중이거나 거부되었습니다. | …이미 기록되었거나 확인 대기 중이거나 반려되었습니다. | reject a fill: 거부 → 반려 |
| `packages/telegram/src/i18n-split-holds.ts` | `confirm-err-split-held` | 이 런은 주식 분할 때문에 보류 중입니다. 먼저 분할 질문에 답한 뒤(텔레그램 또는 런 페이지) 이 체결을 확정하세요. | …이 체결을 확인하세요. | confirm a fill: 확정 → 확인 |
| `packages/telegram/src/i18n-ib.ts` | `ib-books-flat` | 현금: {cash}  보유 주식 없음 | 현금: {cash}  보유 수량 없음 | IB holding |
| `packages/telegram/src/i18n-ib.ts` | `ib-assumed-split-flat` | 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다. | …보유 수량이 없습니다. | IB holding |
| `packages/telegram/src/i18n-ib.ts` | `ib-assumed-split-owner-flat` | {date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다. 보유 주식은 없습니다. | …보유 수량이 없습니다. | IB holding |
| `packages/telegram/src/i18n-ib-assumed.ts` | `ib-cycle-end-why-rows-waiting` | {date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 런 페이지에서 확인하거나 거절하세요 | …먼저 런 페이지에서 확인하거나 반려하세요 | reject a fill: 거절 → 반려 |
| `packages/telegram/src/i18n.ts` | `rejected-line` | 거부됨 — 체결이 폐기되었습니다. | 반려됨 — 체결이 폐기되었습니다. | reject a fill |
| `packages/telegram/src/i18n.ts` | `capture-booked-earlier` | ℹ️ 이 이미지의 체결은 이전에 이미 확정되었습니다 — 아래 항목은 중복일 수 있으니 확인 후 확정하세요. | ℹ️ 이 이미지의 체결은 이전에 이미 확인되었습니다 — 아래 항목은 중복일 수 있으니 살펴본 뒤 확인하세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `capture-date-substituted` | …날짜를 확인한 뒤 이 체결을 확정하세요. | …날짜를 확인한 뒤 이 체결을 확인하세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `capture-date-after-today` | …날짜를 수정한 뒤 이 체결을 확정하세요. | …날짜를 수정한 뒤 이 체결을 확인하세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `capture-needs-bucket` | …버킷을 선택한 뒤 이 체결을 확정하세요. | …버킷을 선택한 뒤 이 체결을 확인하세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `capture-buys-several` | …버킷을 골라 확정하세요: 자동 선택은 같은 날 매수한 버킷에 합치며, … | …버킷을 골라 확인하세요: … | confirm a fill |
| `packages/telegram/src/i18n.ts` | `vr-capture-waiting` | VR 런 #{id} {ticker}: 체결 {n}건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확정하세요. | …'확인 대기' 탭에서 확인하세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `vr-capture-dropped` | 이미 기록되었거나 확인 대기 중이거나 거부된 체결 {n}건은 제외했습니다. | …반려된 체결 {n}건은 제외했습니다. | reject a fill |
| `packages/telegram/src/i18n.ts` | `vr-capture-possible-dup` | {n}건은 중복일 수 있어 표시해 두었습니다 — 확정하기 전에 확인하세요. | {n}건은 중복일 수 있어 표시해 두었습니다 — 확인하기 전에 살펴보세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `vr-capture-none` | …이미 기록되었거나 확인 대기 중이거나 거부되었습니다. | …이미 기록되었거나 확인 대기 중이거나 반려되었습니다. | reject a fill |
| `packages/telegram/src/i18n.ts` | `confirm-err-ticker-mismatch` | 티커가 런과 일치하지 않습니다 — 'No'를 눌러 이 체결을 거부하고 다시 캡처하세요. | …이 체결을 반려하고 다시 캡처하세요. | reject a fill |
| `packages/telegram/src/i18n.ts` | `confirm-err-already-handled` | 이미 처리되었습니다 — 이 체결은 이미 확정되었거나 거부되었습니다. | 이미 처리되었습니다 — 이 체결은 이미 확인되었거나 반려되었습니다. | confirm and reject |
| `packages/telegram/src/i18n.ts` | `confirm-err-no-empty-bucket` | 이 런에 빈 버킷이 없습니다 — 확정하기 전에 버킷을 비우세요. | 이 런에 빈 버킷이 없습니다 — 확인하기 전에 버킷을 비우세요. | confirm a fill |
| `packages/telegram/src/i18n.ts` | `confirm-err-unknown` | 이 체결을 확정할 수 없습니다 ({code}). | 이 체결을 확인할 수 없습니다 ({code}). | confirm a fill |
| `packages/telegram/src/i18n.ts` | `vr-cycle-held` | …대기 중인 체결을 확정하거나 거부하세요. … | …대기 중인 체결을 확인하거나 반려하세요. … | confirm and reject |

(Where a cell shows "…", only the quoted part differs; the full strings are in `git show 59647d7 134c8e7`.) Total changed keys in Task 2: 61.

### C. The final review's keys (the owner's decisions below)

Owner's decisions at the final review (2026-12-11, binding):
1. `ib.assumed.filledAsConfirm` (web en and ko) is reworded: en "…Screenshot fills of these days that match a fill booked here will then show as "already booked": reject those."; ko "…이 날들에 대기 중인 스크린샷 중 여기서 기록한 체결과 동일한 것은 "이미 기록됨"으로 표시되니 그것들은 반려하세요."
2. In the Korean of `ib.assumed.outcome.uncertain`, `ib.explain.assumed-uncertain` and Telegram `ib-assumed-uncertain`, "주문이 살아 있는 동안" becomes "주문이 유효한 동안".
3. 예약 meaning a booked fill becomes 기록 (booked = 기록), with natural grammar (예약했습니다 → 기록했습니다, 예약된 → 기록된, 예약되지 않았습니다 → 기록되지 않았습니다): 7 web `upload.*` keys and 9 Telegram keys (16 in all).
4. "The order is final" in Korean is "주문 내용이 최종 확정되었습니다", the owner's exception to 확정 being reserved for settling a day: `ib.fetchRef.final`, `ib.fetchRef.stored`, `ib.fetchRef.storedLogged`, `ib.fetchRef.storedSent` and Telegram `ib-skipped-provisional` ("그 주문 내용은 최종 확정되지 않았고").

| File | Key | Before (ko) | After (ko) |
| --- | --- | --- | --- |
| `apps/web/src/i18n/ko.json` | `ib.assumed.filledAsConfirm` | 이 날들의 가정한 체결을 지금 그대로 기록할까요? 불확실한 주문은 기록하지 않습니다. 이 날들에 아직 대기 중인 스크린샷 체결은 그 뒤 이미 기록됨으로 표시되니 반려하세요. | 이 날들의 가정한 체결을 지금 그대로 기록할까요? 불확실한 주문은 기록하지 않습니다. 이 날들에 대기 중인 스크린샷 중 여기서 기록한 체결과 동일한 것은 "이미 기록됨"으로 표시되니 그것들은 반려하세요. |
| `apps/web/src/i18n/ko.json` | `ib.assumed.outcome.uncertain` | 불확실 (저장된 가격으로는 주문이 살아 있는 동안 도달하지 않음) | 불확실 (저장된 가격으로는 주문이 유효한 동안 도달하지 않음) |
| `apps/web/src/i18n/ko.json` | `ib.explain.assumed-uncertain` | {date}: {kind} {shares}주 @ {price} 주문: 저장된 가격으로는 주문이 살아 있는 동안 도달하지 않아 미체결로 가정합니다. | {date}: {kind} {shares}주 @ {price} 주문: 저장된 가격으로는 주문이 유효한 동안 도달하지 않아 미체결로 가정합니다. |
| `apps/web/src/i18n/ko.json` | `ib.fetchRef.final` | 주문은 이미 확정되었습니다. 그사이 기준 가격이 저장되었습니다. | 주문 내용이 이미 최종 확정되었습니다. 그사이 기준 가격이 저장되었습니다. |
| `apps/web/src/i18n/ko.json` | `ib.fetchRef.stored` | 프리마켓 가격을 저장했습니다. 주문이 확정되었습니다. | 프리마켓 가격을 저장했습니다. 주문 내용이 최종 확정되었습니다. |
| `apps/web/src/i18n/ko.json` | `ib.fetchRef.storedLogged` | 프리마켓 가격을 저장했습니다. 주문이 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다. | 프리마켓 가격을 저장했습니다. 주문 내용이 최종 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다. |
| `apps/web/src/i18n/ko.json` | `ib.fetchRef.storedSent` | 프리마켓 가격을 저장했습니다. 주문이 확정되어 이전 주문을 대체하는 주문으로 텔레그램에 보냈습니다. | 프리마켓 가격을 저장했습니다. 주문 내용이 최종 확정되어 이전 주문을 대체하는 주문으로 텔레그램에 보냈습니다. |
| `apps/web/src/i18n/ko.json` | `upload.badExtractEmpty` | 이 이미지에서 체결을 찾지 못했습니다. 체결 내역 화면인지 확인하거나 체결을 직접 예약하세요. | 이 이미지에서 체결을 찾지 못했습니다. 체결 내역 화면인지 확인하거나 체결을 직접 기록하세요. |
| `apps/web/src/i18n/ko.json` | `upload.conflict` | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 예약된 체결 #{id} 가격 ${dupPrice}. 수정 제안은 '확인 대기'에서 처리하세요. | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 수정 제안은 '확인 대기'에서 처리하세요. |
| `apps/web/src/i18n/ko.json` | `upload.conflictDismissed` | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 예약된 체결 #{id} 가격 ${dupPrice}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. |
| `apps/web/src/i18n/ko.json` | `upload.conflictGone` | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 예약된 체결 #{id}이(가) 더 이상 없습니다. 수정할 항목이 없습니다. | {date} {ticker} {side} {shares}주 — 읽은 가격 ${extracted}, 기록된 체결 #{id}이(가) 더 이상 없습니다. 수정할 항목이 없습니다. |
| `apps/web/src/i18n/ko.json` | `upload.conflictsHead` | 충돌 — 아래 체결은 예약되지 않았습니다: | 충돌 — 아래 체결은 기록되지 않았습니다: |
| `apps/web/src/i18n/ko.json` | `upload.duplicate` | 이미 업로드한 이미지입니다 — 모든 체결이 이미 예약되었거나 대기 중이거나, 수정 제안이 '확인 대기'에 있습니다. | 이미 업로드한 이미지입니다 — 모든 체결이 이미 기록되었거나 대기 중이거나, 수정 제안이 '확인 대기'에 있습니다. |
| `apps/web/src/i18n/ko.json` | `upload.visionTimeout` | 비전 응답이 너무 오래 걸려 아무것도 예약되지 않았습니다. 파일을 다시 업로드하세요. | 비전 응답이 너무 오래 걸려 아무것도 기록되지 않았습니다. 파일을 다시 업로드하세요. |
| `packages/telegram/src/i18n.ts` | `capture-booked` | {ticker} {side} {shares}주 @ ${price} ({date}) 예약 — 확인하시겠습니까? | {ticker} {side} {shares}주 @ ${price} ({date}) 기록 — 확인하시겠습니까? |
| `packages/telegram/src/i18n.ts` | `booked` | {ticker} {side} {shares}주 @ ${price} ({date})을(를) 버킷 {bucket}에 예약했습니다 | {ticker} {side} {shares}주 @ ${price} ({date})을(를) 버킷 {bucket}에 기록했습니다 |
| `packages/telegram/src/i18n.ts` | `booked-no-bucket` | {ticker} {side} {shares}주 @ ${price} ({date})을(를) 예약했습니다 | {ticker} {side} {shares}주 @ ${price} ({date})을(를) 기록했습니다 |
| `packages/telegram/src/i18n.ts` | `duplicate-capture` | 중복 스냅샷 — 모든 체결이 이미 예약되었거나 대기 중이거나, 수정 제안이 '확인 대기'에 있습니다. | 중복 스냅샷 — 모든 체결이 이미 기록되었거나 대기 중이거나, 수정 제안이 '확인 대기'에 있습니다. |
| `packages/telegram/src/i18n.ts` | `capture-conflicts-head` | 충돌 — 아래 체결은 예약되지 않았습니다: | 충돌 — 아래 체결은 기록되지 않았습니다: |
| `packages/telegram/src/i18n.ts` | `capture-conflict` | ⚠️ 충돌: {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 예약된 체결 #{id} 가격 ${dupPrice}. 수정 제안은 '확인 대기'에서 처리하세요. | ⚠️ 충돌: {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 수정 제안은 '확인 대기'에서 처리하세요. |
| `packages/telegram/src/i18n.ts` | `capture-conflict-dismissed` | ℹ️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 예약된 체결 #{id} 가격 ${dupPrice}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. | ℹ️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id} 가격 ${dupPrice}. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다. |
| `packages/telegram/src/i18n.ts` | `capture-conflict-gone` | ⚠️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 예약된 체결 #{id}이(가) 더 이상 없습니다. 수정할 항목이 없습니다. | ⚠️ {date} {ticker} {side} {shares}주 — 추출 가격 ${extracted}, 기록된 체결 #{id}이(가) 더 이상 없습니다. 수정할 항목이 없습니다. |
| `packages/telegram/src/i18n.ts` | `capture-bad-extract-empty` | 이 이미지에서 체결을 찾지 못했습니다. 체결 내역 화면인지 확인하거나 체결을 직접 예약하세요. | 이 이미지에서 체결을 찾지 못했습니다. 체결 내역 화면인지 확인하거나 체결을 직접 기록하세요. |
| `packages/telegram/src/i18n-ib.ts` | `ib-skipped-provisional` | 이 날의 임시 주문을 앞서 보냈습니다. 그 주문은 확정되지 않았고 체결된 것으로 가정하지도 않습니다. 증권사에서 취소하세요. | 이 날의 임시 주문을 앞서 보냈습니다. 그 주문 내용은 최종 확정되지 않았고 체결된 것으로 가정하지도 않습니다. 증권사에서 취소하세요. |
| `packages/telegram/src/i18n-ib-assumed.ts` | `ib-assumed-uncertain` |   불확실  {side} {type} {shares}주 @ {price} ({kind}): 저장된 가격으로는 주문이 살아 있는 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요. |   불확실  {side} {type} {shares}주 @ {price} ({kind}): 저장된 가격으로는 주문이 유효한 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요. |

No 예약 remains in either catalog (checked with `grep -rn 예약 apps packages scripts`).

## 3. Keys added from G2 to G11c (not yet in #224)

Computed by diffing the key sets of `packages/telegram/src/i18n*.ts` (the `'key': {` entries) and `apps/web/src/i18n/ko.json` (prefix `web:`) between `83c8643b` and each group commit
of main, in order. G5, G11c and G15 changed no key of those files in this range (G15's are already in #224). Keys only.

- **G2 `216bf95`** (43 added, 1 removed `web:ib.split.notApplied`): web: `ib.blocked.splitBooks`, `ib.blocked.splitJump`, `ib.blocked.splitMerge`, `ib.corrManualCash`, `ib.fetchRef.splitHeld`, `ib.hold.premarket`, `ib.hold.textPremarket`, `ib.manual.cash`, `ib.manual.cashHint`, `ib.split.answerManual` (since removed by G12), `ib.split.answerNone`, `ib.split.answerSplit`, `ib.split.replace`, `ib.split.replaceText`, `ib.split.replaceTitle`, `ib.splitAssumed.breaks`, `ib.splitAssumed.textEmptied`, `ib.splitAssumed.textOwnerEmptied`, `ib.splitMerge.apart`, `ib.splitMerge.apartConfirm`, `ib.splitMerge.merge`, `ib.splitMerge.mergeConfirm`, `ib.splitMerge.text`, `ib.splitMerge.title`, `ib.splitMismatch`, `ibErr.ib-none-not-hold`, `ibErr.ib-split-answer-first`, `ibErr.ib-split-ends-other-run`, `ibErr.ib-split-merge-conflict`, `ibErr.ib-split-near-recorded`, `ibErr.ib-split-no-pair`, `ibErr.ib-try-again`; Telegram: `ib-assumed-split-emptied`, `ib-assumed-split-owner-emptied`, `ib-split-ratio-mismatch`, `ib-split-head-premarket`, `ib-split-premarket`, `ib-split-sent-cancel`, `ib-split-fraction`, `ib-split-merged`, `ib-split-merge-ask`, `ib-skipped-split-merge`, `ib-skipped-split-books`
- **G3 `59ec1d4`** (6): Telegram: `split-recorded-head-replaced-plain`, `split-amended-head`, `split-amended-head-plain`, `split-amended-ib`, `split-recorded-older`, `split-recorded-none-affected`
- **G4 `dca38ed`** (6 added, 1 removed `calendar-gone-orders`): web: `ib.blocked.splitPending`, `settings.splits.state.run`; Telegram: `ib-skipped-retry`, `ib-skipped-held`, `ib-unsent-final`, `calendar-gone-sent`
- **G6 `3937b30`** (7): web: `ib.assumed.resultLogged`, `ib.blocked.unsettledClose`, `ib.fetchRef.storedLogged`, `ib.ordersUndelivered`, `ib.resendLogged`, `ib.settingsSavedLogged`; Telegram: `ib-skipped-unsettled-close`
- **G7 `d58d2b2`** (15): web: `ib.assumed.dialogHintNoClose`, `ib.assumed.flag.no-close-early`, `ib.assumed.mark.likely`, `ib.assumed.mark.unknown`, `ib.assumed.mark.unknownHighReached`, `ib.assumed.mark.unknownNoClose`, `ib.assumed.mark.unlikely`, `ib.assumed.mark.unlikelyNoPrice`, `ib.assumed.ordersHead`; Telegram: `ib-assumed-flag-no-close-early`, `ib-take-profit-misfit`, `ib-take-profit-withdrawn`, `ib-take-profit-withdrawn-day`, `ib-orders-early-misfit`, `ib-skipped-provisional`
- **G8 `8ce1e35`** (13): web: `ib.cycleEnd.changed`, `ib.cycleEnd.leaves`, `ib.cycleEnd.sameDay`, `ib.cycleEnd.why.rowsWaiting`, `ib.fill.takeProfitOtherOrderDay`, `ib.undo.blocked.books`, `ib.undo.blocked.endsCycle`, `ibErr.ib-end-morning-closed`, `ibErr.ib-split-before-fills`; Telegram: `ib-cycle-ends-changed`, `ib-cycle-ends-same-day`, `ib-cycle-ends-leaves`, `ib-cycle-end-why-rows-waiting`
- **G10 `403c92f`** (9): web: `ib.closedRecord`, `ib.closeFreezes`, `ib.laterSplitClosed`, `ibErr.ib-run-closed-after`; Telegram: `ib-closed-after`, `ib-paused-day`, `ib-paused-day-one`, `ib-status-paused`, `ib-status-held`
- **G9 `d1ffd5a`** (4): Telegram: `closes-missing-evening`, `closes-missing-morning`, `closes-gave-up`, `closes-gave-up-new`
- **G11a `38ec530`** (3 added, 1 removed `december-nudge`): Telegram: `december-nudge-missing`, `calendar-uncovered`, `ib-market-closed`
- **G11b `1ce0576`** (27): web: `settings.bars.state.failing`, `settings.decisions.contextLaggingRestarted`, `settings.splits.refusal`, `settings.splits.refusalAccept`, `settings.splits.refusalKeep`, `settings.splits.refusalKept`, `settings.splits.refusalLater`, `settings.splits.refusalStale`; Telegram: `bars-failing`, `bars-released`, `bars-calendar-refused`, `bars-calendar-kept`, `calendar-refusal-question`, `calendar-refusal-more`, `calendar-refusal-accept`, `calendar-refusal-keep`, `calendar-refusal-accepted`, `calendar-refusal-accepted-later`, `calendar-refusal-applied`, `calendar-refusal-kept`, `calendar-refusal-stale`, `calendar-refusal-stale-none`, `calendar-refusal-stale-newer`, `calendar-refusal-failed`, `calendar-refusal-ended`, `split-recorded-head-plain`, `split-recorded-runs-unknown`
- **G12 (this change)**: web: `ib.assumed.flag.misfitSplit`, `ib.corrManualCashOnly`, `ib.corrManualNoShares`; Telegram: `ib-split-answer-first`; removed `calendar-no-run` and web `ib.split.answerManual`. The texts G12 changed are in section 2.

## 4. Issue edits to make at merge

- **#168**: tick 168.2 ("The summary line for older days": `ib-assumed-older(-one)` now say "wait to be settled"). The rest stays open (168.4 to 168.10 move to the new UX issue).
- **#177**: tick 177.1 (Korean terms: confirm 확인, reject 반려, booked 기록, in IB and VR) and 177.6 ("Filled as assumed" names the waiting screenshot fills). 177.2 to 177.4 are already fixed: tick them. 177.5's wording is done (item 1); its exact form moves to the new UX issue. 177.7 to 177.10 move to the new UX issue.
- **#161**: tick the "waiting to be settled" part of (a) only; the button and split-notice Korean of (a) was not re-checked. Tick (b) (the Korean "price provider" term: 가격 제공처) and (h) (the Korean holding term for a run with no shares: 보유 수량) — the letters are the spec's; match them to the issue's list when editing; (c) and (f) were already fixed. (i) moves to the new UX issue.
- **#185**: tick the duplicate reply (a day with no orders sent says every booked fill of the side counts, in the web upload line and the Telegram reply). The "kept" note moves to the new UX issue.
- **#142**: the take-profit type hint is done (`ib.takeProfitTypeHint`): tick it.
- **#224**: post one comment listing section 3 and the changed keys of section 2 (link this file).

## 5. The new issue: "IB Pending tab and assumed-fills page UX" (body to paste)

```
Behaviour and layout items found with G12 (the wording review) and left out of it by the owner's decision. From the G12 followups
(`docs/superpowers/followups/2026-12-11-wording-review-followups.md`).

- [ ] 174.1 (#174): after a "not expected" or partial fill is confirmed by hand, every other waiting fill of that day and side is marked a possible duplicate and "Confirm all" books none of them.
- [ ] 174.2 (#174): on a day whose close is not stored yet every booked fill is loose, so a midday take-profit fill marks that day's other sells until the close is stored.
- [ ] 174.3 (#174): two equal fills with no order price confirmed one at a time: the second shows as a possible duplicate.
- [ ] 174.4 (#174): a fill with no order price meant for an unfilled order of the same side and shares reads "already booked" once the filled order is booked.
- [ ] 174.5 (#174): after the owner edits a fill's date onto another fill's with the same order price, one of the two is marked. (Also the owner's open question in #174: a later screenshot fill after "Edit and book" left an order out.)
- [ ] 200.8 (#200): a later entry that contradicts an early sale of a not-yet-counted day is accepted and the sale stops counting, with no word at the write.
- [ ] 200.10 (#200): a booked fill's place (before, at, after the close) is shown nowhere but in the fill dialog's box.
- [ ] 200.13 (#200): the log check of a `provisional` row logged before 07:30 reads as changed once a reading stored the candle as the reference.
- [ ] 168.4 (#168): the same price is rounded three ways on the web (explanation steps, day head and outcome, log line).
- [ ] 168.5 (#168): the fee field of "Edit and book" cannot be emptied; clearing it refills the automatic fee.
- [ ] 168.6 (#168): counts on one page differ (banner and tab, "Filled as assumed (N days)", the server's settle of unflagged older days).
- [ ] 168.7 (#168): `ibNotCountedYet` is rendered twice (orders panel and Pending panel) when the Pending tab is open.
- [ ] 168.8 (#168): the banner's "Open Pending" does not scroll or move focus.
- [ ] 168.9 (#168): the dialog swaps its form and confirm step inside one Modal; focus falls to the body on the step change.
- [ ] 168.10 (#168): `IbFillDto.orderPrice` is declared and never shown.
- [ ] 177.5 (#177): an uncertain order shown outside a listed assumed day: its exact form when no high is stored (G12 made the text true; the form is open).
- [ ] 177.7 (#177): "Go to pending" after an upload stays on `#/ib/pending`'s list; the dashboard's IB link lands there too.
- [ ] 177.8 (#177): sections for days outside the assumed days come after all assumed days, not in date order; "No day is running on assumed fills." shows above the rows while the list loads.
- [ ] 177.9 (#177): Edit / Confirm / Reject have the same accessible name on every row, and focus falls to the page when a decided row disappears.
- [ ] 177.10 (#177): the 9-column table inside a day section has not been looked at on a phone.
- [ ] #161 (i): the later-split remark of a log row is visible only after the row is opened.
- [ ] #185 "kept" note: the Pending tab does not say that a screenshot is kept (the question is simply not asked for a row of a kept screenshot).
```

## 6. Deferred minors and the owner's `README.md`

- Reviewer minors: `ib.assumed.mark.unlikelyNoPrice` ("no stored price of the day reached it") was checked and kept: it is shown only when no high reached the price and a high is stored, so it is true there.
- Known limit (final review): with two unanswered splits on a run, the `ib-split-answer-first` reply names the pressed split, while `splitBooksFault` may refuse because of the older one. Rare; naming the faulting split needs the refusal to carry it.
- `README.md` is the owner's document and was not edited. Lines quoting old texts:
  - line 262: `"uncertain" (no stored price of the day reached it)` — the app now says "the stored prices do not show it reached while the order was live".
  - line 679: `"No run is on this ticker."` (the split calendar's message) — now "No active or paused run trades it."
  - Checked and still true: line 247 (the possible-duplicate sentence matches the new one), line 290 ("uncertain: counted as not filled…"), the quotations of "Filled as assumed" and "Edit and book".

## 7. Verification (from the repo root, final tree)

- `bun test`: 9284 pass, 464 skip, 0 fail (9748 tests, 1035 files; includes `scripts/agentic-docs.test.ts`).
- `bun run typecheck`: clean (`tsc -b && tsc -p apps/web --noEmit && tsc -p scripts --noEmit`).
- `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: 9683 pass, 0 fail.
- `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: "e2e OK — 1700 assertions passed".
