# Split pause (piece 1a): hand C, Task 9

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of this task.

---

### Task 9: Value Rebalancing

**Waits for:** 4, 5. Runs beside 6, 7, 8, 10, 13. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/pipeline/vr-day.ts`, `vr-day-wait.ts`, `vr-day-notices.ts` and `vr-send-today.ts` beside it, `apps/server/src/domain/vr/runs.ts` and what else of that folder reads a hold (`booking.ts`, `pending-support.ts`: their type import only, if needed), `apps/server/src/wire/vr-status.ts`, `apps/server/src/http/routes/vr.ts`, `packages/telegram/src/vr.ts`, `packages/telegram/src/i18n-vr.ts`
- Test: `apps/server/test/vr-split-rows.test.ts`, `vr-split-state-rows.test.ts`, `vr-split-fixture.ts`, `vr-split-lock.test.ts`, `vr-send-today.test.ts`, `wire-vr-close-orders.test.ts`; existing `vr-*`, `http-vr*`, `wire-vr-*`
- Repair: `vr-send-today.test.ts` and `http-vr-split-badge.test.ts` (both made by Task 5 from older files and yours from here on: the case that "no split" sends nothing turns round, the badge becomes `OpenSplitDto`), `vr-day-split-hold.test.ts` (a held run is now a paused one: no question, no held line), `vr-day-notices.test.ts` (its cases of `vr-split-held`; the kind itself stays in the types until Task 14), `wire-vr-status.test.ts` (the three cases of a held run in `/orders`), `packages/telegram/test/vr.test.ts`. `split-hold-jobs-fixture.ts` is frozen
- Docs: `docs/agentic_dev/strategies/vr/states.md`, `method.md`, `telegram.md`, `api.md` beside it (not `web*.md`). Name no function there that "What goes" gives to Task 14

**Interfaces:**
- Consumes: `openSplitFor`, `openSplitDto`, `openSplitEvents`, `resumeRun`, `httpPauseDeps`, `stopForFills`, `ordersOutOf`, `scaleOrders`, `splitEventRepo.setOrdersWait`, `outsideMorningWindow`, `announceClosedRun`, `closeThrough`.
- Produces: the real `sendVrToday`; `processVrRuns(deps, today)` keeps its signature and, in mid-cycle, sends the ladder of a run with `orders_wait`; the message renderer of the cycle gets an optional `same?: boolean`; VR's part of "The wire". `vrStatusBlocks` and `vrOrdersBlocks` keep their signatures.

**What `sendVrToday` does, in this order** (section 5, rows 30 to 32):

1. Not active, or `openSplitFor` still open: `inactive`. No cycle: `nothing-due`.
2. A cycle step is due: inside the morning window the morning's step runs (`processVrRun`): `sent` when it completed. Outside it: `step-due`.
3. `stopForFills`, unless the last answer is "no split": set `orders_wait` on the event, answer `fill` or `deleted-fills`.
4. A pending split of the ticker, or no close: set `orders_wait`, answer `prices-pending` or `no-close`.
5. Else the cycle's message again, before 07:30 and after the close too, with `same: true` after "no split", and `orders_wait` cleared. The early return of today after "no split" goes.

The 07:30 job sends the ladder for an active run in mid-cycle whose newest event has `orders_wait`, on the first trading day after the event was closed, or the same day for `prices-pending`; then clears the mark. `setOrdersWait` is written after the message was recorded, so a failed send is tried again.

**The jump in these tests.** `lookForJumps` is a stub until Task 6, and nothing here calls it. The fixture puts the jump into the store itself: the close of `PREV` and the price of today. `openSplitEvents` then finds it.

- [ ] **Step 1: Write the row tests** in `vr-split-rows.test.ts`. The fixture is a run in mid-cycle with 100 shares and a ladder of two open rungs each way. Each test calls `openSplitEvents`, does what the row says, then `sendVrToday`:

```ts
it('row 9: recorded', async () => {
  await openSplitEvents(pauseDeps, 'TQQQ')
  expect(run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  expect(event()).toMatchObject({ found: 'recorded', voidedIds: [], ordersWait: false })
  await answerSplit(repos, ref, confirm(200), TODAY, NOW)
  expect(await sendVrToday(deps, run().id)).toEqual({ kind: 'sent', same: false })
  expect(sent.at(-1)).toContain('200')                       // the books of the message count 200 shares
})
// row 9 with a due step: the roll runs and sends; row 10: pending -> 'prices-pending', orders_wait; the record comes -> 'sent', mark cleared
// row 11: due with and without a ratio; row 12: the jump; row 13: source 'owner'; row 14: gone, removed, and the take-back; row 15: amended, open and answered
// row 16: a record after "no split": figures and "no split"; with a cycle opened in between: shares and lots scale, V, band and Pool stay
// row 30: 06:00 -> the ladder at once, a due step -> 'step-due'; row 31: 16:05 -> the ladder; a due step waits; row 32: a Saturday -> the same
it('after the close a fill of the split\'s day is refused until he answers, then it books', async () => {
  // 16:30, the 2:1 split; one rung of the ladder filled today, booked through POST /api/vr/runs/:id/fills
  expect((await bookFill()).status).toBe(409)                 // 'split-held'; no fill row
  await answerSplit(repos, ref, confirm(200), TODAY, NOW)
  expect((await bookFill()).status).toBe(201)
})                                                            // for the recorded split and for the jump
```

- [ ] **Step 2: Write the state rows** for the recorded split and the jump: row 37 (he had paused), row 40 (a cause other than `split`, cast in the fake), 42 and 43 for a VR run with no shares; the next ladder is in the new terms.
- [ ] **Step 3: Write `vr-split-lock.test.ts`:** `N4: the pause write fails: processVrRuns neither rolls nor sends`; `a split recorded inside the close fetch stops the step under the lock`; `an unanswered split holds the wait for late reads as before` (`dueToStep`).
- [ ] **Step 4: Write `vr-send-today.test.ts`:** N8: `nothing before his resume, one ladder after it, none by the passes after`; `a record after a ladder went out sends no second one`; `a fill of today: no ladder, orders_wait, the next morning sends it once in mid-cycle`; `a fill waiting in Pending does the same`; `after "no split" a fill stops nothing and the message begins with the "nothing changed" line`; `figures after deleted fills: nothing that day, also at 07:30 of that day; the next trading morning the ladder, once`; `a failed send keeps orders_wait`; `no close: orders_wait, and the next job sends`.
- [ ] **Step 5: Write the tests of route, lists and close:** `PATCH active` through `resumeRun` with the two answers of "The wire"; list and detail have `splitHold` and `pauseCause`; `vrOrdersBlocks` and `vrStatusBlocks` give no ladder and no split line for a run with an open event (Task 7's `openSplitStatusLines` writes the line for all strategies); `closing a run with open rungs sends the close notice with their count, and none without rungs`, in `wire-vr-close-orders.test.ts`, text as MR's (`run-closed-orders-cancelled`).
- [ ] **Step 6: Run them.** Expected: FAIL.
- [ ] **Step 7: Implement.** Delete `SplitHeld`, the split case of `heldText`, `holdOf`, and the calls of `holdStep`, `holdStepOfPaused` and `sendHeldLine`. The day notice kind `vr-split-held` stays: `sendHeldLine` still writes it, and its type is in two frozen files; Task 14 deletes it. `decide` asks `openSplitFor`. The line "nothing changed" is `vr-again-same`. The count for the close notice is `ordersOutOf(...).length`, read before the status is written.
- [ ] **Step 8: Run everything**, update the topic files, **commit** `feat: a split pauses a Value Rebalancing run until he answers or resumes`.
