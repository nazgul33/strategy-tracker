# The T at which an Infinite Buying run enters reverse mode — Design

Owner's request, 2026-12-03; decisions taken with the owner in conversation the same day.

## Intent and why

Reverse mode starts when T rises above N − 1 (N: the run's splits), a fixed line of the V4.0 method
(`docs/superpowers/specs/2026-11-28-ib-v4-method.md`). The owner wants to set that line per run and
per simulation, to enter reverse mode earlier, and to change it on a running run with a clear warning
when the change would put the run into reverse mode at once.

## Goals

- A setting "Reverse mode starts above T" (the *reverse threshold*) on an IB run's create form, its
  settings modal and the simulator's form.
- A change on a running run applies from a day onward; the mornings before it keep the value they had.
- When a change would put today's plan into reverse mode (or take it out), the owner is told and chooses
  when it takes effect.
- The simulator takes the same setting.

## Non-goals

- No change to the cash trigger of reverse mode (cash below one split's worth enters reverse whatever
  the threshold).
- No change to how reverse mode trades once entered, nor to the reverse-exit price test.
- No mid-run change of the threshold inside a simulation.

## Anti-goals

- A change must never rewrite the mode of a morning before the day it takes effect.
- A closed cycle never changes.
- Orders are never sent by themselves except when the owner chooses "enter reverse mode now and resend".

## The owner's decisions

1. **Applies from a day forward (option A).** A cycle keeps the threshold it opened with and a list of
   later changes, each with the day from which it applies; the replay uses, for each morning, the value
   that applies to it.
2. **One decimal place.** The value is a number with one decimal (e.g. 17.5), stored in tenths.
3. **Range.** N/2 ≤ value < N (for N = 20: 10.0 to 19.9). Default N − 1, so existing runs and sims
   behave exactly as today.
4. **The choice when a change flips today's mode.** When saving a new value would put the order day's
   plan into reverse mode (or take it out of reverse mode) compared with the current value, the owner is
   warned and chooses:
   - **"Enter reverse mode now and resend orders"** (or "Leave reverse mode now and resend orders"):
     the change applies from the order day; the order day's plan is computed with the new value and, when
     orders were already sent for that day and differ, they are sent at once as a replacement
     (`sendChangedOrders` with `onlyReplace`; when none were sent, nothing is sent and the page shows the
     orders as not sent).
   - **"Start from the next trading day"**: the change applies from the trading day after the order day;
     today's orders stand, nothing is sent.
   - Cancel: nothing is saved.
   When the change does not flip the order day's mode, it saves at once and applies from the order day
   (no question; the page's `sent` says whether the shown orders differ, as after any settings change).

## How it works (builder's calls marked)

- **The rule.** In the replay (`ibReplay`), "T above N − 1" (`cmpFrac(t, n - 1) > 0`) becomes "T above
  the threshold that applies to the morning", and the reverse exit's "T at or below N − 1" uses the same
  value. The explanation steps that print `tMax` print the threshold. Fractions are compared exactly
  (tenths against T's fraction), no float.
- **Storage (builder's call on names).** `ib_runs` gains the run's current value (tenths, nullable =
  N − 1 for runs created before); `ib_cycles` gains the value the cycle opened with; a new table holds a
  cycle's changes (`cycle id`, `effective_on`, value in tenths; one row per cycle and day, a later change
  for the same day replacing it). A new cycle opens with the run's current value. A migration, plain
  `drizzle-kit generate` output, pinned.
- **The order day** is `orderDay(now)` (before 16:00 New York on a trading day: today; otherwise the next
  trading day). "Next trading day" in the choice is the trading day after it.
- **The warning check (builder's call on the route).** A read-only request computes the order day's plan
  with the proposed value (under the run lock, nothing written) and answers whether its mode differs from
  the current plan's (`entersReverse` / `leavesReverse`, with T and the reverse day). The settings modal
  calls it before saving and shows the choice only when the mode flips.
- **Splits change.** Changing the splits re-validates the threshold against the new N; a value left
  empty follows N − 1 of the new N. (Splits stay frozen per cycle as today, so a splits change applies
  from the next cycle; the threshold change applies as above.)
- **Log check and engine version.** A logged row's state records the threshold it was computed with; the
  re-check (`checkLog`) re-judges a row with the value that applied to its morning, so old rows check
  clean. Old rows without the field are read as N − 1. `IB_ENGINE_VERSION` is raised only if a logged
  figure's meaning changes (builder's call).
- **Simulator.** `IbSimInput.settings` gains the value (default N − 1); the sim form shows it; a sim has
  one value for every cycle. The parity test covers a non-default value.
- **Copy.** English and Korean for every new web string ("Reverse mode starts above T", the range
  error, the warning and its buttons); Telegram texts that print the threshold in an explanation take the
  value. Example warning: "With 17.0, today's plan enters reverse mode (T is 17.6)."

## Calls made after the builder check (the owner checks these while reading)

1. **The log check of a re-planned day.** A logged row's state records the threshold it was computed
   with, and `checkLog` re-judges the row with that recorded value (a row is checked against the rules as
   they stood when it was written); only a row without the field (written before this change) uses the
   value the change list gives for its morning, which is N − 1 for every run before this change. So the
   04:30 row of a day re-planned "now" still checks clean, and so does the `resend` row sent after it.
2. **Empty means N − 1 of the cycle's own N.** The run, each cycle and each change row store the value in
   tenths or null; null is N − 1 of the cycle the morning belongs to. A value is checked against the
   current cycle's N (it applies there now) and against the splits the run will open its next cycle with;
   a value that does not fit both is refused with the field's error (e.g. N 20 → 40 with 30.0: refused
   while the current cycle has N = 20; leave it empty, or set it after the new cycle opens).
3. **A new change cancels later ones.** Saving a change deletes the cycle's change rows dated after the
   new one's day, so the run's current value and what the replay uses never drift apart.
4. **Who gets the question.** Only an active run whose order-day plan is not blocked gets the "now / next
   trading day" question when the mode flips. For a paused or closed run, or a blocked plan, the change
   saves silently from the order day and nothing is sent.
5. **A save that changes other fields too.** The check runs with the whole proposed save (so a fee-rate
   change that moves the cash trigger is seen too); the "now / next trading day" choice applies to the
   threshold only, and the other fields behave as today.

## Approaches considered

- **A. From a day forward, with a per-cycle list of changes** (chosen).
- **B. The whole current cycle replayed with the new value** (as the fee rate): simpler, but rewrites the
  cycle's past modes. Rejected.
- **C. Only from the next cycle** (frozen like splits): safest, but no immediate effect. Rejected.

## Constraints

- No float; the threshold in tenths, compared exactly with T.
- Files under about 300 lines; `packages/*` never import `apps/*`.
- Every existing test and the smoke pass unchanged with the default value; new tests for a non-default
  value, a mid-cycle change applied today, one applied tomorrow, the log check of rows on both sides of a
  change, the warning route, and the sim.

## Left to the builder

- Column, table and route names; whether the warning check is its own route or a `dryRun` of the
  settings route.
- How the settings modal lays out the choice.
- Whether the run page's summary shows the threshold.
