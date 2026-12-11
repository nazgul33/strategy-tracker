# The wording review (G12) — Design

Owner's decisions, 2026-12-11. Fix group G12 of the IB issue triage: the texts that mislead. `main` is at 6afe707 (G1 to G11c and G15). The
triage never listed G12; its items were rebuilt from the followups and the issues (the research notes are not committed).

## Intent and why

Telegram and web texts written group by group left sentences that are untrue in some cases (an "uncertain" row that says no price reached it
when the day's high did), advice the app no longer needs ("wait for the close"), refusals worded as "That did not work", two wordings for one
fact, and a Korean vocabulary that drifted (one word for two meanings, two words for one meaning). G12 makes every one of these texts true and
consistent. It changes texts, and code only where one text cannot be true in every case.

## The owner's decisions (binding)

1. **Scope A: texts only.** The behaviour and layout items found with G12 move to a new group of their own ("IB Pending tab and assumed-fills
   page UX", filed as an issue when G12 ships): 174.1 to 174.5 (the possible-duplicate marks, with the owner's open question in #174), 200.10
   (a booked fill's place), 168.4 to 168.10, #177's layout items (177.7 to 177.10), 177.5's exact form, #161 (i) (the later-split remark in the
   collapsed log row), #185's "kept" note, 200.8 and 200.13.
2. **The Korean terms** (table below).
3. The English and Korean of every change are drafted here; #224 is brought up to date with every key added since G1 for the owner's Korean
   review.

## My calls (each with its cost if wrong)

- **C1: one text true in every case wherever that reads well; a small condition only where one text would be nonsense.** Conditions: a split
  answer with 0 shares and its cash (item 4), the refused "Split as assumed" press (item 5), `misfit` while a split blocks the books on the Pending
  tab (item 2), and `runsText` reading the shared key (item 6). *Cost if wrong:* some texts are a little longer than a per-case text would be.
- **C2: the Korean rule changes a word only where it carries the meaning in the table.** "반영" also means "taken into account" (종가가 반영된
  뒤); "거부" also means "refuse" (the split calendar's refusal, an HTTP 413); "확인" also means "check". Those stay. *Cost if wrong:* a reviewer
  disagreeing on one string's meaning.
- **C3: items already fixed are ticked, not rewritten:** 177.2, 177.3, 177.4, #161 (c) and (f).
- **C4: no migration, no data change; the server changes only where a text needs a value it does not pass today** (none in this design: every
  condition reads data the client already has, except item 5's handler, which already has the split).

## The Korean terms (owner's decision 2)

| Meaning | Term | Change |
| --- | --- | --- |
| Confirm a screenshot fill (a pending row) | 확인 | IB's "확정" for confirming fills becomes 확인 (for example `ib.pendingRows.confirmAll`, `ibErr.ib-not-pending`, Telegram `ib-capture-waiting`, `ib-capture-possible-dup`, `vr-capture-waiting`, `vr-capture-possible-dup`, `capture-booked-earlier` where it means confirm) |
| Settle an IB day | 확정 | kept; reserved for this meaning |
| Reject a pending fill | 반려 | "거부" meaning reject a fill becomes 반려 (`ib.confirmAll.heldRow`, `ib.pendingRows.possibleDuplicate`, `ibErr.ib-confirm-day-held`, `vr.pendingPossibleDuplicate`, Telegram `ib-capture-dropped`, `ib-capture-none`, `vr-capture-dropped`, `vr-capture-none`, `vr-cycle-held`, `rejected-line`, `confirm-err-ticker-mismatch`, `confirm-err-already-handled` where they mean reject); the calendar refusal and HTTP 413 keep "거부" |
| A fill booked (recorded in the books) | 기록 | "반영(됨)" meaning booked becomes 기록(됨) (`pendingConfirmed`, `manualSubmitted`, `vr.confirmAllBooked`, `vr.confirmAllMaybeBooked`, `vr.confirmAllRefusedHead`, `upload.ibDropped`, `upload.vrDropped` where they mean booked); "반영" meaning "taken into account" stays |
| The price provider | 가격 제공처 | "시세 데이터 제공처" (`simErr.market-data:http`, `simErr.market-data:no-data`) and "가격 제공자" (`ib.sim.err.marketData`, `ib.sim.err.no-candles`, `ib.sim.err.not-enough-bars`, `ib.sim.err.unknown-symbol`) become 가격 제공처; the English of the two `simErr.market-data:*` keys becomes "the price provider" |
| The holding (IB) | 보유 수량 | `ib.splitAssumed.textFlat`, `ib.splitAssumed.textOwnerFlat` and Telegram `ib-assumed-split-flat`, `ib-assumed-split-owner-flat` ("보유 주식은 없습니다") and `ib-books-flat` ("보유 주식 없음") use 보유 수량 (VR keeps its own "보유 주식") |

Amended in the build (owner, final review): 예약 meaning a booked fill is also 기록 (예약했습니다 → 기록했습니다, 예약된 → 기록된); and "the order is final" in Korean is "주문 내용이 최종 확정되었습니다", the owner's exception to 확정 being reserved for settling a day (`ib.fetchRef.final`, `ib.fetchRef.stored*`, Telegram `ib-skipped-provisional`).

The builder reads every Korean string containing 확정, 거부 or 반영 in `apps/web/src/i18n/ko.json` and `packages/telegram/src/i18n*.ts` and
changes it only when its meaning is the table's; the list of changed keys goes into the followups for the owner's review (#224).

## The texts

English first, Korean below each. `{…}` placeholders unchanged unless stated.

### 1. "uncertain" is untrue for a row whose high reached the price (and for a day with no stored high: 177.5)

- `ib.assumed.outcome.uncertain` (web): "uncertain (not reached while the order was live, as far as the stored prices show)" /
  "불확실 (저장된 가격으로는 주문이 살아 있는 동안 도달하지 않음)".
- `ib.explain.assumed-uncertain` (web): "{date}: {kind} {shares} @ {price}: the stored prices do not show it reached while the order was live;
  assumed not filled." / "{date}: {kind} {shares}주 @ {price} 주문: 저장된 가격으로는 주문이 살아 있는 동안 도달하지 않아 미체결로 가정합니다."
- `ib-assumed-uncertain` (Telegram): "  uncertain   {side} {type} {shares} @ {price} ({kind}): the stored prices do not show it reached while the
  order was live. If it filled, book it as a take-profit fill." / "  불확실  {side} {type} {shares}주 @ {price} ({kind}): 저장된 가격으로는 주문이
  살아 있는 동안 이 가격에 도달하지 않았습니다. 체결되었다면 익절 체결로 기록하세요."
- No code (C1). The tests that pin the old texts change with them.
- Amended in the build (owner, final review): in the Korean of the three texts, "주문이 살아 있는 동안" is "주문이 유효한 동안".

### 2. `misfit` while an assumed split blocks the books (164.4 note)

- New web key `ib.assumed.flag.misfitSplit`: "An assumed split leaves the books below zero, so nothing is assumed for this day. Answer the split
  above first, then book this day's fills." / "가정한 분할 때문에 장부가 0 아래로 내려가 이 날은 아무것도 가정하지 않습니다. 먼저 위에서 분할에
  답한 뒤 이 날의 체결을 기록하세요."
- Code: `IbPendingPanel` shows it instead of `ib.assumed.flag.misfit` when `day.flag === 'misfit'` and `detail.plan.blocked === 'split-books'`.
  The other places that show the flag keep the general text.

### 3. `ib.fill.settlesOpen` advises waiting for the close

- "Booking this settles {date}: nothing will be assumed for that day's other orders once its close is in. To book them together, use Edit and
  book on the Pending tab once the day has ended." / "이 체결을 기록하면 {date} 날짜가 확정되어, 종가가 반영된 뒤에도 그날의 다른 주문은 가정하지
  않습니다. 함께 기록하려면 그날 장이 끝난 뒤 확인 대기 탭에서 수정 후 기록을 사용하세요."
- No code.

### 4. A split answer's cash, and a 0-share answer

- `splitAnswerText` (the split dialog's replace step) uses `ib.corrManualCash` when the answer has cash, as `correctionSetText` does.
- New `ib.corrManualCashOnly` for an answer of 0 shares with cash: "{shares} shares, cash {cash}" / "{shares}주, 현금 {cash}"; and
  `ib.corrManualNoShares` for 0 shares and no cash: "no shares" / "보유 수량 없음". Both functions choose by `shares === 0`.

### 5. A refused "Split as assumed" press says why

- New Telegram key `ib-split-answer-first`: "{name}  {ticker} — Not booked: the assumed {num}-for-{den} split of {date} leaves the run's books
  below zero. Answer it on the run's page: fix shares and price, or no split." / "{name}  {ticker} — 기록하지 않았습니다: {date}의 {num}대 {den}
  분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님."
- Code: the `catch` of `answerSplit` (`apps/server/src/wire/ib-actions.ts`) maps `ib-split-answer-first` to it.

### 6. One wording for "no run trades it"

- The split calendar's advance notice uses `split-recorded-none` ("No active or paused run trades it." / "이 종목을 거래하는 활성 또는 일시정지
  런이 없습니다.") in place of `calendar-no-run`, which is removed. Code: `runsText` (`apps/server/src/wire/split-calendar-notice.ts`) reads the
  shared key.

### 7. "On assumed fills" for older days that could not be assumed (168.2)

- `ib-assumed-older`: "{n} older days also wait to be settled ({from} to {to}); see the run page." / "그 이전 {n}일({from} ~ {to})도 확정을 기다리고
  있습니다. 런 페이지를 확인하세요."
- `ib-assumed-older-one`: "1 older day also waits to be settled ({from}); see the run page." / "그 이전 1일({from})도 확정을 기다리고 있습니다. 런
  페이지를 확인하세요."

### 8. "Waiting to be settled" in one wording (#161 (a))

- `ib.pendingRunLine`: "{n} days wait to be settled" / "확정을 기다리는 날 {n}일"; `ib.pendingRunLineOne`: "1 day waits to be settled" /
  "확정을 기다리는 날 1일".
- `ib-status-assumed`: "{n} days wait to be settled on the run page." / "런 페이지에서 확정을 기다리는 날이 {n}일 있습니다."; `ib-status-assumed-one`:
  "1 day waits to be settled on the run page." / "런 페이지에서 확정을 기다리는 날이 1일 있습니다."
- `ib-paused-day` and `ib-paused-day-one` already say "wait to be settled" in English; their Korean becomes "확정을 기다리는 날".

### 9. "Filled as assumed" and the waiting screenshot fills of those days (177.6)

- `ib.assumed.filledAsConfirm`: "Book the assumed fills of these days as they stand? Uncertain orders are not booked. Screenshot fills still
  waiting for these days will then show as already booked: reject them afterwards." / "이 날들의 가정한 체결을 지금 그대로 기록할까요? 불확실한
  주문은 기록하지 않습니다. 이 날들에 아직 대기 중인 스크린샷 체결은 그 뒤 이미 기록됨으로 표시되니 반려하세요."
- Amended in the build (owner, final review): en "Book the assumed fills of these days as they stand? Uncertain orders are not booked. Screenshot fills of these days that match a fill booked here will then show as "already booked": reject those." / ko "…이 날들에 대기 중인 스크린샷 중 여기서 기록한 체결과 동일한 것은 "이미 기록됨"으로 표시되니 그것들은 반려하세요."

### 10. "Possible duplicate" on a day with no orders sent (#185)

- `upload.ibPossibleDuplicates`: "Possible duplicates marked: {count} — compare before confirming. On a day with no orders sent, every booked fill
  of the side counts." / "중복일 수 있다고 표시한 체결: {count}건. 확인하기 전에 비교해 보세요. 주문을 보내지 않은 날에는 그쪽의 기록된 체결이 모두
  비교 대상입니다."
- `ib-capture-possible-dup` (Telegram): the same added sentence, in its wording.

### 11. The take-profit type "Normal" (#142)

- `ib.takeProfitTypeHint`: "Normal is a limit order, valid from pre-market through after-hours; LOC is a limit-on-close order, filled only at the
  close." / "일반은 프리마켓부터 애프터마켓까지 유효한 지정가 주문이고, LOC는 종가에만 체결되는 종가 지정가 주문입니다."

## Goals

- Every text above as written, en and ko, with the four small conditions; the Korean terms applied; tests that pinned old texts updated with them.
- #224 brought up to date: one comment listing every key added from G2 to G11c (G15's are already there) and the keys G12 changed.
- The tagged issues ticked or annotated: #168 (168.2), #177 (177.2 to 177.4 already fixed, 177.1 and 177.6 done), #161 ((a), (b), (h) done; (c),
  (f) already fixed), #185 (the duplicate reply), #142 (the take-profit hint); the new UX group filed with decision 1's items.

## Non-goals

- Everything in decision 1's list. No layout, no new UI element, no server data. IB's engine and `IB_ENGINE_VERSION` untouched.
- A full Korean style review beyond the terms table (the owner's, in #224).

## Tests

- Every changed key keeps its placeholders in en and ko (the catalog tests); web ko keys stay sorted.
- Item 2: the Pending tab shows the split text for a `misfit` day while `split-books`, the general text otherwise. Item 4: the replace step names
  the cash; a 0-share answer reads "0 shares, cash $12.34" and "no shares". Item 5: a press refused `ib-split-answer-first` replies the new text.
  Item 6: the advance notice with no run uses the shared text.
- The suites, the DB run and the smoke pass; texts the smoke asserts change with them.

## Agent docs

- The topic files that quote a changed text or describe a changed condition (for example `docs/agentic_dev/strategies/ib/` pending, assumed,
  telegram topics; `docs/agentic_dev/shared/split-calendar-notice.md`) in the same commit. Design record: one line in
  `docs/agentic_dev/strategies/ib/history.md`; followups `docs/superpowers/followups/2026-12-11-wording-review-followups.md`.
