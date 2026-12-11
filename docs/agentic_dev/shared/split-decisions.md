# Shared: Split decisions
Scope: what a held ticker's candles wait for (its explanation), the decisions only the owner can make (the board), the split calendar routes, the decision messages, and the Settings page's "Needs your decision" and "Split calendar".
Read with: [Split calendar](split-calendar.md).
Main code: `apps/server/src/domain/split-decisions.ts`, `apps/server/src/http/routes/split-calendar.ts`, `apps/server/src/wire/split-decisions-notice.ts`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/api.splitcalendar.ts`, `apps/web/src/components/useSplitDecision.ts`, `apps/web/src/components/SplitDecisions.tsx`, `apps/web/src/components/SplitCalendarTable.tsx`, `apps/web/src/components/PriceBarRestartDialog.tsx`

## A hold's explanation
A hold of a ticker's candles (`docs/agentic_dev/shared/candles-collect.md`) has an explanation that is worked out when it is asked for and never stored (`holdExplanation`, from the hold's figures, the ticker's entries and its recorded splits). With `T` the day the hold kept and f its factor (the provider's close over the stored one), a day is in reach when it is one to five trading days after `T` and at most 14 calendar days from it (`REACH_CALENDAR_DAYS`). "Within 2%" is within 20,000 millionths of the second figure (`within`).
- `calendar`: an open entry with a ratio n for d that no provider's split records (`recordedBy`), dated in reach, with f within 2% of d/n. The provider's prices show a split the calendar lists, and the app waits for the provider's report. It holds through the fifth trading day after the entry's day (`CALENDAR_VALID_TRADING_DAYS`).
- `lagging`: a provider's split recorded for a day in reach with f within 2% of n/d (`within(f * denominator, numerator * 1e6)`: the stored candles are adjusted and the provider's are not yet, so the provider's close over the stored one is n/d), unless the ticker was started again in the three trading days before that day (`restarted_on` on or after the split's day less three trading days and before the day: then the refetched candles were adjusted twice and the hold is a decision at once). It holds through the tenth trading day after the split's day.
- Code: `apps/server/src/domain/split-decisions.ts` (`holdExplanation`, `holdContext`, `candidates`, `HoldExplanation`, `inReach`, `REACH_CALENDAR_DAYS`, `CALENDAR_VALID_TRADING_DAYS`, `LAGGING_VALID_TRADING_DAYS`, `RESTART_GUARD_TRADING_DAYS`), `apps/server/src/market/price-bar-terms.ts` (`within`)
- Tests: `apps/server/test/split-explanation.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The collector: Holds)

## Which explanation applies
The calendar's candidates come first, the oldest entry first (by day, then id), then the provider's splits, the oldest first; the first whose last day is not before today wins. There is none for a hold with no figures (`factorPpm` null, or 0 or below) or no kept day. `holdContext` is the first candidate with the time limits ignored: what an explanation that ran out was (null when none ever applied; the restart exception is off there: a `lagging` split that exception drops from the explanations is the context, carrying `restartedOn`, the day of the "Start again"; no other explanation has it, and `holdExplanation` is unchanged, so the hold is still a decision). `explanationOf(repos, statusRow, today)` answers a held row's explanation today and null for a row that is not held; without the calendar's repository only a recorded split can explain. The status route's `explanation` is `calendar`, `lagging` or null, and while it is not null [the restart route](candles-ui.md#post-apiprice-barstickerrestart) refuses "Start again". A hold that has an explanation today is no decision.
- Code: `apps/server/src/domain/split-decisions.ts` (`holdExplanation`, `holdContext`, `explanationOf`), `apps/server/src/http/routes/price-bars.ts` (`explanationOf`)
- Tests: `apps/server/test/split-explanation.test.ts`, `apps/server/test/split-decisions-board.test.ts`, `apps/server/test/split-decisions-context.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The collector: Holds), `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 19)

## The board
`loadSplitBoard({ repos, today, tracked })` works the decisions out at every request, from the holds, the calendar, the recorded splits and the IB runs' corrections ([not seen](#not-seen)), for the tickers the candle job collects now (`tickerList` with the owner's list and the sim tickers; upper-cased, each once); nothing is stored for the list itself. A ticker with no entry and no hold is skipped, and no tracked ticker gives an empty board. It answers `decisions`, `entries` (each with its state: [entry states](split-calendar.md#entry-states)) and `explanations` (the held tickers that have an explanation today). The items are ordered by kind (`prices-changed`, `not-seen`, `ratios-differ`) and, within a kind, by ticker. An open decision is listed whatever the age of its entry. A split the provider reports that the calendar does not list is no item. The route, the decision messages and the daily candle notice read the board; the last two through `boardOf` of `apps/server/src/wire/split-decisions-notice.ts`, which answers null when the candle job or the calendar job is not wired.
- Code: `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`, `SplitBoard`, `SplitDecision`, `KIND_ORDER`), `apps/server/src/wire/split-decisions-notice.ts` (`boardOf`)
- Tests: `apps/server/test/split-decisions-board.test.ts`, `apps/server/test/split-decisions.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (Decisions)

## Prices changed
`prices-changed`: a tracked ticker that is held and has no explanation today. It carries `ticker`, `since` (the ISO instant of the hold), the figures (`compared`, `differed`, `factorPpm`, null for a hold made before they were kept), `context` (`holdContext`: the explanation that ran out, or a `lagging` one with `restartedOn` that never applied, or null: [which explanation applies](#which-explanation-applies)) and `askedAt` (the hold's `asked_at`). The owner's choice is "Start again" (`POST /api/price-bars/:ticker/restart`) or to leave it.
- Code: `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`, `holdContext`)
- Tests: `apps/server/test/split-decisions-board.test.ts`

## Ratios differ
`ratios-differ`: an open entry with a ratio, recorded by a provider's split (`recordedBy`) whose ratio differs from it by more than 2% (`sameRatio`, 20,000 ppm), and not acknowledged (`acknowledged_at` null). It carries the entry and the recorded split's day and ratio (`recorded`). The choice is `ack` (OK).
- Code: `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`, `RATIOS_PPM`, `ratiosDifferTold`)
- Tests: `apps/server/test/split-decisions.test.ts`

## Not seen
`not-seen`: an open entry that is not a `ratios-differ` item, for which all of these hold:
- it is at least two trading days past its day (`pastTwoTradingDays`: a week or more past counts at once);
- it is not answered (`answeredBy`: neither a provider's nor an owner's split within three trading days) and not answered on a run (below);
- its `ask_after` is null or not after today;
- the ticker is not held;
- the app held prices of the ticker before the entry's day: the earlier of the New York day of the ticker's `price_bar_tickers.created_at` and its oldest stored daily price is before it.

It carries `restartedOn`: the ticker's `restarted_on` when it is on or after the fifth trading day before the entry's day, else null (the ticker was held for the price change this very split brings and "Start again" ended the hold, so "the provider shows no price change" would be false). The choices are `watch` (asked again later: [the decision route](#post-apisplit-calendariddecision)) and `dismiss`. While the ticker is held an entry is no `not-seen` item; when the hold ends and the entry is still open, past its day and unanswered (the provider never reported it), the entry becomes a `not-seen` item at once (the smoke's SPC after "Start again"): the owner dismisses it, or keeps watching.

An entry that `answeredBy` does not answer is still *answered on a run* (state `run`, no `not-seen` item) when an `active` or `paused` Infinite Buying run on its ticker (`normTicker`) has a `split` or `manual` correction dated on the entry's day or after it, at most three trading days after (`answersEntry`, `RUN_ANSWER_TRADING_DAYS`; a `cash` or `none` correction or a closed run does not). The board reads the run list once and each such run's corrections once per ticker that has an entry (`BoardRepos.ibRunRepo`, `ibCorrectionRepo`). The window is narrower than the per-run unblock (`expectedSplitOf` counts any `split` or `manual` correction on or after the entry's day with no upper bound): a correction five trading days later unblocks the run while the board still asks.
- Code: `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`, `pastTwoTradingDays`, `RESTARTED_TRADING_DAYS`, `NOT_SEEN_AFTER_TRADING_DAYS`, `answersEntry`, `RUN_ANSWER_TRADING_DAYS`, `BoardRepos`)
- Tests: `apps/server/test/split-decisions.test.ts`, `apps/server/test/split-decisions-restarted.test.ts`, `apps/server/test/split-decisions-board-run.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (Decisions)

## GET /api/split-calendar
The routes are `splitCalendarRouter`, mounted under `/api` by `apps/server/src/http/app.ts` (behind the sign-in); `HttpRepoSurface.splitCalendarRepo` is a `Pick` of `get`, `listForTicker`, `listForTickers`, `dismiss`, `restore`, `watch` and `acknowledge`. `GET /api/split-calendar` answers `{ decisions, entries, readAt, stale, refusal }`:
- `decisions`: the board's items; a `prices-changed` one keeps its figures with `askedAt` as an ISO string, a `not-seen` one has its `entry` and its `restartedOn` (a day or null), a `ratios-differ` one its `entry` and `recorded`. No item carries the messages' `told`.
- `entries`: each entry as `entryDto` (`id`, `ticker`, `effectiveOn`, the ratio as two numbers or null beside `ratioText`, `missed`, every instant as an ISO string or null, `askAfter` as a day) with its `state`, in the board's order ([entry states](split-calendar.md#entry-states)).
- `readAt`: the ISO instant of the last complete read (null for none); `stale`: `calendarRead`, with the HTTP deps' clock (`deps.now`, else the real time).
- `refusal`: null without a stored refusal, else `{ token, since, listed, missing, examples, answer, answeredAt }` (`examples`: five `{ ticker, effectiveOn }`, the tracked tickers first, [the refusal's question](split-calendar-refusal.md#the-question)); the owner answers it by [the refusal route](split-calendar-refusal.md#the-owners-answer).
- Code: `apps/server/src/http/routes/split-calendar.ts` (`splitCalendarRouter`, `entryDto`, `decisionDto`, `boardOf`, `trackedOf`, `refusalDto`), `apps/server/src/http/app.ts` (`HttpRepoSurface`, `splitCalendarRouter`)
- Tests: `apps/server/test/http-split-calendar.test.ts`, `apps/server/test/http-split-calendar-refusal.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 14)

## POST /api/split-calendar/:id/decision
It takes `{ action }` and answers, in the order the code decides:
1. 400 `invalid-body` for any body that is not an object whose `action` is `dismiss`, `restore`, `watch` or `ack`.
2. 404 `not-found` for an id that is not a positive whole number or is no entry.
3. 409 `not-open` when the action does not apply:
   - `dismiss` applies to any entry that is not dismissed and that no provider's split records (`recordedBy`), gone, answered by an owner's split only or answered on a run too, not only from an item: the morning message of a blocked Infinite Buying run sends the owner to do so on the first morning (`docs/agentic_dev/strategies/ib/split-expected.md`);
   - `restore` to a dismissed entry;
   - `watch` to an open `not-seen` item of that entry on the board read now; it calls [the repository's `watch`](split-calendar.md#the-repositorys-reads-and-marks) with `ask_after` = five trading days from today (`WATCH_TRADING_DAYS`), so the item is asked again from that day;
   - `ack` to an open `ratios-differ` item of that entry; it writes `acknowledged_at`.
4. 200 `{ ok: true }`.

A `dismiss` that applied then awaits `sendWaitingOrders(deps, entry.ticker, [], 'a dismissal')` ([the waiting orders' sender](../strategies/ib/split-expected.md#the-waiting-orders-sender)) before it answers: the IB runs on the ticker that a morning skipped and that no other entry blocks get their orders now. The dismissal is stored first, the route holds no lock while the sender takes each run's own, and the answer is `{ ok: true }` whatever the sender did (it never rejects; a failure is its own log line, and a belt `catch` in the route logs `[split-calendar] the orders after a dismissal failed:`). `restore`, `watch` and `ack` send nothing.

"Start again" stays `POST /api/price-bars/:ticker/restart` (`docs/agentic_dev/shared/candles-ui.md`).
- Code: `apps/server/src/http/routes/split-calendar.ts` (`splitCalendarRouter`, `ACTIONS`, `WATCH_TRADING_DAYS`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/http-split-calendar.test.ts`, `apps/server/test/http-split-calendar-dismiss.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (Decisions), `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (decision 4)

## The decision messages
`notifySplitDecisions` (kind `split-decision` through `broadcastNotice`; texts in `packages/telegram/src/i18n-split-calendar.ts`) is called after every candle run that got as far as the tickers (by `runPriceBars`, after its daily notice) and after every complete or refused calendar read (`apps/server/src/pipeline/split-calendar.ts`; a failed read sends no decision message, only the advance notice of `notifySplitCalendar`). It sends one message for each open decision not told yet, each ending with where to decide ("Decide on the Settings page (\"Needs your decision\")."):
- `decision-prices-changed` ("Price candles for {ticker} are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it. ..."), sent while the hold's `asked_at` is null; the mark is `tickers.markAsked`.
- `decision-not-seen` ("The split calendar listed {ticker} {ratio} for {date}; the price provider shows neither a report nor a price change. ..."), sent while the entry's `asked_at` is null; `decision-not-seen-restarted` when the item carries `restartedOn`: "The split calendar listed {ticker} {ratio} for {date}; the price provider has not reported it, and this ticker's candles were started again on {restarted} after its prices changed. Decide on the Settings page (\"Needs your decision\")."
- `decision-ratios-differ` ("{ticker}: the split calendar lists {calendarRatio} for {date}; the price provider reported {recordedRatio}, which is what is recorded. ..."), sent while the entry's `asked_at` is null or not later than the record of the provider's split the entry differs from (`ratiosDifferTold`, strict: `asked_at` > the record): the two entry items share the entry's one mark, and a mark in the record's own second or before it (both are whole seconds) belongs to the `not-seen` item the record closed. `price_splits` rows carry `recordedAtMs` for that; a row without it leaves the mark as the answer.

An entry's mark is `splitCalendarRepo.mark(id, 'asked')`. A mark is written only when the broadcast recorded a copy, so a message that reached nobody is tried again by the next call. One call at a time: a module guard (`running`: a token and the start time) makes a call while one is going answer 0, and what is untold is told by the next. A call that began more than 30 minutes ago (`STUCK_AFTER_MS`) is taken as hung: the next call logs `[split-decisions] a call from <ISO time> never finished; starting a new one` and takes over, and the old call's end clears the guard only when it still holds its own token. Without the candle job or the calendar job wired nothing is told. It returns the number told and never throws; an item that goes wrong is logged and the others go on. A ratio is worded by `ratioLabel` ("{num}-for-{den}", or `a split ("{text}")` when it could not be read).
- Code: `apps/server/src/wire/split-decisions-notice.ts` (`notifySplitDecisions`, `textOf`, `boardOf`, `STUCK_AFTER_MS`), `apps/server/src/domain/split-decisions.ts` (`ratiosDifferTold`), `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`), `packages/telegram/src/splits.ts` (`ratioLabel`)
- Tests: `apps/server/test/split-decisions-notice.test.ts`, `apps/server/test/split-decisions-notice-later.test.ts`, `apps/server/test/split-decisions-notice-restarted.test.ts`, `apps/server/test/split-decisions-notice-restored.test.ts`, `apps/server/test/split-decisions-takeover.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (What the owner is told (Telegram)), `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 15, 18, 19)

## When an item is told again
A hold that has an explanation today ([no decision](#which-explanation-applies)) is told on the day its explanation runs out, by whichever of the calendar read and the candle run comes first. After [`watch`](split-calendar.md#the-repositorys-reads-and-marks) the item is told again when it reopens; `restore` clears the entry's mark with `dismissed_at`, and so does an entry back from gone (a reopened `not-seen` or `ratios-differ` item is messaged again, as a new one is). A new hold, a release and a restart clear the hold's mark (`docs/agentic_dev/shared/candles-store.md`). The daily candle message repeats the open decisions every day (`docs/agentic_dev/shared/candles-health.md`).
- Code: `apps/server/src/db/repos-split-calendar.ts` (`watch`, `restore`), `apps/server/src/wire/split-decisions-notice.ts` (`textOf`)
- Tests: `apps/server/test/split-decisions-notice.test.ts`, `apps/server/test/split-decisions-notice-restored.test.ts`

## The Settings page reads both lists
`SettingsPage` reads the board (`GET /api/split-calendar` through `splitCalendarApi.board`; a 200 that is not the board is a failed request, `isBoard`) and the candle table (`PriceBarsStatus`) with one refresh counter that a save of the settings, a decision, a restart, an answer to the refusal and a focus of the window (`useRefreshOnFocus`: [the candle table](candles-ui.md#the-settings-field-and-the-candle-table)) raise. When the board is read it shows, above the candle table, the note of the last decision (`SplitDecisionNote`), [the refusal banner](split-calendar-refusal.md#the-web-banner) when the board carries a `refusal`, "Needs your decision" and "Split calendar"; a board that failed shows its error instead. A decision goes through one hook, `useSplitDecision`: one request at a time for both lists (every button of both is off while it runs, "Start again" included), and an answer other than a failure that decided nothing reads both lists again; a 409 (`not-open`) also says "This was decided already." (`settings.decisions.decided`). A failure is shown by `SplitDecisionNote` too; the next decision clears both.
- Code: `apps/web/src/pages/Settings.tsx` (`SettingsPage`), `apps/web/src/api.splitcalendar.ts` (`createSplitCalendarApi`, `isBoard`), `apps/web/src/components/useSplitDecision.ts` (`useSplitDecision`), `apps/web/src/components/SplitDecisionNote.tsx` (`SplitDecisionNote`)
- Tests: `apps/web/src/api.splitcalendar.test.ts`, `apps/web/src/pages/SettingsDecisions.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The web)

## Needs your decision
`SplitDecisions` (titled "Needs your decision"; nothing while there is no decision) lists the items in the board's order:
- `prices-changed`: "{ticker}: since {date}, {differed} of {compared} candles came back at ×{factor}." (`settings.decisions.pricesChanged`; "{ticker}: since {date}, the provider's prices changed." when the figures are null; the date is the New York day of the hold, the factor two decimals by `factorText`), the context line when it has one ("The split calendar lists {ratio} for {date}; the provider has not reported it." or "A {ratio} split is recorded for {date}; the provider's candles have not followed.", which with `restartedOn` set (the "Start again" exception) reads `settings.decisions.contextLaggingRestarted`: "A {ratio} split is recorded for {date}, and this ticker's candles were started again on {restarted}, before it: the candles fetched then may have been adjusted twice.") and the button "Start again", which opens [the restart dialog](#the-restart-dialog).
- `not-seen`: "{ticker}: the split calendar listed {ratio} for {date}; the price provider shows neither a report nor a price change." (`settings.decisions.notSeen`; with `restartedOn` set, `settings.decisions.notSeenRestarted`: "{ticker}: the split calendar listed {ratio} for {date}; the price provider has not reported it. Its prices changed and this ticker's candles were started again on {restarted}.") with "Keep watching" (`watch`) and "Dismiss" (`dismiss`).
- `ratios-differ`: "{ticker}: the split calendar lists {calendarRatio} for {date}; the provider reported {recordedRatio}, which is what is recorded. Check the shares of your runs on this ticker." with "OK" (`ack`).

A ratio reads "{n}-for-{d}", or its text in quotes when it could not be read (`ratioWords`).
- Code: `apps/web/src/components/SplitDecisions.tsx` (`SplitDecisions`), `apps/web/src/splitratio.ts` (`ratioWords`), `apps/web/src/pricebarhold.ts` (`factorText`)
- Tests: `apps/web/src/components/SplitDecisions.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 19)

## The restart dialog
`PriceBarRestartDialog` ("Start {ticker} again?") says that every stored candle of the ticker is deleted and what the provider still serves is fetched again (about 60 trading days of 30-minute candles and about three years of 1-hour candles), that older 30-minute candles are lost, and that candles fetched from now on are left as they are if the provider reports the split later. "Delete and start again" and Cancel are both off while the request runs (the dialog cannot be dismissed then), and a failure stays in the dialog. A 409 `not-held` ("{ticker} is no longer stopped; nothing was deleted.") or `explained` ("This stop now has an explanation; there is nothing to decide.") gives that line and a Close button, and both lists are read again at once; a success closes the dialog and reads both lists again.
- Code: `apps/web/src/components/PriceBarRestartDialog.tsx` (`PriceBarRestartDialog`)
- Tests: `apps/web/src/components/PriceBarRestartDialog.test.tsx`

## The calendar table
`SplitCalendarTable` ("Split calendar") lists the board's entries newest day first (then ticker, then id), with the columns Ticker, Day, Ratio and State (a ratio that could not be read is its text in quotes). The states read Upcoming, Waiting for the provider, Recorded, Entered by you, Answered on a run, Needs your decision, Dismissed and Gone from the calendar (`settings.splits.state.<state>`). "Dismiss" shows on an entry that is upcoming, waiting or answered on a run (`run`) or whose state is `decision` with an open `not-seen` item (not with a `ratios-differ` item, whose entry a provider's split records: [the route](#post-apisplit-calendariddecision) refuses that dismissal); an entry answered by an owner's split only has no button, though the route takes its dismissal. "Take back" (`restore`) shows on a dismissed entry. Above the table: "Last read {time} (New York)" (`nyDateTime`), or "The calendar has not been read yet." before the first read, and, when `stale` and it was read, "The calendar could not be read for more than two days; this list may be out of date." Before the first read (the next 04:15, 12:15 or 20:15 New York after the deploy) the table is empty ("No split is listed for your tickers.").
- Code: `apps/web/src/components/SplitCalendarTable.tsx` (`SplitCalendarTable`, `DISMISSIBLE`, `newestFirst`)
- Tests: `apps/web/src/components/SplitCalendarTable.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The web)

## Known limits
Each is in `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`.
- A hold with no explanation that lasts until nothing overlaps (about 60 trading days) ends only by "Start again" ([Known limits](../../superpowers/followups/2026-12-01-split-calendar-followups.md#known-limits)).
- A lag between the provider's report and its candles that outlasts ten trading days becomes a decision, and a "Start again" then stores unadjusted candles beside the recorded split (issue #189, [Known limits](../../superpowers/followups/2026-12-01-split-calendar-followups.md#known-limits)).
- The restart route reads the whole status to find one row, and no test runs the board against the real repositories ([Deferred follow-ups](../../superpowers/followups/2026-12-01-split-calendar-followups.md#deferred-follow-ups)).
