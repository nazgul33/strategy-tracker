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

- A stored price is asked for once. When the price asked for after the drop is from before the split too, the run is blocked all day and he places the orders by hand.
- The test is less sure for a small ratio: for 5 for 4 the middle is about 11% from either side, so a real move of that size blocks a right price or passes a stale one.
- A price source still on the first ratio after an amendment between close ratios (2 for 1 and 3 for 1, either way) is told apart by neither this test nor the jump test: the list goes out on that price.
- 2 for 1 amended to 4 for 1 with a price still on 2 for 1, at or a little below the middle, reads as a jump, and "No split" on that note denies the recorded 4 for 1.
- A record that replaces the owner's row with another ratio (not an amendment), and a split removed and entered again with another ratio, drop the day's price only when it is from before the new one.
- "Fix shares and price" on a split that is only due makes no record, so the day's price is not judged.
- A split recorded for the wrong day judges the price of that day only.
- A price in the old terms with no record is caught only when its ratio is in the jump test's table, and a wrong price that has nothing to do with a split is not caught at all.
- With no stored close of the trading day before, nothing is judged.
- A crash between the record and the drop leaves the old price stored: the run is blocked for the day rather than sent on it.
- After a record or an amendment drops the price, a run that had answered "No split" reads `no-price` on its page until a pass asks again; its sent day stands.
- A second split step of the day before a price is stored again (two amendments within half an hour, say) cancels the sent day of that run although its books did not change, and sends a new list when a price can be fetched.
- The reason goes to Telegram once a day: a run blocked again the same day (the split entered again after a removal) hears of the cancel, and the run page says why.

