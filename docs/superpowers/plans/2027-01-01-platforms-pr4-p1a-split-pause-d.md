# Split pause (piece 1a): hand D, Tasks 10 to 12

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of every task here. The three tasks run one after the other, each on a branch cut from `feat/split-pause` when what it waits for is merged. Task 10 runs beside 6, 7, 8, 9 and 13; Task 11 needs 6, 7 and 10.

All IB tests use the holding day of `apps/server/test/ib-plan-fixture.ts`; "10 shares" and its orders are that fixture's. Add a small `ib-split-pause-fixture.ts` that answers the run, `pauseDeps`, `dayDeps`, `sent` and a movable clock.

---

### Task 10: IB status, answers, removal, close notice

**Waits for:** 4, 5. **Effort:** `#high`.

**Files:**
- Modify in `apps/server/src/domain/ib/`: `runs.ts`, `corrections.ts`, `split-hold.ts`, `split-hold-rule.ts`, `split-others.ts`, `split-merge-run.ts`, `owner-split.ts`, `owner-split-remove.ts`, `expected-split.ts`, `view.ts`, `view-types.ts`
- Modify: `apps/server/src/wire/ib-after-split.ts`, `ib-status.ts`, `ib-actions.ts` and `ib-day-cancel.ts` (its reader of `holdReason`) beside it, `apps/server/src/http/routes/ib.ts`, `ib-entries.ts` beside it. In `ib.ts` the call of `holdSplitJumps` after a resume goes with the `active` branch: `resumeRun` looks for the jump
- Test: `apps/server/test/ib-split-rows.test.ts`, `ib-split-pause-fixture.ts`, `http-ib-split-resume.test.ts`, `http-ib-close-orders.test.ts`; existing `ib-*`, `http-ib-*`, `wire-ib-*`. Tests of deleted functions go with them (`ib-after-split-release.test.ts`)
- Repair, in `apps/server/test/`: `ib-day-per-part.test.ts` (`releaseExplainedHolds`), `ib-split-hold-evidence.test.ts` (`coversHold`, `explainsHold`; the detail's `splitHold`), `http-ib-owner-split-siblings.test.ts`, `http-ib-corrections-hold-cover.test.ts`, `http-ib-corrections.test.ts`, `http-ib-split-answers.test.ts`, `http-ib-split-answers-denial.test.ts`, `http-ib-split-merge.test.ts` and `http-ib-end-write-failure-more.test.ts` (a hold that an answer or a record released), `http-ib-runs-update.test.ts` (the code `ib-split-hold`), `http-ib-runs-read.test.ts`, `ib-view.test.ts` and `ib-view-close.test.ts` (`holdReason`, `splitHold`), `ib-market-open.test.ts`, `ib-view-fixed-day.test.ts`, `ib-settings-fixed-day.test.ts` and `wire-ib-status-orders.test.ts` (`setIbStatus(..., 'active')` becomes `resumeRun`), `wire-ib-status-paused.test.ts`. A test that builds a held run with `updateStatus(id, 'paused', 'split-suspected')` opens an event in its place where the run is then read as held. The fixtures `ib-corrections-fixture.ts`, `ib-owner-split-fixture.ts` and `ib-assumed-http-fixture.ts` do the same. The parameter itself stays until Task 14
- Docs in `docs/agentic_dev/strategies/ib/`: `states.md`, `states-more.md`, `split-holds.md`, `split-after.md`, `split-expected.md`, `split-owner.md`, `split-pairs.md`, `splits.md` (`releaseSplitHold`), `morning.md` (`releaseExplainedHolds`; what else it says of the pass is Task 11's), `day-cancel.md` and `telegram.md` (the code `ib-split-hold`), `writes.md`, `api.md` (also its `holdSplitJumps`), `telegram-days.md`

**Interfaces:**
- Consumes: `openSplitFor`, `openSplitDto`, `openSplitEvents`, `resumeRun`, `confirmNoSplit`, `countSplit`, `httpPauseDeps`, `splitEventRepo.close`, `announceClosedRun`, `ordersOutOf`.
- Produces: `setIbStatus(run, status: 'paused' | 'closed', deps)` with the answers `'ok' | 'invalid-transition' | { cancelled: IbCancelLogged }`; `cancelForSplit` and `sendWaitingOrders` with their old signatures; the IB routes of "The wire". In `corrections.ts` the function `closeAnsweredEvent(repos, run: IbRunRow, day: ISODate, now: NyNow): Promise<boolean>` (call under the run lock): closes the run's open event near or before `day` as `answered`, wakes a run the split paused, ends its hold, and answers whether it woke. A run with no row of that day (row 22, entered while the run is active) gets a closed one with `splitEventRepo.put(row)` and no cause: `found` `recorded`, `was` the run's status, `opened_at` and `closed_at` now, `closed_by` `answered`. With a closed row there it is `close` that rewrites who closed it.

- [ ] **Step 1: Write the row tests** in `ib-split-rows.test.ts`. Each opens the event with `openSplitEvents` (or `openRunEvent`, row 21), asserts event, hold row and mark, then does what the row says:

```ts
it('row 17: recorded, written and voided', async () => {
  const before = await booksOf(run)
  await openSplitEvents(pauseDeps, 'TQQQ')
  expect(await runRow()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  expect(openHold()).toMatchObject({ reason: 'owner', fromDate: TODAY, toDate: null })
  expect(await repos.ibDayCancelRepo.get(run.id, TODAY)).toEqual({ tradeDate: TODAY, by: { cause: 'split', splitOn: TODAY } })
  expect(await booksOf(run)).toEqual(before)                                            // N3: the pause adds nothing to what the record did
  expect((await resumeRun(pauseDeps, run.id)).kind).toBe('resumed')
})
// row 18: pending: Resume refused; enterIbSplit 2:1 -> event 'answered', active; "no split" -> the same, its correction dated TODAY
// row 19: the due entry, the same; row 20: the jump: hold 'split-suspected', trigger 'premarket', both prices; row 21: missing, this run only, the sibling stays active
// row 22: entered on this run while active, no row before: not paused, cause null, one event row, closed 'answered', listOpen empty; the next openSplitEvents changes nothing; while paused by a split: active again
// row 23: entered on another run: as row 17
// row 24, this run: event 'gone', not paused; another run that resumed: 'removed', hold 'owner', paused; with the due entry still open: 'due'; that answered: 'ib-split-answered', nothing changes
// row 25: amended 2:1 to 3:1: counted without an answer -> open again with 3:1; answered by a correction -> nothing
// row 26: "no split", then the record: paused once, Resume refused; countSplit, resume; confirmNoSplit; the same record again: nothing; in an ended cycle: 'ib-cycle-closed', and manual books dated today answer the event
it('a "no split" near but not on the recorded day: the recorded row applies, and "no split" stores one on the recorded day', ...)
it('the pause write of the other run fails on a removal: it plans nothing, and the next openSplitEvents pauses it', ...)
it('entered again with another ratio, before and after the resume of the other run', ...)
it('a run with no shares and the jump is answered by the split or "no split"', ...)
```

- [ ] **Step 2: Write the route tests:** `PATCH active` goes through `resumeRun` (200 with `today`, 409 `split-unanswered`, no more `ib-split-hold`); pause and close as today; `split-confirm-none` and `split-count`; `POST corrections` and `POST splits` carry `today` when the entry woke the run, and do not when he had paused it (the test gives its own `splitHooks` and asserts that `sendToday` is called once and its answer handed on); `DELETE splits/:date` in the order of section 3: this run's event `gone`, its cancel and its own new orders, then `openSplitEvents(ticker)` for the others, and no send for another run; `closing a run with live orders of today sends the close notice with their count; a voided day or none sends nothing` (`http-ib-close-orders.test.ts`); detail and list have `splitHold` and `pauseCause` and no `holdReason`; the IB page shows a pending or due split also for a run he paused.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** `falseAlarmDate` is the event's day. `expectedSplitOf` takes a `none` correction near the entry's day as an answer (today: `split` and `manual` only). Delete `releaseExplainedHold`, `releaseExplainedHolds`, `releaseExplainedSiblings`, `releaseSplitHold`, `explainsHold`, `coversHold` and the `active` branch of `setIbStatus`. `makeIbAfterSplit` keeps `cancelForSplit` and `sendWaitingOrders` and releases nobody. Every read of `run.holdReason` becomes `pauseCause` or `openSplitFor`; the field stays in `IbRunRow` and is written by the repositories until Task 14. `afterOwnerSplit(run, effectiveOn, label)` calls `cancelForSplit(..., onlyRun = run.id)` and `sendWaitingOrders(..., only = new Set([run.id]))`. The message of the jump in `cancelText` takes its cause from the event.
- [ ] **Step 5: Run everything**, update the topic files, **commit** `feat: an Infinite Buying run goes on after a split only by his answer or Resume`.

---

### Task 11: IB passes, the jump, `sendIbToday`

**Waits for:** 6, 7, 10. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/pipeline/ib-day.ts`, `ib-day-run.ts`, `ib-day-skip.ts` and `ib-day-paused.ts` beside it, `apps/server/src/wire/ib-waiting-send.ts`, `ib-due-cancels.ts`, `ib-split-fraction.ts`, `ib-day-cancel.ts`, `ib-send-today.ts` and `ib-after-write.ts` beside it, `apps/server/src/domain/ib/split-check.ts`, `split-block.ts`, `split-hold.ts`, `fix-day.ts`, `runs.ts` and `view-plan.ts` beside it
- Delete: `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-price-today.ts` (`PriceEnv` is in `ib-split-fraction.ts` since Task 5)
- Modify in `packages/telegram/src/`: `ib.ts`, `ib-skipped.ts`, `ib-views.ts`, `i18n-ib.ts`: `renderIbSplitHold` loses its last callers here and goes, with its two types and its keys ("What goes"). Delete `packages/telegram/test/ib-split-hold.test.ts`
- Test: `apps/server/test/ib-split-day-rows.test.ts`, `ib-split-lock.test.ts`, `ib-day-pause-lines.test.ts`, `ib-split-block.test.ts`, `ib-send-today.test.ts`; existing `ib-day-*`, `ib-split-*`, `ib-waiting-send`, `ib-due-cancels`. Tests of deleted functions go (`ib-split-jump.test.ts`; cases of `ib-day-split-jump*` move to the event)
- Repair, in `apps/server/test/`: `ib-day-ticker-norm.test.ts` and `ib-split-fraction.test.ts` (`storePassPrices`), `ib-day-cancelled.test.ts` and `ib-split-cancel.test.ts` (`holdSplitJumps`), `wire-ib-status-orders.test.ts` (`pauseForSplit`), `ib-day-split-blocks.test.ts`, `ib-two-runs-pass.test.ts`, `ib-two-runs-sender.test.ts` and `ib-due-cancels.test.ts` (the texts of `renderIbSplitHold`: now the real pause message of Task 7), `ib-price-today-pass.test.ts`, `ib-day-paused-line.test.ts`, `ib-day-paused-final.test.ts`, `ib-pause-cancel-passes.test.ts`, `ib-day-market-closed.test.ts` (the new place of the question). In `scripts/`: `e2e-ib-split-morning.ts` and `e2e-ib-splits.ts` read the deleted keys; only keep them compiling
- Docs in `docs/agentic_dev/strategies/ib/`: `README.md` (its mention of `ib-price-today.ts`), `morning.md`, `reference.md`, `states-plan.md`, `split-holds.md`, `day-cancel.md`, `glossary.md`, `telegram.md`, `split-expected.md` (`pauseForJump`, `holdForJump`), `states-more.md`, `states.md`, `split-after.md` (`serveStoredPrice`), `telegram-days.md` (`pauseForSplit`)

**Interfaces:**
- Consumes: `sendPauseLines`, `lookForJumps`, `testJumpNow`, `openSplitEvents`, `openRunEvent`, `jumpOn`.
- Produces: the real `sendIbToday`; `closesMissing(i: { closes: readonly StoredClose[]; corrections: readonly IbCorrectionRow[]; prev: ISODate; prev2: ISODate; late: boolean }): boolean` in `split-check.ts` (what is left of `splitSuspected`); `waitingRuns` also takes a run whose row of today is `paused`.

**Order of a pass** (planner's call 7): trading day; `sendPauseLines` unless `only`; run list; the outside calendar's word with its marks, as today; `lookForJumps` (for the pass of one run: its ticker); `openSplitEvents` (the same); `cancelDueDays`; the run list again; the filter of served runs; `askForSplits`; the fraction notice; the runs; the end as today. With a closed answer and no marked run the pass ends before the look, as `market-closed`. When every listed run is served it first does what the `idle` end of today does: `unsentAtFinal` in the last pass, and `noticeChangedRuns`. `cancelDueDays` and `sendWaitingOrders` call `testJumpNow`, never `lookForJumps`.

- [ ] **Step 1: Write the day rows**, for the recorded split and the jump unless the row is about one:

```ts
// row 17 in a pass: voided at 10:45 by openSplitEvents; the passes of 11:00 to 15:00 send nothing and no second cancel message
// row 33: 04:30, no part yet: nothing voided, no list; Resume at 06:00 with a price -> sent; without a price -> 'no-price', and the next pass sends
// row 34: 16:05: hold from the next trading day, no mark; 'after-close'; row 35: a Saturday: the same, 'not-trading'
// row 38: he had paused before the orders: after his Resume as row 33; after they went out: 'own-pause', nothing today
// row 41: a cause other than 'split' (cast in the fake): stays; the day is voided when it has no mark
// row 44: no shares and the jump: paused; the ratio, and "no split"; the next plan is in the new terms
```

- [ ] **Step 2: Write the other tests.** In `ib-day-market-closed.test.ts`: `every run served and the outside calendar says closed: the changed books are still told, and nothing else is said`. `ib-split-lock.test.ts`: N4 for recorded, pending, due and the jump: the pause write fails and `fixDayLocked` and the pass write no part. `ib-split-block.test.ts`: `for a run with shares the jump block is what splitJumpOf gave` (a table of ten price pairs over the 15% edges, the expected values copied from the old tests), `a run with no shares is blocked too`, `a run created today is not`, `after a "no split" it is not`. `ib-day-pause-lines.test.ts`: `server down at 07:30: the 08:00 pass sends the line, the 09:00 pass none`; `a pass that ends early still sent it`; `a pass for one run sends none`; `a run with open assumed days gets the line and ib-paused`; `after the last pass the day's line is lost`. `ib-send-today.test.ts`: the answers `sent`, `after-close`, `not-trading`, `no-price`, `prices-pending`, `own-pause`, `already-out`, `inactive`. In `ib-due-cancels.test.ts`: `a recorded split the part does not assume is voided by the events of the pass before cancelDueDays looks`, which proves the dead case; then cut it from `suspectDays` with its old tests; `a run whose pause was cut off is still cancelled by cancelForSplit`.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** In `processRun`, closes missing (`closesMissing`, late passes only) call `openRunEvent` with `found: 'missing'`, dated `prev`, and answer `paused`; closes that look like a split are the jump step's. Delete `splitSuspected`, `splitJumpOf`, `pauseForSplit`, `pauseForJump`, `holdForJump`, `holdSplitJumps`, `storePassPrices`, `serveStoredPrice`, `sendHoldMessage`, and what has no caller after them: `ordersOut` of `ib-day-cancel.ts`, `openSplitHold`, `suspectDays`'s dead case. Search for each; what still has one stays. `splitBlockFor` takes the jump from `jumpOn` and what closes it from the run's corrections. `sendWaitingOrders` calls `testJumpNow` after its guards and reads the price it stored; a run that it paused is not sent.
- [ ] **Step 5: Run everything**; compare the IB simulator's stories (`ib-sim-*`) with no changed figure. Update the topic files, **commit** `feat: the Infinite Buying passes look for splits first and leave paused runs alone`.

---

### Task 12: The second list of a day

**Waits for:** 11. **Effort:** `#high`.

**Files:**
- Modify in `apps/server/src/domain/ib/`: `day-plan.ts`, `fix-day.ts`, `plan-input.ts` (`readDay`), `runs.ts` (`readForPlan`), `settings-check.ts`, `delivery.ts`, `log-check.ts`, `load.ts`, `cycle-day-detail.ts`, `view-types.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts` (`startable`), `ib-day-skip.ts` (`servedToday`, `unsentAtFinal`), `ib-day-run.ts` and `ib-day-paused.ts` beside it, `apps/server/src/wire/ib-waiting-send.ts`, `ib-send-today.ts`, `ib-market-open.ts` and `ib-after-split.ts` beside it, `apps/server/src/http/routes/ib-cycles.ts`, `apps/server/src/sim/ib-sim-day.ts` and `ib-sim-parts.ts` beside it (the new argument), `packages/telegram/src/ib-day.ts`, `i18n-ib-day.ts` beside it
- Test: `apps/server/test/ib-second-list.test.ts`, `ib-second-list-more.test.ts`, `ib-second-list-fills.test.ts`, `ib-may-fix-again.test.ts`, `db-ib-second-list.test.ts`, `ib-log-check-second-list.test.ts`, `http-ib-cycles-voided.test.ts`
- Repair: `ib-day-cancelled.test.ts`, `ib-parts-readers.test.ts`, `ib-cancelled-day-readers.test.ts`, `ib-log-check-cancelled.test.ts`, `ib-settings-fixed-day.test.ts` in `apps/server/test/` (the time that `dayStateOf` takes, the field `again`), `packages/telegram/test/ib-day.test.ts`
- Docs in `docs/agentic_dev/strategies/ib/`: `day-plan.md` (the exception to "never in a second version"), `day-cancel.md`, `day-log.md`, `cycle-view.md`, `assumed.md` (one sentence: a voided list is never assumed), `telegram-take-profit.md`, `history.md` (the design's line)

**Interfaces:**
- Consumes: `IbDayPlanRepo.fix(..., { again: true })`, `voidedParts`, `voidedDays` (Task 1), `fillsOfToday`, `ordersOutOf`, `scaleOrders`, `sameOrders`.
- Produces:

```ts
// apps/server/src/domain/ib/day-plan.ts
export type IbFixAgain = 'yes' | 'fill' | 'no'
export interface IbDayState { limit: boolean; close: boolean; cancelled: boolean; again: IbFixAgain }   // 'no' for a day without a mark
/** Section 5. Reads only. `time` is New York HH:MM of now. The event of the mark: one that is `near` its `splitOn`; `no` while one of those is open, or when there is none. */
export function mayFixAgain(repos: IbAgainRepos, runId: number, day: ISODate, time: string): Promise<IbFixAgain>
export function dayStateOf(repos: IbAgainRepos, runId: number, day: ISODate, time: string): Promise<IbDayState>
export const closeFixedOf = (s: IbDayState): boolean => s.close && !s.cancelled || (s.cancelled && s.again !== 'yes')
// renderIbOrders' message gets a head: renderIbAgainHead(v: { replacesAt: string; voided: OutOrder[]; same: boolean; ... }, lang): string
```

The readers that change are the table in section 5 of the design; everybody else keeps reading the plain mark. Typecheck finds the callers of `dayStateOf`; the simulator passes its own time and never has a mark.

**Texts** (`ib-again-*`): `New orders for today, {ticker}, run {id}. They replace the list of {time}.` / `Cancel first, if they are still at the broker: {orders}.` / `If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today.` / `Nothing changed. Place again only what you cancelled.` (first, when `sameOrders`) / `The new list for today was not sent.` (`unsentAtFinal`).

- [ ] **Step 1: Write `ib-may-fix-again.test.ts`:** `no` for each missing condition of rule 1, one test each: no mark; cause `pause`; the event still open; the run paused; `16:00`, and `13:00` on `2027-11-26`; a mark with no event (voided before this change); a mark whose only event is four trading days away. `yes` with the event dated the trading day before the mark's day, and with an event that moved one day after the mark was written (`splitOn` `TODAY`, event `PREV`); `no` while one of two near events is open. `fill` for a booked fill of the day and for one in Pending; a fill of yesterday gives `yes`. With a mark and `no`, no fill is read.
- [ ] **Step 2: Write the story tests:**

```ts
it('N8: sent at 04:30, voided at 10:45, resumed at 11:00: one new list, and the passes after it add none', async () => {
  // the 2:1 split recorded at 10:45
  expect(await resumeRun(deps, run.id)).toEqual({ kind: 'resumed', today: { kind: 'sent', same: false } })
  expect(sent.at(-1)).toStartWith('New orders for today, TQQQ, run')
  expect(sent.at(-1)).toContain('They replace the list of 04:31.')
  expect((await repos.ibDayPlanRepo.full(run.id, TODAY)).map((p) => p.fixedAt)).toEqual([at('11:00'), at('11:00')])
  expect(await repos.ibDayPlanRepo.voidedParts(run.id, TODAY)).toHaveLength(2)
  expect(await repos.ibDayCancelRepo.get(run.id, TODAY)).toBeNull()
  const n = sent.length
  for (const h of ['12:00', '13:00', '14:00', '15:00']) await passAt(h)
  expect(sent).toHaveLength(n)
})
// not resumed: none; resumed at 16:05 and, on 2027-11-26, at 13:05: nothing, 'after-close'
// no price at the Resume: 'no-price'; the next pass sends it once; none at the last pass: one line, 'The new list for today was not sent.'
// "no split": the same orders, head "Nothing changed", fixedAt of now
// each of rows 18 to 26: its "Sent then"
it('a second list after a jump dated the trading day before', ...)   // the closes of PREV2 and PREV jump, found at 10:45: event PREV, mark on TODAY; "no split" at 11:00 -> one new list, the mark gone
it('a second list after the event moved', ...)                       // the jump of TODAY, then the record dated PREV: the event is PREV, splitOn still TODAY; Resume -> one new list
```

In `ib-second-list-more.test.ts`: `a change of the books after the second list is told again` (the old `books-changed` is gone); `no take-profit line of the old list is taken back`; `a second split the same day: voided and sent once more, voided 2`; `his own pause afterwards voids it and no list follows, also when a split comes after it`; `the evening and the settle read the new list only`; `candles before 11:00 do not fill the new take-profit`; `two resumes at once fix one list`.

In `ib-second-list-fills.test.ts`: an old take-profit of today, booked before the Resume, and waiting in Pending, each after figures and after "no split": `{ kind: 'fill', fills, voided, numerator, denominator }` with the new figures behind each voided order (none after "no split"); no later pass tries; `unsentAtFinal` says nothing; the next morning counts the fill. Booked after the new list went out: counted once, and it stands for the new take-profit.

- [ ] **Step 3: Write** `db-ib-second-list.test.ts` (the story of step 2 against the database, and two writers at once: one list), the log check (`the first list of the day reads as right, and as stale only when it was`), and the cycle day: `voided` holds one entry per voiding, newest first, with `fixedAt` and orders.
- [ ] **Step 4: Run them.** Expected: FAIL.
- [ ] **Step 5: Implement**, `dayStateOf` first. `fixDayLocked` passes `again` when its own `dayStateOf` says `yes`; the day's hold is lifted as after any fix. `log-check.ts` takes `IbParts.voidedDays`: a sent row of a day in it, written before `liveSince`, or any while `liveSince` is null, is checked as the send of a cancelled day.
- [ ] **Step 6: Run everything**, update the topic files, **commit** `feat: a new Infinite Buying list on the same day after a split he has checked`.
