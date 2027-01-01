# Trading platforms, PR 4 in six pieces

**Approved by the owner on 2027-01-01**, with the two answers in items 7 and 8 of his order.

Written 2027-01-01 against `main` at `336256a1` (#346). This file cuts the work that lets the app place orders at a broker into six pieces.
Each piece gets its own design and plan. The first has two of each:
`docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (**P1a**) and
`docs/superpowers/specs/2027-01-01-platforms-pr4-p1b-hooks-design.md` (**P1b**).

It replaces:
- PR 4 and PR 5 in "Delivery" of `docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (the **old design**; "D15" is its decision
  15). The rest of that file stands where nothing here says otherwise.
- `docs/superpowers/specs/2027-01-01-platforms-pr4-semi-ib-design.md` (the **narrow draft**: Infinite Buying at Semi-automatic only).

MR is mean reversion, VR is Value Rebalancing, IB is Infinite Buying. Manual, Semi and Full are the three levels of a run on an account. All
times are New York. Every statement is marked as the owner's **decision**, a **reading** of his words, or a **call** of the directing session.

## The owner's order (binding)

1. "Let's continue with PR4 with full spec of previous version. The PR4 needs to be broken down into multiple pieces. 1. Build proper hooks
   to be compatible with all platforms and strategies. 2. Build semiautomatic for all strategies. 3. Build full automatic for all strategies.
   4. The rest of PR4 full spec. If you need more pieces. fill me in. Plan for at most 6 parallel tasks." Earlier the same day: "respect what
   is implemented now".
2. On MR's cut-loss, the stop the app watches itself (old PR 5): "stoploss before piece 3". *Reading:* before Semi.
3. Between approaches A and B below: "A."
4. "But remember these. - a split detection pauses all run with all strategies. - trade platform unavailability pauses all semi automatic and
   full automatic runs with all strategies."
5. Seven working rules, quoted under "The seven working rules".
6. After he read the design of P1a: "A price jump is only noticed on a ticker that an active Infinite Buying run holds. -> a price jump is
   noticed on a ticker that has any run with any strategy."
7. On new orders the same day, after a split voided an IB day that was already sent: "After user verification, same day order is possible, if
   platform accepts order on that day."
8. On IB stopping for a split it already counted correctly: "Split always pauses every afftected run. Only user resumes the paused runs. Keep
   notifying user about the paused runs, once per day."

Decisions from before that still bind:
- An account run whose orders the app places has no assumed fills. Its day is settled in full at 20:00 from the broker's fills and fees.
- Nothing placed is replaced. Orders are only added or cancelled. An order that went out is final for the day. The one
  exception is a new list after a split that he has checked (item 7). The take-profit may live until
  19:50.
- On his own pause, an IB run at Semi gets a notification with buttons; at Full the orders are cancelled for him (decision 17 of
  `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`).
- The old design's numbered decisions, where nothing later replaces them.

## Approach A, and what it means

| | A. One fixed list a day (chosen) | B. Reconcile (the old design) |
| --- | --- | --- |
| Idea | Each run fixes its orders once a day. The app places that list and only ever cancels from it | At every change of the plan the app compares what is wanted with what is live, then cancels and places the difference |
| For | One tap a day at Semi. No order can be sent twice by a replacement. It is what IB does since #346 | The broker always shows the newest plan, also after a fill at noon |
| Against | A change during the day waits for the next morning. VR needs a stored list, which it does not have | Several taps a day. Cancel and place race with fills. Most of the old design's rules exist only for this |

**What A means for each strategy** (*reading*):
- **MR:** the list is the day's `mr_orders` rows, written once at 07:30. Little changes.
- **VR:** the ladder is computed on every read today and stored nowhere. A new day list is fixed in the 07:30 step, every trading morning.
- **IB:** the list is the stored parts of the day (`ib_day_plans`), as built. With the 10:00 step later there are two lists a day.
- A split is the one thing that gives a day a second list, for all three, after his check. It is a new list with its own approval.
- Reconcile survives in one place: VR's reservations, which outlive a day (P6).

## The two pause rules, and one answer to trouble

**Split rule** (*decision 4; the details are calls*). When a split of a ticker is detected, every run on that ticker is paused: every
strategy, every level, Manual included. "Detected" means recorded, pending at the provider, due in the split calendar, or suspected from a
price jump. The jump is looked for on every ticker that has a run (*decision 6*), by one shared test with the tolerance the code has today.
One mechanism replaces two: IB's pause (`pauseForSplit`) and the hold of MR and VR that is worked out on each read (`loadSplitHold`). He
answers the split question where there is one, and that press lets the run go on.

**Platform rule** (*decision 4; "unavailable" is a call*). The app needs the broker for a Semi or Full run to place, to cancel, to read
before it places, and to settle. When that fails three times, a minute apart, every Semi and Full run on that platform's accounts is paused.
One message says why and what was live at the last good read. A login that is refused, or credentials that do not open, count at the first
try. A refusal of one order is not unavailability. Manual runs are not paused. Nothing resumes by itself.

**Trouble** (*call*). Whatever goes wrong with a run's orders pauses that run: an answer nobody can explain, share counts that disagree, a
refusal other than plain lack of cash, a day that cannot be settled. The level stays. The message says what was sent, what is live, what
filled, and what to look at. He acts at the broker and resumes the run. This replaces D5 (drop to Manual, Resume with a preview) and most of
the narrow draft's automatic recovery.

What he does by hand because of that:

| Instead of | He |
| --- | --- |
| A run that heals itself after a short outage | presses Resume when the broker answers again |
| Matching an order that shows up late and sending the rest | looks at the order list in the broker's app, then resumes |
| A stored rule that finds void days and cancels again and again | cancels at the broker what one cancel turn could not |
| A day the app works out from half-known orders | books that day himself |

Four protections stay, because he cannot do them by hand: a row is stored as `sending` before the call; a request to place is never sent
twice; the app recognises its own order in a read; a stop is stored before the cancel it causes.

## The seven working rules

His words, with one line each for the planner and the reviewer (*the lines are calls*).

| Rule | Planner | Reviewer |
| --- | --- | --- |
| "Do remove dead code." | Each plan lists the symbols it deletes | Search for readers of everything the change replaced |
| "Do removing duplicated code." | One function per rule, shared by the three strategies | Ask of each new helper: where is its twin? |
| "Do not skip simple fixes that enhance user experience." | A short list per piece, each item small | A wrong text seen on the way is fixed, not noted |
| "Do check current code status and ignore irrelevant or invalid issues." | Check each old gap at head first; list the dropped ones with the reason | A finding needs a path through today's code |
| "Do choose simpler fixes that can solve many of the problems together." | Ask whether "pause and tell him" already covers it | Reject a special case that a pause covers |
| "Do not make logic too complex and do lean toward user's manual intervention, giving user enough information." | A flow with more than a handful of states becomes a pause | Read each message: can he act on it without opening the code? |
| "Do update documentation." | The topic file is part of the task | The change and its topic file are in one commit |

## The six pieces

Order: P1a, P1b, P2, P3, P4, the 10:00 step of the two-step IB day, P5, P6. Sizes are task counts next to the 27 tasks of #346 and are guesses.

P1 is two pieces of work with a design, a plan and a pull request each. Where this file says "P1" without a letter, it means P1b.

### P1a. The split pause
- One stored event per run and split. It pauses the run, asks, and lets the run go on, the same way for all three strategies. Manual runs too.
- A price jump is looked for on every ticker with a run, before anything is planned for the day.
- He can answer at once, before the provider records the split. His answer or Resume also sends today's orders again, while the session is
  open. That holds for an IB day that was sent already, too. A day his own pause voided stays void.
  While a split is pending, MR, VR and IB orders still wait for a price in known terms.
- **The owner sees:** a split pauses his runs, with one message that says what to cancel and what to answer, and a Resume button where a press is
  all that is needed.
- **Waits for:** nothing. **Size:** 11 to 13 tasks. Five at once: detection and messages; MR; VR; IB; web.

### P1b. The hooks
- Platform side: place and cancel at Meritz and in the fake, which order types may be placed and when, the broker's trading day, the fees in
  the order history.
- Strategy side: one "broker port" per strategy that gives the day's list, each order with a reference that never changes. VR's stored list.
- One gate that sends a list, cancels a run's orders and reads back. Nobody but tests can reach it.
- `BROKER_PLACING` is the switch for placing. It is off everywhere until P4; production sets it at the deploy of P4 (*call*).
- The sync learns to recognise the app's own orders. The platform pause exists and is used by the gate.
- **The owner sees:** a Manual account run shows "What the app would place today" next to what he placed himself.
- **Needs:** P1a. **Waits for:** nothing. Order types that are not measured are left out.
- **Size:** 18 to 22 tasks. Six at once.

### P2. Books from the broker
- For a day whose orders the app places, fills are booked and the day is settled by the app, for all three strategies, in one write per day.
- MR's bucket comes from the order's reference. A VR fill is charged to its own rung. IB stops assuming on such days and settles whole days,
  oldest first.
- The next morning waits for the settle. A day that cannot be settled pauses the run. A typed fill on an unsettled day is refused.
- Account reads every ten minutes while an app order is live. MR and VR can plan later in the morning, which they cannot today.
- Manual account runs stay as they are: his press in Pending, and IB's assumed fills.
- **The owner sees:** nothing yet. No run can have such a day before P4.
- **Needs:** P1's order rows, approvals, sync and ports. **Waits for:** nothing; a part-filled order is covered by the fake only.
- **Size:** 20 to 24 tasks, over half of them IB. Five at once: the settle driver; MR; VR; IB's assumptions off; IB's settle.

### P3. The app-side stop (MR)
- Live regular-session trades for each held bucket with a stop, from 09:30 to the cutoff.
- At Manual: one alert per bucket and day, "sell by hand". A line says when prices are delayed or the feed is down.
- At Semi and Full: store that the stop fired, cancel the target, wait for the broker's word, sell at market, tell him. Dormant until P4.
- If the cancel is not confirmed, nothing is sold; the run is paused and he is told at once.
- No firing on a price that looks like a split. P3 uses the shared test of P1a on its live price.
- **The owner sees:** the alert on Manual MR account runs with a cut-loss.
- **Needs:** P1's gate; from P2 only MR's booking. **Waits for:** the live trade feed (listening sends nothing, so any trading day will do),
  and a plain market sell before firing may be used.
- **Size:** 10 to 13 tasks. Four at once: the price feed; the watcher and the alert; the firing; texts and panel.

### P4. Semi-automatic for all
- The level Semi on the create forms. Each fixed list raises one ask with Place and Skip today, on Telegram and on the run page.
- One reminder after 60 minutes. The ask ends at the cutoff for close orders, 15:40.
- A cancel button. His pause and the close of a run deal with live orders. A split cancels live orders without a tap, also at Semi (D16).
- On VR, "place, and do not ask again in this cycle".
- After a split that he has checked, the new list raises a new ask, with the lines whose window is still open. If there is a fill of today,
  by the app or by him, there is no new list, and the day is his by hand (*call*).
- After any other pause: if nothing of today's list was sent, Resume raises the ask again; if something was, the rest of that day is his by hand
  (*call*).
- **The owner can:** run any strategy with one tap a day.
- **Needs:** P1, P2, P3. **Waits for:** the market sell, before a run with a cut-loss may be Semi. Market-on-close and market-on-open only
  decide which lines stay his by hand.
- **Size:** 22 to 26 tasks. Six at once: life of the ask; Telegram; web; MR; VR; IB. The forms open last.

Then the **10:00 step of the two-step IB day** (its PR 2) is built, before P5. It needs no change here: an ask belongs to a list, and IB then
has two lists a day. It must not be built beside P2 or P4, which change the same IB files.

### P5. Full automatic for all
- A fixed list is approved as it is stored; the app places it and reports "Placed 4 of 4".
- His pause cancels live orders and reports it. A switch between Semi and Full on the run page, effective at once.
- **The owner can:** run a strategy without a tap. He hears from it when orders go out, when the day is booked, and when it pauses.
- **Needs:** P4 in use for a while; the 10:00 step. **Waits for:** nothing new.
- **Size:** 8 to 10 tasks. Three at once: approval and switch; pause and texts; web.

### P6. The rest
- PR 1: change the level of a running run. Raising shows a preview and takes over orders of his that equal a planned order in every field.
  Lowering leaves or cancels the app's orders. The dry run's checks. "Place anyway" after a broker warning.
- PR 2: VR on reservations: the option, the standing orders of a cycle, reconcile by rung, and a pause, split or close cancels them.
- **The owner can:** move an existing run up or down, and let VR's ladder stand for two weeks.
- **Needs:** P4, P5. **Waits for:** one reservation over two days on the real account. If its remaining days cannot be cancelled after the
  first, the option is not offered.
- **Size:** 26 to 32 tasks. Six at once: take-over and preview; lowering; checks and "Place anyway"; reservations at Meritz and in the fake;
  VR on reservations; dialogs.

## Building in parallel

- One plan, one branch and one pull request per piece, with P1a and P1b as two pieces; P6 has two. At most six implementer tasks at
  once, each in its own worktree off the piece's branch.
- **First hand.** One person writes the migration and the shared types, and merges them before anyone else starts. The migration number is
  the next free one at merge (`0062` today).
- **Last hand.** One person does the wiring (`apps/server/src/main.ts`, `apps/server/src/wire/broker/wiring.ts`,
  `apps/server/src/pipeline/wire.ts`, `apps/server/src/http/app.ts`), `scripts/e2e.ts`, `AGENTS.md` and the documentation indexes.
  `apps/server/src/main.ts` has 294 lines, so new wiring goes into files of its own.
- Each task owns its source files, its Telegram catalog (one file per topic, both languages in it) and its topic file in
  `docs/agentic_dev/`. The web app has one catalog file per language, so one task at a time, the web task, writes them. Two tasks never
  write one file. Shared test fakes belong to the first hand.
- Pieces run one after the other. One exception: P3's price feed and alert may start beside P2.

## Still to ask him

| Piece | Question | Recommended |
| --- | --- | --- |
| P3, P4, P6 | Which trial orders may be sent: a market sell, a market-on-open sell, one buy too large on purpose, a reservation over two days? | All four, one share each. The market sell matters most |
| P4 | May VR's limit orders fill before 09:30 and after 16:00? | Yes: placed once at 07:30, live until 19:50 |
| P4 | He pauses an MR or VR run with live orders. Same as IB (a button at Semi, cancelled for him at Full)? | The same for all three |
| P4 | VR: what ends "do not ask again in this cycle"? | Any pause, and the new cycle |
| P4 | He pressed Skip and then trades the ticker by hand. Ask whose order it is, or take it as the run's? | The run's after Skip; ask on every other day |

## Where the old design's items went

| Old design | Piece |
| --- | --- |
| D1, D7, D8, D20: broker per run, accounts, US market, encryption | Built |
| D2 levels; D4 changing them | Semi P4, Full and the switch P5, raising and lowering a running run P6 |
| D3 the dry run | Its list P1, its checks P6 |
| D5 halts and Resume; "Halts" | Replaced by the pause |
| D6, D15 approvals and their timing | P4; an ask is never replaced |
| D9, D21 the stop and its alert (old PR 5) | P3 |
| D10 booking; D14 the waiting-fill guard; D17 real fees; D22 and "IB days" | P2, as one settle of the whole day; fees in the history P1 |
| D11 no screenshots on account runs; D12 shared accounts | Built; the share count over several runs P1 |
| D13 VR rungs | Day limit orders P1 and P4, reservations P6 |
| D16 safety cancels; D23 pausing | Cancel turn P1, in use from P4; D23 falls for IB (his decision 17) and is asked for MR and VR |
| D18 order types | P1, each type once it is measured |
| D19 warnings | No clear answer, so a pause: P1. "Place anyway": P6 |
| "The reconcile rule", "When orders are placed" | Gone, but for reservations in P6 |
| "The gate and its guards"; "Crash and timeout safety" | P1, simpler |
| The token check at 03:30 | Dropped: the client renews a token that has ended, and a failure counts as platform trouble |
