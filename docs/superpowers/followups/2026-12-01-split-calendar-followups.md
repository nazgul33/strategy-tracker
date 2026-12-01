# Split calendar — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-12-01
Branch: `feat/split-calendar` (on `main` after the intraday candles and the candle holds, #188)
Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md`
Plan: `docs/superpowers/plans/2026-12-01-split-calendar.md` (written before the rulings of the build, which are listed below: where they differ, the code is right)

## What the branch does

- **The calendar's reader** (`packages/market-data/src/split-calendar.ts`, `fetchSplitCalendar`): Nasdaq.com's stock splits list, a complete answer or a failed read, the ratio texts `a : b` and `p%`.
- **The table and the job**: the shared table `split_calendar` (migration `0031_split_calendar.sql`, `db/schema-split-calendar.ts`, `db/repos-split-calendar.ts`), `runSplitCalendar` (`pipeline/split-calendar.ts`; 04:15, 12:15 and 20:15 New York, every day), the advance message (`wire/split-calendar-notice.ts`), the shared rules (`domain/split-calendar.ts`: gone, open, recorded, answered) and the read time with its stale rule (`domain/split-calendar-read.ts`). The calendar never records a split.
- **The collector looks for a listed split's factor and a hold ends only on agreement** (`market/price-bars.ts`, `market/price-bar-terms.ts`, `wire/price-bars.ts`): a split of a factor under 1.4 that the calendar lists is caught; the judgement by the provider's daily prices (`judgeByDaily`, `market/price-bar-daily.ts`, `priceBarRepo.lastRegularCloses`) is gone.
- **Explanations and decisions** (`domain/split-decisions.ts`, `http/routes/split-calendar.ts`, `http/routes/price-bars.ts`): a hold says what it waits for (`calendar`, `lagging`) or is a decision; `GET /api/split-calendar`, `POST /api/split-calendar/:id/decision`, `POST /api/price-bars/:ticker/restart` refused with 409 `explained` while a hold is explained; `price_bar_tickers.asked_at` and `tickers.markAsked`.
- **The messages** (`wire/split-decisions-notice.ts`, the changed daily message in `wire/price-bars-notice.ts`, the new line of the split announcement in `wire/split-notice.ts`, `packages/telegram/src/i18n-split-calendar.ts`, `i18n-price-bars.ts`, `i18n-ib.ts`): each ends by saying where to decide.
- **Infinite Buying** (`domain/ib/expected-split.ts`, `reference-price.ts`, `pipeline/ib-day.ts`, `wire/ib-after-split.ts`): a run is blocked while a listed split is unanswered; the job waits, the 07:00 pass gives the day up with a message, nothing sends orders for a blocked run, the orders go out by themselves once the provider's split is recorded.
- **The web**: the Settings page's "Needs your decision" and "Split calendar", the held row's texts without a button or a hint, and the banner of a blocked run (`IbExpectedSplitBanner`).
- **The operator smoke** has two stories on this: `scripts/e2e-split-calendar.ts` (with `-more` and `-kit`), the last step of the candle story, and `scripts/e2e-split-calendar-ib.ts`, the last step of the Infinite Buying steps; 1066 assertions in all (939 before). `AGENTS.md` and `README.md` ("Split calendar") describe the feature.

## Deploy notes

- **Migration `0031_split_calendar.sql` is applied at start-up.** It creates `split_calendar` (empty) and adds the nullable column `asked_at` to `price_bar_tickers` (existing rows keep it null). Take the usual database backup before the first start.
- **Nothing runs at start-up: the first read is the next 04:15, 12:15 or 20:15 New York after the start.** The table is empty, so that first read asks for the splits from 180 days back (later reads 14 days back). Until then the "Split calendar" table on the Settings page is empty and says "The calendar has not been read yet.", and an Infinite Buying run is not blocked by anything (the table has no entry).
- **The first messages the owner may get:**
  - One advance message for every entry dated today or later of a ticker the app tracks (a ticker of an active or paused run, or on the owner's list): the list announces splits up to about two weeks ahead. Entries of earlier days are stored and not told.
  - A "calendar split not seen" item (and its message) for an entry of the last 180 days that no recorded split answers, of a ticker the app held prices of before the entry's day, two or more trading days past (a split the provider never reported while the app tracked the ticker).
  - A ticker that was already held at the deploy has no `asked_at`: when nothing explains the hold, its decision is told once at the first candle run or read after the start, and the daily candle message names it every day from then on, as before; a hold that a calendar entry or a recorded split explains is named in the explained line instead.
  - The daily candle message is sent at the first candle run of the day after the deploy even when nothing is wrong with the candles, with one line ("The split calendar has not been read yet.") until the first read has happened: the calendar has never been read, which counts as stale. It goes out once a day, and not any more after the first read.
- **The calendar is Nasdaq.com's list, read through an unofficial address that needs browser-like headers.** The job has not been run against the real list from this branch; the parser is tested on a recorded answer (`packages/market-data/test/fixtures/split-calendar-nasdaq.json`) and the rest on fakes. Before relying on it: start the server, wait for the next of the three read times (or read `[split-calendar]` lines in the log the next day), open the Settings page and look at the "Split calendar" table and its "Last read" line, and check that `[split-calendar] read failed` does not appear every time.
- **Do not restart the server between 04:15 and 07:05 New York on a morning a run is blocked by an expected split.** The skipped row, its message and the later automatic send of the orders all depend on the 07:00 pass of the process that is running: a restart in that window loses the pass (nothing runs at start-up), and the run is then planned by the next morning's 04:30 job only.
- **No new environment variable.** The new settings key is `splitCalendarReadAt` (the ISO instant of the last complete read, kept by the job). `barNoticeDay` is as before.
- **Browser tabs open on the old version must be reloaded** to get the Settings lists and the banner on a run's page.
- **Nobody has looked at the new Settings sections or the banner in a browser.** The web component tests use hand-written fixtures.

## Where the build departs from the design

The behaviour is the design's, with these rulings made during the build (each one is in the code):

1. **A row of the list whose ratio reduces to 1 for 1 is left out** when the list is parsed (it is no split); an entry whose row later comes back so is absent from the answer and turns gone.
2. **A list with no row dated on or after the asked day, or with no usable row, is not a complete answer**: the read fails and changes nothing. (The design says "at least one row"; a server that ignores `date` would otherwise store and count misses against the wrong range.)
3. **"Keep watching" clears the item's told mark** (`splitCalendarRepo.watch` writes `ask_after` and clears `asked_at` in one statement), so the item is told again by message when it reopens.
4. **An open decision is listed whatever the age of its entry**; the calendar table shows the entries from 30 days back plus every entry that has an open decision.
5. **A `ratios-differ` item counts as told only when the entry's told mark is at or after the provider split's record** (`ratiosDifferTold`, `price_splits.recorded_at`): the two entry items share the entry's one mark, with no column of its own, and a mark older than the record belongs to the `not-seen` item the record closed.
6. **The line "This split is not on the split calendar." is left out whenever an entry of the ticker was ever listed near the split's day**, gone and dismissed ones included, and for a split dated more than 120 days before today (the calendar does not reach it). It is a statement of fact to the owner and departs on purpose from "a gone or dismissed entry is ignored by every rule".
7. **A hold is released only when both hold**: more than half of the candles of the held days within 2% of the stored close, and the scoped 1.4 comparison over those days not moved. The design has the first only; the second keeps a revision dated after the day kept from outvoting a block of held days that came back changed.
8. **The send after a recorded split** (`makeIbAfterSplit`) first stores the day's reference price when none is stored (the pre-market price, else the previous trading day's close, which the record has just refreshed), acts only while the order day is today (after 16:00 the orders are left to the next morning's job, with one log line), and acts for a run that has a `split-expected` skipped row today and no sent row, whatever rows came after the skip.
9. **On the last pass, a run whose `split-expected` skip finds the plan unblocked is planned at once** (`replan`, once per pass): a split recorded during the 07:00 pass is not left to the next morning.
10. **The banner on a run's page shows only while the plan is blocked `split-expected`**; "Fix shares and price" there has the entry's day fixed.
11. **A prices-changed item with no figures** (a hold made before they were kept) reads "{ticker}: since {date}, the provider's prices changed."
12. **A dismissed gone entry is not told gone**; the runs part of the advance notice is left out when the run lists cannot be read.
13. **The calendar's factor is looked for from 60 trading days back to 3 ahead** with the entry's day itself in `[today - 120 days, today + 10 days]` as the cheap cut (`calendarFactorsOf`); the design says "dated from 60 trading days back to three trading days ahead".
14. **`DayDeps.splitCalendar` is optional like `DayDeps.priceBars`**: without it the job answers `off` and the daily message and the decision messages know nothing of the calendar (the earlier smoke steps run so).

Found while the smoke was written (the code does this and the documents say so):

15. **A list with no row dated from the asked day on is a failed read, also when nothing is wrong**: a quiet fortnight (no split dated in the last 14 days or ahead) would count as unreadable and, after two days, as stale. The real list seems never to be that empty; if it is, that is a false "could not be read".
16. **An entry whose day is more than 14 days past gains no misses any more** (the read asks 14 days back), so an entry dropped from the list after that stays as it is.

The fix wave after the whole-branch review made these rulings (each one is in the code):

17. **A read that lacks more than half of ten or more upcoming entries is `failed`** (`MASS_MISS_FROM` in `pipeline/split-calendar.ts`, `splitCalendarRepo.listedKeys`): a list that dropped most of its rows at once is a failed list, not a postponement of them all; the stored entries stay as they were and no read time is stored. A list of fewer than ten upcoming entries is read as it is, so a quiet calendar that really drops every row still counts its misses.
18. **An entry back from gone is announced again.** `applyAnswer` clears `announced_at` and `gone_told_at` of a row whose stored `missed` was 2 or more, in a statement of its own before the upsert (Drizzle emits an upsert's assignments in the table's column order, so one upsert could not read the old `missed`); `asked_at` is not cleared.
19. **`priceBarRepo.tickers.hold` is one hand-written `INSERT ... ON DUPLICATE KEY UPDATE`**, with `asked_at` assigned before `held_at` (MariaDB evaluates the assignments left to right), for the same reason; the earlier transaction (an update on a row that may not exist, then an insert in the same gap) deadlocked by design.
20. **A `not-seen` item carries `restartedOn`** when the ticker was started again within five trading days before the entry's day, and its message and web text then say so (`decision-not-seen-restarted`, `settings.decisions.notSeenRestarted`).
21. **`checkLog` passes the expected split its logged row holds** when that row's plan was `split-expected` (null for any other row), so such a row checks as it was; the gone message names where to send a run's orders again when an active Infinite Buying run is on the ticker.

## Known limits

From the design:

- Nasdaq.com's list is not an exchange notice and its address is unofficial. When it cannot be read the stored entries keep counting and the owner is told that it is stale (two days).
- A forward ETF split may not be on the list ahead of its day (not confirmed either way). The provider's report still records it; the advance message, the 04:30 wait and the factor to look for depend on the list.
- The list reaches back about six months, and a symbol it spells differently from the provider (a class suffix) is never matched.
- A split the owner enters by hand a day off from the provider's later report counts twice in that run's books; the split notice already names such a pair.
- A hold with no explanation that lasts until nothing overlaps (about 60 trading days) ends only by "Start again". Before this change the daily prices could end it.
- When the provider adjusts a ticker's prices on the evening before a split of a factor under 1.4 and the calendar lists that split only the next morning, the evening's candles are stored in the new terms and adjusted once more when the split is recorded. (The hold's line could be lowered now that it counts a majority: not part of this change.)
- A correction that covers one run does not answer the calendar entry: the Settings list still asks about it two trading days later.
- A lag between the provider's report and its candles that outlasts ten trading days becomes a decision; a "Start again" then stores the provider's unadjusted candles beside the recorded split, and when the provider's candles follow later than five trading days after, nothing compares them (issue #189).

Found by the build:

- **A held ticker whose held days left the provider's 60 trading days stays held after a late report of the split**: the record adjusts the stored candles, but no answer overlaps them, so only "Start again" ends the hold (the smoke asserts it: CNDC).
- **An entry that reaches the calendar after its day left the 5-day window compares nothing in a 5-day answer**: an earlier small-factor change that was already stored is seen only by a 60-day answer that overlaps it.
- **A partial small-factor block among the held days** (the oldest held day at a factor under 1.4, the later ones equal) is outvoted and the hold released, as the rule before allowed.
- **Provisional orders after a web answer on a morning with no pre-market price** stand on the last close; after "fix shares and price" with no split row that close is on the old basis for that day (rare: no trade between 04:00 and 04:30; the run page marks the orders provisional; see issue #141). A message that later makes them final does not say that it replaces them.
- **No orders go out by themselves after a split the recorder does not announce** (recorded with no stored daily price before it): the next morning's 04:30 job plans the run.
- **A partial change of the list's format** (most rows unreadable, one readable) still counts as a complete answer, and the rows left out gain a miss.
- **The advance notice runs only after a successful read**: an entry first stored on a day the notice failed is told at the next successful read, and never once its day has passed.
- **A restored entry is not asked about again by message** (its mark stays); a correction that covers one run does not answer the entry, so the Settings list still asks about it.
- **A gone entry of a ticker that is no longer tracked is not told gone.**
- **The "not on the split calendar" line needs a read in the last two days**: with the calendar stale, never read or unreadable the announcement says nothing either way.
- **The flaky DB failure, found and fixed**: the DB test "two first holds of one ticker at once both succeed: 20 pairs on two connections" failed in about 2 runs of 100 (7 of 300 runs of the file before the fix; the upsert was rejected after five deadlock retries). Cause: `tickers.hold` ran an `UPDATE` of a row that does not exist (a gap lock) and then an `INSERT` into the same gap in one transaction, so two first holds of a ticker deadlocked by design, and 40 such transactions in one index gap exhausted the retries. Fixed by making `hold` one statement (ruling 19); 300 runs of the four `db-price-bars*` files then showed no failure. The tickers of those files also carry the process id now, so that two test commands at once cannot collide.
- **The smoke's split announcements follow the stories' clock**: both kits give `makeSplitNotice` their clock (`now`), and the candle story clears the setting `splitCalendarReadAt` before its first step (one direct write), so that CNDB's announcement does not depend on the Infinite Buying half having read the calendar before it, and neither assertion depends on the real date. The smoke's other wall-clock reads, checked: the capture handlers of `e2e.ts` (`today` only: `/status` takes the order day from the real time of day), the dashboard route when `http.now` is unset (the stories set it), `e2e.ts`'s scratch database name.

## Deferred follow-ups

Code:

- The decisions notice's in-process guard (`notifySplitDecisions`) has no takeover for a call that never returns: a call that hangs makes every later call answer 0 until the process restarts.
- A told mark written in the same second as the split's record counts as told (`ratiosDifferTold` compares seconds).
- `holdContext` applies the restart exception, so a twice-adjusted hold shows no context.
- The restart route reads the whole status to find one row; no test runs the decision board against the real repositories (the DB suite tests the repository, the smoke the board).
- The in-lock race branch of the 04:30 job can store a last close as a waiting run's reference.
- **After an entry turns gone on a morning it blocked a run, the orders are not sent by themselves.** The after-split step runs only on a record of a split, so a run that was skipped for the entry and is unblocked by it going away waits for the owner: the gone message tells him to send the orders again from the run's page (`Resend`). Calling the after-split sender from the calendar read (when an entry turns gone, or is dismissed from the Settings page) is the follow-up.
- `DailyAnswer.bars` (`fetchDaily`) is read by nothing since the daily judgement was removed: only its splits are.
- The run lists are read twice per advance notice (once for the tickers, once for the runs text); the advance notice's "no run is on this ticker" overlaps the split notice's `split-recorded-none`.
- Lowering the hold's line of 1.4 now that it counts a majority (it would catch small splits the calendar does not list); the Korean calendar (KRX KIND) with issue #182; recording a split by itself on the split morning from the calendar and the pre-market price (the design's second approach, dropped).
- A "recovered" message when a held ticker is released; the Settings lists reloading by themselves; a "last run failed" state.
- A list that is quiet for a fortnight counts as an unreadable one (15): accept a list with no row from the asked day on when the answer is otherwise well formed, or ask from further back.
- One `60d` comparison some days after a "Start again" (or after any recorded split: clear the 30-minute backfill mark at the record), which closes the window where a restarted ticker with an unadjusted past is not compared any more.

Tests:

- The smoke does not drive a `ratios-differ` item (acknowledged by "OK"), a `lagging` explanation, a calendar entry whose ratio cannot be read, or a split dated near a weekend or holiday; the unit suites do (`split-decisions.test.ts`, `split-explanation.test.ts`, `split-calendar-rules.test.ts`). Its list is a fake of the real endpoint behind the real reader, not a recording of a live answer.
- `bars-behind` still has no smoke line (it has a unit test).

Documents:

- The plan's task bodies are as first written; where they differ from "Where the build departs from the design" above, the code and this file are right.
- The spec says "Settings page ... a held row of the candle table says 'Stopped: needs your decision' or what it waits for"; the texts the build uses are in `apps/web/src/i18n/en.json` (`settings.bars.state.terms-changed*`), and the three README and AGENTS lines that quote them follow those.

## For the controller to post

- **GitHub issue #189** ("Candle holds: changes of share terms the guards still miss or resolve wrongly"): the split calendar change closes, or changes, this much of its list, and the following remain.
  - *Closed:* **"Start again" during a reverse lag**, while the hold has an explanation. A split recorded one to five trading days after the day the hold kept, with the factor of the hold, makes the hold `lagging` (through the tenth trading day after the split's day), and `POST /api/price-bars/:ticker/restart` answers 409 `explained` (`settings.bars.restartExplained` in the dialog); the row has no button any more (the button is in "Needs your decision") and the hint that read the factor the wrong way round is gone. A "Start again" within three trading days after which the same figures would mean the refetched candles were adjusted twice makes the hold a decision at once instead.
  - *Closed:* **a split of a factor under 1.4 that the provider never reports (a 5-for-4)**, for a split the calendar lists: the collector looks for its factor in the stored candles (`calendarFactorsOf`, `calendarShown`: more than half of the compared candles dated before the entry's day within 1% of the stored close times d/n) and holds the ticker. Not closed for a split the calendar does not list.
  - *Closed:* **check (c) of the daily comparison** and every item that rested on the daily prices: the judgement by daily prices is removed (`judgeByDaily`, `market/price-bar-daily.ts`, `priceBarRepo.lastRegularCloses`); a hold ends only on agreement of the candles of the held days (and a hold that kept no candle of those days stays). So a real one-day move of 40% inside a hold, and a hold whose stored candles have no regular-session candle, no longer decide anything.
  - *Closed in part:* **a corrected candle dated after a real change**: the release part is closed (a hold is released only on agreement over the candles dated on or before the day it kept, with the 1.4 comparison over those days not moved, and nothing compared keeps the hold); the first detection passing as "revised candles" remains.
  - *Remain:* the first backfill made after the provider adjusted its prices and before it reports the split (suspected, not reproduced; the calendar's factor cannot compare candles that are not stored yet); a wide answer that overlaps nothing stored for a ticker that is not held; a provider that changes its prices and never reports the split (only "Start again"); the reverse lag that outlasts ten trading days (a decision, and a "Start again" then stores unadjusted candles beside the recorded split); a held ticker whose held days leave the provider's window (only "Start again"); the "recovered" message; `store`'s deadlock retry has no test.
- **GitHub issue #182** (trading platforms and the Korean market): the findings of the split calendar's measurement on 2026-12-01 for the Korean market. **KRX KIND** (`kind.krx.co.kr`, a web form, no login) publishes listing-change notices `변경상장(액면변경)` with the stock code, whether it is a split or a reverse split, the par value before and after and the effective date, issued one trading day before: it is the source for a Korean split calendar. The other sources were checked and are not for Korea or not good enough: Nasdaq.com's list (used for the US) covers US exchanges only; NYSE's corporate actions page lists reverse splits only (178 of the newest 3,000 rows, no ratio, pagination only); Nasdaq Trader's alerts list reverse splits of Nasdaq-listed issues only, with the ratio in free text; Yahoo's split calendar has no ETF at all, rounds ratios to whole numbers and missed a KOSDAQ reverse split that Yahoo's own chart answer has. The calendar built for the US (`split_calendar` with `source` `nasdaq`, `fetchSplitCalendar`, the job, the decisions and the blocked Infinite Buying run) is a model for a second source: add a source value, a reader that answers `CalendarSplit[]`, and the rules of the entries (gone, recorded, answered) carry over; the trading calendar, the time zone and the symbol spelling (`.KS`) are the part issue #182 already lists.
