# A split calendar, and decisions the owner makes when it does not settle things

Date: 2026-12-01. Follows `2026-12-01-intraday-candles-design.md` and `2026-12-01-candle-holds-design.md`,
both merged (#188). Branch `feat/split-calendar`.

## Intent and why

The app learns of a stock split from one place today: the price provider's own report (`events.splits` of
its chart answers). Everything it does when prices change with no report is guessing: it holds the ticker's
candles and tries to work out from the provider's daily prices whether collecting may go on. The reviews of
that guessing left a list of gaps (GitHub issue #189), and on a split morning the Infinite Buying orders can
go out on pre-split books when the provider has not reported the split by 04:30.

The owner's direction: use a split calendar to settle what can be settled, and put every inconsistency the
calendar does not settle in front of the owner to resolve by hand, on the web, with a Telegram message that
says so. Simpler rules, no silent guesses.

## What was measured (2026-12-01)

- **Nasdaq.com's stock splits list** (`https://api.nasdaq.com/api/calendar/splits?date=YYYY-MM-DD`, the
  data behind `nasdaq.com/market-activity/stock-splits`, fed by EDGAR Online): open JSON, needs browser-like
  headers. It answers every split with an effective date on or after the asked date, back to about six
  months at most and forward to what is announced (14 days ahead today). Rows: `symbol`, `name`, `ratio`,
  `executionDate` (`M/D/YYYY`). It lists stocks and ETFs of every US exchange, forward and reverse: QID
  (NYSE Arca) "1 : 4" for 2026-11-19, a "3 : 1" and a "4 : 1" ETF split. Ratio texts seen: `1 : 4`, `3:1`,
  `1:100`, `2 : 15`, `1 : 7.99`, `5%`. The first number is the new share count: `1 : 4` is one new share
  for four old ones, as the provider's "1:4". For the four splits checked (QID, HXHX, VIVK, CBSH) its day
  is the day of the provider's report.
- **NYSE's official corporate actions** (`https://www.nyse.com/api/nyseservice/v1/corpax/`): reverse splits
  only (178 of the 3,000 newest rows, no forward split), no ratio, pagination only. Not used.
- **Nasdaq Trader's corporate action alerts** (RSS): reverse splits of Nasdaq-listed issues, ratio in free
  text. Not used.
- **Yahoo's split calendar**: no ETF at all (TQQQ, SOXL, QID: none, all time), ratios rounded to whole
  numbers, and it missed a KOSDAQ reverse split that Yahoo's own chart answer has. Not used.
- **KRX KIND** (`kind.krx.co.kr`, a web form, no login): listing-change notices `변경상장(액면변경)` with the
  stock code, split or reverse split, par value before and after and the effective date, issued one trading
  day before. This is the source for the Korean market, which the app does not collect yet.
- **The provider's chart answer** listed today's splits by 09:28 New York and did not list tomorrow's.
  Whether it lists a split of today at 04:30 was not measured.
- Not confirmed: whether Nasdaq.com's list showed TQQQ's forward split of 2025-11-20 ahead of its day (it is
  outside the list's history).

## Goals

1. The app keeps a calendar of announced splits for the US market and tells the owner when one appears for
   a ticker it tracks (a ticker of an active or paused run, or on the owner's candle list).
2. A change of prices is never stored in mixed terms, also when its factor is small: when the calendar
   lists the split, the app knows the factor to look for.
3. A hold says what it waits for when the calendar or a recorded split explains it, and is a decision for
   the owner when nothing does. Every such decision is listed on the web, and the owner is told by Telegram
   to go there.
4. On a split morning the Infinite Buying run does not send orders on pre-split books: it waits for the
   split to be recorded, and at 07:00 the owner is told what to do on the web.
5. The rule that ends a hold by comparing with the provider's daily prices is removed.

## Non-goals

- The Korean calendar (KIND). It is built with support for the Korean market (issue #182), where today's
  findings are noted.
- Deciding on Telegram. Decisions are made on the web; Telegram only tells.
- Recording a split from the calendar. Only the provider's report records one (see Approaches).
- Adjusting mean-reversion and Value Rebalancing books for a split (issue #158). The advance notice names
  their runs, as the split notice does.
- A second US source as a cross-check.

## Anti-goals

- A split recorded twice, or recorded while the provider's prices are not adjusted for it. Either leaves
  stored prices in two sets of terms.
- A decision the owner is never told about, or told about without being told where to make it.
- An owner asked again about something already decided, or locked out of the one action that would fix a
  state.

## Approaches

1. **The calendar explains, the provider records, the owner decides the rest** (built). The provider's
   report stays the only thing that records a split, so the recorder does not change. The calendar tells
   ahead, makes the 04:30 job wait, tells the collector which factor to look for, says what a hold is
   waiting for, and decides what the owner is asked.
2. **Two signals of three**: the app records a split by itself when the calendar lists it and the stored
   prices show it. This was the proposal the owner first accepted. The builder's check of it found
   sequences that record one split twice: the calendar's ratio or day differing slightly from the
   provider's later report (`1 : 7.99` against 1-for-8; a day's difference), a past entry that was
   postponed, and daily prices that cannot tell "not adjusted yet" from "adjusted already". Each needs a
   rule of its own, which is the guessing this change is meant to remove. Dropped for 1: what it gained
   (no question when the provider adjusts its prices and never reports) is a case the owner is now asked
   about after five trading days.
3. **The calendar records on its day.** The stored prices follow the provider's adjusted figures, so
   recording before the provider's prices show the split creates the mismatch the holds exist to prevent.

The owner chose the web for decisions, with a Telegram message that points there.

## The calendar

A new shared table `split_calendar`: `id`, `ticker`, `effective_on`, `numerator`, `denominator` (new shares
for old ones, in lowest terms; both null when the ratio text could not be read), `ratio_text` (as given),
`source` (`nasdaq`), `first_seen_at`, `last_seen_at`, `missed` (how many complete answers in a row lacked
it), and the owner's decision on it (`dismissed_at`, `ask_after` (a date), `acknowledged_at`) and what was
told (`notified_at`). Unique by `source`, `ticker`, `effective_on`. Every row of an answer is stored,
tracked ticker or not, so that a ticker tracked later has its recent entries.

An entry is *gone* when `missed` is 2 or more: two complete answers in a row whose range covers its day
did not list it (postponed or cancelled). An entry that comes back is not gone any more. A gone or
dismissed entry is ignored by everything below.

An entry is *recorded* when a split row of the ticker with source `provider` is dated within three trading
days of its day, whatever the ratio. It is *answered* when a split row of either source (the provider's or
one the owner entered) is.

Reading it (`packages/market-data`): one function that fetches the list from a date on and parses each row.
Ratio texts: `a : b` and `a:b` with decimals (scaled to whole numbers, then reduced: `1 : 7.99` is 100 for
799) and `p%` (a stock dividend: `5%` is 105 for 100, so 21 for 20). Any other text, and a ratio with a
part outside 1 to 1,000,000, is stored with a null ratio. The request has the 15-second limit of every
provider request, and `fetch` is injectable. An answer is *complete* when it is a 200 with the list's JSON
and at least one row; anything else is a failed read and changes nothing.

The job runs every day at 04:15, 12:15 and 20:15 New York. It asks from 14 days back (from 180 days back
while the table is empty), stores the rows, counts the misses, and remembers when it last succeeded (a
setting). It never throws. The 04:15 run is why the 04:30 job has the day's entries. While the calendar is
stale the stored entries keep counting; the owner is told (below).

## The collector

### The calendar's factor

A calendar entry with a ratio n for d says that every price before its day comes back multiplied by d/n
(a 2-for-1 halves them). In `collectBars`, before the hold's comparison, for each entry of the ticker that
has a ratio whose d/n is at least 3% away from 1, is not recorded, and is dated from 60 trading days back
to three trading days ahead: the stored candles of the answer dated before the entry's day are compared
with the answer's. When at least one is compared and more than half of the compared ones came back within
1% of the stored close times d/n, the terms have changed: the ticker is held with those figures (the
candles compared, how many matched, the median factor, the newest matching day as the day kept) and
nothing is stored (`terms-changed`). This is what catches a split of a factor under the hold's line of
1.4. A ratio within 3% of 1 (a 2% stock dividend) is not looked for: unchanged candles would be too close
to it.

Once the provider reports the split it is recorded as today, the stored candles are adjusted, the entry is
recorded, and the next comparison agrees.

### Holds

A hold still starts as it does today when more than half of the compared candles, counted up to the newest
one that differs, come back 1.4 times or more away.

It ends when an overlapping answer compares candles of the held days and more than half of them come back
within 2% of the stored close. That is stricter than today's test (not more than half 1.4 times away):
a hold made on a small factor must not end while the candles still differ by it, whatever became of the
calendar entry that found it.

Removed: the judgement by the provider's daily prices (`judgeByDaily`, `market/price-bar-daily.ts`,
`priceBarRepo.lastRegularCloses`, the reach of guard 3's request for a held ticker). A held ticker whose
answer compares nothing of the held days stays held.

A hold has an *explanation*, worked out when it is shown, never stored. With T the day the hold kept and f
its factor (the provider's close over the stored one):

- `calendar`: a calendar entry that is not recorded, with a ratio n for d, dated after T and at most five
  trading days after it, with d/n within 2% of f. The provider's prices show a split the calendar lists;
  the app waits for the provider's report. It holds through the fifth trading day after the entry's day.
- `lagging`: a provider's split n for d is recorded for a day after T and at most five trading days after
  it, with n/d within 2% of f, and the ticker was not started again in the three trading days before that
  day. The stored candles are adjusted and the provider's candles are not yet. It holds through the tenth
  trading day after the split's day. (After a "Start again" just before a split's day the same figures
  mean that the refetched candles were adjusted twice; that hold is a decision at once, and a second
  "Start again" repairs it.)
- none, also for a hold with no figures or no kept day: the hold is a decision for the owner.

While a hold is explained, "Start again" is refused (409 `explained`) and the owner is told that there is
nothing to do. When the explanation runs out the hold becomes a decision, with the explanation's facts
shown beside it. The "looks like a split" hint is removed.

## Decisions

The owner decides on the Settings page, in a list "Needs your decision" above the candle table (not shown
when it is empty). Nothing is stored for the list itself: it is worked out at each request from the holds,
the calendar and the recorded splits. A decision is stored on the calendar row or acts on the hold.

| Item | When | What the owner sees | Choices |
| --- | --- | --- | --- |
| Prices changed | A held ticker with no explanation, or whose explanation ran out | Since when, how many candles came back at what factor; the calendar entry or recorded split near it, if any | **Start again** (delete this ticker's candles and fetch again, as today), or leave it |
| Calendar split not seen | An entry of a tracked ticker that the app held prices of before the entry's day; two trading days past its day; not answered; `ask_after` not in the future; and the ticker is not held | The entry, and that the provider shows neither a report nor a price change | **Keep watching** (asked again after five trading days), **Dismiss** (it did not happen, or the calendar is wrong) |
| Ratios differ | An entry with a ratio and a provider's recorded split of the ticker within three trading days of it whose ratios differ by more than 2%, not acknowledged | Both ratios; the provider's is the one recorded | **OK** |

A split the provider reports that the calendar does not list is not an item: the split announcement says
"not on the split calendar" when the calendar was read in the last two days, and says nothing otherwise.

An entry can be dismissed at any time before it is recorded, not only from its item: the 07:00 message of
an Infinite Buying run sends the owner to do so on the first morning. A dismissal can be taken back.

Routes: `GET /api/split-calendar` answers the decisions, the entries of the tracked tickers from 30 days
back (each with its state: upcoming, recorded, entered by the owner, waiting for the provider, needs a
decision, dismissed, gone) and when the calendar was last read; `POST /api/split-calendar/:id/decision`
with `{ action: 'watch' | 'dismiss' | 'restore' | 'ack' }` (`dismiss` for any entry that is not recorded,
`restore` for a dismissed one, `watch` and `ack` for their open items; 409 otherwise). "Start again" stays
`POST /api/price-bars/:ticker/restart`.

## What the owner is told (Telegram)

Every message that asks for a decision ends by saying where: on the web, Settings page, "Needs your
decision" (or the run's page, for an Infinite Buying run). There is no link: the app has no setting for its
own address.

- **A split appears on the calendar for a tracked ticker** (once per entry, and again when it is gone):
  the ticker, the ratio (or the text as given when it could not be read), the day, and the runs on the
  ticker.
- **A decision opens** (once per item): what it is and where to decide.
- **Once a day while a decision is open or the calendar is stale**: the daily candle message, which is
  sent today only when a ticker is behind, held or without candles, is also sent for these, with a line
  that names the open decisions and the place, and a line when the calendar could not be read for two
  days. Its line for held tickers becomes two: `Price candles for {tickers} are not being stored: the
  provider's prices changed and neither a reported split nor the split calendar explains it. Decide on
  the Settings page ("Needs your decision").` and, for explained holds, `Price candles for {tickers}
  wait for a split to be recorded or for the provider's candles to follow it. Nothing to do.`

## The Infinite Buying morning

A run is *blocked by an expected split* while its ticker has a calendar entry that is dated today or
earlier and on or after the day the run started, is not answered, and that the run has no correction of
its own to cover (a split or a "fix shares and price" correction dated on or after the entry's day). An
entry whose ratio could not be read counts too. This is a blocked state of the run's plan
(`split-expected`), read from the calendar at every read, like the plan's other blocked states: while it
holds no path sends orders for the run, not the 04:30 job, not "Resend", not the orders that go out after
a settle. There is no time limit: it ends when the provider's split is recorded, when the owner enters the
split, covers it with a correction or dismisses the entry, or when the entry is gone.

At the 04:30, 05:00 and 06:00 passes such a run is retried, like a run whose split is pending (each pass
first asks the provider for the ticker, which records a split the provider reports). At 07:00 it gets a
skipped day with the reason `split-expected`: one skipped log row, no hold, and a message that says that
the split calendar lists the split (ratio and day) and the price provider has not reported it; that no
orders were sent; that the orders go out by themselves once the provider reports it; and what can be done
on the web meanwhile. The same happens on every later morning while the run is blocked.

A waiting pass stores the day's reference price only when it is a pre-market price: a last close stored as
the reference would be on the old basis.

On the run's page a banner says the same and offers the three ways out: enter the split (the Corrections
tab's dialog, opened with the calendar's day and ratio), fix shares and price, or dismiss the calendar
entry (the calendar is wrong). After any of them the run's page shows the day's orders as not sent and
"Resend" sends them.

When a split of the ticker is recorded on a day a run has a `split-expected` skipped row and no sent
orders, the run's orders are sent through the path that sends changed orders after a settle (which sends
nothing while the plan is still blocked), with the split shown as assumed as on any morning after a
recorded split.

## The web

The Settings page gains, above the candle table: "Needs your decision" (each item with its evidence and its
buttons; a decision reads the list and the candle table again) and "Split calendar" (the tracked tickers'
entries with their state, and "last read" with a warning when that is more than two days ago). A held row
of the candle table says "Stopped: needs your decision" or what it waits for, and has no button of its
own: the button is in the list.

## Constraints

- The recorder (`market/splits.ts`), `priceSplitRepo.record` and `adjustBarsBefore` do not change.
- English only in code and documents; all copy through the en/ko catalogs.
- No source or test file over about 300 lines. `packages/*` never import `apps/*`.
- Money is bigint myriadths; ratios and factors are integer arithmetic.
- `fetch` and the clock are injectable; no test makes a network request. The calendar's parser is tested on
  a recorded answer.
- `collectBars` and the calendar job never throw.
- Migrations up to `0030` are not edited. The new table is a plain generated migration, pinned whole.

## Left to the builder

- The file layout and the names, and the shape of the decision columns, as long as the routes answer what
  is listed.
- The cron expressions and how the job is wired, following `pipeline/wire.ts`.
- How "the app held prices of the ticker before the entry's day" is read (a stored candle or a stored
  daily price dated before it).
- The Korean of every text, with each catalog's terms, and the English of the texts this document only
  describes.
- The smoke's story, which must drive: an entry that appears (the advance notice); a change of a factor
  under 1.4 that the calendar lists (held, explained, released by the provider's report); a hold nothing
  explains (listed, started again from the list); an explained hold (restart refused) whose explanation
  runs out (listed); an entry the provider never shows (listed, kept watching, then dismissed, with the
  small-factor hold of a dismissed entry staying held); the blocked run (no orders by the job, by "Resend"
  or after a settle), its 07:00 message, the orders going out when the provider reports, and the resend
  after the split is entered by hand.

## Known limits, stated ahead

- Nasdaq.com's list is not an exchange notice and its address is unofficial. When it cannot be read the
  stored entries keep counting and the owner is told that it is stale.
- A forward ETF split may not be on the list ahead of its day (not confirmed either way). The provider's
  report still records it; the advance notice, the 04:30 wait and the factor to look for depend on the
  list.
- The list reaches back about six months, and a symbol it spells differently from the provider (a class
  suffix) is never matched.
- A split the owner enters by hand a day off from the provider's later report counts twice in that run's
  books; the split notice already names such a pair.
- A hold with no explanation that lasts until nothing overlaps (about 60 trading days) ends only by "Start
  again". Before this change the daily prices could end it.
- When the provider adjusts a ticker's prices on the evening before a split of a factor under 1.4 and the
  calendar lists that split only the next morning, the evening's candles are stored in the new terms and
  adjusted once more when the split is recorded. (The hold's line could be lowered now that it counts a
  majority; not part of this change.)
- A correction that covers one run does not answer the calendar entry: the Settings list still asks about
  it two trading days later.
- A lag between the provider's report and its candles that outlasts ten trading days becomes a decision;
  a "Start again" then stores the provider's unadjusted candles beside the recorded split, and when the
  provider's candles follow later than five trading days after, nothing compares them (issue #189).
