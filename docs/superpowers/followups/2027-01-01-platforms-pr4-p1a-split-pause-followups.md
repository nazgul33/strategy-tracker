# A split pauses every run (platforms PR 4, piece 1a): followups

Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`.
Plan: `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md`.
Agent docs: [the split pause](../../agentic_dev/shared/split-pause.md), [resume](../../agentic_dev/shared/split-resume.md).

## Known limits

### Mean reversion and VR answers
From [shared/run-split-holds.md](../../agentic_dev/shared/run-split-holds.md#known-limits).

- A take-back's state, ledger and cancel writes, and the cancel and the save of `planMrToday`, are not one transaction (an answer's are): a crash between them leaves a difference between the state and the ledger that Recalc repairs (it books the difference as an `adjust` ledger row). The pause message can repeat once after a crash between send and mark.
- An MR or VR answer closes one event only: with two open events for one split (two unanswered jumps five trading days apart and a record between them) the run is paused once more after the answer, with a message that asks nothing; one Resume clears it.

### Mean reversion: today's orders again
From [strategies/mr/engine-morning.md](../../agentic_dev/strategies/mr/engine-morning.md#known-limits).

- Rows "no split" opens again are judged by booked buys and the bucket's state: a buy fill that waits in Pending is not booked yet, and a sell that waits has changed no bucket, so their rows are opened and listed again ([today's orders again](../../agentic_dev/strategies/mr/engine-morning.md#todays-orders-again)).
- A partly filled buy is left out of the reopened rows like a filled one, though the broker may still hold the rest: the app treats any booked buy as the whole order.
- A `fill` answer can list no voided orders although the broker may hold some: when no row of today is `open` and the event closed last voided none (a split found again after its rows were cancelled), as after a second "no split" with every row left out (the app treats any booked buy as the whole order, so a partly filled one is left out too). The run's Orders tab shows the rows.

### Value Rebalancing: the ladder after a pause
From [strategies/vr/split-ladder.md](../../agentic_dev/strategies/vr/split-ladder.md#known-limits).

- After the answered ladder went out, a Resume with a fill marks the run again; a second pause and Resume the same day then names the rungs from before the answer (the spec, section 5).
- A crash between taking the mark and recording the ladder (rare) loses that ladder: nothing is left to send it again. The run is active, so it gets no daily line, but `/orders` and the run page show the current ladder (the spec, section 5).
- A caller that finds the mark taken answers `already-out` while the other send is still on its way; if that send then records nothing, the mark goes back and a later morning sends the ladder.

### Infinite Buying: the second list
From [strategies/ib/second-list.md](../../agentic_dev/strategies/ib/second-list.md#known-limits).

- `fill` is worked out on each read: when he discards the waiting Pending row later that day, the next pass sends the new list, although the reply said there would be none today.
- A `fill` answer after the ratio of a split was amended shows no figures when a named list was planned on the earlier ratio.
- A voided day that may be fixed again but waits to be settled, has no funds or has no close: the run page shows the void line, not that reason.

### Infinite Buying: split pauses and answers
From [strategies/ib/split-holds.md](../../agentic_dev/strategies/ib/split-holds.md#known-limits).

- An answer is stored before its event is closed, in separate writes: when the close fails, the run stays paused with the event open, which a resume (after a "no split" to a recorded split: "No split, I am sure") closes.
- A "no split" on the day of an older cycle's recorded split is kept as a `resumed` close, which matches any record within three trading days at the same ratio: when the provider later moves the record's date into the current cycle, the run stays active and nobody is told, although this cycle counts a split of that day.
- A run can be paused once more than needed after a removed record on one day, when a standing calendar entry on another day was answered with a `manual` correction and later goes away; there is nothing to answer, and one resume clears it.
- A run blocked `split-jump` but not paused has no "fix shares and price" (422 `ib-manual-not-split`): it is answered by "no split" or by entering the split.

### Infinite Buying: a voided day
From [strategies/ib/day-cancel.md](../../agentic_dev/strategies/ib/day-cancel.md#known-limits).

- A split of today that he answered, then a provider record of it dated the day before: when `cancelForSplit` of the record step fails on its first call, no pass makes up for it, and the day's orders stay unvoided.

### Infinite Buying: a price from before a split
From [strategies/ib/split-after.md](../../agentic_dev/strategies/ib/split-after.md#a-price-from-before-a-recorded-split).

- A real move of a split's size on the split's day is asked for again at each look and stays blocked. After the last pass no later pass asks, and he places the orders by hand (a Resume or an answer before the close still asks).
- The price in the `old-price` row of a Resume's `blocked` answer is not in any message: the head of the list names it all the same, and the run page showed it.
- The test is less sure for a small ratio: for 5 for 4 the middle is about 11% from either side, so a real move of that size blocks a right price or passes a stale one.
- A real move of the size of a split on a counted split's day (about 42% or more) blocks a right price.
- After an amendment between two ratios less than about 1.7 times apart (2 for 1 and 3 for 1, 3 for 1 to 4 for 1, 3 for 2 to 2 for 1), a price still in the first ratio's terms cannot be told from a right one (it would need the previous ratio stored): the list goes out on it. The market's price does not follow the provider's ratio, so this needs a wrong first record and a stale bar together.
- A record that replaces the owner's row with another ratio (not an amendment), and a split removed and entered again with another ratio, drop the day's price only when it is from before the new one.
- "Fix shares and price" on a split that is only due makes no record, so the day's price is not judged.
- A split recorded for the wrong day judges the price of that day only.
- A price in the old terms with no record is caught only when its ratio is in the jump test's table, and a wrong price that has nothing to do with a split is not caught at all.
- With no stored close of the trading day before, nothing is judged.
- A crash between the record and the drop, or a drop that fails, leaves the old price stored: the run is blocked rather than sent on it until a later look asks again, except between close ratios (above). The same holds for a merge message, which goes out before the drop: a merge, an amendment between close ratios, an already paused run and a press within that one send.
- He takes back "No split" after its list went out on a price from before the split: the run page shows the block's "No orders yet today" while orders are out, and no "no longer match" notice is sent. The next pass pauses the run and lists the orders to cancel; after the 15:00 pass no later pass corrects it that day.
- With the price source down, the drop of a price leaves none: a "No split" pressed then sends nothing at once, and a later pass sends when a price is there (after the last pass, only a Resume or an answer asks).
- A price request already running when a record drops the price can store the old one again; a later look drops it if it then blocks a run.
- In one pass a ticker's price can be asked for twice while a run that answered "No split" has its day (`lookForJumps`, then `cancelDueDays`). Harmless.
- The reason goes to Telegram once a day: a run blocked again the same day (the split entered again after a removal) hears of the cancel, and the run page says why.

### Which split a press acts on, and events

- A refused Resume closes the older splits with nothing to answer, and the split it names gets its event. The other paths still pick events near the split that speaks when they open or move one (pause, take-back, "No split, I am sure").
- An IB run that has a "no split" to answer a record with ("The provider now records this split") and a newer pending split: "No split, I am sure" is refused naming the newer one, and "no split" for the newer one is refused while the older stands. "Count the split" or entering the split gets out.
- MR and VR: a fill of the split's day sent as a screenshot, with the answer given a day later: the stop looks at today's fills only, so the list goes out without it. It can be booked afterwards (probed).
- An older removed split with a newer split's question: Telegram speaks of what to do before you answer where that message only asks for a Resume, and the page says to book a filled order first, which the gate refuses for a fill of the newer split's day.
- After a refused Resume closed an older removed split, the page shows no Take back for its answer until the newer split is answered; the route still takes it back.
- An answer makes the run active while another split is still open: no orders go out, and the next pass pauses it again with one more message.
- An IB run page can show a split's question before a pass has opened its event; "No split" is then refused (`ib-no-split-hold`, or `ib-none-not-hold` with another split's event open) until the next pass.
- A move of an event onto an occupied day drops the replaced row's sent and asked marks, so one pause message can go out twice in a rare two-row case.
- After "Count the split" and then a removal of that record, a stale "No split, I am sure" button says the run counts it; nothing is written.
- An IB `updateStatus` and `updateSettings` still read before they update: with snapshot isolation on (off by default in the compose image) and a writer outside the run lock, the press fails and can be repeated.
- A migration that fails half way cannot be rolled back (MariaDB does not roll back DDL): the way back is the backup, as for every migration here.

### Messages and replies

- A stale [Resume] button ignores its day: pressed on an old message it resumes a run he has paused himself since, and sends its orders. The reply says so.
- A Resume, on a run page or from Telegram, names no split: it answers none and is refused while one has a question, but it closes every open split with nothing to answer, also one found after the page or message was read, and sends the orders on the new count. A split its own price look finds is closed by it too: on IB the recorder's notice and the new list then come from one press, and a split already stored with no message sent gets no notice, only the list, which names it.
- A ratio amended after an answer that could send no list (probed, MR and VR, the price fetch down at the answer): the record then sends that first list on his old figures, with the notice that his answer stands.
- The differing-answer notice offers Take back only. Once the page refuses it (an MR order of an earlier day since the answer, a newer VR cycle, a later fill), the notice names no other way to move the run to the new ratio.
- `stillDenied` (`apps/server/src/wire/run-resume.ts`) serves only a "No split, I am sure" that names no day, which neither the page nor Telegram sends.
- The IB banner is keyed on the split's day, so a refused press of a stale page loses its words when the re-read shows another split; nothing is stored and the banner shows the split asked now.
- Answered while the split's prices are pending, then a fill of the day booked: at the record no list goes out and nothing says so.
- "The next orders come tomorrow morning" is wrong on a Friday or before a holiday; other texts say "on the next trading morning".
- An MR or VR `fill` reply says the books count the fill from tomorrow, but they count a booked fill at once.
- An MR or VR list sent after an answer with figures does not repeat "cancel the old orders first" as IB's does (the pause message did), and after a Confirm no place on the VR page names the old rungs.
- Where the orders out cannot be read back (a database error), the MR or VR pause message goes without the list, does not say so, and counts as told.
- The MR or VR message's head asks how many shares he holds also for a run with none.
- "How many do you hold now?": a count that includes a fill of the split's day not yet booked counts it twice when its screenshot is booked later.
- With a fill of the split's day booked, the MR message says "You held" that count with the fill in it (it also says to delete the fill first, and no wrong answer can be stored).
- An MR run with no shares whose list of orders is empty (after the close) is still told to book a fill first, on Telegram and on the run page, though a fill of the split's day is refused until the answer.
- An MR list counts as sent when its rows are stored, also when no chat got the digest; the run page shows the orders.
- After an answer on a run he had paused himself, his later Resume owes no list: where he had cancelled a morning order by hand, he gets "No new orders go out now" and no list that day.
- A VR run with an old closed split event, resumed on a day with a fill, lists its rungs as "Voided, at the old prices" although no split voided them that day.
- A Resume before 04:30 can send a VR ladder before today's price was tested for a jump (no price is stored yet, by ruling); the 04:30 pass tests it.
- On a closed-calendar day an MR or VR pause message that failed at 07:30, on a ticker with no IB run, waits until the next 07:30 job; with the chat down before a holiday he gets the daily line that day and the full message on the next trading day.
- A VR run with no shares that got a buy instruction at 07:30 and then a split: the pause message names nothing to cancel, since only ladder rungs are listed.
- An active run and a split-paused run of one strategy on one ticker make an unpinned screenshot `ambiguous`; `/capture <runId>` works.

### Web pages

- IB Value is wrong while a price jump waits unanswered: the newest close is on the new share count and the books are not, so the run page, the IB list and the Dashboard count about half (double for a counted split and an old close), with no "Incomplete" note. Hiding it only while the row is blocked would miss the evening and the weekend: it needs the jump judged on the stored closes alone.
- "Fix shares and price" and the split entry dialog send on their own: a refusal there does not read the run again.
- When a pause could not be written, the banner's "Fix shares and price" is refused (failure state only).
- On another IB run the banner says "The provider records a split" for a split he entered himself (the open split carries no source).
- Older web texts (`splitHold.*`, `splitErr.*`) use another Korean word for "run" than Telegram.
- An active run whose split is open but not yet paused is headed "Paused: ...".
- Stale moments of one read: VR's ladder card after a refused answer, and the header Resume from the older run under the page's read error on a run he paused himself. Typed figures are lost after a refused "Edit figures".
- The wording of the ratio hint ("7 : 10 turns 50 shares into 35.") reads as a statement about the run.
- IB: after a Resume on a day with no order the note still says the orders are those of the earlier list, and the Cycles tab shows a cancelled list equal to the sent one where nothing changed.
- Older tables are not laid out for a 390 px screen; they scroll sideways.

### Proof and tooling

- The rows of a pause for another cause (39 to 41 of the design) use a stand-in cause: piece 1b repeats them with its real one.
- The four migrations and the server's first start ran on copies of production (MariaDB 13.0.2 and 11.4.13, 2027-01-02), and the DB suite and the smoke pass on 13.0.2. Neither database held an open split on a run's ticker, so the first-start step has paused nothing real: rows from before `0061` with open splits are only those `apps/server/test/db-split-pause-first-start.test.ts` writes.
- The first-start test has no mean reversion run with an unanswered split and open orders of today (probed in review: it is paused, the order cancelled for the split and named in the message).
- The first-start test has no two runs on one ticker.
- The first-start test has no run closed before the deploy.
- The first-start test has no split dated before `splitHoldFrom`.
- The first-start test has no backfill day that fails, so it does not lift the rule for `0061` against a first start between 04:30 New York and the close on a day with orders sent (`docs/agentic_dev/shared/migrations.md`).
- The first-start test has no Infinite Buying run in reverse mode.
- The first-start test has no Value Rebalancing run with an answer with figures.
- `apps/server/test/split-first-start-rows.ts` gives `OWM` an owner-entered split with no Infinite Buying run on that ticker, which the old server wrote only through one.
- The smoke's price jump story (SPJP) has no successful Resume: an answer to a jump resumes its run; SPAL, SPST, SPPD and SPOW press Resume.

### Agent docs

- `docs/agentic_dev/shared/README.md` is full (8,190 of 8,192 bytes): its next topic row needs the index split. Under 200 bytes from their caps too: `strategies/vr/capture.md`, `strategies/ib/day-plan.md`, `strategies/ib/confirm-checked.md`, `shared/capture-and-bot.md`, `strategies/mr/README.md`, `strategies/mr/capture.md`.
