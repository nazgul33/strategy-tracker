# The day's reference price of an IB run (G1) — Design

Owner's decisions, 2026-12-05; fix group G1 of the IB issue triage (`main` at 3e05891). Items: 201.8, 143.11b, 195.8, 200.13, 200.11,
201.7, 201.9, #210, 156.1, 195.6 (shared with G4), 141.3, 141.4, 202.1, 199.7 and the remaining provisional cases (141.1c, 201.c).
Earlier designs this one changes: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` (the 04:00 candle as the day's
reference, the 07:30 reading) and `docs/superpowers/specs/2026-12-03-ib-fetch-reference-design.md` ("Try fetching the current price").

## Intent and why

The method's reference price is the pre-market price at 04:30 New York. On a morning the provider gives no pre-market price at 04:30,
`referencePrice` (`domain/ib/reference-price.ts`) stores yesterday's close as the day's reference with the source `last-close`, the 04:30
orders go out on it as final, and since a stored reference is never replaced they stay so all day, although the collector stores the
04:00–04:30 candle at 04:33 and its close is the price the method asks for (201.8). The same early row is stored before the job knows
whether the run is blocked (143.11b), on a split morning in the old share basis (195.8), and it is not read through the run's splits
(156.1). A reading of the run page from 07:30 stores the candle's close whatever the split state of the ticker (201.7, 201.9).

The owner wants the orders to follow the 04:30 price whenever the app can get it in time, by themselves, and never to mix share bases or
take a price the app cannot trust.

## The owner's decisions (binding)

1. **Approach B: yesterday's close is never stored as the day's reference.** With no pre-market price (and no stored 04:00 candle) at
   04:30 the orders go out on yesterday's close, marked provisional (the existing `ib-provisional` line), and nothing is written to
   `ib_reference_prices`. "A stored reference is never replaced" stays. The first real 04:30 price stored makes the day's orders final,
   whoever stores it.
2. **Replacement by itself until 09:30 New York** of the order day: the 05:00–07:00 passes and, after 07:00, the candle job's runs send the
   replacing orders (a `resend` row, the "replace" line). After 09:30 nothing is sent by itself: the page shows `sent: 'differs'` and the
   owner presses Resend; the button stays. A run that is paused, held, blocked or otherwise not sendable is never sent by itself.
3. **No switch while a split is pending:** no path that cannot know the split state takes a candle close or a pre-market price as the day's
   reference.
4. **The controller's calls, not objected to:** (a) a later pass, the candle step and the button try the same sources in the same order as
   the 04:30 pass (the provider's pre-market price first, then the 04:00 `pre` candle's close); a reading never asks the provider. (b) The
   replacing message says why in one line, and both sources keep one label, "pre-market price", worded so that it is true for both (200.11).
5. **Readings only read** (the owner's answer to this design's first question): the run page and every send read the stored reference and
   never store one (decision 3).
6. **After a split is recorded with no pre-market price, the orders go out provisional** (the owner's answer to the second question;
   decision 10).

Two more calls of the controller, made after the builder's check (each with its reason in the decision it changes):

- **A. A provisional send made before its order day's 04:30 pass is not a sent row** (decision 2).
- **B. The app replaces orders by itself only when the same call has just stored the day's reference** (decisions 4 and 6).

## Goals

- No `last-close` row is written any more; a provisional plan stands on the replay's last close, read through the run's splits.
- The first real price of the day makes provisional orders final and, before 09:30, replaces them at the broker by a message.
- Only paths that know the split state store a reference.
- The log check judges a row by the reference it was sent with.

## Non-goals

- G4's split-morning work (195.1, 195.5 and the rest), except what 195.6 shares with this group (decision 10).
- Sending a provisional plan after a settle, a confirm or a gained day: `resendIfChanged` keeps refusing a provisional plan for those
  callers (with B a provisional day lasts until 04:33 in the usual case, see "Left open").
- Removing the type value `last-close` (rows and logs written before the deploy carry it) and the engine's `ref-fallback` warning.
- The simulator's own reference rules (only its no-price day follows the real run, decision 14).
- The split recorder's rewrite of a `last-close` row (`priceSplitRepo.record`, `db/repos-bars.ts:129-133`, `market/splits.ts:55`): it stays
  and only ever meets rows from before the deploy; its removal is left to G3.

## Constraints

- Money in myriadths; no float. Schedules in New York time. `fetch` injectable. No source file over ~300 lines (`pipeline/ib-day.ts` is
  294 lines: the new pass step lives in a new module, decision 4).
- `ibMorningIdle` before any replacement sent outside a pass (a replacement must never overtake the morning message).
- No migration (decision 15).

## Decisions

### 1. `referencePrice` never stores a last close (201.8, 143.11b, 195.8, 156.1)

`referencePrice(deps, ticker, day)` loses its `lastClose` parameter and its overloads: the stored row, else the fetched pre-market price
above 0, else `candleClose` of the day's stored candles, each stored as `premarket` through `ibRefPriceRepo.insertIfAbsent` (first writer
wins, unchanged); else null and nothing stored.

| Caller | Today | After |
| --- | --- | --- |
| `planRun`, `pipeline/ib-day.ts:154` | `referencePrice(deps, ticker, today, lastClose)`: always a row | `referencePrice(deps, ticker, today)`; null is passed to `planView` as `storedRef`, so the plan is provisional (`ref.source` `provisional-close`) and is logged as the `morning` row it is, with `provisional: true` in its state; the message carries `ib-provisional` |
| `storePremarket` (`waitingDay`), `ib-day.ts:206` | `referencePrice(…, null)` | `referencePrice(deps, ticker, today)`: same behaviour |
| `ensureReference`, `wire/ib-after-split.ts:94` | the previous trading day's close as the last resort | the two pre-market sources only (decision 10) |
| `fetchIbReference`, `domain/ib/fetch-reference.ts:31` | `referencePrice(…, null)` | same, new signature |
| `readingReference`, `reference-price.ts:61` | stores the candle from 07:30 | removed (decision 3) |

- 143.11b: the call stays before the run lock and before the plan is known. Under B it can only store the ticker's real pre-market price of
  the day, which is right for every run on the ticker whatever its plan; nothing a blocked run should not have is stored any more.
- 195.8: `waitingDay`'s race branch can no longer store a last close in the old basis: only today's trades are stored.
- 156.1: no new `last-close` row exists. A provisional plan's reference is `m.lastClose`, which the replay reads through `ibCloseAt` with
  the run's recorded splits and answers (`packages/strategies/src/ib/replay.ts:62`), so a run that denies a split or entered one today gets
  its own basis. A pre-market price is today's trading, in today's basis for every run.

### 2. A provisional plan that goes out on its order day is a sent row (with the controller's call A)

`logPlan` (`domain/ib/resend.ts:35`) chooses the kind of the row it writes:

- a final plan: `resend` (as today);
- a provisional plan logged on its order day from 04:30 New York on (`deps.now.today === plan.date && deps.now.time >= MORNING_PASS_AT`):
  `resend`;
- any other provisional plan (logged before 04:30 of its order day, or on an earlier day: from 16:00 the order day is the next trading day,
  so a Resend pressed in the evening logs tomorrow's plan): `provisional`, as today.

`MORNING_PASS_AT = '04:30'` is exported from `domain/ib/order-day.ts` (next to `IB_SESSION_END`); `fetchIbReference`'s local
`REFERENCE_FROM` (`fetch-reference.ts:8`) is replaced by it, so the button and the log kind share one boundary. The clock is the one the
send planned with (`deps.now`, `NyNow`: `today` and `time` from one reading, `nyNowOf`); the day is the plan's own `date`. The 04:30 job
already writes `morning` for a provisional plan and is unchanged.

Why `resend` from 04:30: decision 2 of the owner replaces provisional orders "sent for the day"; orders the owner received by "Resend" or
by the send after a recorded split (decision 10, which only ever runs after the 07:00 pass's skipped row, so always from 04:30 of its
order day) are at the broker exactly as the 04:30 ones, so they must count as sent: for the replacement (`onlyReplace`), for the take-profit
judgement and the assumption of the day (`domain/ib/sent-orders.ts`), for the "was it served" checks of the job and of pausing.

Why `provisional` before 04:30 (the controller's call A): a sent row stops the job for that run (`planRun` returns `nothing` at
`pipeline/ib-day.ts:116`, and again inside the lock at line 158). A row written the evening before or before 04:30 would so skip, on the
order day, the split-pending skip and its 07:00 message, the safety-net split hold (`splitSuspected`), the expected-split and unsettled
waits and the `no-data` skip, and leave the evening's orders at the broker unchecked. Kept as `provisional` (not in `SENT_KINDS`), such a
row leaves the 04:30 pass to plan and check the run and send the morning message: the owner may get the orders twice; no check is
skipped.

What does not change: `SENT_KINDS` (`morning`, `resend`), the guard in `planRun` and every reader of `SENT_KINDS` (the job, `/status`,
pausing a run, `makeIbAfterSplit`'s `waitingRuns`, `listSent`/`sentForDates`). Only `logPlan` decides differently. The type `IbLogKind`
keeps `provisional`; old rows are read as before.

Known limit: the clock is a stand-in for "the 04:30 pass has served this run". A Resend pressed in the seconds after 04:30:00 while the
04:30 pass has not yet reached the run writes a `resend` row, and that pass and the later ones then skip the run's checks for the day, as
any sent row does today.

A side effect for G7: item 165.3 ("a day whose only orders were provisional is never assumed") no longer arises for a provisional send made
on its order day from 04:30; it remains for one made earlier on a day the 04:30 pass then does not serve (a blocked run).

### 3. Who stores the day's reference, and readings never write (201.9)

| Path | Stores | When |
| --- | --- | --- |
| A pass of the 04:30 job (04:30, 05:00, 06:00, 07:00) | provider, then candle | per unsent run as today (`planRun`), and per ticker in the new replacement step (decision 4) |
| The candle step after a candle run (new) | provider, then candle | every run of the candle job while the order day is today (before 16:00), for the tickers of active and paused IB runs whose 30-minute outcome in that run is `stored` |
| "Try fetching the current price" | provider, then candle | as today (decision 11) |
| The send after a recorded split | provider, then candle | as today, without the last close (decision 10) |
| A reading (the run page, `orderDayPlan` for every send) | nothing | `ibRefPriceRepo.get` only |

`readingReference`, `REFERENCE_FROM_CANDLE_AT`, `candleReferenceOpenAt` and `candleReferenceOpen` are removed; `orderDayPlan`
(`resend.ts:19`) and `loadIbDetail` (`runs.ts:118`) call `deps.repos.ibRefPriceRepo.get(ticker, target)`.

The owner decided this (decision 5 above), on this reason: decision 3 forbids a path that cannot know the split state to store, and a
reading cannot. Nothing is lost: the collector stores the 04:00 candle in a candle run, and the candle step runs
at the end of that same run, so a reading can never be the first to find a stored candle that no storer has taken (except while the candle
step fails, when the next run retries). A GET stops writing, and the 07:30 rule, which existed only so that readings did not race the
passes, goes with it.

### 4. The replacement by itself until 09:30 (201.8, the owner's decision 2)

New module `apps/server/src/wire/ib-premarket.ts`:

- `AUTO_REPLACE_UNTIL = '09:30'` (New York, compared with `nyNowOf(deps).time`).
- `storeReference(deps, ticker, day): Promise<{ row: IbRefPriceRow; storedNow: boolean } | null>` in `domain/ib/reference-price.ts`: what
  `referencePrice` does (decision 1), with `storedNow` true only when this call's insert wrote the row. `referencePrice` becomes
  `storeReference(...)` answering the row alone. For that, `IbRefPriceRepo.insertIfAbsent` (`domain/ib/repo-types.ts:124`) answers
  `{ row, inserted }`, `inserted` from the `INSERT IGNORE`'s affected rows (`db/repos-ib.ts:178`, as `tickers.useForSim` tells `made`
  from `existed`), and the fake (`test/ib-fakes.ts:197`) the same. A `get` that finds a row answers `storedNow: false` without asking.
- `finalizeReference(deps: DayDeps, ticker, runs: IbRunRow[]): Promise<number>`: `storeReference(deps, ticker, today)`. When it answers
  null or `storedNow: false`, nothing more (the controller's call B, below). Otherwise, for each run of `runs` that is active and on the
  ticker (`normTicker`), and only while the clock, read right before each run, is before 09:30 and the order day (`orderDay`) is today:
  `sendChangedOrders(run, lang, { repos, now, notify }, { onlyReplace: true, afterProvisional: true })`. Answers the number of runs sent
  orders. Never throws (a run that goes wrong is logged under `[ib-reference]` and the others go on).
- `resendIfChanged` (`domain/ib/resend.ts:60`) gains the option `afterProvisional`: inside the run lock it reads the newest sent row of
  the order day (`ibDayLogRepo.latestForDate(run.id, plan.date, SENT_KINDS)`) and answers null unless that row's state has
  `provisional: true`. A paused, held or blocked plan is null (`plan.blocked`), a plan still provisional is null, orders equal to the sent
  ones are null (decision 6).

**The controller's call B: a replacement by itself only from the call that stored the price.** Only the call of `finalizeReference` whose
own insert stored the day's reference sends; a later call (a later pass, a later candle run) that finds the reference stored sends nothing,
whatever the plan now is. Why: the reference is the only cause this step answers for. Without B, a plan that changed for another reason
after the switch (a fill typed by hand, which by design resends nothing) would be sent by the next pass or candle run before 09:30, and
would carry the line that says it replaces provisional orders. With B, the step acts once per ticker and day, at the moment the price
arrives, and `afterProvisional` remains as a second gate (the run's last sent orders must be the provisional ones). What B costs: a
replacement whose send failed (the row is logged under the lock, the message after it) is not tried again by itself; the run page reads
`sent: 'same'` then (the `resend` row is written) and the owner presses "Resend" if the message did not arrive, as for every other send.
A run whose plan was blocked at the moment of the store (a pause, a hold) is not sent later by itself either.

Where it runs:

- **The passes.** `ibMorningPass` calls `finalizeReference` for each distinct ticker of the active runs that is not in the pass's
  `pending` set (`askForSplits`), **before** its loop over the runs. Before, because `planRun` stores the reference too (for a run not
  served yet): a store made by the loop would be a store by another call, and by call B the served runs on the ticker would then never be
  replaced. With the step first, the loop's `referencePrice` finds the row stored (a `get`, no request). In the 04:30 pass no sent row of
  the day exists yet (a provisional send made before 04:30 is a `provisional` row, decision 2), so the step there only stores; the 05:00,
  06:00 and 07:00 passes replace.
- **The candle job.** A third IB step after a candle run, `referenceAfterCandles(deps, outcomes, stillCurrent)` in the same module, called
  by `runPriceBars` (`pipeline/price-bars.ts`) after `tellTakeProfits` and before `sendAfterCandles`, caught and logged under
  `[ib-reference] step failed:`, with a seam `PriceBarsDeps.reference` like `takeProfit` and `afterCandles`. It returns 0 at once when the
  order day is not today (after 16:00) or the IB repositories are absent; it awaits `ibMorningIdle()` (a 07:00 pass may still run at 07:03);
  then, for each distinct ticker of the active and paused IB runs whose outcome in `PriceBarsCounts.outcomes` is `stored` (the keys are
  upper case, `tickerList`), asking `stillCurrent()` before each ticker, it calls `finalizeReference` with that ticker's runs. Paused runs
  count for storing (a run resumed later is final at once) and are never sent (`finalizeReference` takes active runs only, and a paused plan
  is blocked).

Why a step of its own rather than an extension of `resendAfterCandles`: its trigger is today's 04:00 candle, not past days that gained
candles; its gate is the ticker's outcome and the 09:30 limit; and `resendAfterCandles` must keep refusing a provisional plan. It runs
before `resendAfterCandles`, so a run whose orders change for both reasons gets one message.

The candle step and a pass never overlap on a ticker's store: the step awaits `ibMorningIdle()` first, and the first-writer-wins insert
decides `storedNow` for whichever call comes first; the button and `planRun` store under other calls and send (the button) or plan
(`planRun`) themselves.

After 09:30 the candle step still stores (until 16:00) and sends nothing: the run page shows the final plan with `sent: 'differs'` and the
owner presses "Resend to Telegram"; a settle, a confirm or a gained day after that sends the replacing orders as it does today. The candle
runs that can replace are 04:33 through 09:03; a 04:00 candle first stored at 09:33 replaces nothing.

### 5. No switch while a split is pending (201.7)

Each path that stores knows the split state, and readings do not store (decision 3):

- A pass: the run is not planned while its ticker is in `pending` (unchanged), and the replacement step skips those tickers.
- The candle step: only a ticker whose outcome in the same job run is `stored`. The collector hands every split its answer reports to the
  recorder before any candle is stored (guard 1 of `collectBars`) and answers `split-pending` while one cannot be recorded, so `stored`
  means that no split the answer reports is pending, and the 04:00 candle was stored in that state.
- The button: `askSplits` first, 409 `ib-split-pending` (unchanged).
- The send after a recorded split: it runs right after the record that refreshed the stored closes.

Known limit: the candle answer (`5d`) reports only the splits in its range; a split older than that which is still pending is not seen by
the candle step. Then the pass leaves the run unplanned (no provisional sent row exists to replace), and what is stored is today's trading,
in today's basis, which is what the day's reference is once the split is recorded.

### 6. The same lines are not sent again

When the real price gives order lines equal to the provisional ones (`sentAgainst` is `same`), nothing is sent; the page shows the plan final
and `sent: 'same'`. The orders at the broker are right, and a message with nothing to place would be noise. (Controller's call.) With
call B that call was the step's only chance for the run: a fill typed later the same morning changes the plan, and no later pass or candle
run sends it (the page shows `differs`, as for any typed fill).

### 7. Texts (200.11 and the reason line; the controller's call 4b)

- `ib-ref-premarket` (`packages/telegram/src/i18n-ib.ts:21`) no longer says "at 04:30": the candle's close is the last trade before 04:30
  and the fetched price includes the 04:30 minute, so "pre-market price" alone is true for both, and it is the web's label already
  (`ib.refSource.premarket`).
- A new line `ib-orders-replace-provisional`, right after `ib-orders-replace`, when the orders replace a sent row whose state has
  `provisional: true` and the new plan is final. `logPlan` reads that row (the same `latestForDate` read as decision 4, whatever the
  caller: the step, a Resend, the button, a settle) and passes it on; `ordersViewOf` (`domain/ib/day-log.ts:93`) gains a fifth parameter
  `replacesProvisional = false`, `IbOrdersView` (`packages/telegram/src/ib.ts`) the field `replacesProvisional?: boolean`, and
  `renderIbOrders` the line.
- `ib-provisional` (Telegram) and `ib.provisional` (web) say what happens next.

| Key | English | Korean |
| --- | --- | --- |
| `ib-ref-premarket` | Reference price: {price} (pre-market price) | 기준가: {price} (프리마켓 가격) |
| `ib-orders-replace-provisional` (new, `i18n-ib-assumed.ts` beside `ib-orders-replace`) | The earlier orders used the last close because no pre-market price was available; these use the pre-market price. | 앞서 보낸 주문은 프리마켓 가격이 없어 직전 종가로 계산했고, 이 주문은 프리마켓 가격으로 계산했습니다. |
| `ib-provisional` | Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them. | 임시 주문입니다: 이 날의 프리마켓 가격이 아직 저장되지 않아 직전 종가로 대신했습니다. 뉴욕 시간 09:30 전에 저장되면 이 주문을 대체하는 주문이 자동으로 전송됩니다. 그 이후에 저장되면 런 페이지에 새 주문이 표시되며 "텔레그램으로 다시 보내기"로 보낼 수 있습니다. |
| `ib.provisional` (web) | Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent to Telegram by themselves; after that, the orders shown here change and "Resend to Telegram" sends them. | 임시 주문입니다. 이 날의 프리마켓 가격이 아직 저장되지 않아 직전 종가로 대신했습니다. 뉴욕 시간 09:30 전에 저장되면 이 주문을 대체하는 주문이 텔레그램으로 자동 전송됩니다. 그 이후에 저장되면 여기 표시된 주문이 바뀌며 "텔레그램으로 다시 보내기"로 보낼 수 있습니다. |

The Korean texts need the owner's eyes at review (E): they are the builder's wording until the owner reads them.

### 8. The log check judges a row by its own reference (200.13)

`checkLog(row, parts)` (`domain/ib/log-check.ts:58`) loses its `storedRef` parameter: the reference of the replay is `loggedRef(logged, …)`
(a `premarket` or `last-close` reference the row was sent with), and for a row whose state has `provisional-close` or no reference it is
null, so the row is replayed as provisional on the replayed last close, as it was written. The route (`http/routes/ib-log.ts:27`) no
longer reads `ibRefPriceRepo`. So after a switch the 04:30 provisional row and the replacing `resend` row both check `same: true`, and a
row of a day whose reference a later storer wrote is no longer read as changed.

### 9. The remaining provisional cases (141.1c, 201.c)

- Before 07:30: gone. The candle step stores from 04:33 and replaces before 09:30.
- A ticker whose candles are stopped (held: outcome `terms-changed`, nothing stored) or a provider with no pre-market answer: the day stays
  provisional unless a pass or the button gets the provider's price. The page and the message say so; nothing more is done (non-goal).

### 10. The send after a recorded split (195.6, with G4; the owner's decision 6)

`ensureReference` (`wire/ib-after-split.ts:94`) calls `referencePrice({ repos, fetchPreMarketPrice }, ticker, day)` and no longer falls
back to the previous trading day's close. With no price the orders still go out, provisional on the last close (which the record has just
refreshed): `sendChangedOrders(run, lang, deps, { sendProvisional: true })`, a new option of `resendIfChanged` that lets a provisional plan
through (no other caller passes it). The send runs only after the 07:00 pass's skipped row of the order day, so its row is a `resend` row
(decision 2), and a real price first stored later by a pass or the candle step replaces it by decision 4 before 09:30, with the reason
line; after 09:30 the page shows `differs`. The `IbAfterSplitDeps.fetchPreMarketPrice` comment ("left out, the
day's reference price is the last close") is reworded.

195.6 has two halves. G1 closes the second ("a later final message does not say it replaces the provisional one": decisions 2 and 7).
The first, orders on the old basis after "fix shares and price" with no split row on a split morning, stays with G4: under B a provisional
reference is the replay's last close, which a `manual` correction does not convert.

### 11. "Try fetching the current price" (#210)

- `ibReferenceRouter` (`http/routes/ib-reference.ts`) answers `{ outcome: 'too-early', resent: false }` when `nyNowOf(deps).time < MORNING_PASS_AT`,
  right after the 404 and 503 checks, before `morningIdle` and `askSplits`: no wait and no provider request before 04:30. The check inside
  `fetchIbReference` stays for a press that crosses 04:30 in between. A blocked plan pressed before 04:30 now reads `too-early` (the button
  is hidden then).
- `fetchIbReference` drops the branch where a final plan answers `stored` (`fetch-reference.ts:28`): readings no longer store, so a final
  plan is `final`. Its doc comment follows.
- The button's own `stored` keeps sending the replacing orders at any hour (`onlyReplace`): it is the owner's press, not a send by itself.
  The message carries the reason line.

### 12. An engine guard for the reference (141.3)

`ibPlan` (`packages/strategies/src/ib/orders.ts:185`; the triage's `ibPlanOrders` does not exist) throws
`RangeError('ref.price must be above 0')` for `i.ref.price <= 0n`. So that no reader throws on stored data, `planView`
(`domain/ib/view.ts:137`) treats a last close of 0 or below as none (`blocked: 'no-close'`); the stored references are above 0 already
(`referencePrice` line 46, `candleClose` line 29).

### 13. Tests and an import (141.4, 202.1)

- 141.4: a summer (EDT) case in `packages/market-data/test/premarket.test.ts` (the 04:30 bar of a July day is 08:30 UTC) and in the
  candle test for `candleClose` (the 04:00 candle of a July day starts 08:00 UTC; the existing case (g) of `ib-reference-candle.test.ts`
  covers it and is kept).
- 202.1: `etTime` and `todayEt` move from `wire/deps.ts` to a new `apps/server/src/domain/ny-time.ts` (with their two formatters);
  `wire/deps.ts` re-exports them, so its other importers (`http/routes/dashboard.ts`, `pipeline/evening-closes.ts`,
  `sim/ib-sim-prices.ts`) are unchanged; `domain/ib/reference-price.ts`, `domain/ib/order-day.ts` and `domain/ib/day-judgement.ts` import
  from `domain/ny-time`.

### 14. The simulator follows the real run on a day with no price

`simDay` (`sim/ib-sim-day.ts:46-48`) passes `storedRef` null when the day has no candle price, instead of a `last-close` row: the day's
plan is provisional on the last close, as a real run's is. Needed for `ib-sim-parity.test.ts`, whose no-candle day compares the logged
state of the real run (now provisional) with the sim's. The light column `refSource` stays `last-close` (`ib-sim-day.ts:75` maps every
source but `premarket` to it), so the result page's words do not change; the day detail shows the provisional plan and no `ref-fallback`
warning. Stored sims are never recomputed.

### 15. The data already stored, and the deploy

- No migration. `ib_reference_prices` rows with the source `last-close` stay. Past days' rows are read by nothing after this change (the
  log check reads the row's own state, readings read the order day only); only a row dated the deploy day matters, which makes that day's
  plans final on the last close as before. The owner has only test runs. Deploy note: deploy on a weekend or a holiday, or on a trading day
  before 04:15 or after 16:00 New York; otherwise, to put that day under the new rule, delete it by hand:
  `DELETE FROM ib_reference_prices WHERE source = 'last-close' AND trade_date = '<today>'`.
- Old `provisional` log rows stay and keep their meaning (not sent).
- 199.7, the owner's check on live mornings (E): the 04:30 message's reference against the broker's 04:30 price; on a morning with no
  pre-market price at 04:30, that one replacing message arrives (from the 04:33 candle step or the 05:00 pass), once, with the replace line
  and the reason line, and that the run page then reads final and `sent: 'same'`; on a morning whose candle comes after 09:30, that no
  message comes and the page shows `differs`.
- AGENTS.md: the bullets "The reference price of a day", "The IB job", "Try fetching the current price", the candle job (three IB steps
  now), the send after a recorded split, the provisional line and the candles smoke's days 11 and 12 are rewritten.

## How it works per layer (summary of the changed paths)

| Layer | File | Change |
| --- | --- | --- |
| Engine | `packages/strategies/src/ib/orders.ts` | guard (12) |
| Telegram | `packages/telegram/src/i18n-ib.ts`, `i18n-ib-assumed.ts`, `ib.ts` | texts, `replacesProvisional` (7) |
| Domain | `domain/ib/reference-price.ts` | `referencePrice` without last close; `storeReference` with `storedNow`; reading functions removed (1, 3, 4) |
| Domain / DB | `domain/ib/repo-types.ts`, `db/repos-ib.ts`, `test/ib-fakes.ts` | `insertIfAbsent` answers `{ row, inserted }` (4) |
| Domain | `domain/ib/order-day.ts` | `MORNING_PASS_AT` (2, 11) |
| Domain | `domain/ib/resend.ts` | `get` for readings; `logPlan` chooses `resend` or `provisional` by `MORNING_PASS_AT` and reads the replaced row; options `afterProvisional`, `sendProvisional` (2, 4, 7, 10) |
| Domain | `domain/ib/runs.ts`, `view.ts`, `day-log.ts`, `log-check.ts`, `fetch-reference.ts` | (3), (12), (7), (8), (11) |
| Domain | `domain/ny-time.ts` (new) | (13) |
| Pipeline | `pipeline/ib-day.ts`, `pipeline/price-bars.ts` | the pass's step, the candle step and its seam (4) |
| Wire | `wire/ib-premarket.ts` (new), `wire/ib-after-split.ts` | (4), (10) |
| HTTP | `http/routes/ib-reference.ts`, `http/routes/ib-log.ts` | (11), (8) |
| Sim | `sim/ib-sim-day.ts` | (14) |
| Web | `apps/web/src/i18n/en.json`, `ko.json` | `ib.provisional` (7) |

## Tests and the smoke: the measured blast radius

Measured on 3e05891 by grep over `apps/server/test`, `apps/web/src`, `packages/*/test` and `scripts`.

Existing unit tests that change:

| File | Why |
| --- | --- |
| `ib-reference-candle.test.ts` (7 `last-close`, 11 `referencePrice(`, 6 reading names) | new signature; cases (c), (e), (f) and the last-close answers go; `candleReferenceOpen` cases go |
| `http-ib-reference-candle.test.ts` (12 tests) | every reading that stores the candle from 07:30 now stores nothing; the cases move to the candle step's tests; its 2 `provisional` kind asserts become `resend` |
| `ib-fetch-reference.test.ts` | "at 08:00 the plan's own reading stores the 04:00 candle: stored" goes (decision 11) |
| `http-ib-reference.test.ts` | the too-early order (11) |
| `ib-day.test.ts` (lines 66, 69, `ref-fallback`) | no `last-close` row; the morning row is provisional |
| `ib-day-reference-candle.test.ts` (4 cases with no price, line 27's text) | provisional instead of `last-close`; "(pre-market price)" |
| `ib-day-expected-split.test.ts:183` | no `last-close` row |
| `ib-after-split-reference.test.ts` (2 `last-close`, 2 texts) | provisional send instead of a stored last close (10) |
| `ib-after-split.test.ts:152,156`, `ib-resend-changed.test.ts:145`, `http-ib-log.test.ts:217`, `http-ib-reference-candle.test.ts:93,101` | a provisional resend is a `resend` row from 04:30 of its order day and stays `provisional` before (2): each assert is checked against its clock (a test whose clock is on the order day from 04:30, such as `ib-after-split.test.ts`'s 10:00, now reads `resend`) |
| `ib-fakes.test.ts:164-180`, `db-ib.test.ts:231-235` | `insertIfAbsent` answers `{ row, inserted }` (4) |
| `ib-log-check.test.ts`, `ib-log-check-split.test.ts`, `ib-log-check-early.test.ts`, `ib-log-check-reverse.test.ts`, `ib-plan-expected-split.test.ts`, `ib-assumed.test.ts` | `checkLog` loses its third argument (8) |
| `ib-sim.test.ts:54` | the no-price day is `provisional-close` (14) |

Kept as they are: the fixtures that insert `last-close` rows by hand to test old data (`ib-view.test.ts:52-55`, the split recorder tests,
`db-ib.test.ts`, `db-price-splits.test.ts`, `price-split-fakes.test.ts`, `ib-fakes.test.ts`); the job fixture's default pre-market price
(`ib-day-fixture.ts:40`, 101_000n) keeps every other job test final. No web test asserts the changed texts (`ib.provisional` appears only
in `IbOrdersPanel.tsx` and `IbLogState.tsx`). The candle job's tests inject `afterCandles` only in `price-bars-collect-gained.test.ts`; the
new step returns 0 without the IB repositories, as `resendAfterCandles` does.

The smoke:

- `scripts/e2e-ib-candles-end.ts` day 11 (lines 98, 105) becomes the story of this change: the 04:30 request has no price, the morning
  message is provisional (`ib-ref-provisional-close`, the new `ib-provisional`) and nothing is stored; the 04:33 candle run stores the
  04:00 candle, its reference step stores its close as `premarket` and sends one message (compared whole: head, `ib-orders-replace`,
  `ib-orders-replace-provisional`, `ib-ref-premarket`), a `resend` row stamped 04:33; the 05:00 pass sends nothing; both rows check
  `same: true`; a gained day that changes nothing sends nothing (kept).
- Same file, day 12 (lines 122-133): the run is paused through the morning; the 04:33 step stores the reference for the paused run's
  ticker and sends nothing; resumed at 07:15 the plan is final at once (the 07:29 / 07:30 asserts go); "Resend" sends on it.
- Day 13 is unchanged (no candle run that day; the button stores the provider's price).
- `scripts/e2e-ib.ts` day 6 (lines 147-148): provisional on the last close, `ib-provisional` and no `ref-fallback` line, nothing stored.
  The default `PRE` of `e2e-ib-kit.ts` also lacks days 8, 11, 12 and 13: where the story's point there is not the reference, the builder
  gives the day a pre-market price equal to its last close (the orders do not move; the reference line reads "pre-market price"), so that
  the later sends of those days, which need a final plan, stay as they are; `e2e-ib-end.ts` and `e2e-ib-splits.ts` are checked with it.
- `e2e-ib-fills-msg.ts`, `e2e-ib-reverse.ts` and `e2e-ib-splits.ts` build `ib-ref-premarket` through `t(...)`, so the new text needs no edit.
- The other IB stories pass a pre-market price for each of their days and are not affected; `demo-seed*` likewise.

## New tests (minimum)

- `referencePrice`: never stores without a real price; candle after a failed fetch; the stored row first (1).
- `storeReference` and `insertIfAbsent`: `storedNow`/`inserted` true for the writing call only; two calls at once, one true (4; the DB test
  in `db-ib.test.ts` too).
- `planRun`: no price → `morning` row with `provisional: true`, no reference stored; a later pass with a price → one `resend` row with the
  reason line, sent once; a third pass sends nothing; a paused run on the ticker stored for nothing sent; a pending ticker neither stores
  nor sends (4, 5).
- The pass's order (call B): at 05:00 run A (sent provisional at 04:30) and run B (not served yet, no close at 04:30) on one ticker, a
  price found: the step stores before the loop and replaces A once, the loop plans B final on the stored row and asks the provider no more.
- `referenceAfterCandles`: outcome `stored` before 09:30 replaces once; at 09:30:00 stores and sends nothing; outcome `split-pending` or
  `terms-changed` stores nothing; after 16:00 nothing; waits for a running pass; `stillCurrent` false stops it; a throw is logged under
  `[ib-reference]` and the after-candles step still runs (4, 5).
- Call B: a reference already stored when the step runs (by a pass, the button or an earlier candle run): nothing sent, whatever the plan.
  The same-lines case: the 04:33 step stores the price, the lines equal the provisional ones, nothing sent; a fill typed at 07:00 then
  changes the plan; the 07:03 to 09:03 candle runs and the 05:00 to 07:00 passes send nothing (`sent: 'differs'` on the page) (4, 6).
- `resendIfChanged`: `afterProvisional` with a final newest sent row is null; `sendProvisional` sends a provisional plan (4, 10).
- `logPlan`'s kind (call A): a provisional Resend at 04:29:59 of the order day and one at 20:00 the evening before (order day tomorrow)
  are `provisional` rows, and the 04:30 pass then plans, checks and sends the run (a `morning` row, the message); a split-pending ticker
  that morning still gets its skipped row and message, and a safety-net split hold still pauses the run; a provisional Resend at 04:30:00
  of the order day is a `resend` row and the pass skips the run; a final Resend is `resend` at any hour (2).
- `renderIbOrders`: the reason line after the replace line, only with `replacesProvisional`; the new `ib-ref-premarket` text (7).
- `checkLog`: a provisional row checks same after a reference is stored; a `premarket` row is judged by its own price (8).
- Readings: the run detail and `orderDayPlan` store nothing at any hour with a candle stored (3).
- The route: `too-early` before 04:30 with no wait and no `askSplits` call (11).
- `ibPlan` throws for a reference of 0; `planView` with a last close of 0 is `no-close` (12).
- `fetchPreMarketPrice` and `candleClose` in summer time (13).
- `ib-sim-parity.test.ts` stays green with decision 14.

## Calls made in this design (the owner checks these while reading)

Decided by the owner on this design's questions (recorded above as the owner's decisions 5 and 6): readings never store (3), and the send
after a recorded split with no price sends provisional orders (10).

The controller's calls:

1. A provisional plan that goes out on its order day from 04:30 is a `resend` row (2).
2. **A** (after the builder's check): a provisional send made before 04:30 of its order day, or on an earlier day, stays a `provisional`
   row, so the 04:30 pass still plans and checks the run (2).
3. **B** (after the builder's check): only the call that stored the day's reference replaces orders by itself (4).
4. Equal order lines are not sent again (6).
5. The button keeps sending the replacement after 09:30 (11): the owner's own press.
6. The candle step stores for paused runs' tickers too and sends to active runs only (4).
7. The pass's step runs before the run loop in every pass; in the 04:30 pass it only stores (4).
8. A blocked plan pressed before 04:30 reads `too-early` (11).

## Questions only the owner can answer

- None left on the rules. The Korean texts of decision 7 need the owner's eyes at review (E).

## Left open

- After a settle, a confirm or a gained day, a provisional plan is still not sent (non-goal); a candidate for G6 if provisional days
  turn out to last.
- A replacement whose send failed, or a run blocked at the moment the price was stored, is not sent again by itself (call B); the page and
  "Resend" cover it.
- The 04:30 boundary of call A is a clock, not "the pass has served this run": a Resend in the seconds the 04:30 pass is still running
  can pre-empt that run's checks for the day (decision 2, known limit).
- The type value `last-close`, the engine's `ref-fallback` warning and the split recorder's rewrite of a `last-close` row become reachable
  only through rows written before the deploy; their removal is a cleanup for G3/G14.
- A split older than the candle answer's range that stays pending is not seen by the candle step (decision 5, known limit).
- The basis of a provisional reference after "fix shares and price" with no split row (195.6, first half): G4.
