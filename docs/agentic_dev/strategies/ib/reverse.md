# IB: Reverse settings
Scope: the reverse threshold and the price trigger of an Infinite Buying run: their range, their three stores and the cycle's schedule, the save and its change rows, the settings check and `reverseFrom`, taking back a pending change, the run detail's `reverse`, what the plan, the log and the message carry, the simulator's values, and the web fields and question.
Read with: [Engine](engine.md), [Day log](day-log.md), [States](states.md#mode).
Main code: `packages/strategies/src/ib/reverse.ts`, `apps/server/src/domain/ib/reverse-change.ts`, `apps/server/src/domain/ib/runs.ts`, `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/domain/ib/reverse-take-back.ts`, `apps/server/src/domain/ib/reverse-view.ts`, `apps/server/src/domain/ib/plan-blocked.ts`, `apps/server/src/http/routes/ib-settings.ts`, `apps/server/src/db/repos-ib-reverse.ts`, `apps/web/src/components/ib/IbSettingsModal.tsx`

## The threshold and the price trigger
The reverse threshold of an IB run (`reverseAboveTenths`) is in tenths of T: 175 is 17.5. The replay compares T with it exactly, `t.num * 10` against `tenths * t.den` in bigint, no float anywhere. It is the T above which a morning enters reverse mode and, while T is above it, keeps reverse mode on (one of the three stay conditions: [reverse mode](engine.md#reverse-mode-entry-stay-and-exit)); the way reverse mode trades and the price test do not read it.

Range for N splits: 5 × N ≤ value ≤ 10 × N − 1 (for N = 20: 10.0 to 19.9, `reverseFits`). Null is N − 1 of the cycle the morning belongs to, so every run and cycle made before migration `0036` behaves as it did.

The price trigger (`reverseOnPrice`) is a boolean, off by default: when on, a morning also enters reverse mode on a last close below `average × (1 − accepted volatility range)`. It is stored and changed the same way, beside the threshold, by `reverse_on_price` (BOOLEAN NOT NULL DEFAULT false, migration `0037`; every earlier run, cycle and row reads false).
- Code: `packages/strategies/src/ib/reverse.ts` (`reverseFits`, `tenthsText`), `packages/strategies/src/ib/math.ts` (`cmpTenths`), `packages/strategies/src/ib/types.ts` (`IbSettings`)
- Tests: `packages/strategies/test/ib-reverse.test.ts`, `packages/strategies/test/ib-replay-reverse.test.ts`, `packages/strategies/test/ib-replay-price.test.ts`, `apps/server/test/migration-sql-ib-reverse.test.ts`, `apps/server/test/migration-sql-ib-reverse-price.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` (The owner's decisions), `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (4. The price-trigger checkbox (#217))

## Three stores
Each store holds a tenths integer or null and a box:
- `ib_runs.reverse_above_tenths`: the run's current value, which the next cycle opens with (`nextCycle` copies it and the box).
- `ib_cycles.reverse_above_tenths`: what the cycle opened with, frozen with it.
- `ib_reverse_changes` (`run_id`, `cycle_id`, `effective_on`, `reverse_above_tenths`, `reverse_on_price`; unique by cycle and day): a change made inside a cycle, from that day on, null being N − 1 again, each row a snapshot of both values from its day. The table holds an IB run's changes of the reverse threshold. It is read with the run by `loadIbParts` as `parts.reverseChanges`.

No cycle is reopened (an ended cycle is locked, see [writes.md](writes.md#the-lock-beginwrite-and-landing)), so no change row ever moves from one cycle to another: the rows of a cycle stay with it.
- Code: `apps/server/src/db/schema-ib.ts` (`ibReverseChanges`, `ibCycles`, `ibRuns`), `apps/server/src/db/repos-ib-reverse.ts` (`listForRun`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/cycles.ts` (`nextCycle`)
- Tests: `apps/server/test/db-ib-reverse.test.ts`, `apps/server/test/ib-reverse-load.test.ts`, `apps/server/test/http-ib-runs-price.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (Storage of the two reverse settings (decided here))

## The cycle's schedule
The threshold above which a morning enters reverse mode, and whether the price trigger applies to it, are the cycle's schedule: the values the cycle opened with and the cycle's rows of `ib_reverse_changes`. `reverseAboveOn` and `reverseOnPriceOn` give, for a morning, the last change dated on or before the morning, else the opening value, null meaning N − 1 and an absent box meaning off. So a change never rewrites the mode of an earlier morning.

`reverseScheduleOf` turns the cycle row and its change rows into the schedule; it answers none for a cycle that opened with no value and no box and has no row of its own, so a default cycle's params carry no schedule. On the server `rawReverseOn` and `rawOnPriceOn` read the raw values of a day, and `resolveTenths` is the one place that turns a null into N − 1.
- Code: `packages/strategies/src/ib/reverse.ts` (`reverseAboveOn`, `reverseOnPriceOn`, `IbReverseSchedule`), `apps/server/src/domain/ib/reverse-change.ts` (`reverseScheduleOf`, `rawReverseOn`, `rawOnPriceOn`, `resolveTenths`), `apps/server/src/domain/ib/load.ts` (`paramsOf`)
- Tests: `packages/strategies/test/ib-reverse.test.ts`, `packages/strategies/test/ib-replay-reverse.test.ts`, `packages/strategies/test/ib-explain-reverse.test.ts`, `packages/strategies/test/ib-replay-price.test.ts`, `apps/server/test/ib-reverse-load.test.ts`

## A value must fit both splits
A value is checked against the current cycle's N, where it applies now, and against the splits the save sets, which the next cycle will open with (`checkReverseFits`). A value that does not fit both is refused, not deferred: 400 `invalid reverseAboveTenths`. N 20 → 40 with 30.0 is refused while the current cycle has N = 20: leave it empty, or set it after the new cycle opens. A save that does not carry the threshold is checked with the run's stored value. `parseIbSettings` also refuses a threshold that is not a number or null, and one that does not fit the body's splits.
- Code: `apps/server/src/domain/ib/runs.ts` (`checkReverseFits`, `parseIbSettings`, `updateIbSettings`)
- Tests: `apps/server/test/ib-reverse-save.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` (Calls made after the builder check, 2)

## The save writes change rows
`POST /api/ib/runs/:id/settings` saves through `updateIbSettings`, under the run lock. It writes change rows only when the body carries a reverse key: `reverseAboveTenths` or `reverseOnPrice`, each carried only when present (`parseIbSettings` answers 400 `invalid reverseOnPrice` for a box that is not a boolean). `withChange(parts, cycle, day, carried)` answers the rows, and they are written in the transaction that writes the run's values and the latest cycle's fee rate: `ibRunRepo.updateSettings` with an `IbReverseRewrite`, `{ runId, cycleId, from, rows }`, which replaces the cycle's rows dated on or after `from` by `rows`. The fake repository applies a rewrite by the same rule, and `partsWith` applies a rewrite to the parts for the check and its replay. The day is the order day, or with `reverseFrom: 'next'` (when honoured, below) the trading day after it. A save without a reverse key never writes or moves a row (a pending "next day" change stays).
- Code: `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`, `carriedOf`, `parseIbSettings`), `apps/server/src/domain/ib/reverse-change.ts` (`withChange`, `partsWith`), `apps/server/src/db/repos-ib.ts` (`updateSettings`), `apps/server/src/db/repos-ib-reverse.ts` (`rewriteReverseChanges`), `apps/server/src/domain/ib/repo-types.ts` (`IbReverseRewrite`)
- Tests: `apps/server/test/ib-reverse-save.test.ts`, `apps/server/test/ib-reverse-save-price.test.ts`, `apps/server/test/ib-fakes-reverse.test.ts`

## The change day's row and the later rows
The row of the change day is a snapshot: the carried key's value and, for the key the save does not carry, the raw value that applies on that day in the cycle's schedule. Each later row of the cycle has the carried key overwritten and keeps its other key. A later row that then equals the row kept before it in both values (resolved threshold and box) is dropped. So a pending "next day" threshold survives a box change made today, and a threshold-only save drops the later rows it makes equal (a save of 185 deletes a pending day-5 row of 180). Nothing is written when the day's row equals what applies on that day and the cycle has no later row. A save that carries both keys overwrites both in the later rows, which all drop.
- Code: `apps/server/src/domain/ib/reverse-change.ts` (`withChange`)
- Tests: `apps/server/test/ib-reverse-save-price.test.ts`, `apps/server/test/ib-reverse-save.test.ts`

## The run's values follow the cycle's rows
The run's stored values are those of the cycle's last row, so the run's values and what the replay uses never drift apart. A save while the latest cycle has ended with no funds for the next writes no row, only the carried values on the run, which the next cycle opens with, so a closed cycle never changes. A cycle that waits to be settled (`ensureCycle`'s `waiting`) gets the row dated the order day, so that if the wait is settled as not filled the cycle goes on with the new values.
- Code: `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`)
- Tests: `apps/server/test/ib-reverse-save.test.ts`, `apps/server/test/ib-reverse-save-price.test.ts`

## The settings check
`POST /api/ib/runs/:id/settings/check` (`checkIbSettings`) takes the save's body, whole (every setting and the fee rate, with both reverse keys when present). It runs under the run lock and may freeze the next cycle as every read does; it writes nothing else. It answers 200 `{ flip: 'enters' | 'leaves' | null, deferrable, date, t, reverseDay, aboveTenths }`: whether the order day's plan would be reverse, or no longer reverse, with the whole proposed save (the threshold, the price trigger, a fee rate and the other settings, replayed with the change the save would write and the latest cycle's proposed fee rate) against the plan as it is.
- `date` is the order day; `t` and `reverseDay` are the proposed morning's; `aboveTenths` is the value that would apply, resolved.
- `flip` is null for a run that is not active and for a blocked plan (`planView` blocked: a pause, a hold, an expected split, a split block, an ended cycle, no close: `blockedNow`).
- `deferrable` is true only when `flip` is not null and the same proposal with the reverse-settings change dated the next trading day, the rest of the save as it is, gives no flip on the order day. It is false for a null flip and for a flip the reverse settings do not cause, such as a fee rate that tips stay condition 2 (the cash cannot buy one share at the last close).

Errors: 404 `not found` for no run; then 400 `invalid <field>` as the save answers it (`invalid reverseAboveTenths` included).
- Code: `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/domain/ib/settings-check.ts` (`checkIbSettings`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`)
- Tests: `apps/server/test/ib-settings-check.test.ts`, `apps/server/test/http-ib-settings-reverse.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (The check and the question)

## `reverseFrom`: from the order day, now or next
`POST /api/ib/runs/:id/settings` takes an optional `reverseFrom`, checked before the body's settings:
- absent: the change is dated the order day and nothing is sent (204);
- `'next'`: the change is dated the trading day after the order day (204);
- `'now'`: the change is dated the order day, then `sendChangedOrders(..., { onlyReplace: true })` sends the replacing orders and the answer is 200 `{ resent }`. `resent` is true when a chat got the replacing orders: not when no orders were sent for the day, nor when the orders equal the last sent ones. The orders replace the earlier ones and the reason line names the value;
- any other value: 400 `invalid reverseFrom`.

Errors in order: 404 `not found` (no run), 400 `invalid reverseFrom`, 400 `invalid <field>`, 404 `not found` (the run is gone under the lock).

The choice is honoured only for an active run whose order-day plan is not blocked (`reverseChoiceApplies`). `updateIbSettings` takes the owner's choice (`IbReverseFrom`, from the route's `reverseFrom`) and judges it itself, under its own lock, from the run as it stood before the save (`reverseChoiceApplies` and `blockedNow`). A choice that is not honoured is read as absent: the change saves from the order day and nothing is sent, so orders are never sent by themselves except when the owner chooses "now". `updateIbSettings` answers null for no run, otherwise `{ honoured, changeOn }`: `honoured` is false when the choice was read as absent, and `changeOn` is the day of the change row written, or null. The route sends the replacing orders only for `reverseFrom: 'now'` that was honoured, through [`httpNotify`](#httpnotify-one-broadcast-for-the-ib-routes-that-send). The choice applies to the two reverse settings only; the other fields of the save behave as ever.
- Code: `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`, `IbReverseFrom`, `IbSettingsSaved`), `apps/server/src/domain/ib/plan-blocked.ts` (`reverseChoiceApplies`, `blockedNow`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`)
- Tests: `apps/server/test/http-ib-settings-reverse.test.ts`, `apps/server/test/ib-reverse-save.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` (The owner's decisions, 4; Calls made after the builder check, 4 and 5)

## httpNotify: one broadcast for the IB routes that send
`httpNotify` in `apps/server/src/http/routes/ib-entries.ts` is the one `BroadcastDeps` the four IB routes that send orders use: the settings, the reference, the entries and the log routes.
- Code: `apps/server/src/http/routes/ib-entries.ts` (`httpNotify`)
- Tests: `apps/server/test/http-ib-notify.test.ts`

## The question in the settings modal
The web modal (`apps/web/src/components/ib/IbSettingsModal.tsx`) calls the check before every save of an active run, with the whole proposed body, so a fee-rate change that tips a stay condition is asked about too. Each of the keys `reverseAboveTenths` and `reverseOnPrice` is sent only when its field differs from the stored value (`apps/web/src/components/ib/ibSettingsBody.ts`; an emptied threshold is sent as null). A paused or closed run saves in one request.

The modal asks only when `flip` is not null (`apps/web/src/components/ib/IbReverseChoice.tsx`):
- "Enter reverse mode now and resend orders" (or "Leave reverse mode now and resend orders"): `reverseFrom: 'now'`;
- "Start from the next trading day": `'next'`, shown only when the check's `deferrable` is true (a missing field reads as false);
- Cancel: nothing is saved.

The modal words a flip by `deferrable` and by its own body, with no field of its own on the check. `deferrable: true` with a body that does not carry `reverseOnPrice` is the owner's question about the threshold alone (`ib.reverseChoice.enters` / `leaves`, with {value}). `false` or absent, or a body that carries the box, says that the new settings as a whole cause the flip (`ib.reverseChoice.entersSettings` / `leavesSettings`: a flip caused by the checkbox, the fee rate or several settings together). After a save the modal says `ib.settingsSavedResent` when the answer's `resent` is true, else `ib.settingsSaved`.
- Code: `apps/web/src/components/ib/IbSettingsModal.tsx` (`IbSettingsModal`), `apps/web/src/components/ib/IbReverseChoice.tsx` (`reverseChoiceWording`, `IbReverseChoice`), `apps/web/src/components/ib/ibSettingsBody.ts` (`settingsBody`), `apps/web/src/api.ib.ts` (`checkSettings`, `saveSettings`)
- Tests: `apps/web/src/components/ib/IbReverseChoice.test.tsx`, `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`, `apps/web/src/components/ib/IbSettingsModalReverseMore.test.tsx`, `apps/web/src/components/ib/ibSettingsBody.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md` (3. The wording of a flip)

## The fields on the web
The threshold field is on the create form, the settings modal and the simulator's form: one field component, `ReverseAboveField` (empty means N − 1, shown as its placeholder), with `apps/web/src/components/ib/reverseText.ts` for the input text, the range check and the tenths (a number of up to three digits with at most one decimal). The modal also checks a changed value against the current cycle's splits (`cycleSplits`: `ib.invalidReverseAboveCycle`), and names a stored value that the new split count cannot hold (`ib.invalidReverseAboveSplits`). The price-trigger checkbox ("Also enter reverse mode when the last close falls below average × (1 − accepted volatility range)", `ib.reverseOnPriceLabel`) is on the same three, one component, `ReverseOnPriceField`. The create form and the simulator's form get both through `IbSettingsFields`.
- Code: `apps/web/src/components/ib/ReverseAboveField.tsx` (`ReverseAboveField`), `apps/web/src/components/ib/ReverseOnPriceField.tsx` (`ReverseOnPriceField`), `apps/web/src/components/ib/reverseText.ts` (`parseReverseText`, `reverseInputText`, `reverseFitsSplits`), `apps/web/src/components/ib/IbSettingsFields.tsx` (`IbSettingsFields`), `apps/web/src/components/ib/IbSettingsModal.tsx` (`cycleSplits`)
- Tests: `apps/web/src/components/ib/ReverseAboveField.test.tsx`, `apps/web/src/components/ib/ReverseOnPriceField.test.tsx`, `apps/web/src/components/ib/reverseText.test.ts`, `apps/web/src/components/ib/IbCreateFormReverse.test.tsx`

## What the plan, the log and the message carry
The plan, the log state and the orders message carry the value the plan's morning used: `reverseAboveTenths`, resolved, never null in the plan. The logged state always holds it (N − 1 included); the orders message names it only when it is not N − 1 (`ib-why-t-above`), and then the plan's morning's value, not that of the morning reverse mode was entered on; a value of N − 1 is worded `ib-why-t`. `reverseOnPrice` is a boolean in the plan and the logged state holds it, false included. A day that entered or stayed in reverse mode on the price says `ib-why-price`. The words of the three lines: [the mode line](telegram.md#the-orders-message). The explanation step `reverse-entered` carries the value as `above` only when the reason is `t` and the value is not N − 1; `reverse-stay-test` prints it as `tMax`. A log row's engine version: [the engine version](engine.md#the-engine-version).
- Code: `apps/server/src/domain/ib/view.ts` (`planView`, `IbPlanView`), `apps/server/src/domain/ib/day-log.ts` (`logRow`, `ordersViewOf`), `packages/telegram/src/ib.ts` (`modeLine`), `packages/telegram/src/i18n-ib.ts` (`ib-why-t-above`, `ib-why-price`), `packages/strategies/src/ib/explain.ts` (`ibExplain`)
- Tests: `apps/server/test/ib-reverse-load.test.ts`, `packages/strategies/test/ib-explain-reverse.test.ts`, `apps/web/src/components/ib/explainReverse.test.ts`

## The simulator takes both values
The simulator takes both values as settings: `apps/server/src/sim/ib-sim-parts.ts` gives the first cycle's row the threshold and the price trigger (`firstCycleRow`), and the cycles after it open with the same ones. It has one value of each for the whole simulation, no mid-run change. The result page shows one line "Reverse mode starts above T = {value}." (`ib.sim.reverseAbove`) only for a sim with a value set, and one line "Reverse mode also starts on a close below average × (1 − accepted volatility range)." (`ib.sim.reversePrice`) only for a sim with the box on. `apps/server/test/ib-sim-parity.test.ts` pins a non-default value and a story that enters reverse mode by price against a real run.
- Code: `apps/server/src/sim/ib-sim-parts.ts` (`firstCycleRow`, `simRunRow`), `apps/web/src/pages/IbSimRun.tsx` (`reverseInputText`)
- Tests: `apps/server/test/ib-sim-parity.test.ts`, `apps/server/test/http-ib-sims-reverse.test.ts`

## Taking back a pending change
`DELETE /api/ib/runs/:id/reverse-changes/:date` (`takeBackReverseChange`, `ibReverseChangeRepo.takeBack`) answers in this order:
1. 404 `not found`: an unknown run, a run of another strategy or a date that is not a real day, before any lock;
2. 409 `ib-run-closed`: the run as read under the run lock;
3. then, under the same lock and `readLocked`, 409 `ib-cycle-closed`: the latest cycle ended with no funds for the next (one that waits to be settled is not ended);
4. 404 `not found`: no row of the latest cycle is dated `date` (a row of an earlier cycle counts as none);
5. 409 `ib-reverse-change-applies`: the row is dated on or before the order day;
6. 204.

Nothing is sent and no log row is written. One repository call deletes the row and writes both of the run's values in one transaction: the raw values the cycle's schedule without the row gives for the order day (`rawReverseOn` and `rawOnPriceOn`, so a default stays null): `ibReverseChangeRepo.takeBack(runId, cycleId, effectiveOn, runTenths, runOnPrice)`. A paused run is taken back like an active one.
- Code: `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/domain/ib/reverse-take-back.ts` (`takeBackReverseChange`), `apps/server/src/db/repos-ib-reverse.ts` (`takeBack`), `apps/server/src/domain/ib/reverse-change.ts` (`rawReverseOn`, `rawOnPriceOn`)
- Tests: `apps/server/test/ib-reverse-take-back.test.ts`, `apps/server/test/http-ib-reverse-take-back.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md` (2. The line and Take back)

## The run detail's `reverse` and the summary line
The run detail carries `reverse` (`IbRunDetail.reverse`, `reverseView`): `{ aboveTenths, isDefault, onPrice, pending }`, that is the threshold on the order day in the latest cycle's schedule, resolved (`resolveTenths`); whether the raw value is null (N − 1); the price trigger on that day; and the latest cycle's row dated after the order day as `{ from, aboveTenths, isDefault, onPrice }`, or null. For a latest cycle that ended with no funds it is the run's own value, which the next cycle opens with, and no pending.

The web shows it under the summary (`apps/web/src/components/ib/IbReverseLine.tsx`): "Reverse mode above T {value}" (`ib.summary.reverse`), "(default)", and for a pending change "from {date}: {value}" with the button "Take back". It appends "or on a close below average × (1 − accepted volatility range)" (`ib.summary.reversePrice`) while `onPrice`, and a pending change names the box ("price trigger on" or "price trigger off") only when it differs from today's. A closed run shows the pending change without the button. A 404 says `ib.summary.reverseGone`, a 409 is worded by its code, and after either the run is read again.
- Code: `apps/server/src/domain/ib/reverse-view.ts` (`reverseView`, `IbReverseView`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail`), `apps/web/src/components/ib/IbReverseLine.tsx` (`IbReverseLine`), `apps/web/src/components/ib/IbSummary.tsx` (`IbReverseLine`)
- Tests: `apps/server/test/ib-reverse-view.test.ts`, `apps/web/src/components/ib/IbReverseLine.test.tsx`, `apps/web/src/pages/IbRunReverse.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md` (2. The line and Take back)

## Measured speed of the settings check and cycle routes
The settings check and the cycle view routes run with no speed-up: on a run whose one cycle has 730 trading days, `scripts/measure-ib-routes.ts` times every one of them under the owner's bar of 500 ms a request (the numbers: `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`, "Measured"). No `listLight(runId, from?)`, `cycleDayPage` or skipped second replay exists; if a route is over the bar on a run of another shape, those are the levers the spec lists.
- Code: `scripts/measure-ib-routes.ts` (`BAR_MS`)
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md` (4. Measuring and the 500 ms bar)

## Known limits
- With a "next trading day" change pending, saving the same value again cannot bring it to today (the run already reads the new value, so the modal sends no key): take the change back or save another value first: `docs/superpowers/followups/2026-12-03-ib-reverse-threshold-followups.md`.
- After a "now" save the save's lock is released before `sendChangedOrders` takes its own, so another write can land between them: `docs/superpowers/followups/2026-12-03-ib-reverse-threshold-followups.md`.
- The summary line shows one pending change; a database edited by hand with two would show the first: `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`.
- The timing numbers are for one shape of run (one cycle, 730 days, one `morning` row a day) and one request at a time: `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`.
