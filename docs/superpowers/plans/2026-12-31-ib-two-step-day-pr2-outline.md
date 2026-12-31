# The IB day in two steps (PR 2 of 3): outline

**Spec:** `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`. **Cut and planner's calls:** `docs/superpowers/plans/2026-12-31-ib-two-step-day-cut.md`.
**Needs:** PR 1 merged (`docs/superpowers/plans/2026-12-31-ib-two-step-day-pr1.md`). The full plan is written from this outline then, against the code as it stands; the Global Constraints of PR 1's plan apply unchanged, except its scope line.

**Goal:** The limit part is fixed at a gate from 04:30 to 10:00, the close part after 10:00 from a finished 30-minute candle, and a day that is not clear by 10:00 pauses the run until the owner acts; the simulator follows the same rule.

**Decisions and calls built here:** decisions 1 to 4, 6 to 9, 13 to 15, and decision 17 between the two parts (it replaces C11); C1, C2, C3, C5 to C9, C12, C14, C17, C19, C21, C22, C24, C26.

## What PR 1 gives

Names as PR 1 defines them; check them against the merged code first.

- **Store** (`apps/server/src/domain/ib/repo-types-plan.ts`): `IbPlanPartName`, `IbPlanPrice { price, source: 'premarket'|'regular'|'candle'|'last-close'|'provisional-close', at, candle: { size: '30m'|'1h', startAt } | null }`, `IbDayPartRow`, `IbDayPartFull`, `NewIbDayPart`; `ibDayPlanRepo.fix(parts, log)` (one transaction; null when a given part exists, the day has a mark, a limit part comes after a close part, or a close part has no limit part), `.listFrom`, `.forDates`, `.full`, `.backfill`; `ibDayCancelRepo.get`, `.put(runId, day, by)`, `.listFrom` with `IbCancelBy = { cause: 'split'; splitOn } | { cause: 'pause' }`. The columns for the candle exist; no change of the table is needed.
- **Pure** (`apps/server/src/domain/ib/day-plan.ts`): `splitOrders`, `unionOrders(limit, close)`, `partsOfPlan`, `storedDayOf`, `storedDaysOf`, `dayAgainst(day, planOrders)`, `differsFrom(day, plan, cycleSeq): IbPlanPartName[]`, `fixedDayOf`; `dayStateOf(repos, runId, day): Promise<{ limit; close; cancelled }>`.
- **Writer** (`apps/server/src/domain/ib/fix-day.ts`): `fixDayLocked`, `fixDay(id, day, lang, deps): Promise<IbFixAnswer>` with `outcome` `fixed | blocked | already | cancelled | inactive`; `guardPending`; `liftDayHold`. It fixes both parts at once: this PR splits it.
- **Price**: `storeReference(deps, ticker, day)` in `apps/server/src/domain/ib/reference-price.ts`; `storePassPrices`, `serveStoredPrice` in `apps/server/src/wire/ib-price-today.ts`; `ib_reference_prices.priced_at`.
- **Senders**: `logStoredDay` (`apps/server/src/wire/ib-stored-send.ts`), `afterWrite(run, deps, label): Promise<'sent'|'differ'|null>` and `noticeBooksChanged` (`apps/server/src/wire/ib-after-write.ts`), `noticeAfterCandles` (`apps/server/src/wire/ib-after-candles.ts`), `cancelForSplit`, `sendDayCancelled`, `cancelAgain` (`apps/server/src/wire/ib-day-cancel.ts`), `markCancelled`, `markCancelledLocked`, `cancelToldOf` (`apps/server/src/domain/ib/cancel-day.ts`), `sendWaitingOrders(deps, ticker, also?, label?, only?)`, `sendIbOrdersFrom`, `openMarket` (`apps/server/src/wire/ib-market-open.ts`).
- **The owner's pause**: `setIbStatus` answers `{ cancelled }` when it voided a day's orders, with one part fixed or both; `pauseFrom(now, closeFixedToday)`.
- **Plan view**: `blocked` has `no-price` and `cancelled`; `planView`'s option `lastCloseStands` serves only `simDay` and `checkLog`.
- **Log**: kinds `morning`, `resend`, `skipped`, `paused`, `changed`, `cancelled` (and old `provisional`); the column `parts` (`limit`, `close`, `both`).
- **Wire of `GET /api/ib/runs/:id`**: `fixed: { date, parts: [{ part, orders, price, fixedAt }], differs, cancelled: IbCancelBy | null } | null`, `sent`, `undelivered`, `marketClosed`.
- **Catalog** (`packages/telegram/src/i18n-ib-day.ts`, `packages/telegram/src/ib-day.ts`): `ib-books-changed`, `ib-books-changed-ended`, `ib-day-cancelled-split`, `ib-day-cancelled-pause`, `ib-day-cancelled-jump`, `ib-skipped-no-price`, `ib-ref-regular`; `renderIbBooksChanged`, `renderIbDayCancelled`.
- **Test fixtures** (`apps/server/test/ib-plan-fixture.ts`): `insertSentDay`, `insertLimitOnly`, `holdingDay`, `fixedDay`.

## What this PR gives PR 3

- `GET /api/ib/runs/:id`, new field `day`:

```ts
interface IbDayStepsDto {
  date: string
  limit: 'waiting' | 'fixed' | 'paused' | 'off'          // off: cancelled, over, the owner's pause
  close: 'waiting' | 'fixed' | 'missed' | 'paused' | 'off'
  /** Why the last try of the step that waits failed; null before the first try. */
  why: IbNotClear[] | null
  /** The next automatic try, 'HH:MM' New York; null: none today. */
  nextTry: string | null
  /** Until when "Retry" works today, 'HH:MM'; null on a day that is over or not a trading day. */
  retryUntil: string | null
}
type IbNotClear = 'split-pending' | 'split-expected' | 'split-merge' | 'split-books' | 'split-suspected' | 'no-price' | 'no-close' | 'unsettled' | 'no-funds'
  | 'no-candle' | 'candles-held' | 'other-cycle'
interface IbDayPauseDto { since: string; causes: IbNotClear[]; until: string | null }   // until: the last paused day
```

  `run.holdReason` gains `day-not-clear`; the detail and each row of `GET /api/ib/runs` carry `dayPause: IbDayPauseDto | null`.
- `POST /api/ib/runs/:id/day/retry`: 200 `{ outcome: 'sent' | 'waiting-candle' | 'not-clear' | 'over' | 'resumed', fixed: ('limit'|'close')[], why: IbNotClear[] }`; 409 `ib-not-due`.
- `PUT /api/ib/runs/:id/day-pause` `{ until: 'YYYY-MM-DD' | null }`: 204; 400 `invalid until` (not a trading day, before today, more than a year ahead); 409 `ib-not-day-paused`.
- `GET /api/ib/sims/:id`: `noCandleDays: number`; a simulated day carries `closeRef: { price, size, startAt } | null`.
- Catalog keys of the web that exist already: `ib.blocked.*` for every cause that blocks a plan.

## Tasks

Order: the engine and the simulator first (nothing of the day changes until task 6), then the gate, the pause, the close step, the messages, the rest.

1. **`ibPlan` plans one part from one price.** `IbPlanInput` gains `part: 'limit' | 'close'`; `ref` shapes and marks that part only; star price, buy amount, quarter count and mode come with either call; `quarterShares` is a figure of the plan. `IB_ENGINE_VERSION` 7. Pin: each place C3 names moves with the close price and not with the limit price; the limit part does not change with any ref but for its range mark. Files: `packages/strategies/src/ib/orders.ts`, `packages/strategies/src/ib/explain.ts`, `packages/strategies/src/infinite-buying.ts`, `packages/strategies/test/ib-orders.test.ts`, `ib-orders-reverse.test.ts`, `ib-explain.test.ts`, `docs/agentic_dev/strategies/ib/engine.md`.
2. **A plan view of one part.** `planView` and `planFor` take `part` and the part's price; the run page's plan is built as the union, each part from its fixed price when it is fixed, else the price of today for both (never shown as orders before the fix). `checkLog` replays each part on its own logged price. `lastCloseStands` goes with task 3. Files: `apps/server/src/domain/ib/view-plan.ts`, `view.ts`, `plan-input.ts`, `log-check.ts`, `day-change.ts` and their tests.
3. **The simulator's two parts and the parity test.** `simClosePrice(date, day)`: the close of the first regular candle that ends at 10:00 or later (30m: 09:30, ends 10:00; 1h: 09:30, ends 10:30), else the next one that ends by the cutoff; none: a limit part only, a held day, flag `no-candle`. No price of today: planned as now on the last close for the limit part's mark alone, kept inside `sim/`. Pin parity on: a normal day, a day whose first candle is missing, a day with none, reverse day 1 held. Files: `apps/server/src/sim/ib-sim-prices.ts`, `ib-sim-day.ts`, `ib-sim-parts.ts`, `ib-sim-types.ts`, `apps/server/test/ib-sim-parity.test.ts`, `docs/agentic_dev/strategies/ib/sim.md`.
4. **Migration 0062.** `ib_runs.hold_reason` gains `day-not-clear`; `ib_holds.reason` gains `day-not-clear`; `ib_holds.causes` varchar(255), nullable; `ib_day_logs.kind` gains `day-paused`, `no-close-orders`; `ib_day_notices.kind` gains `not-clear`, `no-close-first`, `no-close-last`, `pause-news`; `ib_sim_runs.no_candle_days` int, nullable (null: an old simulation); `ib_sim_days.close_ref_*` nullable. No backfill. Files: `apps/server/src/db/schema-ib.ts`, `schema-ib-sim.ts`, `docs/agentic_dev/shared/migrations.md`.
5. **The day's clock.** `apps/server/src/domain/ib/day-clock.ts`: `GATE_FROM` 04:30, `PAUSE_AT` 10:00, `closeStepUntil(day)` (the 15:03 run, 12:03 before a 13:00 close), `retryCutoff(day)` (30 minutes before the close), `nextTry(day, time, state)`. Both from `sessionCloseOf`. `retryUntilOf` and `passKindAt` go in task 7. Tests on a normal and an early-close day.
6. **The writer fixes one part.** `fixPartLocked(id, day, part, price, lang, deps)`; the limit part from the price of today, the close part from a candle; the `morning` log row carries `parts: 'limit'`, the second message a row `morning` with `parts: 'close'`. The day hold is lifted by the close part only. C24: the books' cycle is not the limit part's: outcome `other-cycle`. The parts carry their own state (decision 13, C20).
7. **The gate.** `apps/server/src/pipeline/ib-gate.ts`: `runGate(deps, { only?, at })`: splits per ticker, the calendar, the closes check, pair and books, then the price of today (not asked for a run that fails a split check), the jump, then every other block; clear: `fixPart('limit')` and the first message. Crons `30 4`, `0,30 5-9` (all `* * 1-5`); the slots from 10:30 on, `runIbSlot`, the `retry` and `final` kinds, `unsentAtFinal` and `ib-unsent-final` go. Pin the order of checks with a call log.
8. **What he hears before 10:00** (C22). A cause he can clear is told at its first try, once a day, with its buttons and the line that the run pauses at 10:00; a cause that waiting clears is not told. `skippedDay` becomes `notClearYet`: a log row `skipped`, the day hold, at most one message.
9. **A write tries the gate at once.** `afterWrite` and `sendWaitingOrders` call `runGate` for the run before 10:00, the close step from 10:03 on, and nothing for a run paused at 10:00 except the offer of "Retry" (C21).
10. **The pause step.** `apps/server/src/pipeline/ib-pause-step.ts`: cron `0 10 * * 1-5`: one last gate for each active run with no limit part, then the pause: status, `hold_reason`, a hold from today with its causes, a log row, one message for all runs of the step (planner's call 27). A run paused already, a cancelled day and a closed-answer day are left alone. Races with a retry and the 10:03 run are pinned.
11. **`day-not-clear` everywhere `split-suspected` is read.** `setIbStatus` (no `ib-split-hold` refusal), `splitHoldView`, `/status`, the split hold: a split found while paused turns the pause into the split hold with its own answers; `releaseExplainedHold` and `waitingRuns` know the pause. List the readers with `grep -rn "holdReason" apps`.
12. **While paused** (decision 4). The gate's split request, the calendar, the closes check and the fractional notice go on for a paused run; a cause that clears by itself is told once a day with "Retry" (`pause-news`). The collector already keeps the ticker: pin it.
13. **Retry and Resume** (C5, C26). `retryDay(run, deps)`: the gate's checks in order, then from 10:03 on the close step with one collection of the ticker first (C8); after the cutoff or on no trading day it ends the pause. It works for a run with no part whatever left it so, also after the last automatic try and until the cutoff: a run resumed late, or a price found late. That closes PR 1's known limit (no way to first orders between the last pass and the close). `POST …/day/retry`; `POST …/status` with `active` on such a run calls it; a run created or resumed in the day goes through it. A price stored by one retry frees the ticker's other runs paused for the price only.
14. **Pause until a date** (C6, C19). `PUT …/day-pause`; the hold's `to_date` is the trading day after the last paused day; the first gate of a morning ends an expired pause before it looks at the runs. The replay honours `to_date` already: pin it.
15. **A split added by hand while paused.** The route of `POST …/splits` runs `retryDay` for every run on the ticker with this pause; an answered split question does the same for its run.
16. **The close step.** `apps/server/src/wire/ib-close-step.ts`: `runCloseStep(deps, stillCurrent)`, called by `runPriceBars` last, and after a run that failed too; the newest finished regular 30-minute candle of today that closed at 10:00 or later; `fixPart('close')`, the second message. No request of its own. A run with no limit part, a paused one, a cancelled day: nothing. A run past the last automatic slot fixes nothing.
17. **No close orders** (C7, C17). First failed try: told once with the cause (`candles-held` when the collector holds the ticker, with its reason) and "Retry"; the last automatic try: told again until when the button works, the day hold written if absent; the limit part stays judged. Pin a reverse run whose missed day 1 is day 1 again the next trading day.
18. **The owner's own pause between the parts** (decision 17, in place of C11). A pause after the limit part and before that day's close cancels the
    take-profit already sent: PR 1's cancel message and mark (cause `pause`) as they are, the limit part judged no more, and the close step fixes
    nothing that day. His resume the same day runs the checks and sends what is due only on a day with no cancel mark; with one the run is active
    again and the next orders come the next trading morning. Pin: pause at 09:00 with the limit part alone, then the 10:03 run; the same with a
    resume at 09:30; a pause before the gate and a resume at 09:30 gets the limit part; a pause that meets the close step in the same moment.
19. **The two messages.** `renderIbFirst`, `renderIbSecond` in `packages/telegram/src/ib-day.ts`, contents as the design's section 5: take-profit or none, star, T, buy amount, quarter count, price of today with its source, "close orders follow after 10:00"; then the whole day with the time the take-profit was sent, the mismatch line (C9) and the candle. "Resend" repeats the newest one: the second message holds both parts. `renderIbOrders` stays for days fixed in one step (the backfill and PR 1).
20. **The pause's and the retry's buttons on Telegram.** Callbacks `ib:dr:<runId>:<date>` (retry), `ib:du:<runId>:<lastDay|none>` (until; the next five trading days and "no end"); the line where a split is added (planner's calls 25, 26). An old button of another day answers that it is over. Files: `packages/telegram/src/bot.ts`, `apps/server/src/wire/ib-actions.ts` (split the file: the day's actions into `ib-day-actions.ts`).
21. **Catching up after a restart, and the wire.** `runIbStartupPass` runs the gate before 10:00, the pause step from 10:00 to the close for a run with no limit part, the close step until the cutoff, each once; `day` and `dayPause` on the detail and the list; the minimum on the web: "Resume" on such a run, the words of `day-not-clear`, the simulator's flag `no-candle`. Tests at 09:59, 10:01, 14:00, 15:20, 15:31 and on an early-close day.
22. **The e2e stories and the demo seed.** Every IB story's morning becomes a gate and a close step with a stored 09:30 candle (`scripts/e2e-ib-kit.ts` gives `morning(day)` both; a story that needs the time between calls them apart); new stories: the pause with its three options, a missed close, a restart in between. Files: the lists of PR 1's tasks 23 to 26.
23. **Docs.** `docs/agentic_dev/strategies/ib/morning.md` is rewritten as the gate, the pause step and the close step (split: `day-pause.md`, `close-step.md`); `reference.md`, `states-plan.md`, the Telegram topics, `docs/agentic_dev/shared/jobs.md`, `history.md`, the overview sentence of `AGENTS.md` ("sends the take-profit from 04:30 New York and the close orders after 10:00") and the clause on the calendar's 04:30 passes.

## Risks for the full plan

- `price-bars.ts` had 272 lines before PR 1; the close step belongs in a file of its own.
- The candle job runs one at a time and can be taken over: the close step asks `stillCurrent` before each run, as `notifyIbTakeProfit` does.
- The day hold written by a skipped morning must not survive a day whose close part went out, and must be there for a day whose limit part alone did.
- Between tasks 6 and 16 a day would have no close orders: tasks 6 to 16 are one branch and are not released apart.
