# Trading platforms, PR 4 revised: Semi-automatic order placement for Infinite Buying at Meritz — Design

> **Superseded 2027-01-01** by `docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md` and
> `docs/superpowers/specs/2027-01-01-platforms-pr4-p1b-hooks-design.md`. Do not build from this file. It stays on this branch only as the source
> for the Infinite Buying parts of pieces 2 and 4, and is deleted when those designs are written.

Written 2027-01-01 against `main` at `336256a1` (#346, the stored IB day plan). It revises PR 4 "Automation" of
`docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (below: the **old design**; "D15" is its decision 15). Revised the same day
after a builder checked it against the code: C21 to C32.

The owner's order, binding: **"respect what is implemented now and focus on semi automatic order placement. revise PR4 plan for current
implementation first."**

The directing session *reads* that order as this cut, and the owner may correct it: one strategy (Infinite Buying), one level
(Semi-automatic), one platform (Meritz), on the IB day exactly as merged. At 04:30 the app stores the day's orders once. It then asks. After
the owner's tap it places them.

**What this file replaces in the old design**, for an IB run at Semi-automatic:

| Old design | Here |
| --- | --- |
| "What each plan wants" (IB), "The reconcile rule", "When orders are placed" | Replaced. Provisional plans, resends and replacements do not exist since #346, so there is nothing to reconcile |
| "The gate and its guards" | Replaced by section 5. One gate stays the rule |
| "Approvals (Semi-automatic)", D15 | Replaced by section 4. An ask is never replaced by a newer one |
| "Crash and timeout safety" | Kept in idea, sharpened by the measurements (section 5) |
| "IB days", "Auto-booking", D22 | Replaced by one settle of the whole day (section 8) |
| "Halts", D5 | Replaced by a block on the next placement; the level stays Semi (section 11) |
| D16 (safety cancels), D23 (pausing) | Replaced by section 6 |
| "The dry run", D3; "Changing the level", D4 | Not in this PR |
| D1, D6, D7, D8, D11, D14, D17, D20 | Kept |
| D12 (shared accounts), D18 (order types), D19 (warnings) | Kept in part: Q3, C15, C13 |
| Everything on MR, VR, reservations, Full automatic and the app-side stop | Untouched and still to be built |

Truth order for the builder: code, then agent docs, then this file's "As built today". "New" marks a name that does not exist yet. All times
are New York unless a line says otherwise.

## Intent and why

Today an IB run on a Meritz account gets its orders on Telegram at 04:30. The owner types each one into Meritz's app, up to a dozen on a day
with a ladder. The app reads the fills from Meritz and puts them in Pending, and until he presses "Confirm checked" the books stand on
*assumed* fills. So he does the typing, where mistakes are made, and the books are a guess for part of each day.

With this PR a Semi-automatic run needs one tap a day. The app shows the exact list, he presses Place, and the app places that list and
nothing else. In the evening the app books what Meritz says happened, with Meritz's fees.

Success is: on a normal day he presses once and reads two messages; the books equal the account every evening; and no fault, ours or
Meritz's, ever makes an order he did not approve, or the same order twice.

## Goals, non-goals, anti-goals

Goals:
- An IB run can be created at Semi-automatic on a Meritz account.
- One ask for the day's stored orders, on Telegram and on the web, with Place and Skip today.
- Placing, reading back, and recognising an order after a timeout or a crash.
- Cancelling the app's own orders: after a pause, on a split, when a run is closed, and on request.
- No assumed fills on a Semi run. Its day is settled in full in the evening from Meritz's fills and fees.
- No new orders while an earlier day is not settled.

Non-goals (not in this PR):
- Full automatic. Order placement for MR and VR. VR reservations. The app-side stop.
- Raising or lowering the level of an existing run, and taking over live orders the owner placed.
- The IB day in two steps. This design needs nothing of it and does not get in its way (section 13).
- Any change of the IB method, of the 04:30 plan, or of what a Manual account run does.

Anti-goals (each would make this a failure even if it works; each has a test, see Testing):
- **A1.** An order reaches Meritz that the owner did not approve, or that is not in the stored plan of that day.
- **A2.** The same order is placed twice.
- **A3.** Assumed fills stand beside real ones in the books of a Semi run.
- **A4.** An order is live at Meritz and the app, after a crash or a timeout, neither knows it nor says that it might be.
- **A5.** The app cancels an order the owner placed by hand.
- **A6.** A server that is not production places or cancels an order.

## The owner's decisions (binding)

1. Infinite Buying comes first. The day is as merged. Semi-automatic is the focus.
2. An account run has no assumed fills. Its day is settled in full at 20:00 from Meritz's fills and fees (issue #344). How this meets Manual
   runs is Q10.
3. An order that went out is final for the day. Nothing placed is replaced; orders are only added or cancelled.
4. On his own pause "a semi-automatic run gets the notification and buttons" (decision 17 of
   `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`, below: the **two-step design**).
5. The take-profit may live until the after-market ends (19:50).
6. Kept from the old design: approval by a tap (D6), no placement while a real fill is missing from the books (D14), real fees (D17), no
   screenshots on account runs (D11).

## Open with the owner

Ten questions are with him. The design is drawn on the proposals below. **None of them is decided.** A paragraph that depends on one names
it, so another answer changes that paragraph and little else.

| # | Question | Proposal the design is drawn on |
| --- | --- | --- |
| Q1 | Until when does a tap still place orders? | 15:40, and 20 minutes before an early close. After that nothing is placed and the ask has expired |
| Q2 | What do "Skip today" and no answer mean for the books? | Nothing is assumed. The evening settle books only what Meritz shows for the run |
| Q3 | Whose are orders he places by hand in the same stock and account? | The app asks each time: this run or personal. On a day he skipped they are the run's |
| Q4 | A split, or a price jump that looks like one, voids the day. May the app cancel without a tap? | Yes, its own orders, and it reports the result |
| Q5 | He pauses with live orders. What does the button do? | One button, cancels at once, one reminder before 15:40. Not pressed: the orders stay live and their fills are booked at the settle |
| Q6 | He closes a run with live app orders | The app cancels them first, then closes the run |
| Q7 | May an existing Manual run become Semi? | Not in this PR. Semi is chosen at creation |
| Q8 | How do the first real orders go out? | A small new run, every day behind his tap with the full list shown. No money-limit setting |
| Q9 | Meritz refuses some of the orders | Too little cash: the others still go out, "N of M placed". A sell refused for missing shares, an unknown refusal or no answer: stop, tell him, leave what is live |
| Q10 | Do Manual account runs also lose assumed fills and settle by themselves? | No. They stay as they are; only Semi runs change |

On Q7 the study behind this design proposed a switch "from the next day not yet sent". The directing session proposes the smaller cut,
because production has no active IB run. What a switch needs is under "Left open".

## The directing session's calls

Each can be overruled by the owner.

- **C1. The settle, no assumed fills, and the block on the next day ship here.** Placing without them leaves a guess beside real orders
  (A3).
- **C2. The ask follows from a stored part that no ask covers**, not from a message having been sent. A crash between the two is then
  repaired by the next pass, and two parts fixed at two times give two asks with no new rule.
- **C3. The ask lives in an IB table, `ib_order_asks` (new)**, not in the old design's shared `broker_approvals`. It points at stored IB
  parts by key. MR and VR have no such parts and will ask about other things.
- **C4. An app order is named by `plan_ref`** `ib:<part row id>:<index>`, with a unique key. This is the database's own stop against A2. It
  works because a part is never rewritten.
- **C5. The account queue first, then the run lock. Never the reverse, and no run lock during a call to Meritz.** A pause can then stop a
  batch between two orders, and a sync can never read between an order and its number.
- **C6. No automatic second send of an order, whatever the error.** A cancel may be repeated: it only removes.
- **C7. A Semi run never has Pending rows.** Its fills stay in `broker_fills` until the settle books them. The study proposed rows that are
  shown and cannot be pressed; that is a second kind of Pending row, and every reader of Pending would have to know it.
- **C8. The settle runs after the 20:10 sweep**, tried again at 20:40 and 21:10, at the start of each morning pass, and by a button.
- **C9. Days settle whole, oldest first.** A cycle end that the real fills make is accepted without a question.
- **C10. Nothing else may be booked on a day that is not settled.** Today one booked fill of a close order settles the whole day. C27 says
  how far this reaches.
- **C11. A cancel is possible while an app order is live**, which for a take-profit is until 19:50. Today's cancel paths stop at the close.
- **C12. A fill made before a cancel is booked**, although the day is marked cancelled.
- **C13. An order warning counts as no clear answer.** The read-back decides. There is no "Place anyway".
- **C14. Meritz guards the cash.** The app shows the buys and the orderable cash in the ask and does not stop on the sum: a ladder adds up
  to more than the day's budget by design, so a check on the sum would block good days.
- **C15. A day with a market-on-close order is not placed by the app** until such an order has been measured at Meritz. The ask says so and
  leaves the day to him (section 4).
- **C16. A second Semi run on the same account and ticker is refused at creation.** Their sells would compete for the same shares.
- **C17. A day on which no close order of the run stood at Meritz is held in the replay**, as the two-step design does for a day with no
  close part (its C7). Otherwise a skipped first day of reverse mode would count as done.
- **C18. No Undo on any settle of a Semi day**, from Meritz or by hand. The settle marks the day's broker orders taken; an Undo would remove
  the fills and leave the orders taken, and the next settle would find nothing. A wrong fill is corrected on the fill.
- **C19. The app never cancels an order that is not its own.** Only rows with `origin` `app` and a stored number.
- **C20. A day the app itself leaves to him counts as skipped for Q3.** It told him to place by hand.

Made after the builder's check:

- **C21. Placing needs a switch.** `BROKER_PLACING=on` (new, an environment variable, off by default). Without it the server never places
  and never cancels at a broker; reads, sync and the settle work (section 1).
- **C22. No send without a fresh look, and an equal live order stops the batch.** When Meritz already shows a live order equal to one about
  to be sent, and it is not linked to a row of this ask, nothing is sent and he is told. The app does not take his order over (section 5).
- **C23. An order that was sent and not found stays `missing` (new) for the day.** If it shows up later it is linked. It is never sent again
  that day, and he is never told to place it himself (section 5).
- **C24. A stop is stored before any call to Meritz**, and it stops an approved ask and a running batch too (sections 4 and 6).
- **C25. "A live app order whose day is void must be cancelled" is a rule over stored rows**, not a step after a mark. It is looked at again
  and again until it holds (section 6).
- **C26. Place is refused while a split of the ticker is pending or expected.** The ask stays open until the cutoff (section 4).
- **C27. No fill is typed on a Semi run for a day that is not settled, today included.** Fills of such a day come from Meritz (section 7).
- **C28. An unanswered hand order makes its day wait**, for every Semi run it could belong to (section 7).
- **C29. While an app order is not final, the account number is fixed but the key and the secret can be replaced**, after a proof that the
  new key reaches the same account (section 10).
- **C30. Only Meritz's word ends an app order, never the clock**, and the proof is stored on the row (sections 3 and 8).
- **C31. When books and account disagree on shares, the day is left to him.** There is no partial list (section 5).
- **C32. Recognising orders and the timed job belong to the first PR, the switch opens the second, and after the first Semi run there is no
  rollback to a version before the first PR** (Delivery).

## As built today (what the change meets)

**The Meritz adapter reads only.**
- `PlatformSession` (`packages/brokers/src/types.ts`) has no method that places or cancels. `makeMeritzClient`
  (`packages/brokers/src/meritz/client.ts`) has `get` and `pages`. `packages/brokers/test/meritz-no-post.test.ts` pins that the token
  request is the only POST, and that no broker code names another writing call.
- `accept` in that client would throw an accepted order away as `refused`: `0001` is not in `MERITZ_OK_CODES` and the answer's `data` is not
  a list. A timeout, a lost connection and a body that is not JSON all become `unreachable`. `get` repeats once after `EGW00121`.
- `request` (`packages/brokers/src/meritz/http.ts`) starts its 15 second limit before the client's pace wait.
- `historyOrderOf` (`packages/brokers/src/meritz/history.ts`) sets `fee: null`. Meritz's history rows do carry the fees after 20:00.
- `MERITZ_INFO.orders.cutoffBeforeCloseMin` (`packages/brokers/src/meritz/info.ts`) is 30. Only a test reads it.

**The tables are half ready.** `run_brokers.level` has `manual`, `semi` and `full`; every row is `manual`, and nothing in `RunBrokerRepo`
writes it. `broker_orders` has `origin`, `plan_ref` and the statuses `sending`, `cancelling` and `unknown`; today every row is written
`origin` `owner` with a null `plan_ref`. `BrokerOrderPatch` cannot set a number, an order date, `placedAt` or `planRef`. `refusal_code`
holds 24 and `refusal_text` 255 characters, while a `BrokerError` carries up to 32 and 300.

**The account sync** (`syncAccount`, `apps/server/src/domain/broker/sync.ts`) reads, stores (`storeRead`), marks what is final
(`finalityOf`) and takes final orders into Pending (`takeIn`). Five points do not fit an app order:

| Point | Effect on an app order |
| --- | --- |
| `storeOrder` (`apps/server/src/domain/broker/order-store.ts`) | A number it does not know becomes an owner order. Writing that number on the app's row then hits `broker_orders_number_unique` |
| `patchOf` (same file) | The read's `open` replaces `cancelling` |
| `finalityOf` (`apps/server/src/domain/broker/finality.ts`) | From 20:00 a `sending` or `unknown` row becomes `expired` with no fills |
| `finalityOf`, for a row with a number | From 20:00 an `open` row that the read does not show becomes `expired`: a real fill could be settled as "not filled" |
| `storeOrder` on a final row | It looks only for more filled shares; a fee that arrives later is not stored |

One sync at a time runs per account, through `chained`, a private function in `apps/server/src/wire/broker/sweeps.ts`. `takeIn` takes the
run lock inside it. The run lock (`withRunLock`) is not reentrant. `takeIn` marks the fills of a closed run taken and books nothing.
`candidatesIn` (`apps/server/src/domain/broker/routing.ts`) does not look at the level.

**The IB day.** `fixDayLocked` (`apps/server/src/domain/ib/fix-day.ts`) writes the day's two parts once, through `ibDayPlanRepo.fix`. Two
callers reach it: `planRun` (`apps/server/src/pipeline/ib-day-run.ts`) in the passes, and `sendDay`
(`apps/server/src/wire/ib-waiting-send.ts`) after a write that unblocks the day. Each then calls `sendIbOrdersFrom`. "Resend" and the
passes' retry send the stored parts again and write none.

A part is a row of `ib_day_plans` with an `id`. Its `orders_json` is a list of `{ side, type, kind, price, shares, remarks }`; `type` is
`limit`, `loc` or `moc`. The `limit` part holds the limit take-profit, the `close` part everything else. An order marked `above-range` or
`below-range` is listed for the owner and is never to be placed.

What a day can hold (`packages/strategies/src/ib/orders.ts`):

| Day | Sells | Buys |
| --- | --- | --- |
| First buy of a cycle | none | limit-on-close: main and ladder |
| Normal | a quarter (limit-on-close) and the take-profit: together exactly the shares held | main, average, ladder |
| Reverse, day 1, or when the cash buys no share | one market-on-close sell, the day's only order | none |
| Reverse, later days | one limit-on-close sell | main and ladder |

So the plan never sells more than the run holds. A sell refused for missing shares means that books and account disagree.

**Cancels.** `setIbStatus` (`apps/server/src/domain/ib/runs.ts`) writes the day's cancel mark, a `cancelled` log row, the hold and the pause
in one write. `cancelForSplit` (`apps/server/src/wire/ib-day-cancel.ts`), `pauseForSplit` and `holdForJump` do the same for a split and a
jump. All of them act only until the close. A cancelled day has no orders for any reader, and `settleByHandLocked` refuses it
(`ib-day-not-assumed`). Closing a run writes no mark and sends nothing about its orders. `cancelDueDays`
(`apps/server/src/wire/ib-due-cancels.ts`) finds a cancel that is owed again in each pass, for **active** runs only, and the first cause of
a mark stands: a split on a day he paused leaves no trace in the mark. While a split is pending or expected no mark exists; the passes'
retry (`logStoredDay` with `undeliveredOnly`) is then silent.

**The server's guard** is `takeServerLock`: one server per database. It knows nothing of a copy of the database.

**Readers that assume.** No file under `apps/server/src/domain/ib/` reads the run's account or level. The root of every assumed fill is
`computeAssumption` (`apps/server/src/domain/ib/assumed.ts`) with `earlyDaysOf` (`apps/server/src/domain/ib/assumed-early.ts`). Setting
`assumeFrom` to null is not a switch: `isSettled` then calls every day settled, and a missing settle would go unnoticed.

**Measured at Meritz** (issue #344; the old design's "Measured on the real account"):

| Fact | Consequence here |
| --- | --- |
| Limit and limit-on-close orders are accepted from 04:00 | The whole day can go out after a tap at 04:31 |
| A limit order placed before the open lives under one number until 19:50, then ends with "Done for day" | The take-profit is placed once |
| Limit-on-close: accepted until 15:50; at 15:55 and 15:58 accepted, then refused by the exchange | "Accepted" is not final. Every order is read back |
| Cancels of a close order worked until 15:40; the one at 15:50 was accepted, then refused | Q1's 15:40 |
| Every refusal is HTTP 500 with its reason in `rsp_cd` | The status code alone says nothing |
| An open sell lowers the sellable shares at once. A sell beyond them is refused with `1566` and leaves no order | Meritz is the last guard against selling twice |
| An open buy lowers the orderable cash within seconds; an order that ends unfilled frees it again. The deposit does not move before settlement | The ask shows the orderable amount, never the deposit (C14). The lowest ladder rows can be refused on a lean account |
| At 20:00 today's list is empty. History and order detail keep the orders with their fees, unchanged 14 hours later. The transactions read has no row for the trades by then | The settle reads the history, and a try on the next morning still finds the fees |
| Overnight and on a holiday the session read says "no session" (`000`), at 04:00 and 09:30 too. Today's list stays empty, history and detail still answer | An empty list is no order's end (C30). A day that waits can be settled on a holiday too |
| An ended order keeps state code `0`; its text and its open count show the end | Never read the end from the code |
| Times are Korean, `oder_date` is the New York trading day | The day comes from `oder_date` only |
| The notice stream is silent when nothing happens, and sends nothing for a refused order. Overnight, renewed after every 45 quiet minutes, it was acknowledged within 4 seconds each time; one connection in 13 hours dropped unasked | A quiet connection proves nothing. The stream is a help, never the only way: an order's end comes from a read |
| No field of an order carries an id of ours | A lost answer is resolved by comparing (section 5) |

## What the owner sees

### A normal day

**Evening before.** He created "SOXL small" on his Meritz account at Semi-automatic. The create form said what that means: the app asks each
trading day, places only after his tap, and books the fills itself in the evening.

**04:31.** The orders message comes as today, with one line changed:

```
SOXL #7  orders for Mon 2027-01-11
SELL limit   30 @ 67.38   take-profit
SELL LOC     10 @ 61.20   quarter
BUY  LOC      4 @ 61.19   main
BUY  LOC      4 @ 58.59   average
BUY  LOC      1 @ 55.05   ladder
star 61.20 · T 7.5 · buy today $500
The app places these at Meritz after your tap. Do not place them yourself.
```

**Right after it, the ask**, a message of its own:

```
Place today's orders for SOXL #7?
Main US · Meritz · ****1234
5 orders: 2 sells (40 shares), 3 buys (up to $534.17)
Orderable cash at Meritz: $4,210
You can answer until 15:40 New York.
[ Place 5 orders ]  [ Skip today ]
```

**05:31, only when he has not answered:** "Still waiting: today's 5 orders for SOXL #7 are not placed. You can answer until 15:40." with the
same buttons. There is one reminder.

**06:10, he taps Place.** The button answers at once: "Placing 5 orders…". Some seconds later:

```
SOXL #7: placed 5 of 5 at Meritz.
Nothing more to do. I book the fills tonight.
```

**10:12, the take-profit fills:** "SOXL #7: take-profit sold, 30 @ 67.38. Booked tonight."

**16:00.** The close orders fill or end. No message: the Broker panel shows them as they are at Meritz.

**20:10, the evening summary:**

```
SOXL #7  Mon 2027-01-11 is booked from Meritz
SELL 30 @ 67.38   take-profit
BUY   4 @ 60.40   main
Not filled: 3 orders
Fees $0.31
Now 14 shares, average $59.11, cash $6,120.44, T 2.375
```

**Next morning.** 04:30 plans from these books. The day repeats.

### The run page and the Broker panel

- **Run page.** The head shows the level next to the account. The books show no assumed days. From the close until the settle, one line:
  "Mon 01-11 is booked tonight from Meritz." If the settle failed, the line says what is missing and has "Try again" and "Edit and book".
- **Broker panel.** At the top the day's ask with its state and, while it can be answered, both buttons. Below it the day's orders: what the
  plan calls each, its state at Meritz (sending, open, partly filled, filled, cancelled, refused, ended, not known yet), and Meritz's words
  for a refusal. "Cancel open orders" appears while an app order is live.
- **Create form.** With a Meritz account chosen, an IB run has the choice Manual or Semi-automatic. Manual is preselected.

### When it does not go as planned

| Case | What happens, and what he reads |
| --- | --- |
| **He taps late but before 15:40** | The stored orders go out as they are. A take-profit below the market sells at once, at the better price |
| **He taps after 15:40** (Q1) | Nothing is placed. "Too late for today: orders can be placed until 15:40. Nothing was placed." |
| **Skip today** (Q2) | "Nothing is placed today. If you trade SOXL by hand in this account today, I book it for this run." No further ask that day |
| **No answer** (Q2) | At 15:40: "Today's orders for SOXL #7 were not placed: no answer." The evening settle books what Meritz shows, usually nothing |
| **Two taps, or phone and web** | The first wins. The second hears "Already being placed" or "Already placed" |
| **Pause before Place** | "SOXL #7 is paused. Nothing was placed today." The ask's buttons answer: "This ask is closed: you paused the run" |
| **Pause with live orders** (Q5) | See the message below |
| **A split voids the day** (Q4) | "SOXL has a split. I cancelled today's orders at Meritz: 5 of 5 cancelled." Before Place: "… Nothing was placed" |
| **Closing the run** (Q6) | The dialog says "5 orders are live at Meritz. Closing cancels them first." The run closes when Meritz confirms |
| **Meritz unreachable at the tap** | "Meritz does not answer. Nothing was placed." with "Try again", until 15:40 |
| **A cheap buy is refused for cash** (Q9) | "Placed 4 of 5", and the refused one with Meritz's reason |
| **An answer is lost in the middle** (Q9) | "Placed 2 of 5. I do not know yet whether BUY 4 @ 61.19 arrived. 2 were not sent." Then "It is there", or the message below |
| **The server restarts while placing** | It finds out what arrived, looks at Meritz afresh, goes on with the approved list if it is before 15:40, and reports as usual |
| **An equal order is already live** (C22) | "Meritz already has SELL LOC 10 @ 61.20, and I did not place it for this list. Nothing was sent. Cancel it at Meritz and tap Place again, or tap Skip today" |
| **Books and account disagree** (C31) | "Your books say 40 SOXL, Meritz shows 30. I place nothing today. Orders you place by hand are booked tonight. Correct the books or the account, and tomorrow starts from there" |
| **A split is announced but not recorded yet** (C26) | On Place: "SOXL has a 10:1 split listed for today that is not settled yet. I place nothing until it is. You can tap again until 15:40" |
| **15:40 comes while placing** | "Placed 3 of 5. It is 15:40; the other 2 were not sent" |
| **The server may not place** (C21) | On Place: "Placing is switched off on this server." The morning's orders message says it once |
| **He cancels an app order in Meritz's app** | "BUY 4 @ 58.59 was cancelled at Meritz, not by me. The rest stays." The evening books the day as it was |
| **A hand order in the same stock** (Q3) | The question of today, "this run or personal?". Without an answer the day cannot be settled, and the evening message says so |
| **Reverse mode's first day** (C15) | "Today's order is a market-on-close sell of 10. I do not place this kind yet. Please place it yourself; I book it tonight." |

An order that was sent and does not show:

```
SOXL #7: BUY LOC 4 @ 61.19 was sent, but Meritz does not show it so far.
It can still arrive late. Then I tell you, and it counts as this run's.
"Place the rest" leaves it out.
[ Place the rest: 2 orders ]
```

The pause with live orders:

```
SOXL #7 is paused. 5 orders are still live at Meritz:
SELL limit 30 @ 67.38, SELL LOC 10 @ 61.20, BUY LOC 4 @ 61.19, BUY LOC 4 @ 58.59, BUY LOC 1 @ 55.05
Until you cancel them they can still fill; fills are booked tonight.
[ Cancel 5 orders at Meritz ]
```

After the button: "SOXL #7: 5 of 5 cancelled." Or: "4 of 5 cancelled. The take-profit had sold 30 already; it is booked tonight." Or: "SELL
LOC 10 may still be live: Meritz refused the cancel." with the button again.

### A morning that cannot start

```
SOXL #7: no orders today yet. Mon 2027-01-11 is not booked.
Missing: Meritz did not answer since 20:10.
I try again with each morning pass until 15:00.
[ Try again ]
```

Other reasons it can name: an open question about a hand order, an order whose arrival is not known, books that do not take the fills. When
the day gets booked, the orders message and the ask follow by themselves. The last way out is "Edit and book" on the run page.

## The design

### 1. The orders half of the adapter

**A desk of its own.** `OrderDesk` (new, `packages/brokers/src/types.ts`) has two methods. A platform session carries it as an optional
member. `BrokerSessions` hands out sessions typed without it, and the desk through a second method that only the gate (section 5) calls. A
test pins that caller.

**The switch** (C21). `parseEnv` (`apps/server/src/wire/deps.ts`) reads `BROKER_PLACING` next to `BROKER_SECRET_KEY`: `on` or `off`, unset
means off, anything else is refused at start. When it is off, the sessions are opened without a desk, so there is no object on which a place
or a cancel could be called.
- The ask is raised and shown. Place and every cancel button answer "Placing is switched off on this server" and change nothing. Skip works.
  Closing a run with live app orders is refused with the same text.
- The orders message of a Semi run carries one line that says so. A due cancel (section 6) becomes a message: "Cancel these at Meritz
  yourself".
- Reads, sync, routing and the settle work as usual. The Accounts page shows "Placing: on" or "Placing: off".

```ts
interface NewOrder { symbol: SymbolRef; side: Side; type: 'limit' | 'loc' | 'moc'; shares: number; price: bigint | null }
type SendOutcome =
  | { kind: 'accepted'; orderNo: string }
  | { kind: 'refused'; code: string; text: string }    // a known refusal: nothing exists
  | { kind: 'unknown'; code: string; text: string }    // it may exist
  | { kind: 'not-sent'; code: string; text: string }   // it never left: no token, no slot
interface OrderDesk {
  place(o: NewOrder): Promise<SendOutcome>
  cancel(o: { ref: OrderRef; type: NewOrder['type']; shares: number }): Promise<SendOutcome>
}
```

Neither method throws for anything Meritz does. An error code we have never seen is `unknown` and not `refused`, because a server error can
also come after the order was taken. The list grows only with a measurement: a code goes on it when an order refused with it was seen to
leave no row.

| What comes back | Outcome |
| --- | --- |
| 2xx with `0001` and an order number, no warning | `accepted` |
| Not 2xx, JSON, with an `rsp_cd` on the list of known refusals: `1566`, `6229`, `6005`, `4035`, `4159`, `EGW00121` (new list) | `refused` |
| Not 2xx, JSON, with any other `rsp_cd` | `unknown`, with the code and text kept for the message |
| A timeout or a lost connection after the send began; a body that is not JSON; no code; 2xx without `0001` or without a number; a warning (C13) | `unknown` |
| A failure before the send began | `not-sent` |

**The calls.** `POST /trading/v1/overseas/orders/buy`, `/sell` and `/cancel`, with a JSON body.

| Type | `oder_cls_code` | `oder_cond_cls_code` | Price |
| --- | --- | --- | --- |
| limit | `01` | `0` | the limit |
| loc | `32` | `7` | the limit |
| moc (not measured, C15) | `34` | `7` | `0` |

The POST is one new helper in the Meritz client. It shares the pace and the token with the reads and has no retry. Its 15 seconds start at
the send, after the pace wait. Codes and texts are masked as today. Cutting them to 24 and 255 characters is the order store's work, in one
place, before the write: a write that fails after an accepted order would lose the order.

**`packages/brokers/test/meritz-no-post.test.ts` changes its claim** to: the token request and the desk's helper are the only POSTs; every
read is still a GET; only the gate reaches the desk.

**The reads.** `historyOrderOf` maps `oder_cfee` and `acpl_oder_cexpn` into `fee`. `MERITZ_INFO` gets `cutoffBeforeCloseMin` 20 (Q1) and the
types the app may place, `placeable: ['limit', 'loc']` (new). Adding `moc` there, with the measurement in the agent docs, lifts C15.

**The stream.** `openNoticeStream` renews its connection after 45 minutes without a frame, as the probe did all night (issue #344). It
reopens a dropped connection already. No order's end depends on it: the timed reads (section 3) run whether it is up or not.

### 2. The data

The next free migration number at merge; today that is `0062`. The two-step day's PR 2 names the same number, so the later one renumbers.

**`run_brokers`**: new column `semi_from`, a date, null at Manual. From that trading day on the run's days are *broker days*: settled from
Meritz, nothing assumed. At creation it is the New York date. It is a date and not read off the level, so that a later switch has its place.
The four `halt*` columns stay unused.

**`broker_orders`**:
- a unique key on `plan_ref` (nulls are free), C4;
- a new column `sent_at`, a timestamp written before the call;
- new columns `end_seen_at` and `end_seen_in` (`today` or `history`): when and in which read Meritz showed the order's end (C30);
- one new status, `missing`: sent, and not found at Meritz so far (C23). For an app order: `sending` → `open`, `partly`, `filled`,
  `expired`, `cancelled`, `refused`; `unknown` while nobody knows; `cancelling` once the app has undertaken to cancel it. An **unresolved**
  row is `sending` or `unknown`. A `missing` row is not unresolved: it blocks no batch.
- an app order has `route` `run` and its `run_id` from the start, `strategy` `infinite-buying`, and the trade date of its part.

The repository gets two narrow writes instead of a wider patch: `accepted(id, { no, date, placedAt })` and `claim(id, orderState)` for
recovery. Both act only on an unresolved or a `missing` row.

**`ib_order_asks`** (new, C3): one row per ask.

| Column | Meaning |
| --- | --- |
| `id`, `run_id`, `trade_date` | |
| `limit_part_id`, `close_part_id` | The parts it covers (`ib_day_plans.id`), each nullable, **each unique**: a part belongs to at most one ask. At least one is set |
| `status` | `asked`, `approved`, `done`, `stopped`, `skipped`, `expired`, `withdrawn`, `left` |
| `reason` | Why it stopped, was withdrawn or was left: a short word, null otherwise |
| `cancel_asked_at`, `cancel_cause` | Set when he asked to cancel the live orders (`button`, `panel`, `close`), whatever the status, `done` included (C24) |
| `asked_at`, `told_at`, `reminded_at`, `answered_at`, `finished_at`, `ended_at`, `result_told_at` | Epoch seconds, as `ib_day_plans.fixed_at`. `finished_at`: the last batch's end. `ended_at`: the ask became final |

**Enum values.** `ib_settled_days.how` and `ib_settles.how` gain `broker`. `ib_day_notices.kind` gains `broker-settled`, `broker-unsettled`
and `cancel-reminder`. `ib_fills` needs nothing: it has the source `broker` and a unique `broker_fill_id`.

### 3. The sync learns about app orders

These come first in the build. Nothing may place before them.

- **The account queue is shared.** `chained` moves out of `makeBrokerSweeps` into a module of its own. Syncs, batches, cancels and settles
  of one account all run in it, one after the other (C5). Code that holds a run lock never waits for the queue.
- **Match before store.** When the account has an unresolved or a `missing` row, the sync first tries to match it (section 5) and only then
  stores unknown numbers. An app order, a late one too, can then not become an owner order.
- **`patchOf`** leaves `cancelling` in place unless the read shows a final status.
- **`finalityOf` never ends an app order by the clock** (C30). An app row with a number becomes final when a read shows its end (filled,
  cancelled, refused or its end text), or when a history read made after 20:00 of its day holds it. Then `end_seen_at` and `end_seen_in` are
  written with the status. An order no read shows stays as it is. A row without a number needs no read: `refused` is final at once,
  `missing` when the day's read after 20:00 has not found it either. Owner orders keep today's rule.
- **A final row not yet settled** takes a fee from a later read.
- **`takeIn`** writes no Pending rows for a run's broker day. The order stays untaken until the settle marks it taken (C7). MR, VR and
  Manual IB runs are unchanged.
- **Routing** (Q3). An owner order whose only candidate is a Semi run is stored as `wait`, not `run`. When it is final with fills, the sync
  asks, as it does today for two candidates. Until it is answered its day waits (C28, section 7). Exception: when the run's ask of that day
  is `skipped` or `left` (C20), it goes to the run without a question. This is decided at finality, so a Skip after the hand order still
  counts. An expired ask is not an exception.
- **Timed reads.** While an account has a live app order, it is synced every 10 minutes from 04:30 to 19:55, next to the notices. An app
  order that became final without the app's doing gives one message: filled (take-profit only), refused, or cancelled outside the app.

### 4. The ask

**Raising it.** One step, `raiseAsks` (new), looks for active Semi runs with a part of today that no ask covers. Under the run lock it
checks that the run is active, the day has no cancel mark and he asked for no cancel today, and writes one row for all such parts. It is
called after `planRun` and `sendDay` have sent the orders message, at the end of every IB pass, and at start-up. "Resend" writes no part, so
it makes no ask.

- **Placeable orders** are those of the covered parts without an `above-range` or `below-range` remark. With none there is no ask. The
  settle still covers the day.
- **Born `left`**, with a message and no Place button: a `moc` order is among them (C15, reason `moc`), or the cutoff has passed (Q1, reason
  `late`; `sendDay` can fix a day until the close).

**Delivery.** The ask is its own message, because the orders message has its own buttons and can be split into several. `told_at` is written
when a chat got it, or at once when no chat is allowed. The passes repeat an untold one. The web shows the ask whether told or not.

**States.** `done`, `skipped`, `expired`, `withdrawn` and `left` are final.

| From | To | When |
| --- | --- | --- |
| (new) | `asked` | Raised |
| (new) | `left` | Raised with a `moc` order, or after the cutoff |
| `asked` | `approved` | Place |
| `asked` | `skipped` | Skip today |
| `approved` | `done` | The batch is through: Meritz answered every order, refused ones included |
| `approved` | `stopped` | Some orders were not sent or are not resolved, or a check before the first order failed |
| `approved` | `left` | Books and account disagree on shares (C31, reason `shares`) |
| `stopped` | `approved` | "Try again", "Place again" or "Place the rest" |
| `stopped` | `skipped` | Skip today. What is live stays live |
| `asked`, `approved`, `stopped` | `withdrawn` | A stop: his pause, a split or a jump, "Cancel open orders", closing the run. The cause is the `reason` |
| `asked`, `approved`, `stopped` | `expired` | The cutoff |

Every change is an update under the run lock, guarded on the state it leaves, so one of two taps wins.

**A stop is stored first** (C24). One write under the run lock moves the day's asks to `withdrawn` (or `expired`) with cause and time,
before any call to Meritz. For a pause, a split and a jump it is the same transaction that writes the mark (`ibDayCancelRepo.cancel`). A
running batch looks at the ask before every send, so it stops at the next order, and its own end cannot write `done` over a final state.
Start-up goes on only with an ask that is still `approved`. When the ask is final already, which is normal once everything is placed, there
is nothing to move; the wish to cancel is then held by `cancel_asked_at`.

**Place while a split is pending or expected** (C26) is refused: `priceSplitPendingRepo.list` has a row for the ticker, or
`expectedSplitNow` names an entry. The reply names the split. The ask keeps its state, and he can tap again until the cutoff. Recorded in
between, the split either voids the day or leaves the plan right, and the ask follows.

**The clock.** A new job, every 5 minutes from 04:30 to 19:55 on open days, does what hangs on time: the reminder 60 minutes after
`asked_at` (none when that is at or after the cutoff), the expiry at the cutoff with its message, untold asks, the pause reminder (section
6), and the timed reads. Start-up runs the same step once. The **cutoff** is `sessionCloseOf(day)` minus `cutoffBeforeCloseMin`: 15:40, or
12:40 before a 13:00 close (Q1).

**Two channels.** Telegram: `ib:ap:<askId>` places, `ib:as:<askId>` skips; the same Place callback serves "Try again" and "Place the rest".
Web: `POST /api/ib/runs/:id/asks/:askId` with `{ answer: 'place' | 'skip' }`. Both call one function and get the same answers: `started`,
`skipped`, `already`, `late`, `withdrawn`, `split`, `off`. The bot handles presses one after another, so the handler answers at once and the
placing goes on behind it.

### 5. Placing

One gate, `apps/server/src/wire/broker/ib-gate.ts` (new), holds the only calls of the desk. It takes an ask's id, never an order from
outside.

**The batch** is one entry in the account queue, so no sync and no other batch of the account runs in between.

*Before the first order*, in a first batch, a second one and one that goes on after a restart. Nothing is sent when a check fails; the ask
becomes `stopped` with the reason, or `left` by check 7.
1. The ask is `approved`, its day is today, and it is before the cutoff. The run is active at Semi, and the day has no cancel mark.
2. No split of the ticker is pending or expected.
3. Every earlier broker day of the run is settled.
4. The account logs in, with a token that lives 5 more minutes at least (else it is renewed first), and the ticker resolves.
5. The account's orders of today are read now. Rows are matched first, then the read is stored. No unresolved row may be left.
6. **No equal order is live** (C22): no live order at Meritz has the ticker, side, type, price and shares of an order about to be sent
   without being linked to a row of this ask. This stops a list that went out before the database was restored, and an order he typed in
   before the tap. He cancels it at Meritz and taps Place again, or taps Skip today; his hand orders are then the run's (Q3).
7. **The shares agree** (C31). The books, plus and less what the run's app orders filled today, must not be more than the account holds. The
   sellable shares must cover the sells still to be sent. If not, the ask becomes `left`: the app places nothing (more) today, the message
   shows both counts and what is live, and the evening settles what Meritz shows. The stored list would sell the old count again, so there
   is no "Try again". He corrects the books or the account, and the next morning plans on them.

*The order of orders:* the take-profit, the quarter or reverse sell, then the buys from the highest price down. Sells need shares nothing
else may take; the cheapest buys matter least if the cash runs out.

*Per order:*
1. Under the run lock: the ask is still `approved`, the run is active, the day has no cancel mark, it is before the cutoff, and the order
   has no row, or a refused one that may be sent again (below). Write the row: `sending`, `sent_at`, `plan_ref`. Let the lock go.
2. Send.
3. Write the answer: `accepted` gives `open` with number and date (the New York trading day); `refused` gives `refused` with code and text;
   `unknown` gives `unknown`; `not-sent` removes the row and stops the batch.

*After a refusal or no answer* (Q9):

| Answer | The batch |
| --- | --- |
| Too little cash | Goes on. The code is not measured. Until it is on the list of known refusals, it comes back as `unknown` and the batch stops |
| `1566`, not enough shares to sell | Stops |
| `6229`, `6005`, `4035`, `4159`: Meritz is closed for this order | Stops |
| `unknown` (any other code, no answer), `not-sent` | Stops. When the read-backs find no order, he also reads the code and text Meritz gave |

*After the last order* the list is read back after about 5 seconds, and again after about 30 while an accepted order is not in it. Statuses
are corrected: an order that was accepted and then refused counts as not placed. Then one result message goes out, `result_told_at` is
written, and the ask becomes `done` or `stopped`.

**"Place the rest"** is offered on a `stopped` ask before the cutoff while no row is unresolved. It sends the orders with no row, and those
that the place call refused with a known code, which reuse their row. It leaves out every `missing` order.

**Matching a row without a number.** The batch stops at the first unclear answer, so an account has at most one unresolved row; `missing`
rows can be more. Read today's list and the history from the row's trade date. A candidate has the same ticker, side, type, price and
shares, is a new order, was placed no earlier than `sent_at` less a minute, and has a number no row carries.

| Found | Result |
| --- | --- |
| One | `claim`: the row gets number, date and status. He is told "It is there" |
| None, in two good reads a minute apart | `missing`, and the message "does not show so far" |
| Two or more, for an unresolved row | Stays unresolved. He is told, and picks one on the Broker panel. The day cannot settle before that |
| No good read | Stays unresolved and is tried with every read |

**A `missing` order** (C23) stays in that state for the rest of the day.
- Every later sync of the day that meets a new order equal to it links that order to the row (`origin` `app`, its `plan_ref`), the oldest
  first when there are several. He is told: "It arrived after all: BUY LOC 4 @ 61.19 is live at Meritz."
- From then on it is an app order like any other. On a void day the rule of section 6 cancels it at once.
- The app never sends it a second time that day, and no text tells him to place it himself.
- When the read after 20:00 has not found it, it counts as not placed. Should it still show up after the day is settled, it is linked, he is
  told, and he adds the fill on the settled day by hand.

The minute is a starting value. How late an accepted order can appear is not measured (Left open). An equal order he types in himself on
that day cannot be told from a late arrival: it is linked as the app's. The message therefore says that the order can still arrive.

**After a restart**, per account and before anything else: match the rows without a number; do the cancels that are due (section 6); then
continue each ask that is still `approved`, through all checks before the first order. His tap still covers it, because the list has not
changed. After the cutoff the ask is `expired`, and the result message says what is live.

### 6. Cancelling

**What is cancelled:** the run's rows with `origin` `app`, a number, and no final state (C19). Never an owner order.

**The rule** (C25): **a live app order whose day is void must be cancelled.** It is worked out from stored rows, by one function
(`cancelDue`, new), at start-up, in every pass, every 5 minutes by the timed job, after every account sync, and right after a mark or a wish
to cancel is written. So a crash, or a read that fails between the mark and the cancel, loses nothing. A day is void when one of these
holds:
1. it has a cancel mark with the cause `split`, which a split and a jump write (Q4);
2. a split of the ticker that the order's part was not fixed on was recorded, entered or changed since, dated that day or earlier, in a
   cycle that assumes it (`suspectDays` in `apps/server/src/wire/ib-due-cancels.ts` and `cycleAssumes` hold these conditions today). **The
   run's status does not matter**, so a paused run's live orders are covered, and so is the time after the close. For an active run before
   the close `cancelForSplit` also asks whether the split changes the day's plan; the rule follows its answer;
3. he asked for the cancel: `cancel_asked_at` is set.

**His own pause alone does not make a day void** (Q5). It stops the ask and the batch; the live orders wait for his button.

The rule runs while an app order can be live: from the first placement after 04:30 until 19:50. It can run any number of times: a row that
is `cancelling` is finished, not started again.

**One run of it** is one entry in the account queue:
1. Read, match and store.
2. Write `cancelling` on every row to cancel.
3. Send one cancel per order, with the order's own type and shares.
4. Read back after about 5, 30 and 60 seconds until each row is final.
5. A row that is still open goes back to the status the read shows, and the result is sent. The next turn of the rule tries again; he is
   told again only when something changed.

A cancel whose answer is unknown is repeated at step 4, twice at most (C6). Around the close a close order may refuse its cancel; the app
tries and reports what happened. When the read of step 1 fails he is told once: "These orders may still be live; I keep trying."

| Cause | Trigger | Tap |
| --- | --- | --- |
| A split, or a jump like one (Q4) | The rule, conditions 1 and 2 | none |
| The owner's pause (Q5) | The button `ib:oc:<runId>:<date>` or the web's writes `cancel_asked_at` | one |
| Closing the run (Q6) | The close writes `cancel_asked_at`, confirmed in its dialog | the dialog |
| "Cancel open orders" on the Broker panel | `POST /api/ib/runs/:id/orders/cancel` writes `cancel_asked_at` | the dialog |

**A pause while a batch runs** writes the mark and withdraws the ask under the run lock, and the batch stops at its next order. The cancel
message for a Semi run is built in the account queue, so it comes after the batch and lists what is really live. With nothing live it says
"Nothing is live at Meritz".

**The pause message's button** is offered once more before the cutoff: at 15:25, or 15 minutes before an early day's cutoff, when orders are
still live and nothing was pressed (`cancel-reminder`). A pause after that gets no reminder.

**After the close** (C11). The button follows from live rows, not from the mark. A pause from 16:00 to 19:50 writes no mark, as today, and
offers the live take-profit for cancelling. A split recorded in those hours with an effective day of today or earlier cancels it by
condition 2 (Q4). A split that takes effect tomorrow leaves it: today's price is right until the day ends.

**"Cancel open orders" on an active run** writes no mark and does not pause. An ask that is not final becomes `withdrawn`; after any cancel
he asked for, nothing goes out again that day.

**Closing a run** (Q6). `POST …/status` with `closed` on a Semi run with a live order or an unsettled broker day first stores the stop
(`withdrawn`, `cancel_asked_at` with the cause `close`), answers 202 and goes on behind it: cancel; when every order of the run is final,
settle the open days, today included; then close. If a cancel is refused, an order is unresolved or a settle fails, the run stays as it was
and he is told why. After a restart the cancels go on by the rule; the change to `closed` is not repeated by itself. He is told "The orders
are cancelled, the run is not closed yet" and presses Close again. This way no run is closed with fills that nobody books.

**The mark and the books.** The mark keeps its meaning for the plan: no more orders that day. It no longer means "no fills" for a broker day
(C12).

### 7. Assumed fills off

**The switch is at the root.** `loadIbParts` also reads the run's `semi_from`. A new function `brokerDaysOf(parts)` gives the run's broker
days that wait for their settle: days from `semi_from` on and before the order day, with no mark in `ib_settled_days`, that have at least
one of
- a stored part, cancelled days included;
- a broker order of the run;
- **an open routing question** (C28): an owner order on the account and ticker with the route `wait` or `asked`, for which the run is a
  candidate (`candidatesFor`), dated that day. Such an order has no run yet, so it is looked up by account and ticker, not by run.

Without the last one later days would settle past it, and a late "this run" would land behind settled days, or after a cycle end, where
`landing` refuses it (`ib-cycle-closed`). An order that ends with no fills asks nothing and stops counting.

`computeAssumption` answers each of them as a day with the new flag `awaiting-broker`, with no rows, no fills and no book. It gives a broker
day no `early` take-profit, and never makes it the not-counted-yet day.

A flagged day already does what is needed elsewhere: it makes no fill, "Filled as assumed" leaves it, and an earlier flagged day blocks a
cycle end.

**What counts as settled** changes for days from `semi_from` on: only the mark counts, not a booked fill.

**No typed fill on a day that is not settled** (C27), today included. "Add fill", an edit that would move a fill onto such a day, and a
screenshot row are refused with `ib-day-awaits-broker` (new): "Fills of this run come from Meritz and are booked in the evening." The run
page does not offer them. Without this a take-profit typed at 10:15 would be booked a second time by the settle. On a settled day a wrong
fill is changed, deleted or added on the fill, as on any run.

**Each group of readers:**

| Group | Files (in `apps/server/src/domain/ib/` unless a path is given) | For a Semi run |
| --- | --- | --- |
| Books shown | `slice.ts`, `view.ts`, `view-cycles.ts`, `cycle-days.ts`, `cycle-day-detail.ts`, `apps/server/src/domain/dashboard.ts` | Booked fills only; the waiting day shows as "booked tonight" |
| Planning | `view-plan.ts`, `plan-input.ts`, `day-change.ts` | New block `unsettled-broker` (section 9) |
| Cycle ends | `cycles.ts`, `cycle-end.ts` | An end never books an assumed day. The settle refuses one that would |
| Write checks | `entry.ts`, `early-loss.ts`, `booking.ts`, `rebook.ts`, `corrections.ts`, `cash-rule.ts`, `settings-check.ts`, `fill-place.ts` | Follow the root. Each gets a test with a waiting day |
| Settles | `settle.ts`, `apps/server/src/wire/ib-actions.ts` | "Filled as assumed" is not offered. "Edit and book" is the last way out |
| Pending | `pending-view-assumed.ts`, `confirm-checked-assumed.ts`, `pending-list.ts` | No rows, and a waiting day is not offered as a group |
| Splits | `split-views.ts`, `owner-split.ts`, `apps/server/src/wire/ib-split-fraction.ts` | Follow the root |
| Log check | `log-check.ts` | Replays the day as it was planned: no assumptions |
| Take-profit messages | `apps/server/src/wire/ib-take-profit-notice.ts`, `apps/server/src/wire/ib-after-closes.ts` | Off. A candle must not contradict Meritz |
| Status and buttons | `apps/server/src/wire/ib-status.ts`, `apps/server/src/wire/ib-orders.ts` | Semi wording, no assumed buttons |
| Simulator | `apps/server/src/sim/ib-sim-day.ts` | Unchanged: it has no account |

### 8. The settle

`settleBrokerDay(run, day)` (new, next to `apps/server/src/domain/ib/settle.ts`), in the account queue, then under the run lock for the
write.

**Conditions.** All must hold; the first that does not is the named reason.
1. Every earlier broker day is settled.
2. A good read of the account that covers the day, made after 20:00 on it. (Closing a run may settle today earlier, when every order of the
   run is final by Meritz's own word.)
3. Every app order of the day is final as section 3 defines it (C30): one with a number has its stored proof, one without a number is
   `refused` or `missing`. Nothing is unresolved. An order with a number that no read shows keeps the day waiting.
4. Every hand order routed to the run is final, and no routing question for its ticker and day is open (C28).
5. The stored executions add up to the filled shares of each order.
6. The fee of each filled order is known. On the last try of the evening (21:10) an unknown fee is replaced by the run's cost rate, and the
   summary says so.

**What it books.** Per order, one fill for each price and place in the day, in the order of the executions:
- `source` `broker`, `broker_fill_id` the first execution of the group, price and shares from Meritz;
- the order's fee rounded to the cent (`centsFromUsd`), on its first fill, 0 on the others;
- `order_kind` and `order_price` from the stored order that `plan_ref` names. This reads the part's row, so a cancelled day works too. A
  hand order is matched as a Pending row is today (`apps/server/src/domain/ib/pending-labels.ts`), and has no kind when nothing matches;
- the place in the day from the execution time for a limit order, `close` for the others.

**One transaction:** the fills, the mark and the settle record with `how` `broker`, every order of the day marked taken, and the day hold by
C17. A day on which nothing filled gets its mark only. `writeSettle` (`apps/server/src/db/repos-ib-settle.ts`) is the base; taking the
orders in the same transaction is what makes a second settle impossible.

**The checks** are those of `settleByHandLocked`: `checkWrite`, then the cycle end through `endsCycleAfter`. An end is accepted only when it
would book no assumed day, which C9's order makes certain. Otherwise nothing is written and he is told. After the write `openNextCycle` runs
as today.

**The day hold** (C17). The day counts for the replay when a close order of the run filled, or stood at Meritz until the close. Otherwise it
is held. This adds a hold on a skipped day and lifts the one a cancel wrote when a close order had filled before it.

**Tries** (C8). After the intake of the 20:10 sweep; at 20:40 and 21:10 for accounts that still have a waiting day; before each morning pass
plans; at start-up; after the owner answers a routing question; and by "Try again" (`ib:bs:<runId>:<date>`, `POST
/api/ib/runs/:id/broker-days/:date/settle`). After the 21:10 try fails he is told once (`broker-unsettled`).

**The summary** is sent once (`broker-settled`); a start-up or pass sends a missing one. When the cycle ended it says so, with the cycle's
gain as the existing messages give it. A day with nothing placed and nothing filled gets one line: "Nothing traded today."

**The last way out.** "Edit and book" works on a waiting broker day, cancelled ones included, from 20:00 of that day on. It starts from the
executions the app has stored. It writes the day as `manual` and marks the day's broker orders taken, so that a later settle cannot book
them again. It warns when an app order of the day has no proof of its end. It is meant for an evening when Meritz cannot be read.

**Later news.** An order that shows more filled shares after it was taken gives today's late-fill warning (`renderLateFill`).

**No Undo** (C18) on any settle of a day from `semi_from` on, by hand or from Meritz: `undoIbSettle` refuses it with `ib-settle-broker`
(new), and the run page does not offer it. What he does instead: change, delete or add the fill on the settled day.

### 9. The next morning

`planView` gets the block `unsettled-broker` (new), after the split blocks and before `unsettled`. It applies when `brokerDaysOf` is not
empty.

- Every pass first tries the settle for the runs that need it, then plans. So 04:30 itself is a try.
- Blocked, `skippedDay` writes its `skipped` row and the day hold, as for the other reasons that only waiting clears, and sends the message
  once a day.
- When a later try settles the day, the same pass plans the run, or `sendWaitingOrders` does after a button. The orders message and the ask
  follow.
- After the last pass at 15:00 nothing more is tried by itself until 20:10. The button works until the close.

### 10. Texts and surfaces

**Telegram.** New texts live in the en and ko catalogs next to `packages/telegram/src/i18n-ib-day.ts` and
`packages/telegram/src/i18n-broker.ts`. The sketches above are the content; the wording is the builder's. New callbacks, all under the `ib:`
prefix the bot already routes: `ib:ap`, `ib:as`, `ib:oc`, `ib:bs`. An old button always gets an answer that says why it does nothing.

Existing texts that tell him to act at his broker get a Semi form: the orders message, the cancel messages (`renderIbDayCancelled`,
`renderIbSplitHold`), the books-changed notice ("the orders stay as they are at Meritz"), `/orders` (with each order's state) and `/status`
(the level, the ask, a waiting day). A test lists the catalog keys that say "your broker" and holds each against a Semi run.

**Broker panel.** `RunBrokerWire` gains `ask` (id, status, reason, number of orders, until when), the day's waiting settle with its reason,
and on each order `refusal` and `planKind`. Today's two routes stay.

**Create.** `POST /api/ib/runs` takes `brokerLevel` `manual` or `semi`; left out means `manual`. Semi is refused without an account, for a
platform with no desk, and when another open Semi run has the account and ticker (409 `broker-semi-taken`, C16). `NewRun` carries it to the
create transaction that already writes `run_brokers`. The MR and VR routes refuse the key.

**Accounts.** While an app order of an account is not final (C29):
- the account number cannot be changed. Removal is refused already while an open run names the account;
- the key and the secret can, so that a revoked key can be replaced. Without that nothing would ever become final. `edit`
  (`apps/server/src/wire/broker/accounts.ts`) proves the new key first, in the account queue and before it stores anything.

*The proof.* None of our Meritz reads returns the account number; only a frame of the notice stream does, and `check` answers `unchecked`
until one came. So the proof is the orders: a session opened with the new key, and a token store that keeps nothing, reads today's list, or
after 20:00 the history. Every app order that is not final and has a number must be in it, equal in ticker, side, type, price and shares.
With only orders without a number, any stored order of the account from the last 7 days serves. No match, or nothing to compare: the save is
refused and says why. The old key stays.

The Accounts page shows whether placing is on (`AccountsListWire` gains `placing`).

### 11. What stops the next placement

There is no halt state and the level stays Semi. What is wrong is found in stored rows each time, so it ends when its cause ends.

| Cause | What it stops | What ends it |
| --- | --- | --- |
| Placing is switched off | Every place and cancel | The switch, at a start of the server |
| A broker day is not settled, an unanswered hand order included | The plan, the ask, everything after | The settle, his answer, or "Edit and book" |
| An unresolved order on the account | Every batch on the account | Matching, or his pick. A `missing` order stops nothing |
| An equal order is live at Meritz | The batch | He cancels it and taps Place again, or Skip |
| A split is pending or expected | Place | The split recorded or its entry removed |
| Books and account disagree on shares | The run's whole day | He corrects the books or the account; the next morning |
| No login, no secrets, Meritz unreachable | The batch | The connection; the account's own failing-read message goes out as today |
| The run is paused, or the day has its mark | The ask and the batch | Resume; the next trading morning |

### 12. Security

- **Who may press.** Anyone in an allowed chat, and anyone logged in on the web, as for every button today. The agent docs say it in one
  line: a member of an allowed chat can now place real orders.
- **What a press can do.** It names an ask, a run or a day. No route and no callback takes a ticker, a price or a share count. The worst a
  forged press can do is to place the stored plan of today once.
- **Secrets** do not change: credentials and tokens stay encrypted under `BROKER_SECRET_KEY`. Logs name the order row's id, the outcome and
  the masked code; never a request body, a balance or an account number.
- **One placing server per account** (C21). The server lock covers one database, and a copy of production's database has the key's accounts
  and maybe an approved ask. Only production sets `BROKER_PLACING=on`. Staging and developer machines never do.
- **A restored database** may have lost the rows of orders that are live at Meritz. The equal-order check (C22) then stops the list. **What
  it does not cover:**
  - an order that filled, ended or was cancelled before the restore. The share check finds a filled sell, but not a buy;
  - a day that was planned again after the restore, on another price: its orders need not equal the live ones.

  So after a restore on a trading day the server starts with the switch off, somebody looks at Meritz's order list, and only then the switch
  goes on. Nobody taps Place before that look.

### 13. What the two-step day changes here: only that there are two asks

The two-step day's PR 2 fixes the limit part from 04:30 on and the close part after 10:00. Walk it through:

- `raiseAsks` finds the limit part alone and asks for the take-profit. After 10:00 it finds the close part, which no ask covers, and asks
  again. `limit_part_id` and `close_part_id` are separate for this.
- `plan_ref` is made from the part's row, so nothing collides.
- The checks look at the sells *still to be placed* and at the account as it is then. The live take-profit has already lowered the sellable
  shares, and the quarter fits in the rest. If it has filled, check 7 counts that fill. If the books changed in between, the day's second
  ask is `left` and he is told.
- The cancel, the settle and the recovery work on rows of the day and do not know parts.
- Its cutoff for the retry is 15:30, which leaves ten minutes to answer before 15:40.
- On a day with no take-profit there is no first ask. Skip on the first ask does not skip the second: each is for its own orders. A stop,
  and `cancel_asked_at`, are written on both. For Q3 one skipped ask is enough to count hand orders of that day as the run's.

It must fit its 10:00 pause to this design's pause texts, and call `raiseAsks` after its two fix points. Nothing else.

## Testing

**The fake platform** (`packages/brokers/src/fake/fake.ts`) gets a desk and these cues: accept; refuse with a code; accept, then refuse a
few reads later; time out after accepting; time out without accepting; lose the connection before the send; fill in whole, in part and at
two prices; refuse a cancel; fill between the cancel and its read-back; show an accepted order only after N reads or minutes; an equal order
already live; fail the next read; drop an order from a read; a second key for the same account and one for another. It reserves shares for
an open sell and answers `1566` beyond them. Its day roll (`fakeRollDay`) empties today's list as now, and from now on keeps the fees, as
Meritz does. Every test clock is injected.

**Each anti-goal has its test:**

| | Test |
| --- | --- |
| A1 | No desk call without an `approved` ask. After Skip, expiry, pause, split and cutoff: no call. The orders sent equal the stored parts less the out-of-range ones. Only the gate reaches the desk |
| A2 | Two taps at once; a tap during a batch; a restart after each step of an order; "Place the rest" after every outcome. At most one accepted order per `plan_ref` in the fake, and the unique key refuses a second row |
| A3 | A Semi run through a fill, a close, a stored candle and a stored close before its settle: no reader of section 7 shows a fill. After it, the books equal the fake account |
| A4 | The process dies before the send, after the send and before the write, with the row in each state: after start-up the order is linked, or is `missing` and he is told, or stays unresolved and he is told |
| A5 | A hand order like an app order in everything stays live through a pause, a split, a close and "Cancel open orders". The one exception is an order equal to a `missing` one (C23), which has a test of its own |
| A6 | With the switch off, every button, job, route and start-up path runs against a fetch that fails on any POST but the token request |

**Each call made after the builder's check has its case:**

| | Case |
| --- | --- |
| C21 | Switch unset, `off`, `on`, and a wrong word. Off: the ask shows, Place answers, a due cancel becomes a message, the day settles |
| C22 | An equal order live before the tap, and before a restart goes on: nothing is sent, in the first batch and in "Place the rest". He cancels it and Place works. An equal order linked to this ask does not stop it. A database put back to before the batch |
| C23 | An accepted order that shows after 30 seconds, after 10 minutes, after the cancel of the day, and only in the history after 20:00: linked each time, never sent twice |
| C24 | Each stop in each state of the ask and between two orders of a batch; a crash right after the stop is written: start-up sends nothing. "Cancel open orders" on a `done` ask survives a crash |
| C25 | The read fails between mark and cancel; a crash there; a split recorded for a paused run, after the close, and for a day he paused first; a split the part was fixed on cancels nothing; a pause alone cancels nothing; two turns at once send one cancel per order |
| C26 | Pending and expected, at the tap and before a restart goes on; the ask stays open; after the entry is removed Place works |
| C27 | Typed, edited and screenshot fills for today and for a waiting day; allowed on a settled day; no Undo after "Edit and book" |
| C28 | A hand order with no answer on a day with no stored part: that day and the next do not settle, the morning names it; "this run" books it, "personal" frees it |
| C29 | A new key for the same account, for another account, and with nothing to compare; the number is refused; after the order ends both are free |
| C30 | An `open` app order missing from the 20:10 read: no settle. Found at 20:40: settled with its fills. A `missing` and a `refused` row hold nothing up |
| C31 | Fewer shares than the books, before the first order and before "Place the rest"; a take-profit that filled this morning is no disagreement |
| C32 | 4a's tables with no Semi run, read and written by the server before 4a |

**Unit suites.** The outcome table of section 1 with recorded bodies, `EGW00121` and a NUL byte in the code among them. The ask's states and
every refused move. The cutoff on a normal and an early-close day. The order of orders. The stop table of section 5. Matching with none, one
and two candidates. Fees in the history.

**DB suites.** The migration on a filled database. The unique keys. A settle that fails in the middle leaves nothing. Days settled out of
order are refused. A settle on a cancelled day, a skipped day, a day with no plan and hand fills, and a cycle end. Reverse day 1 skipped
comes again (C17). Manual IB, MR and VR account runs give the same rows as before.

**Locks.** A pause during a batch; a sync asked for during a batch; a close during a settle. A test fails when code waits for the account
queue under a run lock.

**The e2e smoke** (`scripts/e2e.ts`) gets three stories on the fake: a normal day from create to the next morning's ask; a lost answer with
a restart; a pause with live orders, one of them filled before the cancel.

**The first days with real money** (Q8), a checklist for the owner's small run:
1. Create the run at Semi with little money. Read the first ask against the orders message, line by line.
2. After the first Place, compare Meritz's own order list with the Broker panel.
3. In the evening compare fills, fees, shares and cash with Meritz.
4. Press Skip on one early day, and pause with live orders on another. Check that Meritz shows them cancelled.
5. Watch the first day with a sell, the first unfilled limit-on-close sell and the first partial fill.
6. Before the first reverse day: has a market-on-close order been measured? If not, that day is his by hand.
7. Do not add money or a second run before a full cycle end was booked right.

## Delivery

This is a proposal, but for C32. **The rule: nothing can place before cancels and crash recovery exist.** The settle and "assumed fills off"
are testable with the fake, before any placing.

**Two PRs.**

| PR | Scope | After it |
| --- | --- | --- |
| **4a. Books from Meritz** | The whole migration; section 3 with matching (section 5); the timed job with its reads and settle tries; fees in the history; `brokerDaysOf` and the readers; the settle; the block `unsettled-broker`; the refusals of C27 and C18; stream renewal. No desk, and no way to create a Semi run | Nothing changes for the owner. Semi runs exist in tests only |
| **4b. Placing** | The switch first; the desk and the gate; cancels; the ask; the key change of C29; the texts, the panel, and last of all the level at creation | A run can be created at Semi |

Order inside 4b: the switch; the desk and the fake; start-up; cancels and the rule of section 6; batch and gate; the ask; the surfaces; the
create route accepts `semi` and the form shows it. Until the last step no run can reach the gate. 4b merges as one.

**Deploy.**
- Production sets `BROKER_PLACING=on` at the deploy of 4b, and nowhere else is it set. The repository's `docker-compose.yml` names each
  variable it passes, so it needs the line; production's own compose file is not in the repository and needs it too.
- **No way back after the first Semi run** (C32): from then on a version before 4a must not run on that database. It would end unresolved
  orders by the clock, turn the fills into Pending rows and assume fills again. Trouble is fixed by going forward; the switch stops placing
  at once.
- 4a alone, with no Semi run possible, can be rolled back.
- After a restore of production's database on a trading day: section 12.

One PR would be too large to review well, and 4a is the part that can silently harm books, so it should be read alone. Three PRs, with the
web apart, would leave an app that asks on Telegram and shows nothing on the run page.

**Against the two-step day's PR 2: one after the other, never side by side.** Both change `planRun`, the pause and the IB texts. The
proposal is this work first, because the owner asked for it. Its price: in the first weeks the close orders are shaped by the 04:30 price.
If PR 2 goes first, section 13 holds and the ask simply comes twice from the start.

**Agent docs** change with the code, in the same commits. New topics: placing, the ask and cancelling under `docs/agentic_dev/platforms/`;
the broker settle under `docs/agentic_dev/strategies/ib/`. Changed: among others `docs/agentic_dev/platforms/orders-and-fills.md`,
`docs/agentic_dev/platforms/sweeps.md`, `docs/agentic_dev/strategies/ib/assumed.md`, `docs/agentic_dev/strategies/ib/day-cancel.md`,
`docs/agentic_dev/strategies/ib/morning.md`, `docs/agentic_dev/shared/jobs.md` and the overview in `AGENTS.md`, which says the owner places
every order.

## Left to the builder

- Names of files, functions, catalog keys and error codes marked new here, and the exact wire shapes.
- The exact waits of the read-backs after a batch, within "a few seconds, then about half a minute".
- How the batch's progress reaches the web (polling is enough).
- How a day is held or un-held (C17) when the owner's open pause hold already covers it. The rule to meet: a close order that filled makes
  the day count.
- Whether `/orders` reads Meritz or shows the last stored state with its time.
- The cut into tasks, within Delivery's order.

## Risks the builder must hold

- **A missed reader of assumed fills fails quietly.** The table in section 7 came from a search, and the write checks were not worked
  through one by one. Each row needs a test with a waiting day.
- **The cancelled day.** Today "cancelled" means "no orders" for every reader. The settle needs its orders. Do not make the day visible to
  the other readers to get them; read the part rows.
- **The lock order.** `takeIn` already takes the run lock inside the account queue. `setIbStatus` and the split paths hold the run lock:
  they must start a cancel after letting it go.
- **A POST that reuses the read path** would repeat after `EGW00121` and turn an accepted order into a refusal.
- **Order numbers.** `sameOnAdjacentDate` joins an order with a like one of the day before when the number is the same. Whether Meritz
  repeats numbers is not measured. An app row must never be joined to another day's order this way.
- **The 04:30 pass gets slower**, because it may read accounts first. Runs that wait for nothing must not wait for a slow account.
- **The void rule reads splits, and not every newly recorded split voids a day.** One dated tomorrow, one from before the cycle, and one the
  part was already fixed on void nothing. Share the conditions with `suspectDays`; do not write them a second time.
- **Partly filled orders** are new to the day view and the log check, which know filled or not filled.

## Left open

**Measurements**

| Open | Why it matters | How it closes |
| --- | --- | --- |
| A market-on-close order | C15: reverse mode's first day | One small sale on the real account with the owner's word. Then `moc` joins `placeable` |
| The refusal code for too little cash | Q9: until then such a refusal stops the batch | One oversized buy on purpose, or the first real refusal |
| How late an accepted order can appear in today's list | C23: two reads a minute apart are a starting value | Time every read-back of the small run; before that, one order on purpose, read each second |
| A partial fill, and cancelling a partly filled order | The settle and the cancel message | Real use; the fake covers our side |
| An unfilled limit-on-close sell | Its end text; the buy's is known | The first such day of the small run |
| Order warnings | C13 | The first one seen; the agent docs then name its shape |
| An early-close day, and summer time | The cutoff and the 19:50 end | The first of each, with the owner watching |
| Order dates on Friday and Sunday evenings | Only orders after 20:00, which Semi never sends | Low priority |

**With the owner from the pull request before** (`docs/superpowers/followups/2026-12-31-ib-two-step-day-followups.md`, "Questions for the
owner"): a calendar entry or a pending split that appears after the orders went out tells him nothing until the split is recorded. Should
the orders be cancelled earlier? Until he answers, orders that are live stay, as on a Manual run; only Place is refused (C26). Likewise a
price jump is not looked for on a paused run, so its live orders wait for the recorded split or his button.

**Features**
- **Switching a Manual run to Semi** (Q7), and back. It needs: every earlier day settled; `semi_from` set to the next day whose orders are
  not fixed; the account holding the run's shares; no open routing question; and for the way back, no live app order. The readers need
  nothing more, since they go by `semi_from`. Until then a Semi run is left by Skip, by a pause or by closing it.
- **Full automatic:** the same batch without the ask, and the question what a stop does when nobody is asked.
- **Two Semi runs on one account and ticker:** refused at creation (C16). Allowing it needs a share count per run at the account.
- **Mean reversion and Value Rebalancing:** the old design's sections stay the base. They can reuse the desk, the recovery and the cancel;
  they have no stored day plan, so they need an ask of their own.
- **Manual account runs without assumed fills** (Q10): section 7 and 8 would serve them from a `semi_from` of their own.
