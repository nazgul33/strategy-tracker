# The reverse threshold of an Infinite Buying run: followups

Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md`. Plan: `docs/superpowers/plans/2026-12-03-ib-reverse-threshold.md`.

The T above which an IB run enters reverse mode is a setting of the run, in tenths of T (175 is 17.5; empty, stored as null, is N − 1, the old rule). Each cycle opens with the run's value and keeps its own list of later changes (`ib_reverse_changes`, each dated from a day), so that the replay reads the value of each morning and a change never rewrites an earlier morning. A save that would put the order day's plan into (or out of) reverse mode asks the owner whether to do it now and send the orders again, or from the next trading day (`POST /api/ib/runs/:id/settings/check`, and the save's `reverseFrom`); the log check judges a row with the value the row was written with; the simulator takes the value as a setting. The smoke step is `scripts/e2e-ib-reverse.ts`, the last Infinite Buying step.

## Deploy notes

- Migration `0036_ib_reverse_threshold.sql` applies at start: `reverse_above_tenths` (nullable INT) on `ib_runs` and `ib_cycles`, and the table `ib_reverse_changes`. Existing runs and cycles read null, which is N − 1, so every run, log row and simulation behaves as before; no row of `ib_reverse_changes` exists until an owner saves a value.
- No setting, environment variable or wiring changes in `main.ts`. The new routes (`POST /api/ib/runs/:id/settings/check` and the save's `reverseFrom`) need the session like the rest of `/api`; the save moved with the check route from `http/routes/ib.ts` into `http/routes/ib-settings.ts`, and still answers 204 when `reverseFrom` is absent.
- `IB_ENGINE_VERSION` stays 4. A new log row's state carries `reverseAboveTenths` (the value the plan's morning used, resolved) and `checkLog` reads it; a row written before this change has none and is read with the schedule stored now, which for every run before this change is N − 1.
- The web modal now calls the check before every save of an active run (the owner's ruling), so a settings save of an active run is two requests (the check, then the save); a paused or closed run saves in one.

## Where the build departs from the design

The plan's two sections ("Where the design and the code disagree" and "Builder's calls") were built as written, with these differences and additions:

- Every new field is optional and is written to a wire object only when it is not the default, so that the existing whole-object comparisons hold: `IbSettings.reverseAboveTenths`, `IbCycleParams.reverse`, `IbMorning.reverseAboveTenths`, the run view's `settings.reverseAboveTenths` and the explanation's `above`. The one field always written is the logged plan's `reverseAboveTenths`.
- `tMax` in the explanation stays a number when the threshold is whole and is the text `'17.5'` otherwise; the Telegram reason line and the web reason have the new keys `ib-why-t-above` and `ib.reason.tAbove` for a set value and keep their text for the default.
- The change rows' repository is `db/repos-ib-reverse.ts` (`repos-ib.ts` was 264 lines), and the write of a change sits inside `ibRunRepo.updateSettings` (one transaction with the run's value and the cycle's fee rate), which gained an optional `change`. `ibCycleRepo.deleteById` deletes the cycle's change rows with it.
- `updateIbSettings` gained an optional `honours` parameter, read under the save's own lock (`reverseChoiceApplies`), so that "only an active run whose order-day plan is not blocked gets the choice" is judged on the run as it stood when the save began, without a reentrant lock.
- A save while the latest cycle has ended (waiting to be settled, or out of funds) writes no change row, only the run's value, which the next cycle opens with (a fix after review: a row on an ended cycle would be a change to a closed cycle).
- The save's value is checked against the current cycle's N and against the splits the save sets (`checkReverseFits`), also when the body carries no threshold: a save that changes `splits` alone is refused while the run holds a value that does not fit them.
- The sim (`ib-sim-parts.ts`) needed one line, the first cycle's row; the run row already spreads the settings. `ib-sim-parity.test.ts` moved its comparison block into a local helper, `expectParity(sim, real)` (two arguments, not three: the story was never read), called by the existing test and the new one with a non-default value; the lines are moved, not edited.
- The web modal has its own field (it does not use `IbSettingsFields`) and takes `cycleSplits` from `detail.cycle.splits`; `saveSettings` in `api.ib.ts` resolves `undefined` on a 204 and `{ resent }` on a 200, which keeps its existing test unchanged. The cycle-fit check of the modal runs only when the key is to be sent.
- The smoke's days are not before 2027-02-02. The brief asked for four trading days after the candles step's last and before 2027-02-02, but the candles step's own days are 2027-02-23 to 2027-03-11 (the Infinite Buying steps run before the candle story, whose clock starts at 2027-02-02), so no such days exist; the step uses the four trading days after it, 2027-03-12, 2027-03-15, 2027-03-16 and 2027-03-17, and a fifth date (2027-03-18) only as the day a change is dated. The step's clock is its own, its ticker (IBRV) is read by nothing after it, and the price-bars story that follows passes unchanged. The same departure is recorded in the stage 3 followups for day 13 of the candles story.
- One existing test file changed, as the owner's ruling allowed: `apps/web/src/components/ib/IbSettingsModal.test.tsx` expects the check request in front of the save in two cases ("posts the unchanged settings with the cost rate" and "sends every setting in ppm and cents"). No existing smoke assertion changed.
- The step's Telegram messages are compared whole for the replacing message of day 2 (every line from the catalog, the short-closes warning included: only two or three closes are stored on those days); the message of day 3 is compared whole from the head through the books and by its order lines and warning (its ladder rows come from the engine's own ladder, which the step does not recompute).

## Known limits

- With a "next trading day" change pending, saving the same value again cannot bring it to today: the save writes the run's value at once while the row is dated the next day, so the run already reads the new value, the modal sends the key only when the field differs from the run's value, and a save with no key never writes or moves a row. Save another value first, then the one wanted.
- The reason line ("because T went above 17.4") names the value of the plan's morning, not the one on the morning reverse mode was entered on: after a change in the middle of a reverse stretch the later days name the newer value.
- The check may freeze the next cycle: like every read of a run it runs `ensureCycle`, so pressing Save on a run whose cycle has ended and can be followed opens the next cycle at that moment (nothing else is written).
- A value that does not fit the splits of the next cycle is refused, not deferred: N 20 → 40 with 30.0 is refused while the current cycle has N = 20 (leave it empty, or set it after the new cycle opens).
- A flip caused only by the fee rate (a save with no threshold in it, whose new fee rate tips the cash trigger) still asks the question with the threshold's wording ("With {value}, ... (T is {t})", naming the unchanged value), and "Start from the next trading day" defers nothing then: the fee rate applies at once, because the choice applies to the threshold only (spec Call 5).
- After a "now" save the save's lock is released before `sendChangedOrders` takes its own: another write (a settle, a typed fill) can land between them and the orders sent are the plan as that read finds it. It is the gap every settle, resend and confirm path has; the run page's `sent` says whether the orders at the broker still match.
- A change from "now" sends only a replacing list: with no orders sent for the day nothing is sent and the page shows the orders as not sent; with orders equal to the last sent ones nothing is sent. The answer's `resent` is false then, and the owner presses "Resend" if needed.
- The simulator has one value for the whole run (no change in the middle of a simulation, by the spec).

## What is left open

- A change of the threshold has no history view on the run page: the rows of `ib_reverse_changes` are read by the replay and the log check only. The run page's summary shows neither the threshold nor a pending change; the settings modal shows the run's value and the plan's explanation prints the plan's morning's.
- A way to take back a pending "next trading day" change without saving another value (see the first known limit).
- The settings modal could word the fee-only flip without the threshold (the cash trigger's own wording) if the owner finds the present one confusing.
- The check route runs the whole replay for the proposal on every Save of an active run; not measured on a long run.

## The smoke's assertion counts

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: 1282 assertions before the step, 1318 after (36 new, all in `scripts/e2e-ib-reverse.ts`); every earlier assertion is unchanged.
