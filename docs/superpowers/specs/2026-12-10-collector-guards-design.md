# The candle collector's guards (G11c) — Design

Owner's decisions, 2026-12-10. This is fix group G11c of the IB issue triage, the last of G11's three groups ("candles and calendar"). `main` is at
1ce0576, which holds G1 to G11b. Items: 189.2 to 189.9, `store`'s deadlock retry test and its reliance on REPEATABLE READ (#189); 196.8, 196.9,
196.15, 196.16 and the line of 1.4 (#196). The items carry no numbers in the issues; they are numbered by their order in the issue body (189.1 is
the first bullet of #189, 196.1 of #196, the unnumbered "mass-miss latch" and "1.4 line" lines aside), which matches every number the earlier
followups cite. Every finding below was checked at 1ce0576.

## Intent and why

The candle collector (`collectBars`, `apps/server/src/market/price-bars.ts`) is the only writer of 30-minute and 1-hour candles. Its job is that
a ticker's stored candles are in one set of share terms: when the provider's answer shows the past in other terms, the ticker is held and nothing
is stored until the two agree again. G11a made IB's books safe from what the store may still hold (a day whose candles disagree with its stored
prices is judged without them, `apps/server/src/domain/ib/candle-check.ts`), but the simulators and the price chart read the candles as stored.

Four faults remain in the hold rule and its edges:

- **A real change can pass as "revised candles" (189.2).** `compareTerms` counts the compared candles up to the newest one that differs. A
  corrected candle dated after a real, unreported change stretches that count over days the change did not move, the majority fails, the answer is
  logged as revisions and stored: two sets of terms.
- **One corrected candle holds a ticker every morning (189.9).** A lone corrected candle that is the only compared candle of the oldest compared
  day wins its count one to zero in the morning's `5d` answer; the `60d` from 08:00 compares that whole day and releases. It repeats until the day
  leaves the `5d` window, and since G11b each release sends a "recovered" line (`bars-released`).
- **Small splits pass (189.3, 196.9, 196.16, the line of 1.4).** A change of terms is a factor of 1.4 or more. A split of a smaller factor that the
  calendar does not list (or lists only after the provider applied it, 196.9) passes every guard, and a small-factor block on the oldest held day
  is outvoted at release (196.16). The line was set when one differing candle could hold a ticker; it now counts a majority.
- **Holds that cannot end, and splits seen late (196.15, 196.8).** A held ticker whose held days have left the provider's 60 trading days stays
  held after the provider reports the split and the stored candles are adjusted for it: no answer can compare those days, so only "Start again"
  ends it. A calendar entry first listed after its day left the `5d` window is never compared with a wide answer.

And two hygiene items: `store`'s deadlock retry has no test, and `store`'s guard relies on REPEATABLE READ without asking for it.

After G11c:

- a change of terms is found by a majority up to any day, with at least three differing candles, at a line of 1.1;
- one or two corrected candles never hold a ticker;
- a hold whose held days left every answer ends when a recorded provider split has adjusted those days by the hold's factor;
- a split the calendar lists late gets one `60d` answer to be looked for in;
- `store` asks for REPEATABLE READ, and its retry is tested.

## The owner's decisions (binding)

1. **Scope.** G11c is the items above. The "MR and VR split pause" of the G11b followups is not part of G11 at all: it becomes its own group, G15,
   which takes over #158 and gets its own design after G11c. G12 and G14 keep their numbers.
2. **189.4 and 189.5 are known limits (option A).** An answer that overlaps nothing stored (a first backfill after the provider adjusted and
   before it reports; a wide answer for a ticker back after more than 60 trading days) is stored with only the provider's reported splits to go by.
   G11a's guard keeps IB's books safe from it; the simulators and the chart may read a mis-adjusted stretch. No check against stored daily closes.
3. **The hold rule: approach 1** (below, Approaches): a majority at any differing day, with a minimum, in `compareTerms` itself.
4. **The won't-fix marks of G11a** (201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6, 191.9 to 191.12; 191.13 fixed by #198) were
   applied to #191, #196 and #201 on 2026-12-10. The G11a followups line that says they could not be applied is corrected in this change.

## Approaches (the hold rule)

1. **Chosen: a majority at any differing day, with a minimum.** For each day that has a differing candle, ask whether more than half of the
   compared candles dated up to that day differ; the terms changed when one day passes and at least three candles differ up to it. One function
   changes, the hold and the release check both use it, and the stored figures keep their meaning.
2. **Day votes.** A day differs when most of its own candles differ; the terms changed when the oldest days up to a cut all differ. Cleaner in
   principle, but the stored figures (`held_compared`, `held_differed`) would become day counts, which ripples into `holdExplanation`, the
   Settings table, the log lines and every test that pins them.
3. **Patches beside `compareTerms`.** A re-check by day only when the answer reads as revisions, and a separate rule against a lone candle. The
   same results as 1 with two rules to reason about.

## My calls (each with its cost if wrong)

- **C1: the line is 1.1, and it is the collector's own.** `differs` (1.4) is also IB's candle check C (`candle-check.ts`: no candle's close of
  the day may differ from the stored close by a change of terms). That check compares different moments of one day, where a leveraged ETF moves
  10% for real; lowering `differs` would make IB drop real days. So `differs` stays as it is, and the collector's comparison gets its own
  predicate at 1.1. Measured for this call: Yahoo does not adjust intraday candles for dividends (59 ex-dividend days of TSLY, NVDY, MSTY, ULTY,
  CONY and JEPQ in the 60-day window: the day-before 15:30 candle matched the unadjusted daily close within 1.1%, while the dividend-adjusted
  close was 1% to 16% away), so only splits move a stored candle's figures. 1.1 catches every split from 11-for-10 up; the 3% to 10% band is left
  to the calendar's factor and the provider's reports. *Cost if wrong:* a provider that re-bases a whole stretch by 10% or more for another reason
  holds the ticker (loudly, as any hold); a split between 3% and 10% that is neither listed nor reported still passes.
- **C2: the minimum is three differing candles.** A split moves every candle before its day, and every answer that overlaps the stored candles
  holds at least the oldest compared day's candles (a regular day has 13 30-minute candles, 32 with the extended sessions). *Cost if wrong:* a real
  change shown by only one or two stored candles is stored as revisions.
- **C3: the 196.15 release is in `collectBars`, at the point where an answer wider than `5d` compares nothing of the held days.** Not at the
  split's record: a hold whose days are still in the provider's window is ended by the next answer's agreement as today, and the new rule only
  answers the case no answer can. A `60d` is the widest 30-minute answer, so when it compares nothing of the held days no answer will; a `5d`
  that compares nothing (held days 6 to 60 trading days old) keeps the hold as today, and the job asks the `60d` that judges it. *Cost if wrong:*
  a hold stays until the next `60d` after the record (from 08:00 New York) instead of ending at the record.
- **C4: 196.8 is in the candle job (`serveTicker`), stateless.** An entry that was already too old for a `5d` answer on the day it was first
  seen, and first seen after the ticker's 30-minute mark, clears the mark, so the existing backfill path asks one `60d`; the `60d` that stores
  stamps a new mark, later than the entry's first sight, so it is asked once. An entry first seen in time was looked for by every `5d` answer
  while its day was in the window and asks nothing. No column, no wiring into the calendar job, and a restart loses nothing. *Cost if wrong:* a
  late entry waits for a backfill place (from 08:00 New York, two tickers a run).
- **C7: decision 4's "recorded after the hold" reads `price_splits.recorded_at`, which is set at insert only.** A provider's report that replaces
  an owner's row recorded before the hold (`replaced-owner`), or amends a provider row, adjusts the candles at a later moment the row does not
  show, and a record in the hold's own second does not count: those holds stay until "Start again", as today. A known limit, not a migration.
  *Cost if wrong:* a rare hold (an owner's split entered before the provider changed its prices, with the held days then leaving the window)
  needs the owner's "Start again".
- **C8: the smoke's CNDC story shows the release.** Step 13 of `scripts/e2e-price-bars-holds.ts` is exactly 196.15 (factor 2,000,000, a 1-for-2
  recorded on `FAR1` two trading days after the kept day, after the hold, no restart) and today asserts the ticker stays held. It is rewritten to
  show decision 4: the 08:03 `60d` releases CNDC and stores, the new log line, and the next morning's `bars-released` line. A "still held" case of
  that story (a ratio that does not fit) is the builder's call; the unit tests cover every failing condition.
- **C5: no migration, no new text.** Every new line is a log line; `IB_ENGINE_VERSION` stays 5; `packages/` is not changed.
- **C6: #189 and #196 close with this change** (the PR's keyword): every item of each is then built, closed earlier, won't fix or a known limit
  recorded in the followups.

## Goals

- `compareTerms` finds a change of terms by a majority up to any differing day with at least three differing candles, at the collector's line of
  1.1 (decisions 1 and 2).
- The release check inherits it, so a small-factor block on the oldest held day keeps the hold (decision 3).
- A hold whose held days no answer compares ends when a recorded provider split adjusted them by the hold's factor (decision 4).
- A late calendar entry gets one `60d` (decision 5).
- `store` asks for REPEATABLE READ; `store`'s retry is tested (decision 6).
- The docs say what the collector does now, and the known limits say what it does not.

## Non-goals and anti-goals

- No check of an answer that overlaps nothing (owner's decision 2). No change to the calendar's factor check (`calendarShown`), to IB's candle
  check or to `differs`.
- No change to which candles IB reads, to `packages/strategies` or to `IB_ENGINE_VERSION`.
- MR and VR split handling (owner's decision 1: G15).
- Anti-goal: a hold that comes and goes on its own. Every new rule must leave a ticker held or not held on the same evidence, run after run.
- Anti-goal: more provider requests than one `60d` per late entry per ticker.

## Constraints

- Money and prices are bigint myriadths; every comparison is cross-multiplied, nothing is rounded (as `differs` and `within` are).
- No source file over about 300 lines: `apps/server/src/market/price-bars.ts` is 180, `price-bar-terms.ts` 118, `apps/server/src/pipeline/price-bars.ts`
  259, `apps/server/src/domain/split-decisions.ts` 258, `apps/server/src/db/repos-price-bars.ts` 284. New logic that does not fit goes to a new file.
- The agent docs change in the same commit as the behaviour (AGENTS.md "Same change"); the checker must pass.

## Items mapped

| Item | What happens |
| --- | --- |
| 189.2 (a corrected candle after a real change) | Built: decision 1. The release half was closed by the split calendar work. |
| 189.3 (an unreported split under 1.4) | Built for 1.1 and up (decision 2); under 1.1, a known limit unless listed or reported. |
| 189.4 (a first backfill after the provider adjusted) | Known limit (owner's decision 2). |
| 189.5 (a wide answer that overlaps nothing) | Known limit (owner's decision 2). |
| 189.6 (check (c) of the daily comparison) | Closed earlier: the daily judgement was removed. Recorded only. |
| 189.7 (holds until "Start again") | The 40% move and the hold with no regular candle: closed earlier (no daily price decides; a stale doc line is removed). A provider that never reports: stays a decision, a known limit. |
| 189.8 (the reverse lag; candles lost while held) | Candles of a held stretch that leave the window are lost: known limit. The lag itself: the split calendar's `lagging` explanation, then a decision. A held stretch left the window: decision 4. |
| 189.9 (a lone corrected candle) | Built: decision 1 (the minimum). |
| `store`'s retry, REPEATABLE READ | Built: decision 6. |
| 196.8 (a late entry) | Built: decision 5. |
| 196.9 (the provider adjusted before the calendar lists a small split) | Built for 1.1 and up: decision 2. |
| 196.15 (held days left the window, the split reported late) | Built: decision 4. |
| 196.16 (a small-factor block outvoted at release) | Built for 1.1 and up: decisions 1 to 3. |
| The line of 1.4 | Built: decision 2 (1.1, the collector's own). |

## Decisions

### 1. A change of terms is a majority up to any differing day, with a minimum (189.2, 189.9; owner's decision 3)

`compareTerms(stored, fetched, dayOf)` (`apps/server/src/market/price-bar-terms.ts`) works over the compared entries: present on both sides, stored
value above 0. Each has its day and whether it moved (decision 2's predicate).

- For each distinct day D that has a moved entry, oldest first: `compared(D)` is the number of compared entries dated on or before D and
  `differed(D)` the number of moved ones among them. D **carries** when `differed(D) * 2 > compared(D)` and `differed(D) >= 3` (`MIN_DIFFERED`).
- When some day carries, the terms moved, and the figures are those of the **newest** carrying day: `through` = D, `compared` = `compared(D)`,
  `differed` = `differed(D)`, `factorPpm` = the median of fetched * 1,000,000 / stored among the moved entries dated on or before D (the lower
  middle one of an even count, as today), `first` = the moved entry with the smallest key.
- When no day carries, the figures are today's (the newest moved day as `through`, the compared entries up to it, every moved entry, their
  median), and the terms did not move: a "revised candles" log line when something moved, as today.
- `termsMoved(c)` answers whether a day carried (the result carries a flag, or the function recomputes it; the builder's choice). Its callers
  (`collectBars`, twice) do not change.

Why the newest carrying day: a change on day X moves every candle before X, so every day before X carries and the newest of them is the day
before X, the day the hold keeps (`held_through`), as today; a revision after X no longer drags the count over the days X did not move. A lone
corrected candle (189.9) carries no day, because fewer than three moved.

Worked examples for the tests:

- **189.2.** An answer compares 13 stored candles on each of days 1 to 4 (52). An unreported change on day 2 brought day 1's 13 back at half; one
  candle of day 4 is a revision at 0.8. Today: `through` = day 4, compared 52, differed 14, not moved (14 * 2 <= 52), logged as revisions and
  stored. After: day 1 carries (13 of 13), day 4 does not (14 of 52); moved, `through` = day 1, compared 13, differed 13, factor 500000.
- **189.9.** The oldest compared day has one compared candle and it moved; every other candle agrees. Today: `through` = that day, compared 1,
  differed 1, moved (held). After: no day carries (1 < 3); not moved, one "revised candles" line, stored.

**Amended in the build (final review).** The newest carrying day is now the newest carrying day whose own compared candles mostly moved (more than half of that day's), the newest carrying day only when none does: in a wide answer every day after the change carries while the moved candles stay a majority, so one candle revised by 10% on a later day would become `through`, keep the hold past the change (`hold()` keeps the later day), lose its `calendar`/`lagging` explanation and never meet decision 4's reach. Decision 4's release also needs finished candles in the answer and the hold's day before `rangeStart(range, today)`, since an empty answer or a window that still holds the days says nothing of them.

### 2. The collector's line is 1.1 (196.9, 189.3, the line of 1.4; C1)

A new predicate beside `differs` in `price-bar-terms.ts` (name the builder's, for example `shifted`): two prices are in other terms when one is
1.1 times the other or more, either way (`a < b ? b * 10n >= a * 11n : a * 10n >= b * 11n`). `compareTerms` uses it. `differs` keeps 1.4 and its
one caller outside the collector, IB's candle check; its comment stops calling it "the one definition of a change of terms" and says it is the
line of a move too large for one day's trading. The log lines keep their wording.

A hold by the calendar's factor (`calendarShown`) runs first and is unchanged; a listed split is still caught down to 3%.

### 3. The release check inherits both (196.16)

The release of a held ticker (`collectBars`, the `held` branch) is unchanged in shape: more than half of the compared candles of the held days
within 2% of the stored close, and `compareTerms` over the held days alone not moved. With decisions 1 and 2, a block on the oldest held day of a
factor of 1.1 or more, three candles or more, carries that day and keeps the hold, whatever the later held days show.

### 4. A hold whose days no answer compares ends when a recorded split adjusted them (196.15; C3)

Today an answer that compares no candle of the held days keeps the hold (`hold kept, answer compares no candle of the held days`). When the
answer's range is wider than `5d` (C3), before keeping it, `collectBars` now asks whether a recorded provider split explains the hold and adjusted its days. It does when one provider split row of the
ticker has all of:

- its day after the day the hold kept (`held_through`), one to five trading days after it (the reach `holdExplanation` uses);
- a ratio that fits the hold's factor in the direction of a split the provider applied before reporting it: `held_factor_ppm * numerator` within
  2% of `denominator * 1,000,000` (the fit of the `calendar` explanation; a `lagging` hold has the inverse factor and never fits);
- recorded after the hold began (`recordedAtMs` strictly later than `held_at`; a row with no recorded time does not count; C7's limit);
- not skipped by a "Start again" (`restarted_on` null or before the split's day: `adjustBarsBefore` adjusts nothing then).

Then the stored candles of the held days were adjusted by that split into the provider's terms, and the hold is released (`tickers.release`, which
stamps `released_at`, so G11b's daily line names it), with one `[price-bars] hold released, a recorded split adjusted the held days by the hold's
factor:` log line naming the ticker, the split and the figures; the answer then goes on as for a ticker not held (a `5d` that overlaps nothing is
`gap`, a `60d` is stored). A hold with no kept day or no factor is never released this way.

The collector needs the hold's figures (`factorPpm`, `at`, `through`, `restartedOn`: `priceBarRepo.status(ticker)` answers them today, or
`tickers.get` grows) and the ticker's split rows (`priceSplitRepo.listForTicker`, a new `CollectDeps` member wired in
`apps/server/src/wire/price-bars.ts` as `calendarFactors` is). The fit and the reach are worked out by one pure function, near
`holdExplanation` in `apps/server/src/domain/split-decisions.ts` (which shares its constants) or in a new file of `apps/server/src/domain/`
if that file would pass 300 lines.

### 5. A split listed late gets one 60d (196.8; C4)

In `serveTicker` (`apps/server/src/pipeline/price-bars.ts`), after the stale-mark step and before the fetch: a ticker marked backfilled for 30
minutes (`backfilled30mAt` known) with stored 30-minute candles, that has a calendar entry among the ones the collector looks for
(`calendarFactors(ticker, today)`) that was **listed late** is unmarked. An entry was listed late when its first sight
(`split_calendar.first_seen_at`) is later than the mark, and its day is on or before the trading day after the start of the `5d` window of the
New York day it was first seen (`effectiveOn <= nextTradingDay(rangeStart('5d', seenOn))`; `rangeStart` exported from
`apps/server/src/market/price-bars.ts`). The trading day after `rangeStart` is included because during the day a `5d` answer begins one trading
day after `rangeStart`, and an entry dated on an answer's first day compares nothing: one extra `60d` is the cheaper error. The unmark comes with one
`[price-bars] a split the calendar listed late asks for 60d:` log line naming the ticker and the entry. The ticker then asks `60d` at the next
run that may backfill, as a gap does; the `60d` that stores stamps a mark later than the entry's first sight, so the entry asks no more. A failed
unmark is logged and the fetch goes on (`unmarkQuietly`).

`CalendarFactor` gains the entry's first sight in epoch milliseconds (or `calendarFactorsOf` answers it beside; the builder's choice), and the job's
`PriceBarsDeps` gains `calendarFactors`, wired from the same `calendarFactorsOf`.

### 6. store asks for REPEATABLE READ, and its retry is tested

- `store`'s transaction in `apps/server/src/db/repos-price-bars.ts` is opened with the isolation level REPEATABLE READ (Drizzle's transaction
  config, `isolationLevel: 'repeatable read'`), so the guard's gap lock no longer depends on the server's default. A test fails when the level
  is removed (the builder's choice of how: a DB-gated test on a connection whose session default is READ COMMITTED, or a unit test over the
  transaction's config).
- The deadlock retry (`retryDeadlocks`, five attempts) gets a unit test: a deadlock four times then success succeeds; five times throws; a
  non-deadlock error throws at once; the back-off is asked for attempts 1 to 4. It may move to a small exported helper to be testable.

### 7. Old stored data

Nothing is migrated. A hold made before the deploy keeps its figures and ends by the rules above. After the deploy the line of 1.1 compares
candles already stored: a ticker whose stored candles are already in two sets of terms by a factor between 1.1 and 1.4 (a past 196.9) is held at
its first overlapping answer. That is the guard finding a real fault, and the owner sees it as any hold (the Settings page and the daily line).

## Lock and concurrency

No new lock. The release of decision 4 is the same `tickers.release` statement the agreement release uses, at the same point; the collect route
and the job can already run one ticker at once, as today. Decision 5's unmark is the statement the gap path uses.

## Request cost

Decision 5 adds at most one `60d` per late entry per ticker, inside the existing two backfills a run. Nothing else changes.

## Tests

The builder writes them first (TDD). At least:

- `compareTerms`: the worked example of decision 1 (moved where today it is not); a lone corrected candle on the oldest day, and two, not moved;
  three moved of three on the oldest day, moved; the newest carrying day is `through`; the figures when nothing carries are today's.
- The line: 1.25 and 0.8 move; 1.09 and 0.92 do not; `differs` unchanged at 1.4 (IB's candle check tests pass untouched).
- `collectBars`: an unlisted 5-for-4 is held (was stored); 189.2's sequence is held; 189.9's morning `5d` with a lone corrected candle is stored
  with a revision line and no hold; 196.16's held days with a 1.25 block on the oldest day keep the hold; 196.15's hold released by a fitting
  recorded split with the held days out of every `60d` answer, and kept for each failing condition (no fit, the inverse factor, recorded before
  the hold or in its second, out of reach, skipped by a restart, no figures, a `5d` answer).
- `serveTicker`: a late entry unmarks once and asks `60d` at the next run that may backfill; an entry first seen before the mark, one first seen
  while its day was still in the `5d` window (also on the later runs after its day left it) and a ticker with no stored candles do not.
- `store`: decision 6.
- The existing suites, the DB suite and `scripts/e2e.ts` pass; tests that pinned a factor between 1.1 and 1.4 as a revision are changed with a
  note in the followups.

No new smoke story (my call: the behaviour is the collector's, which the unit and DB suites reach with the fakes). The CNDC story's step 13 is
rewritten to show decision 4 (C8); every other candle and split calendar story must pass unchanged, which also checks that decision 5 asks no
`60d` for an entry listed in time (SPD's entry is never recorded).

## Agent docs and the design record (the Same change rule)

- `docs/agentic_dev/shared/candles-collect.md`: guard 4 rewritten (decisions 1 and 2); the release section (3); a section for decision 4 and one
  for decision 5; "What ends no hold by itself" loses the 40% move and the CNDC sentence (its lines on a hold whose held days left every answer
  now say decision 4); "A gap or a hold asks for 60d" says the `60d` may now end such a hold; Known limits gain 189.4, 189.5, a split under 1.1
  neither listed nor reported, a provider that never reports, the candles lost while held, C7's late adjustment.
- `docs/agentic_dev/shared/candles-store.md`: `store`'s isolation level and the retry's test.
- `docs/agentic_dev/shared/candles-job.md` (or `candles-collect.md`'s backfill section): the late entry's `60d`.
- The IB candle check's doc (`docs/agentic_dev/strategies/ib/`), where it names `differs`: still 1.4, the collector's line now its own.
- `docs/agentic_dev/shared/design-record.md`: this spec, its plan and followups.
- `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md` and `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`:
  the lines of these items marked "changed by G11c" with a link to the new followups. `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`:
  the "could not be applied" line says the marks were applied on 2026-12-10 (owner's decision 4).
- New: `docs/superpowers/followups/2026-12-10-collector-guards-followups.md`.

## Deploy notes

- No migration; no setting; no new text.
- After the deploy, watch the log for `terms changed, ticker held:` on tickers that were not held: decision 7's first finds are real two-terms
  stretches, and the owner decides them on the Settings page as any hold.

## Left to the builder

Names of the new predicate, constant and helper; whether `termsMoved` reads a flag or recomputes; where the decision 4 function lives within the
300-line rule; how `CalendarFactor` carries the first sight; how decision 6's isolation test is made.

## Left open

- **G15, the MR and VR split pause** (#158; owner's decision 1).
- **Known limits** (followups): 189.4, 189.5, a split under 1.1 that is neither listed nor reported, a provider that never reports a change it
  applied, the candles of a held stretch lost as they leave the provider's window, a reverse lag longer than ten trading days (a decision), and
  C7's hold whose split row was recorded before it (an owner's row later replaced, or an amendment) or in its second.
