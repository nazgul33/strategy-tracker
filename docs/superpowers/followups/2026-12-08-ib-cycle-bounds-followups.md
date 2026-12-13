# IB cycle boundaries (G8): followups

Spec: `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md`.
Plan: `docs/superpowers/plans/2026-12-08-ib-cycle-bounds.md`.
Agent docs: [writes](../../agentic_dev/strategies/ib/writes.md), [settles](../../agentic_dev/strategies/ib/settles.md), [pending](../../agentic_dev/strategies/ib/pending.md), [splits](../../agentic_dev/strategies/ib/splits.md), [states](../../agentic_dev/strategies/ib/states.md), [day log](../../agentic_dev/strategies/ib/day-log.md), [cycle view](../../agentic_dev/strategies/ib/cycle-view.md), [web entries](../../agentic_dev/strategies/ib/web-entries.md), [telegram buttons](../../agentic_dev/strategies/ib/telegram-buttons.md), [api](../../agentic_dev/strategies/ib/api.md), [the IB smoke](../../agentic_dev/testing/e2e-ib.md).

Issues: #223 closes with this work (through the PR's keyword); #139, #167, #200 and #161 stay open (the closing list below, with its evidence). #224 (the Korean texts) is referenced, not closed.

## Deploy notes

Read before a deploy: run the query below on production first.

- **No migration** (the next would be 0042). The server, the web, the bot and the Telegram package change; `packages/strategies` does not; no `IB_ENGINE_VERSION` change (the end-morning attribution changes which cycle a server slice gives a correction, and the query below shows that no stored row reads differently).
- **Before the deploy (decision 7), run on production:**
  `SELECT c.run_id, c.id, c.kind, c.effective_on FROM ib_corrections c JOIN ib_cycles y ON y.run_id = c.run_id AND y.seq > 1 AND y.start_date = c.effective_on WHERE c.kind IN ('split', 'manual');`
  - For each row, check whether the cycle before held shares before that day.
  - No row, or none that held: deploy.
  - Otherwise stop: that next cycle's pool lacks the cash and would lose it from its books. The owner decides before the deploy, for example a cash correction on that cycle.
  - Expected: no row (test runs only).
- **A web page open across the deploy** sends a bare `true` and gets the warning again: reload the page.
- **A Telegram Confirm button sent before the deploy** (no token in its data) gets the warning again, without the changed line, with a new button.
- **The dashboard and `/status` now take each IB run's lock in turn.** Expect them to wait briefly while a write or a job pass holds a run.
- **The Korean of every new text goes to the owner's review (#224):** `ib-cycle-ends-same-day`, `ib-cycle-ends-leaves`, `ib-cycle-ends-changed`, `ib-cycle-end-why-rows-waiting`, `ib.cycleEnd.sameDay`, `ib.cycleEnd.leaves`, `ib.cycleEnd.changed`, `ib.cycleEnd.why.rowsWaiting`, `ib.undo.blocked.endsCycle`, `ib.undo.blocked.books`, `ib.fill.takeProfitOtherOrderDay`, `ibErr.ib-end-morning-closed`, `ibErr.ib-split-before-fills`.

## Where the build departs from the design

The eleven points of the plan's "Where the spec cannot be built as written":

1. **m3**: `apps/server/test/http-ib-split-cycle-end.test.ts` holds no duplicate replacement test (at `main` d58d2b2 or at G5's 3e05891); no test was removed, m3 is already gone.
2. **`refuseEndMorning`'s place**: the guard runs right after `landing` in `addIbCorrection` and `enterIbSplit`, as the spec asks, before anything is checked against the books or written. That is why Telegram's `ib:s:` ("Split as assumed") maps the code `ib-end-morning-closed` to `ib-split-already`: the guard answers before `ib-split-answered` would.
3. **`settleFirstEnd`** takes a last parameter `waitingDays`; the callers read the run's pending rows under the lock only when `checkWrite` threw `ib-settle-first`.
4. **`IbBookDeps`** (`IbReadDeps` with `ibPendingRepo`) is the deps type of the fill paths and `settleByHand`; every caller already passed repos that had it.
5. **An in-process `true`** accepts any end, and in `confirmAllIbPending` a `true` with no `acceptCycleEndOn` accepts the first end (today's in-process behaviour); a string is accepted only on `acceptCycleEndOn`.
6. **The web's second stop of "Confirm all"**: after an accepted press, a stop is judged by its `seq` against the accepted stop's, not by its day: a higher `seq` is the next cycle's end (the stop line, as before); the same `seq` (whatever its day) is a changed end of the same cycle (the warning again, headed by the changed line).
7. **`correctionDto(c, parts, states, endedStands)`** takes the parts, so `cycleOfCorrection(parts, c)` can read them.
8. **`loggedSeq(stateJson)`** (`apps/server/src/domain/ib/log-light.ts`) reads a whole log row's `cycleSeq`; `cycleOfLog` takes the light row's projection, the date rule stays the fallback.
9. **`enterIbSplit` reads `liveParts` once**, right after `landing`, and hands the same parts to `brokenBy`.
10. **The smoke's stories**: IBFV keeps its numbers (they still exercise days that net to nothing; the doc's reason for them goes) and `scripts/e2e-ib-splits.ts` (225 lines) is unchanged; two new stories carry the new cases, IBOS (`scripts/e2e-ib-oneshot.ts`, the one-step end) and IBFE (`scripts/e2e-ib-fraction-end.ts`, the fraction's cash in cycle 1, the end-morning refusal and the split bound).
11. **The `writes.md` cap**: Task 6 moved "Fix shares and price on the web and in Telegram" to `docs/agentic_dev/strategies/ib/splits.md`, and Task 7 moved "No cycle opens on an assumption" to `docs/agentic_dev/strategies/ib/states.md`; the links to both anchors followed.

The Builder's calls:

- **`openedParts`'s fallback**: a read whose open fails logs `ib read could not open the next cycle:` with `{ runId }` and answers the parts as loaded, so a page, `/status` or the dashboard never fails because `ibCycleRepo.open` did; the next read tries again.
- **Telegram's unworded end-morning refusal**: the build first gave `ib:s:` on M once k+1 opened `ib-action-failed`; the review made it `ib-split-already` (see the rulings), so no Telegram key was added.
- **The pre-day fills' would-be ids** in `settleFirstEnd` are `PRE_BOOK_ID_BASE + n` (after every stored id, below every write's would-be id); `guardWrite` (in `cycle-end.ts`) is the one place the fill paths run `checkWrite` and the cycle-end step.

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-08-ib-cycle-bounds/progress.md` is the record):

- **The three `leaves` values** (Task 1): `http-ib-settle-cycle-end.test.ts` "a press through the day of the sell-out gives the same cycle" and `http-ib-settle-ends.test.ts` "answers 409 whose book is the press's own days ..." expect `leaves: ['2026-12-08']` (their fixtures sent a row on the end morning), and the smoke's `scripts/e2e-ib-reverse-more.ts` expects `leaves: [R(4)]`; the plan's `[]` was wrong by its own definition.
- **The constant token `'000000000000'`** at the three sites where no warning exists to echo from (`http-ib-cycle-end.test.ts` "a write that ends no cycle ...", `ib-split-merge-nofunds.test.ts` twice): an accept that nothing asks for keeps its meaning. `acceptEnd` in `scripts/e2e-ib-kit.ts` has an optional `between(asked)` parameter and answers only a cycle-end warning (`e56f09a`).
- **`apps/web/src/api.ib.accept.test.ts` row 39** (Task 3, authorised): the `addCorrection` row's `{ acceptCycleEnd: false, acceptEarlyLoss: false }` became `{ acceptEarlyLoss: false }` where the plan's `{}` was listed, so that the row still checks that the early-loss flag is left out when false.
- **The two log lines of a failed read** (Task 4): `wire-ib-status.test.ts` "a run whose block throws is logged and left out ..." now expects `ib read could not open the next cycle:` and then `ib status block failed:`, both for the one failure.
- **The Telegram `ib-split-already`** for a repeated end-morning answer (Task 7's review): `ib:s:` and `ib:sc:` on M once k+1 opened reply `ib-split-already` and log no error (`wire-ib-actions-ends.test.ts` "ib:s: whose answer ends the cycle asks; ib:sc: ..." keeps its original value); the web keeps `ib-end-morning-closed`.
- **`http-ib-split-merge.test.ts` :184** (Task 7): `ib-cycle-closed` → `ib-end-morning-closed`, with its renamed title; it follows from the guard running before the merge's conflict check.
- **The stories called after `checkIbDelivery`** (Task 14): IBOS and IBFE start the day after IBDL's `DAY` (calling them between would have sent the clock back for IBDL); IBDL is no longer the last step of the smoke.
- **The F-rulings of the pre-flight scan** (`.superpowers/sdd/2026-12-08-ib-cycle-bounds/preflight.md`) are adopted as written; F17 (this file and the leftovers issue) is the brief of Task 16.

## Known limits

The spec's "Left open" list:

- **D3's lock-out.** A buy dated the sell-out's day, typed after the accepted end, answers `ib-cycle-closed` once the cycle is record-locked or the next one has opened, and the books differ from the broker by it. The warning's same-day line is the only guard ([writes](../../agentic_dev/strategies/ib/writes.md#known-limits)). Ruling 12 of group 2 (`docs/superpowers/decisions/2026-12-13-group2-fixes.md`) added the day's other fills to the cycle-end dialog, so the warning is no longer the only guard.
- **Early loss** is checked on the three typed-fill routes, the single confirm and "Edit and book" only; "Confirm all", "Filled as assumed", the Telegram settles and corrections still let a sale go `misfit` (and #242's "Filled as assumed" check).
- **The Cycles tab lists day M under k+1** (a day belongs to one cycle by date) while the correction of decision 7 counts in k; the day's detail of k+1 still shows that correction's row.
- **Waiting rows on the G5 book days** (`ends.book`) do not block an end; only the days a one-step end books before the write's day do.
- **Owner splits stored before the bound** stay, and one dated before every run that could take it back stays for good.
- **The candle job's pre-checks** (`ib-after-candles.ts`, `ib-take-profit-notice.ts`) read the latest cycle unopened; their outcome is decided under the lock later.

What the plan, its reviews and the execution added:

- **Cycle 1's `laterSplits`** still lists the split of M whose answer now counts in cycle 1 (measured under the prototype; read-only, no figure changes).
- **A sell-out that needs the buys of the day not counted yet answers `ib-negative-shares`**, which has no useful word for the owner.
- **The Telegram `ib-cycle-end-why-rows-waiting` text is not reachable yet**: no Telegram press takes the one-step path (the web shows the reason).
- **`GET /pending` loads the parts twice** (`openedParts`, then `listIbPending`, which takes no parts); `/orders`' early line is read after its message row, so it can be one cycle later than its row.
- **A date can be in two cycles' day lists** (a row written for k on M and k+1's rows of M); `cycleDays`' close of an ended cycle still reads the head over every row of that date.
- **`movesOntoEndMorning` is redundant** with `answeredInLatest` in the real data shapes (defence in depth); the owner's merge answers `ib-end-morning-closed` before `ib-split-merge-conflict`.
- **The replace path of the owner-split bound** (a replacing entry dated before the bound) has no test of its own; the bound runs before it, as for any entry.
- **The same literal** as the shared `SEEN_AS_EXPECTED_MAIN` remains in `IbPendingRowsKeep.test.tsx`, `IbPendingRowsKeepKept.test.tsx`, `IbPendingRowsCycleEnd.test.tsx` and `api.ib.accept.test.ts`; `cycleSeqOf` in `apps/server/test/ib-fakes.ts` duplicates `loggedSeq`.
- **The DB suite flaked in Task 8** (two runs with 4 to 5 failures in `apps/server/test/db-price-splits-owner.test.ts`, "price split repository, owner answers", a different set each time; G3, G6 and G7 saw similar unreproduced flakes in other files). That file passes alone with and without this work and the repositories are untouched; three clean runs at the head (below).

## Left open

- **For G10: 223.4 and N4** (D4): removing an owner's split, and the merge, check only the active and paused runs on the ticker; a closed run whose booked fills sell out without the split would find its cycle ended on its next read, with no acceptance and no record. It is recorded here next to **139.6** (fills and corrections on a closed run are accepted) and **#153**, and in the leftovers issue G8 opens for G10; the line stays in [splits](../../agentic_dev/strategies/ib/split-owner.md#known-limits).
- **The Korean of the new texts**: #224.
- **For the owner, `README.md` (the owner's document) is stale or silent in these places** (line numbers at 14e2c02; the build did not edit it):
  - Lines 265 to 269 ("Booked fills must stand on their own: a fill that only fits together with an earlier assumed fill is refused until you settle the earlier day."): a typed sell-out that needs still-assumed buys of earlier days now asks once: the warning lists those days, and accepting it books them together with the sell-out (a fill that needs them and ends no cycle is still refused until you settle).
  - Lines 260 to 263 ("Typing a fill on the Fills tab also settles its day … the dialog warns you when that makes assumed fills stop counting"): the single confirm and "Edit and book" ask the same question, and the fill dialog also warns about a take-profit typed for another order on the order day and on the day not counted yet.
  - Lines 887 to 888 ("A split you enter by hand on an Infinite Buying run … is recorded as yours"): no word of the date bound; a split can be dated no earlier than the first fill of the ticker's current cycles (a cycle with no fill counts from its start), and the app names the date.

## Measured

At 14e2c02 (the head of Tasks 1 to 15), `export PATH=$HOME/.bun/bin:$PATH`:

| Run | Baseline (`main` d58d2b2 plus the spec) | G8 |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8426 pass, 426 skip, 0 fail (8852 tests, 880 files) | 8571 pass, 427 skip, 0 fail (8998 tests, 913 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 8798 pass, 0 fail | 8944 pass, 0 fail (913 files; three clean runs) |
| Smoke (`scripts/e2e.ts`) | 1500 | 1528 (+28: IBOS and IBFE; no existing assertion changed; recorded by Task 14, not rerun by Task 16) |
| Demo seed | 195 checks | 195 checks (the controller at 14e2c02, absent first, web build ok, dropped after) |

The one added skip is the shared case "listLight: cycleSeq is the state's integer; ..." of `apps/server/test/ib-log-light-cases.ts`, which `apps/server/test/db-ib-log-light.test.ts` runs only with the DB (+146 passes with it against +145 without).

The blast radius, as the plan measured it with a throw-away prototype (see "How the blast radius was measured" in the plan): `bun test` 140 tests failed in 46 files before the listed edits (355 failing assertions counted with a soft `expect`, 265 of them cascades of a bare `true` or a tokenless Confirm); the typecheck had 36 errors in test files and one web fixture; the DB suite had the same failures plus the two shared `listLight` cases; the smoke had no assertion change beyond echoing the token and comparing the 409 bodies; the demo seed none. By task: the bare `true` (Task 1) 265 cascades in 28 HTTP test files and two Telegram files; the 409 body and `cycleEnds` (`token`, `leaves`) 20; the Telegram data (Task 2) 4 plus the press cascades; the web token (Task 3) 54 in 12 files; `endWrite`'s log line (Task 5) 2; the end-morning attribution (Task 7) 1; the owner's split bound (Task 8) 2; the Undo's `blockedBy` (Task 9) 1; `listLight` (Task 11) 2 (+2 DB); the same-day and leaves lines (Task 12) 4; every read opens the cycle (Task 4), the one-step end (Task 6) and the early-loss check (Task 10) none. The build's own changes of existing assertions are in each task's report; none was skipped, loosened or weakened.

- **Final checks** (after the final review's fixes, `36a61eb`): `bun run typecheck` clean; `bun test` 8575 pass / 427 skip / 0 fail; the DB suite 8948 pass / 0 fail; the smoke `e2e OK — 1528 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g8` dropped).

## The PR's closing list, with evidence

Every item of #223, #139, #167, #200 and #161 that G8 owns is mapped below to the work that covers it. The items are the issue bodies' own, in order (the triage's numbering).

### #223 closes

- **223.1** (a typed sell-out that needs still-assumed buys answers `ib-settle-first`): Task 6. `apps/server/test/ib-booking-one-step-end.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`, the smoke's IBOS story (`scripts/e2e-ib-oneshot.ts`, `checkOneStepEnd`).
- **223.2 and N3** (a Telegram `ib:fc:` / `ib:sc:` Confirm and an accepted "Confirm all" book what the end is at the press): Tasks 1 to 3, the token. `apps/server/test/ib-cycle-end-token.test.ts`, `apps/server/test/http-ib-cycle-end-token.test.ts`, `apps/server/test/ib-pending-confirm-all-token.test.ts`, `apps/server/test/wire-ib-actions-token.test.ts`, `packages/telegram/test/ib-cycle-end-keyboard.test.ts`, `apps/web/src/components/ib/useCycleEndAcceptToken.test.tsx`, `apps/web/src/components/ib/IbPendingRowsConfirmAllToken.test.tsx`.
- **223.3** (the Undo button does not predict `ib-undo-ends-cycle`): Task 9. `apps/server/test/ib-settle-undo-predict.test.ts`, `apps/web/src/components/ib/IbSettleUndoBlocked.test.tsx`.
- **223.5** (an owner's split dated before a run's first cycle cannot be removed through that run): Task 8, as D5 decided (a bound on new entries; older rows are a known limit). `apps/server/test/http-ib-owner-split-bound.test.ts`, `apps/web/src/components/ib/IbSplitDialogBound.test.tsx`, the smoke's IBFE story (`scripts/e2e-ib-fraction-end.ts`).
- **223.6** (an owner's split recorded before the transaction that writes its answer): fixed by G2. `enterIbSplit` (`apps/server/src/domain/ib/owner-split.ts`) writes the owner's row, the replaced answer, the new answer and the closing through `priceSplitRepo.recordOwner` (`apps/server/src/db/repos-price-splits.ts`) in one transaction; the compensating `removeOwner` is gone.
- **223.7** (the early-loss refusal covers the three typed-fill routes only): Task 10, decision 4. `apps/server/test/http-ib-early-lost-confirm.test.ts` (the single confirm and "Edit and book"), `apps/web/src/components/ib/IbPendingRowsEarlyLoss.test.tsx`, `apps/web/src/components/ib/IbAssumedDialogEarlyLoss.test.tsx`. "Confirm all", "Filled as assumed", the Telegram settles and corrections stay known limits (the item names confirms, settles and corrections; the spec's decision 4, the controller's call, covers the single confirm and "Edit and book" and keeps the rest as limits, so this one is closed by that decision and not in full).
- **223.8** (a waiting row of a cycle not opened yet reads `cycleClosed`): Task 4. `apps/server/test/ib-pending-list-open.test.ts`.
- **The deferred review minors:**
  - **m1** (`newRun` and `newCycle` imported from the reverse cases): Task 13, `apps/server/test/ib-repo-case-rows.ts`.
  - **m2** (`listIbPendingPlaced` loads the parts twice per confirm): Task 4, `apps/server/test/ib-pending-list-open.test.ts` ("m2: a single confirm and a Confirm-all day load the run's parts once each").
  - **m3** (a duplicate replacement test): already gone, no such test (departure 1).
  - **m4** (`useCycleEndAccept`'s promise never settles on unmount): Task 3, `apps/web/src/components/ib/useCycleEndAcceptToken.test.tsx` (lets go of an open warning when the page unmounts).
  - **m5** (a failed accepted "Confirm all" drops the first press's count): Task 3, `apps/web/src/components/ib/IbPendingRowsConfirmAllToken.test.tsx` ("m5: an accepted press that fails keeps the first press's booked count in the summary beside the error").
  - **m6** (a literal where the shared constant would do): Task 13, `apps/web/src/components/ib/IbPendingRowsKeepHeld.test.tsx` uses `SEEN_AS_EXPECTED_MAIN` (`apps/web/src/testing/ibPending.ts`).
  - **m7** (`namedRefusals` calls `beginWrite` again): Task 4, a signature refactor with no test of its own: `namedRefusals(run, read, ...)` takes the day's read; `apps/server/test/ib-pending-confirm-named.test.ts` passes through it unchanged.
  - **m8** (`booksNoKindSettles` on a `cycleClosed` row): Task 13, `apps/web/src/components/ib/IbPendingRowTableClosed.test.tsx`.
  - **m9** (the removal's `ended` branch has no test): Task 13, `apps/server/test/http-ib-owner-split-remove-ended.test.ts`.
  - **m10** (`makePriceSplitFake` without `ibClosing` silently writes no closing): fixed by G3, `apps/server/test/price-split-fakes.ts` throws.
- **223.4** (removing an owner's split checks only the active and paused runs) is **not** listed as closed by work: it moves to G10 (Left open above) and #223 still closes through the PR's keyword (the owner's decision D4).

### #139 stays open

- **139.3** (a reverse split that floors the position to 0 drops the fraction with no cash): done. The cash by G2, the attribution to the ended cycle here (decision 7): `apps/server/test/ib-cycles-end-morning.test.ts`, `apps/server/test/http-ib-corrections-manual-cash.test.ts`, `apps/server/test/http-ib-corrections-end-morning.test.ts`, the smoke's IBFE story.
- **139.5** (`GET /api/ib/runs/:id/cycles` does not freeze an ended cycle): done. `apps/server/test/http-ib-cycles-open.test.ts`.
- **139.7** (a same-day sell-out and buy gives an average price that depends on the typing order): decided (D3). The order stays; the warning says to book the day's other fills first (`apps/web/src/components/ib/IbCycleEndDialogLines.test.tsx`, `packages/telegram/test/ib-cycle-end-lines.test.ts`) and the lock-out is a known limit.
- **Keeps 139.6** (fills and corrections on a closed run are accepted): G10.

### #167 stays open

- **167.5** (orders sent on the day after an assumed sell-out): the warning names them (`leaves`, Task 1) and says to book the day first (Task 12): `apps/server/test/ib-cycle-end-token.test.ts` (`ends.leaves`), `apps/web/src/components/ib/IbCycleEndDialogLines.test.tsx`, `packages/telegram/test/ib-cycle-end-lines.test.ts`.
- **167.6** (`/status` and the dashboard never open a cycle): Task 4. `apps/server/test/wire-ib-status-open.test.ts`, `apps/server/test/dashboard-ib.test.ts`.
- **167.7** (a failure of `endWrite` after a settle committed): obsolete, and closed with N2 (Task 5): `endWrite` logs a failure and answers success on every path, the next read opens the cycle. `apps/server/test/http-ib-end-write-failure.test.ts`, `apps/server/test/http-ib-end-write-failure-more.test.ts`, `apps/server/test/http-ib-settle-late-failure.test.ts`.
- **Keeps 167.4** (a paused run gets no morning message and `/status` lists active runs only): G10.

### #200 stays open

- **200.18** (a quarter sell typed as a take-profit on a day whose own take-profit did not fill, from #163): closes. Its order-day part is #223.7 (Task 10): `apps/web/src/components/ib/ibFillWarningOrderDay.test.ts`, `apps/web/src/components/ib/IbFillDialogOrderDay.test.tsx`.
- **Keeps 200.10** (a fill's place shown only in the dialog's box): G12.

### #161 stays open

- **161.26** (a log row is assigned to a cycle by its date although it stores its own cycle number): checked off (Task 11). `apps/server/test/ib-cycle-days-seq.test.ts`, `apps/server/test/db-ib-log-light.test.ts`. Its other bullets belong to other groups.
