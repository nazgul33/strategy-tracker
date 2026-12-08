# Cycle boundaries and #223's G5 leftovers (G8) — Design

Owner's decisions, 2026-12-08; fix group G8 of the IB issue triage (`main` at d58d2b2, which holds G5, G1, G2, G3, G4, G6 and G7). Items:
223.1 to 223.8, #223's deferred review minors m1 to m10, 139.3 (what is left of it), 139.5, 139.7, 167.5, 167.6, 167.7, 161.26, the
order-day part of 200.18, and the recon's new findings N1 to N6. The issues are #223, #139, #167, #161 and #200. Earlier documents this one
changes: `docs/superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md` (its known limits on the cycle end, the Undo, the early-loss
check and owner splits) and `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` (the cash of a fraction booked in the next cycle).

## Intent and why

G5 locked an ended cycle and made every write that ends one ask first. Around that boundary some things are still off. A typed sell-out that
needs still-assumed buys is refused instead of asking. The Confirm under the warning books whatever the end is at the time of the press, not
what the warning showed. The Undo button does not predict one of its refusals. Several pages read a cycle that should already have been
replaced. A fraction's cash lands in the wrong cycle. A write that is stored can still answer 500. After G8:
- the warning offers what it shows, and the Confirm books exactly that;
- every page reads the same cycle;
- the cash of the last shares belongs to the cycle they ended;
- a split cannot be dated where no run can take it back.

## The owner's decisions (binding)

Each is given in the owner's words, then the controller's reading.

1. **D1 (223.1)**: "One step". Reading: a typed sell-out that needs still-assumed buys of earlier days is handled in one step. The cycle-end
   warning lists those assumed days. Accepting books them together with the sell-out, as "Filled as assumed" would, under one lock and in one
   transaction.
2. **D2 (139.3, what is left)**: "The ended cycle". Reading: a "fix shares and price" or a split that takes the last shares on the cycle's end
   morning belongs to the cycle that ended. That cycle's result shows the fraction's cash and the cost written off. The next cycle's pool
   includes the cash, through the reserve.
3. **D3 (139.7)**: "Typing order". Reading: the books keep applying a day's fills in the order they were typed (the order rule does not
   change).
4. **D4 (223.4)**: "In G10". Reading: not built here. It is recorded for G10, together with 139.6 and #153.
5. **D5 (223.5)**: "split can only be dated back to the earliest fill day of active cycles of that ticker". Reading: entering an owner's split
   is refused when its date is before the earliest first-fill day among the latest cycles of the active and paused IB runs on that ticker.
   The refusal has a clear code and en/ko text that names the earliest allowed date.

The controller's calls are marked "the controller's call" where they are made:
- the warning line of D3;
- the recon's recommendations adopted in decisions 2, 3, 4, 5, 6, 9, 10 and 13;
- the reading of a run with no fill under D5 (decision 11);
- the token's shape (decision 2);
- the builder check's four (each marked with its cost if wrong):
  - the refusal of a new correction on the end morning (decision 7);
  - the other runs' bounds from the pure view (decision 11);
  - waiting rows blocking a one-step end (decision 1);
  - 223.4's home (decision 12).

## Goals

- A sell-out that needs assumed buys asks once, and its acceptance books those days with it.
- A Confirm (web or Telegram) books exactly what its warning showed, or shows the new warning.
- The Undo button says in advance when an Undo would be refused.
- Every IB read of a run sees the cycle a write would see.
- A stored write never answers 500 because the next cycle could not be opened.
- The fraction's cash and the cost written off are in the cycle the last shares ended.
- A log row belongs to the cycle it was written for.
- An owner's split cannot be dated before every run that could take it back.

## Non-goals

- Changing the order a day's fills are applied in (D3).
- Reopening a cycle for any reason, including a same-day buy typed after an accepted sell-out (decision 8).
- Closed runs and the splits they relied on (D4: G10, with 139.6, #153 and N4).
- The early-loss check on "Confirm all", "Filled as assumed" and corrections (decision 4 keeps these as limits), and #242.
- A fill's place on the Fills tab (200.10): G12.

## Constraints

- **No migration.** The next would be 0042. The log row's `cycleSeq` is read from the stored state JSON.
- **`IB_ENGINE_VERSION` does not change.** `packages/strategies` is not changed. Decision 7 changes only which cycle a server slice gives a
  correction, and a deploy query (Deploy notes) shows that no stored row reads differently.
- **The run lock is not re-entrant.** A reader that already holds it never takes it again: decision 5 uses the pure view there.
- **No source file over ~300 lines.**

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 223.1 | 1 (D1) | Built |
| 223.2, N3 | 2 | Built (the end token) |
| 223.3 | 3 | Built |
| 223.4, N4 | 12 (D4) | Left to G10 |
| 223.5 | 11 (D5) | Built for new entries; older rows are a limit |
| 223.6 | 12 | Fixed by G2 |
| 223.7, 200.18 (order-day part) | 4 | Built |
| 223.8 | 5 | Built |
| 139.3 (attribution), N5 | 7 (D2) | Built |
| 139.5, 167.6, N1 | 5 | Built |
| 139.7, N6 | 8 (D3) | Decided: no change to the order; a warning line; the lock-out stays as a limit |
| 167.5 | 9 | Built (a warning line) |
| 167.7, N2 | 6 | Built |
| 161.26 | 10 | Built |
| m1 to m10 | 13 | Built (m10 was fixed by G3) |

## Decisions

### 1. A sell-out that needs assumed buys asks once (D1; 223.1)

**What today does.** `checkWrite` (`apps/server/src/domain/ib/entry.ts`) runs `checkBooked` on the would-be booked entries.
1. A sell of shares that only assumed buys hold fails there with `ib-negative-shares`.
2. That code becomes `ib-settle-first` when the reader's slice passes (`shownPasses`).
3. `guardCycleEnd` runs only after `checkWrite`, so the 409 `ib-cycle-ends` is never reached.

**The rule.** A new step, `settleFirstEnd(now, then, cycle, day, target, horizon, saleDay)`, goes in `apps/server/src/domain/ib/cycle-end.ts`.
It runs only when `checkWrite` throws exactly `ib-settle-first`. Every other code, `ib-split-answer-first` included, stays as it is.

1. `pre`: the unflagged assumed days of `assumption(then, cycle)` dated before `day`, where `day` is the write's day (`checkWrite`'s `day`).
2. `then'`: `then` with the assumed fills of `pre` booked and an `assumed` mark for each of those days. These are the same rows `closingOf`
   writes (`assumedFillsOf`; ids after every stored fill, distinct from the write's would-be ids).
3. `checkWrite(now, then', cycle, day, target)` must pass. If it does not, the original `ib-settle-first` is thrown.
4. `endsCycleAfter(then', cycle, horizon, saleDay)`:
   - `null` (the write needs the assumed buys but ends nothing): the original `ib-settle-first`. D1 is about sell-outs only.
   - `blocked`: 422 `ib-cycle-end-blocked` with its days. A flagged day before `day` is one of them, which names what to book by hand. This is
     more useful than `ib-settle-first`.
   - `ends`: the end. Its book is `pre` followed by `ends.book` (the days from `day` to M that are still assumed), ascending.
   - **A waiting screenshot row on a day of `pre` blocks the end (the controller's call).** If any `pre` day has a waiting screenshot row of
     the run (status `pending`), the answer is 422 `ib-cycle-end-blocked`. That day is listed with the new reason
     `why: 'rows-waiting'` (Texts), beside any other blocked day. The owner confirms or discards those rows first. Booking that day as
     assumed under them would leave the rows to duplicate or contradict the assumed fills.
     - `settleFirstEnd` stays pure: its caller passes `waitingDays`, the dates of the run's pending rows (`ibPendingRepo.listForRun(run.id,
       'pending')`, read under the run lock after `beginWrite`). The `IbReadDeps` repos of the four paths gain `ibPendingRepo` where they lack it.
     - `IbCycleEndWhy` gains `'rows-waiting'`.
     - In "Confirm all", the rows of the day being booked are not in `pre`, because `pre` is before that day. A `pre` day's rows that the
       press would book later in the same press still block: the press books oldest first, so such a day comes before and is booked or
       refused on its own turn.
     - This applies to `pre` days only. The book days G5 already adds (`ends.book`) are not checked for waiting rows, as today (Left open).
     - Cost if wrong: one more step for the owner (confirm or reject the rows) before the one-step end.
5. Without acceptance: 409 `ib-cycle-ends` with that book and its token (decision 2). The existing line "These days still run on assumed
   fills. Their assumed fills will be booked as filled:" lists them.
6. With an acceptance that matches: the closing is `closingOf(run.id, cycle, book)`. It is stored with the write by the write's own store
   method, in its transaction (`IbClosing`). The early-loss check (where it runs) runs on `then'`.

The invariant "booked entries stand on their own" holds: once stored, the booked entries are `then'`'s, and they passed `checkWrite`.

**Paths.** The step runs in:
- `bookIbFillLocked`: a typed fill, a single confirm and a capture confirm;
- `bookIbFillsLocked`: "Confirm all";
- `editIbFill`;
- `settleByHand`: "Edit and book".

It does not run in:
- `settleAsAssumed`, which books every unflagged day up to `through` already and keeps `ib-settle-with-later`;
- `deleteIbFill`, which never needs a buy;
- corrections and owner splits. A correction that needs assumed buys keeps `ib-settle-first`.

- Code: `apps/server/src/domain/ib/cycle-end.ts` (`settleFirstEnd`, `guardCycleEnd`, `closingOf`), `apps/server/src/domain/ib/booking.ts`
  (`bookIbFillLocked`, `bookIbFillsLocked`, `editIbFill`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`), `apps/server/src/domain/ib/entry.ts` (`checkWrite`).

### 2. The Confirm books what the warning showed: the end token (223.2, N3; the controller's call)

**What today does.**
- Telegram's `ib:fc:<run>:<day>` and `ib:sc:<run>:<day>` pass `acceptCycleEnd: true`.
- An accepted "Confirm all" accepts the first day that ends the cycle.
- Every web dialog (`useCycleEndAccept`) sends back a bare `true`.

Under the lock, each of these books whatever end and book it finds at that moment.

**The token.** `endToken(endsOn, seq, book)` in `cycle-end.ts` is the first 12 hex characters of the SHA-256 of
`JSON.stringify([endsOn, seq, book])`, with `book` as `bookDays` gives it (each day's date, then each fill's side, kind, shares and price as a
decimal string). It is deterministic, so the same run state gives the same token.
- `IbCycleEndsError` gains `token`. The 409 body carries it, and so does "Confirm all"'s `cycleEnds` (`{ date, endsOn, seq, book, token }`).
- `IbWriteAccept.acceptCycleEnd` becomes `true | string`. A string accepts only an end whose token is equal. `true` accepts any end and is kept
  for in-process callers in tests only; no production path passes it.
- `readAccept` reads `acceptCycleEnd` from a request body only as a string of 12 lowercase hex characters. A bare `true` over HTTP reads as
  not accepted, so the write answers the warning again.
- One helper, `acceptsEnd(accept, end)`, decides for `guardCycleEnd`, `settleAsAssumed` and `settleByHand` (the two settles throw
  `IbCycleEndsError` themselves).

**When it differs.** The 409 comes again with the new book and token, and the write writes nothing. The web and Telegram then show the
warning again, headed by `ib.cycleEnd.changed` / `ib-cycle-ends-changed`.

**Telegram.**
- The Confirm button's data becomes `ib:fc:<run>:<day>:<token>` and `ib:sc:<run>:<day>:<token>`. That is at most 40 bytes, under Telegram's 64.
- `FILLS_CONFIRM` and `SPLIT_CONFIRM` take the token, and `buildIbCycleEndKeyboard` gets it in `confirmData`.
- A button sent before the deploy (no token) gets the warning again with a new keyboard.

**"Confirm all".** The accepted press sends `{ acceptCycleEnd: <token>, acceptCycleEndOn: <date> }`.
- `confirmAllIbPending` accepts an end only on the day the warning named (`acceptCycleEndOn`) and only with an equal token.
- An earlier day that now ends the cycle stops the press with a new `cycleEnds`, as does a changed end on the named day.
- A later day that ends the next cycle stops it again, as today.

**The web.**
- `withAccept`'s call takes `acceptCycleEnd: string | undefined`: the first call has none, and Accept sends the 409's `token`.
- Another 409 after an accepted call opens the warning again, headed by the changed line. It is not an error.
- Every caller listed in `web-entries.md` passes the value through unchanged. `api.ib.ts` and `api.ib.settle.types.ts` take a string.
- `useIbPendingActions.confirmAll` sends the token and the `cycleEnds.date`.

- Code: `apps/server/src/domain/ib/cycle-end.ts` (`endToken`, `acceptsEnd`, `guardCycleEnd`), `apps/server/src/domain/ib/write-errors.ts`
  (`IbCycleEndsError`, `readAccept`, `IbWriteAccept`), `apps/server/src/domain/ib/settle.ts`, `apps/server/src/domain/ib/pending-all.ts`
  (`confirmAllIbPending`, `confirmDay`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/http/routes/ib-pending.ts`,
  `apps/server/src/wire/ib-actions.ts`, `packages/telegram/src/bot.ts` (`buildIbCycleEndKeyboard`), `packages/telegram/src/ib-cycle-end.ts`,
  `apps/web/src/components/ib/useCycleEndAccept.tsx`, `apps/web/src/components/ib/useIbPendingActions.ts`, `apps/web/src/api.ib.ts`.

### 3. The Undo button predicts its refusals (223.3)

A new `undoRefusal(parts, row, cycle, target)` in `apps/server/src/domain/ib/settle-undo.ts` holds the part of `undoIbSettle` after the record
checks:
1. it builds `then`, the run without the record's fills and marks;
2. it runs `checkBooked`, whose code becomes `'books'`;
3. it runs `endsCycleAfter`, whose result becomes `'ends-cycle'`;
4. it answers the refusal or null.

Both places use it:
- `undoIbSettle` throws the code it threw before.
- `lastSettleView` sets `blockedBy` to `'ends-cycle'` or `'books'` when neither `ended-cycle` nor `later-entry` applies, and `undoable` to false.

The view's caller (`view.ts`) passes the target. On the web, `IbSettleUndo` gets two reason keys (Texts).

- Code: `apps/server/src/domain/ib/settle-undo.ts` (`undoRefusal`, `lastSettleView`, `undoIbSettle`), `apps/server/src/domain/ib/view.ts`,
  `apps/web/src/components/ib/IbSettleUndo.tsx`, `apps/web/src/api.ib.types.ts`.

### 4. Early loss on confirms and "Edit and book"; the take-profit warning on the order day (223.7, 200.18)

**Early loss (the controller's call).**
- `confirmIbPending` passes `refuseEarlyLoss: true` and the request's `acceptEarlyLoss` to `bookIbFillLocked`. The confirm route already
  reads the flag with `readAccept`.
- `settleByHand` runs `checkEarlyLoss` after its cycle-end step, with the settled day itself left out of the lost dates. The owner states
  what filled that day: the dialog lists the take-profit with its mark (G7), so losing that day's own early sale is what the owner asked for.
  Another day's early sale that stops counting is named.
- On the web, the row's Confirm (`useIbPendingActions`) and `IbAssumedDialog` answer 409 `ib-early-sale-lost` with the same "Save anyway" step
  `useFillWrite` has. It uses the existing keys and composes with `withAccept`.
- "Confirm all", "Filled as assumed" (web and Telegram), both settles' Telegram paths and corrections still let the sale go `misfit`. That
  stays a known limit.

**The take-profit warning on the order day (the controller's call: predictive, web only, never refuses).** `takeProfitOtherWarning`
(`apps/web/src/components/ib/ibFillWarning.ts`) also warns for a sell typed with the kind take-profit that is dated either:
- on the order day (`plan.orders`); or
- on the day not counted yet (`plan.closePendingDay.book`).

It warns when both hold:
- a sell order of that day that is not a take-profit has the same shares;
- the day's take-profit order has other shares or is absent.

The new key is `ib.fill.takeProfitOtherOrderDay`. `IbFillDialog` gets the two days' orders from `IbRun.tsx`.

- Code: `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`),
  `apps/server/src/domain/ib/booking.ts` (`checkEarlyLoss`, exported), `apps/server/src/domain/ib/early-loss.ts` (`earlyLostDates`),
  `apps/web/src/components/ib/useIbPendingActions.ts`, `apps/web/src/components/ib/IbAssumedDialog.tsx`,
  `apps/web/src/components/ib/ibFillWarning.ts` (`takeProfitOtherWarning`), `apps/web/src/components/ib/IbFillDialog.tsx`.

### 5. Every read opens the cycle (N1: 139.5, 167.6, 223.8; the controller's call)

**The rule.** Every IB read of a run whose answer the owner sees opens the next cycle first. It does this in one of two ways:
- under the run lock, with `withRunLock(run.id, () => readLocked(run, deps))`, as `GET /corrections` does;
- where the caller already holds the lock, with the pure `nextCycleAt` view.

The reads that change:
- `GET /api/ib/runs/:id/cycles`, `/cycles/:seq/days` and `/cycles/:seq/days/:date`: `partsOf` in `ib-cycles.ts`.
- `GET /api/ib/runs/:id/log`: `ib-log.ts`.
- `GET /api/ib/runs/:id/pending`. The route opens the cycle under the lock, then lists outside it.
- Telegram `/status` and the early line of `/orders` (`ibStatusBlocks`, `earlyToday`). Each run is read under its own lock, one after the
  other.
- The dashboard (`loadDashboard`). Each live IB run is read under its own lock, one after the other.

**Safe because opening is a deterministic freeze.** `ensureCycle` opens a cycle only when the replay finds the latest one ended on booked
entries, not on an assumption (`endsOnAssumption`). The frozen row comes from stored data only: `endBooks`, the run's settings and
`lastFillId`.
- Every write already opens it first (`beginWrite`) and every job pass reads through `readLocked`. So whichever reader comes first writes the
  row a write would have written at that moment.
- Fills booked later land in the new cycle either way.
- The run page has written a cycle row on read since the core.

**What does not change.**
- The candle job's pre-checks (`ib-after-candles.ts`, `ib-take-profit-notice.ts`) stay unlocked reads. Each one hands over to a locked read
  (`sendChangedOrders` → `readForPlan`) before anything is sent, and the take-profit line concerns today's order of an open cycle.
- `runs-and-locks.md` "Reads that take no lock" loses `/status`, `/orders` and the dashboard from its list.

**223.8 in the pure view.** `inEndedCycleOf` (`pending-list.ts`), when the latest cycle has ended on the replay, works out
`nextCycleAt(parts, latest, M)`.
- If the answer is a next cycle (`waiting` false, `next` not null), a row dated on or after M is not `cycleClosed`: it belongs to the cycle a
  write would open.
- A record-locked end whose M the order day has not reached keeps every row closed, as today. No row can be dated on or after a future M.

`confirmDay` (`pending-all.ts`) calls `ensureCycle` before it lists the day's rows, so "Confirm all" books such rows.

- Code: `apps/server/src/http/routes/ib-cycles.ts` (`ibCyclesRouter`), `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`),
  `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/wire/ib-status.ts` (`ibStatusBlocks`, `earlyToday`),
  `apps/server/src/domain/dashboard.ts` (`loadDashboard`), `apps/server/src/domain/ib/pending-list.ts` (`inEndedCycleOf`),
  `apps/server/src/domain/ib/pending-all.ts` (`confirmDay`), `apps/server/src/domain/ib/runs.ts` (`readLocked`).

### 6. A stored write never answers 500 for the next cycle (N2, 167.7)

`endWrite` (`entry.ts`) itself catches a failure, logs it (`ib cycle after a committed write failed:` with the run id) and returns. It is called
only after a write has committed. `openNextCycle` (`settle.ts`) becomes a re-export of `endWrite`, or its callers call `endWrite`. Then each of
these answers success as the settles do, and the next read opens the cycle (decision 5):
- `booking.ts`: 4 paths;
- `corrections.ts`: 3 paths;
- `owner-split.ts`, `owner-split-remove.ts` and `split-merge-run.ts`.

167.7 itself is obsolete: the Telegram resend after a settle reads through `readLocked` and opens the cycle (`resend.ts`). It closes with N2.

- Code: `apps/server/src/domain/ib/entry.ts` (`endWrite`), `apps/server/src/domain/ib/settle.ts` (`openNextCycle`).

### 7. The ended cycle owns the correction it ends on (D2; 139.3, N5)

**The rule.** A `split` or `manual` correction dated on a cycle's end morning M belongs to the ended cycle k when k still held shares before M.
In other words, the end rests on that correction (`cycleEndedBySplit`'s test). These change:
- **`endBooks`** (`cycles.ts`) adds those corrections. k's end books then hold 0 shares, the fraction's cash and the realized figure "cash
  less the cost removed" (the G2 rule, `apply`). The next pool (`nextCycle`: end cash plus surplus) includes the cash through the reserve.
- **`heldBefore`** keeps reading the corrections dated before M only, through a helper `booksBefore`. That is its definition, and this keeps
  `bookedSliceOf` free of recursion.
- **`bookedSliceOf`** (`load.ts`), for a cycle k that has a next cycle, adds those corrections. For the next cycle, it leaves them out. The
  held test is worked out from k's fills and k's corrections dated before M.
- **`correctionDto.cycleSeq`** (`entry-views.ts`, `cycleOfDate`) reads k for them (N5), through a helper `cycleOfCorrection(parts, c)`.

Nothing else moves:
- A `cash` correction dated M stays with the next cycle (139.1's rule).
- A "no split" answer dated M ends nothing and stays with the next cycle.
- `removeIbSplitAnswer` already refuses such an answer with `ib-cycle-closed`.
- The engine (`ibBooks` applies a correction on its own morning) is unchanged, so `IB_ENGINE_VERSION` stays.

**Stored data.** A cycle k+1 frozen before the deploy without the cash would lose that cash from its books. The pre-deploy query in Deploy
notes must return no row.

**A new correction on the end morning is refused (the controller's call).** The rule is literal: every `split` or `manual` correction dated M
belongs to k while k held shares before M. So once k+1 exists, a new one dated M would change k's frozen end and the pool k+1 was frozen
from.
- **The refusal.** 422 `ib-end-morning-closed`, before anything is written, when all three hold:
  - the write would store a `split` or `manual` correction dated D;
  - the latest cycle starts on D and is not the first;
  - the cycle before it held shares before D (`heldBefore`).

  The guard is one helper, `refuseEndMorning(parts, kind, date)` in `cycles.ts`, run right after `landing`. (`landing` alone accepts D: it is
  the latest cycle's start.)
- **What it covers.** A "no split" and a `cash` correction dated M stay allowed; they belong to k+1. A correction dated M when k held nothing
  before M (it sold out the day before) stays allowed too; it belongs to k+1.
- **What the owner does instead.** Nothing new. The fraction's cash goes into the answer itself when it is entered: the "fix shares and
  price" that answers the split, with its cash. An answer the end rests on still cannot be taken back (`ib-cycle-closed`, as today). Undo of a
  settle is unchanged where it is allowed.
- **The paths that write such a correction, each of which runs the guard:**
  1. `addIbCorrection`, kind `split`: the web split answer and Telegram's "Split as assumed" (`ib:s:` and its `ib:sc:` Confirm, `ib-actions.ts`).
  2. `addIbCorrection`, kind `manual`: "fix shares and price" from `IbHoldBanner`, `IbSplitBanner` and `IbExpectedSplitBanner`. This includes a
     manual allowed only because it answers an expected split (`answersExpectedSplit`) or covers a hold.
  3. `enterIbSplit` (`owner-split.ts`): the owner's split writes a `split` answer dated its day, including the replacing entry
     (`replaceAnswer`). `replaceableAnswer` already refuses replacing an answer the end rests on; the guard covers a new answer dated M.
  4. The merge (`split-merge-run.ts`). A moved answer dated the provider's day is a `split` or `manual` correction written on that day. Take
     each touched live run with a move whose latest cycle starts on that day, where the cycle before held shares.
     - The owner's "merge" (`decideIbSplitMerge`) is refused with `ib-end-morning-closed` for such a run.
     - The automatic merge (`autoMergeSplit`) counts such a run as not clean, so it asks the owner instead of merging, as its other unclean
       cases do.
     - A closed run's answers move unchecked as today (D4: G10).
  5. Not affected: `removeIbSplitAnswer` and `removeIbOwnerSplit` write no correction. `settleAsAssumed`, `settleByHand` and the fill paths
     write fills only.
- **Cost if wrong.** The owner must enter any second correction on M before the next cycle opens. Once it has opened, a fraction's cash
  forgotten when answering the split on M can only be entered as a `cash` correction, which lands in k+1 (the run's money is still right).
- Tests: `apps/server/test/http-ib-corrections-end-morning.test.ts` (new):
  - after a split dated M took k's last shares and k+1 opened, a `manual` with cash dated M answers `ib-end-morning-closed` and writes nothing;
  - the same for a split answer through the web route and through `ib:s:`;
  - a `cash` and a dated "no split" on M are accepted and land in k+1;
  - a manual on M after a sell-out on the day before (k held nothing before M) is accepted into k+1;
  - an owner's split dated M is refused, and so is the merge that would move an answer onto M.

- Code: `apps/server/src/domain/ib/cycles.ts` (`endBooks`, `heldBefore`, `cycleEndedBySplit`, `refuseEndMorning`), `apps/server/src/domain/ib/load.ts`
  (`bookedSliceOf`), `apps/server/src/domain/ib/entry-views.ts` (`correctionDto`, `cycleOfCorrection`), `apps/server/src/domain/ib/corrections.ts`
  (`addIbCorrection`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/split-merge-run.ts`
  (`decideIbSplitMerge`, `autoMergeSplit`).

### 8. Typing order stays; the warning says to book the day first (D3; 139.7, N6)

The books keep `events`' order: date, then place, then id. No engine change.

**A warning line (the controller's call).** Every cycle-end warning gets one more line before the ask: `ib-cycle-ends-same-day` (Telegram) or
`ib.cycleEnd.sameDay` (web).
- `{date}` is the last trading day before M (`prevTradingDay(endsOn)`), which is the sell-out's day.
- The line says to book every other fill of that day first, because no fill of that day or earlier can be added once the cycle has ended.

**No cheap way within "typing order".** A buy dated on the sell-out's day, typed after the accepted sell-out, always ends up holding shares, so
cycle k would no longer end on M. Booking it into k means taking back an accepted end and its record: reopening a cycle, which is a non-goal.
No other fill of that day can keep the same end. The lock-out stays, worded in `writes.md` Known limits:
- the cycle is record-locked, or k+1 has opened;
- the buy answers 422 `ib-cycle-closed`;
- the owner's books differ from the broker by that buy.

- Code: `packages/telegram/src/ib-cycle-end.ts` (`renderIbCycleEnds`), `apps/web/src/components/ib/IbCycleEndDialog.tsx`.

### 9. Orders sent past the end are named in the warning (167.5)

`endsCycleAfter`'s `ends` gains `leaves`: the trade dates of `then.sent` dated on or after M (orders sent for cycle k on days that will belong
to k+1). `IbCycleEndsError`, the 409 body and "Confirm all"'s `cycleEnds` carry it. When it is not empty, the warning adds
`ib-cycle-ends-leaves` / `ib.cycleEnd.leaves` (`{dates}` joined with ", "). Once k+1 opens, those days are `old-cycle`, as today. They are left
out of the token (they book nothing).

- Code: `apps/server/src/domain/ib/cycle-end.ts` (`endsCycleAfter`), `apps/server/src/domain/ib/write-errors.ts` (`IbCycleEndsError`),
  `packages/telegram/src/ib-cycle-end.ts`, `apps/web/src/components/ib/IbCycleEndDialog.tsx`.

### 10. A log row belongs to the cycle it was written for (161.26)

`ibDayLogRepo.listLight` also projects `cycleSeq` from the stored state (`JSON_EXTRACT(state_json, '$.cycleSeq')`, as `sentRows` does; null
when absent). The fake does the same, and so does `IbLogLight`.

`cycleOfLog(cycles, row)` takes the row:
- the cycle with the row's `cycleSeq` when one exists;
- otherwise the last cycle started on or before its date (today's rule).

Its readers are `logStanding`, `cycleDays`, `cycleDayDetail` and `checkLog`.
- A date can then be in two cycles' day lists (a row written for k on M, and k+1's rows of M).
- `cycleDayDetail` lists only the date's rows of the asked cycle. A row of k on M is then not checkable (an ended cycle).
- A row of an earlier engine version with no `cycleSeq` keeps the date rule.

- Code: `apps/server/src/db/repos-ib.ts` (`listLight`), `apps/server/src/domain/ib/repo-types.ts` (`IbLogLight`),
  `apps/server/src/domain/ib/day-log.ts` (`cycleOfLog`, `logStanding`), `apps/server/src/domain/ib/cycle-days.ts` (`cycleDays`),
  `apps/server/src/domain/ib/cycle-day-detail.ts` (`cycleDayDetail`), `apps/server/src/domain/ib/log-check.ts` (`checkLog`).

### 11. An owner's split is dated no earlier than the first fill (D5; 223.5)

**The bound.** `enterIbSplit` (`owner-split.ts`, the only path that writes an owner's split row; `recordOwner` has no other caller) works out
`earliest` under the ticker's locks, after `parseOwnerSplit` and `landing`:

> the smallest, over the entering run and the other active and paused runs on the ticker (`liveParts`, already read there), of each run's
> **bound**: the first date of a fill in its latest cycle's shown books (`sliceOf`: booked fills and the assumed fills that count). A latest
> cycle with no such fill yet takes its start date as its bound (the controller's call).

**The other runs' cycles, from the pure view (the controller's call).** The entering run's parts come from `beginWrite`, so its cycle is
already opened. The other runs' parts (`liveParts`) are loaded unopened, and a split entry writes nothing to other runs. Each other run's
bound is read through `nextCycleAt`: when the replay of its latest cycle to the order day finds it ended on M:
- `waiting` (the end rests on an assumption): the latest cycle counts as it is (its first fill).
- `next` not null (a real end with funds): the run counts from M, the start of the next cycle a read would open. That cycle has no fill yet,
  so it takes its start date.
- `next` null (ended with no funds for another cycle): the run does not count toward the bound. It can take no split answer of its own, since
  every write to it is `ib-cycle-closed`.

The same applies to the entering run when its own cycle has ended with no funds, though `landing` refuses its entry first. If no run counts,
which is impossible while the entering run passed `landing`, nothing is bounded beyond `landing`.

Cost if wrong: a split dated between an ended run's old first fill and its next cycle's start is refused, although that run's old cycle could
not take it back anyway.

A date before `earliest` is refused with 422 `ib-split-before-fills` (`IbSplitTooEarlyError`, `{ error, earliest }`) before anything is
written. The new text names the date.

**The reading of "no fill yet" (the controller's call).** A run with no fill takes its cycle's start date. So when no run on the ticker has a
fill, a split is allowed from the earliest latest-cycle start, which for the entering run is what `landing` already allows. The reasons:
- A split hold (the `closes` and `missing` triggers) is raised on a run with no shares too, and the owner answers it by entering the split.
  Refusing would leave only "no split", which later denies the provider's report of that very split.
- A split dated on or after a run's latest-cycle start is in that cycle, so it can be taken back through that run while the cycle is the
  latest. That is 223.5's point.

Assumed fills count because an unsettled day's buys are shares the run holds.

**Plainly.**
- A split dated on the first fill day itself is allowed, as the owner's words say, though it counts before that day's fills and so changes
  no share of that cycle.
- Stored owner splits dated before the bound are left as they are (a known limit).
- "Split as assumed", "fix shares and price" and "no split" are answers, not owner splits, and are not bounded.

- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `earliestSplitDay`), `apps/server/src/domain/ib/write-errors.ts`
  (`IbSplitTooEarlyError`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/web/src/components/ib/IbSplitDialog.tsx`.

### 12. Left or already done (D4; 223.4, 223.6, N4)

- **223.4 and N4 (D4).** Not built here. Removing an owner's split, and the merge, still check only the active and paused runs. The item is
  recorded for G10 (next to 139.6 and #153) in two places: G8's followups file
  (`docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`) and the leftovers issue G8 opens for G10. #223 still closes through
  the PR's keyword (the controller's call; the controller can neither comment on issues nor close them, only through PR keywords). The line
  stays in `splits.md` Known limits.
  - Cost if wrong: 223.4 lives only in the followups file and the leftovers issue, not on #139.
- **223.6.** Fixed by G2 (#227). `enterIbSplit` writes the owner's row, the replaced answer, the new answer and the closing in one transaction
  (`priceSplitRepo.recordOwner` in `apps/server/src/db/repos-price-splits.ts`, `db.transaction`). The compensating `removeOwner` is gone. The
  G5 followups' line is stale.

### 13. #223's deferred review minors (the controller's call: folded in so that #223 closes)

| Minor | Change |
| --- | --- |
| m1 | `newRun` and `newCycle` move from `apps/server/test/ib-reverse-repo-cases.ts` into a shared test helper that both case files import. |
| m2 | `listIbPendingPlaced` takes the parts its caller read (`beginWrite`'s in `confirmIbPending`, `ensureCycle`'s in `confirmDay`), so a confirm loads them once. |
| m3 | The duplicate replacement test in `apps/server/test/http-ib-split-cycle-end.test.ts` goes. |
| m4 | `useCycleEndAccept` resolves a pending warning as not accepted on unmount. |
| m5 | A failed accepted "Confirm all" keeps the first press's booked count in the summary beside the error. |
| m6 | `IbPendingRowsKeepHeld.test.tsx` uses the shared constant. |
| m7 | `namedRefusals` takes the day's `beginWrite` read instead of calling it again. |
| m8 | `IbPendingRowTable` shows no `booksNoKindSettles` line on a `cycleClosed` row. |
| m9 | One test for the removal's `ended` branch (`landing` with `ended`: `ib-cycle-closed`), if the build finds none. |
| m10 | Fixed by G3: `makePriceSplitFake` without `ibClosing` throws (`apps/server/test/price-split-fakes.ts`). |

## Texts (en / ko)

Korean goes to the owner's review in #224. No particle that depends on the last syllable follows a placeholder.

Telegram (`packages/telegram/src/i18n-ib-assumed.ts`):

| Key | en | ko |
| --- | --- | --- |
| `ib-cycle-ends-same-day` (new) | Book every other fill of {date} before you confirm: once cycle {seq} has ended, no fill of {date} or earlier can be added. | 확인하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다. |
| `ib-cycle-ends-leaves` (new) | Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the run page. | {dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 런 페이지의 "수정 후 기록"으로 그날 체결된 것을 기록하세요. |
| `ib-cycle-ends-changed` (new) | The run changed since the last warning. This is what ending the cycle books now: | 앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 다음과 같이 기록됩니다: |
| `ib-cycle-end-why-rows-waiting` (new) | {date}: screenshot rows of that day are still waiting; confirm or reject them on the run page first | {date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 런 페이지에서 확인하거나 거절하세요 |

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.cycleEnd.sameDay` (new) | Book every other fill of {date} before you accept: once cycle {seq} has ended, no fill of {date} or earlier can be added. | 수락하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다. |
| `ib.cycleEnd.leaves` (new) | Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the Pending tab. | {dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 확인 대기 탭의 "수정 후 기록"으로 그날 체결된 것을 기록하세요. |
| `ib.cycleEnd.changed` (new) | The run changed since the last warning. This is what ending the cycle books now. | 앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 아래와 같이 기록됩니다. |
| `ib.undo.blocked.endsCycle` (new) | It cannot be undone: without its fills, the fills booked so far would sell every share and end the cycle. | 되돌릴 수 없습니다. 이 확정의 체결이 없으면 지금까지 기록된 체결만으로 모든 주식이 팔려 사이클이 끝납니다. |
| `ib.undo.blocked.books` (new) | It cannot be undone: without its fills, the other booked fills would leave shares or cash below 0. | 되돌릴 수 없습니다. 이 확정의 체결이 없으면 나머지 기록된 체결로 주식이나 현금이 0 미만이 됩니다. |
| `ib.fill.takeProfitOtherOrderDay` (new) | On {date} the {order} was sent for the same {shares} shares, and the take-profit order is for other shares or was not sent. If this fill answers that order, choose its kind instead: as a take-profit it may be counted next to that order once the day is counted, and the shares counted twice. | {date}에 같은 {shares}주로 {order} 주문을 보냈고, 익절 주문은 주식 수가 다르거나 보내지 않았습니다. 이 체결이 그 주문의 체결이라면 그 종류를 고르세요. 익절로 기록하면 그날이 반영될 때 그 주문과 함께 계산되어 주식이 두 번 계산될 수 있습니다. |
| `ib.cycleEnd.why.rowsWaiting` (new) | {date}: screenshot rows of that day are still waiting; confirm or reject them on the Pending tab first | {date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 확인 대기 탭에서 확인하거나 거절하세요 |
| `ibErr.ib-end-morning-closed` (new) | That day is the morning the cycle before ended on, and its end rests on the shares it held then: a split or a "Fix shares and price" dated that day belongs to the ended cycle, which cannot be changed. | 그날은 이전 사이클이 끝난 날 아침이며, 그 종료는 그때 보유한 주식에 근거합니다. 그날 날짜의 분할이나 "수량과 가격 수정"은 끝난 사이클에 속하고, 끝난 사이클은 바꿀 수 없습니다. |
| `ibErr.ib-split-before-fills` (new) | A split can be dated no earlier than {date}: the first day a current cycle of a run on this ticker has a fill (a current cycle with no fill yet counts from its start). | 분할 날짜는 {date} 또는 그 이후여야 합니다. 이 종목 런들의 현재 사이클에 처음 체결이 있었던 날입니다(아직 체결이 없는 현재 사이클은 시작일부터). |

Reused unchanged: `ib-cycle-ends-head`, `ib-cycle-ends-books`, `ib-cycle-ends-ask`, `ib.cycleEnd.body`, `ib.cycleEnd.booksHead`,
`ibErr.ib-early-sale-lost` and `useFillWrite`'s early-loss step keys, `ibErr.ib-undo-ends-cycle`. Log lines are English only and are not
listed.

## Tests

New or changed, at least. They use fakes unless marked DB.

- **Decision 1**
  - `apps/server/test/ib-booking-cycle-end.test.ts`: a typed sell-out that needs two assumed buy days:
    - answers 409 with both days in `book`;
    - accepted with the token, it books them (source `assumed`, `assumed` marks, one record) with the sell-out in one store call;
    - a flagged earlier day answers `ib-cycle-end-blocked`;
    - a `pre` day with a waiting screenshot row answers `ib-cycle-end-blocked` naming it `rows-waiting`; once the row is rejected the same
      write answers 409 with both days; "Confirm all" over such a day stops with `cycleEndBlocked` and books nothing of the end;
    - a sell that needs the buys and ends nothing keeps `ib-settle-first`;
    - `ib-split-answer-first` is unchanged.
  - `apps/server/test/http-ib-fills-assumed-code.test.ts`: the confirm, "Confirm all", edit and "Edit and book" paths.
- **Decision 2**
  - `apps/server/test/http-ib-cycle-end.test.ts`: the 409 carries `token`; a matching token books; a stale token answers 409 with the new
    book and writes nothing; a bare `true` over HTTP answers 409.
  - `apps/server/test/http-ib-pending-confirm-all.test.ts` and `ib-pending-confirm-all.test.ts`: accepted only on `acceptCycleEndOn`.
  - `apps/server/test/wire-ib-actions*.test.ts`: `ib:fc:` and `ib:sc:` carry the token; a tokenless or stale callback gets the warning
    (changed line).
  - `packages/telegram/test`: the keyboard data.
  - Web: `useCycleEndAccept.test.tsx` (sends the token; re-asks on a second 409; m4) and `useIbPendingActions` (the date and token; m5).
- **Decision 3**: `apps/server/test/ib-settle-undo.test.ts` and `http-ib-settle-undo.test.ts`. `blockedBy` is `ends-cycle` and `books` exactly when the press would answer
  `ib-undo-ends-cycle` or the books code. `IbSettleUndo.test.tsx` shows the two keys.
- **Decision 4**
  - `apps/server/test/http-ib-early-lost.test.ts`: a single confirm and an "Edit and book" that lose another day's early sale answer 409, and
    with `acceptEarlyLoss` they book; "Edit and book" of the early day itself does not ask.
  - `ibFillWarning.test.ts`: the order-day and not-counted-yet cases.
- **Decision 5**
  - `apps/server/test/http-ib-cycles*.test.ts`, `http-ib-log*.test.ts` and `wire-ib-status*.test.ts`: after a sell-out booked with no read
    since, the read shows the new cycle.
  - `apps/server/test/dashboard-ib.test.ts`: the same.
  - `ib-pending*.test.ts` (the list): a row dated M reads not closed before the open; "Confirm all" books it.
- **Decision 6**: one test per path family. A failing `ibCycleRepo.open` after a committed fill, correction or owner split answers success and
  is logged; the next read opens the cycle.
- **Decision 7**
  - `apps/server/test/ib-cycles*.test.ts` and `http-ib-corrections-manual-cash.test.ts`: a manual dated M with cash taking the last shares
    gives cycle k 0 shares, its cash and the realized loss of the rounded-away cost, and k+1's pool includes the cash. k+1's books do not
    count it. `cycleSeq` is k on the Corrections tab. A cash correction dated M stays in k+1.
  - The same for a split that floors to none.
  - `apps/server/test/http-ib-corrections-end-morning.test.ts` (new): the refusal `ib-end-morning-closed` on every path listed in decision 7.
- **Decision 9**: `ib-cycle-end.test.ts` (`leaves`) and the renderers.
- **Decision 10**
  - `ib-cycle-days*.test.ts`: a skipped row of k dated M lists under k, not checkable; k+1's rows of M stay with k+1; a row with no
    `cycleSeq` keeps the date rule.
  - `db-ib-log-light.test.ts` (DB) and `ib-fakes-log-light.test.ts`: `listLight` projects `cycleSeq`.
- **Decision 11**: `http-ib-owner-split-guards.test.ts`:
  - a date before the earliest first fill across two live runs is refused with `earliest`;
  - the first fill day itself is allowed;
  - a run with no fill bounds from its start;
  - an assumed buy counts as a fill;
  - a closed run does not count;
  - another run whose latest cycle really ended (funds for a next cycle, not opened yet) counts from its end morning, and no cycle row is
    written for it by the entry;
  - another run that ended with no funds (`next` null) does not count, and its old first fill does not bound the date;
  - another run whose end waits on an assumption counts from its latest cycle's first fill.

  The web dialog shows the text with the date.
- **Decision 13**: m1, m3, m6 and m9 as listed. The agent docs checker (`bun test`) passes.

## The smoke

- **`scripts/e2e-ib-fills-end.ts`**: the ruling-B case drops its two-open-days workaround (about ±3 assertions). A typed sell-out over
  assumed buys asks once and books them with the token.
- **Token echo.** Every smoke HTTP acceptance sends the token of the 409 instead of `true`: `scripts/e2e-ib-assumed-end.ts` (step 9 and the
  "Confirm all" bodies with `acceptCycleEndOn`), `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-kit.ts` and `scripts/e2e-ib-reverse-more.ts`.
  The kit gets a helper `acceptEnd(post)`.
- **`scripts/e2e-ib-splits.ts`**:
  - one assertion: a "fix shares and price" with cash that ends the cycle shows the cash in cycle 1's result and cycle 2's pool;
  - one refusal: a split dated before the first fill.
- Documented in `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-ib-more.md`.

## Agent docs and the design record (the Same change rule)

One line in `docs/agentic_dev/strategies/ib/history.md`: "G8: cycle boundaries (closes #223; 139.3, 139.5, 139.7, 167.5–167.7, 161.26,
200.18)". It points to this spec, `docs/superpowers/plans/2026-12-08-ib-cycle-bounds.md` and
`docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`.

The topic files change in the same commits as the behaviour:
- **`docs/agentic_dev/strategies/ib/writes.md`**:
  - "A write that ends the cycle": the token and `readAccept`'s string, `leaves`, the same-day line;
  - a new section for decision 1 (the assumed days a sell-out needs);
  - "The early sale that stops counting": the paths;
  - "The cash of a fraction" and "No cycle opens on an assumption": decision 7;
  - `endWrite` guarded;
  - the one-step end of decision 1, with `rows-waiting` among the reasons of "An end that a day blocks";
  - "The cash of a fraction": a new correction dated the end morning is refused (`ib-end-morning-closed`), with its paths;
  - Known limits: the `ib-settle-first` and early-loss lines go and the fraction line goes; the D3 lock-out and the remaining early-loss paths
    are added.

  It is at 23,699 bytes. If it passes 25 KB, "Fix shares and price on the web and in Telegram" moves to `splits.md`.
- **`docs/agentic_dev/strategies/ib/settles.md`**: the Undo's `blockedBy` values; "A settle that ends the cycle" (the token); "Edit and book"'s
  early-loss check; `openNextCycle`.
- **`docs/agentic_dev/strategies/ib/pending.md`**: the confirm's early-loss check; "A day that would end the cycle" (`acceptCycleEndOn` and the
  token); a one-step end blocked by waiting rows (`rows-waiting`); the list's `cycleClosed` rule and the open before listing; Known limits.
- **`docs/agentic_dev/strategies/ib/telegram-buttons.md`**: the callback data with the token; the changed and same-day lines.
- **`docs/agentic_dev/strategies/ib/telegram-days.md`**: `/status` and `/orders` read under the run lock.
- **`docs/agentic_dev/strategies/ib/web-entries.md`**: `useCycleEndAccept` with the token; the order-day take-profit warning; the confirm's
  "Save anyway".
- **`docs/agentic_dev/strategies/ib/cycle-view.md`** and **`docs/agentic_dev/strategies/ib/day-log.md`**: `cycleOfLog` by the row's
  `cycleSeq`; the cycle and log routes open the cycle.
- **`docs/agentic_dev/strategies/ib/splits.md`**: `ib-split-before-fills` with the other runs read through `nextCycleAt`; the merge and
  `ib-end-morning-closed`; Known limits (older rows before the bound; 223.4 stays, for G10).
- **`docs/agentic_dev/strategies/ib/states.md`** ("Cycle"): every read opens the cycle.
- **`docs/agentic_dev/strategies/ib/api.md`**: the 409 body (`token`, `leaves`), `acceptCycleEnd` as a string, `acceptCycleEndOn`, the new
  422.
- **`docs/agentic_dev/shared/dashboard.md`** and **`docs/agentic_dev/shared/runs-and-locks.md`**: the dashboard and `/status` read IB runs under
  their locks.
- **`docs/agentic_dev/testing/e2e-ib.md`** and **`docs/agentic_dev/testing/e2e-ib-more.md`**: the smoke.

No new topic file: the IB index is at 8,167 of 8,192 bytes.

## Deploy notes

- **No migration.** The server, the web, the bot and the Telegram package change. `IB_ENGINE_VERSION` does not change.
- **Before the deploy (decision 7)**, run on production:
  `SELECT c.run_id, c.id, c.kind, c.effective_on FROM ib_corrections c JOIN ib_cycles y ON y.run_id = c.run_id AND y.seq > 1 AND y.start_date = c.effective_on WHERE c.kind IN ('split', 'manual');`
  - For each row, check whether the cycle before held shares before that day.
  - No row, or none that held: deploy.
  - Otherwise stop: that next cycle's pool lacks the cash and would lose it from its books. The owner decides before the deploy, for example a
    cash correction on that cycle.
  - Expected: no row (test runs only).
- **A web page open across the deploy** sends a bare `true` and gets the warning again: reload the page.
- **A Telegram Confirm button sent before the deploy** gets the warning again with a new button.
- **The dashboard and `/status` now take each IB run's lock in turn.** Expect them to wait briefly while a write or a job pass holds a run.
- The Korean of every new text goes to the owner's review (#224).

## Left open

- **D3's lock-out**: a same-day buy typed after an accepted sell-out cannot be booked (decision 8). The warning line is the only guard.
- **Early loss** on "Confirm all", "Filled as assumed", the Telegram settles and corrections (decision 4), and #242's "Filled as assumed"
  check.
- **The Cycles tab lists day M under k+1** (a day belongs to one cycle by date) while the correction of decision 7 counts in k. The day's
  detail of k+1 still shows that correction's row.
- **Waiting rows on the G5 book days** (`ends.book`) do not block an end; only the `pre` days of decision 1 are checked.
- **Owner splits stored before the bound** of decision 11 stay. One dated before every run that could take it back stays forever (223.5 for
  old rows).
- **D4 (223.4, N4)** for G10.
- **The candle job's pre-checks** read the latest cycle unopened (decision 5). Their outcome is decided under the lock later.
- **Closing list:**
  - **#223**: closes. 223.1, 223.2, 223.3, 223.5, 223.7 and 223.8 are built; 223.6 was fixed by G2; m1 to m9 are built and m10 was fixed by
    G3. 223.4 moves to G10, recorded in G8's followups file and in the leftovers issue G8 opens for G10. It closes through the PR's keyword.
  - **#139**: stays open. 139.3 is done (the cash by G2, the attribution here), 139.5 is built and 139.7 is decided. It keeps 139.6 (G10).
  - **#167**: stays open. 167.5 to 167.7 are done here; it keeps 167.4 (G10).
  - **#200**: stays open. The order-day part of 200.18 is done (decision 4), so 200.18 closes; it keeps 200.10 (G12).
  - **#161**: stays open. 161.26 is checked off; its other bullets belong to other groups.
