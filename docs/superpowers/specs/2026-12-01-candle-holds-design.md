# Candle holds that end by themselves, and why a ticker is not up to date

Date: 2026-12-01. A short design: a follow-up to `2026-12-01-intraday-candles-design.md`, built on the same
branch (`feat/intraday-candles`) before it merges. The owner accepted the approach in conversation; the
points marked "my call" are the designer's and were not discussed.

## Intent and why

The candle collector refuses to store a ticker's new candles when candles it already holds come back from
the provider with prices 1.4 times or more away and no split is recorded (the ticker is *held*; the Settings
table says "Stopped"). Storing them would mix share terms. The branch review found that a hold can become
permanent: after about 60 trading days no 30-minute answer overlaps anything stored, and one candle the
provider corrected is enough to start a hold that never ends. The only way out was by hand in the database.

The owner's question was whether the app cannot detect by itself that collecting may go on. For almost every
case it can. The owner also wants to see why a ticker is stopped or behind, and a button for the one case
the app cannot settle.

A ticker that stops trading (a halt, a suspension, a delisting) is not held: it has no new candles, reads
"Behind", and collecting picks up by itself when candles appear again. That works already and does not
change.

## Goals

1. One corrected candle never holds a ticker.
2. A hold ends by itself whenever the provider's prices and the stored candles are in the same terms again,
   however long the hold lasted.
3. The owner sees why a ticker is stopped (what the app saw) and, for a ticker that is behind or has no
   candle, which of the things the app can tell apart is the case.
4. A "Start again" button on a stopped ticker, for the case the app cannot settle: the provider changed its
   prices and never reports a split.
5. A ticker the provider answers with nothing the app can store is reported, not shown as "Up to date".

## Non-goals

- Candles of markets outside the US (the Korean market first). The owner left it for later; it is GitHub
  issue #182, which also lists adding Korean trading platforms.
- Knowing why a ticker does not trade (a halt, an SEC suspension, a delisting): the provider does not say.
- Overwriting a stored candle of an earlier day with the provider's corrected figures. Earlier days stay
  insert-only (my call: it is the collector's write rule and the next change relies on it).
- Checking a wide answer that overlaps nothing stored, for a ticker that is not held, against the daily
  prices (it would close the known limit "an unreported split in a gap cannot be seen"; left as a follow-up).

## Anti-goals

- Candles of one ticker in mixed share terms. Every rule below may only release a hold on evidence that the
  stored candles and the provider's current prices agree.
- A button that loses history by a slip: "Start again" exists only on a held ticker and asks first, saying
  what is lost.

## Approaches

1. **Only the button** (discard a held ticker's candles and fetch again). Simple, but the owner must act on
   every hold, including one started by a single corrected candle, and loses the 30-minute candles older than
   60 trading days each time.
2. **Detect by itself, button for the rest** (picked). Two rule changes remove the two cases that cannot end
   today; the button remains for a provider that never reports the split. More rules in the guard that
   protects the history, each with its own tests.
3. **Adjust the stored candles by the factor the app observed**, without waiting for the provider. Rejected:
   it records a split the provider did not report on the app's own guess, and a wrong guess cannot be undone.

The owner picked 2 ("Everything you just said, accepted").

## The rules

### A hold starts only when most compared candles moved (goal 1)

Guard 4 of `collectBars` compares the answer's candles of earlier days with the stored ones (`past`,
`storedPast`). Today one candle whose close differs by a factor of 1.4 or more holds the ticker. New rule: of
the candles present on both sides, count the ones that differ by that factor. The terms have changed when
more than half of them differ. A split moves every candle before the split day; a correction moves one.

- More than half differ: the ticker is held, nothing is stored (`terms-changed`), as today.
- Some differ, not more than half: they are revisions. The answer is judged as agreeing (a held ticker is
  released, the answer is stored); the stored candles stay as they are; one log line names how many differed
  and the first one (its start, the stored close, the fetched close).
- With one candle compared and that one differing, the ticker is held (one of one). The job then asks the
  `60d` range, which compares many candles and releases it when the cause was one candle.

### What a hold remembers (goal 3)

`price_bar_tickers` gains three nullable columns, written with every `terms-changed` judged from an overlap
(the time of the first hold, `held_at`, stays): `held_compared` (candles compared), `held_differed` (how many
differed) and `held_factor_ppm` (the median of fetched close over stored close among the ones that differed,
in millionths: 500000 is "came back at half the price"). `release` and the restart clear them. A log line at
each hold carries the same figures and the first differing candle. Migration `0029`, plain generated output,
pinned whole like `0027` and `0028`.

### A hold ends on the daily prices when nothing overlaps (goal 2)

A held ticker whose 30-minute answer has no stored candle of an earlier day in it cannot be compared candle
by candle. Today that is `terms-changed` for good. New rule, for the 30-minute size:

1. Read the last regular-session 30-minute candle's close of each of the newest five stored trade dates that
   have one.
2. Ask the provider for the daily bars and splits from the oldest of those dates through today (the request
   guard 3 already makes for its splits; at most one daily request a call). Its splits go to the recorder
   first, as in guard 3: a pending one answers `split-pending`; a recorded one adjusts the stored candles, and
   the closes of step 1 are then read again.
3. Compare each date's stored close with the daily close of that date, by the same factor of 1.4. When at
   least one date is compared and not more than half differ, the stored candles are in the terms of the
   provider's daily prices. Otherwise the ticker stays held (`terms-changed`).
4. Compare the answer itself with the same daily bars: the close of the last regular candle of each of the
   answer's earlier days against the daily close of that day. When more than half differ, the provider's
   intraday and daily prices are in different terms (one adjusted, the other not yet) and the ticker stays
   held. An answer with no regular candle of an earlier day that has a daily bar has nothing to compare, and
   the ticker stays held until an answer has one (ruled during the build: nothing compared is no evidence).
5. The daily bars themselves must be one series: steps 3 and 4 tie the stored candles to the daily closes of
   old days and the answer to the daily closes of recent days, and say nothing of the days between. When two
   consecutive daily closes of the request (from the oldest of the five stored dates through the newest bar)
   differ by a factor of 1.4 or more either way, the daily prices may be unadjusted across a split the
   provider does not report, and the ticker stays held. (A recorded split leaves no such step, because the
   provider's daily closes are adjusted for it. A real one-day move of that size during a hold also keeps the
   ticker held; "Start again" is then the way out. Added during the build, on the implementer's concern.)
6. All three pass: the hold is released and the answer goes on through the rest of `collectBars` (a `5d`
   answer is then a `gap`, which makes the job ask the wider range; a `60d` answer is stored).

A daily request that fails, or that has no bar for the stored dates, is no evidence: the ticker stays held.

Measured on 2026-12-01 over 59 trading days: the last regular 30-minute close and the daily close differ by
at most 0.5% for TQQQ and 1.5% for QID, across QID's 1-for-4 split of 2026-11-19 (both answers adjusted).

A held ticker with no stored candle of either size is released at once: there is nothing to mix with.

### "Start again" (goal 4)

`POST /api/price-bars/:ticker/restart`: for a held ticker, in one transaction, delete every candle of the
ticker (both sizes) and clear `held_at`, the three evidence columns and both backfill marks. The ticker is
then fetched as a new one: its `5d` candles at the next run, its `60d` and `730d` backfills from 08:00 New
York. 200 `{ ok: true }`; 404 `not-found` for a ticker with no row; 409 `not-held` for a ticker that is not
held (my call: the button is the way out of a hold, not a general delete). A collector call that is in the
middle of that ticker may hold it again with nothing stored; the rule above releases it at the next run.

### Why a ticker is behind or has no candle (goals 3 and 5)

- `collectBars` gains the outcome `no-data` for a provider answer that says it does not know the symbol
  (`MarketDataError('no-data')` of the intraday request). The job counts it with `failed`.
- `barState`: a ticker with no 30-minute candle whose newest run had any outcome is `no-candles` (today an
  outcome of `stored` with nothing written falls through to "Up to date"). With no outcome known it is
  `backfilling`, as today.
- The status route adds `why` to a row whose state is `behind` or `no-candles`, from the newest run's
  outcome (in memory; null after a restart until a run has served the ticker):
  `unknown-symbol` (`no-data`), `request-failed` (`failed`), `nothing-new` (`stored`: the provider answered
  and had nothing to store) and `catching-up` (`gap`, `split-pending`, `splits-changed`, `terms-changed`: the
  app is waiting for a wider fetch or a split record and goes on by itself).
- The status route adds `hold` to a held row: `{ since, compared, differed, factorPpm }` (`since` an ISO
  instant; the three figures null for a hold made before this change).

## What the owner sees

The Settings table, state column (the reason in small type under the state):

```
QID    Run     1,812  11,940  …  Stopped: prices changed like a split            [Start again]
                                 Since 2 Dec: 118 of 120 candles came back at ×4.00.
                                 Looks like a 1-for-4 reverse split.
ABCD   Listed      0       0  …  Nothing fetched: check the symbol
                                 The provider does not know this symbol.
005930.KS Listed   0       0  …  Nothing fetched: check the symbol
                                 The provider answers but has no candles the app can store.
                                 Markets outside the US are not supported yet.
WXYZ   Run     1,790  11,800  …  Behind
                                 The provider answers but has nothing new: the ticker may not be trading.
```

Texts (English; the Korean is written by the builder with each catalog's terms):

- `settings.bars.hold`: `Since {date}: {differed} of {compared} candles came back at ×{factor}.`
- `settings.bars.holdSplit`: `Looks like a {n}-for-1 split.` when the factor is within 2% of 1/n, and
  `settings.bars.holdReverse`: `Looks like a 1-for-{n} reverse split.` when it is within 2% of n (n a whole
  number from 2 to 100; nothing otherwise). The factor is the fetched price over the stored one, so half the
  price is a 2-for-1 split.
- `settings.bars.holdOld` (no figures stored): `Since {date}.`
- `settings.bars.why.unknown-symbol`: `The provider does not know this symbol.`
- `settings.bars.why.request-failed`: `The requests to the provider fail.`
- `settings.bars.why.nothing-new` under *Behind*: `The provider answers but has nothing new: the ticker may
  not be trading.`
- `settings.bars.why.nothing-usable` (the same reason under *Nothing fetched*): `The provider answers but has
  no candles the app can store. Markets outside the US are not supported yet.`
- `settings.bars.why.catching-up`: `Catching up by itself at one of the next runs.`
- `settings.bars.restart`: `Start again`; the dialog `settings.bars.restartTitle`: `Start {ticker} again?`,
  `settings.bars.restartBody`: `This deletes every stored candle of {ticker} and fetches again what the
  provider still serves: about 60 trading days of 30-minute candles and about three years of 1-hour candles.
  Older 30-minute candles are lost. Use it when the provider never reports the split.`,
  `settings.bars.restartConfirm`: `Delete and start again`; a failed request shows the page's usual error
  text.
- Telegram `bars-terms-changed`: `Price candles for {tickers} are not being stored: the provider's prices
  changed like a stock split that is not recorded. Collecting goes on by itself once the provider reports the
  split. If it never does, use "Start again" on the Settings page.` (the Korean uses the catalog's word for
  "reports", 보고).

The table reloads after a restart. The two other Telegram lines do not change.

## Constraints

- `collectBars` keeps its order of checks and still never throws; `priceBarRepo.store` stays the only writer
  of candles and the restart the only deleter.
- Money stays bigint myriadths; the factor is integer arithmetic.
- No source or test file over about 300 lines; all copy through the en/ko catalogs; `fetch` and the clock
  injectable; migrations `0027` and `0028` are not edited.
- The smoke gains: a single revised candle that does not hold; a hold with nothing overlapping that ends
  through the daily prices once the provider reports the split; "Start again" on a held ticker.

## Left to the builder

- The SQL of "the last regular candle of each of the newest five dates" and whether the daily request is
  shared with guard 3's by restructuring or by a second call site (at most one request a call either way).
- Where the reason and the hold line sit in the table cell, and the dialog's component (the app's `Modal`).
- The wording of the log lines.

## Documents

`AGENTS.md` (the `price_bars`, `collectBars`, job, notice and status-route bullets, the migrations paragraph,
the repo map), `README.md` ("Price candles": the states, what to do about each, the button) and the followups
file (the known limit "a hold can become permanent" is rewritten to what remains: a provider that never
reports a split, answered by the button; the three code follow-ups this builds are removed; the non-goals
above are added).

## Amendments after the review of the whole addition (2026-12-01)

The review walked the rules above through the job, run by run, and found two sequences that end with candles
in two sets of terms and nobody told. These amendments replace the rules above where they differ.

### Candles dated after the change are no evidence

A change of terms moves every candle before one day. The candles from that day on come back as they were
stored and say nothing about the ones before. Counting them let a real change pass as "revisions" (exactly
half of a `5d` overlap), and let a held ticker be released by the candles stored since the change.

- **The majority is counted up to the newest candle that differs.** Of the candles compared, only the ones
  dated on or before the trade date of the newest differing one count. The terms have changed when more than
  half of those differ. (One corrected candle among a day's candles is still a revision; a split is every
  candle up to its day.) The same rule serves the comparisons with the daily closes.
- **A hold remembers the day through which the candles differed** (`held_through`: the trade date of the
  newest differing candle; a later hold keeps the later of the two days). Only evidence about candles dated
  on or before that day ends the hold: an overlapping answer releases it when candles of those days are
  compared and not more than half of them differ; the daily comparison reads the newest five stored trade
  dates on or before that day. A hold from before this column has no such day and is judged on every candle.

### A `5d` answer never ends a hold it cannot compare

A held ticker whose `5d` answer compares no candle of the held days stays held (`terms-changed`), with no
daily request: only a wider range can store beside the old candles, so the daily comparison is made by the
`60d` call, which judges and stores in one call. (Before, the 04:33 `5d` released the hold through the daily
prices and answered `gap`, and the `60d` hours later was stored with no comparison of its own.)

### "Start again" and a split reported afterwards

The candles fetched after "Start again" are in the provider's terms of that moment: the prices had changed
already, which is why the ticker was held. When the provider reports that split later, recording it must not
adjust them a second time. So the restart keeps its day (`restarted_on`, the New York date), and a provider's
split dated on or before that day changes none of the ticker's candles (logged). A split dated after it
adjusts as always. Should a skipped split have been one the refetched candles did not include, the next
comparison holds the ticker and "Start again" is the way out again.

The dialog's body gains: `If the provider reports the split later, the candles fetched from now on are left
as they are.`

### A symbol with no rows is not an unknown symbol

The provider answers 404 for a symbol it does not know and 200 with a result and no rows for one it knows
that has no candle in the range (measured: `FRCB`, `SBNY`, `GTII`). Only the first is `no-data`
(`unknown-symbol`); the second is an answer with no candle (`stored`, nothing written; the reason reads
"nothing new" or "no candles the app can store").

### A press on a row that is no longer stopped

When "Start again" answers 409 `not-held`, the dialog says `{ticker} is no longer stopped; nothing was
deleted.` (`settings.bars.restartGone`), offers only to close, and the table is read again.

Migration `0030` carries `held_through` and `restarted_on` (both nullable dates on `price_bar_tickers`);
`0029` is not edited.
