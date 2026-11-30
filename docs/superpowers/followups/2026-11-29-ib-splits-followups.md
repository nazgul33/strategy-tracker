# Infinite Buying splits and stored prices — deploy notes, what is settled, known limits and deferred follow-ups

Date: 2026-11-30
Branch: `feat/ib-splits-and-prices` (`633e4bb..aa1be11`, plus the smoke, the documents, this note, and the fix wave the whole-branch review asked for)
Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 4 ("Splits and stored prices")
Plan: `docs/superpowers/plans/2026-11-29-ib-splits-and-stored-prices.md` (plan 1 of 3; Parts 1 to 3 of the spec, assumed fills and screenshot intake for IB, are later plans and are not built)

## What the branch does

- **Splits are recorded per ticker.** Every price request (the last-close request of the
  morning, catch-up, evening and 04:30 jobs, and the bar cache) also reads the provider's split
  events. A split that is not recorded yet is written to the new shared table `price_splits`
  together with a refresh of the ticker's stored prices, from its oldest stored day through the
  last finished day, in one transaction. A fractional ratio is stored as two whole numbers
  (1.5-for-1 becomes 3-for-2). The owner gets one notice per recorded split, naming the runs
  on the ticker.
- **An Infinite Buying run assumes a recorded split** dated within its latest cycle until the
  owner answers it. The run keeps running; the morning message explains the assumption and
  carries a "Split as assumed" button; the run page shows a banner with three answers (split as
  assumed, fix shares and price, no split). An answer can be taken back.
- **The replay reads stored closes through the recorded splits**, so a morning before a split
  sees the closes as they traded then, and a run that denies a split reads through the
  provider's adjustment. The run page and the dashboard value the holding the same way.
- **The owner can enter a split or reverse split by hand**, on a split hold or at any time from
  the Corrections tab. It is recorded as the owner's, changes no stored price, and can be
  removed while no run has answered it. A later report of the same day by the provider
  replaces it.
- **No cycle opens on an assumption.** A cycle that looks ended only because of an unanswered
  split waits ("waiting to be settled") until the split is answered.
- **A closed cycle is a record.** Nothing shown for it reads the stored prices, its log rows
  cannot be checked against the current books any more, and it carries a remark for every
  split recorded after it ended.
- **Upgrade step.** At start the server gives every split correction from before this branch
  its recorded split.

Every task passed a task review; two needed one fix round each (the order in which the bar
cache asks for its pieces, and taking back the answer a cycle ended on). The whole-branch
review found no critical issue and asked for one fix wave, which is on the branch: the split
notice lists the IB runs by their answer and points at an owner's split recorded nearby, a
split answer on another ratio than the recorded one is flagged, the web daily log shows the
assumed splits a row was computed on, entering a split by hand says when the run's earlier
answer stands, refuses a day that is not a trading day and checks every other run on the
ticker, the recorder records every split its refresh answer lists, and the hold for missing
closes no longer says that prices moved.

## Deploy notes

- **Deploy the web build and the server together:** the run detail's plan gains
  `assumedSplits`, and the corrections route no longer accepts a free split ratio. An old web
  bundle that posts a split correction with a ratio of its own is answered 422
  (`ib-no-recorded-split` or `ib-split-mismatch`); the new bundle posts to
  `/api/ib/runs/:id/splits` instead.
- **Migration `0022_price_splits.sql`** creates one table and touches no existing table. It is
  applied at server startup.
- **The upgrade step runs at every start and is not awaited.** For each ticker on which an IB
  run has a split correction with no recorded split, it makes one request to the provider and
  writes one line per correction to the log, prefixed `[splits]`. Read those lines after the
  first start. When the build was done no IB run in production was expected to hold a split
  correction, so the step should find nothing to do.
- **More provider requests in the morning.** Every pass of the IB job (04:30, 05:00, 06:00 and
  07:00 New York) now asks for the last close and the split events of each active run's
  ticker, whether or not a close is missing.
- **The first recorded split:** check that the notice arrives, that the next IB morning message
  has the assumption line and the button, and that the button answers.
- **Engine version.** `IB_ENGINE_VERSION` is 2. Log rows written before the upgrade carry 1.
- **Hand-typed splits.** Before deploying, check that production holds no hand-typed split:
  `SELECT COUNT(*) FROM ib_corrections WHERE kind = 'split'`. The upgrade step is correct for
  such rows only while the stored closes around them are still as traded.

## What this settles

Issue #140:

| Point | Settled? |
| --- | --- |
| The bar cache can overwrite stored closes with split-adjusted history, which the replay then adjusts again | **Yes.** Adjusted history is the rule, a split is recorded together with a refresh of the whole history, and the replay reads from the adjusted basis |
| The dashboard values post-split shares at a pre-split close | **Yes.** Shares and prices change basis together, at the moment the split is recorded |
| The fallback reference price of the split day is in the pre-split basis | **Yes.** It is rewritten when the split is recorded |
| A gap among the last five closes is silent, and nothing backfills a close missing inside a cycle | **No.** This is not about splits. It stays open, with issue #133 (backfill a missed session) |

Issue #138:

| Point | Settled? |
| --- | --- |
| A run paused across a split is not caught on resume | **Yes.** A split is recorded per ticker whatever the run's status |
| A morning the job did not run leaves the same gap | **Yes.** Any later price request records the split |
| The split day's own orders are computed before the split can be seen | **Partly.** Yes when the provider reports the split by 04:30 that day; not when it is late |
| Two missing closes raise the hold only at 07:00 | **No.** Unchanged |

Of the known limits in `2026-11-28-ib-core-followups.md`, numbers 6 and 10 are closed by this
branch, and numbers 1 and 5 for every split the provider reports. For a split the provider
does not report, number 1 stands as it was (the safety net looks at the last two closes of an
active run only), and number 5 still applies to the reference price already stored for the
split day. Number 9 (a reverse split that rounds a position down to nothing ends the cycle
with no cash in lieu) still holds, with one change: while that split is only assumed, the
cycle waits instead of ending.

## Known limits

From the design:

1. **A split the provider reports late.** The orders sent before it reports are computed on
   the old basis. The safety-net hold catches the jump the next morning only when the two
   closes fall in one of its bands, and the bands are whole-number ratios (2-for-1 up to
   100-for-1 and the reverse, each within 15%). A fractional split such as 3-for-2 that the
   provider does not report is never held: a close at two thirds of the one before passes the
   check, the day's orders go out for the old share count, and the owner has to enter the
   split by hand. The operator smoke pins this.
2. **A split rounds a fraction of a share down**, assumed or answered. When the broker's
   result differs (cash for the fraction, or a share rounded up), the owner takes the answer
   back if there is one and uses "fix shares and price".
3. **Mean-reversion and Value Rebalancing books are not adjusted for a split.** Their owner
   gets the notice only.

Accepted during the build:

4. **A refresh that leaves out a stored day.** When the provider's answer for the refresh has
   no bar for a day that is stored and dated before the split, the split is recorded all the
   same and one warning is logged (`[splits] <ticker>: the refresh for the split of <date>
   left out N stored day(s)`). Those days keep their price on the old basis.
5. **A split with no stored price before it is recorded silently.** There is nothing to
   refresh, so no notice is sent. The first chart or simulation of a ticker can therefore
   record its whole split history without a message. An IB run whose latest cycle covers the
   day still shows the split as assumed.
6. **A reported split whose refresh keeps failing costs the day.** No run on that ticker is
   planned while the split is pending: each IB pass counts the run as failed, and the 07:00
   pass logs a skipped day with its own message. For mean reversion and VR the close counts
   as missing, and the bar cache answers a provider failure.
7. **The notice for a provider's split that replaces an owner's** always says the stored
   prices were refreshed. With no stored price dated before the split there was no refresh.
   An IB run with stored closes cannot produce that case.
8. **The latest cycle of a closed run still counts as the open one.** A split recorded after
   the run closed is assumed in it, and it lists no later splits. A closed run that still
   held shares shows the assumed-split banner.
9. **Entering a split by hand on a day the run already answered** (it has a split, a manual
   or a no-split correction dated that day) records the split and keeps the old correction as
   the answer. The ratio is not applied until the owner takes that answer back, and the note
   typed with the entry is not stored. The route answers `applied: false` and the dialog
   stays open to say so.
10. **Removing an owner's split is refused with one code**, `ib-split-in-use`, whether a
    run's books would go negative without it or a cycle would end before a later fill.
11. **The bar cache asks for the days after the last finished one first.** When that request
    fails for a reason other than "no data", the whole read fails before any older gap is
    cached; the next read fetches the gaps again.
12. **The reference price stored for a day from the last close is not converted.** When no
    pre-market price was available, the day's reference price is a copy of the last close,
    and the replay reads it as stored. A run that denies a provider's split still reads the
    one that was rewritten to the adjusted close as the split was recorded, and an owner's
    split entered for today leaves that day's reference price on the old basis. In both cases
    that one day's plan mixes the two scales. (Seen while writing the smoke; no test pins it.)
13. **An owner's split dated a trading day off from the provider's later report of the same
    split counts twice** until the owner removes it. The two rows are for different days, so
    the provider's record does not replace the owner's. The notice now points it out when the
    two are within five trading days of each other.
14. **A split hold stays in place after a split is recorded for its pair of days.** The banner
    still says the provider reports none, and its "no split" then denies the recorded split.
    Answering the assumed split releases the hold.
15. **A reported split whose refresh fails for more than ten trading days is no longer
    reported by the daily request.** Closes are then stored on the new basis with no record
    until another request lists the split. The recorder now records every split a later
    refresh answer lists, so the next recorded split of the ticker brings it in.
16. **An assumed split can leave a run's books negative**: a reverse split against a later
    sell booked on the old count, or a broker that rounds up. The plan then shows no warning
    of its own.
17. **A provider's recorded split is never amended.** A later report with another ratio for
    the same day is only logged (`[splits] ... the provider now reports the split of ...`).

The upgrade step, for databases that already hold IB split corrections:

18. A correction the provider does not report on its day is recorded as the owner's split. If
    the stored closes of that ticker had already been refetched adjusted before the upgrade
    (the defect of issue #140), they are read divided twice until the provider's record
    replaces the owner's.
19. When the provider reports the split on another day than the old correction carries, both
    are recorded, and the run counts the split twice until the owner answers the provider's.
20. Two runs on one ticker with different ratios on one day, or two split corrections on one
    day, record one split: the first found.
21. The owner's row the step records also reaches every other IB run on the ticker that has
    no correction that day: it assumes the split there, and reads its earlier closes divided.
22. An owner's row written by the step is replaced only when a later price request reports
    that split. The daily request covers ten days and the bar cache asks only for ranges it
    has not covered, so an old split may never be reported again.
23. A request served before the step has finished reads the closes around an old split
    correction unconverted.

## Deferred follow-ups

Minor findings of the task reviews that were not fixed on the branch.

Market data and the recorder
- `parseSplits` (`packages/market-data/src/yahoo.ts`) checks that an event's date is a finite
  number but not that it is a usable timestamp.
- The warning for a split event without a ratio prints `undefined:undefined`.
- `priceSplitRepo.recordOwner` uses `INSERT IGNORE`, which also hides a truncated value.
- The retry comment in `priceSplitRepo.record` could point at the same comment in
  `barCoverageRepo.add`.
- The recorder (`apps/server/src/market/splits.ts`) loads every stored row of the ticker for
  each refresh only to count the days it left out.
- A split the refresh answer lists that cannot be written after the reported split of that
  refresh was recorded (it is the newer of the two) is counted as pending once and is not
  found again until a request reports it or another refresh lists it. A split that fails in
  the refresh of one reported split and again in the refresh of the next is counted as
  pending twice in that pass.
- A recorded ratio is compared with the reported one only for the splits the request itself
  reports, not for the ones its refresh answer lists.
- Only the warning in `splits.ts` carries the `[splits]` log prefix; its error lines do not.
- The recorder awaits the owner notice inside the price request, which adds its latency once
  per recorded split.

Engine
- `ibCloseAt` does not refuse a ratio part of 0 or below; the values are validated before
  they reach it.

Server
- `GET /corrections` computes `answersSplit` without first freezing an ended cycle, so a row
  can briefly show as removable when the delete would refuse it.
- A "no split" answer to a hold, dated on the day of a recorded split from before the latest
  cycle, denies that older split for the run and cannot be taken back.
- `domain/ib/owner-split.ts` imports `normTicker` from `db/repos-bars`, the first runtime
  import from `db/` in `domain/`; the function belongs in a neutral module.
- Removing an owner's split checks the other runs' answers without holding their locks, so an
  answer booked on another run at the same moment can be left without its split. Entering one
  reads the other runs' books the same way, so a fill booked on another run at the same
  moment is not in the check.
- Entering a split by hand is refused with `ib-split-breaks-run` whenever another live run's
  books fail the checks with the split recorded, also when they failed before it.
- The split notice lists an IB run whose latest cycle started after the split day as
  assuming the split, although nothing is assumed there.
- `IbCorrectionDto.recordedRatio` was added next to `ratioMismatch` because the text of the
  mismatch line names the recorded ratio; it is set only for a mismatch.
- On a write that reopens the previous cycle, the lookup of which split a correction answers
  reads the cycles as they were before the reopening (`corrections.ts`).
- Taking back the answer a cycle ended on removes the cycle row and the answer in two writes.
  A failure between them is safe: the next read opens the same cycle again.
- The doc comment of `landing` (`domain/ib/entry.ts`) does not mention that `belongs` is also
  used when an answer is taken back.
- The 07:00 pass decides a skipped day under one lock and writes it under another. An answer
  given in between still gets the skipped row and the "waiting to be settled" message.
- A comment in `planRun` (`pipeline/ib-day.ts`) says nothing is read or stored for a run whose
  split is pending; that is true only for a pass that is not the last.
- A run that already has a skipped row for the day is counted as failed on a later pass while
  its split is pending. Only the count in the log line is affected.
- `askForSplits` relies on `fetchCloseOutcome` never throwing, which its doc comment does not
  promise.
- When the request at the start of a pass cannot reach the provider and the run's own request
  then reports a split that cannot be recorded, the 07:00 pass words the skipped day as a
  missing close.
- A log row is assigned to a cycle by its date although it stores its own cycle number. A
  skipped row logged for the old cycle on or after its end morning becomes a row of the next
  cycle once that opens.
- The log check lists every assumed split of the cycle in its result, also those dated after
  the row's day.
- The log list route loads the stored closes although it shows nothing from them.
- `laterSplits` includes splits the run denied.
- `IbRunDetail.lastClose` is the close as stored, while the valuation next to it is converted.
- `dashboard.ts` reads the recorded splits once per IB run, though it reads closes once per
  ticker.
- In the upgrade step (`market/known-splits.ts`): a throw of the recorder is worded as "the
  price request failed"; a failed owner record ends that ticker's loop with one line that
  names no run or day; one run whose corrections cannot be read stops every ticker; a
  correction whose ratio cannot be recorded (3 for 3) causes one provider request on every
  start; a correction dated after the last finished day is given the reason "the provider
  reports no split on that day".

Telegram
- Of the Korean texts added for the morning message, the skipped days, the button and the
  split notice, the eight of the morning message, the skipped days and the hold were set to
  the catalogs' terms in the fix wave. The button and the split-notice texts were not checked
  again. The "waiting to be settled" text is worded differently on the web and on Telegram.
- The Korean term used for "price provider" differs from the catalog's existing term for
  "market data provider". The owner was asked which to keep.
- An assumed reverse split that takes the last share is rendered with the line for a run that
  holds no shares, which does not say that the split is what emptied it.
- Every assumed split gets a button, also one dated after today, if such a record could exist
  (the recorder skips future splits and the owner's entry refuses them).
- The button's handler reads the booked ratio back after booking the answer; if that read
  fails, a booked answer is reported as failed. It should read the ratio first.
- `renderIbSkipped` builds its catalog key with a template string, so the keys cannot be found
  by searching for them.
- The `try` in `wire/split-notice.ts` that guards the run lists also covers the renderer.

Web
- The confirm step (busy flag, error line, question dialog) exists nearly word for word in
  three IB components.
- With two assumed splits a refusal is shown once under the banner's title, and the buttons
  of the two blocks have the same accessible names.
- `IbSplitBanner` and `IbHoldBanner` clear their busy flag before the page has reloaded, so a
  quick second click can post again.
- The Korean texts for an assumed split of a run with no shares (`ib.splitAssumed.textFlat`,
  `ib.splitAssumed.textOwnerFlat`) use another word for the holding than the rest of the IB
  catalog.
- `IbCyclesPanel` shows the later-split remark for any cycle that carries the list; the rule
  that only an ended cycle carries it lives on the server.
- A log row's later-split remark is visible only after the row is opened.
- After a check is refused with 409 because the cycle closed meanwhile, the check button
  stays and the refusal repeats until the log is read again.

Tests
- Market data: one split-parsing test asserts only the number of events; no test for an
  events block without splits.
- The `quietly` helper is written twice (`close-splits.test.ts`, `split-recorder-fixture.ts`);
  the price-split fake lives in `day-fakes.ts`; the header comment of `bars-fakes.ts` names
  two of its users; the `0022` test of `migration-sql.test.ts` reads the journal inline instead
  of through the file's `journalOf` helper.
- `db-price-splits.test.ts`: the concurrent test reaches the retry only some of the time.
- Bar cache: no test of its own for a transport failure of the newest request while older
  gaps are uncached.
- Corrections: no success test for a dateless "no split" that denies a recorded split on a
  held run; no test for a refusal by the cycle-end check, when answering or when taking back;
  no test for a take-back when the latest cycle holds only "no split" markers.
- Cycles: no test pins that an unanswered split dated before the end morning that met no
  shares still holds the next cycle.
- Owner's split: every test uses the ticker `TQQQ`, so the normalised comparison of tickers
  is not pinned; add a run with a lower-case ticker.
- Log: the paused cases of `http-ib-log.test.ts` do not assert that the pause succeeded; no
  unit test for a row dated on the latest cycle's first day in a run with two cycles (the
  smoke covers it); `IbLogEntry.test.tsx` asserts that the entry has no button at all;
  the test of `IbCyclesPanel` says more in its name than it pins.
- Upgrade step: two branches are untested (the reason given while a provider's split is
  pending, and the guard for a ticker whose oldest stored day is after the last finished
  one); one test holds two scenarios; the check that `main.ts` wires the step lives in
  `known-splits.test.ts`.
- `ib-day-fixture.ts` cannot tell a send without the third argument from one that passes
  `undefined`; `broadcast.test.ts` pins the difference, and a comment should say so.
- Files at or near the 300-line limit: `dashboard.test.ts` (365), `http-ib-log.test.ts` (294),
  `http-ib-corrections.test.ts` (288), `IbHoldBanner.test.tsx` (283).
- `day-close-catchup.test.ts` prints an expected error line (issue #150, older than this
  branch).
- The operator smoke does not drive a pending split (a failed refresh), a provider's record
  replacing an owner's, the wait of a cycle that ended on an assumption, or the upgrade step;
  the unit suites cover them.

Found by the re-check of the final fix wave
- **A burst of notices at a ticker's first refresh.** Prices stored before this branch (the
  simulator's bar history, for example) have no recorded splits. The first refresh of such a
  ticker records every historical split in its stored range and sends one notice for each.
  Each notice lists today's IB runs as assuming the split and tells the MR and VR runs to
  check their books, for splits that are years older than those runs. No figure changes,
  because no run assumes a split dated before its latest cycle, but the notices mislead.
  Suggested: announce a split that only joined a refresh when it is dated within the latest
  cycle of an IB run on the ticker, or within a few trading days; record the others silently.
- A split that joins a refresh and has no stored price dated before it (in practice one dated
  on the oldest stored day) is announced, while the same split recorded from a report is
  silent.
- The recorder's count of pending splits can count one split twice within a pass; its callers
  only test for zero.
- The warning for a report whose ratio differs from the recorded one is logged on every price
  request that reports the split, several times a day for about ten trading days.
- The web hold banner chooses its wording from the closes stored now, so a hold raised because
  no close was stored switches to the "prices moved" wording once both closes arrive. The
  Telegram message is worded when the hold is raised and is not affected.
- `AGENTS.md` says that when one split of a refresh cannot be written "the reported split
  included" stays unrecorded; that holds only when the failing split is older than the
  reported one.

Documents
- `README.md` does not describe Infinite Buying beyond one sentence, and its schedule table
  has no row for the 04:30 job. This branch updated only its bar-cache caveat and the evening
  job's row.
