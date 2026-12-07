# IB split mornings in the 04:30 job (G4): followups

Spec: `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md`.
Plan: `docs/superpowers/plans/2026-12-06-ib-split-mornings.md`.

Issues: the PR closes #195 and #154 (the closing list below, with its evidence). #194 stays open until the owner reports the production checks 194.10 and 194.11 (see the deploy notes). #236 keeps its item 1. #224 (the Korean texts) is referenced, not closed.

## Deploy notes

Read before a deploy on a trading day: a pass runs at start-up.

- **No migration**; server and web change; no `IB_ENGINE_VERSION` change.
- **A deploy on a trading day between 04:30 and the cutoff (15:00; 12:00 on an early-close day) runs a pass at start-up**: runs not served yet that morning are tried at once. The operational note of 194.12 (do not restart the server between 04:15 and 07:05) is withdrawn.
- **Rows written before the deploy are read as written**: a split-wait day skipped before the deploy has no hold and counts as it did; a `no-data` hold dated the deploy day is left out of that day's plan from the deploy on, and a send deletes it.
- **The first days after the deploy**: messages about runs that cannot be sent come at 04:30 instead of 07:00; a run with nothing out may get its orders late in the day; watch the `[jobs] ib morning` lines from 07:00 on, which read `idle` on a normal day.
- **Retry passes count a run that is still waiting as `failed`, all day**: a run skipped `unsettled` (or blocked by anything that has not cleared) is not served, so every `retry` pass of the day counts it `failed` in its `[jobs] ib morning` line. That is expected, not an error; `idle` means no run is left to serve.
- **The owner's production checks of #194 (194.10, 194.11), on the first real split morning of an IB ticker.** Report these, and #194 can close:
  1. The split was listed ahead of its day: the split calendar's advance message.
  2. The `[jobs] ib morning` lines from 04:30.
  3. The first-block message (`ib-skipped-split-expected` with its retry and held lines) and the time it came.
  4. When the provider reported the split.
  5. Whether the orders went out by themselves: the orders message, or the log line `ib orders sent after a recorded split` (the first line of a send; the other lines of the sender start `ib orders after a recorded split`). A calendar read or a dismissal logs the same lines with `a calendar read` or `a dismissal`.
  6. If nothing went out: the final message at the cutoff (`ib-unsent-final`), and that the next morning's plan does not count the day toward reverse mode (the day hold keeps it out).

## Where the build departs from the design

The ten points the plan lists ("Where the spec cannot be built as written"):

1. `last: true` becomes `kind: 'retry'` and `last: false` becomes `kind: 'early'`, not `{ kind }` throughout with `final`: the old `last` is the 07:00 pass, which is a `retry` pass now. The test kits keep their boolean parameter and map it the same way.
2. "The tickers of the active IB runs whose entries this read turned gone": `runSplitCalendar` reads the active IB tickers' rows (`listForTickers`) before and after `applyAnswer`; an entry that is `isGone` after and not before is the one turned gone. No repository change.
3. `runIbSlot(deps)` (new, `apps/server/src/pipeline/ib-startup.ts`) works out the pass kind from the clock and answers `closed` or `over` without registering a pass; both slot crons call it.
4. **A `retry` or `final` pass with no active or paused run left to serve answers `idle`** (an operator reads this in the `[jobs] ib morning` line). `apps/server/test/ib-day.test.ts` changed for it.
5. A later pass counts a skipped row `failed`, except for the reason `no-funds`, which answers `nothing` as before.
6. Every skip reason replans when it is unblocked under the skip's lock, `unsettled` included (the spec's rule has no exception): `apps/server/test/ib-day-skip-race.test.ts` changed for it.
7. **The run-error message (decision 10) is kept per repositories object** (`noticeOnce(repos, key)` in `apps/server/src/pipeline/ib-morning-state.ts`, a `WeakMap` keyed by `deps.repos`), not in a module-level set, which would outlive a test. Production has one repositories object, so the behaviour is the spec's: a restart may send it once more.
8. The day hold's place in the order day: `loadIbParts(run, repos, assumeBefore)` leaves out every hold for which `isDayHoldOf(h, assumeBefore)`; every caller passes its order day. `checkLog` reads a `skipped` row with parts loaded for the order day of now.
9. `calendar-gone-sent` is added in Task 2 and `calendar-gone-orders` removed in Task 6 with its last user, so the gone message is right between the tasks.
10. The smoke's IBSY step keeps "Resend" (its assertions stay) and adds the hold gone after it, instead of a `retry` pass.

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-06-ib-split-mornings/progress.md` is the record):

- **F1**: a sending plan reader (`resendIfChanged` and the readers behind the shared sender) answers blocked or null while `price_split_pending` holds a row for the ticker, so a send waits for the record. Cost if wrong: "Resend" on a pending ticker waits for the record. It is carried by `IbSendDeps` in five files.
- **F1, the final review's amendment**: the order day's plan itself is blocked `split-pending` while `price_split_pending` holds a row for the ticker (`readForPlan` reads it; `planView` takes `splitPending`, no last close, no orders), so the run page and the Orders panel show the block all day (`ib.blocked.splitPending`, en/ko) and "Resend" answers 409 `ib-nothing-to-send` through the plan; `splitPendingFor` stays as a second line of defence. `IbReadDeps` gained a sibling `IbPlanDeps` (the plan's deps with `priceSplitPendingRepo`); `IbSendDeps` is its alias.
- **Final review, minor fixes**: `splitSuspected`'s `last` flag is `late` (a `retry` or `final` pass); `skippedDay` asked as `split-pending` keeps an `unsettled` or `no-funds` plan's own reason (no hold); a start-up from 04:15 to before 04:30 reads a stale split calendar and answers `outside`, so a restart in that window no longer plans on yesterday's list.
- **F6**: the sender takes a caller label (`a recorded split`, `a calendar read`, `a dismissal`) and logs one line per run sent, `ib orders sent after <label>: { runId, ticker }`; its other lines keep the prefix `ib orders after <label>`. The spec's deploy note named a log line that a clean send never wrote.
- **F15**: the Settings list's `run` state uses the explicit rule (a `split` or `manual` correction of a run on the ticker, on or after the entry's day and no more than three trading days after it); see the known limits for the difference from the per-run unblock.
- **Task 2**: the Korean text of the merge skip writes `{ownerOn}자로` where the spec's table had `{ownerOn}로` (the spec table was updated); two Korean assertions of existing tests that are the twins of listed heads were changed to the new text (`ib-assumed-days.test.ts`, the first Korean text; `ib-day-retry.test.ts`, 'the last pass says it in Korean too').
- **Task 3's authorised assertions** (spec decisions 2 and 3): a later pass counts the run `failed` where an old test expected `{0,0,0,0}` (`ib-day-retry.test.ts` twice, `ib-day-assumed-split.test.ts`, `ib-day-expected-split.test.ts`, `ib-day-split-blocks.test.ts`); an idle pass asks the provider nothing (`fetched` is `['TQQQ','TQQQ']` in the listed test); the skip-race hook counters (same meaning); the gate test reads the retried skipped day, with the old reading kept as a second test expecting `failed`; the smoke gains one assertion at day 13 (an `unsettled` skip writes no hold).
- **Task 4**: `ib-day-first-block.test.ts` 'a later pass … still blocked' sees the final message: four passes, two sends, the second being `renderIbUnsentFinal` (strengthened). The final message has no dedupe; **the start-up pass never runs as `final`** (Task 10), so a restart in the final slot sends no duplicate.
- **Task 5**: `ib-after-split-reference.test.ts` expects the close guard's log line (`ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:`) where it expected the old line (same intent).
- **Task 12**: the smoke's IBCN story moved from 6 to 9 days after the start so its days do not overlap IBSZ's (the clock would go back); later stories chain on it; no assertion changed.

## Known limits

The spec's "Left open" list:

- A split that can never be recorded holds each day it blocks, with one message at the first block and one at the final pass, every day (#236 item 1).
- A day the server never served (down across the whole window, or a run that throws on every pass) has no skipped row and no hold, so it counts as a normal day. A start-up between the cutoff and the close runs no pass and sends no final message.
- `orderDay()` and `IB_SESSION_END` stay at 16:00 on an early-close day: between the early close and 16:00 the run page, "Resend" and the senders the design does not route (a settle, a confirm, the candle steps) treat today as the order day. Only the retry passes and the shared sender stop at the real close.
- The owner's split entry, "fix shares and price", a pair decided and the Telegram split answer on a skipped morning wait for the next pass (up to 30 minutes) or "Resend" (N5). **Changed by G6**: they send the waiting orders at once ([the followups](2026-12-07-ib-messages-followups.md)).
- After 09:30 a pass cannot fetch a missing last close (the provider answers the day in progress).
- The run-error message is kept once per run and day in memory: a restart may send it once more; the memory is never pruned (it grows only on failure days).
- L1 is accepted (195.6, first half): after "fix shares and price" with no split row and no stored reference, a plan is provisional on the old-basis close; it needs both the pre-market price and the 04:00 candle to be missing, and the run page marks the orders provisional ([the doc line](../../agentic_dev/strategies/ib/split-expected.md#orders-after-a-web-answer-on-a-morning-with-no-stored-price)).

What the plan's reviews added:

- The sent row and the day hold's removal share the run lock but not one DB transaction: a crash between them leaves a sent day held.
- `passKindAt` and `sessionCloseOf` treat a closed day as a full day (callers run on trading days only).
- An active run whose legacy open `no-data` hold covers today and that is blocked early is answered `failed` on every pass (it is never served), so the retry passes keep asking the provider for it.
- A run the final pass itself pauses (a split check or a jump hold) can still get the unsent message: the status is read at the start of the pass.
- A paused run with a sent row but no `paused` row today is not "served", so a `retry` pass lists it and answers counts of zeros instead of `idle` (no provider request: only active runs are asked for). A run first skipped for a reason with no hold (`unsettled`) and later blocked by a held reason that day keeps no hold (later passes write nothing). `unsentAtFinal` reads the sent row outside the run lock, so a "Resend" in the same second as the final pass may still get the final message. Two concurrent calendar reads (start-up and 12:15) may both see an entry turn gone (the sender's own guards prevent a double send).
- The gone message's sent sentence says the runs waited for that entry even when a run was skipped for another reason (the sender sends any skipped run on the ticker) or the entry is dated later; two gone entries on one ticker in one read both carry the sentence.
- A dismissal request waits for the pre-market request and the Telegram sends (tens of seconds at worst) while the button stays busy.
- A quiet or alone record can trigger `ib-split-merged` or `ib-split-merge-ask` naming a provider split the owner was never told about.
- The Settings list's `run` state counts a correction on the entry's day and up to three trading days after it, while the per-run unblock counts any later one: a correction five days later unblocks the run but the board asks again ([the doc line](../../agentic_dev/shared/split-decisions.md)).
- A pass's own message and a trigger's replacement can arrive out of order: when a trigger (a settle, a recorded split, a calendar read, a dismissal; the candle and reference steps wait for the pass to end) takes the run lock between the pass's row write and its send, the trigger's message may reach Telegram before the pass's own. The window is small and is now open all day (the retry passes run until the cutoff). **Changed by G6**: one run's messages go out in row order through the send turns ([the followups](2026-12-07-ib-messages-followups.md)).

Resolved here from older followups (those files stay as the record):

- The split recorder's limit "A split recorded alone (no stored price before it) still runs nothing after it" ([G3](2026-12-06-ib-split-recorder-followups.md)) is resolved by decision 7: a record alone runs the IB steps (the waiting orders go out; no notice).
- The split calendar's deferred item, send the orders when an entry turns gone ([the calendar's followups](2026-12-01-split-calendar-followups.md)), is built (decision 4; Task 6).

Left open for #224 (the owner's review of the Korean texts): G4's Telegram keys `ib-skipped-*` (with `ib-skipped-retry` and `ib-skipped-held`), `ib-unsent-final` and `calendar-gone-sent`, and the web keys `ib.expected.text` and `settings.splits.state.run`. `ib-split-merged` and `ib-split-merge-ask` still write `{ownerOn}로` (and `{providerOn}로`) where the merge skip text now writes `{ownerOn}자로`.

## Measured

- **Baseline** (`main` 59ec1d4 plus the spec): typecheck clean; `bun test` 8060 pass / 414 skip / 0 fail; DB suite 8423 pass / 0 fail; smoke 1450 assertions; demo seed 195 checks.
- **The blast radius** the plan measured with a throw-away prototype: 63 existing tests failed (one was a docs-checker artifact), no DB-only failure; the tables by cause are in the plan ("How the blast radius was measured"). After the smoke edits the prototype's smoke read 1452 and its demo seed 195 checks.
- **At the end of this work** (HEAD d9dbf84 and this task's documents): `bun run typecheck` clean; `bun test` 8168 pass / 416 skip / 0 fail (8584 tests in 830 files; the 416 skips are the DB-gated files, which self-skip without `TEST_DATABASE_URL`); the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) 8532 pass / 0 fail; the smoke `e2e OK — 1472 assertions passed` (from 1450: +2 at Task 3, +20 at Task 12); the demo seed 195 of 195 checks passed (`st_demo_ib_g4`, dropped).
- Task 12's smoke stories: IBSZ (`scripts/e2e-split-calendar-ibsz.ts`: an entry gone at 12:15 and a dismissal send the waiting orders) and the early-close, start-up and final-message stories documented in `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-calendar-and-sim.md`.

- **Final checks** (after the final review's fixes, `361f490`): `bun run typecheck` clean; `bun test` 8176 pass / 416 skip / 0 fail; the DB suite 8540 pass / 0 fail; the smoke `e2e OK — 1472 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g4` dropped).

## PR closing list

Every item of #195 and #154 was mapped to the work of G1 to G4 (the issue bodies read on 2026-12-06); none is uncovered. The test files named exist at HEAD.

Closes **#195**:

- 195.1 (an entry gone at a read, and a dismissal, send nothing): Tasks 5, 6 and 7: `apps/server/test/ib-waiting-send.test.ts`, `apps/server/test/split-calendar-job.test.ts`, `apps/server/test/split-calendar-job-send.test.ts`, `apps/server/test/http-split-calendar-dismiss.test.ts`; the smoke's IBSZ.
- 195.2 (the gone sentence is not limited to the day it matters): Task 6: `apps/server/test/split-calendar-notice-gone.test.ts`.
- 195.3 (a split recorded alone): Task 8: `apps/server/test/split-recorder-alone.test.ts`.
- 195.4 (a split recorded after the close): closed as by design; documented in `docs/agentic_dev/strategies/ib/split-expected.md`.
- 195.5 (a restart across 07:00): Tasks 3 and 10: `apps/server/test/ib-day-kinds.test.ts`, `apps/server/test/ib-startup.test.ts`.
- 195.6: the second half (a later message does not say it replaces the provisional one) was G1's; the first half (the old-basis close after "fix shares and price" with no split row) is **accepted as a limit (L1, decision 9), not built**. #195 is listed as closed on that decision, which the owner should confirm; if the owner wants it built, #195 stays open for it.
- 195.7 (the retry guard writes no skipped row): Task 3: `apps/server/test/ib-day-expected-split-gate.test.ts`.
- 195.8 (the in-lock race stores a last close): G1's.
- 195.9 (the calendar a day off): closed as decided (D4: the calendar keeps blocking; the dismissal is the answer).
- 195.10 (a split entered by hand a day off counts twice): built by G2 with 155.2.
- 195.11 (a correction that covers one run does not answer the entry): Task 9: `apps/server/test/split-decisions-board-run.test.ts`.

Closes **#154**: 154.1 and 154.2 were G2's, 154.4 G3's, 154.5 was kept as decided (G2), and 154.3 (a reported split whose refresh keeps failing costs the day) is its last open item: Tasks 1, 3 and 5: `apps/server/test/ib-day-hold.test.ts`, `apps/server/test/ib-day-first-block.test.ts`, and the after-split test 'a record sends a run skipped split-pending, split-merge or split-books that it unblocks (N2, 154.3), and lifts its hold' in `apps/server/test/ib-after-split.test.ts`.

**#194 stays open** until the owner reports 194.10 and 194.11 (the deploy notes); 194.12 is answered by Task 10 (the start-up pass); 194.1 to 194.9 are G11's and G12's. **#236 keeps item 1.** **#224**: add G4's keys (the Left open paragraph above) to the Korean review.
