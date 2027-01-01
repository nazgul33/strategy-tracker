# Split pause (piece 1a): the first hand, Tasks 1 to 5

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of every task here. Tasks 1 and 2 run at once, then 3, then 4 and 5 at once.

---

### Task 1: Event table, pause columns, voided parts, repositories, fakes

**Waits for:** nothing. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/db/schema.ts` (`strategyRuns`), `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/db/schema-ib.ts` (`ibDayPlans`), `apps/server/db/migrations/` (generated), `apps/server/src/domain/run-split-types.ts`, `apps/server/src/domain/repo-types.ts`, `apps/server/src/domain/vr/repo-types.ts`, `apps/server/src/domain/ib/repo-types-plan.ts`, `apps/server/src/db/repos-run-splits.ts`, `apps/server/src/db/repos-mr-runs.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/db/repos-ib-plan.ts`, the VR run repository and `apps/server/src/db/repos.ts` (with `orderRepo.setStatus`), `apps/server/src/sim/ib-sim-parts.ts` (it builds an `IbRunRow`: `pauseCause: null`), `apps/server/src/http/app.ts` (`HttpRepoSurface` only)
- Create: `apps/server/src/db/repos-split-events.ts`, `apps/server/test/split-pause-fakes.ts`
- Modify fakes: `apps/server/test/run-split-fakes.ts`, `ib-fakes.ts`, `ib-fakes-plan.ts`, `vr-fakes.ts`, `http-fakes.ts`, `http-fakes-books.ts`, `day-fakes.ts`, `booking-fakes.ts`, `wire-capture-fakes.ts`, `repo-surface-types.ts`, and every fixture that builds a `RunRow`, `VrRunRow` or `IbRunRow` literal (typecheck finds them)
- Test: `apps/server/test/db-split-events.test.ts`, `split-events-repo-cases.ts` (run against the real and the fake repository, as `ib-day-plan-repo-cases.ts` is), `split-events-repo-fake.test.ts`, `db-split-events-migration.test.ts`, `migration-sql.test.ts`, `ib-day-plan-repo-cases.ts`, `db-price-orders-fills.test.ts` (the reason)
- Docs: create `docs/agentic_dev/shared/split-pause.md` with its header and the sections "What is stored", "The pause cause"; its row in `docs/agentic_dev/shared/README.md` (8,006 of 8,192 bytes: shorten a neighbour's row if needed); `docs/agentic_dev/shared/migrations.md`; `docs/agentic_dev/strategies/ib/day-plan.md` (the number `voided`)

**Interfaces:**
- Consumes: nothing.
- Produces: everything under "Stored (Task 1)" in the index. Until Task 3 the field `seen` has the type `SplitSeen`, a copy of `JumpSeen` in `run-split-types.ts` (Task 2 writes `JumpSeen` at the same time); Task 3 removes the copy. The fake is `makeSplitEventFake(deps: { statusOf, setRun, orderRepo?, ibHolds? })` in `split-pause-fakes.ts` and answers `{ events: SplitEventRow[]; splitEventRepo; failOpen(runId: number | null): void }`; `failOpen` makes the next `open` or `put` for that run throw with nothing written. Every surface fake exposes it as `splitEvents`.
- Also joins `RepoSurface`, and so the booking and capture surfaces and `inTransaction`: `priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'>`, `priceHistoryRepo.listForTicker`, `ibRefPriceRepo: Pick<IbRefPriceRepo, 'get'>`, `ibCorrectionRepo` and `ibCycleRepo` (reads only). `openSplitFor` reads them on every surface.

- [ ] **Step 1: Write the repository cases**, each run against the fake and the database:

```ts
it('opens an event and pauses an active run with the cause split, in one write', async () => {
  const e = await repo.open(w({ found: 'recorded', numerator: 2, denominator: 1, at: 1000 }))
  expect(e).toMatchObject({ found: 'recorded', was: 'active', openedAt: 1000, toldAt: null, closedAt: null, voidedIds: [] })
  expect(await runRow(runId)).toMatchObject({ status: 'paused', pauseCause: 'split' })
})
it('leaves the status and the cause of a run he paused himself', ...)            // was: 'paused' -> { status: 'paused', pauseCause: null }
it('cancels the open MR rows of the day and keeps their ids', ...)               // two open rows, one filled: voidedIds are the two; cancelReason 'split'
it('an open event found again changes found, ratio and seen only', ...)          // openedAt, toldAt, voidedIds as before
it('a ratio where there was none asks again', ...)                                // setAsked(2000); open with 2:1 -> askedAt null; open with 2:1 again -> askedAt stays
it('moves an open event to another day', ...)                                     // movesFrom: one row, the new day
it('a closed event opens again with nothing told, asked or voided', ...)
it('close activates a run the split paused and no other', ...)                    // cause null: stays paused, and the event is closed
it('close ends the open IB holds on the given day', ...)
it('close on a closed event changes who closed it', ...)                          // 'answered' -> 'gone'
it('a status he sets clears the cause', ...)                                      // updateStatus, updateStatusMany, for MR, VR and IB
it('the line of a day is claimed once, and can be put back', async () => {
  expect(await repo.claimPauseLine(runId, '2027-02-11')).toEqual({ claimed: true, before: null })
  expect(await repo.claimPauseLine(runId, '2027-02-11')).toEqual({ claimed: false, before: '2027-02-11' })
  await repo.restorePauseLine(runId, '2027-02-11', null)
  expect((await repo.claimPauseLine(runId, '2027-02-11')).claimed).toBe(true)
})
it('put stores an open event of a paused run and its cause, and nothing else', async () => {     // IB run paused, cause null, an open 'split-suspected' hold, a mark
  expect(await repo.put(row({ found: 'jump', was: 'active', toldAt: 1000 }), 'split')).toBe(true)
  expect(await runRow(runId)).toMatchObject({ status: 'paused', pauseCause: 'split' })          // hold and mark as before
  expect(await repo.put(row({ found: 'jump', was: 'active', toldAt: 2000 }), 'split')).toBe(false)
  expect((await repo.listForRun(runId))[0]).toMatchObject({ toldAt: 1000 })
})
it('put stores a closed event of an active run, which stays active with no cause', ...)   // closedAt, closedBy 'answered'; listOpen is empty
it('put with a cause leaves a run that is active alone', ...)                             // row stored, cause null
it('a failing put leaves neither the row nor the cause', ...)                             // database only
it('two claims at once: one wins', ...)                                           // database only
it('an answer, the closed event and the active run are one write', ...)           // insert with closes, the event write failing: no answer row
it('an answer that replaces another keeps one row of the day', ...)               // replaces
```

For `orderRepo.setStatus`, against the fakes and the database: an omitted reason leaves the stored one (the case of today), `null` clears it, a text replaces it.

And for the plan repository: `a cancel with an event writes the mark, the cancelled row, the day hold, the run hold, the pause and the event, or nothing`; `fix with again numbers the old parts, drops the mark and the notices books-changed and take-profit, and inserts the new parts and the morning row` (assert: `full` answers the new parts only, `voidedParts` the old ones with `voided` 1 and their `fixedAt`, `ibDayCancelRepo.get` null); `a second again makes voided 2`; `fix with again and no mark writes nothing and answers null`; `listFrom, forDates, full, unplanned and the backfill see live parts only`; `voidedDays names the day and the newest live fixedAt, null while no part is live`.

- [ ] **Step 2: Run them** with `bun test apps/server/test/split-events-repo-fake.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Write schema, types and repositories.** `writeEventWith(tx: DbOrTx, w: SplitEventWrite): Promise<SplitEventRow>` in `repos-split-events.ts` is the one writer; `open`, `remove(..., reopen)` and `ibDayCancelRepo.cancel` call it; `put` inserts by itself. `closeEventWith(tx, runId, effectiveOn, c)` likewise for `close` and `AnswerWrites`. While `hold_reason` exists, a pause or a hold of an IB run keeps it in step: `split-suspected` when the event pauses the run, null when it becomes active.
- [ ] **Step 4: Generate the migration**, then add by hand the two statements of "What the migrations write". The old unique index must go after the new one exists if MariaDB needs it; `migration-sql.test.ts` pins the order and both inserts.
- [ ] **Step 5: Test the migration** in `db-split-events-migration.test.ts`, on a scratch database migrated up to `0061`, filled, then migrated on (take the scratch helper of `scratch-db-fixture.ts`): `an asked question becomes an open event with asked_at and no told_at`; `an asked question with an answer two days later is a closed event`; `an asked question of a closed run becomes nothing`; `a recorded split gives the event its ratio, a calendar entry with no readable ratio none`; `old day plans are live parts`. `db-fresh-migrations.test.ts` stays green and lists the new table.
- [ ] **Step 6: Run everything**, DB suite included. Expected: PASS.
- [ ] **Step 7: Commit** `feat: store a run's split event, its pause cause and the voided lists of an IB day`.

---

### Task 2: The shared price functions, `jumpOn`, and the moved code

**Waits for:** nothing; runs beside Task 1. Shares no file with it. **Effort:** `#medium`.

**Files:**
- Create: `packages/strategies/src/split-prices.ts`, `apps/server/src/domain/split-jump.ts`, `apps/server/src/domain/day-window.ts`, `apps/server/src/pipeline/mr-send-today.ts`, `apps/server/src/pipeline/vr-send-today.ts`
- Move: `apps/server/src/domain/ib/reference-price.ts` to `apps/server/src/domain/reference-price.ts`; `apps/server/src/http/mr-close-notice.ts` to `apps/server/src/http/close-notice.ts`
- Modify: `packages/strategies/src/ib/math.ts`, `packages/strategies/src/ib/replay.ts`, `packages/strategies/src/infinite-buying.ts`, `apps/server/src/pipeline/split-hold-jobs.ts`, the importers of the moved files (`apps/server/src/wire/ib-waiting-send.ts`, `ib-price-today.ts`, `apps/server/src/sim/ib-sim-prices.ts`, `apps/server/src/http/routes/mr-runs-status.ts`, `apps/server/test/ib-reference-candle.test.ts`)
- Test: `apps/server/test/split-jump.test.ts`, `packages/strategies/test/split-prices.test.ts` (the cases of `splitBand` and `ibCloseAt`, moved)
- Repair: `apps/server/test/split-hold-jobs.test.ts` (the import of `planMrToday` and of `sendVrLadderAgain`, nothing else), `ib-reference-candle.test.ts`
- Package exports: `split-prices.ts` needs no line in `packages/strategies/package.json`, because it is only reached through `./infinite-buying`
- Docs: `shared/splits.md` (new section "The jump test"), `shared/prices-and-closes.md`, `shared/run-split-holds-jobs.md`, `shared/run-split-holds.md` and `shared/runs-and-locks.md` (renamed function), `strategies/ib/reference.md`, `states-plan.md`, `glossary.md`, `sim.md`, `split-after.md`, `split-holds.md` beside it, `strategies/mr/engine-morning.md`, `telegram.md`, `states.md` beside it, `strategies/vr/method.md`, `telegram.md` beside it: only the names and paths that moved

**Interfaces:**
- Produces: everything under "Prices (Task 2)". `planMrAfterSplitAnswer` moves to `mr-send-today.ts` and is named `planMrToday(deps: DayDeps, runId: number): Promise<AfterAnswer>`; `sendVrLadderAgain` moves unchanged to `vr-send-today.ts`. Behaviour of both is as before; Task 5 puts the shared signatures over them.

- [ ] **Step 1: Write the tests of `jumpOn`:**

```ts
const closes = (two: bigint, one: bigint) => [{ tradeDate: '2027-02-08', close: two }, { tradeDate: '2027-02-09', close: one }]
it('finds today\'s price against the last close, dated today', () => {
  const j = jumpOn({ today: '2027-02-10', closes: closes(1_200_000n, 1_201_000n), price: { price: 604_000n, pricedAt: AT }, splits: [] })
  expect(j).toEqual({ effectiveOn: '2027-02-10', seen: { before: 1_201_000n, beforeOn: '2027-02-09', after: 604_000n, afterOn: '2027-02-10', afterAt: AT, ratioNum: 2, ratioDen: 1 } })
})
it('finds two closes, dated the second one, and answers it before today\'s', ...)      // closes(1_200_000n, 600_000n), price 600_000n -> 2027-02-09, afterAt null
it('a fall of 42.5% and one of 57.5% fit 2 for 1, 42.4% and 57.6% do not', ...)          // 575_000n and 425_000n of 1_000_000n; 576_000n -> null; 424_000n -> null
it('a fall of 61.7% fits a larger ratio, a rise of 1.7 times fits 1 for 2', ...)
it('a 3 for 2 split is no jump', ...)                                                    // 667_000n of 1_000_000n -> null
it('a recorded split is not found again', ...)                                            // splits: 2:1 on today or on PREV -> null
it('a missing close or price makes no comparison', ...)                                   // each of the three missing in turn -> null, or the other comparison alone
it('a Monday compares with the Friday before', ...)
```

Take the edges from `splitBand` as it is; if the code's edge is inclusive where this list says otherwise, the code wins and the test states the code's edge.
- [ ] **Step 2: Run** `bun test apps/server/test/split-jump.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Move and write.** `jumpOn` uses `prevTradingDay`, `ibCloseAt` and `splitBand`; the older comparison is answered first. Moves are `git mv`; no old path stays as a re-export, except `infinite-buying.ts`, which exports the two price functions as before.
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS, with no changed assertion in any existing test.
- [ ] **Step 5: Commit** `refactor: the jump test, the day's price and the close notice are shared`.

---

### Task 3: `openSplitFor`, the fill gate and the answers of MR and VR

**Waits for:** 1, 2. **Effort:** `#high`.

**Files:**
- Create: `apps/server/src/domain/split-open.ts`, `apps/server/src/domain/split-pause-types.ts`
- Modify: `apps/server/src/domain/run-split-types.ts` (drop `SplitSeen`), `run-split-hold.ts` beside it (the `source` union), `run-split-answer.ts`, `run-split-view.ts`, `run-split-prefill.ts`, `run-split-unbooked.ts`, `split-gate.ts`, `apps/server/src/http/split-conflict.ts`, `apps/server/test/repo-surface-types.ts`
- Test: `apps/server/test/split-open.test.ts`, `split-open-closed.test.ts`, `run-split-answer-open.test.ts`, and the existing `run-split-*`, `mr-split-gate`, `http-mr-split-gate`, `http-vr-split-gate` tests
- Repair (the new argument `at` of `answerSplit`, `takeBackSplit`, `answerAuto`): `apps/server/test/run-split-answer.test.ts`, `run-split-takeback.test.ts`, `run-split-hold-unread.test.ts`, `run-split-answer-fixture.ts`, `split-hold-step.test.ts`, `split-hold-status.test.ts`, `split-hold-ask.test.ts`, `split-hold-jobs.test.ts`, `split-hold-unread-telegram.test.ts`, `split-hold-actions.test.ts`, `http-mr-split-replay.test.ts` beside it
- Docs: `shared/split-pause.md` ("The split that stops a run", "When it is closed for a run"), `shared/run-split-holds.md`, `run-split-holds-books.md`, `run-split-holds-answer.md` beside it

**Interfaces:**
- Consumes: `splitEventRepo`, `jumpOn`.
- Produces: everything under "The open split (Task 3)". Changed: `answerSplit(repos, run, input, today, at: number)` and `takeBackSplit(repos, run, answerId, today, at, maxAgeDays?)` take the time; `SplitView` gets `question: boolean` and `fillsAfter: { date: ISODate; count: number }[]`. `answerAuto` keeps its signature plus `at`. Callers outside this task pass the time where they have a clock (`apps/server/src/http/routes/run-splits.ts`, `apps/server/src/wire/split-hold-actions.ts`, `apps/server/src/pipeline/split-hold-step.ts`: one argument each). The wider `source` of `HeldSplit` reaches `renderSplitHoldQuestion` in `apps/server/src/wire/split-hold-ask.ts`, which words three sources only: pass `provider` there for `pending` and `prices`; the file goes in Task 14.

- [ ] **Step 1: Write the tests of finding** in `split-open.test.ts`, each run for `mr`, `vr` and `ib` unless named:

```ts
it('a recorded split of today', ...)          // open: { effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, source: 'provider' }
it('a pending split', ...)                    // found 'pending', recorded false, source 'pending'
it('a due entry with no readable ratio', ...) // found 'due', numerator null
it('the jump', ...)                           // found 'jump', numerator null, seen.ratioNum 2, source 'prices'
it('the jump holds no run created today, nor a closed one', ...)
it('the oldest of two comes first, and the second after the first is closed', ...)
it('two findings within three trading days are one, the recorded one', ...)
it('a split of tomorrow holds nothing', ...)
it('a split before splitHoldFrom (MR, VR) or splitPauseFrom (IB) holds nothing', ...)
it('its own open missing event', ...)         // ib: found 'missing'
it('a split he removed that the run had counted', ...)
  // closed event, found 'recorded', by 'resumed'; no price_splits row near -> found 'removed', its old ratio
  // the same: closed as 'gone' -> null; IB whose latest cycle began after the day -> null; MR with the answer 'none' -> null; MR with 'auto' -> 'removed'
it('a provider row near the day is no removal', ...)
it('no stored setting holds nothing', ...)
```

- [ ] **Step 2: Write the tests of "closed for this run"** in `split-open-closed.test.ts`, one per sentence of section 2: an event closed by `resumed` closes it; the same with another recorded ratio opens it for IB, and for MR and VR not when an answer stands; an answer with figures within three trading days closes pending, due, jump and recorded; a "no split" closes them while nothing is recorded; once recorded it opens again (`question: true`), and a "no split" whose event was closed with `found` `recorded` closes it for good, also when the same record comes again; a "no split" dated before `splitPauseFrom` always counts; a "no split" today is not asked again by the closes of tomorrow (`today` = `2027-02-11`, closes `1_201_000n`, `600_000n`); IB: a `split` or `manual` correction on or after the day closes, a `cash` one does not; the event closed as `gone` opens when the split is found again; a removed split entered again with the ratio of the answer stays closed for MR, with another ratio it opens.
  And `question`: true for `missing`, `jump`, `due`, `pending`; for `recorded` true on MR and VR without an answer, on IB only with a "no split" on the recorded day; false for `removed`.
- [ ] **Step 3: Write the tests of answering** in `run-split-answer-open.test.ts` (both strategies):

```ts
it('takes a pending split and the jump', ...)                 // edited, 2:1, 60 after -> row stored; event closed 'answered'; run active, cause null
it('an answer does not wake a run he had paused', ...)        // was 'paused', cause null -> stays paused, event closed
it('no shares: the ratio with a count of 0', ...)             // edited 2:1, sharesAfter 0 -> stored; sharesAfter 5 -> 'invalid-split-answer'
it('"no split" with a fill of yesterday and one of today is taken and changes no figure', ...)
it('figures with such fills are refused, with the days and counts', ...)  // 'split-fills-after'; view.fillsAfter [{ date: PREV, count: 1 }, { date: TODAY, count: 1 }]
it('a second answer takes the place of a "no split" that a record overtook', ...)  // one row of the day; event found 'recorded'
it('a second answer over one with figures is refused', ...)   // 'split-answered'
it('a take-back opens the event and pauses the run in one write', ...)   // and cancels today's open MR rows, their ids in voidedIds
it('a take-back after a removal leaves the event open as removed', ...)
it('an edit with a ratio and no count before counts no shares twice', ...)
```

- [ ] **Step 4: Run the three files.** Expected: FAIL.
- [ ] **Step 5: Implement.** `openSplitFor` is a read and one pure function `findOpenSplit(i): OpenSplit | null` over what it read, so the rules are tested without repositories. The fill gate (`splitGateCheck`) uses `openSplitFor` and keeps its code `split-held`. The bodies of `openSplitFor`'s callers in `run-split-view.ts`, `run-split-answer.ts` and `split-gate.ts` change; `loadSplitHold` itself does not.
- [ ] **Step 6: Run everything.** Tests of today that now see a pending split or a jump as a hold change their expectation only where the design says so; name each in the report.
- [ ] **Step 7: Commit** `feat: one reading of the split that stops a run, for all three strategies`.

---

### Task 4: The pause, `openSplitEvents`, the first start

**Waits for:** 3; runs beside Task 5 and shares no file with it. **Effort:** `#high`.

**Files:**
- Create: `apps/server/src/domain/run-pause.ts`, `apps/server/src/wire/split-events.ts`, `apps/server/src/wire/split-tell.ts` (the stub), `apps/server/src/wire/split-pause-from.ts`
- Modify: `apps/server/src/domain/ib/cancel-day.ts` (`markCancelledLocked` takes `{ event?: SplitEventWrite }` beside `pause`)
- Test: `apps/server/test/split-events.test.ts`, `split-events-removed.test.ts`, `split-events-fixture.ts`, `split-pause-from.test.ts`, `db-split-events-pause.test.ts`
- Docs: `shared/split-pause.md` ("Pausing", "When a split is gone", "The first start")

**Interfaces:**
- Consumes: `openSplitFor`, `liveRuns`, `splitEventRepo`, `answerAuto`.
- Produces: everything under "Pausing (Task 4)" (`TellWhat` and `TellSplit` are Task 3's, in `split-pause-types.ts`, so that Task 5 can use them at the same time), and

```ts
// apps/server/src/domain/run-pause.ts; call under the run lock
export interface PauseWritten {
  event: SplitEventRow | null; tell: TellWhat | null; cancelled: IbCancelLogged | null
  /** The ratio the event had before this write, when it was told with it and has another now. */
  ratioWas: { numerator: number; denominator: number } | null
}
export function pauseForSplitLocked(repos: SplitPauseRepos, run: SplitPauseRun, open: OpenSplit, now: NyNow): Promise<PauseWritten>
// apps/server/src/wire/split-pause-from.ts
export const SPLIT_PAUSE_FROM = 'splitPauseFrom'
/** "What the migrations write", the first start. Throws: the caller stops the start. */
export function ensureSplitPause(repos: SplitPauseRepos & { settingsRepo: { set(k: string, v: string): Promise<void> } }, today: ISODate, now: Date): Promise<void>
```

The fixture `splitEventsFixture({ mr?, vr?, ib? })` answers `{ deps, runs, told }`, where `told` records the calls of `openSplitEvents`'s last parameter `tell` (default: `tellSplitEvent`).

- [ ] **Step 1: Write the tests** in `split-events.test.ts`:

```ts
it('pauses the MR, the VR and the IB run on the ticker, and no run on another', async () => {
  // the 2:1 split; MR with two open rows today, VR in mid-cycle, IB with both parts fixed
  await openSplitEvents(deps, 'TQQQ')
  expect(statusOf(mr, vr, ib)).toEqual(['paused', 'paused', 'paused'])
  expect(events.map((e) => [e.runId, e.found, e.was])).toEqual([[mr, 'recorded', 'active'], [vr, 'recorded', 'active'], [ib, 'recorded', 'active']])
  expect(mrOrders.map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
  expect(await ibMark(ib, TODAY)).toEqual({ cause: 'split', splitOn: TODAY })
})
it('N3: the books of MR and VR are the same before and after', ...)
it('N2: due, then pending, then recorded, then resumed: five more passes change nothing', ...)   // one event row, found follows, told.length 1 pause; after close 'resumed' no write
it('N1: a split recorded, dropped and recorded again keeps the run paused', ...)
it('two findings in one pass pause once and tell of the older', ...)
it('the pause of one run fails: the others are paused, and the next call pauses it', ...)        // failOpen(mr)
it('a run whose ticker is stored in lower case is paused too', ...)                               // run ticker 'tqqq'
it('an open event on an active run pauses it again', ...)
it('a run he paused keeps its status and cause and gets its event', ...)                          // rows 36 to 38: was 'paused'; IB: no second hold, but a 'split-suspected' one for the jump
it('after the close the MR rows stay open and the IB day gets no mark', ...)                      // 16:00, and 13:00 on 2027-11-26; IB hold from the next trading day
it('before the day has orders nothing is voided', ...)
it('a run with no shares and a known ratio is answered by itself and stays paused', ...)          // auto row; event closed 'answered'; cause still 'split'; told 'pause'
it('a run with no shares and a jump is asked', ...)                                               // event open
it('had_fills is set by a fill of the split\'s day and not by one before it', ...)
it('an IB event that becomes recorded turns its suspicion into the owner\'s hold and tells', ...) // tell 'recorded'; evidence gone
it('the ratio of an open event is amended: no second pause, asked again', ...)                     // told.at(-1) has ratioWas { numerator: 2, denominator: 1 }, its event 3:1
it('IB: amended after the run resumed: open again and paused, with the old ratio handed on', ...)  // row 25; ratioWas from the closed row
it('the mark of a voided IB day carries the day of the event, not today', ...)                     // the two closes of PREV2 and PREV jump: event and splitOn PREV, the mark on TODAY; missing closes: the same
it('an event that moves to another day leaves the mark of the day as it is', ...)                  // jump of TODAY, then a record dated PREV: event PREV, splitOn TODAY
it('openRunEvent pauses the one run for missing closes', ...)
it('tells under no run lock', ...)                                                                // tell takes the lock itself and is not blocked
it('never rejects when the run list cannot be read', ...)
```

and in `split-events-removed.test.ts`: `a due entry dismissed closes the event as gone, the run stays paused, and it is told`; `a pending row dropped, the same`; `gone is not written while the pending row still stands beside the dropped entry`; `a split he removed opens removed for the IB run that resumed, and for MR and VR that had answered`; `an MR run that had not answered gets gone`; `the IB run whose calendar entry still stands gets due`; `entered again with another ratio: the event follows, before and after the resume`.

- [ ] **Step 2: Write the tests of the first start** in `split-pause-from.test.ts`: `a held IB run gets its event, told, with the two prices, and the cause split`; `"closes" is a jump dated the trading day before the hold, "premarket" one of its own day, "missing" is missing`; `an owner's split is closed for the IB run that counts it and for the MR run that answered it, and not for the MR run that did not`; `the setting is stored last, and a second start writes nothing`; `a start that fails between its steps 1 and 2 and runs again finishes` (a held IB run, an owner's split that an MR run answered, `failOpen(mr)`: the call throws, the setting is out, the IB run has its event and cause; the second call leaves that event with its first `told_at`, adds the closed one, stores the setting); `a failure inside step 1, with two held runs, the same`. In `db-split-events-pause.test.ts`: one pause of each strategy against the database, and a throw inside the transaction leaves status, rows, mark and event as they were.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** `openSplitEvents`: list, then per run lock, read, `pauseForSplitLocked` (or close as `gone`, or `answerAuto`), unlock, tell. `pauseForSplitLocked` takes the old ratio from the event row it read under the lock, and gives `markCancelledLocked` the mark `{ cause: 'split', splitOn: open.effectiveOn }`. The voiding window is `sessionCloseOf(today)` on a trading day. For MR, `voidMrDay`; for IB, `markCancelledLocked` with `event`; VR nothing. A row with `toldAt` null is told again on every call, whatever this call wrote.
- [ ] **Step 5: Run everything.** Expected: PASS. Nothing calls `openSplitEvents` yet but the tests.
- [ ] **Step 6: Commit** `feat: a split opens an event on every run and pauses it`.

---

### Task 5: `resumeRun`, the hooks, today's answer, orders out, the stubs

**Waits for:** 3; runs beside Task 4. **Effort:** `#high`.

**Files:**
- Create: `apps/server/src/domain/today-answer.ts`, `orders-out.ts` and `today-fills.ts` beside it, `apps/server/src/wire/run-resume.ts`, `apps/server/src/wire/split-jump.ts` (stub), `apps/server/src/wire/ib-send-today.ts`, `apps/server/src/pipeline/send-today.ts`, `apps/server/src/http/pause-deps.ts`, `packages/telegram/src/split-pause.ts`, `packages/telegram/src/i18n-split-pause.ts`
- Modify: `packages/telegram/package.json` (the export `./split-pause`; the package names each one by path, and no other new module of `packages/` needs one), `packages/telegram/src/i18n.ts` (one catalog more), `apps/server/src/http/app.ts` (`HttpDeps.splitHooks`), `apps/server/src/pipeline/mr-send-today.ts`, `vr-send-today.ts` beside it, `split-hold-step.ts` beside it (the stub `sendPauseLines`), `split-hold-jobs.ts` beside it (calls the new names), `apps/server/src/wire/ib-price-today.ts` and `ib-split-fraction.ts` beside it (the type `PriceEnv` moves into the second, so that Task 11 can delete the first), and the importers of `PriceEnv`
- Test: `apps/server/test/run-resume.test.ts`, `run-resume-ib.test.ts`, `today-answer.test.ts`, `orders-out.test.ts`, `today-fills.test.ts`, `send-today.test.ts`, `packages/telegram/test/split-pause.test.ts`
- Split three test files, because Tasks 8 and 9 each break a half of them and run at once:
  - `apps/server/test/split-hold-jobs.test.ts`: "the day's orders after an answer" goes to the new `mr-send-today.test.ts` and calls `sendMrToday`; "the VR ladder after an answer" goes to the new `vr-send-today.test.ts` and calls `sendVrToday`; the expected words follow the mapping below. Its last case (`makeAfterSplitAnswer` dispatches) is covered by `send-today.test.ts` and goes. What stays is the recorder's step; its second case keeps the automatic answer and drops what it says about the planned rows
  - `split-hold-auto-unbooked.test.ts` beside it: its cases call `holdStep` for the run in place of `runMorningPipeline`, with the same expectations
  - `http-run-split-badge.test.ts` beside it becomes `http-mr-split-badge.test.ts` and `http-vr-split-badge.test.ts`
- Docs: `shared/runs-and-locks.md` ("The one way to resume", the lock order; drop its mentions of `pauseForJump` and of the code `ib-split-hold`), `strategies/mr/telegram.md` and `testing/e2e-mr-vr.md` (drop `splitHoldStatusLines`, which Task 7 deletes), `shared/run-split-holds-jobs.md` (drop `SplitHeld`, which Task 9 deletes)

**Interfaces:**
- Consumes: `openSplitFor`, `openSplitDto`, `pauseRunOf`, `splitEventRepo`, `removeIbSplitAnswer` (as it is).
- Produces: everything under "Going on (Task 5)". The stubs have their final signatures, with `TellSplit` from `split-pause-types.ts`. `planMrToday` and `sendVrLadderAgain` become private to their files; `sendMrToday` and `sendVrToday` map their old results: `planned` to `{ kind: 'sent', same: false }`, `held` and `inactive` to `inactive`, `unchanged` to `already-out`, `false` of VR to `nothing-due`. `makeAfterSplitAnswer` calls the new names.

- [ ] **Step 1: Write the tests of resuming:**

```ts
it('resumes a run he paused himself and sends today\'s orders', async () => {
  expect(await resumeRun(deps, mr)).toEqual({ kind: 'resumed', today: { kind: 'sent', same: false } })
  expect(calls).toEqual(['look TQQQ', `sendToday ${mr}`])       // look before the lock, sendToday after it
})
it('refuses an MR and a VR run while the question is open', ...)        // { kind: 'refused', code: 'split-unanswered', split: { found: 'recorded', question: true, ... } }; still paused; sendToday not called
it('allows an MR run whose answer with figures stands, and one answered by itself', ...)
it('allows removed for every strategy', ...)                            // event closed 'resumed', cause null
it('IB: recorded resumes, pending, due, jump and missing are refused', ...)
it('IB: recorded with a "no split" of that day is refused', ...)
it('IB: the hold ends on the order day', ...)                           // 10:45 -> TODAY; 17:00 -> the next trading day
it('pressed twice: the second answer is active', ...)
it('resume refuses a closed run', ...)                                  // { kind: 'closed' }
it('a failing look does not stop a resume', ...)                        // look rejects: the run is active; the error is logged
it('a look that finds a jump makes the resume refuse', ...)             // look stores the price of the jump
it('without hooks it resumes and says off', ...)                        // today: { kind: 'none', why: 'off' }
it('confirmNoSplit closes the event as recorded and resumes, and stores no correction', ...)
it('countSplit removes the "no split" and answers the new count, the run stays paused', ...)   // { kind: 'counted', shares: 60 }; then resumeRun resumes
it('countSplit in an ended cycle is refused', ...)                      // 'ib-cycle-closed'
```

- [ ] **Step 2: Write the tests of the shared parts:**

```ts
expect(scaleOrders([buyLoc(14, 612_000n)], { numerator: 2, denominator: 1 })[0]!.then).toEqual({ shares: 28, price: 306_000n })
expect(scaleOrders([buyLoc(14, 612_300n)], { numerator: 1, denominator: 10 })[0]!.then).toEqual({ shares: 1, price: 6_123_000n })
it('an order that scales to no share has no new figures', ...)          // 5 shares, 1:10 -> then null
it('the price is rounded to the cent', ...)                              // 61.25 / 2 = 30.625 -> 30.63
it('a market order has no price in either terms', ...)
it('without a ratio there are no new figures', ...)
```

`ordersOutOf`: MR open rows of today; MR rows the open event voided; VR the rungs of the current ladder that no fill took; IB live parts, and the voided ones while the day has its mark; each with nothing out: `[]`. `stopForFills`: a fill dated today; one waiting in Pending dated today (`waiting: true`); one of yesterday: null; `deleted-fills` only on the New York day of `closedAt`, only for `hadFills`, only after an answer with figures. `sendToday`: an unknown run is `inactive`; a throw is `failed`. `splitPauseLine`: "Paused: split 2 for 1, not answered", "Paused: a split, not answered" without a ratio, "Paused: split 2 for 1, check the count and resume" when `question` is false; both languages.

- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** `resumeRun`: `pauseRunOf`, `splitHooks.look` in a `try`, then under the run lock `openSplitFor` and either the refusal or `splitEventRepo.close(..., { closedBy: 'resumed', activate: true, ibHoldEndsOn })`; a run with no open event goes through its own `updateStatus`, for IB with `ibHoldRepo.closeOpen`; after the lock `sendToday`. `sendIbToday` calls `sendWaitingOrders` for the run's ticker with `only` and answers `sent` or `nothing-due`; Task 11 writes the real one.
- [ ] **Step 5: Run everything.** Expected: PASS.
- [ ] **Step 6: Commit** `feat: one way to resume a run, and one answer about today's orders`.
