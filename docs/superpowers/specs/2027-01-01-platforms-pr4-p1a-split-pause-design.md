# Trading platforms, PR 4 piece 1a: a split pauses every run — Design

Written 2027-01-01 against `main` at `336256a1` (#346). The first of the two pull requests of piece 1 in
`docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md` (the **pieces document**). It touches every run he has today, so it is read and
approved on its own. The second is `docs/superpowers/specs/2027-01-01-platforms-pr4-p1b-hooks-design.md`.

Truth order for the builder: code, then agent docs, then "As built today" here. Times are New York. MR, VR and IB are mean reversion, Value
Rebalancing and Infinite Buying. "(new)" marks a name that does not exist yet.

## Intent and why

A split changes share counts and prices overnight. Orders in the old terms are then wrong, and so is a plan that mixes old shares with new
prices. Today each strategy deals with it in its own way, and IB goes on by itself after a recorded split. He wants one rule: the run stops,
says why, and goes on when he says so.

## Goals

- G1. A detected split pauses every active run on the ticker, with one message that says what to cancel and what to answer.
- G2. One stored row per run and split event. Every trigger, question, repeat and resume reads it.
- G3. He can answer at once, on every strategy, whatever found the split.
- G4. His answer or his Resume also sends today's orders again, when the day allows it.
- G5. A price jump is noticed on every ticker that has a run, by one test.
- G6. The code that is replaced is gone.

## Non-goals

- No new kind of split check, and no rule that second-guesses the price test.
- No placing or cancelling by the app, no broker read, no other pause cause (piece 1b).
- No change to how a split scales books, and none to IB's owner splits, pairs and merges.

## Anti-goals

| | Must not happen | Test |
| --- | --- | --- |
| N1 | A run goes on by itself | Record, drop and re-record a split: paused until he answers or resumes |
| N2 | A run is paused twice for one split | Due, then pending, then recorded, then resumed: the next five passes change nothing |
| N3 | The pause changes the books | Books before and after the pause are equal |
| N4 | Orders go out in the wrong terms because the pause was not written | Make the pause write fail: the planners still plan nothing |
| N5 | A pause nobody heard of | Make the send fail: the next pass sends it again, for each strategy |
| N6 | A paused run with no way on, or silent | For each row of the table, what the message asks for resumes the run, also with fills on the split's day; the 07:30 line names the press |
| N7 | A jump is missed because no IB run trades the ticker | A ticker with only an MR run, and one with only a VR run: both are paused |

## The owner's decisions

- "But remember these. - a split detection pauses all run with all strategies."
- "A price jump is only noticed on a ticker that an active Infinite Buying run holds. -> a price jump is noticed on a ticker that has any
  run with any strategy." (His fix after he read this design.)

His working rule 6: "Do not make logic too complex and do lean toward user's manual intervention, giving user enough information." Still
binding from before: an order that went out is final for the day, and nothing sent is replaced.

## Readings and calls

None of these is his word.

- C1 (*reading*). "All run" includes runs at mPOP, runs at every level, and runs that hold no shares.
- C2 (*call*). A split pauses on its day, not when it is announced.
- C3 (*call*). A split event is a ticker and a day. Two findings within three trading days of each other are one event (`near` in
  `apps/server/src/domain/split-calendar.ts`, the rule answers follow today).
- C4 (*call*). An answer with figures stands when the same split is found in another way. A "no split" given before anything was recorded is
  asked once more when a record comes, the same for all three strategies.
- C5 (*call*). He never waits for the provider to answer. Orders can still wait for a close in known terms; see "What can still wait".
- C6 (*call*). Resume is refused only while the books are known to be unanswered. The refusal names the question and where it is.
- C7 (*call*). Only a price change that fits a split ratio is a jump. Missing closes pause the IB run, as today, and no other run.
- C11 (*reading*). "Any run" is a run that is active or paused, also one that holds no shares: its plan is worked out from the same closes,
  so its orders would be wrong too. The code shows no reason to leave it out. Today IB does leave it out.
- C12 (*call*). The test and its tolerance stay as they are. A false alarm is his to judge, with "No split".
- C8 (*call*). The pause voids a day only while its orders can still fill: until the close of the regular session (`sessionCloseOf`).
- C9 (*call*). His answer resumes a run that the split paused. A run he had paused himself stays paused.
- C10 (*call*). When an expected split turns out not to exist, the run stays paused. He gets a message with a Resume button.

## As built today

Verified at head.

- `strategy_runs.status` has no reason beside it. Only IB has one: `ib_runs.hold_reason`, with the one value `split-suspected`.
- **IB.** A jump (`splitJumpOf`) or closes that look like a split or are missing (`splitSuspected`, both in
  `apps/server/src/domain/ib/split-check.ts`) pause the run by `pauseForSplit`. A pending or due split only skips the day (`skippedDay`). A
  recorded split is assumed by the cycle; `cancelForSplit` (`apps/server/src/wire/ib-day-cancel.ts`) voids the day when its orders change. A
  record that explains a suspicion releases the run by itself (`releaseExplainedHolds`).
- **The jump test is IB's alone.** `splitBand` (`packages/strategies/src/ib/math.ts`) holds the tolerance. `splitJumpOf` compares the last
  close with the day's stored price, per IB run, and only for a run with shares. That price is the first price of today that was found
  (`storeReference` in `apps/server/src/domain/ib/reference-price.ts`), one row per ticker and day in `ib_ref_prices`. MR and VR never ask
  for a price of today.
- **MR and VR** stay `active`. `loadSplitHold` (`apps/server/src/domain/run-split-hold.ts`) works out on each read whether a recorded or due
  split has no answer. Pending splits and jumps are not in it. A pending split stops a plan only because `fetchCloseOutcome`
  (`apps/server/src/pipeline/close.ts`) gives no close.
- The MR and VR answer (`answerSplit` in `apps/server/src/domain/run-split-answer.ts`) already takes a split with no ratio: edited figures
  with a ratio he types, or "No split". It refuses when a fill dated on or after the split's day is booked (`split-fills-after`), "No split"
  too. A jump between two closes is dated the day before it is seen, so yesterday's correct fills block every answer.
- `run_split_asks` says one thing: the question of a run and day was sent.
- The fill gate (`splitGateCheck` in `apps/server/src/domain/split-gate.ts`) refuses a fill dated on or after an unanswered split's day.
- An IB day is fixed once. A day with a cancel mark is never fixed again (`fixDayLocked` in `apps/server/src/domain/ib/fix-day.ts`).
- `sendWaitingOrders` (`apps/server/src/wire/ib-waiting-send.ts`) sends only runs with a `skipped` row of today. A run paused at the start of a
  pass has a `paused` row, so it is left out.
- `expectedSplitOf` (`apps/server/src/domain/ib/expected-split.ts`) takes a `split` or `manual` correction as an answer to a due split, but not
  "no split".

## What he sees

**The pause message**, one per run:

> TQQQ split 2 for 1 on 2027-02-10. Run 12 "TQQQ base" is paused.
> Cancel at the broker, if they are still there: BUY LOC 14 @ 61.20, SELL LOC 30 @ 66.00.
> You held 30 shares. How many do you hold now? [60 shares] [No split] Other numbers: on the run page.

- IB, recorded split: "The run counts 60 shares now. Compare with the broker, then resume. [Resume]"
- A jump, every strategy: "A price check compared TQQQ 120.10 (close of 9 Feb) with 60.40 (10 Feb, 04:31). That fits a split of 2 for 1. It can
  also be a real fall. Look at your share count at the broker." MR and VR have the button [No split]; ratio and count are entered on the run
  page. A run with no shares is asked for the ratio only.
- IB, pending, due or jump, after that: "Enter the split, or answer 'no split', on the run page."
- MR or VR, with fills on the split's day or later: "2 fills are dated on or after the split: 1 on 10 Feb, 1 on 11 Feb. If it was a split: delete
  them on the run page, answer, then book them again. 'No split' works at once." The refusal says the same.
- Recorded after a "no split": "The provider now records TQQQ 2 for 1 on 10 Feb. Your 'no split' still stands: the run counts 30 shares."
  Buttons: IB [Count the split] [No split, I am sure]; MR and VR the question again, with [60 shares] [No split].
- Nothing recorded after all: "The expected split of TQQQ is gone. Resume the run. [Resume]"
- IB, a split found earlier is now recorded: "The split of TQQQ is recorded. Check the count and resume. [Resume]"

**Each trading morning at 07:30**, every run with the pause cause `split` gets one line, whether its event is open or closed. It says what is
open and what to press: "Run 12 is paused since 10 Feb: TQQQ split 2 for 1. Answer on the run page how many shares you hold"; "the split is
recorded: check the count and resume"; "the expected split is gone: resume". All strategies get it from one step.

**Lists, run pages, Dashboard, `/status`, `/orders`** show the open question, also for a run he paused himself: "Paused: split 2 for 1, not
answered". The IB page shows a pending or due split for as long as its event is open. The Dashboard gives no value to an MR or VR run with an
open event, as today.

**A refused Resume**, on the web and on the Telegram button: "TQQQ split on 10 Feb is not answered. Answer it on the run page first."

## The design

### 1. What is stored

**`run_split_events`** (new) replaces `run_split_asks`. One row per run and event:

| Column | Meaning |
| --- | --- |
| `run_id`, `effective_on` | The key. The day is the split's day; for a jump between two closes it is the day of the second close (`holdSplitOn`), for a jump of today's price it is today |
| `found` | The strongest finding so far: `missing`, `jump`, `due`, `pending`, `recorded` (also a split he entered on an IB run) |
| `numerator`, `denominator` | The ratio, null while unknown. Null for a jump: the ratio it fits is only a guess |
| `seen_json` | A jump: the two prices, their times and the ratio they fit, for the message and the page |
| `was` | `active` or `paused`: how the run was found |
| `opened_at` | |
| `told_at` | The pause message reached a chat (or was recorded, with no chat allowed) |
| `asked_at` | The question of MR or VR was sent |
| `voided_json` | MR: the ids of the rows this event voided. "No split" opens them again, and a repeated message lists them |
| `orders_wait` | VR: he answered and no ladder could go out yet |
| `closed_at`, `closed_by` | `answered`, `resumed` or `gone` |

`told_at` and `asked_at` are two fields because the question can come later than the pause: a jump first, a ratio after.

**`strategy_runs.pause_cause`** (new): `split`, or null. Null on a paused run means he paused it. `ib_runs.hold_reason` goes. Piece 1b adds
its own causes.

**An open event means a run that does not plan.** A row without `closed_at` belongs to a paused run. If a pass finds one on an active run, a
write was cut off, and the pass pauses the run again.

### 2. Finding

`openSplitFor(run, today)` (new) replaces the rule inside `loadSplitHold` and serves all three strategies. It only reads. It answers the
oldest split of the ticker that applies to the run and is not closed for it:
- a recorded split of either source, a pending row, or an open calendar entry, dated today or earlier and after the run's creation day;
- a jump that the shared test finds in the stored prices now, for the same days;
- its own open `jump` or `missing` event.

Because the test is a read of two stored prices, a failed event write does not let a run plan. So no run has to read another run's event.

Old recorded splits stay out by `splitHoldFrom` for MR and VR, and by a new setting `splitPauseFrom` for IB (the day of the first start with
this change).

**The jump test** (`jumpOn`, new, `apps/server/src/domain/split-jump.ts`) is per ticker. It knows no run and no strategy. `splitBand` and
`ibCloseAt`, which it needs, move to `packages/strategies/src/split-prices.ts` (new); IB imports them from there. It makes two comparisons:
1. The close of the previous trading day with the day's stored price. The jump is dated today.
2. The close of the day before that with the close of the previous trading day. The jump is dated the previous trading day.

The closes are read through the recorded splits, as IB does, so a recorded split is not found again as a jump. With a close or the day's price
missing, that comparison is not made: no finding, no pause.

**The tolerance** is unchanged: the price is within 15% of a whole ratio from 2 to 100, in either direction. A fall of 42.5% to 57.5% fits
2 for 1. Every fall from 61.7% to about 99% fits some larger ratio. Upwards, a price 1.7 to 2.3 times the old one fits 1 for 2, and every one
from 2.55 times on fits too. Where several ratios fit, the smallest is shown. A 3-for-2 split is not a jump; IB's notice for such moves stays
IB's.

**The jump step** (`lookForJumps(tickers?)`, new, `apps/server/src/wire/split-jump.ts`) is the one caller that fetches. Per ticker of every
active or paused run of any strategy (`coveredTickers` gives the list), one at a time:
1. Ask for the last close and its splits (`fetchCloseOutcome`), unless the day's price and close are stored. So a split that the provider reports
   is recorded first. Pending: no jump test; the pending split is the finding.
2. Store the day's price (`storeReference`), unless it is stored.
3. Make the test. On a finding, open the event for every run on the ticker (section 3).

A second caller for the same ticker waits and then finds the events there: the 07:30 job and IB's 07:30 pass start in the same minute.

It runs, for all tickers, at the start of every IB pass (04:30 to 15:00) and of the 07:30 job, before anything is planned and before a pass
can end for want of an IB run. It also runs for one ticker where IB looks today: when a price is stored for waiting orders, in
`cancelDueDays`, and at every Resume, now of any strategy. Once the day's price and close are stored, a look costs no request. A ticker with
no price yet is asked again by the next pass. On a day that the outside calendar calls closed it is not run.

**The day's price is stored once.** A fall later in the day is seen the next morning, by comparison 2. IB's plan uses the same stored price,
as it does today. `ib_ref_prices` keeps its name although it is shared now: over 40 test files name it. `AGENTS.md` lists it as shared.

**Closed for this run** means one of these:
- The event row is closed by `resumed`.
- An answer with figures, or the automatic one. MR, VR: a `run_split_answers` row near the day. IB: a `split` or `manual` correction dated on or
  after the day, as `expectedSplitOf` reads.
- "No split" near the day, while nothing is recorded. Once there is a record it counts only if he gave or confirmed it after that: the event
  was closed with `found` = `recorded`. This is a read, so it holds when a write fails. A "no split" from before `splitPauseFrom` always counts.

**A closed event opens again** in three cases only:
- the provider records another ratio for the same ticker and day, and the run counted the old one without an answer of its own;
- he said "no split" before anything was recorded, and now a record comes. Once: his next answer closes it with `found` = `recorded`;
- it was closed as `gone`, and the split is found again.

### 3. Pausing

`openSplitEvents(ticker?)` (new) goes through the active and paused runs, takes `openSplitFor`, and works in two steps.

1. **Pause**, under the run lock, in one transaction: write or update the event row; set an active run to `paused` with the cause `split`; void
   the day if its orders can still fill. MR: today's `open` rows of `mr_orders` become `cancelled` with the reason `split`. IB: the cancel mark
   and the hold row, by `markCancelledLocked`. VR stores nothing for a day, so nothing is voided; the message lists the open rungs. Piece 1b
   adds a stored VR list and voids it here.
2. **Tell and ask**, with the lock let go: one message for a row without `told_at`, with the question in it for MR and VR. This step covers
   runs that were paused already. A row that was told but not asked gets the question alone.

It is called: after a split is recorded (in place of `makeSplitHoldStart` in the `onRecorded` chain); at the start of every IB pass and of
the 07:30 job, before either can end early because it has no run to serve; after each split-calendar read, and after a dismissal or a
restore; after he enters or removes a split on an IB run; and by the jump step for its ticker. IB's check for missing closes opens an event
for its own run only.

A run with no shares (MR, VR) is answered by itself (`answerAuto`) when the ratio is known. The event closes as `answered`; the run stays
paused (C1) and its message has the Resume button. **Without a ratio, so always for a jump, it is asked** for the ratio or "No split". An
automatic answer would leave the last close in the old terms, and the next plan would buy at twice the price or half of it.

**When the split is gone** (an entry dismissed or dropped from the calendar, a pending row dropped, his own split removed) and nothing else
holds the event open, it closes as `gone` and the message with Resume goes out.

### 4. Answering and resuming

**MR and VR** keep their one form, `answerSplit`. It takes its split from `openSplitFor`, so it also takes a pending split and a jump. A split
with no known ratio uses the path for that which exists. For a run with no shares it takes the ratio with a count of 0; today it refuses that
(`invalid-split-answer`). The answer, the closed event and the resumed status are one transaction.

**Fills on or after the split's day** (MR, VR). "No split" is always accepted: it stores a row and changes no figure. An answer with figures is
still refused (`split-fills-after`). Message and refusal give the steps: the fills by date and count; delete them (MR: the newest of a bucket
first; a held run may delete, as today); answer; book them again.

**IB** keeps its forms: `enterIbSplit`, and `addIbCorrection` with "no split" or hand-typed books. The two places that ask `holdReason` ask for
an open event instead, and the date of a "no split" is the event's day. `expectedSplitOf` takes a "no split" near the day as an answer.

**A record after "no split".** The event opens again and the run is paused, or stays paused. Resume is refused until he does one of two things.
- MR, VR: he answers again, and the new answer takes the place of the "no split" row in one write. `takeBackSplit` is not used, so
  `split-answer-used` cannot stop him: a "no split" changed nothing that must be undone. Fills since the split's day need the steps above. A VR
  cycle opened in between is read through the new answer (`cycleThroughAnswers`): shares and lots scale; V, band and Pool stay as worked out
  with the old count, and the reply says so.
- IB: "Count the split" removes the "no split" (`removeIbSplitAnswer`). The run then counts the split, the reply shows the count, and Resume is
  allowed. "No split, I am sure" closes the event, stores nothing new and resumes. Where the removal is refused (`ib-cycle-closed`: a cycle
  has ended since), the reply says so and sends him to the hand-typed books, dated today, which answer the event.
- IB denies a split only by a "no split" of exactly its day (`splitAnswerOn`). If the record has another day, the run counts the split already.
  Then the recorded row of the table applies, and "no split" stores a correction on the recorded day.

**`resumeRun(runId)`** (new, `apps/server/src/wire/run-resume.ts`) is the only way to resume: `PATCH /api/mr/runs/:id`, bulk status, the VR
and IB status routes, and the Telegram button. Under the run lock:
- MR or VR with an open event: refused.
- IB with an open event whose `found` is not `recorded`, or with a "no split" on the recorded day: refused.
- Otherwise the event closes as `resumed`, the cause is cleared, IB's hold row ends, and the run is active.

Bulk resume leaves refused runs paused and names them in its answer.

**Taking an answer back** (`takeBackSplit`) opens the event again and pauses the run.

### 5. Today's orders again

`sendToday(run)` (new, one function per strategy behind one name) runs after an answer that resumed the run and after every Resume. After a
split is recorded it also runs for active runs on the ticker that still wait: MR with no row of today, VR with `orders_wait`, IB with a
`skipped` or `paused` row. A VR run that answered in the morning and got its ladder does not get it twice; a ladder sent clears the mark.

| | Does | Nothing goes out when |
| --- | --- | --- |
| MR | After "No split" today, also when his Resume comes later in the day: the rows this event voided are `open` again and listed; no price is needed. Else `planMrAfterSplitAnswer`, renamed; its branch `unchanged` goes | It is before 07:30 or after the close. After a plain Resume also when today has a row that is not cancelled for `split` |
| VR | `sendVrLadderAgain`, also after "No split". Its early return for that answer goes | It is before 07:30 or after the close and a cycle step is due |
| IB | `sendWaitingOrders`, which now also takes a run whose row of today is `paused` | The close has passed, or the day was fixed before |

MR's rows are opened again and not planned anew because a day can already have a booked fill, and a new plan could then buy twice. So that
fill stops nothing. If today had no plan yet, "No split" plans it. After "No split" the MR and VR messages begin: "Nothing changed. Place
again only what you cancelled." When nothing goes out, the reply says why and when the next orders come.

**An IB day that was sent and then voided stays void.** His rule from the two-step day is that an IB day has one list and never a second
version. The common case is not hit by this: a split is normally found at 04:15 or 04:30, before the day is fixed.

### 6. The check under the lock

The planners of MR and VR ask `openSplitFor` once more under the run lock, after the close fetch, which can itself record a split. The check
reads the sources and not only the event row, so it holds when the pause could not be written. It replaces the two checks of today: the
second `loadSplitHold` in `planRun` (`apps/server/src/pipeline/day.ts`) and the one in `decide` (`apps/server/src/pipeline/vr-day.ts`). IB's own
plan blocks for a pending, due or jumped split stay, as its check under the lock; the jump block calls the shared test, also for a run with no
shares, and like the event it does not apply to a run created that day.

### 7. What can still wait

While a split is **pending**, the provider's prices are already in the new terms and the stored ones are not. No planner gets a close then,
with or without his answer. (MR's voided rows after "No split" need none.) He can answer and the run is active, but its orders wait for the
record. The recorder tries again with every price request, at most once an hour. The run's line says: "Answered. The orders follow when the
prices of TQQQ are corrected." To use the provider's price for runs that answered would need a second close rule for a case of an hour or
two, so it is left out.

### 8. Every case

Read a case like this: take the row of part A for strategy and finding. Then apply the row of part B for the time and the row of part C for
the run's state; they change only what they name. Part A is an active run, on a trading day, after its orders went out and before the close.

- "Event" in *Written* is an open event row, and the run is paused with the cause `split`.
- **Figures**: the question with the count the ratio gives. **No figures**: he types ratio and count, or answers "No split".
- "List": the message names the voided orders to cancel at the broker.

| # | Case | Written | Voided | Message | He does | Resumes | Sent then |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A** | **MR** | | | | | | |
| 1 | recorded | Event | Today's open rows | List, figures | Answers | The answer | Today's plan |
| 2 | pending | Event | Same | List, figures | Answers | The answer | Plan, once the split is recorded; after "No split" the voided rows at once |
| 3 | calendar entry due | Event | Same | List, figures; none if the ratio cannot be read | Answers | The answer | Today's plan |
| 4 | jump | Event | Same | List, both prices and the ratio they fit, no figures | Looks at the broker, answers | The answer | Today's plan |
| 5 | entered by him on an IB run | As 1 | As 1 | As 1 | Answers | The answer | Today's plan |
| 6 | his split removed | Open event: `gone`. Answered: nothing | Nothing | "Is gone", Resume | Resumes | Resume | Today's plan |
| 7 | ratio amended | Open event: new ratio, asked again. Answered: nothing | Nothing | New figures; if answered, the split notice says that his answer differs | Answers; or checks his count | The answer | Today's plan |
| 8 | recorded after his "no split" | Event open again, once | Today's open rows | List; "your 'no split' still stands, N shares counted"; figures | Answers again: figures or "No split" | The answer | Figures: today's plan. "No split": the voided rows again |
| | **VR** | | | | | | |
| 9 | recorded | Event | Nothing stored | Open rungs, figures | Answers | The answer | The ladder; or the cycle step that is due |
| 10 | pending | Event | Same | Open rungs, figures | Answers | The answer | Ladder, once the split is recorded |
| 11 | calendar entry due | Event | Same | Open rungs, figures or none | Answers | The answer | The ladder |
| 12 | jump | Event | Same | Open rungs, both prices and the ratio they fit, no figures | Looks at the broker, answers | The answer | The ladder |
| 13 | entered by him on an IB run | As 9 | As 9 | As 9 | Answers | The answer | The ladder |
| 14 | his split removed | As 6 | Nothing | As 6 | Resumes | Resume | The ladder |
| 15 | ratio amended | As 7 | Nothing | As 7 | As 7 | The answer | The ladder |
| 16 | recorded after his "no split" | As 8 | Nothing stored | As 8, with the open rungs | As 8 | The answer | The ladder |
| | **IB** | | | | | | |
| 17 | recorded | Event; hold row `owner` | The day: cancel mark | List, the new count, Resume | Checks, resumes | Resume | Nothing today: the day had its list |
| 18 | pending | Event; hold row `owner` | Same | List, "enter it or answer no split" | Enters the split or "no split" | The answer | Nothing today |
| 19 | calendar entry due | As 18 | Same | As 18 | As 18 | The answer | Nothing today |
| 20 | jump | Event; hold row `split-suspected` with trigger and prices | Same | List, both prices and the ratio they fit | As 18 | The answer | Nothing today |
| 21 | closes missing | As 20, trigger `missing`; this run only | Same | As today | As 18 | The answer | Nothing today |
| 22 | entered by him on this run | The correction; the event closed as `answered`. An active run is not paused | The day, if its orders change (`cancelForSplit`) | The cancel message, as today | Nothing | The entry, if a split had paused it | Nothing today |
| 23 | entered by him on another IB run | As 17 | As 17 | As 17 | As 17 | Resume | As 17 |
| 24 | his split removed | Open event: `gone`. Closed by Resume: `gone`, no pause | The day, if its orders change | "Is gone", Resume; or the cancel message | Resumes, if paused | Resume | Nothing today |
| 25 | ratio amended | Counted without an answer: event open again, hold row `owner`. Answered by a correction: nothing | The day | List, old and new ratio, Resume | Checks, resumes | Resume | Nothing today |
| 26 | recorded after his "no split" | Event open again, once; hold row `owner` | The day: cancel mark | List; "your 'no split' still stands, N shares counted" | "Count the split", checks, resumes; or confirms "no split" | Resume; or the confirmation | Nothing today |
| **B** | **Time** | | | | | | |
| 27 | MR, before 07:30 | | Nothing | No list | | | By the 07:30 job |
| 28 | MR, after the close | | Nothing: rows stay `open` | No list | | | Nothing; the reply says "next trading morning" |
| 29 | MR, closed day | | Nothing | No list | | | As 28 |
| 30 | VR, before 07:30 | | | As part A: rungs from before can stand at the broker | | | By the 07:30 job if a step is due, else the ladder at once |
| 31 | VR, after the close | | | Rungs, "if you placed them as standing orders" | | | The ladder; a due step waits for the morning |
| 32 | VR, closed day | | | As 31 | | | As 31 |
| 33 | IB, before the day is fixed | | Nothing | No list | | | Today's orders, at once if there is a price of today, else by the next pass |
| 34 | IB, after the close | Hold row from the next trading day | Nothing: no cancel mark | Only a take-profit limit not booked as filled: "can be live until 19:50" | | | Nothing; "next trading morning" |
| 35 | IB, closed day | As 34 | Nothing | No list | | | As 34 |
| **C** | **Run's state** | | | | | | |
| 36 | MR, paused by him | Event with `was` = `paused`; status and cause stay | As A | Same, and "the run stays paused by you" | | His Resume, after the answer | After his Resume |
| 37 | VR, paused by him | As 36 | As A | As 36 | | As 36 | As 36 |
| 38 | IB, paused by him | As 36; no second hold row, but a `split-suspected` one for 20 and 21 | Nothing: his pause voided the day | As 36, no list | | His Resume: at once for a recorded split, else after the answer | Nothing today if his pause voided orders that had gone out. Else as 33 or 34 |
| 39 | MR, paused for another cause (from 1b on) | As 36; the cause stays | As A | As 36, naming the cause | | As 36 | As 36 |
| 40 | VR, the same | As 39 | As A | As 39 | | As 36 | As 36 |
| 41 | IB, the same | As 38; the cause stays | The day, if it has no mark | As 39 | | As 38 | As 38 |
| 42 | MR or VR with no shares, ratio known | Event, closed as `answered` by itself; the run stays paused | As A | "Held no shares", Resume | Resumes | Resume | As A |
| 43 | MR or VR with no shares, jump or no ratio | Event | As A | As A, asks for the ratio only | Enters the ratio, or "No split" | The answer | As A |
| 44 | IB with no shares | As A, now also for a jump | As A | As A; no count to check | As A | As A | As A |

Three rules hold for all rows:
- A later finding of the same split updates `found` and the ratio and pauses nothing again. When an IB event becomes `recorded`, its hold row
  becomes `owner` and he gets the "is recorded" message. An MR or VR question that had no ratio is sent again with figures.
- A pause message that did not reach him is sent again by the next call of `openSplitEvents`. "Is gone" and "is recorded" have no mark: the
  07:30 line says the same. For a day voided by a split event, the event's message
  is the cancel message, so `cancelAgain` leaves it alone.
- After the close, an MR or VR fill dated on the split's day or later is refused until he has answered, as today. Then it books: MR's rows are
  still `open`, so it finds its order.

### 9. What goes

| Goes | File |
| --- | --- |
| `run_split_asks`, `asked`, `markAsked` | `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/db/repos-run-splits.ts` |
| `ib_runs.hold_reason` and its readers | `apps/server/src/db/schema-ib.ts`, `apps/server/src/domain/ib/`, `apps/web/src/` |
| `releaseExplainedHold`, `releaseExplainedHolds`, `releaseExplainedSiblings`, `explainsHold`, `coversHold` | `apps/server/src/domain/ib/split-hold.ts`, `split-others.ts` and `split-hold-rule.ts` beside it, `apps/server/src/wire/ib-after-split.ts` |
| `makeSplitHoldStart`, `holdStep`, `holdStepOfPaused`, `sendHeldLine` | `apps/server/src/pipeline/split-hold-jobs.ts`, `apps/server/src/pipeline/split-hold-step.ts` |
| `SplitHeld` and the two hold checks of section 6 | `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/pipeline/day.ts` |
| `splitJumpOf`, `splitSuspected` but for its missing closes | `apps/server/src/domain/ib/split-check.ts` |
| `pauseForJump`, `holdSplitJumps`, `storePassPrices`, `holdForJump`, replaced by the jump step | `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/wire/ib-split-jump.ts`, `apps/server/src/wire/ib-price-today.ts`, `apps/server/src/pipeline/ib-day-paused.ts` |
| `splitHoldBadge`, `withSplitHold` | `apps/server/src/domain/run-split-badge.ts` |
| `splitHoldStatusLines`, `holdOf`, replaced by one reader of open events | `apps/server/src/wire/split-hold-status.ts`, `apps/server/src/wire/vr-status.ts` |

**`cancelForSplit` stays** for a split he enters or removes on the run itself, and for a ratio the provider amends. In the last case
`openSplitEvents` runs first, so `cancelForSplit` finds the day voided and has nothing to do; it still covers a run whose pause was cut off.
`cancelDueDays` (`apps/server/src/wire/ib-due-cancels.ts`) stays as its repeat. Its case "a recorded split the part does not assume" is dead
when the pass opens events first; the builder proves that with a test and cuts it.

**Small fix on the way:** closing a VR or IB run with orders out sends the message that MR's close sends today (`announceClosedRun`).

## Testing

- The table of section 8, one test per row of part A, and for parts B and C one per row against a recorded split and a jump.
- N1 to N6. Two findings in one pass. Two runs of different strategies on one ticker where one pause fails.
- "No split" with a fill of yesterday and one of today, MR and VR: accepted, and the voided orders are back once. Figures: refused with the
  steps.
- A record after "no split", for each strategy: paused once more; both ways on; the same record again changes nothing. VR with a new cycle,
  IB with an ended one.
- **Jumps.** A ticker with only an MR run, and one with only a VR run in mid-cycle: paused. MR, VR and IB on one ticker, found by the 04:30
  pass, and found first at 07:30 because there was no price before: one finding, one message per run. The 07:30 job and IB's 07:30 pass at
  once: no second message. A run with no shares, each strategy: paused; MR and VR go on by the ratio and by "No split", and the next plan is
  in the new terms.
- No price of today, or no last close: no pause, asked again by the next pass. A split reported in the same request is recorded and not
  taken for a jump. "No split" today: the closes of tomorrow do not ask again. The edges of 15%. For an IB run with shares
  the result is the same as today.
- IB's notice for a fractional move still goes out when the jump step stored the price.
- The event write of an MR run fails on a jump: nothing is planned. A record after a ladder went out: no second ladder.
- A failing send for each strategy, then the next pass. No second cancel message for an IB day.
- The Telegram button: resumes; refused with the reason; pressed twice.
- Migration: asked questions become event rows with `asked_at`; a question with a stored answer does not pause its run at the first pass; an IB
  run with `split-suspected` keeps its hold, and "no split" resumes it.
- First start: an MR or VR run with an unanswered split is paused once; an IB run with an old split is not.
- End to end: `scripts/e2e-split-holds.ts` and its parts, the IB split scripts, and one new story with an MR, a VR and an IB run on one ticker.

## Delivery

One plan, one branch, one pull request. 11 to 13 tasks.

| Step | Task | Files it alone edits |
| --- | --- | --- |
| First hand | Migration (`0062` or the next free number), event repository, `openSplitFor`, the pause transaction, answers that close events, the shared jump test and the move of `splitBand`, `ibCloseAt` and `storeReference` with IB's imports, the types of `resumeRun`, `sendToday` and `lookForJumps`, the close notice for all strategies, fakes | `apps/server/src/db/`, `apps/server/src/domain/run-split-*.ts` except the badge, `apps/server/src/domain/split-gate.ts`, `apps/server/src/domain/run-pause.ts` (new), `apps/server/src/domain/split-jump.ts` (new), `apps/server/src/domain/reference-price.ts` (moved), `packages/strategies/`, `apps/server/src/http/mr-close-notice.ts` |
| A | `openSplitEvents`, the jump step, messages, question, daily line, Resume button and `resumeRun`, `/status`, calendar | `apps/server/src/pipeline/split-hold-jobs.ts`, `apps/server/src/pipeline/split-hold-step.ts`, `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/wire/split-*.ts`, `apps/server/src/wire/run-resume.ts` (new), `apps/server/src/wire/capture-status.ts`, `apps/server/src/http/routes/run-splits.ts`, `apps/server/src/http/routes/split-calendar.ts`, `packages/telegram/src/bot.ts`, and in the same folder `split-holds.ts`, `splits.ts`, `i18n-split-holds.ts`, `i18n-split-recorded.ts` |
| B | MR: plan, check under the lock, `sendToday`, routes; the 07:30 job's call of the jump step, for MR and VR | `apps/server/src/pipeline/day.ts`, `apps/server/src/pipeline/mr-day-plan.ts`, `apps/server/src/pipeline/mr-send-today.ts` (new), `packages/telegram/src/digest.ts`, `packages/telegram/src/i18n-digest.ts`, `packages/telegram/src/i18n-mr.ts`, `apps/server/src/http/routes/mr-runs.ts`, `apps/server/src/http/routes/mr-runs-status.ts` |
| C | VR: the same, `/orders`, close notice | `apps/server/src/pipeline/vr-day*.ts`, `apps/server/src/pipeline/vr-send-today.ts` (new), `packages/telegram/src/vr.ts`, `packages/telegram/src/i18n-vr.ts`, `apps/server/src/domain/vr/`, `apps/server/src/wire/vr-status.ts`, `apps/server/src/http/routes/vr.ts` |
| D | IB: hold rows, answers, `sendToday`, close notice, every reader of `holdReason`; the calls of the jump step in the passes, the waiting sends and `cancelDueDays`; missing closes | `apps/server/src/domain/ib/`, `apps/server/src/wire/ib-*.ts`, `apps/server/src/pipeline/ib-*.ts`, `apps/server/src/http/routes/ib.ts`, `apps/server/src/http/routes/ib-entries.ts`, `apps/server/src/sim/ib-sim-parts.ts`, `packages/telegram/src/ib*.ts`, `packages/telegram/src/i18n-ib*.ts` |
| E | Web and Dashboard | `apps/web/`, `apps/server/src/domain/dashboard.ts` |
| Last hand, after all are merged | Wiring; what several tasks stop using: `holdStep`, `holdStepOfPaused`, `sendHeldLine`, `asked`, `markAsked`, `run-split-badge.ts`, `hold_reason`; a second migration that drops `hold_reason` and `run_split_asks`; all e2e scripts | `apps/server/src/main.ts`, `apps/server/src/pipeline/wire.ts`, `apps/server/src/http/app.ts`, `apps/server/src/pipeline/split-hold-step.ts`, `apps/server/src/domain/run-split-types.ts`, `apps/server/src/domain/run-split-badge.ts`, `apps/server/src/domain/ib/repo-types.ts`, in `apps/server/src/db/` `schema-ib.ts`, `repos-ib.ts`, `repos-ib-plan.ts`, `schema-run-splits.ts`, `repos-run-splits.ts` and the migration, `scripts/e2e.ts`, `scripts/e2e-split-holds*.ts` (with the `-vr` and `-mr-ratio` parts), `scripts/e2e-ib-split*.ts`, `scripts/e2e-split-calendar*.ts`, `AGENTS.md`, documentation indexes |

No two parallel tasks edit one file. The last hand gets files that others owned before. The bodies of MR's and VR's `sendToday` are in
`apps/server/src/pipeline/split-hold-jobs.ts` today; the first hand moves each into its new file. Until the last hand drops it, the first
hand's pause writes `hold_reason` as well. `apps/server/src/wire/broker/wiring.ts`, which the pieces document also gives the last hand, does not
change here.

**Documentation**, with the task that owns the behaviour: `docs/agentic_dev/shared/run-split-holds.md` and its sister files,
`docs/agentic_dev/shared/runs-and-locks.md`, `docs/agentic_dev/shared/split-notice.md`, `docs/agentic_dev/shared/dashboard.md`,
`docs/agentic_dev/shared/migrations.md`; `split-holds.md`, `split-expected.md`, `reference.md`, `morning.md`, `split-after.md`,
`day-cancel.md` and `states.md` in `docs/agentic_dev/strategies/ib/`; `states.md` of MR and VR. The last hand: the shared table list in
`AGENTS.md`.

## Left to the builder

- Names marked (new), final texts in both languages, the callback data of the Resume button.
- How the 07:30 job and the passes order the jump step and the question to the outside calendar.
- How the event row joins the transaction of `ibDayCancelRepo.cancel`.
- Whether `openSplitFor` keeps the name `loadSplitHold`.

## Risks

| Risk | Answer |
| --- | --- |
| IB runs that go on today now stop until he presses | His rule. One button in the message, a line each morning |
| More false alarms: a real move of the sizes in section 2 within a day, on any ticker, stops every run on it | His fix. The message shows both prices and the ratio; "No split" resumes at once and covers three trading days |
| A split smaller than 2 for 1 is not a jump | As today. The recorded split or the calendar finds it |
| A ticker with no price before 07:30 is planned without the first comparison | As today for IB, which then has no orders at all. The next pass looks again and pauses the run then |
| One more price request per ticker and day for MR and VR tickers | Small: a handful of tickers |
| Two real splits of one ticker within three trading days count as one event | Known limit. Answers have it today |
| VR: a cycle opened between a wrong "no split" and the right answer has its V from the old share count | Nothing is recomputed; the reply says so. With the formula `basic` V does not depend on the count |

## Left open

| Question | Who |
| --- | --- |
| After an IB day was sent and voided by a split, does he want new orders the same day? This design says no, by his rule of one list a day | Owner |
| Must IB really stop after a split that the provider recorded and the cycle counted correctly? This design says yes, by his words "all run" | Owner |
