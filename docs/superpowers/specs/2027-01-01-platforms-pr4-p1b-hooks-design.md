# Trading platforms, PR 4 piece 1b: hooks for every platform and strategy — Design

**Approved by the owner on 2027-01-01**, with his two answers on the split pause (quoted in P1a). The first one replaces call C1.

Written 2027-01-01 against `main` at `336256a1` (#346). The second of the two pull requests of piece 1 in
`docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md` (the **pieces document**), which quotes the owner's order and the decisions this
design stands on. The first is `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (**P1a**). This one is built on it:
that a run can be paused with a cause, by one function, and resumed by one function, is a fact here. The **old design** is
`docs/superpowers/specs/2026-12-20-trading-platforms-design.md`; "D16" is its decision 16.

Truth order for the builder: code, then agent docs, then "As built today" here. Times are New York. MR, VR and IB are mean reversion, Value
Rebalancing and Infinite Buying. "(new)" marks a name that does not exist yet.

## Intent and why

The app is about to place real orders. Before any run may use that, four things must be there and proven: a broker adapter that can place and
cancel, one way for each strategy to hand over its day's list, one gate that sends a list and never sends an order twice, and a read that
knows the app's own orders from the owner's. This piece builds these. No run can use them yet.

One part is useful at once. An account run shows the list the app would place next to what the owner placed, so he can judge the app for weeks
before he lets it act.

## Goals

- G1. Meritz and the fake platform can place and cancel. Each answer falls into one of four kinds.
- G2. Each strategy gives a day's list in one shared form. Each order has a reference that never changes.
- G3. One gate places a list, cancels a run's orders and survives a crash at any point without sending an order twice.
- G4. A sync never takes an app order for the owner's, and never ends one without the broker's word.
- G5. An unreachable broker pauses the Semi and Full runs of its platform.
- G6. The Broker panel of a Manual account run shows "What the app would place today".

## Non-goals

- No way to choose Semi or Full, no ask, no Place button (P4). No booking or settle from the broker (P2). No watched stop or live price (P3).
- No level change, dry-run checks, "Place anyway" or reservations (P6).
- No change to how a Manual account run books: his press in Pending, and IB's assumed fills.
- No change to the split pause of P1a, but for voiding VR's new list.

## Anti-goals

Each has a test that fails when it happens.

| | Must not happen | Test |
| --- | --- | --- |
| N1 | Anything but a test makes the app place or cancel an order | A source test: only the gate names the desk; the gate's `place` and `cancelRun` have no caller outside tests; nothing writes `run_brokers.level` |
| N2 | An order is sent twice | The fake drops the answer, or the process "dies", at each step of a batch. After recovery the fake holds at most one order per reference |
| N3 | A restart places an order | Stop the process at each step, also before the first order: `recover()` never calls `place` of the desk |
| N4 | A sync stores an app order as the owner's | The fake shows an order whose answer was lost, with and without a time; after the sync there is one row, with origin `app`. With two equal ones: no new row, the run paused |
| N5 | A clock ends an app order | At 20:10 with no read of its end, the row has no `final_at` |
| N6 | An outage pauses a Manual run | Both levels on one failing account: only the Semi run is paused |
| N7 | The "would place" list is taken for an order that was sent | The panel text says that nothing was sent; no Telegram message carries the list |

## The owner's decisions

Quoted in the pieces document. Those that shape this piece: approach A (one fixed list per run and day); "trade platform unavailability
pauses all semi automatic and full automatic runs with all strategies"; the seven working rules; nothing placed is replaced; an order that
went out is final for the day, but for a new list after a split that he has checked ("After user verification, same day order is possible,
if platform accepts order on that day.").

## Readings and calls

None of these is the owner's word. All are calls.

- C1. After a split voided the day and he checked it, the run gets a new list at every level. It has a new key, so it needs an approval of
  its own: a new ask at Semi (P4), approved as stored at Full (P5). The old list's approval stays `stopped` (C4). A line whose window is
  shut is left out and named. No new list, of any strategy and at any level, when there is a fill of today: one he booked, one that waits in
  Pending, or an app order with a filled share. The books count it only later, so the new list would trade those shares twice. That day is
  then his by hand, and the reply is P1a's (the fill, the voided orders, the ratio). At Semi and Full this includes "No split" on MR and VR,
  where P1a lets the old orders of a Manual run stand again.
- C2. "Unavailable": a read, a login or a send that never left fails three times, a minute apart. This holds everywhere the app needs the
  broker for a Semi or Full run. A refused login and credentials that do not open count at once. A refused order does not count, nor does an
  order with an unclear answer: that one pauses only its run.
- C3. On anything unclear the gate stops, pauses the run and says what to look at. It does not cancel and does not retry.
- C4. Every stop ends the approval for good. A list that did not go out whole is finished by him at the broker, or left.
- C5. A restart never places. It only finds out what happened.
- C6. An error code never seen before means "unknown", not "refused". Meritz can fail after it took an order.
- C7. Plain lack of cash is the one refusal that lets a batch go on. Its Meritz code is not measured, so for now it is "unknown" too.
- C8. `loc` orders are placed until 20 minutes before the close. Meritz took one at 15:50 and a cancel at 15:40 (issue #344). On an early-close
  day the app keeps 60 minutes, because nothing is measured there.
- C9. `moc`, `market`, `moo` and `loo` have no window, so the app never places them. Each is opened by adding its window once it is measured.
- C10. A Manual or personal order of the same ticker in the same account is fine as long as the account holds the shares the automated runs
  think they hold.
- C11. When several orders at the broker could be the app's lost one, he looks and presses Resume. They are equal, so the app then takes the
  earliest as its own and the rest as his.

## As built today

Verified at head.

**Broker side**
- `PlatformSession` (`packages/brokers/src/types.ts`) only reads. `packages/brokers/test/meritz-no-post.test.ts` pins that the token request is
  the only POST.
- `PlatformInfo.orders` has `types`, `stopOrders`, `reservations` and `cutoffBeforeCloseMin`. No production code reads any of the four;
  only `withOrders` asks whether `orders` is null.
- The history read of Meritz gives no fee (`packages/brokers/src/meritz/history.ts`), and `docs/agentic_dev/platforms/meritz-orders.md` says the
  history has none. Issue #344 measured otherwise; see section 1.
- The broker's trading day is written three times in the server: `ORDER_EXPIRES_AT` (`apps/server/src/domain/broker/finality.ts`),
  `DAY_OVER` (`apps/server/src/domain/broker/read-outage.ts`), `SESSION_BEGINS` (`apps/server/src/domain/broker/account-read.ts`).
- `storeRead` (`apps/server/src/domain/broker/order-store.ts`) stores each order it does not know with origin `owner`. `finalityOf` ends an
  open order at 20:00 whatever Meritz says.
- `broker_orders` has `plan_ref` (not unique) and the statuses `asked`, `sending`, `cancelling` and `unknown`; nothing writes them.
  `run_brokers.level` has no writer, and its four `halt*` columns have no reader or writer.
- All reads of an account run one after another through `chained`, inside `makeBrokerSweeps` (`apps/server/src/wire/broker/sweeps.ts`).

**The day's lists**
- MR: `mr_orders`, written at 07:30. IB: `ib_day_plans`, one row per part. VR: nothing stored. `ladderOf` (`apps/server/src/domain/vr/view.ts`)
  computes the open rungs on each read, and `decide` in `apps/server/src/pipeline/vr-day.ts` does nothing on a morning in mid-cycle.

**What P1a has left here:** `strategy_runs.pause_cause` with the value `split`, the pause in `apps/server/src/domain/run-pause.ts`,
`resumeRun` as the only way to resume, `sendToday`, and `run_split_events`.

## Approaches

**Where the strategy side lives.** *Chosen:* one port object per strategy, `brokerPort` (new), in
`apps/server/src/domain/broker/port-mr.ts`, `port-vr.ts` and `port-ib.ts` (all new), gathered in a map from strategy to port that the gate and
the panel receive. *Dropped:* a shared table into which every strategy writes its orders. It would be a second copy of MR's and IB's lists
that can disagree with the first. *Dropped:* a port in `packages/strategies/`. The engines know nothing of stored rows.

**How the platform side says what it can place.** *Chosen:* a table of windows by order type; a type without a window cannot be placed.
*Dropped:* a list of placeable types next to a list of cutoffs: two lists that must agree.

**Trouble in the gate.** *Chosen:* stop and pause. *Dropped:* the earlier draft's rules for late orders, repeated cancels and blocks that
wait for each other. They save him a look at the broker's app on a rare day and cost most of that draft's states.

## What the owner sees

**The Broker panel of a Manual account run:**

```
What the app would place today (Wed 6 Jan)                       Nothing was sent.
  SELL limit  12 @ 64.10   take-profit           you placed it, #20417
  BUY  LOC     4 @ 61.19   star                  you placed it, #20418
  BUY  LOC     4 @ 58.02   average               not placed
  SELL MOC     9           quarter               stays yours: the app cannot place this type yet
Yours, not on the list
  BUY  limit   1 @ 60.00   #20425
```

With no list it says why: "No list today: the run is paused", "... 2 fills wait in Pending", "... nothing to trade".

**Settings, Accounts:** "Placing orders: switched off on this server."

With the switch on it says: "Placing orders: switched on. No run uses it yet."

## The design

### 1. The platform side

**What a platform declares.** `PlatformInfo.orders` becomes:

```ts
orders: null | {
  day: { opens: string; ends: string }              // '04:00', '20:00': no order of a day is live outside it
  windows: Partial<Record<OrderType, OrderWindow>>  // a type without a window is never placed
}
interface OrderWindow { from: string; placeBy: Moment; cancelBy: Moment }
type Moment = { at: string } | { beforeClose: number; beforeEarlyClose: number }   // minutes
```

| Meritz | From | Place by | Cancel by |
| --- | --- | --- | --- |
| `limit` | 04:00 | 19:50 | 19:50 |
| `loc` | 04:00 | 20 min before the close; 60 before an early one | the same |

`types`, `stopOrders`, `reservations` and `cutoffBeforeCloseMin` go: nobody reads them. `day` replaces `ORDER_EXPIRES_AT`, `DAY_OVER` and
`SESSION_BEGINS`. A function `windowOf(info, type, date)` (new, server side, with `sessionCloseOf`) turns a window into times of a day.

**The desk.** A session gets an optional `desk`:

```ts
interface NewOrder { symbol: SymbolRef; side: Side; type: OrderType; shares: number; price: bigint | null }
type SendOutcome =
  | { kind: 'accepted'; orderNo: string }
  | { kind: 'refused'; why: 'cash' | 'shares' | 'closed' | 'other'; code: string; text: string }  // nothing exists at the broker
  | { kind: 'unknown'; code: string; text: string }                                             // it may exist
  | { kind: 'not-sent'; code: string; text: string }                                            // it never reached the order desk
interface OrderDesk {
  place(o: NewOrder): Promise<SendOutcome>
  cancel(o: { ref: OrderRef; symbol: SymbolRef; type: OrderType; shares: number }): Promise<SendOutcome>
}
```

Neither method throws for anything the broker does. `place` with a type that has no window throws before it sends: that is a bug in the app.

**Meritz.** `POST /trading/v1/overseas/orders/buy`, `/sell` and `/cancel`. The type codes are `01`/`0` for limit and `32`/`7` for LOC
(`oder_cls_code`, `oder_cond_cls_code`). One new helper in `packages/brokers/src/meritz/client.ts` sends them. It shares the pace and the token
with the reads, has no retry, and gives the send 15 seconds from the moment it leaves.

| What comes back | Outcome |
| --- | --- |
| 2xx, `rsp_cd` `0001`, an order number, no warning | `accepted` |
| An error with a known code: `1566` | `refused`, `shares` |
| `6229`, `6005`, `4035`, `4159` | `refused`, `closed` |
| Any other code, a warning, a timeout after the send began, a body that cannot be read, 2xx without a number | `unknown` |
| A failure before the send began (no token, no connection), or `EGW00121`: the token was turned away at the door, so no order was looked at (*call*). The token is dropped | `not-sent` |

The list grows only with a measurement: an order refused with the code was seen to leave no row. `1566` and `6229` are in
`docs/agentic_dev/platforms/meritz-orders.md` or issue #344. The other three are in the measured tables at the end of the old design; the
builder moves them to the topic file. A cancel that is refused needs no code of its own: the read-back tells what became of the order.

**Fees** (D17). Meritz sets an order's fee with its fill. Today's list, the detail and the history all show it: `oder_cfee`, and
`acpl_oder_cexpn` for the local costs of a sale. Measured for issue #344 on 2026-12-31 at 20:25 and on 2027-01-01: after 20:00 today's list is
empty, and the detail and the history still have both fields. `docs/agentic_dev/platforms/meritz-orders.md` says that the history has no fee.
That is wrong and is corrected in the same commit. `packages/brokers/src/meritz/history.ts` maps the sum of the two into `fee`. This piece only
reads the fee in the adapter.

**The stream.** `packages/brokers/src/meritz/stream.ts` opens a new connection after 45 minutes without a frame. Nothing depends on the stream
being up.

**The fake** (`packages/brokers/src/fake/fake.ts`) gets a desk over its own order list, and cues for a test: refuse with a class, take the order
but lose the answer, lose it before the order is taken, show an accepted order only after n reads, fill a part, refuse a cancel, fail reads for
n calls, and answer like a platform with other windows.

**A second broker.** It declares credentials, windows and its day, and implements `PlatformSession` and, if it can place, `OrderDesk`. The
server holds no platform name outside the registry, the catalogs and the check script. A broker that cannot show an order's end or its fees
after the day cannot offer a desk, because the app would have no way to settle. That is the whole rule.

### 2. The strategy side: the broker port

```ts
interface BrokerPort {
  /** The fixed lists of the run's day, or why there is none. */
  lists(run: RunRef, day: ISODate): Promise<{ lists: DayList[] } | { none: NoListReason }>
  /** The shares the run's books hold before today's orders. */
  shares(run: RunRef, day: ISODate): Promise<number>
}
interface DayList { key: string; lines: PlanLine[] }
interface PlanLine {
  planRef: string; label: PlanLabel; side: Side; type: OrderType; shares: number; price: bigint | null
  byHand: null | 'stop' | 'out-of-range'      // the strategy's reason why the app leaves this one to him
}
type NoListReason = 'paused' | 'fills-waiting' | 'not-fixed' | 'nothing' | 'cancelled'
```

- `lists` only reads. It never plans, and two reads of a fixed day give the same lines.
- `label` is a word from a fixed set (`target`, `stop`, `rung`, `star`, `take-profit`, ...) that the catalogs translate.
- The price and shares are the stored ones. A line with a type that has no window counts as by hand too; the gate and the panel work that
  out from the platform, so a strategy does not know brokers.
- Pausing and closing are not in the port. A pause goes through `pauseRun` (section 4); the gate asks the run's status.

| | List key | `planRef` | Lines |
| --- | --- | --- | --- |
| MR | `mr:<day>:<id>`, the lowest `mr_orders.id` of the day that no split voided | `mr:<mr_orders.id>` | Rows of the day with status `open` or `filled`. `buy_loc` and `sell_loc` are `loc`; `stop_sell` is by hand (`stop`); `market_sell` is `market`, so by hand until it has a window |
| VR | `vr:<vr_day_lists.id>` | `vr:<vr_day_lists.id>:<rung>` | The stored list, all `limit` |
| IB | `ib:<ib_day_plans.id>`, one list per part | `ib:<ib_day_plans.id>:<index>` | The part's `ordersJson`, in its stored order. A remark `above-range` or `below-range` makes the line by hand |

MR's day can be planned again after a split. The new rows have new ids, so key and references are new. After "No split" P1a opens the voided
rows of a Manual run again. Their references may be used up, so on a Semi or Full run the day is planned anew instead, unless there is a
fill of today (C1). IB's second list has new part rows (P1a), so its key and references are new by themselves. `lists` answers the live
list, and `cancelled` only while a split or pause has voided the day and there is no new one. An `mr_orders` row that is corrected by him
(shares or price) after an order was sent is not sent again: the reference is used up.

### 3. VR's stored day list

VR is the one strategy without a fixed list, so it gets one.

**Table `vr_day_lists`** (new): `id`, `run_id`, `cycle_id`, `trade_date`, `lines_json`, `fixed_at`, `voided` (0 for the
live list, else 1, 2 and so on, as in `ib_day_plans`). Unique on run, trade date and `voided`, so a day has one live list.

**When it is fixed.** In the 07:30 step of an active account run, under the run lock that step already holds. It is written every trading
morning, also in mid-cycle. mPOP runs get none. The step fixes nothing while fills of the run wait in Pending (`fills-waiting`), because the
ladder would offer a filled rung again, and nothing when the run has no open cycle. A list that exists is never rewritten. When the answer to a
split, a Resume or a late confirm unblocks the run during the day, the list is fixed then, if the day has no live one.

**A split voids it.** P1a's pause gives today's list the next free number in `voided`, in its transaction, while its orders can still fill.
How long that is depends on who placed them:
- No approval for the list, so he places the orders himself: until the close of the regular session (P1a, C10).
- The list has an approval, so the app placed it: until the platform's `cancelBy` for `limit` (`windowOf`; 19:50 at Meritz). Day limit orders
  there live past the close.
`lists` then answers `cancelled`. His answer or Resume fixes a new list, while the window for `limit` is open. The ladder that P1a's
`sendToday` sends again to a Manual run stays computed, as today.

**What a line holds:** side, price, shares and the rung's index, counted from the first rung of its side in the full ladder of the cycle
(`buyRungs`, `sellRungs`), not in what is left of it. So rung 7 is rung 7 on every day of the cycle.

**How a fill finds its rung.** Today `remainingRungs` charges all filled shares of a side from the first rung on. With day orders that can be
wrong: after a gap down at the open, a deeper rung can fill while a nearer one is half filled, and the next list would offer the deeper one
again. New rule, in `packages/strategies/src/value-rebalancing.ts`: a fill with source `broker` and an order price is charged to the rung of its
side whose price equals the order price; every other fill is charged from the first rung on, as today. If that rung is full or there is no such
price, it is charged as today too. This holds for Manual account runs at once, since their fills carry the order price already. The displayed
ladder and the stored list use the same function.

**The screenshot question.** A Telegram screenshot that names no run holds every VR run each morning (`holdCauses` in
`apps/server/src/pipeline/vr-day-wait.ts`). An account run takes no screenshots, so it stops waiting for that question.

### 4. Shared state

| Table | This piece | Later |
| --- | --- | --- |
| `strategy_runs` | `pause_cause` also takes `platform` and `orders`; new `paused_at` and `pause_note_json` (what the message said) | |
| `run_brokers` | drops `halted_reason`, `halted_from`, `halted_at`, `halt_detail_json` | P5: the day a level starts |
| `broker_orders` | `plan_ref` unique (nulls are free); `approval_id` (null for his own orders); `sent_at`; the status `asked` leaves the enum | P6: fields for reservations, if any |
| `vr_day_lists` | new | P6: standing lists |
| `broker_approvals` | new | P4: `asked`, `skipped`, `expired`, the times of ask and reminder |
| settled days | | P2: how a day was settled, per strategy |

**Pausing for the new causes.** `pauseRun(runId, cause, note)` (new, in `apps/server/src/domain/run-pause.ts` next to P1a's pause) works
under the run lock and does nothing on a run that is not active. The causes `platform` and `orders` leave the day's rows alone: those orders
may be live and may fill. IB writes a hold row of the type `owner`. `resumeRun` has no check of its own for these causes; a split event that
is open at the same time still refuses. Any resume clears cause, time and note. `sendToday` fixes the new list at every level (C1), but
sends its message only for a Manual run; P4 raises the ask there. P1a's daily line covers these causes too: "Run 12 is paused since 10 Feb:
Meritz did not answer. Look there, then resume."

**`broker_approvals`** (new name, to keep it apart from the routing questions that the code calls asks): `id`, `run_id`, `trade_date`,
`list_key`, `status`, `approved_by`, `reason`, `created_at`, `ended_at`, `voided_at`. Unique on run and list key. Here the states are
`approved`, `done` and `stopped`. A list belongs to one approval for good. `done` and `stopped` are ends: no code sets an approval back to
`approved`.

**Which approval is of a voided list:** the one with `voided_at`. P1a's pause sets it, in its transaction, on each approval whose list it
voids, and ends one that is still `approved` as `stopped`. An approval that is `done` stays `done`: its list went out whole, and was voided
later. So the status alone cannot tell, and neither can "another approval of the same day": IB has one list per part, both live at once.

**The broker-day mark** is the approval itself: a day of a run is a broker day when it has a row here. No second mark can then disagree. P2
settles by it. A day at Semi on which he skipped has a row too, from P4 on.

One migration, in one pull request with the rest. Its number is the next free one at merge.

### 5. The gate

`apps/server/src/wire/broker/gate.ts` (new) is the only code that reaches a desk. It has `place(approvalId)`, `cancelRun(runId, cause)` and
`recover()`.

**The switch.** `parseEnv` (`apps/server/src/wire/deps.ts`) reads `BROKER_PLACING`: `on` or `off`, unset is off, anything else stops the
start. When off, sessions are opened without a desk, so there is no object to call. `BrokerSessions` hands out sessions without `desk` in
their type; a second method that only the gate calls gives the desk. **It is off everywhere until P4 is deployed.** Production sets it in its
run script with that deploy, not before. Staging, tests and the demo never do.

**The account queue.** `chained` moves out of `makeBrokerSweeps` into `apps/server/src/wire/broker/account-queue.ts` (new). Syncs, batches and
cancels of an account run in it one after another. The order is always queue first, run lock second. No broker call is made under a run lock,
and nobody who holds a run lock waits for the queue.

**Before the first order.** All must hold, else nothing is sent:
1. Placing is on, the run is active and not Manual, the approval is `approved` and of today.
2. The account's last check did not say that the key belongs to another account (`mismatch`).
3. A fresh read of the account's orders and holdings works. It goes through the sync, so unclear rows are matched first.
4. No app order of the account is unclear (`sending` or `unknown`). And no app order of today from a voided list of this run is live (no
   `final_at`) or has a filled share: `broker_orders.approval_id` leads to an approval with `voided_at`. Live: old and new could both fill.
   Filled: a fill that came in after the new list was made would be traded twice. *Dropped:* the list key on the order row. It is on the
   approval already, and the key does not say whether the list was voided.
5. None of his own orders of today, live or filled, equals a line to be sent in ticker, side, type, price and shares. That catches an order he
   typed himself, and a list that went out before a database restore. An order linked to an app row of any run does not count, so two runs with
   an equal line can both place it.
6. The shares agree: the books of all Semi and Full runs on the account and ticker, plus and minus what app orders filled today, are not more
   than the account holds, and the sellable shares cover the sells to be sent.

Any check that fails ends the approval as `stopped`. Checks 2 and 4 to 6 also pause the run with the cause `orders`. Check 3 is the platform
pause (section 7). Cash is not checked: lack of it is the broker's answer.

**The batch.** Sells first, then buys from the highest price down, so that missing cash costs the least likely fill. By-hand lines are left
out. For each order:
1. Under the run lock: the run is still active, the approval still `approved`, the type's window still open, and no row has this `plan_ref`.
   Write the row: origin `app`, route `run`, status `sending`, `approval_id`, `sent_at`. Let the lock go.
2. Send.
3. Write the answer. Code and text are cut to their columns here, so that a long text cannot lose an accepted order.

| Answer | Row | Batch |
| --- | --- | --- |
| `accepted` | `open`, with number and date | goes on |
| `refused`, `cash` | `refused` | goes on |
| `refused`, any other | `refused` | stops, pause |
| `unknown` | `unknown` | stops, pause |
| `not-sent` | removed | the same order again a minute later, three tries in all, each from step 1. Then it stops, with the platform pause |

An order whose window has closed is skipped and named in the result. **A row that exists is never sent again**, whatever its state. Every
"stops" ends the approval as `stopped`.

**The read-back rule** is one function, for the batch and for recovery. A line is in order when the read shows it open, part filled or filled,
or when it was refused for lack of cash. Anything else is not: missing, unclear, cancelled, expired, refused for another reason.

**After the batch** the gate reads back after 5 seconds and, while an accepted order is not in the list, after 30 and 60. Every line in order:
the approval is `done`. Else `stopped`, pause.

**The cancel turn.** One write ends an approval that is still `approved` and marks every live app order of the run with a number as
`cancelling`. So a crash after the first cancel leaves rows that `recover()` finishes. Then one cancel for each, with the order's own type and
shares, and a read after 5, 30 and 60 seconds. What is still open then is reported: "Cancel this one at the broker
yourself." The run is paused if it was not. There is no second turn. Never an order of the owner's.

**After a crash.** `recover()` runs at start, per account in its queue, before anything else of the gate. **It never places.**
- It reads the account through the sync. A `sending` row is matched as in section 6; one without a match is `unknown`.
- A `cancelling` row gets its cancel turn again. To cancel twice does no harm.
- An approval that is still `approved`: if every line that the app places has a row and is in order by the read-back rule, it is `done` and
  nobody is disturbed. In every other case, also with no row at all, it is `stopped` and the run is paused: "I was restarted while placing.
  These went out: ... These did not: ... Place the rest yourself, or leave it."
- If the read fails three times, the platform pause applies, and the approval is `stopped`.

**What he is told when it stops:** one message per batch, with the lines that are live, filled, refused, unclear and not sent, the broker's
code and text where there is one, and one sentence on what to look at. It says that the run is paused and where to resume.

**How it is pinned that nobody can use this.** No route, job or button calls `place` or `cancelRun`. `BrokerWiring` exposes neither. Its `start`
runs `recover()`, which finds no rows. No code writes a level other than `manual`. The switch is off. Tests and `scripts/e2e.ts` build the gate
themselves over the fake platform.

### 6. The sync learns about app orders

This merges before the gate.

- **Match before store.** When the account has an unclear row (`sending` or `unknown`), `storeRead` first looks for its candidates: orders of
  the read with the same ticker, side, type, price and shares, and a number no row has. Their time plays no part, and may be missing. The gate
  read and stored the account right before it sent, so an older order of his has a row already. **A candidate is never stored as the
  owner's** while the row is unclear.
  - One: the row takes its number, date and status, also when it shows up hours later.
  - Several: nothing is stored. The run is paused with the cause `orders`, if it was not, and one message lists them: "One of these is mine:
    #20431, #20432. Cancel at the broker what you do not want, then resume." Resume does C11. Without that press the row would stay unclear and
    block the account.
  - None: the row stays unclear.
- **Find by number and fields.** An accepted app row is found in a read by its order number together with equal ticker, side, type, price and
  shares. The date the app wrote is not part of the match: near a change of day the broker's order date can be another one. The first read
  that shows the order writes the broker's date onto the row. From then on `byNumber` finds it.
- `sameOnAdjacentDate`, the same idea for the owner's orders within one day, stays for them.
- `patchOf` leaves `cancelling` in place until the read shows an end.
- `finalityOf` never ends an app order by the clock. `final_at` of an app row is written only when a read shows it filled, cancelled, refused
  or expired. So `final_at` is the proof of the end, and no second field is needed.
- An `unknown` row with no candidate in a good history read after 20:00 of its day ends as `refused` with the code `not-found`. That is the
  broker's word as well: the history is complete by then.
- `syncAccount` does not hand app orders to `takeIn`. They stay untaken, and P2 settles them. Owner orders are handled as today.

Two rows cannot wait for the same order: check 4 of the gate allows one unclear row per account.

### 7. The platform pause

`apps/server/src/wire/broker/need-broker.ts` (new): `needBroker(account, fn)` runs a read or a login that a Semi or Full run depends on. It
tries three times, a minute apart; `login` and `secrets` failures (`ReadFailure`) end it at once. When it gives up it calls `pauseRun` with
the cause `platform` for every active Semi and Full run on all accounts of that platform. One message:

> Meritz does not answer (3 tries until 07:33). Paused: run 12 TQQQ, run 15 SOXL.
> Live at the last good read, 07:30: run 12 SELL limit 12 @ 64.10. These stay live at Meritz. Look there, then press Resume on each run.

- It also covers `not-sent` after its third try. Those tries are the three; they are not tried again in `needBroker`.
- For accounts with a Semi or Full run this message replaces today's "cannot be read" (`afterFailure` in
  `apps/server/src/domain/broker/read-outage.ts`) for the same outage. Accounts with Manual runs only keep today's messages and no pause.
- Nothing is resumed when the broker is back. The message that the account can be read again says "You can resume the runs now".
- The gate is its one user here. P2's settle and P4's asks use it later.

### 8. The "would place" list

`GET /api/runs/:id/broker/would-place` (new, in `apps/server/src/http/routes/run-broker.ts` next to the panel's own route) answers
for a Manual account run and the panel's day: the lines of its port, each with a state, and his orders that match none.

- **Match:** one order to one line, equal in side, type, price and shares, earliest order first. Nearly equal is not equal: a limit one cent
  off shows as "not placed" and below as "yours, not on the list". That is the point of the view.
- **States:** placed by you (with the number), not placed, stays yours (with the reason: a stop, out of range, or a type the app cannot place
  yet).
- The list is read when the page is opened. Nothing is stored, nothing goes to Telegram, no check of cash or shares is made, and no button is
  shown. Those are P4 and P6.
- A mPOP run has no Broker panel, so no list.

### 9. What this piece removes

The four `halt*` columns; the order status `asked` (the route `asked` stays); the four unread fields of `PlatformInfo.orders`;
`ORDER_EXPIRES_AT`, `DAY_OVER` and `SESSION_BEGINS`; and `chained` in its old place.

**Small fix on the way:** an account VR run no longer waits for a screenshot question.

### 10. Checked and dropped

Points from the audits and the narrow draft that need no work here.

| Point | Why not |
| --- | --- |
| A status `missing` and linking an order that shows up late | The run is paused, the row stays `unknown`, and a later sync matches it anyway |
| A rule that finds void days and cancels again and again | A pause plus one cancel turn. He cancels what is left |
| Which running order belongs to a plan that changed at noon | A list never changes under approach A |
| A hook that tells the gate when a list is fixed | No user before P4. P4 calls its own function after the three places that fix a list |
| A "may this order still be placed" question to the strategy | The run's status and the approval answer it |
| Renewing the token at 03:30 | The client renews it when needed |
| Moving `RESERVATION_BACK_DAYS` behind the platform | One reader and no second broker. It moves with P6 if that needs it |
| Comparing account numbers again when he edits an account | Its last check shows it, and the gate refuses on `mismatch`. A forced check at raising is P4's |
| A check of cash before a batch | A refusal for cash is harmless and exact |
| Going on with a list after a restart | C5. A late list is his to judge |
| `end_seen_at` beside `final_at` | `final_at` of an app row already means that a read showed the end |

### 11. Not declared on purpose

P3 needs live prices and a sell that follows a cancel. P6 needs reservations and lines that stand for two weeks. Nothing for them is declared
here, because an unused hook is dead code that guesses. Adding them later changes no existing user: a desk method, a field in
`PlatformInfo` and a port method can each be added as optional, and `PlanLine` and `broker_orders` (which has the kind `reservation` already)
take new values without a new meaning for old ones.

Some things are declared although only the gate uses them: `shares` of the port, `OrderDesk`, `cancelRun`, `needBroker`. The gate has no caller
in production yet, so its tests are their user. That is meant: these are proven before they matter.

**What later pieces add:**
- P2: on a day with two lists it settles the app orders of both; the voided rows are kept for that.
- P2: a final row takes a fee that a later read shows. Today a final row takes only a higher share count (`lateFillOf`).
- P4: `BROKER_PLACING` on in production; the ask. "Resume raises the ask again" there is for a list that was never approved (C4).

## Testing

- **Migration:** old rows keep their values; `plan_ref` is unique and all stored values are null; a run paused for `split` keeps its cause.
- **Meritz desk:** recorded answers for each row of the outcome table; request bodies for both types and the cancel; no retry; masking. The
  changed claim of `packages/brokers/test/meritz-no-post.test.ts`: the token request and the desk's helper are the only POSTs, and no read
  reaches the helper.
- **Platform contract:** one suite that the fake and Meritz (over recorded answers) both pass, so a second broker has a test to pass.
- **A second list:** for each strategy, void and verify: another key, other references, a second approval row, the first one still
  `stopped`. VR keeps both rows. A fill of today, for each strategy: an app order with one filled share, one he booked, one in Pending: no
  new list, also after "No split" on MR at Semi. An order of the voided list that is live, and one that filled after the new list was made:
  the gate sends nothing and pauses, also when the old approval was `done`. A live take-profit of IB's other part, not voided: the gate
  sends. VR at 17:00: a list the app placed is voided, one he placed is not.
- **Ports:** two reads of a fixed day are equal; references are unique over strategies and days; every label has both languages.
- **VR:** the gap case of section 3; a cycle without broker fills gives the same ladder as before the change.
- **Gate:** every row of the answer table; a stop between each pair of steps (N2, N3), also between two cancels; recovery with a cancelled and a
  refused line; the six checks; two runs with an equal line both place
  it; an equal order of his that has filled stops the batch; the cancel turn with a fill that wins the race; no approval leaves `stopped`.
- **Sync:** N4, N5; one candidate without a time; two candidates: paused, told once, Resume takes the earliest; the broker's date differs;
  `not-found` after 20:00.
- **Platform pause:** N6; a login failure at once; a good third try pauses nothing.
- **End to end** (`scripts/e2e.ts`, fake platform): the "would place" list against hand orders; one batch through the gate.

Time in tests is injected, as everywhere. No test reaches a broker.

## Delivery

One plan, one branch, one pull request, after P1a is merged. 18 to 22 tasks. No two parallel tasks edit one file.

| Step | Task | Files it alone edits |
| --- | --- | --- |
| First hand | Migration, with `approval_id` and `voided_at`; `voided_at` and VR's `voided` in P1a's pause transaction; one query for "app orders of today from a voided list, live or filled"; platform and port types; `PlatformInfo.orders` with Meritz's windows; `windowOf`; `pauseRun`; approval, order and VR list repositories; the account queue; the fake's desk and cues | `packages/brokers/src/types.ts`, `packages/brokers/src/registry.ts`, `packages/brokers/src/meritz/info.ts`, `packages/brokers/src/fake/`, `apps/server/src/db/`, `apps/server/src/domain/run-pause.ts`, `apps/server/src/domain/broker/repo-types.ts`, `apps/server/src/wire/broker/account-queue.ts` (new), `apps/server/src/wire/broker/sweeps.ts` |
| A | Meritz: desk, fee, stream | `packages/brokers/src/meritz/` but `info.ts` |
| B | Sync: match, candidates, finality, the broker's day, the outage messages, Resume (C11) | `apps/server/src/domain/broker/order-store.ts`, `sync.ts`, `finality.ts`, `account-read.ts` and `read-outage.ts` beside it, `apps/server/src/wire/broker/read-watch.ts`, `apps/server/src/wire/run-resume.ts` (from P1a), `packages/telegram/src/i18n-broker.ts`, `packages/telegram/src/broker.ts` |
| C | VR: day list, rung charging, port, the confirm that fixes a late list, `sendToday` by level (C1), filled app orders in the fill rule | `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/domain/vr/`, `apps/server/src/pipeline/vr-day.ts`, `vr-day-wait.ts`, `vr-day-notices.ts` and P1a's `vr-send-today.ts` beside it, `apps/server/src/http/routes/vr-pending.ts`, `apps/server/src/domain/broker/port-vr.ts` (new) |
| D | MR and IB: ports, `sendToday` by level (C1), filled app orders in the fill rule | `apps/server/src/domain/broker/port-mr.ts` (new), `apps/server/src/domain/broker/port-ib.ts` (new), `apps/server/src/pipeline/mr-send-today.ts` (from P1a), `apps/server/src/wire/ib-waiting-send.ts` |
| E | The gate (it fills `approval_id`, and check 4 uses the first hand's query), recovery and the platform pause, over the fake | `apps/server/src/wire/broker/gate.ts` (new), `apps/server/src/wire/broker/need-broker.ts` (new), `apps/server/src/pipeline/split-hold-step.ts` (the daily line), a Telegram catalog of its own |
| F | The "would place" list; the cause in lists and run pages; the Settings line, server and web | `apps/server/src/http/routes/run-broker.ts`, `apps/server/src/http/routes/broker-accounts.ts`, `apps/server/src/wire/broker/accounts.ts`, `apps/server/src/wire/broker/accounts-wire.ts`, `apps/server/src/wire/broker/panel.ts`, `apps/web/` |
| Last hand | The switch, wiring, e2e, `AGENTS.md`, indexes | `apps/server/src/wire/deps.ts`, `apps/server/src/wire/broker/wiring.ts`, `apps/server/src/wire/broker/sessions.ts`, `apps/server/src/main.ts`, `apps/server/src/pipeline/wire.ts`, `apps/server/src/http/app.ts`, `scripts/e2e.ts`, `AGENTS.md`, documentation indexes |

- The first hand deletes the old fields of `PlatformInfo.orders` at once; nothing reads them.
- `afterFailure` gets "the platform pause has told him" as an input. B builds that, so E does not touch `read-outage.ts`.
- P1a's `sendToday` for VR calls the function of C that fixes a missing list. It is in VR's own files.
- B is merged before E. F starts on the port types and swaps test ports for real ones at the end.

**Documentation**, each with the task that owns the behaviour:
- New: `docs/agentic_dev/platforms/placing.md` (desk, gate, approvals, switch) and `docs/agentic_dev/platforms/broker-port.md` (ports, the
  would-place list). The names are the builder's.
- Changed in the same folder: `interface-and-registry.md`, `meritz-orders.md` (with the wrong line on the history's fee), `orders-and-fills.md`,
  `tables.md`, `sweeps.md`, `web.md`, `routes.md`. VR's `method.md` (rungs) and `states.md` (day list).
- `docs/agentic_dev/shared/runs-and-locks.md` (the new causes), `docs/agentic_dev/shared/migrations.md`, the folders' design records, and
  `AGENTS.md` for the new tables and `BROKER_PLACING`.

## Left to the builder

- Names marked (new), catalog keys and final texts in both languages, file splits under 300 lines.
- The HTTP shape of the "would place" answer.
- Whether `livePrices`, `markets` and `fills` of `PlatformInfo`, which nothing reads either, go too.

## Risks

| Risk | Answer |
| --- | --- |
| A Meritz code means something else than we think | Unknown codes stop and pause. Known ones come from measurements only |
| An accepted order shows up later than a minute | The run is paused, not healed; the later sync matches the row. How late it can be is not measured |
| A restart in the middle of a batch leaves half a list | He is told which half. A restart is rare, and his press is safer than a guess |
| He placed an equal order on purpose, and the batch stops | The message names his order. He finishes the list himself |
| The unique key on `plan_ref` fails on old rows | All stored values are null; the migration test checks it |

## Left open

| Question | Who | When it matters |
| --- | --- | --- |
| The code for lack of cash, and that it leaves no row | Measurement | P4. Until then such a day pauses the run |
| How late an accepted order can show | Measurement | P4. It may change the 60 seconds |
| `loc` near an early close | Measurement, on the next such day | C8's 60 minutes |
| `moc`, `market`, `moo` | Measurement | P3 and P4. Each adds one window |
