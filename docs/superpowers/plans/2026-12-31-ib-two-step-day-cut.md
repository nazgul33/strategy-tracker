# The IB day in two steps: the cut into pull requests

**Spec:** `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md` (decisions 1 to 17, calls C1 to C26).

**Plans:**

| PR | File | Tasks |
| --- | --- | --- |
| 1. The stored day plan, final for the day | `docs/superpowers/plans/2026-12-31-ib-two-step-day-pr1.md` (full plan) | 27 |
| 2. The two steps, the 10:00 pause, the engine and the simulator | `docs/superpowers/plans/2026-12-31-ib-two-step-day-pr2-outline.md` (outline) | 23 |
| 3. The web | `docs/superpowers/plans/2026-12-31-ib-two-step-day-pr3-outline.md` (outline) | 12 |

Each PR is built in a worktree of its own from `main` after the PR before it is merged. PR 2 and PR 3 get their full plans then, from the
outlines, checked against the code as it stands.

## Why three and in this order

The directing session expected two (server, then web). The server part is too large for one plan: about 30 production files read or send a
day's orders, and about 45 test files write sent rows. The line goes where a day still behaves one way on each side of it:

1. **PR 1 changes what a day's orders are**: rows of `ib_day_plans`, written once, never replaced. The day keeps one step: both parts are
   fixed in the same transaction, by the morning pass. A store that is written once cannot live beside senders that replace orders, so the
   removal of provisional plans and of every replacement sender is in PR 1, and so are the plain notice and the cancel message (after a
   split, or after the owner's own pause) that take their place.
2. **PR 2 changes when each part is fixed**: the limit part at the gate, the close part after 10:00 from a candle, the pause at 10:00. Every
   reader already asks per part, so PR 2 touches the job, the engine, the messages and the simulator, not the readers. The engine's two
   prices are in this PR together with the simulator and the parity test, so the two never disagree.
3. **PR 3 changes how the web shows it.** Nothing in it changes what is planned, sent or stored.

## What each PR holds

### PR 1: the stored day plan, final for the day

- In: `ib_day_plans`, `ib_day_cancels`, the backfill, every reader of the day's orders, the price of today (any price from 04:00 on), no plan
  without one, "Resend" word for word, the plain notice, the cancel message with its mark after a split
  and after the owner's own pause (decision 17), settings that apply to a part not fixed yet,
  "the market is open", the web's words for all of it.
- Left out: two moments a day, the 10:00 pause, candles as a price, the engine's change, the simulator's change, the new web layout.
- Not in any of the three PRs: decision 17's other two forms. In PR 4 of the trading platforms a semi-automatic run gets the notification with
  buttons and an automatic run is told after the app cancelled at the broker, both from the same cancel mark. Every run here is manual.
- Until PR 2: the close orders are shaped by the price of today and fixed with the morning's books, as a final plan is now. A run that no
  pass can serve is skipped and tried until the present cutoff (15:00, or 12:00 before a 13:00 close) with the present messages, and is not
  paused at 10:00.
- **The owner sees, on Telegram:** one orders message a day, never a second version. A morning with no price of today says so and the orders
  follow when a price is there. After a settle, a late fill, a late candle or a setting he gets one notice a day that the orders stay as
  sent. After a split, or when he pauses the run himself after
  they went out, he gets one message to cancel them and nothing more that day. "Resend" brings the same text again.
- **On the web:** the same run page with new words: no provisional line, no "Try fetching the current price"; the mismatch line says that
  changes apply from the next morning; before 04:30 the panel says that the day has no price yet and shows no orders.

### PR 2: the two steps

- In: the gate from 04:30, the pause step at 10:00 with its reason, the three options, the close step after each collection run, both cutoffs,
  the retry button, the first and second messages, one cycle per day, the engine planning each part from its own price
  (`IB_ENGINE_VERSION` 7), the simulator with the same rule, the retry and close states on the wire.
- Left out: the two-block panel, the pause banner with the date picker, the runs list mark, the words of the cycle view.
- **The owner sees, on Telegram:** the two messages of the design's sketch, the pause message with "Retry", one button per trading day for
  "Paused until", and the line where a split is added; "no close orders yet" at 10:03 and the last call at 15:03, each with a retry button.
- **On the web:** the run page of PR 1 with the day's fixed parts in one table. "Resume" does what "Retry" does. The split dialog works. The
  date can be set on Telegram only, until PR 3.

### PR 3: the web

- In: design section 6 without what PR 1 and PR 2 did: two blocks, the pause banner with its date picker, the retry buttons, the runs list
  mark, the log, the cycle view and the day detail with two prices and two moments, the count of days with no close orders on the simulation
  page.
- **The owner sees, on Telegram:** nothing new.

## The decisions and calls, each under one PR

| Item | PR | Note |
| --- | --- | --- |
| Decision 1, order of checks | 2 | |
| Decision 2, the 10:00 pause and its options | 2 | its web form is a view of PR 2's routes, in PR 3 |
| Decision 3, anything that blocks pauses | 2 | |
| Decision 4, the pause lasts | 2 | |
| Decision 5, any price of today | 1 | |
| Decision 6, the candle's price | 2 | |
| Decision 7, collection and probe are separate | 2 | the collector itself needs no code |
| Decision 8, no candle, no close orders | 2 | |
| Decision 9, the cutoff | 2 | |
| Decision 10, final for the day | 1 | |
| Decision 11, the plain notice | 1 | |
| Decision 12, only a split says "cancel" | 1 | amended by decision 17 |
| Decision 13, the close orders' books | 2 | |
| Decision 14, the two messages | 2 | |
| Decision 15, the simulator | 2 | |
| Decision 16, the stored day plan | 1 | |
| Decision 17, the owner's pause cancels the sent orders | 1 | task 13; between the two parts: PR 2; semi-automatic and automatic runs: PR 4 of the platforms |
| C1, what "split monitoring succeeded" means | 2 | |
| C2, one gate for every day and run | 2 | the empty limit part is stored from PR 1 on |
| C3, where the candle's close goes | 2 | |
| C4, today's fills never move today's plan | none | as built (`ibReplay`); pinned by a test in PR 1 task 9 |
| C5, "Retry" and "Resume" | 2 | |
| C6, the date | 2 | |
| C7, a day with no close part is held | 2 | |
| C8, the retry asks the collector once | 2 | |
| C9, the take-profit repeated unchanged | 2 | |
| C10, "Resend" repeats | 1 | |
| C11, replaced by decision 17 | 1 and 2 | PR 1 task 13 writes the mark whichever part is fixed; PR 2 meets it between the parts |
| C12, simulated days with no candle | 2 | the count on the result page is in PR 2's route and PR 3's page |
| C13, `ib-waiting-after-candles` | 1 | |
| C14, early-close day | 2 | |
| C15, nothing more after a cancel | 1 | |
| C16, the backfill | 1 | |
| C17, no close orders yet, last call | 2 | |
| C18, the notice once per run and day | 1 | |
| C19, the date on the 10:00 pause only | 2 | |
| C20, settings and parts | 1 | PR 2 uses the same rule between the two parts |
| C21, what ends the pause | 2 | |
| C22, what he hears before 10:00 | 2 | |
| C23, the cancel mark | 1 | with its cause, `split` or `pause` |
| C24, one cycle per day | 2 | |
| C25, "the market is open" | 1 | it replaces the way out that PR 1 removes |
| C26, a run created or resumed in the day | 2 | |

## Deploy note

Deploy each PR **outside 04:30 to 16:00 New York on a trading day** (best: after 16:00, or on a day with no session). A day must not start
under the old rules and end under the new ones.

- PR 1: migration `0061` runs at start-up, then the backfill, before any job starts. Check the log line `[main] ib day plans: N parts
  written`. Production holds two days of one closed run, so N is at most 4. PR 1 may be deployed on its own.
- PR 2: migration `0062` (new enum values only). There is no backfill: a day fixed by PR 1 has both parts and reads the same.
- PR 3: no migration.
- Rolling PR 1 back after a day was fixed under it: the old code reads the log rows, which PR 1 still writes with the whole orders, so an
  older image shows the day as before. The extra enum values and tables do not disturb it.

## Planner's calls

Each line: the decision; why; the passage it extends.

1. **Three PRs, "final for the day" in the first.** A part written once cannot live beside senders that replace orders (section 1, first
   invariant; the design expected two PRs, "Left to the builder").
2. **`ib_day_logs` keeps `state_json` and `orders_json` on message rows** as a copy of what the message showed; no reader of the day's orders
   uses it. The log page and the log check need it for old and new days alike (section 1, "Its existing columns keep the old days readable").
3. **A log row says which parts its message carried** in a new column `parts` (`limit`, `close`, `both`), null for old rows (section 1).
4. **The backfill is a start-up step**, not SQL: it needs the reader of the orders text, and an unreadable row must keep its `bad-log` flag
   ("Left to the builder", the backfill's place).
5. **An old row that cannot be read** gives a limit part `[]` and a close part with the raw text: the day has no readable orders, so it stays
   `bad-log` (C16).
6. **An old day's window opens at its newest sent row**, as C16 says. A day that had two different sends is judged on the newest one only; the
   earlier version's take-profit, judged until now, no longer counts (C16 against `ib-take-profit-rows`).
7. **The rule "no regular candle stored and the day's high reaches the price" stays** for a limit part fixed after 09:30. Section 1 says the
   day-high rule applies when the part was fixed before 09:30; read strictly it would drop this second rule and turn days with no candles
   `uncertain`. Reading taken: the sentence is about the first rule (section 1, third invariant). Ruled by the directing session (call 30).
8. **A price of today is dated by its own minute.** `ib_reference_prices` gets `priced_at` and the source `regular`; the message names the
   source, the price's minute is stored with the part (section 2, "The price of today").
9. **A stored candle counts as a price of today at its end**, any session of today, and only when it has ended (section 2).
10. **Before the day has a price the run page shows the star price and the books, and no orders** (blocked `no-price`). The evening's provisional
    preview goes with the provisional plan (section 6, "Removed: the provisional line"; anti-goal "a preview").
11. **The settle, undo, Confirm checked, fill, correction and settings routes answer `orders`**: `sent` when the write unblocked a skipped day and
    its first orders went out, `differ` when orders already sent no longer match, null for neither. Section 4 takes `resent` and `delivered`
    away; without a word in their place the owner would not learn on the page that the first orders went out.
12. **Typed fills, corrections and every settings save now raise the notice too.** They sent nothing before; decision 11 names a late or
    corrected fill and a setting.
13. **A part is compared with its own kind**: the current plan is split as the stored one is, so the notice and the page can say which part
    differs (section 4, the detector).
14. **A plan that is now blocked counts as different only for `unsettled` and `no-funds`** (the cycle looks ended). Every other block says
    nothing about the books, or is a split's and has its own message (section 4; C13).
15. **When the notice is about a cycle that looks finished it carries the assumed days and their buttons**, as the message it replaces did.
    The first sentence is the plain notice's (C13).
16. **The owner's answer to an assumed split and a decided pair raise the plain notice**, not the cancel message. Section 4 names recorded,
    entered and amended splits; decision 11 names "a split answer". A removed owner's split is a split event: call 29.
17. **A split's cancel looks at active runs.** A paused run has no orders left to cancel: the owner's pause (decision 17) and a split hold both
    write the mark in the lock section that pauses the run (section 4).
18. **A day hold is written with the cancel mark** (`ib_holds`, reason `no-data`), so the replay needs no new rule (C23, C7).
19. **"The market is open" is per run and day** and is kept in `ib_day_notices` (kind `market-open`). The Telegram message has one button per
    waiting run (C25, "for the run").
20. **That the outside calendar said closed is kept in memory** and shown on the run page from there: C25 says nothing is written. After a
    restart the start-up pass asks again.
21. **The first orders of a day are always a `morning` log row**, also when a settle or a split answer released them in the day; `resend` means
    repeated text only (section 1, the log).
22. **The price of today is asked by the passes and the unblocking events**, no longer after a collection run. The passes read the stored
    candle themselves, so the wait is at most one pass (PR 2 moves the tries to each half hour) ("Left to the builder", the gate's tries).
23. **PR 2: the gate runs at 04:30 and then each half hour to 09:30, and the pause step at 10:00**, on crons of its own; the close step is called
    by the candle job. The passes from 10:30 on, `passKindAt` and `retryUntilOf` are removed (same passage).
24. **PR 2: the engine is called once per part** with that part's price. `ibPlan` takes `part` and `ref`; the figures that need no price come with
    either call (section 7).
25. **PR 2: "Paused until" on Telegram is one button for each of the next five trading days** and "no end". Telegram has no date entry and the app
    knows no public address of its web page, so a button cannot open it; a further date is set on the web (section 3; the design says the
    split button opens the run page).
26. **PR 2: the split option on Telegram is a line that names the run page**, for the same reason. Should the owner want the button, an optional
    setting with the app's address is a small addition (section 3, "Add a split manually").
27. **PR 2: one 10:00 message lists every run it paused**, with a block and a button row per run (Risks, "One provider").
28. **PR 2: the owner's pause between the parts cancels the take-profit already sent**: the message, the mark, no close part that day, and the limit
    part judged no more (decision 17, C23).

Ruled by the directing session after the check against the code:

29. **Removing an owner's split after the orders went out is a split event** (ruled by the directing session): the cancel message and the mark, by
    the same path as an entered split. The orders were built on a split that did not happen (PR 1 task 12).
30. **Call 7 stands** (ruled by the directing session): the rule for a day with no regular candle stored is kept as built; the design's sentence is
    about the first rule only (PR 1 task 16).
31. **"Resend" renders the stored parts in the language set now and without the booked share count** (ruled by the directing session). Both are known
    limits in the day-plan topic and the followups file; no rendered text is stored (PR 1 task 8).
32. **A split cancels a day whose plan differed already for another reason**, a late fill or a missing close (the planner's): the cause is not
    told apart, and after a split the orders at the broker deserve a look anyway (PR 1 task 12).
33. **The owner's pause cancels from the day it is pressed** (ruled by the directing session, decision 17): with a part fixed, before that day's close,
    it sends the cancel message with its own wording, writes the mark with the cause `pause` and holds from today; nothing more is fixed that day, also
    after a resume. After the close, or with no part fixed, it is as today. An undelivered cancel message is repeated for both causes (PR 1 task 13).
34. **No plain notice for a paused run** (ruled by the directing session; it replaces the earlier ruling "compare as if active"). The rule "as if
    active" is dropped: no path leaves a paused run with a fixed part and no mark. A split hold raised by a pass or a pre-market jump writes the
    mark in the same lock section, and the owner's pause does too; after the close the order day is the next one (PR 1 tasks 9, 12, 13).
35. **Closing a run after its orders went out sends no cancel message** (the planner's): decision 17 names the pause alone. A known limit in the
    followups file.

## Contradictions found in the design, and the reading taken

- Section 1 says a day's orders are the union of the parts; section 4 speaks of "the table" staying as sent. Reading: the parts.
- Section 1's day-high sentence against today's second rule for days without regular candles: planner's call 7.
- C25 says "Resend" was the way out and "no longer plans"; the design lists C25's replacement under no section. Reading: it belongs with the
  change of "Resend", so PR 1.
- Section 3 says the Telegram button for a split opens the run page; the app has no public address in its settings: planner's calls 25 and 26.
- Decision 11 lists "a split answer" under the plain notice while section 4's cancel list has "entered": reading in planner's call 16.

## Found beyond the design

Readers of the day's orders, or of "the day was served", that the design's list does not name:

- `loadIbParts` (`apps/server/src/domain/ib/load.ts`) picks which days' candles are read from the sent days: PR 1 task 17.
- `settledTold`, `withdrawalsLocked` and `decideRun` (`apps/server/src/wire/ib-take-profit-notice.ts`) judge sent rows on their own: PR 1 task 17.
- `touchesUnsettled` (`apps/server/src/wire/ib-after-candles.ts`): PR 1 task 17.
- `warnDays` and `settledByFills` (`apps/server/src/domain/ib/assumed-views.ts`), the end of a cycle (`apps/server/src/domain/ib/cycle-end.ts`, the days it leaves), the settle by
  hand (`apps/server/src/domain/ib/settle.ts`) and the pending view's market-on-close days (`apps/server/src/domain/ib/pending-view.ts`) read the sent days: PR 1 task 17.
- `simDay` (`apps/server/src/sim/ib-sim-day.ts`) builds a sent day itself: PR 1 task 17, PR 2.
- `blockedNow` (`apps/server/src/domain/ib/plan-blocked.ts`) plans with no price on purpose; with "no price, no plan" it would read every run as
  blocked and take the reverse choice away: PR 1 task 5.
- `skippedDay` plans with no stored price on purpose and would name every skip `no-price`: PR 1 task 5.
- `reachedOwner`, `reachedAgainst`, `replacesReached`, `isProvisionalRow`, `provisionalOnly`, `guardPending` and the "newest moment" of `logPlan`
  exist only for replacements: PR 1 tasks 4, 5, 8 and 12 (`guardPending` stays).
- `sentTime` (`apps/server/src/wire/ib-split-jump.ts`) and `releaseExplainedHolds` (`apps/server/src/wire/ib-after-split.ts`) read the sent row to word or
  repeat the cancel: PR 1 task 12.
- `todaysRow` of `ibStatusBlocks` (`/status` reads T and the mode from the newest sent row): PR 1 task 18.
- `cycleDayDetail` (`headId`) and the web's `runSentText`, `ib.cycles.detail.sentReplaced`, `ib.cycles.sent.resend`: PR 1 task 20 (server), PR 3 (words).
- `setIbStatus` asks for the sent row to date the owner's hold (through `pauseFrom`): PR 1 task 13.
- `sentToday`, `servedOrUnknown`, `unsentAtFinal`: PR 1 task 19.
- `scripts/measure-ib-routes-seed.ts` and `scripts/measure-ib-routes.ts` write sent rows by hand: PR 1 task 26.

Senders of changed orders that the design's list does not name:

- `finalizeReference`, `finalizePass`, `serveStoredReference` and `referenceAfterCandles` (`apps/server/src/wire/ib-premarket.ts`), above `replaceProvisional`:
  PR 1 task 4.
- `sendAgain` (`apps/server/src/pipeline/ib-day-paused.ts`), the undelivered retry, plans again: PR 1 task 8.
- `PressAborted` in `apps/server/src/http/routes/ib-pending.ts` sends changed orders on the failure path too: PR 1 task 10.
- The split calendar's read and its dismissal (`sendWaitingOrders` with other labels) send first orders, which stays: PR 1 task 6.
