# Split pause (piece 1a): hand B, Task 8

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of this task.

---

### Task 8: Mean reversion

**Waits for:** 4, 5. Runs beside 6, 7, 9, 10, 13. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/pipeline/day.ts`, `mr-day-plan.ts` and `mr-send-today.ts` beside it, `apps/server/src/http/routes/mr-runs.ts`, `mr-runs-status.ts` beside it, `packages/telegram/src/digest.ts`, `i18n-digest.ts` and `i18n-mr.ts` beside it
- Test: `apps/server/test/mr-split-rows.test.ts`, `mr-split-state-rows.test.ts`, `mr-split-fixture.ts`, `mr-split-lock.test.ts`, `mr-send-today.test.ts`, `day-pause-lines.test.ts`; existing `day*`, `mr-*`, `http-mr*`, `wire-mr-*`
- Repair: `mr-send-today.test.ts` and `http-mr-split-badge.test.ts` (both made by Task 5 from older files and yours from here on: the cases that plan over open rows or read the branch `unchanged` go, the badge becomes `OpenSplitDto`), `day-split-hold.test.ts` (a held run is now a paused one: no question, no digest line, planned only after the answer), `packages/telegram/test/digest.test.ts`. `split-hold-jobs-fixture.ts` is frozen
- Docs: `docs/agentic_dev/strategies/mr/states.md`, `engine-morning.md`, `telegram.md`, `api.md` beside it (not `web*.md`). Name no function there that "What goes" gives to Task 14 (`holdStep`, `holdStepOfPaused`, `sendHeldLine`, `withSplitHold`)

**Interfaces:**
- Consumes: `lookForJumps`, `openSplitEvents`, `sendPauseLines`, `openSplitFor`, `openSplitDto`, `resumeRun`, `httpPauseDeps`, `stopForFills`, `ordersOutOf`, `scaleOrders`, `outsideMorningWindow`, `closeThrough`, `answerSplit`.
- Produces: the real `sendMrToday`; `renderDigest` gets an optional last argument `same?: boolean`; MR's part of "The wire". `runMorningPipeline` keeps its results and gets a last parameter:

```ts
// apps/server/src/pipeline/day.ts
export interface MorningSteps { lookForJumps: typeof lookForJumps; openSplitEvents: typeof openSplitEvents; sendPauseLines: typeof sendPauseLines }
export async function runMorningPipeline(deps: DayDeps, steps?: MorningSteps): Promise<MorningResult>   // default: the real three
```

**What `sendMrToday` does, in this order** (section 5):

1. Unknown, closed or paused run: `inactive`. Outside the window: `outsideMorningWindow`'s word.
2. The event closed last, near today: closed by an answer "no split" (the answer row near its day has the kind `none`), with `voidedIds` of today that are still cancelled for `split`: under the run lock these rows become `open` again with no reason (`orderRepo.setStatus(id, 'open', null)`; left out, the old reason would stay), and the digest of the day goes out with `same: true`. No price is needed, and no fill stops it. The answer may be of earlier today and the Resume of now.
3. A row of today that is not cancelled for `split`: `already-out`.
4. `stopForFills`, unless the answer was "no split": `{ kind: 'fill', ... }` with the voided rows through `scaleOrders`, or `deleted-fills`.
5. A pending split of the ticker: `prices-pending`. No checked close: `no-close`.
6. Under the lock `openSplitFor` once more: open means `inactive`. Then plan and send as `planMrToday` does, its branch `unchanged` removed.

**The jump in these tests.** `lookForJumps` is a stub until Task 6. So the fixture puts the jump into the store itself: the close of `PREV` with the price history's fake and the price of today with `ibRefPriceRepo`'s. `openSplitEvents` then finds it. No test here expects `lookForJumps` to fetch or store anything.

- [ ] **Step 1: Write the row tests** in `mr-split-rows.test.ts`. Each seeds a run with 30 shares, `BUY LOC 14 @ 61.20` and `SELL LOC 30 @ 66.00` open today, calls `openSplitEvents`, does what the row's "He does" says with the real functions, then `sendMrToday`, and asserts *Written*, *Voided*, *Resumes*, *Sent then*:

```ts
it('row 1: recorded', async () => {
  await openSplitEvents(pauseDeps, 'TQQQ')
  expect(run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  expect(orders().map((o) => o.status)).toEqual(['cancelled', 'cancelled'])
  await answerSplit(repos, ref, confirm(60), TODAY, NOW)
  expect(run()).toMatchObject({ status: 'active', pauseCause: null })
  expect(await sendMrToday(deps, run().id)).toEqual({ kind: 'sent', same: false })
  expect(openSells().map((o) => [o.shares, o.price])).toEqual([[60, 330_000n]])      // 30 @ 66.00 in the new terms
})
// "no split": the rows come back with cancelReason null, not 'split'
// row 2: pending, answered with figures -> 'prices-pending'; the record comes, sendMrToday -> 'sent'. With "no split" -> 'sent', same true, the two old rows open again
// row 3: due, with and without a ratio; row 4: the jump, edited 2:1 and "no split"; row 5: source 'owner'
// row 6: not answered -> event gone, Resume, plan; answered -> removed, the two rows voided, Resume -> plan; take the answer back, then resume -> plan from 30 shares
// row 7: open event: new ratio, asked again; answered: nothing changes
// row 8: "no split", then the record -> paused once; figures -> plan; "no split" -> old rows again; the same record a second time -> nothing
// row 27: 06:00 -> nothing voided, 'before-morning', the 07:30 job plans; row 28: 16:05 -> rows stay open, 'after-close'; row 29: a Saturday and a holiday -> 'not-trading'
it('after the close a fill of the split\'s day is refused until he answers, then books on its open row', ...)
```

The fixture is one held bucket of 30 shares whose target sell is exactly 66.00, so its new one is exactly 33.00.
- [ ] **Step 2: Write the state rows**, each for the recorded split and for the jump: row 36 (he had paused: status and cause stay, `was` `paused`; Resume refused before the answer; the answer does not wake it; Resume after it plans), row 39 (a cause other than `split`, cast in the fake: stays through event and answer), row 42 (no shares, ratio known: answered by itself, still paused, Resume plans), row 43 (no shares, the jump: asked; ratio with 0 shares, and "no split"; the next plan buys at the price of the new terms).
- [ ] **Step 3: Write `mr-split-lock.test.ts`:** `N4: the pause write fails, for a recorded split and for the jump: the 07:30 job and sendMrToday plan nothing`; `a split recorded inside the close fetch of the plan stops the plan under the lock`; `a split recorded between the two reads pauses on the next call`.
- [ ] **Step 4: Write `mr-send-today.test.ts`:** N8: `passes and jobs before his resume send nothing, his resume sends one list, a second resume answers already-out`; `a fill of today stops the list, with fills, voided orders and 28 @ 30.60`; `a fill waiting in Pending does too`; `after "no split" a fill of yesterday and one of today stop nothing, and the rows are back once`; `"no split" with his Resume later the same day opens the rows then`; `"no split" with no plan yet today plans it`; `figures after he deleted fills: deleted-fills, also from the 07:30 job of that day; the next morning plans`; `no checked close: no-close`.
- [ ] **Step 5: Write the tests of the job** in `day-pause-lines.test.ts` and `day.test.ts`. The first four give `steps` that only record their calls: `the job looks for jumps, opens events, then plans` (order of calls, the plan seen by its first insert); `an outside calendar that says closed: no look, and the lines are still asked for`; `a market holiday: the same`; `a data error: the same` (`sendPauseLines` called once in each). That the lines arrive is Task 7's test, and that a trigger pressed twice sends one is Task 14's. With the default steps: `a run paused by the split gets no old held line`; `deleted fills: the job plans nothing for the run and says why`; `a run that is active with an open event is paused and not planned`.
- [ ] **Step 6: Write the route tests:** `PATCH ... active` answers `{ ok: true, today }`, 409 `split-unanswered` with the split, and goes through `resumeRun`; bulk active: `updated` counts the resumed, `refused` names the others, which stay paused; bulk and single pause and close as today; list and detail have `splitHold` (`OpenSplitDto`) and `pauseCause`.
- [ ] **Step 7: Run them.** Expected: FAIL.
- [ ] **Step 8: Implement.** In `day.ts`, after the outside calendar's word: `await steps.lookForJumps(deps)`, `await steps.openSplitEvents(pauseDepsOf(deps))`, list runs, plan the active ones; the `finally` calls `steps.sendPauseLines(deps)` beside what is there. Delete `held`, the calls of `holdStep` and `holdStepOfPaused` and the second `loadSplitHold`; `planRun` asks `openSplitFor` under the lock and `stopForFills` for `deleted-fills`. Keep `day.ts` under 300 lines. The digest's first line with `same` is the catalog key `digest-again-same`, "Nothing changed. Place again only what you cancelled."
- [ ] **Step 9: Run everything**, update the topic files, **commit** `feat: a split pauses a mean reversion run until he answers or resumes`.
