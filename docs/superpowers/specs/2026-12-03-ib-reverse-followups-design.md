# The reverse-threshold follow-ups and the timings of the IB routes — Design

Issues #213, #214, #215, #216 and #209, 2026-12-03; the owner's decisions taken the same day. Earlier design:
`docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md`; what it left open:
`docs/superpowers/followups/2026-12-03-ib-reverse-threshold-followups.md` and
`docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`.

## Intent and why

The reverse threshold of an Infinite Buying run is built. Five things were left open:

- The owner cannot see the threshold or a pending "next trading day" change on the run page, and cannot take a pending change back
  (#213). Saving the same value again does nothing, because the settings modal sends the key only when the field differs from the run's
  value.
- Taking back the answer a cycle ended on deletes the empty next cycle and its change rows. The run's value and the reopened cycle's
  schedule can then differ (#213).
- A flip caused by the fee rate alone is worded with the threshold (#214).
- Two kinds of route were never timed on a long cycle: the settings check (#215) and the cycle view (#209).
- Nine small findings from the reviews of PR #212 (#216).

## Goals

- One line under the run summary's figures shows the threshold in effect today and any pending change. The line has a "Take back"
  button for the pending change.
- When an empty latest cycle is deleted to reopen the earlier one, the reopened cycle keeps the deleted cycle's threshold changes.
- The question about a flip names its cause: T and the threshold, or the cash trigger.
- A measurement script times the settings check and the three cycle routes on a run that has one cycle of 730 trading days. Only a
  route over the bar of 500 ms is optimized. The numbers go into the followups file.
- The nine minors of #216.

## Non-goals

- No history list of a run's threshold changes. The line shows today's value and the pending change only.
- No change to the threshold rule, the replay, the log row's fields or `IB_ENGINE_VERSION` (stays 4).
- No search or date jump in the cycle view, and no cache that outlives a request.
- Routes under the bar are not optimized.
- The measurement script is not part of the smoke.

## Anti-goals

- Taking back a change never sends orders.
- Taking back never touches a change that applies already (dated on or before the order day), and never touches an ended cycle.
- An optimization never changes an answer. Every route that is optimized answers byte for byte what it answers now, and tests pin that.
- Moving change rows never rewrites the mode of a morning the reopened cycle had before the deleted cycle opened.

## Constraints

- Money and thresholds stay integers (bigint myriadths, tenths of T). No float anywhere, the measurement's arithmetic included.
- Files stay under about 300 lines. `packages/*` never import `apps/*`.
- Every user-facing string has an English and a Korean entry in `apps/web/src/i18n/en.json` and `ko.json`.
- No migration. Carry-over changes `cycle_id` of existing `ib_reverse_changes` rows. Take-back deletes a row and writes
  `ib_runs.reverse_above_tenths`. The check's cause and the detail's line are computed. Every column and index needed exists since
  `0036_ib_reverse_threshold.sql`. Moving a row onto a cycle that has a row on the same day is safe under the unique key
  (`ib_reverse_changes_cycle_day_unique`) because the conflicting row is deleted first, in the same transaction.
- The fake repositories (`apps/server/test/ib-fakes-reverse-repo.ts`, `ib-fakes.ts`) do what the real ones do. Shared cases
  (`apps/server/test/ib-reverse-repo-cases.ts`) run against both.

## Approaches considered

**Carry-over:**

- **A. The deleted cycle's change rows move to the reopened cycle (chosen by the owner).** The move keeps the rows' days, runs in the
  repository's transaction and lets the moved row win a same-day conflict.
- B. Delete the rows, as now, and reset the run's value to the reopened cycle's schedule. This is simpler, but it throws away what the
  owner saved.
- C. Leave the rows and the run's value as now and only show the difference. Rejected: the run's value and what the replay uses would
  drift, which the earlier design forbids.

**Take-back:**

- **A. A route of its own, `DELETE /api/ib/runs/:id/reverse-changes/:date` (chosen).**
- B. A flag on the settings save. Rejected: it mixes a plain delete with the save's check, choice and resend paths.

**Cause of a flip:**

- **A. The replay's `reverseReason` (chosen).**
- B. Work out the cause by replaying with the threshold left as it is. That costs a third replay. `deferrable` already answers a
  similar question, but it does not separate T from cash.

**Measurement seed:**

- **A. Compute the story with the simulator and write it with the real repositories (chosen, builder's call).** The parity test pins
  that a sim's fills, morning books, logged state and orders equal a real run's on the same prices (`ib-sim-parity.test.ts`). The seed
  then takes seconds.
- B. Drive the real 04:30 job and the settle route for 730 days. This writes the most real rows, but each settle replays the cycle, so
  the seed costs grow quadratically. B stays the fallback if A's rows prove unfaithful (see the sanity check below).

## The owner's decisions (as decided)

1. **Carry-over.** An empty latest cycle can be deleted to reopen the earlier one: `reopenEarlier` in `domain/ib/booking.ts` calls
   `ibCycleRepo.deleteById`, from `removeLatest` (a fill edited or deleted) and from `domain/ib/corrections.ts` (a split answer added or
   taken back). When that happens, the deleted cycle's `ib_reverse_changes` rows move to the reopened (previous) cycle, keeping their
   days, in the same transaction. Where the reopened cycle already has a row on the same day, the moved row wins, because it is newer.
   The fake and the real repository do the same.
2. **#213: the line and Take back.**
   - One line goes under the figures of `IbSummary.tsx`: the threshold in effect today, with "(default)" when the stored value is null,
     and any pending change (a change row dated after the order day) with its day and a "Take back" button. For example: "Reverse mode
     above T 17.4 (from 2027-03-15: 18.0, Take back)". There is no history list.
   - Take back is `DELETE /api/ib/runs/:id/reverse-changes/:date`. Under the run lock and in one transaction, it removes a change row of
     the latest cycle dated after the order day and resets the run's stored value to the threshold that applies on the order day. It
     sends nothing.
   - The run detail carries what the line needs.
3. **#214: the cause.** The check also answers the cause of the flip. The modal words its question by the cause. The cash wording names
   the settings, not the threshold.
4. **#215 and #209: measure, then optimize only what is slow.**
   - A measurement script (not in the smoke) builds the run on a scratch database prefixed `st_`, created and dropped by the script. The
     run has one cycle of 730 trading days, with fills, log rows, closes and candles as a real run has them.
   - The script times the settings check (once with a threshold change, once with a fee-only change) and the three cycle routes (the
     first page, a middle page, a day detail). Each is run several times and the maximum is reported.
   - The bar is 500 ms at most per request at 730 days. Only routes over the bar are optimized. Optimized answers must be identical,
     pinned by tests.
5. **#216** as listed in the issue (all nine).

Also part of the work:

- AGENTS.md and a followups file, `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`.
- Take-back and carry-over in the smoke when the smoke can reach them without a direct write. No existing smoke assertion changes.

## How it works (decided here; builder's calls marked)

### 1. Carry-over (decision 1)

- **The rule.** The reopened cycle is the cycle of the run with the greatest `seq` below the deleted one's. When the deleted cycle has
  change rows, the repository does this inside `deleteById`'s transaction, before it deletes the cycle row:
  1. Delete the reopened cycle's rows dated on or after the oldest moved row's day.
  2. Set `cycle_id` of the moved rows to the reopened cycle.

  Ids, days, values and `created_at` stay as they were. With no change rows, nothing is moved. With no earlier cycle (never the case
  through `canReopen`, which needs two cycles), the rows are deleted as now.

  The owner's decision says the moved row wins a same-day conflict. **This design widens that to "on or after the oldest moved day"**,
  the rule a new change already follows (`updateSettings` deletes the cycle's rows dated on or after the change's day). Every row of the
  deleted cycle was written after every row of the reopened cycle, because only the latest cycle takes changes. A reopened-cycle row
  dated after a moved row is therefore older than it and stale: the "next" row a waiting cycle got before the next cycle opened. If it
  stayed, the run's value and the replay would drift apart.
- **The domain sees the same thing.** A pure helper in `domain/ib/reverse-change.ts` (builder's name, e.g.
  `carryReverseChanges(changes, from, to)`) gives the change list after the move. Two places use it:
  - `landing`'s `after` in `domain/ib/entry.ts`, so a write's checks read the schedule the store will have.
  - The fake's `deleteById` (in place of `dropCycle` in `ib-fakes-reverse-repo.ts`), so that the fake and the real repository cannot
    disagree.
- **The run's value** is not written by the move. Because changes go only to the latest cycle and every save writes the run's value
  too, the run's value is already the deleted cycle's last value. Values move as they are, also when the two cycles have different
  splits (see Known limits).
- `IbCycleRepo.deleteById`'s doc comment changes from "the cycle's reverse change rows go with it" to the move.
- **Tests.**
  - The shared case "deleting a cycle deletes its change rows and no other" (`ib-reverse-repo-cases.ts`) becomes the move rule:
    rows moved, a same-day row replaced, a later reopened-cycle row deleted, another run untouched, a cycle named with another run's id
    left alone. This is the one existing test the owner's decision changes; it is rewritten, not loosened.
  - A domain test deletes the fill that ended cycle 1 while cycle 2 holds a change, and reads the run detail and the replay.

### 2. The line and Take back (decision 2)

**The run detail** (`IbRunDetail` in `domain/ib/view.ts`) gains
`reverse: { aboveTenths: number; isDefault: boolean; pending: { from: ISODate; aboveTenths: number; isDefault: boolean } | null }`:

- `aboveTenths` is the value that applies on the order day in the latest cycle's schedule (`reverseScheduleOf` and `reverseAboveOn`),
  resolved. `isDefault` is true when the raw value on that day is null (N − 1).
- `pending` is the latest cycle's row dated after the order day. There is at most one, because every save deletes the cycle's rows after
  its own day and dates its row no later than the trading day after the order day. Its value is resolved the same way.
- When the latest cycle has ended with no funds for the next (`morning.kind === 'cycle-ended'` and not `waiting`), the line shows the
  run's own value (which the next cycle opens with) and `pending` is null.
- The builder puts the view in a function of its own (e.g. `reverseView` in a new `domain/ib/reverse-view.ts`), because `view.ts` is
  233 lines. A raw-value helper (the value or null of the last row dated on or before a day, else the opening value) sits beside
  `reverseScheduleOf`.

**The route** is `DELETE /api/ib/runs/:id/reverse-changes/:date`, in `http/routes/ib-settings.ts`, with the domain in a function such
as `takeBackReverseChange` (builder's file). It answers, in the order the code decides:

| Answer | When |
| --- | --- |
| 404 `not found` | An unknown run or a run of another strategy (`ibRunParam`), or a `date` that is not a real day (`realDay`). Both are checked before any lock. |
| | Then, under the run lock, `readLocked` (which may freeze the next cycle, as every read does): |
| 409 `ib-cycle-closed` | The latest cycle has ended with no funds for the next. The existing code and its web wording are reused. A cycle that waits to be settled is not ended for this rule: it gets rows, so its rows can be taken back. |
| 404 `not found` | No change row of the latest cycle is dated `date`. A row of an earlier cycle counts as none. |
| 409 `ib-reverse-change-applies` | The row is dated on or before the order day. It applies already; the owner saves another value instead. |
| 204 | The row was removed. |

- On 204, one repository call (e.g. `ibReverseChangeRepo.takeBack(runId, cycleId, effectiveOn, runTenths)` in
  `db/repos-ib-reverse.ts`, and its fake) deletes the row and writes the run's value in one transaction. The value written is the raw
  value that the schedule without the row gives for the order day, so a default stays null and the line keeps "(default)".
- Every run status is allowed: a paused or closed run's value is what its next cycle would open with. Nothing is sent, no log row is
  written, and `sent` is not touched. The pending change never applied, so the order day's plan cannot change.
- Tests: domain cases for each answer and for the stored value (a set value, and null), the route's codes, and the fake against the
  real repository through the shared cases.

**On the web:**

- `IbSummary.tsx` renders the line (testid `ibReverseLine`) through a small component (builder's name, e.g. `IbReverseLine.tsx`),
  which gets `detail.reverse` and a reload callback from `pages/IbRun.tsx`.
- "Take back" (testid `ibReverseTakeBack`) calls a new `ibApi.takeBackReverseChange(id, date)`. It has no confirm step, because it
  sends nothing. The button is off while the request runs.
- After a 204, 404 or 409 the page reads the run again. A 404 adds "This change is no longer pending." A 409 is worded by `ibErr.*`.
- A `reverse` that is absent (an older server) shows no line.
- Strings (English / Korean):
  - `ib.summary.reverse` "Reverse mode above T {value}" / "리버스 모드 시작: T {value} 초과"
  - `ib.summary.reverseDefault` "{value} (default)" / "{value} (기본값)"
  - `ib.summary.reverseFrom` "from {date}: {value}" / "{date}부터 {value}"
  - `ib.summary.reverseTakeBack` "Take back" / "되돌리기"
  - `ib.summary.reverseGone` "This change is no longer pending." / "이 변경은 더 이상 대기 중이 아닙니다."
  - `ibErr.ib-reverse-change-applies` "This change already applies. To change the value, save another one in the settings." /
    "이 변경은 이미 적용되고 있습니다. 값을 바꾸려면 설정에서 다른 값을 저장하세요."
- The parentheses and the comma around the button are layout; the builder may use a key with a slot.

### 3. The cause of a flip (decision 3)

- `IbSettingsCheck` gains `cause: 't' | 'cash' | null`. It is null when `flip` is null.
  - For `enters`, the cause is the proposed morning's `reverseReason`: the replay's own reason for entering the stretch the order day
    is in, where T is preferred when both triggers hold (`packages/strategies/src/ib/replay.ts`).
  - For `leaves`, the cause is the current morning's `reverseReason`: what held the run in reverse mode and no longer does.
  - Nothing else changes in the answer, and no extra replay is made.
- The modal (`IbReverseChoice.tsx`) words its question by the cause:
  - `t` keeps `ib.reverseChoice.enters` / `leaves`.
  - `cash` uses new keys that name the settings and the cash trigger, not the threshold:
    - `ib.reverseChoice.entersCash` "With these settings, the plan for {date} enters reverse mode: cash falls below one unit." /
      "이 설정으로는 {date}의 계획이 리버스 모드에 들어갑니다: 현금이 1유닛보다 적어집니다."
    - `ib.reverseChoice.leavesCash` "With these settings, the plan for {date} leaves reverse mode: cash is no longer below one unit." /
      "이 설정으로는 {date}의 계획이 리버스 모드에서 나옵니다: 현금이 더 이상 1유닛보다 적지 않습니다."

    "One unit" is the wording `ib.reason.cash` already uses.
  - A `cause` that is absent (an older server) reads as `t`.
  - The buttons and `deferrable` do not change.
- Tests: the check answers `cash` for a fee-only flip and `t` for a threshold flip, entering and leaving. The modal shows each wording.

### 4. Measuring and the 500 ms bar (decision 4)

**The script** is `scripts/measure-ib-routes.ts` (builder's name), run from the repo root as
`TEST_DATABASE_URL=… bun scripts/measure-ib-routes.ts`. Like `scripts/measure-bar-backfill.ts`, it:

- creates `st_measure_<random>`, checks the name against `^st_measure_[a-z0-9]+$`, applies the migrations, and always drops the
  database, also on failure;
- touches no other database;
- is not called by `scripts/e2e.ts`.

**The seed.**

- The price story is the shape `ib-sim-scale.test.ts` uses (a close that falls 0.2% a day, the 04:00 and regular candles), stretched
  to 730 trading days from the first trading day of 2024. The NYSE table covers 2024–2028.
- 1-hour candles cover the older days and 30-minute candles the last 60, as the provider serves them.
- `simulateIb` runs over that story with the defaults and a large pool. The script asserts one cycle of at least 730 days, and fails
  otherwise.
- The script writes, through the real repositories:
  - the run (`ibRunRepo.create`, starting on the first day);
  - the sim's fills and settle marks (`ibSettledDayRepo.settle`, `how: 'assumed'`), except the last three trading days, which stay
    open so the assumption has real work;
  - one `morning` row per day (`ibDayLogRepo.insert` with the sim's `stateJson`, `ordersJson`, `explainJson` and the moment its orders
    existed);
  - the closes with their highs (`priceHistoryRepo.upsertClose`);
  - the candles (`priceBarRepo.store`).
- The clock is the trading day after the last day, at 10:00 New York, so the order day has a morning row and the plan is final.

**The sanity check.** The run page read through the app (`GET /api/ib/runs/:id`) must show T, shares and mode equal to the sim's last
day. When it does not, the seed is wrong, and the builder falls back to approach B for the seed.

**The timings.**

- Every request goes through the in-process app (`createApp` with `HttpDeps` built as the smoke builds them, the clock injected).
- After one warm-up call, each request is timed 5 times, and the script prints the maximum and the minimum in ms:
  - the check with a threshold change that flips the order day (both replays run);
  - the check with a fee-only change;
  - `GET /cycles`;
  - `GET /cycles/1/days?offset=0&limit=10`;
  - `GET /cycles/1/days?offset=360&limit=10`;
  - `GET /cycles/1/days/<a middle date>`;
  - for context only, outside the bar: `GET /api/ib/runs/:id` and `POST /settings` with no flip.
- The script prints the machine-independent sizes too: days, fills, log rows, candles.

**What an over-the-bar route may change.** These are levers, in order of preference; the builder picks the least that brings the
maximum under 500 ms:

- **Settings check:**
  - Skip the `deferrable` replay when it cannot change the answer. With `flip` null it is false by definition. Without the key in the
    body, `changeToWrite` writes nothing, so the replay for the next trading day equals the one for the order day and `deferrable` is
    false.
  - Reuse one assumption for the proposal's two replays (`sliceOf` runs `assumption` each time) when the proposed fee rate equals the
    stored one.
- **Cycle routes:**
  - Build a page's days from the page's dates only: slice the dates first, then step the books once up to the page's newest day and
    look up the heads, closes and assumed views for those dates alone.
  - Build the assumption only for the latest cycle and only when a requested day can be an assumed day.
  - Give `listLight` an optional `from` (the cycle's start less one trading day, so the next-day head row of an ended cycle's last day
    is still read).
  - Read `priceHistoryRepo.listForTicker` once per request.
- **No lever may change an answer.** Before a route is changed, the builder adds a test that compares its new path with the current
  function kept as the reference, on the existing multi-cycle fixtures (`ib-cycle-days.test.ts`, `ib-cycles*.test.ts`,
  `http-ib-cycles.test.ts`, the settings-check tests). The test covers every cycle and the edge pages (offset 0, the middle, the last
  partial page, an offset past the end). Every existing test passes unchanged.
- **Under the bar.** A route under the bar is left as it is, and the followups file says so with its numbers. Issue #215's suggestion
  to skip the `deferrable` replay is made only if the check is over the bar.

The numbers (before and, for an optimized route, after) go into the followups file's "Measured" section, with the machine and MariaDB
version.

### 5. The nine minors (#216)

1. **`view.ts`'s plan call.** `ibPlan` reads the threshold from the morning (`morning.reverseAboveTenths`), never from
   `cycle.reverse`: `reverseAboveOn` is called by the replay only. `planView` has no parts to read the rows from. Decision: a one-line
   comment at the `ibPlan(m, { cycle: paramsOf(cycle), … })` call saying so, and no new argument.
2. **`log-check.ts`.** A recorded `reverseAboveTenths` is used only when it is an integer and `reverseFits(recorded, cycle.splits)`. A
   value that does not fit is read as not recorded, so the row is replayed with the schedule stored now. Test: a row whose state
   records 300 under N = 20 is checked with the stored schedule.
3. **The notify-deps literal.** One helper (builder's name and place, e.g. `httpNotify(deps): BroadcastDeps<number>` beside
   `ibRunParam`) replaces the `{ allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }`
   literal in `http/routes/ib-settings.ts`, `ib-reference.ts`, `ib-entries.ts` (`resendAfter`) and `ib-log.ts`. Routes outside IB and
   the `wire/` and `pipeline/` modules keep theirs; that is a separate change.
4. **The `honoured` callback.**
   - `updateIbSettings` takes the owner's choice itself (`choice?: IbReverseFrom`, absent when the body had no `reverseFrom`) in place
     of the `honours` callback.
   - It answers `null` for no run, else `{ honoured: boolean; changeOn: ISODate | null }`: whether the choice was honoured (judged under
     its lock by `reverseChoiceApplies`), and the day the change row was dated (null when none was written).
   - The route sends the replacing orders only for `reverseFrom === 'now'` and `honoured`.
   - So that `runs.ts` and `settings-check.ts` do not import each other, `reverseChoiceApplies` and `blockedNow` move to a module both
     import (builder's name).
5. **`ReverseAboveField`.** A component `components/ib/ReverseAboveField.tsx` (`value`, `onChange`, `splits` for the placeholder)
   renders the label, the hint and the input with testid `ibReverseAboveInput`. `IbSettingsModal.tsx` and `IbSettingsFields.tsx` use
   it. The create form and the simulator's form get it through `IbSettingsFields`.
6. **The splits message.**
   - When the owner changes the splits, leaves the threshold field as stored, and the stored value does not fit the new splits, the
     modal says `ib.invalidReverseAboveSplits`, not the general range message: "The reverse threshold {value} does not fit {splits}
     splits: change it or leave it empty." / "리버스 시작 기준 {value}은(는) {splits}분할에 맞지 않습니다. 값을 바꾸거나 비워
     두세요."
   - The server's answer does not change (400 `invalid reverseAboveTenths`).
   - A new test in `IbSettingsModalReverse.test.tsx`; the existing cases stay as they are.
7. **Busy buttons.** A modal-level test holds the save request (the shared `testing/holdFetch.ts`) and asserts that Cancel, "Start from
   the next trading day" and "now" are all disabled until it answers.
8. **Parity in cycle 2.** In `ib-sim-parity.test.ts`, the test with the non-default value also asserts that a day of cycle 2 logs
   `reverseAboveTenths` 174 in its state, for both the sim and the real run.
9. **The long line.** The inline `settings: simSettings({ … })` of `apps/server/test/ib-sim-story.ts` (line 53 today; the issue's
   ":230" predates a move) is split over lines. Nothing else changes.

### 6. The smoke

`scripts/e2e-ib-reverse.ts` gains two parts, both through the routes with no direct write. If the file passes about 300 lines, the
added part goes to a new `e2e-ib-reverse-more.ts`, called at the end of the step. No existing assertion changes.

- **Take back, on day 4.** This part goes right after the existing assertion that the save of 180 with `reverseFrom: 'next'` writes
  (day 5, 180):
  - The run detail's `reverse` shows day 4's value and `pending` (day 5, 180).
  - `DELETE …/reverse-changes/<day 5>` answers 204. The table holds (day 2, 174) and (day 4, null). The run's settings read no value.
    `pending` is null. No message is sent and no log row is written.
  - A second `DELETE` of day 5 answers 404.
  - `DELETE` of day 4 answers 409 `ib-reverse-change-applies`.
  - The same save of 180 with `reverseFrom: 'next'` is made again, so the table and the run are as the existing assertions after it
    expect.
- **Carry-over, before the run is closed.**
  1. A sell of every share the run holds, dated day 3, is typed (`POST /fills`). The read that follows opens cycle 2 (the cycle ends
     on day 4's morning).
  2. A save of 180 with `reverseFrom: 'next'` writes (cycle 2, day 5, 180).
  3. Deleting that sell (`DELETE /fills/:id`) reopens cycle 1. The table holds (cycle 1: day 2, 174; day 4, 185; day 5, 180), and the
     detail shows the pending change.
  4. Take back of day 5 answers 204, and the run's value reads 185 again.
  5. The run is then closed, as now.

  If the run cannot reach this without a direct write (for example, a write refused by the books check), the builder leaves the
  carry-over to the domain and repository tests and says so in the followups file.
- The followups file gives the assertion counts before and after.

### 7. AGENTS.md and the followups file

- **AGENTS.md.** The sentence on the reverse threshold in the project overview gains: the summary line and Take back; carry-over on a
  reopen; the check's `cause`; the measurement script, its bar and the followups file. In the IB reverse-threshold bullet of
  Conventions:
  - the route and its codes;
  - `IbRunDetail.reverse`;
  - the move in `deleteById`;
  - the log check's `reverseFits`;
  - `updateIbSettings`'s answer.

  The repo map lists the new files and tests, the script is listed beside `measure-bar-backfill.ts` as "not part of the smoke", and
  the smoke's line for `e2e-ib-reverse.ts` gains the two parts.
- **The followups file** `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md` has:
  - Deploy notes: no migration; one more request route; the move changes what a reopen does to existing rows.
  - Where the build departs from this design.
  - Known limits (below).
  - What is left open.
  - Measured: every route, before and after.
  - The smoke's assertion counts.

## Calls made in this design (the owner checks these while reading)

1. **The move deletes the reopened cycle's rows on or after the oldest moved day**, not only same-day ones (see 1). It is the same
   rule a new change follows; without it the run's value and the replay can drift.
2. **The take-back codes:** 404 `not found` (a run, a date, or no row of the latest cycle that day), 409 `ib-cycle-closed` (the latest
   cycle ended with no funds; checked before the row), 409 `ib-reverse-change-applies` (dated on or before the order day).
3. **The take-back stores the raw value** of the order day (null stays null), so "(default)" survives a take-back.
4. **The cause of `leaves`** is the current morning's `reverseReason`.
5. **The seed is computed by the simulator** and written with the real repositories, with a sanity check against the run page. A
   real-job seed is the fallback.
6. **#216.1 is a comment**, not a new argument.
7. **#216.3 covers the IB routes only** (four files, `ib-log.ts` included).

## Known limits (to carry into the followups file)

- **Different splits in the two cycles.** A moved value keeps its number even when the reopened cycle has other splits (a splits change
  applies from the next cycle). It may then lie outside the reopened cycle's range: for N 20 → 40, 30.0 moved into a 20-split cycle
  never triggers on T. The run's value has the same mismatch, and the next save with the key is checked against the reopened cycle, as
  today.
- **The cycle's opening value is not moved.** A reopened cycle keeps its own opening value. The deleted cycle opened with the run's
  value, which in every path but one equals what the reopened cycle's schedule gives on that day. The exception is a "next" row a
  waiting cycle got, dated after the next cycle's start, which the move's rule then deletes.
- **One pending row.** The line shows one pending change, because the rules allow at most one. A database edited by hand with two
  would show the first.

## Left to the builder

- File and function names marked above, and where `reverseChoiceApplies` moves.
- The layout of the line (inline button or a link-style button), within the wording above.
- Which levers of section 4 to apply, and only for routes over the bar.
- The exact price story of the seed, within "one cycle of at least 730 trading days".
