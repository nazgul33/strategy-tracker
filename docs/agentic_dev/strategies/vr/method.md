# VR: Method
Scope: starting a run, the morning job (buy instruction, cycle 1, rolls, the schedule), next V, the band, the budget and deposits, the settings, and the ladder (lots, rungs, rounding, what is left of it).
Read with: [states.md](states.md), [books.md](books.md), [capture.md](capture.md), [telegram.md](telegram.md), [api.md](api.md).
Main code: `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/pipeline/vr-day-decide.ts`, `apps/server/src/pipeline/vr-send-today.ts`, `apps/server/src/domain/vr/runs.ts`, `apps/server/src/domain/vr/view.ts`, `apps/server/src/db/repos-vr.ts`

## Integer money and rounding
Every figure is an integer: amounts in cents, prices in myriadths (ten-thousandths of a dollar, so a cent price is cents × 100), band and spend limit in ppm. A rounded division is `roundDiv` (halves away from zero, which matters for a negative `E − V`). The square root of the skill formula is an integer square root (`isqrt`, Newton's method in bigint); no float enters the maths. These check and throw a `RangeError` for an input or result that is not a safe integer: `fillCostCents`, `evalCents`, `vrBooks`, `avgCost`, `nextV`, `vrBand`, `buyBudgetCents`, `buyLot`, `sellLot`, `buyRungs`, `sellRungs` and `buyInstructionShares`. These do not: `sharesInCycle`, `remainingRungs`, the running sum of `spentInCycleCents` (each fill's cost is checked, their sum is not) and the date functions.
- Code: `packages/strategies/src/value-rebalancing.ts` (`isqrt`, `fillCostCents`, `evalCents`), `packages/core/src/money.ts` (`roundDiv`)
- Tests: `packages/strategies/test/value-rebalancing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Anti-goals, Each cycle)

## Starting a run
`POST /api/vr/runs` reads, in this order, each field answering 400 `invalid <field>` when it fails:
- `name`: a string that is not blank, at most 128 characters long as sent;
- `ticker`: a string that is not blank, at most 16 characters long, stored trimmed and upper-cased (`invalid ticker` when nothing is left; the web trims the name);
- `cashCents`: a whole number from 1 to 2147483647;
- `initialStockCents`: absent means `floor(cashCents / 2)` (0 when `cashCents` is 1); a typed one is a whole number from 1 to `cashCents`;
- the settings, each defaulting to `DEFAULT_VR_SETTINGS` when absent: `g` (1 to 1000, default 10), `formula` (`basic` or `skill`, default `skill`), `bandPpm` (1 to 999999, default 150000), `spendLimitPpm` (0 to 1000000, default 500000), `cycleDepositCents` (-2147483647 to 2147483647, default 0; negative is a withdrawal);
- `costPpm`: absent means the server's default cost, `HttpDeps.defaultSettings.defaultCostPpm`, set at start from the environment variable `DEFAULT_COST_PERCENT` ([the default cost](../../shared/settings.md#the-default-cost); no stored setting holds it); `isValidCostPpm` (0 to 1000000 in steps of 10).

One transaction writes the `strategy_runs` row (strategy key `value-rebalancing`), the `vr_runs` row (the initial stock amount is stored as `initial_v_cents`, the target of the first buy and the V of cycle 1) and the `open` cash movement of the whole cash, dated today (New York). A name taken by a run of any strategy (`strategy_runs_name_unique`) answers 409 `vr-name-taken`. The run starts with no share and no cycle. An optional `brokerAccountId` (absent means no broker account) is checked after the fields and before the write (`prepareBroker`): 400 `invalid brokerAccountId` (not a whole number from 1 to 2147483647), 503 `broker-off`, 404 `broker-account-unknown`, 503 `broker-off` (a platform that cannot be opened), 502 `broker-unreachable`, 422 `broker-ticker-unknown`; with an account the transaction also writes the run's `run_brokers` row.
- Code: `apps/server/src/domain/vr/runs.ts` (`parseVrCreate`, `parseVrSettings`, `createVrRun`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`), `apps/server/src/db/duplicate-key.ts` (`isDuplicateKey`), `packages/strategies/src/value-rebalancing.ts` (`DEFAULT_VR_SETTINGS`), `apps/server/src/wire/deps.ts` (`parseEnv`), `apps/server/src/http/routes/vr.ts` (`vrRouter`), `apps/server/src/domain/broker/run-broker.ts` (`prepareBroker`)
- Tests: `apps/server/test/http-vr-runs.test.ts`, `apps/server/test/db-vr.test.ts`, `apps/server/test/run-broker-create.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Starting a run)

## Changing the settings
`POST /api/vr/runs/:id/settings` takes any of the five settings (`g`, `formula`, `bandPpm`, `spendLimitPpm`, `cycleDepositCents`, checked in that order with the ranges above), merges them under the run lock over the stored ones (a field left out keeps its value; none given is 400 `invalid settings`) and writes the five on `vr_runs`. A cycle stores its own band, budget, lots, G, formula and deposit when it opens, so a change applies from the next cycle that opens. A closed run refuses it with 409 `run-closed` ([writes take the run lock; a closed run refuses them](books.md#writes-take-the-run-lock-a-closed-run-refuses-them)); the web's button: [the settings fields and dialog](web.md#the-settings-fields-and-dialog).
- Code: `apps/server/src/domain/vr/runs.ts` (`parseVrSettings`, `patchVrSettings`), `apps/server/src/http/routes/vr.ts` (`vrRouter`)
- Tests: `apps/server/test/http-vr-runs.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Each cycle)

## The morning job serves the active VR runs
The VR step runs inside the morning pipeline (07:30 New York, Monday to Friday; nothing on a weekend, a closed market or a calendar cross-check conflict), after the mean-reversion runs and before the close catch-up. It lists the VR runs and serves the `active` ones in ascending id; a `paused` run is left alone. A list that throws sends `vr-warn-list-error` and counts as one failed run. For each run:
0. A run in mid-cycle whose ladder a split stop kept back gets [the ladder again](#a-split-stops-the-run-and-the-ladder-goes-out-again) and nothing else; it counts as completed.
1. It fetches the ticker's last close whatever is due ([`fetchClose`](../../shared/prices-and-closes.md#the-last-close-of-a-ticker) says when a close is usable and that it is stored, so a ticker only VR uses has closes for its page).
2. Under the run lock it reads the run again (a run paused, closed or given new settings since the list is honoured: one that is no longer active is left alone) and decides (next section), writing the cycle row and its deposit.
3. It sends the message after the lock is released (the lock is not reentrant): the hold message once a day and a cycle's message once per cycle (keyed by its start date) through a day notice ([once a day](#the-messages-go-out-once-a-day)), the buy instruction every run.

Before the walk, stranded screenshot claims reopen, each chat's pinned front photo is taken in, and `waitForReads` waits for screenshot reads in flight when an active run with no open split is due to roll or to get its cycle 1 ([the wait](capture.md#the-morning-step-waits-for-reads-in-flight)); after the walk, one reminder about a parked question when a run was held by one.

A run that throws sends `vr-warn-run-error` and counts as failed; the next run goes on. A held run and a run with nothing due count as completed; a run that needs a close it does not have counts as failed. The pipeline answers `data-error` only when at least one run failed and no run of either strategy completed. A second run of the pipeline on the same day (`POST /api/trigger/morning`) sends the buy instruction again, does not send the hold message a second time, and never opens a second cycle.
- Code: `apps/server/src/pipeline/vr-day.ts` (`processVrRuns`, `processVrRun`), `apps/server/src/pipeline/vr-day-wait.ts` (`waitForReads`), `apps/server/src/pipeline/day.ts` (`morningPipeline`), `apps/server/src/pipeline/close.ts` (`fetchClose`, `fetchCloseOutcome`), `apps/server/src/pipeline/wire.ts` (`startJobs`)
- Tests: `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-schedule.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`, `apps/server/test/vr-day-failures.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Server: Morning job)

## The morning job's decision
Read under the run lock from the run's open split, fills, cash movements, latest cycle, number of waiting fills and open Telegram questions; the first that holds:
0. A split is [open for the run](../../shared/split-pause.md#the-split-that-stops-a-run) (`openSplitFor`, asked here so that one the close fetch recorded counts, and so that a pause that could not be written still stops the step) → nothing. Otherwise the close is read through the run's answers (C9: [closes through an answer](../../shared/run-split-holds.md#closes-through-an-answer)) and the books through them too. Then, when there is no cycle, the step is due or the run holds no share, and `stopForFills` says he deleted fills today that are not booked again → `deleted-fills`: the run line and the reason, once a day (kind `vr-held`).
1. No cycle yet: held (see [the hold](capture.md#waiting-fills-hold-the-next-cycle-step)) → the hold message; no usable close → the data-error message; no share (`shares <= 0`) → the buy instruction with the initial stock amount as target; otherwise cycle 1 opens.
2. The latest cycle is not due and no `vr-cycle` day notice records the cycle started on its `startDate` (a notice that could not be recorded: the claim is dropped when no copy was recorded, so the next run sends it) → the cycle's message is built from the stored row and sent; with no usable close nothing is sent, and no warning (the books are read and nothing is written). The claim comes before the send, so a crash between the claim and the record (rare) loses the notice: the claim row stays and nothing is sent again. A crash between the cycle row and the claim leaves no notice row, so this step sends the message on the next run. The check comes before the hold (step 5), so it renders the stored ladder even while fills wait; `sendVrLadderAgain` does not read the hold either (when the cycle is due, `sendVrToday` runs `processVrRun`, which honors it).
3. The latest cycle started today or later → nothing (so a cycle never opens twice on one day).
4. Not due and shares held → nothing.
5. Held → the hold message; a held due step also carries `dueOn` (the scheduled start + 14) and `reanchorOn` (+ 28), which the message names from the due day on (ruling 5). The hold's cause (waiting fills, a photo naming no run, a photo pinned to this run) picks its wording ([the hold](capture.md#waiting-fills-hold-the-next-cycle-step)).
6. No usable close → `vr-warn-data-error`.
7. Not due (and no share) → the buy instruction with the cycle's V as target.
8. Due → the next cycle opens (`vrCycleRepo.open` answers the inserted row, which the decision carries).

The outcomes are `vr-buy`, `vr-cycle`, `vr-held`, `needs-close`, `deleted-fills` and nothing; the hold is checked before the close, so a held run with a stale close gets the hold message only. Nothing is written but a cycle row and its deposit movement. A cycle message is rendered with `schedule`: `short` when the cycle started after its scheduled start (the next is due on the original schedule, scheduled start + 14), `reanchored` when its scheduled start is past the previous cycle's + 14 (the next is due on its scheduled start + 14), nothing for an on-time cycle. A cycle opened with no share, or one whose run holds none now, shows the buy instruction in place of the ladder.
- Code: `apps/server/src/pipeline/vr-day-decide.ts` (`decide`, `Decision`, `Held`, `NEEDS_CLOSE`, `DELETED_FILLS`), `apps/server/src/domain/split-open.ts` (`openSplitFor`), `apps/server/src/domain/today-fills.ts` (`stopForFills`)
- Tests: `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`, `apps/server/test/vr-day-failures.test.ts`

## The messages go out once a day
A run's `vr-held` message (the waiting-fills or question hold, or deleted fills) goes out once per run and New York day, and a cycle's message once per cycle, through `sendVrNoticeOnce`: the row is the claim. Under the run's lock it reads `vrDayNoticeRepo.has(run, day, kind)` and, when the row is not there, puts it; the lock is let go before the send (a slow Telegram call never holds the run). Two morning runs at once therefore send once. When the broadcast recorded no copy of the notice (`recorded` is 0), or the send throws, the row is dropped (`vrDayNoticeRepo.drop`), so the next run sends it again. The day of a held message is today; the day of a cycle message is the cycle's `startDate`, so a cycle's message goes out once per cycle (the migration marked every cycle open before the deploy). A ladder sent again after a split stop (`sendVrLadderAgain`) passes `force`: it sends whatever the row says, takes no claim and puts the row when a copy was recorded. The buy instruction has no mark.
- Code: `apps/server/src/pipeline/vr-day-notices.ts` (`sendVrNoticeOnce`, `dropClaim`, `scheduleOf`, `storedScheduleOf`), `apps/server/src/pipeline/vr-day.ts` (`processVrRun`, `sendVrOrder`)
- Tests: `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day-notices.test.ts`, `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`

## A split stops the run, and the ladder goes out again
A split [pauses the run](../../shared/split-pause.md#pausing): the morning job neither rolls it nor sends for it until the owner answers or resumes, and the books are not changed by the pause. After the act `sendVrToday` answers about today, in this order:
1. Not active, or a split still open → `inactive`. No cycle → `nothing-due`.
2. A cycle step is due: the old ladder is never sent. On a trading day from 07:30 to the close the morning's step runs (`sent` when a cycle opened); at any other time `step-due`, and the next morning rolls. A pending split of the ticker keeps the step back (`prices-pending`), and deleted fills do too (`deleted-fills`).
3. Mid-cycle, `sendVrLadderAgain`, at any hour: [`stopForFills`](../../shared/split-resume.md#the-fills-of-the-day) (a fill of today, booked or waiting, or deleted fills) sends nothing and answers with the voided rungs in the terms after the split. After a "no split" of today it stops nothing: the old orders stand.
4. A pending split, or no close → `prices-pending`, `no-close`.
5. Else the cycle's message goes out again, beginning with `today-same` after a "no split".

Whatever keeps the ladder back in 3 or 4 sets `orders_wait` on the run's newest split event. The morning job serves an active run in mid-cycle with that mark by the same steps 3 to 5, and every ladder or buy instruction that was recorded clears the mark, so one ladder goes out after a split, and a failed send is tried again.
- Code: `apps/server/src/pipeline/vr-send-today.ts` (`sendVrToday`), `apps/server/src/pipeline/vr-day.ts` (`sendVrLadderAgain`, `sendWaitingLadder`, `sendVrOrder`, `ladderMustWait`, `answeredToday`)
- Tests: `apps/server/test/vr-split-rows.test.ts`, `apps/server/test/vr-send-today.test.ts`, `apps/server/test/vr-split-orders.test.ts`, `apps/server/test/vr-split-lock.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## Cycle 1
Cycle 1 opens on the first morning that finds shares held, nothing waiting and a usable close. Its row: `seq` 1, scheduled start and start date today, V the initial stock amount, the band of that V with the run's `bandPpm`, opening shares and opening Pool the books of that moment, the buy budget `Pool × spendLimitPpm`, the buy and sell lots of the opening shares, `prev_close`, `eval_cents` and `pool_before_cents` null, the run's G and formula, deposit 0 and no deposit movement whatever the setting (the opening cash is the first money in; deposits start with cycle 2), and `open_fill_id` the highest fill id of the run (0 for none).
- Code: `apps/server/src/pipeline/vr-day-decide.ts` (`decide`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`)
- Tests: `apps/server/test/vr-day.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Starting a run)

## Rolling a cycle and the schedule
A cycle lasts 14 calendar days (`VR_CYCLE_DAYS`) from its scheduled start: it shows as ending on scheduled start + 13 and the next is due on scheduled start + 14 (`cycleDue`: today on or after it). The job runs on trading days only, so a due day that is a holiday opens on the next trading day, and the schedule stays anchored: the new cycle's scheduled start is the previous one + 14 (`nextScheduledStart`), not the day it opened. When today is 28 or more days after the previous scheduled start (the job ran 14 or more days past due: the server was down, the run paused or held), it rolls once and re-anchors on today. A hold past the due day names both days (`vr-cycle-held-overdue`: the step has been due since the due day; held still on the re-anchor day, the schedule restarts from the day it clears and the deposits of the skipped cycles are not booked), a roll under the anchor says the cycle is short (`vr-cycle-short`) and a re-anchored roll says the schedule moved (`vr-cycle-reanchored`).

At the roll, with C the usable close and the books as of then: `E = roundDiv(shares × C, 100)` cents; next V from the Pool before the deposit (next section); D the run's `cycleDepositCents`; the opening Pool is `Pool + D`; the band comes from the new V, and the buy budget from the opening Pool. The row records `prev_close` C, `eval_cents` E, `pool_before_cents`, G, formula, `deposit_cents` D, `v_kept`, the opening shares, the lots and `open_fill_id` (the highest fill id). One transaction writes the cycle row and, when D is not 0, a cash movement of kind `deposit` (D > 0) or `withdraw` (D < 0) dated today and carrying the cycle's id.
- Code: `packages/strategies/src/value-rebalancing.ts` (`cycleDue`, `nextScheduledStart`, `VR_CYCLE_DAYS`), `apps/server/src/pipeline/vr-day-decide.ts` (`decide`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`), `apps/server/src/domain/vr/view.ts` (`cycleView`)
- Tests: `apps/server/test/vr-day-schedule.test.ts`, `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-hold.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Each cycle)

## Next V
With V the current cycle's V, Pool the Pool before the deposit, E and D as above:
- `basic`: `V + roundDiv(Pool, G) + D`;
- `skill`: the basic result plus `(E − V) ÷ (2√G)`, worked out in integers as `floor((isqrt(floor((E − V)² ÷ G)) + 1) ÷ 2)` with the sign of `E − V`.

When the result is 0 or less (a large withdrawal can do that, and so can a Pool that is negative before the deposit, whose `roundDiv(Pool, G)` is negative) V is kept: the cycle stores the old V with `v_kept` true and the message says so.
- Code: `packages/strategies/src/value-rebalancing.ts` (`nextV`, `isqrt`)
- Tests: `packages/strategies/test/value-rebalancing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Each cycle, Worked examples, Owner's rulings 1)

## Band and buy budget
`min = roundDiv(V × (1000000 − bandPpm), 1000000)` and `max = roundDiv(V × (1000000 + bandPpm), 1000000)`, both in cents and stored on the cycle. The buy budget is `roundDiv(Pool × spendLimitPpm, 1000000)` of the opening Pool, and 0 when that Pool is 0 or less.
- Code: `packages/strategies/src/value-rebalancing.ts` (`vrBand`, `buyBudgetCents`)
- Tests: `packages/strategies/test/value-rebalancing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Each cycle)

## Lots
The ladder has at most 30 rungs a side (`VR_MAX_RUNGS`), and the lot (shares per rung) is the smallest whole number with which 30 rungs cover a 30% move (`VR_LADDER_COVER_PPM` 300000) from the first rung: with n the opening shares, buy lot `ceil(3n ÷ 203)` and sell lot `ceil(3n ÷ 377)`, each at least 1 (and 1 for n of 0 or less). Both lots are stored on the cycle.
- Code: `packages/strategies/src/value-rebalancing.ts` (`buyLot`, `sellLot`, `VR_MAX_RUNGS`, `VR_LADDER_COVER_PPM`)
- Tests: `packages/strategies/test/value-rebalancing.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (The ladder, Owner's rulings 5)

## Buy rungs
The ladder is fixed by the cycle row: computed when needed, never stored. Buy rung k (from 0) buys one lot at `min ÷ (n + k × lot)` cents, truncated to the cent (a buy price is never rounded up). The side ends before a rung priced at 0 or whose cost (price × lot; fees left out) would take the running total over the smaller of the cycle's buy budget and its opening Pool, after the first rung priced at or below 70% of the first rung, or at 30 rungs. There is no buy rung when n is below 1.
- Code: `packages/strategies/src/value-rebalancing.ts` (`buyRungs`)
- Tests: `packages/strategies/test/value-rebalancing-ladder.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (The ladder, Worked examples)

## Sell rungs
Sell rung k sells one lot at `max ÷ (n − k × lot)` cents, rounded up to the cent (a sell price is never rounded down). The side ends before a rung that would leave less than one share (the ladder never sells the run out: its rungs total at most `n − 1` shares; [the page applies the same cap to the shares held now](#what-is-left-of-the-ladder), so the sell rungs left may end in a partial rung after that trim), after the first rung priced at or above 130% of the first rung, or at 30 rungs. There is no sell rung when n is below 2 or max is below 1 cent.
- Code: `packages/strategies/src/value-rebalancing.ts` (`sellRungs`)
- Tests: `packages/strategies/test/value-rebalancing-ladder.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (The ladder, Owner's rulings 2 and 4)

## What is left of the ladder
The fills that count against a cycle's ladder and budget are those booked after it opened (`id > open_fill_id`) and dated on or after its start date: an opening buy already booked on the start day, or a fill typed later with an earlier date, uses no rung and no budget. Their bought shares use up the buy rungs in order and their sold shares the sell rungs, the two sides apart; a partly filled rung shows its remaining shares. `buyTotal` and `sellTotal` are the rung counts the cycle opened with. There is no ladder when the run has no cycle, the cycle opened with no share (until the next cycle) or the run holds no share now. The sell rungs left are also cut to the cap of the opening ladder on the shares held now, which leaves at least one share (rungs may total at most `shares − 1`): the last rung is dropped, or shortened to what is left of the cap (the sell rungs left may end in a partial rung, with fewer shares than the lot), so an edit or a late sell that left fewer shares than the cycle opened with never makes the ladder offer more than the run holds (no sell rung with 1 share). The zero-share tests of the view read `<= 0`. The budget left is `max(0, budget − cost of the counted buys)`, null with no cycle. The page, `/orders` and the cycle message read the same ladder. A cycle opened before a split answer is read through it: [The VR reading](../../shared/run-split-holds-books.md#the-vr-reading).
- Code: `apps/server/src/domain/vr/view.ts` (`cycleFills`, `ladderOf`, `buildVrDetail`), `apps/server/src/domain/vr/drift.ts` (`countsInCycle`), `apps/server/src/domain/vr/split-read.ts` (`cycleThroughAnswers`, `cycleFillsThroughAnswers`), `packages/strategies/src/value-rebalancing.ts` (`remainingRungs`, `sharesInCycle`, `spentInCycleCents`)
- Tests: `apps/server/test/vr-view.test.ts`, `apps/server/test/vr-split-read.test.ts`, `packages/strategies/test/value-rebalancing-ladder.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (The ladder: During the cycle)

## The buy instruction
While the run holds no share it is told to buy `floor(target × 100 ÷ last close)` shares (0 when the close or the target is 0 or less), the order type being the owner's choice. The target is the initial stock amount before cycle 1 and the latest cycle's V after it. The morning job sends it on the days the decision above says; when shares go back to 0 after cycle 1 the cycles keep rolling on schedule with E = 0 and no ladder, and the cycle message carries the instruction instead. The run page shows it while the run holds no share and a close is stored (the ticker's newest stored close, whatever its date).
- Code: `packages/strategies/src/value-rebalancing.ts` (`buyInstructionShares`), `apps/server/src/domain/vr/view.ts` (`buildVrDetail`), `apps/server/src/pipeline/vr-day.ts` (`renderVrCycleMessage`)
- Tests: `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-view.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Starting a run)

## Known limits
- A hold or a downtime cleared 28 or more days after the cycle's scheduled start (14 or more days past due) moves the schedule to that day, and the deposits of the skipped cycles are not caught up: `docs/superpowers/followups/2026-11-26-vr-capture-followups.md`.
- The buy instruction has no once-a-day guard: a manual second run of the pipeline sends it again (same followups file).
