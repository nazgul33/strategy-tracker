# Split holds and owner splits of an IB run (G2) — Design

Owner's decisions, 2026-12-05; fix group G2 of the IB issue triage (`main` at 83c8643, which holds G1). Items: 156.3, 156.4, 156.5,
156.6/161.12, 155.1, 155.2 (and 195.10, the same defect), 155.4, 155.5/161.15, 155.6/161.14, 154.1, 154.2, 154.5, 156.2/161.63, 161.11,
161.13, 161.17, 161.20, 161.35, 161.36, 161.37, 161.42, and 164.4 where it meets 156.3. The issues are #154, #155, #156 and #161 (#161's
bullets numbered by their order among the body's top-level bullets). Earlier documents this one changes: Part 4 of
`docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (splits), `docs/superpowers/followups/2026-11-29-ib-splits-followups.md`
(known limits 1, 2, 9, 10, 13, 14, 16 and the deferred items named above) and `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md`
(the paths that store a day's reference).

## Intent and why

Splits must never leave a run on wrong books or wrong orders. Today a split the provider reports late lets the split day's orders go out on
the old share count (154.1); a fractional split the provider never reports is seen by nobody (154.2); an owner's split a trading day off the
provider's later record counts twice (155.2); an assumed split can leave the books below zero with orders still planned (156.3); a hold
outlives the split that explains it (156.2) and is released by unrelated corrections (156.5); the fraction a split rounds away cannot be booked
as the cash the broker paid (156.4); and an entry on a day the run already answered is silently not applied (155.1).

When the app cannot be sure, it holds the run or tells the owner rather than guessing; every answer the owner gives is reversible where it
safely can be; and the owner can book what the broker actually did.

## The owner's decisions (binding)

1. **Cash for a fraction (156.4).** "Fix shares and price" (the `manual` correction that answers a split) gets an optional field, the cash
   received for the fraction, booked on the split's day. "Split as assumed" stays as it is (no cash).
2. **An entry on a day already answered (155.1)** replaces the earlier answer after a confirm that names the answer it replaces; one press books
   the split in its place, with all the usual checks.
3. **The same split twice (155.2).** When the provider records a split of the same ratio within a few trading days of an owner's split of the
   ticker, the provider's day wins. A run's answer moves to the provider's day by itself when the run booked nothing between the two days;
   otherwise the run page asks the owner.
4. **A split on its own morning (154.1).** The day's pre-market price is compared with the last close and the run is held (the safety-net
   hold, same answers) when the jump looks like a whole-number split (the bands of `splitBand`).
5. **Fractional splits (154.2)** that are neither on the calendar nor reported get a Telegram notice and no hold; orders still go out; told
   once per ticker and day.
6. **The jump hold is for runs that hold shares** (the owner's answer to this design's second question). The pre-market jump hold applies
   only to a run that holds shares on the morning of the split day. A run with no shares sends its orders as usual, priced and sized on the
   pre-market price (its orders are computed on the stored reference as any morning's are).

Four calls of the controller, made after the builder's check (each with its reason in the decision it changes):

- **1. Fractional tolerance:** 2% with the six ratios (decision 6).
- **2. Which earlier answers an entry can replace** (builder Q1, decision 2).
- **3. Merges and ended cycles** (builder Q2, decision 4).
- **4. An answer that would not release a hold** is refused (builder Q3, decision 8).

## Goals

- No path sends orders computed on one share basis with a reference price or closes of another, whichever path stores the day's reference.
- A hold says what raised it, ends when a split explains it, and is released only by an answer that covers it.
- The books the run shows never go below zero on an assumption: the plan blocks and names the split.
- The owner can book the broker's result of a split (shares, price and cash) and replace an earlier answer.
- One owner's split and the provider's record of the same split never count twice without the owner knowing.
- Checks across the runs on a ticker hold every run's lock.

## Non-goals

- G3 (split recorder and notices): the ten-day window of split events, the recorder's refresh, the burst of notices at a first refresh, a
  provider's record never amended (#155's third bullet), the `[splits]` log prefix, the rewrite of a `last-close` reference row.
- G4 (split mornings): 195.1, 195.5 and the rest of #195; the provisional last close after "fix shares and price" with no split row
  (#141, #195) stays as G1 left it.
- Mean-reversion and VR books across a split (known limit 3 of the splits followups).
- Holding a run on a fractional jump (decision 5 tells, never holds).
- A fractional split in the simulator: the sim reads adjusted history, so it never sees a jump.

## Constraints

- No file over ~300 lines (`domain/ib/owner-split.ts` is at 171 and `pipeline/ib-day.ts` at 271: new work goes to new files).
- Money in bigint myriadths and cents; ratios compared by cross-multiplication in bigint; no float.
- `IB_ENGINE_VERSION` stays 5: no stored correction is read differently (decision 1's field is new and null on every stored row).
- Every write keeps decision 14's order of checks (the run, the body, `ib-before-start`, the lock, the write's own rules, `checkWrite`, the
  cycle end, the early sale, the store).

## Decisions

### 1. Cash for a fraction (156.4, with 161.35)

**Storage.** The `manual` correction carries the cash in the existing column `ib_corrections.amount_cents` (used today by `cash` corrections
only). No migration. Body of `POST /api/ib/runs/:id/corrections` for `kind: 'manual'`: `{ effectiveOn, shares, avgPrice, amountCents? }`;
`amountCents` absent or null stores null, else a positive whole number of cents up to int32 (`isInt32`, `> 0`), else 422 `invalid-amount`.
`shares` may now be 0 when `amountCents` is given (a reverse split that leaves no share: the broker pays it all in cash); `avgPrice` is then
not read and is stored as 0. `shares: 0` with no `amountCents` stays 422 `invalid-shares`. The rule of `ib-manual-not-split` is unchanged: a
manual correction is only ever a split answer, so its cash can only be booked on a split's day.

**Engine.** `IbCorrection`'s `manual` variant (`packages/strategies/src/ib/types.ts`) gains `cashCents?: number`; `correctionOf`
(`domain/ib/load.ts`) maps `amount_cents` to it. In `apply` (`packages/strategies/src/ib/books.ts`), after the shares and average are set:

- the cash rises by `cashCents`, and T is kept by the cash correction's rule: `t = tOf(s)` before, then `setK(s, roundDiv(t.num * G, t.den))`
  after (T keeps its value, rounded half up to 10⁻⁹ of a turn, and K is set from the new cash). Why not the sell rule: the fraction is an
  artifact of the split, not a decision of the method, so the turns already spent stay spent; the cash only adds budget. The T rework's rule
  "splits and fix shares and price leave T" holds, and the rounding is the one a cash correction already does.
- the realized figure (`gross`) gains `cashCents − roundDiv(sharesBefore × avgBefore − shares × avgPrice, 100)`: the cash less the cost basis
  the correction removed, whatever average the owner typed. Without cash `gross` is untouched, as today.
- a manual correction that leaves 0 shares from a positive count counts as the cycle's last sale (`sells += 1`), so the morning of the correction's own day finds the
  cycle ended as on a sell-out (a correction counts on its own morning, a fill from the next); the write then asks first (409 `ib-cycle-ends`, `acceptCycleEnd`), as every write that ends a cycle does.

**Taken back with the answer.** The cash is a field of the answer: `DELETE /api/ib/runs/:id/corrections/:id` of the manual answer
(`removeIbSplitAnswer`) removes shares, price and cash in one delete. A manual correction answering a hold or an expected split (no recorded
split) is not removable today and stays so.

**Not a cash correction.** `cashLanding` (`domain/ib/cash-rule.ts`) and `cashAdjustable` are unchanged: they judge `kind: 'cash'` rows only.
The narrowing of #205 exists because a free cash adjustment after the first buy would let the owner reshape T at will; this cash is bound to
one split answer and to its day.

**Where it shows.** The Corrections tab's "set to" cell (`correctionSetText`, `ibEntryText.ts`) reads `ib.corrManualCash` when
`amountCents` is set. `IbManualDialog.tsx` gets the field "Cash received for the fraction" (optional, USD, `usdOrNull`), allows 0 shares
when it is filled, and posts `amountCents`. The run page's books and the logged state count it through the books; nothing else is added.

**161.35.** An assumed split that takes the last share (`sharesBefore > 0`, `shares === 0`) is worded with its own line instead of the
"holds no shares" one: `ib-assumed-split-emptied` / `-owner-emptied` (Telegram, `assumedSplitLine` in `packages/telegram/src/ib-assumed.ts`)
and `ib.splitAssumed.textEmptied` / `textOwnerEmptied` (web, `IbSplitBanner.tsx`), which point at "fix shares and price" with the cash.

### 2. An entry replaces an earlier answer (155.1)

`POST /api/ib/runs/:id/splits` (`enterIbSplit`, `domain/ib/owner-split.ts`) on a day the run already answered (a `split`, `manual` or `none`
correction dated that day, `splitAnswerOn`) no longer records the split with `applied: false`. Order, after `landing` and `ib-split-recorded`:

1. Without `replaceAnswer`, or with one that is not the id of the current answer: 409 `ib-split-answer-exists` with
   `{ answer: { id, kind, effectiveOn, ratioNum, ratioDen, shares, avgPrice, amountCents } }` (prices as decimal strings, `jsonBig`), nothing
   written.
2. With `replaceAnswer: <that id>`: the old answer must be replaceable by `replaceableAnswer(parts, answer, ended)` (new, in
   `domain/ib/owner-split.ts`; **the controller's call 2**): any `split`, `manual` or `none` correction dated the entered day that lies inside
   the run's latest cycle and that no ended cycle stands on, by the lock rules of `landing` (its date not before the latest cycle's start, the
   latest cycle not ended) and `cycleEndedBySplit` (it is not the answer the previous cycle ended on); else 422 `ib-cycle-closed`. This takes
   a "no split" marker and a "fix shares and price" given to a hold or to an expected split, which `removeIbSplitAnswer`'s rule (answers to a
   recorded split only, `splitAnsweredBy`) refuses; that rule is not used. Reason: on a day with no recorded split those are the only answers
   a run can have, and they are exactly what 155.1 is about. `then` is the run with the old answer removed, the owner's split recorded and the
   new `split` correction added (a marker's removal is no books event: a `none` with no recorded split changes no figure); `checkWrite`, the
   other runs (decision 12) and `guardCycleEnd` (409 `ib-cycle-ends` / `acceptCycleEnd`) run on that result.
3. One transaction writes it all: `priceSplitRepo.recordOwner(split, answer)` gains an optional
   `answer: { entry: NewIbCorrection; replaceId: number | null; closing?: IbClosing }` and answers `{ recorded: boolean; correctionId: number | null }`;
   it inserts the owner's row, deletes `replaceId` when given (the replaced answer's row goes in the same transaction as the split's record and
   its answer), inserts the entry and writes the closing. The compensating `insertAnswer`
   (record, then delete the record if the answer fails) goes away: a new entry with no earlier answer uses the same one-transaction call.

The answer stays `{ id, applied }` with `applied` always `true` (kept so that the web, the smoke and the tests that read it need no change),
plus `replaced: <id> | null`. The note typed with the entry is now stored on the new correction in every case.

Web: `IbSplitDialog.tsx` on 409 `ib-split-answer-exists` shows a confirm step naming the answer (`ib.split.replaceText` with the answer worded
by `ib.split.answerNone` / `answerManual` / `answerSplit`) with "Replace" (repeats the same post with `replaceAnswer`, through
`useCycleEndAccept`) and Cancel. The step `notApplied` and `ib.split.notApplied` are removed.

### 3. The plan's split block (the mechanism of decisions 4, 5 and 10)

`planView` (`domain/ib/view.ts`) takes one more required argument, `splitBlock: IbSplitBlock | null` (a caller that has none passes null on
purpose, as with `expectedSplit`), worked out by `splitBlockFor(parts, storedRef, morning, date)` in a new `domain/ib/split-block.ts`:

```
type IbSplitBlock =
  | { kind: 'merge'; ownerOn: ISODate; providerOn: ISODate; ratioNum: number; ratioDen: number }   // decision 4
  | { kind: 'books'; effectiveOn: ISODate; ratioNum: number; ratioDen: number; fault: string }      // decision 10
  | { kind: 'jump'; ratioNum: number; ratioDen: number; lastClose: bigint; price: bigint }          // decision 5
```

`IbPlanView.blocked` gains `'split-merge' | 'split-books' | 'split-jump'` and `IbPlanView.splitBlock` carries the block (kept on a blocked
plan, logged with the state like `expectedSplit`). Order of the blocked states: `paused`, `split-expected`, `split-merge`, `split-books`,
`split-jump`, `cycle-ended` (`unsettled` / `no-funds`), `no-close`. `checkLog` passes the block its logged row's state holds (null for a row
that holds none), so a row checks as it was. `blockedNow` (`plan-blocked.ts`) passes the computed block; the simulator passes null.

Because `resendIfChanged`, `logIbPlan`, the 04:30 loop and every send read the plan, a blocked plan sends nothing on every path without a
check of its own. The 04:30 job treats `split-merge` and `split-books` as it treats `split-expected` (`failed` and retried before the last
pass; on the 07:00 pass a skipped row, no hold and a message, `ib-skipped-split-merge` / `ib-skipped-split-books`; `afterWaiting` replans a run
answered in between). `split-jump` raises a hold (decision 5).

### 4. The same split twice (155.2, 195.10)

**The pair.** An owner's row and a provider's row of `price_splits` for one ticker form a *pair* when their ratios are equal in lowest terms,
their days differ and lie within three trading days of each other (`near` in `domain/split-calendar.ts`, the window the calendar already uses
for "the same split"), and the owner's row is not kept apart (new column `price_splits.kept_apart`, decision 16). The notice's five-day
pointer (`NEAR_TRADING_DAYS` in `wire/split-notice.ts`) stays for every other case (another ratio, four or five days). `pairsOf(priceSplits)`
in a new `domain/ib/split-merge.ts`.

**A run is touched** by a pair when its latest cycle starts on or before the later of the two days. It *booked nothing between* when no booked
fill of the run (any source) is dated from the earlier day through the day before the later day, and no correction other than its answer to
the owner's day is dated from the earlier day through the later day. Settle marks with no fill do not count: they carry no figure.

**By itself.** A new step `makeIbSplitMerge` (`wire/ib-split-merge.ts`), wired in `main.ts` first in the `onRecorded` chain (`inOrder`, before
`makeSplitNotice`, so the notice no longer points at a merged owner's row), runs for a provider's record that did not replace an owner's
(`replacedOwner` false). Under the locks of every IB run on the ticker (decision 13) it merges when every touched run booked nothing between,
no touched run has an answer on the provider's day, and every touched run's booked entries pass `checkBooked` with the merge applied without
its cycle end changing (`endsCycleAfter` null before and after). The merge, in one transaction (`priceSplitRepo.mergeOwner(ticker, ownerOn,
providerOn, moves, close?)`): every live answer dated the owner's day (one inside its run's latest cycle that no ended cycle stands on, the
rule of `replaceableAnswer`), of every IB run on the ticker whatever its status, moves to the provider's day (`effective_on` updated; kind,
ratio, shares, price and cash kept), an answer inside an ended cycle stays where it is, and the owner's row is deleted. One message, `ib-split-merged`, kind
`ib-split-merge` through `broadcastNotice`.

**Otherwise the owner decides.** Nothing is moved or removed; the pair stands, so every touched run's plan is blocked `split-merge` (decision
3): both splits count until the owner decides, and no orders go out on a double count. One message at the record, `ib-split-merge-ask`. The
run page shows `IbSplitMergeBanner.tsx` (from `plan.splitBlock`): `ib.splitMerge.text` and two buttons:

- "Same split: use {providerOn}" → `POST /api/ib/runs/:id/splits/:ownerOn/merge` `{ action: 'merge', acceptCycleEnd? }`: under every lock,
  the merge above with the checks of a removal (decision 12: the pressing run's own refusals keep their codes and its cycle end asks with 409
  `ib-cycle-ends`; another run that fails or would end is `ib-split-in-use` / `ib-split-ends-other-run` with `runs`); a run with answers on
  both days is refused 409 `ib-split-merge-conflict` with `runs` (the owner takes one answer back first). 204.
- "Two different splits" → the same route with `{ action: 'apart' }`: `priceSplitRepo.keepApart(ticker, ownerOn)` sets `kept_apart`; the pair
  is gone, both splits count (the provider's assumed as any recorded split), and the owner can still remove his own row while no run answered
  it. 204.

404 `not found` when no pair has that owner's day; 409 `ib-split-no-pair` when the pair is gone (merged, kept apart, or the owner's row
removed).

**Ended cycles (the controller's call 3).** An answer dated inside an ended cycle is never moved: an ended cycle is locked. The code was read
for whatever an ended cycle shows or checks that reads the owner's `price_splits` row, and nothing does but one remark:

- its figures: `cycleViewOf` (`domain/ib/view-cycles.ts`) runs `ibBooks` over `sliceOf`, which for a cycle that has a next one is
  `bookedSliceOf` with no assumed correction (`load.ts:109`, `next === undefined ? assumedCorrections(...) : []`); a `split` answer applies the
  ratio stored on the correction itself (`correctionOf`), never the `price_splits` row;
- `cycleEndedBySplit` and `heldBefore` (`domain/ib/cycles.ts`) read `endBooks`, the same booked slice: no `price_splits`;
- its days: `cycleDays` (`domain/ib/cycle-days.ts:143`) takes an ended cycle's Close from the next day's logged `lastClose`, not from stored
  prices through the splits; its log rows are not checkable (`logStanding`, `day-log.ts:45`), so no replay of them reads the splits;
- `laterSplits` (`splitsAfter`, `view-cycles.ts`) lists the recorded splits dated after the cycle's last fill: the only read. After a merge it
  lists the provider's row instead of the owner's (or neither, when the provider's day is not after the end), which is the truth: a remark,
  no figure;
- `ib-split-answered` guards `removeIbOwnerSplit` only; the merge deletes the owner's row on purpose and does not go through it;
- the latest cycle reads only its own corrections (`bookedSliceOf` filters by the cycle's dates), so an ended-cycle answer left on the
  owner's day reaches no live figure; a `none` left there denies a split of a day that no longer has one, which `priceSplitsOf` then never
  meets.

So the code supports the first option: a merge (automatic or by hand) moves the live answers, leaves the ended-cycle answers where they are
and deletes the owner's row; no refusal code is needed for it. "Booked nothing between" and the checks are judged on the touched runs' latest
cycles only.

An owner's entry that would form a pair with a recorded provider's split is refused at entry, 422 `ib-split-near-recorded`
(`enterIbSplit`, after `ib-split-recorded`): the owner answers the provider's split instead. So a pair only ever arises from a provider's
record that comes after the owner's entry.

### 5. A split on its own morning: the pre-market jump hold (154.1)

**The test** (`splitJumpOf` in `domain/ib/split-check.ts`, used by `splitBlockFor`): the plan's day is New York's today and the order day;
the stored reference of that day exists with source `premarket` (both the provider's pre-market price and the stored 04:00 candle's close are
stored so since G1; a `last-close` row from before G1 never counts); the morning's `lastClose` (the replay's, read through the recorded
splits and the run's answers, `ibCloseAt`) is above 0; `splitBand(lastClose, ref.price)` is not null; no non-cash correction of the run is
dated today; and **the run holds shares on the morning of the split day** (`morning.books.shares > 0`, the books the plan is computed from,
assumed fills counted; the owner's decision 6).

**A run with no shares on a jump morning** gets no block, no hold and no message of the jump: its plan is not `split-jump`, its orders go out
as on any morning, priced and sized on the stored pre-market price (a provisional 04:30 plan is replaced before 09:30 by `replaceProvisional`
as G1 does, since `holdSplitJumps` leaves it active), and it is not named by the fractional notice either (decision 6 names only runs that
hold shares). A split it never saw changes nothing in books with no shares, and its new orders are sized on today's price. A provider's or owner's split recorded for today needs no rule of its own: the provider's record refreshes the stored closes (the morning reads them as they are), and an owner's split converts `lastClose` through `ibCloseAt`, so the two prices agree. An
open calendar entry that blocks the plan (`split-expected`) comes first.

**Every path that stores a reference meets it**, because the block is in the plan and the hold is raised right where the price is stored:

| Path | What happens |
| --- | --- |
| 04:30 pass, step before the loop (`finalizePass` → `finalizeReference`) | after its own insert stored the row (`storedNow`), `holdSplitJumps(env, ticker, runs)` runs **before** `replaceProvisional`: the runs with shares are held, the runs without are left to the replacement |
| 05:00–07:00 passes (same step) | same: a price that arrives at 05:00 after provisional orders went out at 04:30 holds the run; `replaceProvisional` then finds a paused run and sends nothing |
| 04:30 loop (`planRun`) | a plan blocked `split-jump` (a reference stored earlier while the run was paused, then resumed) → `pauseForSplit` with the evidence and the hold message |
| Candle job's reference step (`referenceAfterCandles` → `finalizeReference`) | as the passes; at any hour of the order day, not only before 09:30 |
| "Try fetching the current price" (`POST /api/ib/runs/:id/reference`) | after `storedNow`, `holdSplitJumps` for every run on the ticker before the press's own send; the answer's outcome is the new `split-held` when the pressing run was held |
| The send after a recorded split (`makeIbAfterSplit`) | the split's record refreshed the stored closes (an owner's split converts `lastClose`): no jump |
| Resume (`PATCH status active`, `setIbStatus`) | after a resume on the order day, `holdSplitJumps` for that run |
| "Resend", settles, confirms, gained days | read the plan only: blocked, nothing sent |

`holdSplitJumps` (new, `wire/ib-split-jump.ts`, never throws) does, per active run on the ticker under its lock: `readForPlan` and
`splitBlockFor`; for `jump`, `pauseForSplit` (moved out of `pipeline/ib-day.ts` to `domain/ib/split-hold.ts` so both callers share it) with
the trigger `premarket` and the two prices, then the hold message. The message (`renderIbSplitHold`) gets the trigger: `ib-split-head-premarket`,
`ib-split-premarket` with the two prices, and, when a `morning` or `resend` row for today exists, `ib-split-sent-cancel` with the time of the
newest one ("cancel them at your broker"), then `ib-split-answer`.

**Answers** are the hold's three: enter the split (dated the hold's day by default), fix shares and price, "no split". A dateless "no split" to a
`premarket` hold is dated the hold's own day (`falseAlarmDate` reads the trigger, decision 7), so it covers the jump's day; on later days the
jump test compares another pair. After the answer the plan is final at once on the stored price; the owner presses "Resend" (the page reads
`differs` when provisional orders went out).

**Reason and texts.** The hold keeps `holdReason: 'split-suspected'` and reason `split-suspected` on `ib_holds`; what raised it is the new
column `ib_holds.split_trigger` (decision 7).

### 6. Fractional splits: a notice, no hold (154.2)

**The ratios** (`splitFraction(prev, last)` in `packages/strategies/src/ib/math.ts`, beside `splitBand`, read only when `splitBand` is null):
3-for-2, 2-for-3, 5-for-4, 4-for-5, 5-for-2 and 2-for-5 (5-for-2 and 2-for-5 fall between the whole bands: 2.5 is in neither the 2× nor the 3×
band). Tolerance 2% of the price factor either way (**the controller's call 1**: a notice only, so a false match costs one message, while a
narrower band would miss a real split on a day the market also moved) (`last × n × 100` within `prev × d × [98, 102]` for a split n-for-d, in bigint: the price after an n-for-d split is `prev × d / n`).

**Both comparisons**, each with the day the split would take effect:

- the last two closes (`prev2` → `prev`, split day `prev`), once per pass for each distinct ticker of the active and paused runs, in a step
  after `askForSplits` (`noticeSplitFractions`, `wire/ib-split-fraction.ts`);
- the pre-market jump (last close → the stored reference, split day today), in the same place as `holdSplitJumps` (after a store with
  `storedNow`), when `splitBand` found nothing.

**Suppressed** by a recorded split of the ticker (either source) dated after the earlier price's day up to the split day, and by an open
calendar entry of the ticker `near` the split day (the calendar's own messages and block cover it).

**Runs named and the mark.** The message names the active and paused IB runs on the ticker that have no non-cash correction dated on or after
the split day, whose books (the run page's, `sliceOf`) hold shares on the morning of the split day (a run with no shares has nothing a split
changes), and that have no mark. The mark is a row of `ib_day_notices` per run with `trade_date` the split day and the new kind
`split-fraction`, written only when the broadcast recorded a copy; a ticker with no run left to name sends nothing. So the closes comparison of
the next morning, which sees the same split, says nothing again. One message per ticker and split day (`ib-split-fraction`, kind
`ib-split-fraction` through `broadcastNotice`), rendered by `renderIbSplitFraction` in `packages/telegram/src/splits.ts`; it says how to enter
the split. Orders go out as planned.

### 7. A hold remembers what raised it; a recorded split releases it (156.2/161.63)

`ib_holds` gains three nullable columns: `split_trigger` ENUM `closes`, `missing`, `premarket`; `price_before` and `price_after` BIGINT (the two
prices compared, in myriadths, as compared: the closes as stored, or the last close and the reference). `pauseForSplit` writes them;
`IbHoldRow` and `ibHoldRepo.insert` gain them as optional fields.

`splitHoldView` (`view.ts`) reads the hold row instead of the closes stored now: `IbSplitHoldView` gains `trigger` and `splitOn` (the day a
split would take effect: `lastDate` for `closes` and `missing`, the hold's own day for `premarket`), and its prices come from the row. A hold
from before the migration (`split_trigger` null) is read as today (closes now), until it is answered. `IbHoldBanner.tsx` chooses its words from
`trigger` (`ib.hold.text`, `ib.hold.textNoBars`, the new `ib.hold.textPremarket` with `ib.hold.premarket`), never from which closes are
stored now; its dialogs default to `splitOn`.

**Release by a recorded split.** A new step in the after-split chain (`releaseExplainedHolds`, `wire/ib-after-split.ts`, before the existing
send) releases, under each run's lock, every IB run on the ticker held `split-suspected` whose hold covers the split's day: `prev2 < day ≤
lastDate` for `closes` and `missing` (the window `splitSuspected` already uses), `day = hold day` for `premarket`. Release is
`releaseSplitHold` (hold closed on the order day, status active); the split is then assumed as any recorded split. When the hold was raised
today and no orders were sent today, the existing send (`sendChangedOrders(..., { sendProvisional: true })`) sends the day's orders as it does
for a run that waited for an expected split. An owner's split entered on one run releases the other held runs on the ticker whose hold it
covers, under the locks of decision 13.

### 8. Only an answer that covers a hold releases it (156.5)

`releaseSplitHold(run, deps, effectiveOn)` (`domain/ib/corrections.ts`) releases only when the correction covers the open `split-suspected`
hold: `effectiveOn ≥ prevTradingDay(hold.fromDate)` for `closes`, `missing` and a hold with no trigger (the rule `splitSuspected` uses to stop
asking: a correction dated `prev` or later); `effectiveOn ≥ hold.fromDate` for `premarket`. A cash correction never releases. Callers:
`addIbCorrection`, `enterIbSplit` and the answer of decision 2, the merge (decision 4). The Telegram "Split as assumed" of an older split no
longer releases an unrelated hold. `falseAlarmDate` reads the trigger the same way.

**An answer that would not release the hold is refused (the controller's call 4).** While a run is held (`holdReason` not null), in
`addIbCorrection` after the date checks and before any books check, so nothing is written:

- a `manual` correction whose only ground is the hold (case (b) of `ib-manual-not-split`: it answers no recorded split of the latest cycle and
  no expected split) and that does not cover the hold's day is refused 422 `ib-manual-not-split`. The code's meaning fits: such a correction
  answers no split at all. A `manual` that answers a recorded or an expected split stays allowed and does not release the hold;
- a "no split" with a date that does not cover the hold's day and that answers no recorded split of the latest cycle (today it would be
  stored as a marker that releases nothing and that the next pass would see past) is refused 422 `ib-none-not-hold` (new code, texts below).
  A dateless "no split" is dated by `falseAlarmDate` and always covers; a dated one that answers a recorded split stays an answer.

The dialogs of the hold banner (`IbHoldBanner.tsx`: `IbSplitDialog`, `IbManualDialog`) default their date to the hold's `splitOn`
(decision 7), so the default always covers.

### 9. A "no split" to a hold on an older cycle's split day (156.6/161.12)

A dateless "no split" answers the hold with `falseAlarmDate`. When that day carries a recorded split dated before the latest cycle's start
(`splitStates` does not list it, so today the row is stored as a marker that `priceSplitsOf` reads as a denial of that old split, and that
cannot be taken back), `addIbCorrection` stores **no row** and only releases the hold: the recorded split already stops the check for that
pair of days (`splitSuspected`'s `recorded` rule). With decision 7 such a hold is released when the split is recorded, so this is the race
where the split was recorded after the check; the rule closes it. The same holds for a dated "no split" on such a day (built in Task 4's review round: issue item 156.6 is the dated
form): it stores no row, releases a hold it covers (201 `{ id: null }`), and is refused with 422 `ib-none-not-hold`, nothing written, when the
run is not held or the answer does not cover the hold. A "no split" that falls on a split of the latest cycle stays an answer (a
denial that can be taken back), as today.

### 10. An assumed split that breaks the books blocks the plan (156.3, with 164.4)

`splitBlockFor` answers `{ kind: 'books' }` when the booked entries of the latest cycle with the assumed split corrections fail the books
check (`bookFault` over `bookedSliceOf`, which carries `assumedCorrections`) while the same entries without the assumed corrections pass it;
it names the oldest unanswered split of the cycle and the fault. The plan is blocked `split-books` (no orders: the replay would plan as if
the run were flat), `IbSplitBanner.tsx` shows `ib.splitAssumed.breaks` above that split's block and hides its "Split as assumed" button (the
answer would be refused with the same fault), and the 07:00 pass words the skipped day with `ib-skipped-split-books`. Telegram never offers
the button for it: a blocked plan sends no orders message.

Writes (164.4): `checkWrite` (`domain/ib/entry.ts`) first asks whether the run as stored already fails `checkBooked` only because of an
assumed split (the test above, on `now`); when it does and `then` still fails, the refusal is `ib-split-answer-first` instead of the books
check's code, so every write but the ones that fix the books (an answer to the split, an edit or delete of the fill that breaks them) says
what to do. `ib-settle-first` keeps its meaning otherwise.

### 11. Ratio mismatch on the banner and the orders message (155.4, 161.17)

`IbSplitState` gains `answerRatio` (the answer's ratio when it is a `split` correction). `IbPlanView` gains `splitMismatches:
{ effectiveOn, ratioNum, ratioDen, recordedNum, recordedDen }[]` (the states with `ratioMismatch`), kept on a blocked plan. The orders message
adds one line per mismatch after the assumed-split lines (`ib-split-ratio-mismatch`, `IbOrdersView.splitMismatches`, `renderIbOrders`); the
run page shows `IbSplitMismatchLine.tsx` under the split banner (`ib.splitMismatch`). `IbCorrectionDto.recordedRatio` is set for every
current answer to a recorded split, not only a mismatch (161.17); the Corrections tab still shows the line only with `ratioMismatch`.

### 12. Refusal codes of entry and removal (155.5/161.15)

- **The removing run's own refusals keep their codes**, as the entering run's do: `ib-negative-shares`, `ib-negative-cash`,
  `ib-fill-after-cycle-end` and the rest, `ib-settle-first` where only its assumed days are in the way. `ib-split-in-use` is no longer used
  for them.
- **Another run** is refused only when it passed before the change and fails after it (`checkSplitChange` compares both readings, as
  `checkSiblingsEnd` already does): a run that failed before is not the change's fault. The refusals carry the runs: 422 `ib-split-breaks-run`
  (entry) and 422 `ib-split-in-use` (removal, merge) with `{ runs: number[] }`, and a change that would end another run's cycle 422
  `ib-split-ends-other-run` with `{ runs }` (today folded into `ib-split-in-use`). One error class, `IbSplitOthersError(code, runs)` in
  `domain/ib/write-errors.ts`, answered by `ibFail` like `IbCycleEndsError`. The web words them with the run ids (`ibErr.*` with `{runs}`).

### 13. Locks across the runs on a ticker (155.6/161.14)

`withRunLocks(ids, fn)` in `domain/run-lock.ts`: the unique ids sorted ascending, `withRunLock` nested in that order. No code holds one run
lock while taking another (the existing rule: the lock is not reentrant), so every taker of more than one lock takes them in ascending id and
no cycle of waits can form. `enterIbSplit`, `removeIbOwnerSplit`, the merge route, `makeIbSplitMerge` and the release of decision 7 for an
owner's entry: list the IB runs on the ticker without a lock, take `withRunLocks` over the run and all of them, list again inside; when a run
on the ticker appeared that is not locked, release and start again (three tries, then 409 `ib-try-again`). Inside, every sibling's parts are
read under its lock, so a fill or an answer booked on another run waits for the check. A run of `ensureCycle` for a sibling inside
(`loadIbParts` only reads; `endWrite` is called for the writing run only) writes nothing for it.

### 14. Two missing closes raise the hold only on the 07:00 pass (154.5): kept

The earlier passes already send nothing for such a run (no last close: `failed`, retried), and a close that arrives at 05:00 or 06:00 should
not have held the run. With decision 5, a split on its own morning is now caught by the pre-market price as soon as one is stored, which was
the risk behind the item. No change; the comment of `splitSuspected` says so.

### 15. Small items

- **161.11.** `GET /api/ib/runs/:id/corrections` reads the run under its lock through `readLocked` (the next cycle frozen as every read
  does) and computes `answersSplit` from those cycles; an answer that `cycleEndedBySplit` stands on reads `answersSplit: false`.
- **161.13.** `normTicker` moves to a new `apps/server/src/domain/ticker.ts`; `db/repos-bars.ts` re-exports it, so the db and wire
  importers keep working; `domain/ib/owner-split.ts` and `domain/bar-use.ts` import it from `domain/ticker.ts`.
- **161.20.** `landing`'s doc comment (`domain/ib/entry.ts`) says that `belongs` is also the answer's cycle when an answer is taken back.
- **161.36.** `ibOrdersNotice` (`wire/ib-orders.ts`) gives a button only to an assumed split dated on or before the plan's day.
- **161.37.** `answerSplit` (`wire/ib-actions.ts`) reads the recorded split's ratio (`priceSplitRepo.listForTicker`) before booking and words
  the reply from it; the read-back after booking goes.
- **161.42.** `IbSplitBanner`, `IbHoldBanner`, the new `IbSplitMergeBanner` and the dialogs await the page's reload before they clear
  `busy` (`onChanged: () => Promise<void>`; `IbRun.tsx` passes its reload's promise).

### 16. Migration, data already stored

One migration, `0039_ib_splits.sql`, plain `drizzle-kit generate --name ib_splits` output, pinned whole in a new
`apps/server/test/migration-sql-ib-splits.test.ts`; `0038` is not edited:

- `ib_holds`: `split_trigger` ENUM(`closes`,`missing`,`premarket`) NULL, `price_before` BIGINT NULL, `price_after` BIGINT NULL (`db/schema-ib.ts`).
- `ib_day_notices.kind` gains `split-fraction`.
- `price_splits`: `kept_apart` BOOLEAN NOT NULL DEFAULT false (`db/schema.ts`; `PriceSplitRow.keptApart`).

Data already stored: old holds read their closes as today until answered; old manual corrections have `amount_cents` null and read as
before; every existing owner's row reads `kept_apart` false, so **a pair already in the database blocks its runs `split-merge` at the deploy**
(deploy note); old dateless "no split" markers on an older cycle's split day (decision 9) are left as they are (a query lists them, deploy
note). No log row changes meaning: `IB_ENGINE_VERSION` stays 5, and a row logged before the deploy holds no `splitBlock` (checked as unblocked
by that rule, which is what it was).

## How it works per layer (summary of the changed paths)

| Layer | Path | Change |
| --- | --- | --- |
| Engine | `packages/strategies/src/ib/types.ts`, `books.ts` | `manual.cashCents`; cash, T, realized and the last sale (decision 1) |
| Engine | `packages/strategies/src/ib/math.ts` | `splitFraction` (decision 6) |
| Domain | `domain/ib/split-block.ts` (new), `view.ts`, `plan-blocked.ts`, `log-check.ts`, `resend.ts` | `splitBlockFor`, `planView`'s `splitBlock`, the three blocked states, `splitMismatches` (3, 5, 10, 11) |
| Domain | `domain/ib/split-check.ts` | `splitJumpOf` (5) |
| Domain | `domain/ib/split-merge.ts` (new) | pairs, "booked nothing between", the merge and keep-apart (4) |
| Domain | `domain/ib/split-hold.ts` (new) | `pauseForSplit` with the evidence, moved from `pipeline/ib-day.ts` (5, 7) |
| Domain | `domain/ib/owner-split.ts`, `corrections.ts`, `entry.ts`, `write-errors.ts` | replace (2), near-recorded refusal (4), codes (12), locks (13), release rule (8), marker rule (9), `ib-split-answer-first` (10), manual cash (1) |
| Domain | `domain/run-lock.ts`, `domain/ticker.ts` (new) | `withRunLocks` (13), `normTicker` (15) |
| Domain | `domain/ib/splits.ts`, `entry-views.ts`, `load.ts` | `answerRatio`, `recordedRatio` always, `correctionOf` cash (1, 11) |
| DB | `db/schema-ib.ts`, `db/schema.ts`, `db/repos-bars.ts`, `db/repos-ib.ts` | migration 0039; `recordOwner(split, answer)`, `mergeOwner`, `keepApart`; hold evidence |
| Pipeline | `pipeline/ib-day.ts` | `split-jump` → hold; `split-merge` / `split-books` waits; fractional closes step (5, 6, 3) |
| Wire | `wire/ib-split-jump.ts`, `wire/ib-split-fraction.ts`, `wire/ib-split-merge.ts` (new), `wire/ib-premarket.ts`, `wire/ib-after-split.ts`, `wire/ib-actions.ts`, `wire/ib-orders.ts`, `main.ts` | the store paths (5, 6), merge step (4), release step (7), 161.36, 161.37 |
| HTTP | `http/routes/ib-entries.ts`, `ib-reference.ts`, `ib.ts` (resume) | merge route, `replaceAnswer`, `split-held`, locked corrections list |
| Telegram | `packages/telegram/src/ib.ts`, `ib-assumed.ts`, `splits.ts`, `i18n-ib.ts` | hold trigger, skipped reasons, mismatch line, emptied line, fraction, merge texts |
| Web | `IbHoldBanner`, `IbSplitBanner`, `IbSplitDialog`, `IbManualDialog`, `IbCorrectionsPanel`/`ibEntryText`, new `IbSplitMergeBanner`, `IbSplitMismatchLine`, `IbRun.tsx`, `api.ib.ts`, `api.ib.types.ts`, `api.ib.entries.types.ts`, `i18n/en.json`, `ko.json` | as the decisions say |

## Texts (en / ko)

Telegram (`packages/telegram/src/i18n-ib.ts`):

| Key | en | ko |
| --- | --- | --- |
| `ib-split-head-premarket` | ⚠️ {name}  {ticker} — this morning's pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused. | ⚠️ {name}  {ticker} — 오늘 프리마켓 가격이 직전 종가에서 주식 분할처럼 움직였지만 가격 제공처는 분할을 보고하지 않았습니다. 런을 일시정지했습니다. |
| `ib-split-premarket` | Last close {lastDate} {lastClose}, pre-market price {date} {price}. | 직전 종가 {lastDate} {lastClose}, 프리마켓 가격 {date} {price}. |
| `ib-split-sent-cancel` | The orders sent today at {time} New York were computed on the old share count: cancel them at your broker. | 오늘 뉴욕 시간 {time}에 보낸 주문은 이전 보유 수량으로 계산되었습니다. 증권사에서 취소하세요. |
| `ib-split-fraction` | {ticker}: prices moved like a {num}-for-{den} split on {date} ({before} → {after}), and the provider reports none. Orders still go out. If it was a split, enter it on the run's page (Corrections, "Enter a split"). Runs: {runs} | {ticker}: {date}에 가격이 {num}대 {den} 분할처럼 움직였지만({before} → {after}) 가격 제공처는 분할을 보고하지 않았습니다. 주문은 그대로 나갑니다. 분할이었다면 런 페이지(보정 탭, "분할 입력")에서 입력하세요. 런: {runs} |
| `ib-split-merged` | {ticker}: the {num}-for-{den} split you entered for {ownerOn} is the provider's split of {providerOn}. The answers moved to {providerOn} and your entry was removed. | {ticker}: {ownerOn}로 직접 입력한 {num}대 {den} 분할은 가격 제공처가 보고한 {providerOn}의 분할과 같습니다. 답을 {providerOn}로 옮기고 직접 입력한 분할은 삭제했습니다. |
| `ib-split-merge-ask` | {ticker}: the provider reports a {num}-for-{den} split on {providerOn}, and you entered one for {ownerOn}. Both count, and no orders go out for the runs on this ticker, until you decide on a run's page whether they are the same split. | {ticker}: 가격 제공처가 {providerOn}에 {num}대 {den} 분할을 보고했고, {ownerOn}로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다. |
| `ib-skipped-split-merge` | {name}  {ticker} — No orders today ({date}): the {num}-for-{den} split you entered for {ownerOn} and the provider's of {providerOn} may be the same split, and both count now. Decide on the run's page. | {name}  {ticker} — 오늘({date}) 주문이 없습니다: {ownerOn}로 직접 입력한 {num}대 {den} 분할과 가격 제공처의 {providerOn} 분할이 같은 분할일 수 있는데 지금은 둘 다 반영됩니다. 런 페이지에서 정하세요. |
| `ib-skipped-split-books` | {name}  {ticker} — No orders today ({date}): the assumed {num}-for-{den} split of {effectiveOn} leaves the run's books below zero. Answer it on the run's page: fix shares and price, or no split. | {name}  {ticker} — 오늘({date}) 주문이 없습니다: {effectiveOn}의 {num}대 {den} 분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님. |
| `ib-assumed-split-emptied` | The provider reports a {num}-for-{den} split on {date}. Assumed until you answer: it rounds the run's {sharesBefore} shares down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received. | 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 {sharesBefore}주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요. |
| `ib-assumed-split-owner-emptied` | A {num}-for-{den} split on {date} was entered by hand. Assumed until you answer: it rounds the run's {sharesBefore} shares down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received. | {date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 {sharesBefore}주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요. |
| `ib-split-ratio-mismatch` | Your answer to the split of {date} is {num}-for-{den}; the recorded split is {rnum}-for-{rden}. Take the answer back on the run's page and answer again. | {date} 분할에 대한 답은 {num}대 {den}인데 기록된 분할은 {rnum}대 {rden}입니다. 런 페이지에서 답을 취소하고 다시 답하세요. |

`{runs}` is "#id name" joined by ", ". `{before}` and `{after}` are prices (`px`).

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.hold.textPremarket` | This run is paused because this morning's pre-market price moved like a stock split from the last close and the price provider reports none. Enter the split, fix the shares and average price, or say there was no split, before it can run again. | 오늘 프리마켓 가격이 직전 종가에서 주식 분할처럼 움직였지만 가격 제공처가 분할을 보고하지 않아 런을 일시정지했습니다. 분할을 입력하거나, 수량과 평단가를 수정하거나, 분할이 아니라고 답해야 다시 실행됩니다. |
| `ib.hold.premarket` | Last close {lastDate} {lastClose} → pre-market {date} {price} | 직전 종가 {lastDate} {lastClose} → 프리마켓 {date} {price} |
| `ib.blocked.splitMerge` | No orders for this day: a split you entered and the provider's split a few days apart may be the same split, and both count now. Decide above. | 이 날은 주문이 없습니다: 직접 입력한 분할과 며칠 차이로 보고된 가격 제공처의 분할이 같은 분할일 수 있는데 지금은 둘 다 반영됩니다. 위에서 정하세요. |
| `ib.blocked.splitBooks` | No orders for this day: the assumed split leaves the books below zero. Answer the split above. | 이 날은 주문이 없습니다: 가정한 분할 때문에 장부가 0 아래로 내려갑니다. 위에서 분할에 답하세요. |
| `ib.blocked.splitJump` | No orders for this day: the pre-market price moved like a stock split. | 이 날은 주문이 없습니다: 프리마켓 가격이 주식 분할처럼 움직였습니다. |
| `ib.splitMerge.title` | The same split twice? | 같은 분할이 두 번 반영되었나요? |
| `ib.splitMerge.text` | You entered a {num}-for-{den} split for {ownerOn}, and the price provider reports a {num}-for-{den} split on {providerOn}. Both count now, so no orders go out until you decide. | {ownerOn}로 {num}대 {den} 분할을 직접 입력했고, 가격 제공처는 {providerOn}에 {num}대 {den} 분할을 보고했습니다. 지금은 둘 다 반영되므로 정할 때까지 주문이 나가지 않습니다. |
| `ib.splitMerge.merge` | Same split: use {providerOn} | 같은 분할: {providerOn} 사용 |
| `ib.splitMerge.mergeConfirm` | Move every run's answer to {providerOn} and remove your entry of {ownerOn}? Fills booked between the two days are then read with the split on {providerOn}. | 모든 런의 답을 {providerOn}로 옮기고 {ownerOn}로 입력한 분할을 삭제할까요? 두 날짜 사이에 기록한 체결은 {providerOn}의 분할 기준으로 다시 읽습니다. |
| `ib.splitMerge.apart` | Two different splits | 서로 다른 분할 |
| `ib.splitMerge.apartConfirm` | Keep both splits? Both stay in every run's books and prices on this ticker. | 두 분할을 모두 유지할까요? 이 종목의 모든 런의 장부와 가격에 둘 다 반영됩니다. |
| `ib.splitAssumed.breaks` | As assumed, this split leaves the books below zero, so no orders go out. Answer it with Fix shares and price or No split. | 이 분할을 가정하면 장부가 0 아래로 내려가 주문이 나가지 않습니다. 수량과 가격 수정 또는 분할 아님으로 답하세요. |
| `ib.splitAssumed.textEmptied` | The price provider reports a {num}-for-{den} split on {date}. Until you answer, the run assumes it: its {sharesBefore} shares round down to none. If your broker paid cash for them, use Fix shares and price with the cash received. | 가격 제공처가 {date}에 {num}대 {den} 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 {sharesBefore}주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 수량과 가격 수정에서 받은 현금을 입력하세요. |
| `ib.splitAssumed.textOwnerEmptied` | A {num}-for-{den} split on {date} was entered by hand. Until you answer, the run assumes it: its {sharesBefore} shares round down to none. If your broker paid cash for them, use Fix shares and price with the cash received. | {date}의 {num}대 {den} 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 {sharesBefore}주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 수량과 가격 수정에서 받은 현금을 입력하세요. |
| `ib.splitMismatch` | Your answer to the split of {date} is {num} for {den}; the recorded split is {rnum} for {rden}. Take it back on the Corrections tab and answer again. | {date} 분할에 대한 답은 {num}대 {den}인데 기록된 분할은 {rnum}대 {rden}입니다. 보정 탭에서 답을 취소하고 다시 답하세요. |
| `ib.split.replaceTitle` | Replace your earlier answer? | 이전 답을 바꿀까요? |
| `ib.split.replaceText` | This run already answered {date}: {answer}. Book this split in its place? | 이 런은 {date}에 이미 답했습니다: {answer}. 대신 이 분할을 기록할까요? |
| `ib.split.replace` | Replace | 바꾸기 |
| `ib.split.answerNone` | no split | 분할 아님 |
| `ib.split.answerManual` | {shares} shares at {price} | {shares}주, 평단가 {price} |
| `ib.split.answerSplit` | a {num}-for-{den} split | {num}대 {den} 분할 |
| `ib.manual.cash` | Cash received for the fraction (USD, optional) | 단주 대금으로 받은 현금 (USD, 선택) |
| `ib.manual.cashHint` | If the broker paid cash for a fraction of a share, enter it: it is added to the run's cash on this date. With cash, the shares may be 0. | 증권사가 단주를 현금으로 지급했다면 입력하세요: 이 날짜에 런의 현금에 더해집니다. 현금을 입력하면 수량은 0이어도 됩니다. |
| `ib.corrManualCash` | {shares} shares at {price}, cash {cash} | {shares}주, 평단가 {price}, 현금 {cash} |
| `ib.fetchRef.splitHeld` | The pre-market price moved like a stock split, so the run is paused; answer above. | 프리마켓 가격이 주식 분할처럼 움직여 런을 일시정지했습니다. 위에서 답하세요. |
| `ibErr.ib-split-near-recorded` | The price provider reports a split of this ratio a few days from that date. Answer that split instead. | 가격 제공처가 그 날짜에서 며칠 차이로 같은 비율의 분할을 보고했습니다. 그 분할에 답하세요. |
| `ibErr.ib-split-breaks-run` | With this split, the books of run {runs} would be wrong. | 이 분할을 넣으면 런 {runs}의 장부가 맞지 않게 됩니다. |
| `ibErr.ib-split-in-use` | Run {runs} needs this split: without it its books would be wrong. | 런 {runs}에 이 분할이 필요합니다: 없으면 장부가 맞지 않게 됩니다. |
| `ibErr.ib-split-ends-other-run` | This would end the cycle of run {runs}. | 런 {runs}의 사이클이 끝나게 됩니다. |
| `ibErr.ib-none-not-hold` | This date is before the day the split hold is about. Leave the date empty, or pick that day or later. | 이 날짜는 분할 보류의 대상 날짜보다 이릅니다. 날짜를 비워 두거나 그날 이후로 고르세요. |
| `ibErr.ib-split-answer-first` | The assumed split leaves the books below zero. Answer the split first. | 가정한 분할 때문에 장부가 0 아래로 내려갑니다. 먼저 분할에 답하세요. |
| `ibErr.ib-split-merge-conflict` | Run {runs} answered both days. Take one of its answers back first. | 런 {runs}이(가) 두 날짜 모두에 답했습니다. 먼저 답 하나를 취소하세요. |
| `ibErr.ib-split-no-pair` | This was decided already. | 이미 결정되었습니다. |
| `ibErr.ib-try-again` | Another change on this ticker was being saved. Try again. | 이 종목의 다른 변경을 저장하는 중이었습니다. 다시 시도하세요. |

The Korean texts are the builder's wording until the owner has read them (as issue #224 asks for G1's).

## Tests and the smoke: the measured blast radius

Measured with grep on 83c8643 (`apps/server/test`, `apps/web/src`, `scripts`, `packages/*/test`).

| What changes | Where (count) |
| --- | --- |
| `planView` gains a required argument | 24 calls in 8 test files (`ib-view.test.ts` 11, `ib-plan-expected-split.test.ts` 5, `ib-view-assumed.test.ts` 3, `ib-day.test.ts`, `ib-view-close.test.ts`, `ib-cycles-early.test.ts`, `ib-cycles-assumed.test.ts`, `ib-cycles.test.ts` 1 each) and 6 source files |
| `applied: false` (decision 2) | `http-ib-owner-split.test.ts:153` and `:172` (become 409 `ib-split-answer-exists`, then a replace); `IbSplitDialog.test.tsx:76-92`; `api.ib.test.ts:230-231` |
| `ib-split-in-use` / `ib-split-breaks-run` (decision 12) | `http-ib-owner-split-remove.test.ts:51,64,81`, `http-ib-owner-split-ends.test.ts:98-108`, `http-ib-owner-split-assumed.test.ts:32,48`, `http-ib-owner-split-guards.test.ts:43,56,63`, `http-ib-corrections-assumed.test.ts:159`: each is re-read (own code, or the body gains `runs`); web `IbSplitBanner.test.tsx:206`, `IbSplitDialog.test.tsx:109`, `api.ib.test.ts:235-236` |
| The release rule and its refusal (decision 8, the controller's call 4) | `http-ib-corrections.test.ts:174-179` ("none with a date uses it": a "no split" dated 2026-12-04 under a hold of 2026-12-08 now answers 422 `ib-none-not-hold`, writes no correction and leaves the run paused with the hold open; the test is renamed and its `answered` call replaced); the manual case of the same `describe` (`:189-193`, dated 2026-12-08) still covers and passes |
| `recordedRatio` always set (161.17) | `http-ib-corrections.test.ts:28` |
| Hold DTO gains `trigger`, `splitOn` | `apps/web/src/testing/ib.ts` fixture; `IbHoldBanner.test.tsx` legacy cases keep their meaning (trigger null reads as today) |
| `renderIbSplitHold` gains an optional trigger | `packages/telegram/test/ib-split-hold.test.ts` unchanged (no trigger: closes) |
| Smoke `scripts/e2e-ib-splits.ts` day 12 | the 04:30 pass of day 12 now sends the fractional notice for day 11 (closes 5.40 → 3.60): `msgs.length === 1` becomes the orders message plus `ib-split-fraction` (the step asserts both) |
| Smoke `scripts/e2e-ib-splits.ts` days 13-14 | unchanged: day 13 has no pre-market price, day 14's 1.90 against 1.85 is no jump; the hold is now stored with trigger `closes` |
| Smoke split calendar IB half | unchanged: IBSX's 4.98 against 9.90 is blocked `split-expected` first; IBSY's 6.62 against 9.90 (2/3) is suppressed by the calendar entry near the day |
| Smoke assumed story (IBAQ) | A(9) 49.50 → A(10) 40.00 is 0.808, inside the 5-for-4 band at 2%; the run holds no shares on A(10)'s morning (A(9)'s assumed sell-out), so it is not named and nothing is sent: expected unchanged. The build confirms it (the controller's call 1); if a notice is sent, the smoke's assertion (`e2e-ib-assumed-end.ts:69`, `first.msgs.length === 0`) is reported, not changed silently |
| Every other story's prices | no consecutive pair of closes or pre-market price within any band (checked on the fills, capture, price, reverse and candles kits) |

## New tests (minimum)

- Engine (`packages/strategies/test/ib-books-manual-cash.test.ts`): a manual with cash adds the cash, keeps T (rounded to 10⁻⁹) and resets K so
  the next buy's budget is `cash / (N − T)`; realized gains cash less the cost removed; a manual to 0 shares with cash counts a sale and the
  replay ends the cycle on the correction's own morning; no cash, no change (an existing manual reads as before).
- `splitFraction` (`ib-math.test.ts`): each of the six ratios at ±1.9% matches and at ±2.1% does not; a whole-band move answers null.
- Corrections (`http-ib-corrections-manual-cash.test.ts`): `amountCents` stored on a manual answer, 0 shares only with cash, taken back with
  the answer; refused `invalid-amount`; a cycle end by a manual to 0 asks (409) and books with `acceptCycleEnd`.
- Replace (`http-ib-owner-split-replace.test.ts`): 409 with the answer named; replace a `none`, a `manual`; a stale `replaceAnswer` 409 again;
  one transaction (the fake's `recordOwner` with an answer that fails leaves no owner row); the cycle-end ask; the note stored.
- Merge (`ib-split-merge.test.ts`, `http-ib-split-merge.test.ts`): pairs (same ratio in lowest terms, ≤ 3 trading days, kept apart, other
  ratio); "booked nothing between" with a fill, a correction, a settle mark; auto merge moves answers of every status and deletes the owner's
  row in one call; ask blocks every touched run `split-merge` and sends one message; merge route (own codes, `ib-split-in-use` with `runs`,
  `ib-split-merge-conflict`, 409 `ib-cycle-ends`); apart; entry refused `ib-split-near-recorded`.
- Jump (`ib-split-jump.test.ts`, `ib-day-split-jump.test.ts`, `http-ib-reference-jump.test.ts`): `splitJumpOf` (each suppression: a
  correction today, a split recorded today, a `last-close` row, a plan day that is not today); the 04:30 step holds before replacing; a 05:00
  price after provisional 04:30 orders holds with the cancel line and sends no replacement; the candle step after 09:30 holds; the button
  answers `split-held`; a resume holds; "no split" to a premarket hold is dated the hold's day and the plan is final at once.
- Fraction (`ib-split-fraction.test.ts`): closes and pre-market triggers; suppressed by a recorded split and a near calendar entry; runs named
  (no shares, a correction on or after the day, a mark); one message per ticker and split day; a broadcast that reached nobody writes no mark.
- Hold evidence and release (`ib-split-hold-evidence.test.ts`, `ib-after-split-release.test.ts`): the banner wording follows the trigger, not
  the closes stored now; a provider's split in the window releases and sends the day's orders when none went out; an owner's split on one run
  releases a sibling's covered hold; the release rule of decision 8 for each trigger and for a cash correction; the Telegram press of an older
  split leaves an unrelated hold.
- Decision 9: a "no split", dateless or dated, on an older cycle's split day stores no row and releases the hold it covers; dated and not
  covering (or not held), it is refused with `ib-none-not-hold`.
- Owner's decision 6 (`ib-day-split-jump-flat.test.ts`): on a jump morning, two active runs on one ticker, one holding shares and one with
  none: the run with shares is held (one hold message) and the run with no shares is sent its orders on the pre-market price (its plan's
  `ref` is the stored `premarket` price, `blocked` null, one orders message, no hold, no notice), at 04:30 and when the price first arrives at
  05:00 after provisional orders (the flat run's are replaced, the other's are not).
- Controller's call 2 (`http-ib-owner-split-replace.test.ts`): a replace of a "no split" marker given to a hold and of a "fix shares and price"
  given to an expected split; an answer dated before the latest cycle's start and the answer the previous cycle ended on are 422
  `ib-cycle-closed`; the replaced row and the new split are written together (a failing insert leaves both as they were).
- Controller's call 3 (`ib-split-merge.test.ts`): a run whose answer to the owner's day lies in an ended cycle: the merge moves the live
  answers, leaves that one, deletes the owner's row; the ended cycle's view (figures, `cycleDays`) is equal before and after, its
  `laterSplits` names the provider's row.
- Controller's call 4 (`http-ib-corrections.test.ts`): while held, a manual that covers no split and not the hold's day is 422
  `ib-manual-not-split`, a dated "no split" before the hold's day is 422 `ib-none-not-hold`, both writing nothing; a manual answering an older
  recorded split is accepted and leaves the hold.
- Books block (`ib-split-books.test.ts`): a reverse split against a later sell blocks `split-books`, names the split, hides the button; a
  write is `ib-split-answer-first`; "fix shares and price" and the fill's delete are accepted.
- Mismatch: the orders message line and the run page line; `recordedRatio` set for a matching answer.
- Locks (`run-lock.test.ts`): `withRunLocks` orders ascending; two crossing multi-lock callers both finish; an entry waits for a sibling's
  fill write and sees it; the retry when a run appears.
- 161.36, 161.37, 161.42, 161.11: one test each (`wire-ib-actions.test.ts` reads the ratio before booking; the banners keep `busy` until the
  reload resolves).
- `migration-sql-ib-splits.test.ts`: `0039` pinned whole.

## Smoke steps

A new step `scripts/e2e-ib-split-morning.ts` (with its kit lines in `e2e-ib-kit.ts` options), called by `e2e-ib-stories.ts` after the fills
step, on ticker IBSM (20 splits, pool 2000.00, cost 0) over three trading days after the fills step's last:

1. Day 1: orders on the pre-market price; 100 shares typed at 10.00.
2. Day 2: no pre-market price at 04:30, so provisional orders go out; at 05:00 the pre-market price is 5.02 against the last close 10.00:
   the pass's step holds the run (`holdReason` `split-suspected`, hold `split_trigger` `premarket`, prices 10.00 and 5.02) and sends one
   message (head, prices, the cancel line naming 04:30, the answer line) and no replacement; the detail's `splitHold.trigger` is `premarket`.
3. The owner answers "no split" (no date): the marker is dated day 2 (the hold's own day), the run is active, the plan is final on 5.02 with
   100 shares and the next pass raises no hold.
4. Decision 2: `POST /splits` 2-for-1 dated day 2 answers 409 `ib-split-answer-exists` naming the "no split"; with `replaceAnswer` it is 201,
   the marker is gone, the books hold 200 shares, and "Resend" sends once.
5. Decision 1: the entry's answer is taken back and "fix shares and price" dated day 2 books 199 shares at 5.00 with `amountCents` 502: the
   cash rises by 5.02, T is unchanged, the Corrections tab's row carries the cash.
6. Day 3 (decision 6): the pre-market price is 4/5 of the last close: one `ib-split-fraction` message naming the run, the orders go out as
   planned; the 05:00 pass sends no second notice. The run is closed.

The day-12 assertion of `e2e-ib-splits.ts` is extended as the table above says. The merge of decision 4 (both its paths), the books block and the
cross-run refusals are left to the HTTP tests: the smoke has one run per ticker, and a fake provider that reports a split on another day than
the one its prices moved on would contradict its own closes.

## Calls made in this design (the owner checks these while reading)

- **A.** The jump's reference is stored all the same (it is a real price of the day); only the plan of a run holding shares is blocked and
  that run held (the owner's decision 6). Both sources of a `premarket` row count.
- **B.** Three new blocked states share one plan argument (`splitBlock`), so every send path refuses a blocked plan without a check of its own.
- **C.** Cash for a fraction keeps T (the cash correction's rounding); its realized figure is the cash less the cost basis removed; a manual
  to 0 shares counts as the cycle's last sale.
- **D.** Merge window: three trading days (`near`), same ratio in lowest terms; "booked nothing" counts fills and corrections, not marks; while
  the owner has not decided, every touched run is blocked (both splits count, so its orders would be wrong).
- **E.** An owner's entry that would pair with a recorded provider's split is refused (`ib-split-near-recorded`).
- **F.** Fractional notice: six ratios, 2%, both comparisons, a run is named only when it holds shares on the split day's morning; marked per
  run and split day.
- **G.** `applied` stays in the entry's answer, always true.
- **H.** 154.5 is kept as is (decision 14).

## The controller's calls of the builder check

1. **Fractional tolerance: 2% with the six ratios** (decision 6). Reason: the notice holds nothing, so a false match costs one message; a
   narrower band would miss real splits whose close-to-close move includes a day's market move. The build confirms that the IBAQ story's
   0.808 move sends nothing (the run holds no shares that morning); if it does send, the smoke's assertion is reported, not changed silently.
2. **Which earlier answers an entry can replace** (decision 2): any `split`, `manual` or `none` correction dated the entered day inside the
   latest cycle that no ended cycle stands on (`replaceableAnswer`), markers and answers to holds and expected splits included; refused
   `ib-cycle-closed` otherwise; the books and cycle-end checks run on the result; one transaction. Reason: those are the answers a day without
   a recorded split can have, and `removeIbSplitAnswer`'s rule would refuse every one of them.
3. **Merges and ended cycles** (decision 4): an ended-cycle answer is never moved; the code reads the owner's `price_splits` row for an
   ended cycle only in the `laterSplits` remark, so the merge moves the live answers, leaves the ended-cycle ones and deletes the row. Reason:
   the evidence listed in decision 4; no figure or check of an ended cycle changes.
4. **An answer that would not release a hold is refused** (decision 8): `ib-manual-not-split` for a manual, the new `ib-none-not-hold` for a
   dated "no split"; the hold dialogs default to the hold's day. Reason: an answer that leaves the run held while it looks like an answer
   misleads the owner, and the next pass would hold the run again for the same days.

No question is left for the owner: his answer is decision 6 of the owner's list.

## Left open

- G3: a provider's record never amended; the recorder's ten-day window; the notices burst at a first refresh; the `last-close` rewrite.
- G4: the rest of the split morning (#195), the provisional last close after "fix shares and price" with no split row (#141, #195).
- The old dateless "no split" markers already stored on an older cycle's split day keep denying that split for their run (decision 9 stops new
  ones); the deploy query lists them for the owner.
- A merge moves the answers but not the log rows: a row sent between the two days checks `same: false` afterwards (the books of that morning
  changed). Accepted.
- The cash of a fraction is not offered by the one-press "Split as assumed" (the owner's decision 1).
- Holds and splits of mean-reversion and VR runs.

## Deploy notes

- **Migration `0039_ib_splits.sql`** adds three nullable columns to `ib_holds`, one enum value to `ib_day_notices.kind` and
  `price_splits.kept_apart`; applied at startup.
- **Before the deploy**, list pairs that would block runs at once:
  `SELECT o.ticker, o.effective_on AS owner_on, p.effective_on AS provider_on FROM price_splits o JOIN price_splits p ON p.ticker = o.ticker
  AND p.source = 'provider' AND o.source = 'owner' AND o.numerator * p.denominator = o.denominator * p.numerator AND ABS(DATEDIFF(p.effective_on,
  o.effective_on)) BETWEEN 1 AND 7` (calendar days: a superset of three trading days, holidays included). Each one blocks its runs `split-merge` until decided.
- **Old markers (decision 9):** `SELECT c.id, c.run_id, c.effective_on FROM ib_corrections c JOIN ib_runs r ON r.id = c.run_id JOIN
  price_splits s ON s.ticker = r.ticker AND s.effective_on = c.effective_on WHERE c.kind = 'none'`; compare each date with the run's latest
  cycle start.
- **Deploy the web build and the server together**: the run detail's plan gains `splitBlock` and `splitMismatches`, the hold view `trigger`
  and `splitOn`, the entry route answers 409 `ib-split-answer-exists`.
- **The first pre-market jump** after the deploy: check that the hold message arrives with the cancel line when orders went out, and that no
  replacing message follows it.
