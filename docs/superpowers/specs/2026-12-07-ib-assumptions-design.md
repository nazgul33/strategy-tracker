# Silent assumption changes (G7) — Design

Owner's decisions, 2026-12-07; fix group G7 of the IB issue triage (`main` at 3937b30, which holds G5, G1, G2, G3, G4 and G6). Items: 165.1,
165.2, 165.3, 200.1, 200.2, 200.3, 200.5, 200.6, 200.7, 200.15, 200.16, 200.17, 164.1 to 164.4, the recon's new findings N1 to N5, and two
small web items of #200 taken on the way (200.9, 200.14). The issues are #165, #200 and #164. Earlier documents this one changes:
`docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md` and `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`
(their limits on a past day's assumption moving, "it did not fill", the daily-high rule and a sale taken back).

## Intent and why

The assumption is computed on every read from stored data, so it follows that data, and some of what it follows changes with no word: a
close or high stored late or corrected moves a past day's assumed fills while the orders built on it stay at the broker; a fee-rate change
re-prices the assumed fees; a second sent row with the same take-profit switches the daily-high rule off; an early sale disappears when its
day's close is late, or when a candle is corrected; a `misfit` early sale is told only on the page. The owner also cannot say "it did not fill"
before the day's close is stored, and the "Edit and book" dialog shows only what the app assumed, not every order the owner got. After G7
a changed close or high that moves an unsettled day sends the changed orders, never touching what the owner booked; every early sale and
every withdrawal of one is told; "Edit and book" lists every order of the day with how likely it is to have filled, and works on the finished
day whose close is not stored yet.

## The owner's decisions (binding)

Each in the owner's words, then the controller's reading.

1. **D1 (165.1)**: "resend only the not manually filled". Reading: when a late or corrected daily close or high changes what an unsettled
   day assumes, the changed orders are resent by the existing "a past day gained candles" step (the changed dates are fed into it; replace
   only; no separate notice; no migration), and only days the owner has not settled or booked by hand are re-assumed or cause a resend: a day
   the owner booked or settled stays as booked and never triggers a resend.
2. **D2 (200.2)**: "Edit and book next day. In Edit and book list all orders sent out to user, and mark them with something like
   'likely'/'unlikely'". Reading: "Edit and book" is allowed on the finished day whose close is not stored yet (the order day itself stays as
   now); the dialog lists every order of that day's sent message, each marked from what the app's assumption says for it; the owner then
   books what actually filled, as today.
3. **D3 (N2)**: "Keep is assumed, regardless of telegram delivery success." Reading: no change: a day whose orders message never reached
   Telegram is still assumed filled; no extra line.

The controller's calls are marked "the controller's call" where they are made: the hook that finds changed daily prices and the settled-day
filter (decision 1), the partly booked day (decision 1), the dialog's list, ticks and marks (decision 2), the merge of identical take-profits
(decision 4), the early lines (decision 5), the withdrawal without a migration, on past days and on the daily path (decision 6), the high-reached mark (decision 2), the no-close early sale (decision 7), the wording
(decision 8, Texts), the limits kept and the web items taken (decision 9).

## Goals

- A late or corrected close or high that changes today's orders through an unsettled day sends them again; nothing the owner booked moves.
- Every early take-profit the candles show is told: assumed, booked, not fitting the books, or taken back.
- "Edit and book" lists every order of the day, marked, and is open from the day's close on.
- A replacement or retry with the same take-profit no longer turns a daily-high fill into "uncertain".
- Every text about assumed fills says what is true (fee rate, provisional orders, the plan's basis, the take-profit after a partial fill).

## Non-goals

- A notice when an assumption moves but today's orders do not (D1: no separate notice).
- A "did not fill" press for the order day itself before its close (D2 keeps the order day as it is).
- Any delivery effect on the assumption (D3).
- A search for the largest consistent set of assumed days (164.1 to 164.3).
- The fill place column and the place box on the Fills tab (200.10): G12.

## Constraints

- No migration (the next would be 0042). `IB_ENGINE_VERSION` does not change: no stored row is replayed differently; decisions 4 and 7 change
  only what unsettled days assume.
- The run lock rules stay: the hook of decision 1 never runs inside the writer's flow and holds no lock; each run is read and written under
  its own lock by `sendChangedOrders`.
- No source file over ~300 lines: `apps/server/src/wire/ib-after-candles.ts` (82) takes the daily path; the hook is a new file.

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 165.1 | 1 | Built (closes and highs); split part done by G3 |
| 165.2 | 8 | Built (web wording) |
| 165.3 | 8 | Built (a line on the skip and hold messages) |
| 200.1, 200.3, 200.5 | 5 | Built |
| 200.2 | 2 | Built |
| 200.6 | 6 | Built, no migration |
| 200.7 | 7 | Built |
| 200.16, N1 | 4 | Built |
| 200.9, 200.14 | 8 | Built (web wording) |
| N2 | 3 | Decided: no change |
| N3, 200.15, 200.17 | 9 | Documented limits |
| N4 | 9 | Noted (G6's closing list) |
| N5 | 8 | With 165.3 |
| 164.1 to 164.3 | 9 | Accepted as limits |
| 164.4 | 9 | Fixed by G2 |
| 200.10 | 9 | Left to G12 |

## Decisions

### 1. A changed close or high resends through the gained-candles step (D1; 165.1)

**What today does.** `assumedDays` (`apps/server/src/domain/ib/assumed.ts`) reads `parts.closes` on every read. The daily rows are written by
`upsertClose` (the last-close fetch `fetchCloseOutcome`, used by every 04:30 pass's split step for every active ticker, `planRun`, the MR and VR
day jobs, the close catch-up and the evening closes) and by `upsertBars` (the bar cache's gap pieces), both overwriting in place: "a late
correction by the provider wins". Nothing compares before and after. `resendAfterCandles` (`apps/server/src/wire/ib-after-candles.ts`) is fed
only the dates that gained 30-minute candles.

**The hook (the controller's call).** `upsertClose` and `upsertBars` (`apps/server/src/db/repos-bars.ts`) read the stored close and high of
the rows they are about to write, write, and report through an optional `onDailyChanged(ticker, dates)` the dates whose row is new or whose
close or high differs (a high not given is no change; open and low are not compared: IB reads neither). The repository takes the hook at
construction as a late-bound function; `main` sets it once the job deps exist. The split refresh writes with `upsertBarRows` in its own
transaction and reports nothing (the split has its own resend, G3); `upsertMany` (closes only, no server writer) reports nothing.

A new `apps/server/src/wire/ib-after-closes.ts` (`makeDailyChangedHook`) answers the hook: it queues
`resendAfterCandles(deps, { [ticker]: dates }, current, { daily: true })` on one promise chain (one call at a time, in order; never awaited by
the writer; a failure is logged as `[ib-after-closes]` and the chain goes on). Before the resend, in the same queued call, it runs the
take-profit withdrawal for the reported dates (`withdrawTakeProfits`, decision 6). A write that stores the same figures reports nothing, so
the passes' repeated fetches cost nothing.

**Only unsettled days move or resend (D1, by construction).** A day is settled by a mark ("Filled as assumed", "Edit and book") or by any
booked fill that is not a take-profit fill (`isSettled`); a settled day is never re-assumed whatever its close: it is filtered out before any
close is read (`assumedDays`' candidates). This holds today; pinned by `apps/server/test/ib-assumed.test.ts` ("a mark settles the day", "a
booked fill that is not a take-profit fill settles the day"). The resend filter is new: with `daily: true`, `resendAfterCandles` serves a run
only when at least one reported date is a day the run's latest cycle has not settled (on or after the cycle's start, before the order day,
with orders sent for it, `isSettled` false; the not-counted-yet day and a `no-close` day included), read unlocked with `loadIbParts` before
`sendChangedOrders`. A change to a settled day's close sends nothing, even when it moves today's orders by another path (decision text in
Left open).

**A partly booked day (the controller's reading).** The only booked fill that leaves a day unsettled is a take-profit fill: the day stays
assumed, its take-profit row reads `booked` (the typed fill stands in for the order and never moves), and its other rows (the LOC buys, the
ladder, a quarter sell, a MOC) follow the new close. So the assumed part may move and resend; the typed fills never move. Pinned today by
"a booked take-profit fill leaves the day assumed and takes the take-profit order out" (same file); decision 1 adds the resend case.

**What is sent.** As for gained candles: `sendChangedOrders(..., { onlyReplace: true })` sends the order day's final orders with the replace
line when orders were sent for that day and the final orders now differ; a provisional or blocked plan, the same orders, or nothing sent
sends nothing. When the new assumption leaves the plan waiting to be settled, `tellWaiting` tells it once (`settle-waiting` mark); with
`daily: true` its `gainedSale` accepts a take-profit seen by the day's high as well as by a candle (a close-only change shows the high, not a
candle). No new text and no new mark.

When it fires in practice: a 05:00 or 06:00 pass's split step storing a corrected close of a day assumed at 04:30; an evening close stored at
17:00 after an evening "Resend" for tomorrow was sent with that day not counted yet; a bar-cache backfill whose bar differs from the stored
close; a catch-up close of an older `no-close` day.

- Code: `apps/server/src/db/repos-bars.ts` (`upsertClose`, `upsertBars`), `apps/server/src/http/app.ts` (`HttpRepoSurface`), a new
  `apps/server/src/wire/ib-after-closes.ts` (`makeDailyChangedHook`), `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`,
  `gainedSale`, `tellWaiting`), `apps/server/src/main.ts`.

### 2. "Edit and book" on the day not counted yet, with every order marked (D2; 200.2)

**Which day.** `settleByHand` accepts, besides an assumed day of the latest cycle (flagged or not), the assumption's `notCountedYet` day: the
newest finished day with sent orders whose close is not stored yet. It is finished by definition (from 16:00 the order day is the next trading
day), so the owner knows the whole day. The order day itself is still refused with `ib-day-not-assumed`. The rest is today's "Edit and book":
the lines as manual fills, the `manual` mark that settles the day whatever the fills are, `checkWrite`, the cycle end, the resend of changed
orders. Once marked, the close stored later changes nothing for that day, and its early sale stops counting (a settled day has none).
Plainly: the evening job stores the close at 17:00, so the new window is usually 16:00 to 17:00 (longer when the close is late); after it the
day is an ordinary assumed day, which "Edit and book" already served. The lasting gain of D2 is the marked list, on every day.

**What the dialog lists (the controller's call).** Every order of the day's orders as judged (`ibJudgedOrders`: the newest sent row's
orders, with an earlier row's take-profit in its place when that one was reached), in sent order: the main and average LOC buys, the ladder
rows, the take-profit (limit or LOC), the quarter sell, any MOC sell, the out-of-range rows included. Earlier rows that a later row replaced
are not listed (the owner replaced them at the broker); a day whose orders cannot be read (`bad-log`) lists none and keeps the free lines.
Delivery is not read (D3).

**Where the marks come from: the assumption's own outcome.** Each listed order carries the outcome the assumption gives it, through
`ibAssumeDay`; there is no second rule:

- An assumed day, unflagged or `misfit`: its `rows` as they are.
- A day with no rows (`no-close`, `old-cycle`) and the not-counted-yet day: `ibAssumeDay` with the day's stored close and high when there are
  any, else none. `ibAssumeDay` (`packages/strategies/src/ib/assume.ts`) gains a null close: a MOC row is `filled` with no fill price (a
  market-on-close order fills; its price is the close), a LOC row is `uncertain`, a limit row is judged from the take-profit judgement of the
  candles (`judgeDay` with no stored close, as an early day is) or else `uncertain`; out-of-range rows stay `not-placed`. `dayOf` still never
  calls it with a null close (it flags `no-close` first), so no assumed fill without a price can count.
- A take-profit with a booked take-profit fill that day: `booked`.

The view carries them as `book` on each assumed day view (`IbAssumedDayView.book`: its `rows` when it has any, else the list above), and the
plan view gains `closePendingDay`: the not-counted-yet day shaped as an assumed day view (close and high null, flag null, rows empty, `book`
as above), null when there is none. Neither is written into a log row's state (`logRow` leaves them out).

**The marks (the controller's call on the words).** `filled` reads "Likely filled"; `not-filled` "Unlikely to have filled"; `uncertain` on a
day whose high is stored and below the order's price "Unlikely to have filled: no stored price of the day reached it" (the high and candles
cover the day; a price in a missing candle is the limit of 200.17), and on a day with no high "Not known" (on the not-counted-yet day "Not
known: the close is not stored yet"); `not-placed` the existing "not placed (outside the acceptance range)"; `booked` the existing "booked by
you".

**An `uncertain` take-profit whose price the day's high reached (the controller's call).** A take-profit can be `uncertain` while the stored
high reached its price: a newer row's take-profit differs from an earlier one's, so rule 2 does not apply, and no candle in the newer row's
window reached it (the high may have come while an earlier order was live). Its mark reads "Not known: the day's high reached it, but not
while this order was live", not "Unlikely". The fact comes from the same judgement, with no second rule: `IbAssumedRow` gains
`highReached: boolean`, set by `ibAssumeDay` on a limit take-profit row it gives `uncertain` when the `high` it was handed (the day's, in the
day's basis) is at or above the order's price; false on every other row and when no high is given. It rides on the assumed day views' rows,
on `book` and on the wire (`IbAssumedRowDto.highReached`), not into the logged state's figures. Cost if wrong: a wordier mark.

**The dialog (the controller's call).** `IbAssumedDialog` shows a table "Orders sent that day" (`day.book`): each order's cells, its mark,
and an "It filled" tick (none on a `booked` row). The lines table and "Add a fill" stay as they are. A likely order starts ticked, with its
line prefilled as today (fill price, assumed fee, the after-close box from its place); any other order starts unticked, and ticking it adds a
line at the order's price (the MOC line with an empty price for the owner to type), as the uncertain tick does today. Unticking removes the
line. Booking sends the lines as today; with no line it records that nothing filled, as today. The hint changes (Texts); the not-counted-yet
day has its own hint. On the Pending tab the not-counted-yet line gets an "Edit and book" button that opens the dialog with
`closePendingDay`.

- Code: `packages/strategies/src/ib/assume.ts` (`ibAssumeDay`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`),
  `apps/server/src/domain/ib/assumed-views.ts` (`assumedForPlan`), `apps/server/src/domain/ib/view.ts` (`IbPlanView`),
  `apps/server/src/domain/ib/day-log.ts` (`logRow`), `apps/web/src/api.ib.types.ts`, `apps/web/src/components/ib/IbAssumedDialog.tsx`,
  `IbPendingPanel.tsx`, `ibAssumedText.ts` (in `apps/web/src/components/ib/`).

### 3. Delivery does not change the assumption (D3; N2)

No change. A day whose orders message reached no chat (`delivery` `none`) is assumed filled like any sent day; its assumed-day block says
nothing more. Recorded in `assumed.md` beside G6's two kind sets.

### 4. One take-profit across identical rows (200.16, N1; the controller's call)

`partsOf` (`packages/strategies/src/ib/take-profit.ts`) merges consecutive parts whose placed take-profit is equal (both present; same side,
type, price and shares) into one part: the first part's `sentAt`, the union of their candle windows, and the later row's order (so
`ibJudgedOrders` keeps the newest row's list untouched). Rule 2 of `ibJudgeTakeProfit` then reads "one distinct take-profit, first written
before 09:30": a G1 replacement of provisional orders at 04:33, a G6 undelivered retry or a "Resend" of unchanged orders no longer turns a
price only the day's high shows into `uncertain`. A row whose take-profit differs, cannot be read, or has none still splits the windows as
today.

- Code: `packages/strategies/src/ib/take-profit.ts` (`partsOf`, `ibJudgeTakeProfit`).

### 5. The early take-profit lines (200.1, 200.3, 200.5)

- **200.1.** `ib-orders-early-booked` is reworded: a booked fill may be partial, so the take-profit below is placed for the shares that order
  did not sell (Texts). Text only; the message does not compare shares.
- **200.3 (the controller's call: derive from the booked fill, as the recon advises).** `assumption` answers `takeProfitBookedOn: boolean`
  (a take-profit fill is booked dated the order day: `takeProfitDays.has(parts.assumeBefore)`, already built there); `assumedForPlan` passes it
  into the plan view as `takeProfitBooked`, which the logged state keeps (an older row lacks it: false). `earlyOf` answers `{ why: 'booked' }`
  when it is true, whatever `early` holds, so a fill typed before any candle is stored, or on a ticker whose candles are stopped, gets the line
  on a same-day resend and on `/orders`. `IbEarlyDay` stays candle-only.
- **200.5.** A `misfit` early day of the order day is told: `earlyOf` answers `{ why: 'misfit', shares, price, at, session }` and the orders
  message and `/orders` print `ib-orders-early-misfit`; the take-profit step (`notifyIbTakeProfit`) tells a `misfit` early day once with
  `ib-take-profit-misfit` (the same `take-profit` mark). `Told` gains its kind (`assumed`, `settled`, `misfit`) in place of `settled`.

- Code: `apps/server/src/domain/ib/assumed.ts` (`assumption`), `apps/server/src/domain/ib/assumed-views.ts` (`assumedForPlan`),
  `apps/server/src/domain/ib/view.ts` (`IbPlanView`), `apps/server/src/domain/ib/day-log.ts` (`earlyOf`),
  `apps/server/src/wire/ib-take-profit-notice.ts` (`assumedTold`, `notifyIbTakeProfit`), `packages/telegram/src/ib.ts`,
  `packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/i18n-ib-take-profit.ts`.

### 6. A take-profit taken back is told, with no migration (200.6; the controller's call)

The recon tied this to a new mark kind (an enum migration). Instead: in `notifyIbTakeProfit`, a run with today's `take-profit` mark whose
take-profit of today is no longer reached (the judgement as `settledTold` reads it: `judgeDay` over today's sent rows, stored candles and
stored high, whatever the settle state) gets `ib-take-profit-withdrawn` once, and when a copy was recorded the `take-profit` mark is removed
(`ibDayNoticeRepo.remove`, a new repository method; no schema change). The mark's absence then lets a later run that shows the price
reached again tell that line again, which is true at its time. A day settled or booked meanwhile is not a withdrawal: only the judgement
counts. No resend: the orders at the broker are the same; the early line of a later resend follows the books.

**Past days too, and the daily path (the controller's call).** The check is a function of its own, `withdrawTakeProfits(deps, run, dates)`
(in `apps/server/src/wire/ib-take-profit-notice.ts`), and covers every date it is handed that carries a `take-profit` mark, today or a past
day of the run's latest cycle that is not settled (`isSettled` false; a settled past day is left: the owner booked it). Two callers:

- `notifyIbTakeProfit`, after each candle run: today and the run's unsettled assumed days and not-counted-yet day.
- The after-closes hook of decision 1 (`makeDailyChangedHook` in `apps/server/src/wire/ib-after-closes.ts`): for each active or paused run on
  the ticker, the reported dates, before it queues the resend. So a corrected daily high (or close) that removes a take-profit the line was
  told for (a day-high line told for D in the evening) sends one withdrawn line about D.

A past day's line is `ib-take-profit-withdrawn-day` (with `{date}`); today's keeps `ib-take-profit-withdrawn`. Once per day: the mark is
removed only after a copy was recorded, as above, and with no mark there is nothing to withdraw on the next pass or hook. The two callers can
race on one day (a candle run and a close write at once): each reads the mark, so at worst two withdrawn lines for one day; accepted. Cost if
wrong: an extra message.

- Code: `apps/server/src/wire/ib-take-profit-notice.ts` (`notifyIbTakeProfit`, `withdrawTakeProfits`),
  `apps/server/src/wire/ib-after-closes.ts` (`makeDailyChangedHook`), `apps/server/src/db/repos-ib.ts`,
  `apps/server/src/domain/ib/repo-types.ts` (`IbDayNoticeRepo`), `packages/telegram/src/i18n-ib-take-profit.ts`.

### 7. A `no-close` day's early take-profit counts (200.7; the controller's call)

`assumption` passes `earlyDaysOf` the dates of the `no-close` days as well as the not-counted-yet day and the order day (ascending): their
take-profit alone is judged from the candles, as an early day's is, and counts when the books hold with it (`assumed`), else `misfit`. The day
keeps its `no-close` flag for settling. So a candle-seen sale no longer vanishes when its day stops being the newest finished day, and does
not jump back when the close is stored. Its texts: the flag text has an early variant on the web (`ib.assumed.flag.no-close-early`) and in
the assumed-day block (`ib-assumed-flag-no-close-early`; the block's day view gains the early sale of that date from `plan.early`). A
`no-close` day whose early sale sells the cycle out makes the plan wait as any open flagged day does (`unsettled`; `waitingClose` is only the
not-counted-yet day's).

- Code: `apps/server/src/domain/ib/assumed.ts` (`assumption`), `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`),
  `apps/server/src/domain/ib/day-log.ts` (`assumedLinesOf`), `packages/telegram/src/ib-assumed.ts`, `packages/telegram/src/i18n-ib-assumed.ts`,
  `apps/web/src/components/ib/ibAssumedText.ts`.

### 8. Wording (165.2, 165.3 and N5, 200.9, 200.14, the take-profit lines)

- **165.2.** `ib.settingsNote` and `ib.settingsSaved` say that the fees of fills still assumed are worked out again at the new rate (the
  recon's wording). Text only.
- **165.3 and N5.** When the day's newest `MESSAGE_KINDS` row is `provisional` (sent before 04:30, never confirmed by a `morning` or
  `resend` row), the skipped-day message (`skippedDay`) and the split and jump hold messages end with `ib-skipped-provisional`: those orders
  are neither confirmed nor assumed; cancel them. The day stays unassumed (`SENT_KINDS` unchanged), which is right once the owner cancels.
- **200.9.** `ib.summary.planBasis` names what the plan's figures are and that they come from the position before today's fills, without
  claiming that orders went out (true for a paused or blocked plan too).
- **200.14.** The Pending tab shows `ib.early.pending` only for the order day; the not-counted-yet day's early sale is said by its own line
  (`ib.assumed.notCountedYetEarly`) and a `no-close` day's by its flag text (decision 7).
- **The take-profit lines.** `ib-take-profit-assumed` and `-high` say "once the day is over" instead of "once the day's close is counted"
  (decision 2 opens "Edit and book" at the close).

- Code: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `apps/web/src/components/ib/IbPendingPanel.tsx`,
  `apps/web/src/components/ib/IbSummary.tsx`, `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`), `apps/server/src/pipeline/ib-day.ts`
  (`holdForJump`, `planRun`), `packages/telegram/src/i18n-ib.ts`.

### 9. Limits kept, items closed with no change

- **200.15** (a price reached in the half hour the orders were written counts) and **N3** (an undelivered row opens a candle window): limits,
  one line each in `assumed.md` Known limits.
- **200.17** (partial candles, a stopped ticker, the winter 19:00 and 19:30 candles: "uncertain"): a limit; the coverage side is G11.
- **164.1 to 164.3** (which day gives way is a rule): accepted; `daysThatGiveWay` is unchanged and its Known-limits line stays. Reopen only on
  a real case.
- **164.4**: fixed by G2: `splitBooksFault` blocks the plan `split-books` and every write answers `ib-split-answer-first`
  (`apps/server/test/ib-split-books.test.ts`: "the plan is blocked split-books and names the split and the fault", "a typed buy is refused
  ib-split-answer-first"). Left: while blocked, the assumed days up to the failure read `misfit` on the Pending tab: a G12 wording note.
- **N4**: G6's closing list names "167.4 to 167.7: G7"; the triage files 167.5 to 167.7 under G8 and 167.4 under G10. No G7 item.
- **200.10** (a fill's place shown only in the dialog; the box cannot move an old fill): not wording only (it changes what an edit sends and
  adds a column): left to G12.

## Texts (en / ko)

Telegram (`packages/telegram/src/i18n-ib.ts`, `i18n-ib-take-profit.ts`, `i18n-ib-assumed.ts`). Korean goes to the owner's review in #224. No
particle that depends on the last syllable follows a placeholder.

| Key | en | ko |
| --- | --- | --- |
| `ib-orders-early-booked` (changed) | Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell. | 오늘의 익절은 이미 체결이 기록되어 있습니다. 아래 익절 주문은 그 주문이 팔지 못한 주식에 대해서만 내세요. |
| `ib-orders-early-misfit` (new) | Today's take-profit price ({price}) was reached in the half hour from {time} New York ({session}), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill. | 오늘의 익절 가격({price})에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), 이 런의 체결과 맞지 않아 반영하지 않았습니다. 체결되었다면 런 페이지에서 기록하세요. 그 주문이 체결되지 않은 경우에만 아래 익절 주문을 내세요. |
| `ib-take-profit-misfit` (new) | {name} ({ticker}): the take-profit price {price} was reached in the half hour from {time} New York ({session}), but the run's fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run's page. | {name} ({ticker}): 익절 가격 {price}에 {time}(뉴욕 시간)부터 30분 사이에 도달했지만 ({session}), 이 런의 체결과 맞지 않아 매도된 것으로 가정하지 않습니다. 주문이 체결되었다면 런 페이지에서 기록하세요. |
| `ib-take-profit-withdrawn` (new) | {name} ({ticker}): corrected price data no longer shows today's take-profit price {price} reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run's page. | {name} ({ticker}): 가격 데이터가 수정되어 오늘의 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 오늘 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요. |
| `ib-take-profit-withdrawn-day` (new) | {name} ({ticker}): corrected price data no longer shows the take-profit price {price} of {date} reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run's page. | {name} ({ticker}): 가격 데이터가 수정되어 {date} 익절 가격 {price}에 도달한 것으로 더 이상 보이지 않습니다. 앞서 보낸 안내는 더 이상 맞지 않으며, 그날 매도된 것으로 가정하는 것은 없습니다. 주문이 체결되었다면 런 페이지에서 기록하세요. |
| `ib-take-profit-assumed` (changed, end only) | … If it did not fill, use "Edit and book" there once the day is over. | … 체결되지 않았다면 장이 끝난 뒤 런 페이지의 "수정 후 기록"을 사용하세요. |
| `ib-take-profit-assumed-high` (changed, end only) | … If it did not fill, use "Edit and book" there once the day is over. | … 체결되지 않았다면 장이 끝난 뒤 런 페이지의 "수정 후 기록"을 사용하세요. |
| `ib-assumed-flag-no-close-early` (new) | {date}: no close is stored for that day. Only its take-profit ({shares} @ {price}) is assumed filled: the price was reached in the half hour from {time} New York ({session}). Book that day's fills on the run page. | {date}: 그날의 종가가 저장되어 있지 않습니다. 익절({shares}주 @ {price})만 체결된 것으로 가정합니다: {time}(뉴욕 시간)부터 30분 사이에 이 가격에 도달했습니다 ({session}). 런 페이지에서 그날의 체결을 기록하세요. |
| `ib-skipped-provisional` (new) | Provisional orders were sent earlier for this day; they are not confirmed and not assumed filled. Cancel them at your broker. | 이 날의 임시 주문을 앞서 보냈습니다. 그 주문은 확정되지 않았고 체결된 것으로 가정하지도 않습니다. 증권사에서 취소하세요. |

`{price}` in the withdrawn line is the placed take-profit of today's newest sent row. Unchanged and reused: `ib-orders-early-assumed`,
`ib-orders-replace`, `ib-assumed-flag-no-close`, the `settle-waiting` message.

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.assumed.ordersHead` (new) | Orders sent that day | 그날 보낸 주문 |
| `ib.assumed.mark.likely` (new) | Likely filled | 체결 가능성 높음 |
| `ib.assumed.mark.unlikely` (new) | Unlikely to have filled | 체결 가능성 낮음 |
| `ib.assumed.mark.unlikelyNoPrice` (new) | Unlikely to have filled: no stored price of the day reached it | 체결 가능성 낮음: 그날 저장된 가격 중 도달한 것이 없음 |
| `ib.assumed.mark.unknown` (new) | Not known | 알 수 없음 |
| `ib.assumed.mark.unknownNoClose` (new) | Not known: the close is not stored yet | 알 수 없음: 종가가 아직 저장되지 않음 |
| `ib.assumed.mark.unknownHighReached` (new) | Not known: the day's high reached it, but not while this order was live | 알 수 없음: 그날 고가가 이 가격에 도달했지만, 이 주문이 걸려 있던 동안은 아님 |
| `ib.assumed.dialogHint` (changed) | These are the orders sent that day, each marked with what the stored prices say. Tick the ones that filled, change the lines to what your broker shows, then book. | 그날 보낸 주문과, 저장된 가격으로 본 체결 가능성입니다. 체결된 주문에 표시하고 증권사 내역에 맞게 고친 다음 기록하세요. |
| `ib.assumed.dialogHintNoClose` (new) | The close of {date} is not stored yet, so the app can tell only whether the take-profit price was reached. Tick the orders that filled and type their prices as your broker shows them, then book. The day is then settled: its close changes nothing. | {date} 종가가 아직 저장되지 않아 앱은 익절 가격에 도달했는지만 알 수 있습니다. 체결된 주문에 표시하고 증권사 내역대로 가격을 입력한 다음 기록하세요. 그러면 그날은 확정되고, 나중에 저장되는 종가는 아무것도 바꾸지 않습니다. |
| `ib.assumed.flag.no-close-early` (new) | No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from {time}, {session}); book that day's fills. | 그날의 종가가 저장되어 있지 않습니다. 익절만 체결된 것으로 가정합니다(가격이 {time}부터 30분 사이에 도달, {session}). 그날의 체결을 기록하세요. |
| `ib.settingsNote` (changed) | Splits, the accepted volatility range and the pool apply from the next cycle. The fee rate changes the current cycle and later ones, never an earlier cycle: fills already booked keep their fees, and the fees of fills still assumed (days not settled yet) are worked out again at the new rate. The other settings apply from the next orders. | 분할 횟수, 허용 변동폭, 풀은 다음 사이클부터 적용됩니다. 수수료율은 현재 사이클과 이후 사이클에 적용되고 이전 사이클은 바뀌지 않습니다. 이미 기록된 체결의 수수료는 그대로이고, 아직 가정 중인 체결(확정하지 않은 날)의 수수료는 새 수수료율로 다시 계산됩니다. 나머지 설정은 다음 주문부터 적용됩니다. |
| `ib.settingsSaved` (changed) | Settings saved. Splits, the accepted volatility range and the pool apply from the next cycle; the fee rate applies to the current cycle and later ones, the fees of fills still assumed included; the rest applies from the next orders. | 설정을 저장했습니다. 분할 횟수, 허용 변동폭, 풀은 다음 사이클부터, 수수료율은 아직 가정 중인 체결의 수수료를 포함해 현재 사이클과 이후 사이클에, 나머지는 다음 주문부터 적용됩니다. |
| `ib.summary.planBasis` (changed) | Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: {shares} shares, cash {cash}, average {avg}. | 모드, T, 별%와 별 가격, 유닛(또는 1회 매수금)과 이 날의 주문은 오늘의 체결을 반영하기 전의 포지션으로 계산됩니다: {shares}주, 현금 {cash}, 평단가 {avg}. |

Reused unchanged: `ib.assumed.tick` ("It filled"), `ib.assumed.editAndBook`, `ib.assumed.outcome.not-placed`, `ib.assumed.outcome.booked`,
`ib.assumed.notCountedYet`, `ib.assumed.notCountedYetEarly`. Log lines are English only and not listed.

## Tests

New or changed, at least (fakes unless marked DB):

- `packages/strategies/test/ib-take-profit.test.ts`: two rows with the same take-profit (provisional 04:30, `resend` 04:33) and a day-high-only
  price: `filled` by `day-high`; a second row with a different price keeps today's `uncertain`; a merged part's candles before and after the
  second row both count for rule 1; an unreadable row between two equal ones splits them; `ibJudgedOrders` keeps the newest row's list.
- `packages/strategies/test/ib-assume.test.ts`: `ibAssumeDay` with a null close: MOC `filled` with no price, LOC `uncertain`,
  a limit take-profit from the judgement, out-of-range `not-placed`. `highReached`: a day sent at 04:30 with take-profit 50.00 and
  replaced at 10:00 with 51.00, a 09:30 candle at 50.20, no candle after 10:00 reaching 51.00 and a stored high of 51.40: the 51.00 row is
  `uncertain` with `highReached` true; with a high of 50.80, false; false on a `filled` row and with no high given.
- `apps/web/src/components/ib/ibAssumedText.test.ts`: an `uncertain` row with `highReached` reads `ib.assumed.mark.unknownHighReached`;
  without it and a stored high, `unlikelyNoPrice`; with no high, `unknown`.
- `apps/server/test/repos-bars-changed.test.ts` (DB): `upsertClose` reports a new row, a changed close, a changed high, and nothing for the
  same figures or a missing high; `upsertBars` reports per date; the split refresh reports nothing.
- A new `apps/server/test/ib-after-closes.test.ts`: a corrected close of an unsettled assumed day stored after the 04:30 send sends the
  replacement once; a corrected close of a day settled by a mark, and of a day settled by a typed LOC fill, sends nothing; a day with only a
  booked take-profit fill whose LOC buy flips with the new close resends, and the booked take-profit fill is untouched; the same figures
  stored again send nothing; two hooks in a row run one after the other; a failing step is logged and the next runs; a change that makes the
  plan wait on a day-high sale tells `settle-waiting` once. The daily withdrawal: a day-high take-profit line told for D in the evening
  (mark written), the high of D corrected below the price at 05:00 on D+1 by the pass's close fetch: one `ib-take-profit-withdrawn-day` line
  about D, the mark of D gone, and no second line on the 06:00 pass's same figures nor on the next candle run; the same correction on a day D
  the owner settled meanwhile sends nothing; a broadcast that recorded nothing keeps the mark and the next changed write tries again.
- `apps/server/test/ib-after-candles*.test.ts`: the candle path unchanged (`daily` absent).
- `apps/server/test/http-ib-settle-by-hand.test.ts`: "refuses the day that is not counted yet" becomes: books it (lines and nothing filled),
  marks it `manual`, its early sale stops counting, the close stored later changes nothing; the order day is still `ib-day-not-assumed`; an
  earlier cycle's day still refused.
- `apps/server/test/ib-assumed-views.test.ts`: `book` equals `rows` for an unflagged and a `misfit` day; is judged with a null close for a
  `no-close` day; is empty for `bad-log`; `closePendingDay` (MOC likely, LOC uncertain, take-profit from candles, a booked take-profit
  `booked`); neither is in `logRow`'s state.
- `apps/server/test/ib-assumed-early.test.ts`: a `no-close` day's candle-seen take-profit is `assumed` and counts; `misfit` when the books do
  not hold; it stays when the day stops being the newest finished day; the plan waits `unsettled` when it sells out.
- `packages/telegram/test/ib-orders-early.test.ts`, `packages/telegram/test/ib-orders-block-early.test.ts` and the plan's early tests: `takeProfitBooked` with no candle gives the booked
  line; the misfit line; the reworded booked line. `apps/server/test/wire-ib-status-orders.test.ts`: `/orders` with each.
- `apps/server/test/ib-take-profit-notice*.test.ts`: a `misfit` early day is told once; a lowered candle after a told line sends the
  withdrawn line once and removes the mark; a later run showing the price again tells it again; a day settled meanwhile with the price still
  reached sends no withdrawal; a broadcast that recorded nothing keeps the mark.
- `apps/server/test/ib-day-first-block.test.ts` (or `ib-day-skip*.test.ts`): a skip after a pre-04:30 provisional row ends with
  `ib-skipped-provisional`; after a `morning` row, or with no row, it does not; the split and jump hold messages likewise.
- `packages/telegram/test/` catalog and assumed-block tests: the new and changed keys; `ib-assumed-flag-no-close-early`.
- Web: `apps/web/src/components/ib/IbAssumedDialog.test.tsx` and `IbAssumedDialogBook.test.tsx` (every order listed with its mark; likely
  ticked with its line; ticking an unlikely or unknown order adds a line at its price, a MOC with an empty price; unticking removes it; a booked
  row has no tick; the no-close hint), `IbPendingPanel.test.tsx` and `IbPendingPanelEarly.test.tsx` (the not-counted-yet day's "Edit and
  book"; one line per early day; the no-close early flag text), `apps/web/src/components/ib/IbSummaryBasis.test.tsx` (the basis text), the settings modal test (the note).
- The agent docs checker (`bun test`) passes.

## The smoke

- `scripts/e2e-ib-assumed-days.ts` (the kit wires the hook): one new story: a later pass stores a corrected close of yesterday that flips its
  assumed LOC buy; the replacement goes out once with the replace line; a corrected close of a day booked by hand sends nothing.
- `scripts/e2e-ib-candles*.ts`: one story: at 16:30 "Edit and book" on the day not counted yet with nothing filled; the early sale stops
  counting; the evening close at 17:00 changes nothing for that day.
- Stories asserting `ib-orders-early-booked`, `ib-take-profit-assumed` or `ib.summary.planBasis` follow the keys; a story whose second sent
  row repeats the take-profit and reads `uncertain` from the daily high now reads `filled` (check `scripts/e2e-ib-assumed-days.ts`).
- Documented in `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-ib-more.md`.

## Agent docs and the design record (the Same change rule)

One line in `docs/agentic_dev/strategies/ib/history.md`: "G7: silent assumption changes (closes 165.1–165.3, 200.1–200.3, 200.5–200.7,
200.9, 200.14, 200.16, 164.1–164.4)": this spec, its plan, its followups file. Topic files changed in the same commits as the behaviour:

- `docs/agentic_dev/strategies/ib/assumed.md`: settled days never re-assumed and the partly booked day (decision 1); `ibAssumeDay` with a null
  close; the merge of identical take-profits; the `no-close` early sale; D3; Known limits (the moving-close line goes; 200.15, 200.17, N3 and
  164.1–164.3 stay or are added; the "second sent row" and "did not fill" lines go).
- `docs/agentic_dev/strategies/ib/settles.md`: "Edit and book" on the not-counted-yet day; the dialog's list and marks.
- `docs/agentic_dev/strategies/ib/web-entries.md`: the Pending tab's not-counted-yet button and one line per early day; the dialog.
- `docs/agentic_dev/strategies/ib/web.md`: the basis line; the settings note.
- `docs/agentic_dev/strategies/ib/telegram.md`: the early line (booked derived, misfit); the take-profit line (misfit, withdrawn, the mark
  removed); "Orders sent again after a past day gains candles" fed by changed daily prices; Known limits (the rewritten-candle line goes). It
  is at 23,258 bytes: if it passes 25 KB, "The take-profit line" moves to `telegram-days.md` (10,523 bytes).
- `docs/agentic_dev/strategies/ib/telegram-days.md`: `ib-skipped-provisional` on the skip and hold messages.
- `docs/agentic_dev/strategies/ib/day-log.md`: `takeProfitBooked` in the logged state; `book` and `closePendingDay` left out.
- `docs/agentic_dev/strategies/ib/api.md`: `PUT /runs/:id/assumed/:date` accepts the not-counted-yet day; the plan's new fields.
- `docs/agentic_dev/strategies/ib/engine.md`: the fee rate re-prices the fills still assumed (one sentence in "Each cycle carries its own fee
  rate").
- `docs/agentic_dev/shared/prices-and-closes.md`: the writers report changed dates (`onDailyChanged`); the split refresh does not.
- `docs/agentic_dev/shared/candles-job.md`: the after-candles step is also fed by changed daily prices.
- `docs/agentic_dev/testing/e2e-ib.md`, `docs/agentic_dev/testing/e2e-ib-more.md`: the smoke changes.

No new topic file: the IB index is at 8,149 of 8,192 bytes.

## Deploy notes

- **No migration**; server, web, bot and `packages/strategies` change; no `IB_ENGINE_VERSION` change.
- **A deploy on a trading day between 04:30 and the close** runs G6's start-up check: decisions 4 and 7 can change what an unsettled day
  assumes (a daily-high take-profit now filled; a `no-close` day's early sale now counted), so a run may get "These replace the orders sent
  earlier today." That is expected.
- **Expect replacements after corrected prices**: a pass, the evening job, the catch-up or a chart read that stores a different close or
  high for an unsettled day sends the changed orders; watch `[ib-after-closes]`.
- **Expect one withdrawn line** when a later candle run lowers today's high below a take-profit already told, or a corrected daily high or
  close takes back a past unsettled day's told take-profit (dated with that day).
- The Korean of every new or changed text goes to the owner's review (#224).

## Left open

- **D1 and other paths (plainly).** The owner's rule makes a changed close of a settled day send nothing, even when today's orders move by
  another path: the last close in the message, reverse mode's five-day star price, a provisional reference. The run page shows the orders as
  differing and "Resend" sends them. If the owner wants those resent, the filter of decision 1 is one condition to drop.
- **An assumption that moves while today's orders do not** is told by nothing but the next orders message's assumed-day block (D1: no
  separate notice).
- **The marks on the day not counted yet are weak**: with no close, only the take-profit (candles) and a MOC (always fills) can be judged;
  every LOC reads "Not known".
- **Earlier rows replaced the same day are not listed** in the dialog; an order the owner placed from an earlier message and never
  cancelled must be added as a free line.
- **`ib-orders-early-booked` does not compare shares**: after a complete take-profit fill it still says "only for shares that order did not
  sell" (true, if loose).
- **Closing list:**
  - **#165**: closes (165.1 by decision 1, 165.2 and 165.3 by decision 8; 165.4 by G6, 165.5 by #208).
  - **#164**: closes (164.1 to 164.3 accepted as limits, 164.4 fixed by G2).
  - **#200**: does not close. G7 closes 200.1 to 200.3, 200.5 to 200.7, 200.9, 200.14 and 200.16, and documents 200.15 and 200.17 as limits.
    Open: 200.10 (G12) and 200.18's order-day part (#223.7, G8).
