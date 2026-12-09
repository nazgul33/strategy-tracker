# IB on safe candles and a true calendar (G11a) — Design

Owner's decisions, 2026-12-09; fix group G11a of the IB issue triage (`main` at d1ffd5a, which holds G1 to G10). G11 ("candles and calendar") is built
as three groups; this one is sub-groups A ("IB reads candles safely") and B ("the trading calendar") of the recon. Items: 201.13, 201.14, 201.10,
201.16 (#201), 202.5, 202.6 (#202), 133.3 (#133), an unscheduled market closure the calendar does not know (#249), and the early-close leftover of
#238. The recon is `/tmp/opencode/g11-recon.md` (not committed); every finding this spec relies on was checked again at d1ffd5a and is restated
where used.

## Intent and why

Since #198 the stored 30-minute candles move Infinite Buying books: `judgeDay` (`apps/server/src/domain/ib/day-judgement.ts`) turns a candle whose
high reaches a take-profit into an assumed sale, with a Telegram line. Nothing in IB checks that the candles are in the same share terms as the
stored closes: after an unreported split and "Start again" the refetched candles of earlier days are in the provider's new terms, and a 1-for-10
reverse split makes every open day's take-profit look reached. Around that sit smaller faults of the same feature: a replacement row stamped with
the clock of its request's start, the take-profit step writing its marks without the run lock, and a take-profit screenshot confirmed on a day not
counted yet stored "before the close" whatever the candles say.

The calendar side: `dayInfo` (`packages/calendar/src/index.ts`) is the committed table `NYSE_YEARS` (2024 to 2028). A closure announced late (a
day of mourning) is unknown to it unless the owner edits the table, and outside the covered years every weekday counts as open. Mean reversion
already stops on a disagreement with an outside calendar (`calendarCrossCheck`); the 04:30 IB job does not ask it and sends orders on such a day.

After G11a:
- candles that disagree with a day's stored prices are not used for that day; the day is judged as a day without candles, and the server log says so
  once;
- the "Start again" dialog says what it does to Infinite Buying;
- a `resend` row carries the moment of its insert; `NyNow.at` is required;
- the take-profit step's marks change under the run lock;
- a take-profit screenshot confirmed on a day not counted yet takes the place the candles give it;
- the 04:30 IB job sends no orders on a day the outside calendar says is closed, and tells the owner once; the outside calendar is asked once a
  day for all strategies;
- the December nudge names the missing year, and a year missing from the table is warned about every trading morning;
- on an early-close day the order day moves at the early close, not at 16:00.

## The owner's decisions (binding)

1. **Split**: G11 is three groups; this is G11a (A and B). G11b (candle job health and messages, the split calendar reader) and G11c (collector
   guards) come later; their items are named under Left open only where G11a touches them.
2. **Q1 (unscheduled closure)**: (a). The owner adds such a day to `NYSE_YEARS` and redeploys, as was done for 9 January 2025. In addition the 04:30
   IB job uses the outside calendar cross-check that mean reversion uses (`packages/calendar/src/crosscheck.ts`): when it answers
   `remoteOpen === false` (only; an error or an agreeing answer never holds), no IB orders are sent that day and the owner is told. No Settings list
   of closures.
3. **Won't fix**: 201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6, 191.9 to 191.12; 191.13 is fixed by #198. Not in this spec but for
   one line under Left open.
4. **The day after an unknown closure (asked after the builder check)**: accepted. If the calendar file is not updated in time, the next
   trading day's orders wait for a close of the closed day that never comes (later passes may pause the run for a suspected split); the
   closed-day message asks the owner to add the day and redeploy before the next 04:30. No extra handling (a known limit).
5. **When the outside calendar is asked (given at the plan's review)**: the cross-check is skipped only when there is no run at all: no active or
   paused run of any strategy (MR, VR or IB). This holds for the IB passes and for the 07:30 morning (which today asks it even with no run).
   An IB pass with no IB run of its own still asks it when another strategy has a run, but holds nothing and sends no `ib-market-closed`.

## The controller's rulings (binding)

- **C1 (201.13)**: a candle-versus-stored-prices guard at the single IB chokepoint, `judgeDay`. A day's candles that disagree with its stored close
  (and daily high) beyond loose tolerances are not used; the day falls back to the daily-high rule (or `uncertain` where it was candle-only); one log
  line per dropped day. Settled days are not re-judged. An early day (no close yet) is said exactly (decisions 1 to 3).
- **C2 (201.14)**: the restart dialog tells the owner that open days fall back to the daily high until candles are fetched again (decision 4).
- **C3 (201.10, 202.6)**: a `resend` row is stamped at insert; `NyNow.at` is required (decision 5).
- **C4 (201.16)**: the take-profit step's mark write happens under the run lock, or a justified equivalent (decision 6).
- **C5 (202.5)**: the early judgement feeds the confirm's place (decision 7).
- **C6 (133.3, #238)**: the December nudge names the missing year; whether jobs warn when today is outside `NYSE_YEARS` and what MR and VR do
  (decision 10); #238's early-close order day only if small and safe (decision 11).
- **C7**: no migration (decision 12).

Each ruling is marked "the controller's call" where it is applied, with its cost if wrong; the calls made here are marked "my call", each with its
cost if wrong.

## Goals

- `judgeDay` uses a day's candles only when they agree with the day's stored prices (a day with a stored close) or with the previous stored close (a
  day without one); otherwise it judges the day with no candle and logs `[ib-candles] dropped ...` once per process, ticker, day and reason.
- `settings.bars.restartBody` (en/ko) names the Infinite Buying effect.
- `logPlan` stamps its row with the clock read at the insert, never earlier than the day's newest sent row; `NyNow.at` is a required field.
- `notifyIbTakeProfit` and `withdrawTakeProfits` change `ib_day_notices` marks only under the run's lock, claim first and undo on no delivery.
- A take-profit screenshot row of a day not checked yet is confirmed with the place of the day's candle judgement when there is one.
- `runIbMorning` answers `market-closed` and sends one `ib-market-closed` line when the outside calendar says today is closed; one cross-check
  request a trading day serves IB and the 07:30 morning.
- `december-nudge` becomes `december-nudge-missing` (names the year) or nothing; `calendar-uncovered` is sent each trading morning of a year
  `NYSE_YEARS` lacks.
- `orderDay` and `fillDay` turn at `sessionCloseOf(today)`.

## Non-goals

- Anything of G11b or G11c: the candle job's states and messages, its ticker list and labels (#236), the persisted outcomes, the split calendar
  reader, the collector's guards (189.x, 196.x). G11a's guard reads what the store holds; it changes nothing in it.
- A Settings list of extra closures (Q1 (b)); any change to `dayInfo`'s answers or to the table's shape.
- An owner-visible "candles disagree" marker on the web pages (decision 3; Left open).
- The rest of #201 and #202 (gained days in memory, overtaking replacements, the reference price, the code leftovers and the smoke gaps listed
  there): other groups.
- Any change to `packages/strategies`; `IB_ENGINE_VERSION` stays 5 (the engine's rules are unchanged; only what the server hands it changes).

## Constraints

- **No migration** (decision 12).
- **No source file over ~300 lines.** The guard goes to a new `apps/server/src/domain/ib/candle-check.ts`; `day-judgement.ts` (61 lines) gains
  a few lines.
- **The e2e kits and the unit fakes keep working**: `crossCheck` fakes answer `{ agree: true }` (no `remoteOpen`), so nothing they drive holds.
- **No extra provider request** beyond the cross-check, which drops from one a morning to one a day in total (decision 9).

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 201.13 | 1, 2, 3 (C1) | Built: the guard in `judgeDay` |
| 201.14 | 4 (C2) | Built: the dialog's text (en/ko) |
| 201.10 | 5 (C3) | Built: the stamp at insert |
| 202.6 | 5 (C3) | Built: `NyNow.at` required |
| 201.16 | 6 (C4) | Built: the marks under the run lock (the run page's lock-free read stays; Left open) |
| 202.5 | 7 (C5) | Built |
| unscheduled closure (#249) | 8, 9 (Q1) | Built: the IB job heeds the cross-check; one request a day |
| 133.3 | 10 (C6) | Built: the nudge names the year; a daily warning while today's year is missing |
| #238 early close | 11 (C6) | Built: `orderDay`/`fillDay` turn at the early close |
| 201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6, 191.9–191.12; 191.13 | — | Won't fix; fixed by #198 (Left open) |

## Decisions

### 1. A day's candles must agree with its stored prices (C1; 201.13)

**Where.** Every IB reader of candles goes through `judgeDay`: the assumption (`dayOf` in `apps/server/src/domain/ib/assumed.ts`), the early days
(`earlyDaysOf`, `apps/server/src/domain/ib/assumed-early.ts`), the labels of waiting screenshot rows (`loadDaysExpected`,
`apps/server/src/domain/ib/pending-days.ts`) and the take-profit lines (`settledTold`, `withdrawTakeProfits`,
`apps/server/src/wire/ib-take-profit-notice.ts`). The reference price reads the 04:00 candle, not `judgeDay`, and is left alone (as the recon
asks). So one check in `judgeDay` covers every IB use.

**The check** (a new pure function `candlesAgree`, `apps/server/src/domain/ib/candle-check.ts`). The day's candles are those `judgeDay` already
keeps (`tradeDate === date`), each candle's high **and close** read in the day's own share basis exactly as today's high is
(`ibCloseAt({ date, close }, priceSplits, date)`). Against the day's stored close `C` and high `H` (`dayPrices`, the same basis; `H` null when no
high counts), the candles agree when every test that applies passes:
- **A, the high** (applies when `H` is not null and the day has a `regular` candle): the highest `regular` high is at most `H × 1.02`
  (`maxHigh × 50 ≤ H × 51`, integer myriadths). One-sided on purpose: the regular candles' highest high was measured *below* the daily high on many
  days (assumed.md, rule 2), and that direction never drops a day. Pre and post candles are not in the daily high and are not tested here.
- **B, the close** (applies when the day's last regular candle is stored, the one starting 30 minutes before `sessionCloseOf(date)`: 15:30, or
  12:30 on a 13:00 close): its close is within 2% of `C` (`|c − C| × 50 ≤ C`). A day missing its last regular candle is not tested on an earlier one
  (an earlier half hour can be 2% away on a volatile day).
- **C, the terms** (applies whenever the day has a candle): no candle's close, of any session, differs from `C` by a factor of 1.4 or more either
  way: the collector's own line for a change of terms, reused as is (`differs` in `apps/server/src/market/price-bar-terms.ts`). It covers the days
  A and B cannot test (no regular candle, no last half hour).

**Why these numbers (the controller's 2% / 2%, kept).** A wrong-terms day differs by the split's factor: the smallest split a calendar lists is
around 1.25 (5-for-4), reverse splits are 1-for-5 and beyond, so any factor the guard must catch is far outside 2%. A right-terms day differs from
its stored prices by the closing auction (a few tenths of a percent on the tracked ETFs), a provider's late revision of the close (G9's changed
closes: cents) or the one-cent high of 191.13 (in the safe direction). 2% sits well between. Test C is looser (1.4) because it also reads pre- and
post-market candles, which can move far from the close on a real day. Cost if wrong: a real day whose closing auction moved more than 2% from the
15:30 candle's last trade is judged without candles: its take-profit is then judged by the daily high (rule 2: a dropped day has no regular candle, so any row's time), and is `uncertain`
when the high does not reach the price; the log line names it. (Corrected at Task 1's review: an earlier wording said "row sent before 09:30".)

**When they do not agree** `judgeDay` hands the engine no candle for that day (`bars: []`). The engine's own rules then give exactly the judgement
of a day with no stored candle: rule 2 (the daily high, "seen" `day-high`) for a single part sent before 09:30 or a day with no regular candle,
else `uncertain` (no rule 3 without post candles). That is assumed.md's "a day with no stored candle is judged by the daily high alone". `DayJudged`
gains `candles: 'used' | 'none' | 'dropped'` (the tests and the log read it; no caller branches on it).

**Settled days are not re-judged.** `loadIbParts` reads no candle of a day with an `ib_settled_days` mark (other than the order day), so a settled
day's books never read candles at all; a day settled by a booked fill counts its booked fill, not a judgement. The guard therefore moves only open
days. The two readers that judge a settled day (`settledTold` and `withdrawTakeProfits` for today) only choose a Telegram line, and the guard
applies to them the same way, so a line is never told from candles the books would not use.

**The inputs.** `judgeDay`'s input gains `ticker` (for the log) and `before` (decision 2). Its callers pass the run's ticker.

- Code: `apps/server/src/domain/ib/candle-check.ts` (new: `candlesAgree`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`, `DayJudged`),
  `apps/server/src/domain/ib/session-close.ts` (`sessionCloseOf`), `apps/server/src/market/price-bar-terms.ts` (`differs`), the four callers above.
- Tests: `apps/server/test/ib-candle-check.test.ts` (new): each test alone at its edge (2% exactly passes, one myriadth more drops; 1.4 exactly
  drops, as the collector's `differs`), test A one-sided (candles below `H` by 5% pass), B skipped without the last half hour, B on a half day reads the 12:30 candle, C on a
  pre-only day, a day before a recorded split read in its own basis (a 2-for-1 recorded after the day: candles and close both halved, agree);
  `apps/server/test/ib-day-judgement.test.ts`: a 10× day (the 201.13 case) is judged `day-high` when `H` reaches the price (any row time: a dropped
  day has no regular candle), `uncertain` when it does not, `candles: 'dropped'`; an agreeing day unchanged. **Fixtures**: several unit fixtures give a candle a high
  above the stored daily high or a close equal to its high (`apps/server/test/ib-day-judgement.test.ts`, `apps/server/test/ib-candles-fixture.ts`
  and their users, listed by a run of `bun test` after the change). Each is made consistent (the candle's close set near the stored close, the
  stored high at or above the regular candles' highs) with its intent unchanged; a test whose intent needs an inconsistent day is rewritten to
  expect the drop.

### 2. A day with no stored close checks its candles against the previous close (C1)

An early day (the order day before its close, the day not counted yet, a `no-close` day: `earlyDaysOf`, and `dayOf`/`loadDaysExpected` for a day
with sent orders and no close) has no `C` to compare with, and is judged by its candles alone: the guard there is the only thing between a
wrong-terms candle and an assumed sale.

**The rule.** `judgeDay`'s `before` is the newest stored close dated before the day (`{ date, close }`), read in the day's basis
(`ibCloseAt({ date: before.date, close }, priceSplits, date)`, so a split recorded between the two days is applied). With `before`, only test C
applies, against that close (no candle's close `differs` from it). A helper `closeBefore(closes, date)` (in `candle-check.ts`) answers it from
the closes the caller holds: `parts.closes` for the assumption, the early days and the told line; `loadDaysExpected` widens its one close read to
start ten calendar days before its first day (`addDays(days[0], -10)`) so the previous session is in it.

**With no stored close before the day at all** (a ticker's first session) the candles are used as today. My call; cost if wrong: none found, since
a run's first orders need a previous close and there is no older candle in other terms to compare.

What it catches: the reverse split of 201.13 seen from the day after it (candles in the new terms, the previous close in the old: a factor of 5 or
more). What it does not: a move of the share price above 40% within a day against the previous close drops the early judgement for that day
(cost: the early sale is assumed only once the close is stored, when decision 1's tests run against the real close; on the tracked leveraged ETFs
such a day is rare and a take-profit is reached long before).

- Code: `apps/server/src/domain/ib/candle-check.ts` (`candlesAgree`, `closeBefore`), `apps/server/src/domain/ib/day-judgement.ts` (`judgeDay`),
  `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`),
  `apps/server/src/wire/ib-take-profit-notice.ts` (`settledTold`, `withdrawTakeProfits`).
- Tests: `apps/server/test/ib-candle-check.test.ts`: `closeBefore` skips the day itself and a later day, reads across a holiday; a 10× order day
  with a 9.00 previous close is not early (`apps/server/test/ib-assumed-early.test.ts`); a 1.3× pre-market candle still is; a `no-close` day's early
  sale dropped the same way (`apps/server/test/ib-assumed-early-no-close.test.ts`).

### 3. A dropped day is logged once (C1)

`judgeDay` runs on every read of a run (pages, the Telegram status, the steps), so a plain log line would repeat on every page load. The guard logs
through a small memory in `candle-check.ts`: a `Set` of `ticker|date|reason` keys, emptied when it reaches 1,000; a key not in it is logged and
added. The line (English, server log only):

`[ib-candles] dropped IBXX 2027-10-19 (close): stored close 10.0000, last regular candle 100.0000; judged without candles`

with `reason` `high` (`stored high H, regular candles' high M`), `close` (as above), `terms` (`stored close C, a candle's close c`) or `before`
(`previous close of D P, a candle's close c`), the first failing test in that order. So one line per dropped day and reason per process; after a
restart it is logged once more. My call: no owner-visible marker (the Cycles and Pending tabs show the day as judged by the daily high or
uncertain, their existing wording); cost if wrong: the owner sees a day-high or uncertain day without the reason unless he reads the log (Left
open).

**What the owner sees** when a day is dropped:
- the Pending tab and the Cycles tab show the day's take-profit "seen at the day's high" (rule 2) instead of a candle's time, or the day's
  existing uncertain state, and the books, the run list and the dashboard move with it;
- a take-profit line told for that day from the candles is taken back by the next run of the take-profit step or of the close hook
  (`ib-take-profit-withdrawn`, `ib-take-profit-withdrawn-day`, unchanged texts), when the day's high does not reach the price either;
- when the order day's plan changes, the run page shows `ib.ordersDiffer`; the orders are sent again by the paths that send today (decision 13).

### 4. "Start again" tells what it does to Infinite Buying (C2; 201.14)

"Start again" (`POST /api/price-bars/:ticker/restart`, `priceBarRepo.restart`) deletes every candle of the ticker. Until the collector stores them
again, every open Infinite Buying day on it is judged as a day with no candle: by the daily high (rule 2) or `uncertain`, and an early day is not
early. The next 30-minute fetch is a `60d` backfill (the restart clears the mark), allowed from 08:00 New York at most two tickers a run
(`BACKFILL_FROM`, `BACKFILLS_PER_RUN`): within half an hour on a trading day after 08:00, else at the first run from 08:00 of the next trading day.
When they are stored, the gained days re-judge and the changed orders are sent again by the existing step (`resendAfterCandles`).

The dialog's body (`settings.bars.restartBody`, `apps/web/src/components/PriceBarRestartDialog.tsx`) gains one sentence at its end (Texts below).
No code change. My call: one sentence for every ticker, whether or not an IB run holds it (the dialog does not know); cost if wrong: a sentence
that does not apply to a ticker no run holds.

- Code: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`settings.bars.restartBody`).
- Tests: the existing dialog test reads the key; no new test (a catalog parity test covers both languages).

### 5. A `resend` row's moment is its insert's (C3; 201.10, 202.6)

**Today.** `logPlan` (`apps/server/src/domain/ib/resend.ts`) stamps the row with `deps.now.at`, the `NyNow` its caller built at the start of the
request or step (`nyNowOf(deps)`), and inserts it later under the run lock, after reading the parts and planning. Two requests can then insert rows
whose ids ascend and whose moments do not, and the window rule (`dealt`: a candle belongs to the last row written before its end) hands a candle
to the later row from its earlier stamp. `NyNow.at` is optional; a literal without it makes `logRow` leave `at` out and the database's clock stamp
the row.

**The change.**
- `NyNow.at` becomes required (`apps/server/src/domain/ib/order-day.ts`). `nyNowOf` already sets it. The dashboard's own `nyNow`
  (`apps/server/src/http/routes/dashboard.ts`, which writes no row) is replaced by `nyNowOf(deps)`. Every test literal gains `at` (the epoch
  seconds of its date and time; a helper `nyAt(today, time)` in the test kit builds it).
- `IbReadDeps` (`apps/server/src/domain/ib/runs.ts`) gains `clock?: () => number`: the writer's clock in whole epoch seconds, read again at the
  insert. A helper next to `nyNowOf`, `ibNowOf(deps)`, answers `{ now: nyNowOf(deps), clock: () => epochSeconds(deps.now) }` from the one clock
  source, and every production builder of an `IbReadDeps` that can reach `logPlan` (the IB routes, the after-steps in `apps/server/src/wire/`,
  `sendAgain` in `apps/server/src/pipeline/ib-day.ts`, the start-up check) spreads it in place of `now: nyNowOf(deps)`.
- `logPlan` stamps `max(clock?.() ?? now.at, newest)` where `newest` is the largest `sentAt` among the plan day's sent rows in the parts it just
  read under the lock (`read.parts.sent`), so a row is never stamped before a row already written for its day. The 04:30 pass already stamps
  `epochSeconds(deps.now)` inside its lock and is left as is.

My call: the optional `clock` with the fallback to `now.at`, over a second required field; cost if wrong: a builder missed in the switch stamps its
request's start (seconds early, as today), still never before the day's newest row. A test pins that the HTTP resend route and `resendAfterCandles`
stamp the insert's moment.

`skipped` and `paused` rows keep the database's clock: no candle window reads them.

- Code: `apps/server/src/domain/ib/order-day.ts` (`NyNow`, `nyNowOf`, `ibNowOf`), `apps/server/src/domain/ib/runs.ts` (`IbReadDeps`),
  `apps/server/src/domain/ib/resend.ts` (`logPlan`), `apps/server/src/http/routes/dashboard.ts`.
- Tests: `apps/server/test/ib-day-sent-at.test.ts`: a clock that advances 5 seconds between the request and the insert stamps the later moment; a
  clock behind the day's newest row stamps the newest row's moment; two concurrent resends of one run give rows whose moments ascend with their ids.
  `bun run typecheck` fails on a literal without `at`.

### 6. The take-profit marks change under the run lock (C4; 201.16)

**Today.** `notifyIbTakeProfit` and `withdrawTakeProfits` (`apps/server/src/wire/ib-take-profit-notice.ts`) read the run's parts, decide, broadcast
the line and only then put or remove the `ib_day_notices` mark, all without the run lock. Two of them can overlap (the candle job's step, the close
hook's withdrawal in `apps/server/src/wire/ib-after-closes.ts`, a taken-over step) and both tell, or one tells while the other withdraws; and a
settle or confirm can land between the read and the mark.

**The change (my call, the controller's "justified equivalent").** Holding the lock across the Telegram send would block the owner's writes on
that run for as long as Telegram takes; every other IB sender logs under the lock and sends after it. So the marks are claimed under the lock and
undone if the line reaches nobody:
1. Under `withRunLock(run.id)`: read the marks, load the parts, judge, decide every line (the withdrawals, then today's told line), and change the
   marks first: `remove` each withdrawn day's mark, `put` today's mark for a told line.
2. After the lock: broadcast each decided line.
3. A line whose broadcast recorded no copy (`recorded < 1`) is undone under the lock again: the told line's mark removed, a withdrawn day's mark put
   back, so the next run tries again as today.

The rule "a line that reached nobody is tried again" stands; the new cost: a crash between steps 1 and 3 loses that one line (the mark says told),
where today a crash before the mark could tell it twice. Cost if wrong: one missing Telegram line in a crash window of a second; the run page
still shows the day.

The run page's own lock-free read (201.16's second half) stays as `/status` reads: it writes nothing (Left open). Neither caller is inside a lock
today, so the non-reentrant lock is safe; the plan test pins that `withdrawTakeProfits` is never called from a locked section.

- Code: `apps/server/src/wire/ib-take-profit-notice.ts` (`notifyIbTakeProfit`, `withdrawTakeProfits`), `apps/server/src/domain/run-lock.ts`
  (`withRunLock`).
- Tests: `apps/server/test/ib-take-profit-notice.test.ts`: two steps started together tell one line and leave one mark; a withdrawal and a tell
  racing on one day leave the state of the one that ran second; a broadcast that records nothing leaves no mark (told) or the mark back
  (withdrawn); a settle waiting on the lock runs after the marks are claimed.

### 7. A take-profit confirmed on a day not counted yet takes the candles' place (C5; 202.5)

**Today, checked.** A waiting screenshot row of a day with sent orders and no stored close is labelled `not-checked` (`labelUnchecked` in
`apps/server/src/domain/ib/pending-labels.ts`): it is matched to a sent order of its kind with no outcome and no `place`. `listIbPendingPlaced`
(`apps/server/src/domain/ib/pending-list.ts`) gives `judged` only for an order with outcome `filled`, so a single confirm (`confirmIbPending`,
`apps/server/src/domain/ib/pending.ts`) books the fill with the typed rule of `placeOfFill` (`apps/server/src/domain/ib/fill-place.ts`):
`before-close` for a normal take-profit, whatever the candles show. Such a row exists from 16:00 until the evening close is stored, or longer on a
`no-close` day. "Confirm all" attempts only `as-expected` rows and never books a `not-checked` one.

**The change.** `loadDaysExpected` already judges that day with no stored close (`judgeDay` with `stored` undefined: the candles alone, the same
judgement as `earlyDaysOf`, now with decision 2's check). For a day not checked yet it keeps the judgement: `IbDayExpected` gains
`judgement?: IbTakeProfitJudgement | null`. `labelUnchecked` sets `place` on the matched order when that order is the judgement's own order
(identity, as `ibJudgedOrders` compares) and the judgement is `filled` with a candle seen. `listIbPendingPlaced` then answers
`judged = row.place` for a matched take-profit with a `place`, whatever its outcome (filled, or none on a day not checked yet). The confirm's existing
condition (the saved kind is the matched order's kind) keeps applying.

So a take-profit screenshot of the order day confirmed at 16:30 is stored `after-close` when the reaching candle was a `post` one and
`before-close` when it was `pre` or `regular`; with no candle reaching it (or candles dropped) the typed rule stands as today. The label stays
`not-checked`; nothing the owner reads changes but the stored place, which orders the day's fills for the average price.

The early judgement is the same function on the same inputs as `IbAssumption.early` for that day, so the confirm's place and the run page's early
sale cannot differ. My call: read it through `loadDaysExpected` rather than the assumption (one read already made for the labels); cost if wrong:
none, the inputs are equal.

- Code: `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/domain/ib/pending-labels.ts` (`IbDayExpected`,
  `labelUnchecked`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`).
- Tests: `apps/server/test/ib-pending-confirm-place.test.ts` (new): on the order day after 16:00 with no close, a take-profit row confirmed with a
  `post` candle reaching the price is stored `after-close`, with a `regular` candle `before-close`, with no reaching candle `before-close` (typed
  rule), with a 10× candle (dropped) `before-close`; a buy row of that day is stored at the close as today.

### 8. The 04:30 IB job heeds the outside calendar (Q1)

**Where.** `ibMorningPass` (`apps/server/src/pipeline/ib-day.ts`), every pass (04:30, 05:00, 06:00, the slots to the cutoff, the start-up pass),
after `isTradingDay(today)` and after the run list (and, for a late pass, after the served runs are left out, so an `idle` pass stays `idle`), and
before `askForSplits`: when there is a run to serve, `deps.crossCheck(today)`. A throw counts as an error.

**The rule.** When the answer has `remoteOpen === false` (only: an error, an unreadable answer or an agreeing one never holds):
- the pass serves no run: no day-log row of any kind (no `morning`, `skipped` or `paused` row), no day hold, no provider request, no
  `ib-unsent-final` at the final pass;
- the owner is told once a day: `ib-market-closed` (global, `notifyDay(deps, null, ..., 'ib-market-closed')`, once per day by `noticeOnce(repos,
  'market-closed|' + today)`);
- the pass answers a new `IbMorningResult`, `'market-closed'`; the cron's log line reads `ib morning: market-closed` (`ibMorningLine` prints a
  string as is).

The owner's way out when the outside calendar is wrong: "Resend to Telegram" on each run's page sends the day's orders (a `resend` row); later
passes leave a served run alone, as today. My call: no row for the day; cost if wrong: the run's Orders tab shows nothing for the day, as for a
holiday, which is what the day is when the outside calendar is right.

**What happens next, and why the message names the redeploy.** The table still says the day was open. Without the owner's edit the next trading
day's plan needs this day's close, which never comes: the early passes skip the run `no-data` (one message and a day hold), and from 07:00 the late
passes' `missing` trigger can pause it for a suspected split (`splitSuspected`); G9's 19:00 and 07:30 lines name every ticker as missing its close.
Once the day is in `NYSE_YEARS` and deployed, `prevTradingDay` skips it and all of that stops. The message therefore asks for the edit before the
next 04:30. The other strategies already stop that day: the 07:30 morning sends `warn-conflict` and plans nothing.

**The day's books when the owner does nothing.** The day has no sent row, so nothing is assumed for it; it is a trading day in the replay (T and
the reverse-mode day counts count it) until the table says otherwise. A table edit for a past day is retroactive in every replay, as the recon
warns; for a day with no orders and no close that moves nothing booked.

- Code: `apps/server/src/pipeline/ib-day.ts` (`ibMorningPass`, `IbMorningResult`), `apps/server/src/pipeline/ib-morning-state.ts` (`noticeOnce`),
  `packages/telegram/src/i18n.ts` (`ib-market-closed`).
- Tests: `apps/server/test/ib-day-market-closed.test.ts` (new): `{ agree: false, remoteOpen: false }` → `market-closed`, no row, no provider
  request, one message; a second pass that day sends nothing more; `{ agree: true, error }` and `{ agree: true, remoteOpen: true }` → the pass runs
  as today; a throwing `crossCheck` → the pass runs; no run of any strategy → no cross-check asked (owner decision 5); a run resent by hand then counts as served.

### 9. One cross-check request a day (request cost)

Today the 07:30 morning asks `howmanytradingdays.com` once (4-second limit). Decision 8 would add one request per IB pass (up to 20 a day on a slow
day). Instead `main.ts` wraps the one `calendarCrossCheck` in a per-day memory, `crossCheckOncePerDay(check)` (new,
`apps/server/src/pipeline/cross-check.ts`): it keeps the newest date's answer when the answer has a `remoteOpen` (a real answer, agreeing or not)
and asks again for an answer with an error, so an outage at 04:30 is asked again at the next pass. Both the IB passes and the 07:30 morning (and the
manual morning trigger) read `DayDeps.crossCheck`, so a normal trading day costs one request at 04:30 and the 07:30 morning reads the same answer.
A day the site is down costs one request a pass while it is down (each with its 4-second limit), as the morning does today.

Consequence: a "closed" answer at 04:30 is also mean reversion's answer at 07:30 (`warn-conflict`), and an "open" answer at 04:30 is not asked
again at 07:30. My call; cost if wrong: a closure the site learns of between 04:30 and 07:30 is missed by both (it would have been missed by IB
anyway, whose orders went out at 04:30).

- Code: `apps/server/src/pipeline/cross-check.ts` (new: `crossCheckOncePerDay`), `apps/server/src/main.ts`.
- Tests: `apps/server/test/cross-check-once.test.ts` (new): two calls for a date → one request; an error answer → asked again; a new date → asked
  again and the old answer dropped.

### 10. The calendar's covered years (C6; 133.3)

`@st/calendar` gains `isCoveredYear(year: string): boolean` (`year in NYSE_YEARS`, `packages/calendar/src/index.ts`).

- **The December nudge** (`runDecemberNudge`, `apps/server/src/pipeline/day.ts`, Dec 1 08:00): with `Y` the year of today, when `Y + 1` is not
  covered it sends `december-nudge-missing` naming `Y + 1`; when it is covered it sends nothing and logs `december nudge: calendar covers {Y+1}`.
  The fixed `december-nudge` text goes. My call; cost if wrong: the yearly reminder to re-check a covered year against a changed exchange list is
  gone (the daily cross-check of decision 8 and the 07:30 morning still catch the day itself).
- **A year the table lacks** (the controller asked whether jobs should warn): yes, every trading morning, not once. `morningPipeline` (07:30), after
  the weekend guard and before `dayInfo`, sends `calendar-uncovered` naming today's year when `isCoveredYear` says no, then carries on. Once a day
  because the state is not harmless (every weekday is a trading day, so every holiday is traded) and lasts until a deploy; once per process would
  be lost on the first restart. MR, VR and IB keep running on "every weekday is open": stopping every strategy for a missing table would cost every
  trading day of the year, while the outside cross-check (decision 8, the 07:30 conflict) stops each one on a holiday it knows. Cost if wrong:
  one line every trading morning until the owner adds the year.

- Code: `packages/calendar/src/index.ts` (`isCoveredYear`), `apps/server/src/pipeline/day.ts` (`runDecemberNudge`, `runMorningPipeline`),
  `packages/telegram/src/i18n.ts` (`december-nudge-missing`, `calendar-uncovered`).
- Tests: `packages/calendar/test/calendar.test.ts` (`isCoveredYear` 2024 and 2028 true, 2029 false); `apps/server/test/day-notices.test.ts`: Dec 1
  2027 sends nothing, Dec 1 2028 names 2029; a 2029 weekday morning sends `calendar-uncovered` and still plans; a 2028 morning sends none.

### 11. On an early-close day the order day turns at the close (C6; #238)

**Today.** `orderDay` and `fillDay` (`apps/server/src/domain/ib/order-day.ts`) compare the time with `IB_SESSION_END` (16:00) on every trading
day. On a 13:00 close, from 13:00 to 16:00 the run page, "Resend", the settles' default date, the confirms and the candle steps still treat today
as the order day, though the day's session is over and the morning passes already stopped at their 12:00 cutoff.

**The change (small and safe, so included).** Both compare with the day's own close: `orderDay` is today on a trading day before
`sessionCloseOf(today)`, `fillDay` today from it. `sessionCloseOf` moves into `order-day.ts` (it reads `dayInfo` and `IB_SESSION_END`, both
already there; `session-close.ts` imports it back, so there is no import cycle). Nothing changes on any other day. On the three or so early-close
days a year, 13:00 to 16:00 behaves as 16:00 to midnight does on a normal day: the plan is the next trading day's, the day is not counted yet until
its close is stored at 17:00, and a "Resend" then writes a `provisional` row for the next day.

`runIbStartupResend` already stops at `sessionCloseOf`. Other hard-coded 16:00s outside these two functions are not audited here (Left open).

- Code: `apps/server/src/domain/ib/order-day.ts` (`orderDay`, `fillDay`, `sessionCloseOf`), `apps/server/src/domain/ib/session-close.ts`.
- Tests: `apps/server/test/ib-order-day.test.ts`: on 2026-11-27 (13:00 close) `orderDay` at 12:59 is the day, at 13:00 the next trading day;
  `fillDay` the reverse; 2026-11-25 unchanged at 16:00.

### 12. No migration (C7)

No table or column changes. The guard reads `price_bars` and `price_history` as they are, the stamp writes the existing `created_at`, the marks are
the existing `ib_day_notices` rows, the cross-check memory and the warnings live in memory. `IB_ENGINE_VERSION` stays 5.

### 13. Old stored data, deploy, the simulator and the demo seed

**Old stored data.** No IB row stores which candles judged a day (the judgement is computed on every read), so the guard applies to every open day
at once with nothing to migrate. Settled days are not touched (decision 1). Stored `ib_day_notices` marks stay; a told day whose candles are
dropped is withdrawn by the next step when the daily high does not reach the price. Rows already stamped at a request's start stay as stamped.

**When orders are sent again after the deploy.** A dropped day changes the order day's plan only when it changes the assumption (an early or
assumed sale no longer counted). Then:
- deployed on a trading day between 04:30 and the day's close: the start-up check (`runIbStartupResend`) sends that run's replacing orders once,
  with the "replace" wording, right after the restart; the log reads `ib orders (start-up check): N sent again`, and the run page's Orders tab shows
  the new `resend` row;
- deployed outside that window: nothing is sent at the deploy; the next 04:30 pass plans with the new judgement (that day's first orders, not a
  replacement).
So at most one replacement per affected run, and only for a daytime deploy. Expected count on today's data: zero (the guard fires only on days in
other terms or a close off by more than 2%); `docker logs <container> 2>&1 | grep '\[ib-candles\] dropped'` lists every dropped day.

**The simulator** does not call `judgeDay` (it has its own rules; IB Sim reading the candle rule is #202's "Later"), so nothing changes there (corrected at the build: the simulator reaches `judgeDay` through `assumption`; see the followups).

**The demo seed** stores no candles and builds its own clock; its 195 checks must pass unchanged (`bun scripts/demo-seed.ts` then its verify).
`NyNow` literals in `scripts/` gain `at` if any (none found at d1ffd5a).

## Texts (en / ko)

Korean goes to the owner's review (#224). No particle follows a placeholder. Log lines are English only.

Telegram (`packages/telegram/src/i18n.ts`):

| Key | en | ko |
| --- | --- | --- |
| `ib-market-closed` (new) | ⚠️ The outside calendar says the market is closed today ({date}), but the app's calendar says it is open. No Infinite Buying orders were sent. If the market is open, use "Resend to Telegram" on each run's page. If it is closed, add {date} to the app's calendar and redeploy before the next 04:30 New York, or the next trading day's orders wait for this day's close. | ⚠️ 외부 캘린더는 오늘({date}) 휴장이라고 하지만 앱 캘린더는 개장일로 봅니다. 무한매수 주문을 보내지 않았습니다. 개장일이라면 각 런 페이지에서 "텔레그램으로 다시 보내기"를 누르세요. 휴장이라면 다음 뉴욕 시간 04:30 전에 앱 캘린더에 이 날짜를 추가하고 다시 배포하세요. 그렇지 않으면 다음 거래일 주문이 이날 종가를 기다립니다. |
| `december-nudge-missing` (new; replaces `december-nudge`) | December: the app's NYSE calendar has no {year}. Add {year} to packages/calendar/src/nyse-data.ts and redeploy before January 1. | 12월입니다: 앱의 NYSE 캘린더에 다음 해 데이터가 없습니다 ({year}). packages/calendar/src/nyse-data.ts에 추가하고 1월 1일 전에 다시 배포하세요. |
| `calendar-uncovered` (new) | ⚠️ The app's NYSE calendar has no {year}: every weekday counts as a trading day and holidays are missed (the outside calendar check still stops orders on a day it says is closed). Add {year} to packages/calendar/src/nyse-data.ts and redeploy. | ⚠️ 앱의 NYSE 캘린더에 올해 데이터가 없습니다 ({year}): 모든 평일을 거래일로 보므로 휴장일을 놓칩니다 (외부 캘린더 확인이 휴장이라고 하는 날에는 주문을 멈춥니다). packages/calendar/src/nyse-data.ts에 추가하고 다시 배포하세요. |

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en (sentence added at the end) | ko (sentence added at the end) |
| --- | --- | --- |
| `settings.bars.restartBody` | Until the candles are fetched again (within half an hour on a trading day after 08:00 New York, else from 08:00 of the next trading day), Infinite Buying judges the open days of this ticker by the day's high, and orders that change then are sent again. | 캔들을 다시 가져올 때까지(거래일 뉴욕 시간 08:00 이후라면 30분 안에, 아니면 다음 거래일 08:00부터) 무한매수는 이 종목의 정산 전 날들을 당일 고가로 판단하며, 그때 바뀌는 주문은 다시 보냅니다. |

## Request cost

| Source | Requests per trading day |
| --- | --- |
| The cross-check (decisions 8, 9) | 1 in total (was 1, at 07:30), now at 04:30; +1 per pass while the site errors |
| The guard, the stamp, the marks, the place, the nudge, the warning, the order day | 0 |

Reads added: `loadDaysExpected` reads up to ten more calendar days of closes in the one query it already makes.

## The smoke

**A new story, `scripts/e2e-ib-safe-candles.ts`** (`checkIbSafeCandles`), run by `scripts/e2e.ts` after `checkCloses` (step 16 of the operator
smoke), on its own clock: Monday 2027-10-18 to Thursday 2027-10-21 (EDT, UTC−4), after the closes story's 2027-10-04 to 10-07. Its own ticker
IBSC, an IB run created through the routes, the IB kit's fake closes and pre-market provider (`makeIbKit`, `scripts/e2e-ib-kit.ts`) answering in
the old terms all story, and the candle job run for real over the candle story's fake chart endpoint (`scripts/e2e-price-bars-kit.ts`), as the
IBCN story does (`scripts/e2e-ib-candles-kit.ts`; the builder may factor out its ticker and days). Its `DayDeps` run lists are narrowed to its own
ticker. Its rows in `price_bars` and `price_bar_tickers` are deleted at the end, as IBCN's are. The builder picks the prices; the outcomes are fixed:
1. **Mon.** The 04:30 pass sends the first orders; the buys are assumed at the stored close.
2. **Tue, the day judged by candles.** The 04:30 orders carry a take-profit at P. The stored close of Tue will be below P and its stored high below
   P; a `pre` candle at 05:00 reaches P (pre-market is not in the daily high, so the day is consistent). After the 10:33 candle run: one
   `ib-take-profit-assumed` line seen at 05:00 pre-market; after the 17:00 close the Cycles tab shows the sale assumed, seen by that candle.
3. **Wed, the provider changes terms.** The fake chart answers every candle at 10× (an unreported 1-for-10). The 08:03 run is held by the
   collector's guard (the first run of the day is held, no candle stored). The owner presses "Start again" (`POST /api/price-bars/IBSC/restart`,
   answered 200; the dialog text is not driven). The next run from 08:00 backfills `60d`: Mon to Wed are stored at 10×.
   - The run page read twice: Tuesday's take-profit is `uncertain` (no candle used, the daily high below P), the sale no longer counts (the shares
     are back), and exactly one `[ib-candles] dropped IBSC 2027-10-19 (high)` line (test A fails first: a stored high exists) was logged (console spied).
   - Wednesday, the order day, is not early although a 10× candle exceeds P (`before` drops it): `plan.early` is empty and one `(before)` line.
   - The candle step after that run sends exactly one `ib-take-profit-withdrawn-day` line for Tuesday and removes its mark; the gained days' step
     handles Wednesday's changed plan as it does today (the builder pins what it sends: the orders sent again with the replace wording, or the
     waiting message), exactly once.
4. **Thu, the market-closed morning.** The story's `crossCheck` answers `{ agree: false, remoteOpen: false }`. The 04:30 pass answers
   `market-closed`: no day-log row for the run, no closes request, exactly one `ib-market-closed` message whole with `2027-10-21`; the 05:00 pass
   sends nothing and writes nothing. The story ends there (the next day's `no-data` consequence is unit-covered by the existing skip tests).

The story's `crossCheck` is its own (the main smoke's answers `{ agree: true }`). The stories that move: none expected (every kit answers
`{ agree: true }`; the IBCN story's candle closes are 9.00 against stored closes of 9.00, and the builder checks each IBCN step that sets a daily
high against decision 1's test A). Documented in `docs/agentic_dev/testing/e2e-candles.md` (a section "IBSC: candles in other terms and a closed
morning") and a row 16 in the operator smoke table of `docs/agentic_dev/testing/README.md`.

## Agent docs and the design record (the Same change rule)

- **`docs/agentic_dev/strategies/ib/assumed.md`** (22,530 bytes): a new section after "A take-profit is judged by the candles", "Candles that
  disagree with the stored prices are not used" (tests A, B, C, `before`, the log; `candle-check.ts` on its Code line); one clause in "The day
  itself" (the `before` check). About +1.5 KB, under the cap.
- **`docs/agentic_dev/strategies/ib/day-log.md`**: "A sent row's moment" (the stamp at insert, `clock`, the max with the day's newest row,
  `NyNow.at` required).
- **`docs/agentic_dev/strategies/ib/morning.md`**: "What a pass does before it plans any run" (the cross-check, `market-closed`, the message);
  "The order day and the New York clock" (the early close; its "do not change on an early-close day" sentence goes).
- **`docs/agentic_dev/strategies/ib/pending.md`**: the confirm's place on a day not checked yet.
- **`docs/agentic_dev/strategies/ib/telegram-days.md`**: `ib-market-closed`; the take-profit step's claim-and-undo of its marks where the step
  is described (the builder finds the owning section; `telegram.md` is near its cap).
- **`docs/agentic_dev/shared/jobs.md`**: "The December nudge" (the year named, nothing when covered), "The calendar cross-check of the 07:30
  morning" becomes "The calendar cross-check" (one answer a day shared with the IB passes, `crossCheckOncePerDay`), the daily
  `calendar-uncovered` line.
- **`docs/agentic_dev/shared/candles-ui.md`**: the restart route's paragraph names the dialog's IB sentence.
- **`AGENTS.md`**: "Calendar data maintenance": the nudge names the missing year; an unscheduled closure is a hand edit plus redeploy, and the
  IB job stops on the outside calendar's "closed".
- **Testing docs**: `docs/agentic_dev/testing/e2e-candles.md`, `docs/agentic_dev/testing/README.md` (the smoke).
- **Design record**: one row in `docs/agentic_dev/strategies/ib/history.md`, "G11a: IB on safe candles and a true calendar (201.10, 201.13,
  201.14, 201.16, 202.5, 202.6, 133.3, #238, unscheduled closure)", pointing to this spec, `docs/superpowers/plans/2026-12-09-ib-safe-candles.md`
  and `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`. `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md`:
  the lines of 201.10, 201.13, 201.14, 201.16, 202.5 and 202.6 marked "changed by G11a", linking the new followups.

## Deploy notes

- **No migration.** The server, the web app and the Telegram package change. `IB_ENGINE_VERSION` stays 5.
- **Prefer an evening deploy** (after the day's close, before 04:30 New York): a day dropped by the guard then shows up in the next 04:30 orders
  instead of a replacement message. A daytime deploy may send one replacement per affected run through the start-up check (decision 13).
- **After the deploy**: `docker logs <container> 2>&1 | grep '\[ib-candles\] dropped'` lists the dropped days (expected: none); a told take-profit
  of a dropped day is withdrawn by the next candle run.
- **The cross-check** is now asked at 04:30. On a day it says "closed", every IB run is left unsent and one message says so; press "Resend to
  Telegram" on each run if the market is open.
- **An announced closure** (a day of mourning): add it to `NYSE_YEARS` (`packages/calendar/src/nyse-data.ts`, a holiday with `en`/`ko` names)
  and redeploy before 04:30 of that day; the cross-check is the second line, not the first.
- The Korean of the four texts goes to the owner's review (#224).

## Size

About 6 tasks (subagent-sized), one group, in this order:
1. `candle-check.ts` (`candlesAgree`, `closeBefore`, the log memory), `judgeDay`'s inputs and `candles`, the four callers, the fixtures made
   consistent; unit tests.
2. The confirm's place on a day not checked yet (decision 7); tests.
3. `NyNow.at` required, `ibNowOf` and `clock`, the stamp in `logPlan`, the dashboard's `nyNowOf`, the test literals; tests.
4. The take-profit marks under the lock (decision 6); tests.
5. The cross-check in the IB pass, `crossCheckOncePerDay` and its wiring, `isCoveredYear`, the nudge and the daily warning, the three Telegram
   texts, `orderDay`/`fillDay` at the early close, the restart dialog's sentence; tests.
6. The smoke story, the agent docs, `AGENTS.md`, the followups, the design record; the demo seed run.

## Left open

- **A dropped day's mid-session row** (found at Task 1's review): a row sent during the session on a day whose candles are dropped is filled
  by the daily high even if that high came before the row was sent (the engine's rule for a day with no regular candle).

- **No owner-visible marker for a dropped day** (decision 3): the log only. A "candles disagree with the close" note on the Cycles and Pending
  tabs stays an idea.
- **An early day's 40% line** (decision 2): a real move above 40% within a day drops that day's early judgement until its close is stored.
- **A ticker's first session** is judged by its candles with no check (no previous close).
- **The run page and `/status` read without the run lock** (201.16's second half): reads only, as today.
- **The other marks** (`settle-waiting` in `apps/server/src/wire/ib-after-candles.ts`, `split-fraction` in
  `apps/server/src/wire/ib-split-fraction.ts`) are still written without the lock.
- **A crash between claiming a take-profit mark and sending its line** loses that line (decision 6).
- **`skipped` and `paused` rows** keep the database's clock.
- **The day after an unscheduled closure the owner did not add**: the next day's orders wait (`no-data`) and late passes may pause for a suspected
  split; the message asks for the edit. `noticeOnce` is in memory, so a restart that day can send `ib-market-closed` again.
- **A closure the outside site learns of after 04:30** is missed by every strategy that day (decision 9).
- **Other hard-coded 16:00s** outside `orderDay`/`fillDay` are not audited (#238).
- **G11b and G11c** (not touched here): the candle job's health, states and messages (191.1 to 191.5, 191.8, 196.14, 197.x, #236), the split calendar
  reader (196.3 to 196.11, the mass-miss latch), the collector's guards (189.2 to 189.9, 196.8, 196.9, 196.15, 196.16). The guard of decision 1
  protects IB books from the store-side faults those leave (189.2, 189.4, 189.7r, 196.9), which lets G11c accept them as limits; it does not
  protect the simulators, which read the store directly.
- **Won't fix** (owner's decision 3): 201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6, 191.9 to 191.12. **Fixed by #198**: 191.13.
- **Closing list**:
  - **#201**: 201.10 (decision 5), 201.13 (decisions 1 to 3), 201.14 (decision 4), 201.16 (decision 6, the marks); 201.11, 201.12, 201.15
    won't fix; the other bullets stay open for their groups.
  - **#202**: 202.5 (decision 7), 202.6 (decision 5).
  - **#133**: 133.3 (decision 10).
  - **#238**: the early-close bullet (decision 11).
  - **#249**: the unscheduled closure (decisions 8, 9).
