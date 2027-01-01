# Split pause (piece 1a): hand A, Tasks 6 and 7

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of every task here. The two tasks share no file and run at once, beside Tasks 8, 9, 10 and 13.

---

### Task 6: The jump step, the recorder's step, the split calendar

**Waits for:** 4, 5. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/wire/split-jump.ts` (fill the stub), `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/http/routes/split-calendar.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `split-notice.ts` and `split-notice-holds.ts` beside it, `packages/telegram/src/splits.ts`, `packages/telegram/src/i18n-split-recorded.ts`
- Create: `apps/server/src/pipeline/split-recorded.ts`
- Test: `apps/server/test/split-jump-step.test.ts`, `split-jump-fixture.ts`, `split-recorded.test.ts`, `split-calendar-pause.test.ts`; existing `split-calendar-*`, `split-notice*`, `http-split-calendar*`, `packages/telegram/test/splits.test.ts`
- Repair: the cases that a hold of a run words (`split-notice-held.test.ts`, `split-notice-affected.test.ts`, `split-calendar-notice-held.test.ts`, `split-calendar-notice-gone.test.ts`). `split-notice-fixture.ts` is read by tests of other hands: add to it, change nothing. `ib-orders-split-button.test.ts` and `live-lang-wire.test.ts` read the notice too and must stay green unedited
- Docs: `shared/splits.md` ("The jump step", "After a record"), `shared/split-calendar.md`, `split-calendar-notice.md`, `split-notice.md`, `prices-and-closes.md` beside it

**Interfaces:**
- Consumes: `jumpOn`, `storeReference`, `openSplitEvents`, `coveredTickers`, `fetchCloseOutcome`, `sendToday`, `sendWaitingOrders(deps, ticker, also?, label?, only?)` and `noticePremarketFraction(env, ticker, runs, today)` as they are. Tasks 10 to 12 keep both signatures.
- Produces: real `testJumpNow` and `lookForJumps`, and

```ts
// apps/server/src/pipeline/split-recorded.ts; Task 14 puts them into onRecorded
/** In place of makeSplitHoldStart: openSplitEvents for the ticker. */
export function makeSplitPauseStart(deps: DayDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
/** Last in the chain: today's orders for the active MR and VR runs on the ticker that still wait. IB's are makeIbAfterSplit's. */
export function makeWaitingAfterSplit(deps: DayDeps, send?: typeof sendToday): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
```

- [ ] **Step 1: Write the tests of the jump step:**

```ts
it('N7: a ticker with only an MR run is looked at, and the run is paused', ...)      // the jump; lookForJumps(deps) -> event found 'jump'; lookForJumps(deps, undefined, tell): told once; a second look tells nothing
it('N7: the same with only a VR run in mid-cycle', ...)
it('a run with no shares is paused too, each strategy', ...)
it('two callers at once for one ticker make one finding', async () => {
  await Promise.all([lookForJumps(deps, ['TQQQ']), testJumpNow(pauseDeps, 'TQQQ')])
  expect(events).toHaveLength(1); expect(priceCalls).toBe(1)
})
it('two spellings of one ticker are looked at once', ...)                             // runs 'tqqq' and 'TQQQ'
it('the fetch is outside the turn: a recorder that calls testJumpNow for the same ticker ends', ...)   // persist hook of fetchLastClose calls it; the promise settles
it('no price of today: no pause, and the next look asks again', ...)
it('no last close: no pause, asked again', ...)
it('a split reported with the close is recorded and is no jump', ...)                 // found 'recorded', not 'jump'
it('a pending split of the ticker: nothing is stored, tested or asked', ...)
it('a stored price and close cost no request', ...)                                    // second look: 0 calls
it('only the day\'s first price counts', ...)                                          // stored 1_200_000n, later 604_000n offered: nothing
it('the fractional notice goes out when this call stored the price, and not when it found one stored', ...)   // 3 for 2 with an IB run
it('one ticker that fails does not stop the next', ...)
it('no live run on the ticker: nothing is asked', ...)
```

`tell` in these tests is a recorder of its calls: `tellSplitEvent` is a stub until Task 7. Task 14 repeats the first one with the real message.

- [ ] **Step 2: Write the tests of the recorder's step and the calendar.** For `makeWaitingAfterSplit` the test gives its own `send` and asserts for which runs it is called, since the real ones change in Tasks 8 and 9: `an active MR run that answered a pending split is sent when the record comes`, its rows of today being cancelled for `split`; `an active MR run with today's orders out is not`; `a VR run with orders_wait is, one without the mark is not`. (That the ladder goes out once and the mark goes is row 10 of Task 9, and Task 14 for the chain.) Also `a recorded split pauses each run and sends no orders by itself`; `a calendar read that lists a split of today pauses the runs`; `a read that drops the entry closes the event as gone and sends nothing until he resumes`; `a dismissal and a restore do the same through the route`; `the notice of a recorded split counts the paused runs of all three strategies and names no answer that is not open`. `goneBefore` listed active IB runs only; it lists active ones still, as a paused one now waits for his Resume: test `a paused IB run is not sent by a dropped entry`.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** The turn is a promise chain per `normTicker`, covering store, test, events; messages and `fetchCloseOutcome` are outside. `testJumpNow` calls `openSplitEvents(deps, ticker)` inside the turn, and that tells inside it too: pass `openSplitEvents` a `tell` that collects, and call the `tell` of your own caller (default `tellSplitEvent`) after the turn. `lookForJumps` takes `coveredTickers` of active and paused runs. Neither rejects. In the calendar, `openSplitEvents(pauseDepsOf(deps))` follows each read, and `openSplitEvents(httpPauseDeps(deps), ticker)` a dismissal or restore, before the waiting orders go.
- [ ] **Step 5:** In `split-notice.ts` and `split-notice-holds.ts` replace `loadSplitHold` by `openSplitFor`. The notice says per run what he can do: answered, paused and waiting for an answer, paused and waiting for Resume; for an answer with another ratio than an amended record, that the two differ (row 7, row 15).
- [ ] **Step 6: Run everything**, update the topic files, **commit** `feat: a price jump is looked for on every ticker with a run`.

---

### Task 7: Messages, questions, buttons, the daily line, `/status`

**Waits for:** 4, 5. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/wire/split-tell.ts` (fill the stub), `split-hold-actions.ts`, `split-hold-text.ts`, `split-hold-status.ts` and `capture-status.ts` beside it, `apps/server/src/pipeline/split-hold-step.ts` (`sendPauseLines` only), `apps/server/src/http/routes/run-splits.ts`, `scripts/e2e-split-holds-mr-ratio.ts` (its import of `splitHoldStatusLines`), `packages/telegram/src/bot.ts` (the keyboards), and beside it `split-holds.ts`, `i18n-split-holds.ts`, `split-pause.ts`, `i18n-split-pause.ts`
- Test: `apps/server/test/split-tell.test.ts`, `split-tell-rows.test.ts`, `split-tell-fixture.ts`, `split-pause-lines.test.ts`, `split-hold-actions-resume.test.ts`, `split-hold-status.test.ts`, `http-run-splits.test.ts`, `packages/telegram/test/split-pause.test.ts`
- Repair, all in `apps/server/test/` unless a path is given: `wire-capture-status.test.ts` (the two cases "a run held for a split": the line is `splitPauseLine`'s), `live-lang-wire.test.ts` (`makeSplitHoldActions`: the reply to an old button), `split-hold-actions.test.ts`, `split-hold-unread-telegram.test.ts` (the presses and their refusals), `split-hold-status.test.ts` (the new function), `http-run-splits-seeded.test.ts`, `packages/telegram/test/split-holds.test.ts` (the case of the status line goes)
- Docs: `shared/run-split-holds.md` ("The question"), `run-split-holds-answer.md`, `run-split-holds-jobs.md`, `notices.md` beside it

**Interfaces:**
- Consumes: `ordersOutOf`, `scaleOrders`, `splitView`, `splitEventRepo.setTold/setAsked/claimPauseLine/restorePauseLine`, `resumeRun`, `confirmNoSplit`, `countSplit`, `cancelUntold`, `claimCancelLocked`, `takeSendTurn`, `broadcastNotice`.
- Produces: real `tellSplitEvent`, `sendPauseLines`, `renderTodayAnswer`; `openSplitStatusLines(repos: SplitPauseRepos, today: ISODate, lang: Lang): Promise<string[]>` in `split-hold-status.ts` in place of `splitHoldStatusLines`; the three routes of `/api/runs/:id/split*` as in "The wire". `SplitHoldActionDeps` gets `splitHooks?: SplitHooks` and `now?`; `afterSplitAnswer` stays as an optional field until Task 14 and is called only when `splitHooks` is absent.

**Texts** (English; each key has its `ko` beside it). Ratio, day, name and orders are parameters.

| Key | Text |
| --- | --- |
| `split-pause-head` | `{ticker} split {ratio} on {day}. Run {id} "{name}" is paused.` |
| `split-pause-head-jump` | `A price check compared {ticker} {before} (close of {beforeOn}) with {after} ({afterOn}). That fits a split of {ratio}. It can also be a real fall. Look at your share count at the broker. Run {id} "{name}" is paused.` |
| `split-pause-head-missing` | `The last closes of {ticker} ({days}) are missing. That happens around a split. Run {id} "{name}" is paused.` |
| `split-pause-head-amended` | `The split of {ticker} on {day} is {ratio} now, not {was}. Run {id} "{name}" is paused.` |
| `split-pause-stays` | `You had paused this run yourself. It stays paused until you resume it.` |
| `split-pause-cancel` | `Cancel at the broker, if they are still there: {orders}.` |
| `split-pause-filled` | `If one of them has filled already, book that fill first.` |
| `split-pause-late-limit` | `Your sell limit {order} can be live until 19:50. If it fills, book the fill first.` |
| `split-pause-ask` | `You held {before} shares. How many do you hold now? Other numbers: on the run page.` |
| `split-pause-ask-no-ratio` | `If it was a split, enter the ratio and your share count on the run page. If not, press No split.` |
| `split-pause-ask-no-shares` | `The run holds no shares. Enter the ratio on the run page, or press No split.` |
| `split-pause-no-shares` | `The run held no shares, so there is nothing to answer. Resume it when you want it to go on.` |
| `split-pause-ib-recorded` | `The run counts {shares} shares now. Compare with the broker, then resume.` |
| `split-pause-ib-enter` | `Enter the split, or answer "no split", on the run page.` |
| `split-pause-fills` | `{count} fills are dated on or after the split: {days}. If it was a split: delete them on the run page, answer, then book them again. "No split" works at once.` |
| `split-pause-after-none` | `The provider now records {ticker} {ratio} on {day}. Your "no split" still stands: the run counts {shares} shares.` |
| `split-pause-gone` | `The expected split of {ticker} is gone. Resume the run.` |
| `split-pause-now-recorded` | `The split of {ticker} is recorded. Check the count and resume.` |
| `split-pause-removed-ib` | `The split of {day} that you entered on another run was removed. This run counted it: {before} shares. It counts {shares} shares now. Check the count.` |
| `split-pause-removed-answered` | `The split of {day} that you entered on another run was removed. This run counted it. Your answer of {shares} shares stands. If it is right, resume. If not, take the answer back on the run page.` |
| `split-pause-line-*` | `Run {id} "{name}" is paused since {since}: {what}.` with `{what}` by state: `{ticker} split {ratio}. Answer on the run page how many shares you hold` (`-ask`); `the split is recorded: check the count and resume` (`-recorded`); `the expected split is gone: resume` (`-gone`); `the split you entered was removed: check the count and resume` (`-removed`); `{ticker} moved like a split. Answer on the run page` (`-jump`); `the last closes of {ticker} are missing. Enter the split, or answer "no split", on the run page` (`-missing`); `answered. Resume it when you want it to go on` (`-answered`) |
| `split-pause-refused` | `{ticker} split on {day} is not answered. Answer it on the run page first.` |
| `split-pause-resumed`, `-active`, `-closed` | `Run {id} goes on.`, `Run {id} is running already.`, `Run {id} is closed.` |
| `split-pause-counted` | `The run counts {shares} shares now. Check the count, then resume.` |
| `split-pause-count-refused` | `The cycle has ended since, so the "no split" cannot be removed. Enter today's shares and average by hand on the run page.` |
| `split-pause-answer-stays` | `The answer stays, because the run has used it since. Resume goes on with it.` |
| Buttons `split-pause-btn-*` | `Resume`, `No split`, `{shares} shares`, `Count the split`, `No split, I am sure` |
| `today-same` | `Nothing changed. Place again only what you cancelled.` |
| `today-after-close`, `-not-trading` | `Too late for today's orders: the market has closed. The next orders come tomorrow morning.`, `The market is closed today. The next orders come on the next trading morning.` |
| `today-before-morning` | `Today's orders come with the 07:30 message.` |
| `today-no-price`, `-no-close` | `There is no price of today yet. The orders follow when there is one.`, `There is no last close yet. The orders follow when there is one.` |
| `today-prices-pending` | `Answered. The orders follow when the prices of {ticker} are corrected.` |
| `today-deleted-fills` | `You deleted fills to answer. Book them again. The next orders come tomorrow morning.` |
| `today-own-pause` | `You paused this run today after its orders went out. The next orders come tomorrow morning.` |
| `today-already-out`, `-nothing-due`, `-step-due` | `Today's orders are out already.`, `There are no orders for today.`, `The next cycle step comes with the next morning message.` |
| `today-failed` | `The run goes on, but today's orders could not be sent. See the run page.` |
| `today-fill` | `You have a fill of today: {fills}. The books count it from tomorrow, so the app makes no new list today. Voided, at the old prices: {voided}. The split is {ratio}: {new}. Place by hand what you still want today. The next orders come tomorrow morning.` Without a ratio the sentence "The split is ..." is left out; with nothing voided, both |

`inactive` and `off` have no text of their own: the reply is the first line only. Where the run page is named the message links to it, as the messages of today do.

- [ ] **Step 1: Write the row tests** in `split-tell-rows.test.ts`: one test per row of part A, `row 1` to `row 26`, that seeds the run and its event with `splitEventRepo.open` and asserts the whole text and the `callback_data` of each button. Examples:

```ts
it('row 1: MR, recorded', async () => {
  // 30 shares; voided BUY LOC 14 @ 61.20 and SELL LOC 30 @ 66.00; the 2:1 split
  await tellSplitEvent(deps, run, event, 'pause', null)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.text).toBe([
    'TQQQ split 2 for 1 on 2027-02-10. Run 12 "TQQQ base" is paused.',
    'Cancel at the broker, if they are still there: BUY LOC 14 @ 61.20, SELL LOC 30 @ 66.00.',
    'If one of them has filled already, book that fill first.',
    'You held 30 shares. How many do you hold now? Other numbers: on the run page.'].join('\n'))
  expect(buttons(sent[0]!)).toEqual(['sp:c:12:2027-02-10:0', 'sp:n:12:2027-02-10'])
  expect(event12()).toMatchObject({ toldAt: NOW, askedAt: NOW })
})
// row 4: both prices, button [No split] only; row 6: 'gone' [Resume], and removed after an answer [Resume]; row 8: [60 shares] [No split] under split-pause-after-none
// rows 9 to 16: the open rungs; row 17: [Resume]; rows 18 to 21: no button; row 21: split-pause-head-missing with the two days, the list, split-pause-ib-enter;
// row 25 (and rows 7 and 15 while open): tellSplitEvent(..., { numerator: 2, denominator: 1 }) -> 'The split of TQQQ on 2027-02-10 is 3 for 1 now, not 2 for 1.'; without the old ratio split-pause-head;
// row 24: removed on another run, 60 then 30; row 26: [Count the split] [No split, I am sure]
```

Then parts B and C as far as the message changes, each for a recorded split and a jump: rows 27, 29, 33 no cancel line; rows 28, 31, 32 rungs or nothing; row 34 the late limit line, and not when its fill is booked; rows 36 to 38 `split-pause-stays`, 38 with no list; rows 42 to 44. And `fills on the split's day add the steps, and "No split" stays`. Write the days inside sentences in the form the neighbouring messages use; if that differs from the design's "9 Feb", the neighbours win and the tests state it.

- [ ] **Step 2: Write the tests of telling** in `split-tell.test.ts`, for each strategy: `N5: a send that reaches no chat leaves told_at null, and the next openSplitEvents sends it again`; `with no chat allowed the message is recorded and counts as told`; `two callers at once send one message`; `a jump told first and a ratio later: the question alone`; `an open question with a new ratio is sent again with figures`; `IB: the message writes the delivery of the cancelled row, and cancelAgain sends nothing after it`; `IB: a failed one is repeated once, not twice, by the pass` (claim through `claimCancelLocked`); `a closed run with an open event is silent`; `gone and recorded are sent once and have no repeat`.
- [ ] **Step 3: Write the tests of the daily line** in `split-pause-lines.test.ts`: `one line for each run with the cause split, open or closed event, each strategy`; `a run he paused with an open question gets one, without one none`; each `{what}` by state, `missing` too (N6: it names the press); `07:29 none, 07:30 one`; `Saturday and Sunday none, a market holiday on a Monday one` (`2027-02-15`); `twice on one day: one`; `a line that was not recorded puts the old day back, and the next call sends it`; `a run that fails does not stop the next`; `since is the New York day of the pause`.
- [ ] **Step 4: Write the tests of the buttons:** Resume resumes and the reply ends with today's answer; refused with `split-pause-refused`; pressed twice; a closed run; `an old confirm button stores nothing and names the question that is open`; Count the split, allowed and refused; No split, I am sure; the two old buttons answer, resume and say what was sent; a chat that is not allowed changes nothing.
- [ ] **Step 5: Write the route tests:** the three answers of "The wire"; `sharesAfter: 0` is taken; `split-fills-after` has `fillsAfter`; `split-answer-used` on the take-back is 409 and the answer stays; the take-back answers `{ shares: 30 }`.
- [ ] **Step 6: Run them.** Expected: FAIL.
- [ ] **Step 7: Implement.** `tellSplitEvent` is serialized per run (the chain that `askSplitHold` has) and reads the event again first. For IB with a `cancelled` row it sends inside that row's turn and writes its delivery, as `sendHoldMessage` does today. A head with `ratioWas` is `split-pause-head-amended`; both languages in the same commit. `/status` and `/orders` start with `openSplitStatusLines`, for runs of all three strategies, paused by him too; Task 9 and Task 10 drop their own lines of it. `renderSplitHoldStatusLine` and its key lose their caller here and go. `askSplitHold` loses no caller yet: `holdStep` keeps it until Task 14.
- [ ] **Step 8: Run everything**, update the topic files, **commit** `feat: one message per paused run, one line a day, and a button to resume`.
