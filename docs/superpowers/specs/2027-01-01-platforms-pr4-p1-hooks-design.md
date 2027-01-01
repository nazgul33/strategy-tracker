# Trading platforms, PR 4 piece 1: hooks for every platform and strategy — Design

Written 2027-01-01 against `main` at `336256a1` (#346). Piece 1 of the six in `docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md` (the
**pieces document**), which quotes the owner's order and the decisions this design stands on. The **old design** is
`docs/superpowers/specs/2026-12-20-trading-platforms-design.md`; "D16" is its decision 16.

Truth order for the builder: code, then agent docs, then "As built today" here. Times are New York. MR, VR and IB are mean reversion, Value
Rebalancing and Infinite Buying. "(new)" marks a name that does not exist yet.

## Intent and why

The app is about to place real orders. Before any run may use that, four things must be there and proven: a broker adapter that can place and
cancel, one way for each strategy to hand over its day's list, one gate that sends a list and never sends an order twice, and a read that
knows the app's own orders from the owner's. Piece 1 builds these. No run can use them yet.

Two parts are useful at once. A split pauses every run on its ticker, by one mechanism instead of two. And an account run shows the list
the app would place next to what the owner placed, so he can judge the app for weeks before he lets it act.

## Goals

- G1. A detected split pauses every active run on the ticker, whatever its strategy and level, with one message. He resumes it.
- G2. Meritz and the fake platform can place and cancel. Each answer falls into one of four kinds.
- G3. Each strategy gives a day's list in one shared form. Each order has a reference that never changes.
- G4. One gate places a list, cancels a run's orders and survives a crash at any point without sending an order twice.
- G5. A sync never takes an app order for the owner's, and never ends one without the broker's word.
- G6. An unreachable broker pauses the Semi and Full runs of its platform.
- G7. The Broker panel of a Manual account run shows "What the app would place today".

## Non-goals

- No way to choose Semi or Full, no ask, no Place button (P4). No booking or settle from the broker (P2). No watched stop or live price (P3).
- No level change, dry-run checks, "Place anyway" or reservations (P6).
- No change to how a Manual account run books: his press in Pending, and IB's assumed fills.

## Anti-goals

Each has a test that fails when it happens.

| | Must not happen | Test |
| --- | --- | --- |
| N1 | Anything but a test makes the app place or cancel an order | A source test: only the gate names the desk; the gate's `place` and `cancelRun` have no caller outside tests; nothing writes `run_brokers.level` |
| N2 | An order is sent twice | The fake drops the answer, or the process "dies", at each step of a batch. After recovery the fake holds at most one order per reference |
| N3 | A sync stores an app order as the owner's | The fake shows an order whose answer was lost; after the sync there is one row, with origin `app` |
| N4 | A clock ends an app order | At 20:10 with no read of its end, the row is not final |
| N5 | A split pause lets a run go on by itself | Record, drop and re-record a split: the run stays paused until he answers or resumes |
| N6 | The split pause books a fill or rewrites an old one | Books before and after the pause are equal |
| N7 | An outage pauses a Manual run | Both levels on one failing account: only the Semi run is paused |
| N8 | The "would place" list is taken for an order that was sent | The panel text says that nothing was sent; no Telegram message carries the list |

## The owner's decisions

Quoted in the pieces document. Those that shape this piece: approach A (one fixed list per run and day); "a split detection pauses all run
with all strategies"; "trade platform unavailability pauses all semi automatic and full automatic runs with all strategies"; the seven working
rules; nothing placed is replaced; an order that went out is final for the day.

## Readings and calls

None of these is the owner's word.

- C1 (*reading*). "All run" includes Manual runs, mPOP runs, and runs that hold no shares.
- C2 (*call*). A split pauses on its day, not when it is announced: a split dated tomorrow pauses tomorrow morning.
- C3 (*call*). His answer to the split question resumes the run in the same press, as IB's answer does today. A run he had paused himself
  stays paused.
- C4 (*call*). A day whose orders a split voided gets no more orders from the app. A Manual run is still planned again after his answer, as
  today, because he places those orders himself.
- C5 (*call*). "Unavailable": a read or login the app needs for a Semi or Full run fails three times, a minute apart. A refused login and
  credentials that do not open count at once. A refused order does not count, nor does an order with an unclear answer: that one pauses only
  its run.
- C6 (*call*). On anything unclear the gate stops, pauses the run and says what to look at. It does not cancel and does not retry.
- C7 (*call*). An error code never seen before means "unknown", not "refused". Meritz can fail after it took an order.
- C8 (*call*). Plain lack of cash is the one refusal that lets a batch go on. Its Meritz code is not measured, so for now it is "unknown" too.
- C9 (*call*). `loc` orders are placed until 20 minutes before the close. Meritz took one at 15:50 and a cancel at 15:40 (issue #344). On an
  early-close day the app keeps 60 minutes, because nothing is measured there.
- C10 (*call*). `moc`, `market`, `moo` and `loo` have no window, so the app never places them. Each is opened by adding its window once it
  is measured.
- C11 (*call*). A Manual or personal order of the same ticker in the same account is fine as long as the account holds the shares the
  automated runs think they hold.

## As built today

Verified at head.

**Status and split holds**
- `strategy_runs.status` holds `active`, `paused` or `closed` for all three strategies. No column says why a run is paused. Only IB has a
  reason: `ib_runs.hold_reason`, whose one value is `split-suspected`.
- **IB** has three behaviours. A suspicion (price jump, or closes that look like a split) pauses the run (`pauseForSplit`, `pauseForJump` in
  `apps/server/src/domain/ib/split-hold.ts`). A pending or expected split only skips the day (`apps/server/src/pipeline/ib-day-skip.ts`). A
  recorded split does not stop the run: the cycle assumes it, and `cancelForSplit` in `apps/server/src/wire/ib-day-cancel.ts` voids the
  day when the plan changed.
- **MR and VR** are never paused by a split. `loadSplitHold` in `apps/server/src/domain/run-split-hold.ts` works out on each read whether a
  recorded or due split has no answer. Every reader must ask it. It does not look at pending splits. Those
  stop a run only because `fetchCloseOutcome` in `apps/server/src/pipeline/close.ts` gives no close. A price jump stops neither strategy.
- The question and its answer are shared by MR and VR: `askSplitHold` (`apps/server/src/wire/split-hold-ask.ts`), `splitView` and
  `answerAuto` (`apps/server/src/domain/run-split-answer.ts`), rows in `run_split_asks` and `run_split_answers`.
- A recorded split that explains an IB suspicion releases the run by itself (`releaseExplainedHold`, `releaseExplainedHolds`,
  `releaseExplainedSiblings`).

**Broker side**
- `PlatformSession` (`packages/brokers/src/types.ts`) only reads. `packages/brokers/test/meritz-no-post.test.ts` pins that the token request is
  the only POST.
- `PlatformInfo.orders` has `types`, `stopOrders`, `reservations` and `cutoffBeforeCloseMin`. No production code reads any of the four;
  only `withOrders` asks whether `orders` is null.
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

## Approaches

**Where the strategy side lives.** *Chosen:* one port object per strategy, `brokerPort` (new), in
`apps/server/src/domain/broker/port-mr.ts`, `port-vr.ts` and `port-ib.ts` (all new), gathered in a map from strategy to port that the gate and
the panel receive. *Dropped:* a shared table into which every strategy writes its orders. It would be a second copy of MR's and IB's lists
that can disagree with the first. *Dropped:* a port in `packages/strategies/`. The engines know nothing of stored rows.

**How a run stops for a split.** *Chosen:* the detection stays as it is, and its result is stored as a pause. *Dropped:* to extend the
computed hold to IB. Every reader must then remember to ask; fourteen files name `loadSplitHold` today.

**How the platform side says what it can place.** *Chosen:* a table of windows by order type; a type without a window cannot be placed.
*Dropped:* a list of placeable types next to a list of cutoffs: two lists that must agree.

**Trouble in the gate.** *Chosen:* stop and pause. *Dropped:* the earlier draft's rules for late orders, repeated cancels and blocks that
wait for each other. They save him a look at the broker's app on a rare day and cost most of that draft's states.

## What the owner sees

**A split.** One message per run, and the run's page shows the same:

> TQQQ split 2 for 1 on 2027-02-10. Run 12 "TQQQ base" is paused.
> Cancel at the broker, if they are still there: BUY LOC 14 @ 61.20, SELL LOC 30 @ 66.00.
> Then answer: how many shares do you hold now? [60 shares] [No split] [Change...]

Which last line he gets:

| Case | He does |
| --- | --- |
| MR and VR, split recorded or due | Answers the question, as today. The answer resumes the run |
| IB, split recorded | Checks the share count, then presses Resume. The cycle already counts the split |
| IB, a price jump | Answers "split" or "no split", as today. The answer resumes the run |
| MR or VR, a price jump on the ticker | Checks the share count, then presses Resume |
| Any, split pending or due but not recorded | Waits for the record, or enters the split or closes the calendar entry, as today. Resume says why it is refused |

Each trading morning a run the app paused gets one line: "Run 12 is paused since 10 Feb: split 2 for 1. Answer on the run page." Lists and the
Dashboard show "Paused: split" instead of "Paused".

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

## The design

### 1. The split pause

**What is stored.** `strategy_runs` gets `pause_cause` (`split`, `platform`, `orders`), `paused_at` and `pause_note_json` (what the message said:
the split, or the orders). A null cause on a paused run means he paused it. `ib_runs.hold_reason` goes. Its rows become cause `split`.

**One way in, one way out.** `apps/server/src/domain/run-pause.ts` (new) holds both.
- `pauseRun(runId, cause, note)` runs under the run lock. On a run that is not active it does nothing. In one transaction it writes the
  status and cause. For the cause `split` it also voids the strategy's day:

| | A split voids the day by |
| --- | --- |
| MR | setting its open `mr_orders` of today to `cancelled` with reason `split`, as `planMrAfterSplitAnswer` does today |
| VR | marking today's day list void (section 4, in PR 2). The cycle is untouched |
| IB | `markCancelledLocked` with its hold row, as `pauseForSplit` does today |

  The causes `platform` and `orders` leave the day's rows alone: those orders may be live and may fill. The gate sends nothing for a paused
  run anyway. IB writes a hold row of the type `owner` for them, whose day rules fit; no new hold type is needed.
- `resumeCheck(run)` answers null or `split-hold`. `split-hold` means one of these: MR or VR has a split question without an answer; an IB
  suspicion is open and no recorded or entered split explains it (`explainsHold`); a split of the ticker dated today or earlier is pending
  or due in the calendar. All four ways to resume ask it: `PATCH /api/mr/runs/:id`, bulk status,
  `setVrStatus` and `setIbStatus`. Bulk resume skips such runs and names them in its answer.
- Any resume clears cause, time and note.

**What detects.** `pauseForSplits(ticker?)` (new) looks at stored rows only, so a run that was missed once is found by the next call. An
active run is paused when one of these holds for its ticker, with a day of today or earlier and after the run was created:
1. a pending row (`price_split_pending`) or a due calendar entry that nothing answers;
2. MR and VR: `loadSplitHold` gives a hold;
3. IB: a recorded split that the run was not yet paused for. The mark is a row in `run_split_asks` for the run and a day within three trading
   days (the `near` rule of `apps/server/src/domain/split-calendar.ts`). A new setting `splitPauseFrom`, the date of the first start with this
   change, keeps old splits of open cycles out, as `splitHoldFrom` does for MR and VR;
4. a price jump found by IB's checks. It pauses the IB run with its evidence, and every other active run on the ticker once for that day,
   with the same mark.

It is called after a split is recorded (in the `onRecorded` chain of `apps/server/src/main.ts`), at the start of every IB pass and of the
07:30 job, when a split-calendar run finds an entry that is due, and where IB's jump check fires today.

**The message** goes out after the lock is let go, one per run, with what to cancel. The question of MR and VR is part of it, so
`askSplitHold` sends one message and not two. A failed send is repeated by the next pass, as for IB's cancel rows today.

**How a run goes on.**
- MR and VR: the answer resumes the run when its cause is `split`. Then `makeAfterSplitAnswer` plans MR's day again or sends VR's ladder
  again, as today. The branch `unchanged` for "no split" goes, because the pause has cancelled the rows. For that answer the message starts
  with "Nothing changed. Place again only what you cancelled."
- A run with no shares still gets its automatic answer (`answerAuto`). It stays paused until he presses Resume. Resume then plans the day by
  the same function as an answer.
- IB: `releaseSplitHold` resumes the run on his answer, as today. After a recorded split he presses Resume, and `afterWrite` sends today's
  orders if the day was never fixed. When a split is recorded or entered that explains a suspicion, the run is no longer released by itself:
  Resume is allowed and ends the hold row. A voided day stays void until the next trading morning, as today.
- Taking an answer back (`takeBackSplit`) pauses the run again.
- Resume on a paused run with cause `platform` or `orders` has no check beyond `resumeCheck`.

**What stays:** `splitGateCheck` (no fill is booked across an open split), the question and its web page
(`apps/server/src/domain/run-split-view.ts`, `apps/server/src/domain/run-split-answer.ts`), closes read through answers, and the plan blocks of
IB as a last guard. The Dashboard still gives no value to a run whose stored shares are older than the split.

**What changes for today's Manual runs:** see Risks, first line. The full list of removed code is in section 10.

### 2. The platform side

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

**Fees** (D17). Meritz sets an order's fee with its fill. Today's list and the detail show it, and so does the history from 20:00 on; today's
list is empty from then. The history read drops it now. `packages/brokers/src/meritz/history.ts` maps `oder_cfee` plus `acpl_oder_cexpn` into
`fee`. A fee
read with or after an order's end is its final one. That is Meritz's rule and goes into its topic file; a field for it waits until a second
broker differs. This helps Manual account runs now:
an evening read fills in a fee that the 16:20 sweep missed.

**The stream.** `packages/brokers/src/meritz/stream.ts` opens a new connection after 45 minutes without a frame. Nothing depends on the stream
being up.

**The fake** (`packages/brokers/src/fake/fake.ts`) gets a desk over its own order list, and cues for a test: refuse with a class, take the order
but lose the answer, lose it before the order is taken, show an accepted order only after n reads, fill a part, refuse a cancel, fail reads for
n calls, and answer like a platform with other windows.

**A second broker.** It declares credentials, windows and its day, and implements `PlatformSession` and, if it can place, `OrderDesk`. The
server holds no platform name outside the registry, the catalogs and the check script. A broker that cannot show an order's end or its fees
after the day cannot offer a desk, because the app would have no way to settle. That is the whole rule.

### 3. The strategy side: the broker port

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
- Pausing and closing are not in the port. A pause goes through `pauseRun`; the gate asks the run's status.

| | List key | `planRef` | Lines |
| --- | --- | --- | --- |
| MR | `mr:<day>` | `mr:<mr_orders.id>` | Rows of the day with status `open` or `filled`. `buy_loc` and `sell_loc` are `loc`; `stop_sell` is by hand (`stop`); `market_sell` is `market`, so by hand until it has a window |
| VR | `vr:<vr_day_lists.id>` | `vr:<vr_day_lists.id>:<rung>` | The stored list, all `limit` |
| IB | `ib:<ib_day_plans.id>`, one list per part | `ib:<ib_day_plans.id>:<index>` | The part's `ordersJson`, in its stored order. A remark `above-range` or `below-range` makes the line by hand |

MR's day can be planned again after a split. The new rows have new ids, so nothing collides, and C4 keeps the app from placing them.
An `mr_orders` row that is corrected by him (shares or price) after an order was sent is not sent again: the reference is used up.

### 4. VR's stored day list

VR is the one strategy without a fixed list, so it gets one.

**Table `vr_day_lists`** (new): `id`, `run_id`, `cycle_id`, `trade_date`, `lines_json`, `fixed_at`, `voided_at` (null, or when a
split voided it). Unique on run and trade date.

**When it is fixed.** In the 07:30 step of an active account run, under the run lock that step already holds. It is written every trading
morning, also in mid-cycle. mPOP runs get none. The step fixes nothing while fills of the run wait in Pending (`fills-waiting`), because the
ladder would offer a filled rung again, and nothing when the run has no open cycle. A list that exists is never rewritten. When the answer to a
split or a late confirm unblocks the run during the day, the list is fixed then, if the day has none.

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

### 5. Shared state

| Table | P1 | Later |
| --- | --- | --- |
| `strategy_runs` | `pause_cause`, `paused_at`, `pause_note_json` | |
| `ib_runs` | drops `hold_reason` | |
| `run_brokers` | drops `halted_reason`, `halted_from`, `halted_at`, `halt_detail_json` | P5: the day a level starts |
| `broker_orders` | `plan_ref` unique (nulls are free); `sent_at`; `end_seen_at`; the status `asked` leaves the enum | P6: fields for reservations, if any |
| `vr_day_lists` | new | P6: standing lists |
| `broker_approvals` | new | P4: `asked`, `skipped`, `expired`, the times of ask and reminder |
| settled days | | P2: how a day was settled, per strategy |

**`broker_approvals`** (new name, to keep it apart from the routing questions that the code calls asks): `id`, `run_id`, `trade_date`,
`list_key`, `status`, `approved_by`, `reason`, `created_at`, `ended_at`. Unique on run and list key. In P1 the states are `approved`, `done`
and `stopped`. A list belongs to one approval for good.

**The broker-day mark** is the approval itself: a day of a run is a broker day when it has a row here. No second mark can then disagree. P2
settles by it. A day at Semi on which he skipped has a row too, from P4 on.

Two migrations: one with the split pause, one with the hooks. Numbers are taken at merge; the next free one is `0062`.

### 6. The gate

`apps/server/src/wire/broker/gate.ts` (new) is the only code that reaches a desk. It has `place(approvalId)`, `cancelRun(runId, cause)` and
`recover()`.

**The switch.** `parseEnv` (`apps/server/src/wire/deps.ts`) reads `BROKER_PLACING`: `on` or `off`, unset is off, anything else stops the
start. When off, sessions are opened without a desk, so there is no object to call. `BrokerSessions` hands out sessions without `desk` in
their type; a second method that only the gate calls gives the desk. Production sets it in its run script; staging, tests and the demo never do.

**The account queue.** `chained` moves out of `makeBrokerSweeps` into `apps/server/src/wire/broker/account-queue.ts` (new). Syncs, batches and
cancels of an account run in it one after another. The order is always queue first, run lock second. No broker call is made under a run lock,
and nobody who holds a run lock waits for the queue.

**Before the first order.** All must hold, else nothing is sent:
1. Placing is on, the run is active and not Manual, the approval is `approved` and of today.
2. The account's last check did not say that the key belongs to another account (`mismatch`).
3. A fresh read of the account's orders and holdings works. It goes through the sync, so unclear rows are matched first.
4. No app order of the account is unclear (`sending` or `unknown`).
5. No live order of the account equals a line to be sent in ticker, side, type, price and shares. That catches an order he typed himself, and a
   list that went out before a database restore.
6. The shares agree: the books of all Semi and Full runs on the account and ticker, plus and minus what app orders filled today, are not more
   than the account holds, and the sellable shares cover the sells to be sent.

Check 1 failing ends the approval as `stopped`. Checks 2 and 4 to 6 pause the run with the cause `orders`. Check 3 is section 8. Cash is
not checked: lack of it is the broker's answer.

**The batch.** Sells first, then buys from the highest price down, so that missing cash costs the least likely fill. By-hand lines are left
out. For each order:
1. Under the run lock: the run is still active, the approval still `approved`, the type's window still open, and no row has this `plan_ref`.
   Write the row: origin `app`, route `run`, status `sending`, `sent_at`. Let the lock go.
2. Send.
3. Write the answer. Code and text are cut to their columns here, so that a long text cannot lose an accepted order.

| Answer | Row | Batch |
| --- | --- | --- |
| `accepted` | `open`, with number and date | goes on |
| `refused`, `cash` | `refused` | goes on |
| `refused`, any other | `refused` | stops, pause |
| `unknown` | `unknown` | stops, pause |
| `not-sent` | removed | stops. One more try a minute later; then section 8 |

An order whose window has closed is skipped and named in the result. **A row that exists is never sent again that day**, whatever its state.

**After the batch** the gate reads back after 5 seconds and, while an accepted order is not in the list, after 30 and 60. All shown: the
approval is `done`. An order that is missing then, or shows as refused for another reason than cash: `stopped`, pause.

**The cancel turn.** For each live app order of the run with a number: stop the approval first, write `cancelling`, send one cancel with the
order's own type and shares, read back after 5, 30 and 60 seconds. What is still open then is reported: "Cancel this one at the broker
yourself." The run is paused if it was not. There is no second turn. Never an order of the owner's.

**After a crash.** `recover()` runs at start, per account in its queue, before anything else of the gate:
- a `sending` row is treated as `unknown`: the sync tries to match it;
- a `cancelling` row gets its cancel turn again. To cancel twice does no harm;
- an approval that is still `approved` with at least one row becomes `stopped`, and the run is paused: "I was restarted while placing. These
  went out: ... These did not: ...". One with no rows is placed if its windows are open. P4's "Place the rest" is where he goes on.

**What he is told when it stops:** one message per batch, with the lines that are live, filled, refused, unclear and not sent, the broker's
code and text where there is one, and one sentence on what to look at. It says that the run is paused and where to resume.

**How P1 pins that nobody can use this.** No route, job or button calls `place` or `cancelRun`. `BrokerWiring` exposes neither. Its `start`
runs `recover()`, which finds no rows. No code writes a level other than `manual`. The switch is off. Tests and `scripts/e2e.ts` build the gate
themselves over the fake platform.

### 7. The sync learns about app orders

This merges before the gate.

- **Match before store.** When the account has a `sending` or `unknown` row, `storeRead` first looks for its order: a new order with the same
  ticker, side, type, price and shares, placed no earlier than a minute before `sent_at`, with a number no row has. If there is one, the
  row takes number, date and status, also when it shows up hours later. With several, the row takes the earliest. Equal orders differ only
  in whose they are, and the gate had checked that no equal one was live before it sent. With none, the row stays unclear.
- `patchOf` leaves `cancelling` in place until the read shows an end.
- `finalityOf` never ends an app order by the clock. It ends when a read shows it filled, cancelled, refused or expired. `end_seen_at` is
  written with it. An `unknown` row that a good history read after 20:00 of its day does not show ends as `refused` with the code
  `not-found`. That is the broker's word as well: the history is complete by then.
- `sameOnAdjacentDate` (the guess for an order whose date moved by a day) never touches an app row: the app knows its date.
- `syncAccount` does not hand app orders to `takeIn`. They stay untaken, and P2 settles them. Owner orders are handled as today.

Two rows cannot wait for the same order: check 4 of the gate allows one unclear row per account.

### 8. The platform pause

`apps/server/src/wire/broker/need-broker.ts` (new): `needBroker(account, fn)` runs a read or a login that a Semi or Full run depends on. It
tries three times, a minute apart; `login` and `secrets` failures (`ReadFailure`) end it at once. When it gives up it calls `pauseRun` with
the cause `platform` for every active Semi and Full run on all accounts of that platform. One message:

> Meritz does not answer (3 tries until 07:33). Paused: run 12 TQQQ, run 15 SOXL.
> Live at the last good read, 07:30: run 12 SELL limit 12 @ 64.10. These stay live at Meritz. Look there, then press Resume on each run.

- It also covers `not-sent` after its second try.
- For accounts with a Semi or Full run this message replaces today's "cannot be read" (`afterFailure` in
  `apps/server/src/domain/broker/read-outage.ts`) for the same outage. Accounts with Manual runs only keep today's messages and no pause.
- Nothing is resumed when the broker is back. The message that the account can be read again says "You can resume the runs now".
- The gate is its one user in P1. P2's settle and P4's asks use it later.

### 9. The "would place" list

`GET /api/runs/:id/broker/would-place` (new, in `apps/server/src/http/routes/run-broker.ts` next to the panel's own route) answers
for a Manual account run and the panel's day: the lines of its port, each with a state, and his orders that match none.

- **Match:** one order to one line, equal in side, type, price and shares, earliest order first. Nearly equal is not equal: a limit one cent
  off shows as "not placed" and below as "yours, not on the list". That is the point of the view.
- **States:** placed by you (with the number), not placed, stays yours (with the reason: a stop, out of range, or a type the app cannot place
  yet).
- The list is read when the page is opened. Nothing is stored, nothing goes to Telegram, no check of cash or shares is made, and no button is
  shown. Those are P4 and P6.
- A mPOP run has no Broker panel, so no list.

### 10. What P1 removes

**With the split pause**

| Goes | File |
| --- | --- |
| `releaseExplainedHold` | `apps/server/src/domain/ib/split-hold.ts` |
| `releaseExplainedHolds` | `apps/server/src/wire/ib-after-split.ts` |
| `releaseExplainedSiblings` | `apps/server/src/domain/ib/split-others.ts` |
| `makeSplitHoldStart`, replaced by `pauseForSplits` | `apps/server/src/pipeline/split-hold-jobs.ts` |
| `splitHoldBadge`, `withSplitHold`: lists read the stored cause | `apps/server/src/domain/run-split-badge.ts` |
| `splitHoldStatusLines`: `/status` reads the stored cause | `apps/server/src/wire/split-hold-status.ts` |
| `holdOf` | `apps/server/src/wire/vr-status.ts` |
| `SplitHeld` and its branch in `decide` | `apps/server/src/pipeline/vr-day.ts` |
| The hold checks in `planRun` and `dueToStep` | `apps/server/src/pipeline/day.ts`, `apps/server/src/pipeline/vr-day-wait.ts` |
| `sendHeldLine`, replaced by one daily line for any paused run | `apps/server/src/pipeline/split-hold-step.ts` |
| `ib_runs.hold_reason` and its readers | `apps/server/src/db/schema-ib.ts` and the IB files that read `holdReason` |

`suspectDays` and `cancelDueDays` (`apps/server/src/wire/ib-due-cancels.ts`) find splits that reached the books after a day was fixed. With the
pause most of that is covered. The builder goes through the cases named in the comment of `suspectDays` and deletes what the pause proves
dead, with a test for each. `cancelForSplit` stays for a split he enters or removes himself.

**With the hooks:** the four `halt*` columns, the status `asked`, the four unread fields of `PlatformInfo.orders`, `ORDER_EXPIRES_AT`,
`DAY_OVER`, `SESSION_BEGINS`, and `chained` in its old place.

### 11. Small fixes for the owner

- Closing a VR or IB run that has orders out sends a message with what to cancel. Today only MR does (`announceClosedRun`).
- Bulk resume no longer resumes a run with an open split question, and names it.
- A paused run that the app paused says so every morning, for every strategy. Today only split holds of MR and VR do.
- An account VR run no longer waits for a screenshot question.
- Real fees arrive for an account run also when the 16:20 sweep failed.

### 12. Checked and dropped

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
| An IB run with a pending split sends orders | It does not today: the day is skipped |
| A check of cash before a batch | A refusal for cash is harmless and exact |

### 13. Not declared on purpose

P3 needs live prices and a sell that follows a cancel. P6 needs reservations and lines that stand for two weeks. Nothing for them is declared
here, because an unused hook is dead code that guesses. Adding them later changes no existing user: a desk method, a field in
`PlatformInfo` and a port method can each be added as optional, and `PlanLine` and `broker_orders` (which has the kind `reservation` already)
take new values without a new meaning for old ones.

## Testing

- **Split pause:** a table test over strategy (3), trigger (recorded, pending, due, jump), level and state of the day (no list, list fixed,
  after the close). Each cell checks status, cause, void day, message, the answer of Resume, and how the run goes on. Plus N5 and N6.
- **Migration:** a run held `split-suspected` before it is paused with cause `split` after it, and its answer still resumes it.
- **Meritz desk:** recorded answers for each row of the outcome table; request bodies for both types and the cancel; no retry; masking. The
  changed claim of `packages/brokers/test/meritz-no-post.test.ts`: the token request and the desk's helper are the only POSTs, and no read
  reaches the helper.
- **Platform contract:** one suite that the fake and Meritz (over recorded answers) both pass, so a second broker has a test to pass.
- **Ports:** two reads of a fixed day are equal; references are unique over strategies and days; every label has both languages.
- **VR:** the gap case of section 4; a cycle without broker fills gives the same ladder as before the change.
- **Gate:** every row of the answer table; a stop between each pair of steps (N2); the six checks; the cancel turn with a fill that wins the
  race; recovery.
- **Sync:** N3, N4; an equal order of his placed before `sent_at`; two candidates, the earliest taken; `not-found` after 20:00.
- **Platform pause:** N7; a login failure at once; a good second try pauses nothing.
- **End to end** (`scripts/e2e.ts`, fake platform): a split pauses three runs and an answer resumes one; the "would place" list against hand
  orders.

Time in tests is injected, as everywhere. No test reaches a broker.

## Delivery

**Two pull requests.** The split pause goes first, alone. It changes what today's Manual runs do, so it deserves its own review and its own
days in production; the hooks change almost nothing he sees. It also edits files that the VR list and the ports build on
(`apps/server/src/pipeline/vr-day.ts`, `apps/server/src/domain/ib/split-hold.ts`).

**PR 1, the split pause**

| Step | Task | Files it owns |
| --- | --- | --- |
| First hand | Migration, `apps/server/src/domain/run-pause.ts`, repository methods, types, test fakes | schema and repository files |
| Parallel | A. Detection and message: `pauseForSplits`, the recorder chain's step, the daily line | `apps/server/src/pipeline/split-hold-*.ts`, `apps/server/src/wire/split-*.ts`, the split catalog of Telegram |
| | B. MR: day, answer, resume, bulk | `apps/server/src/pipeline/day.ts`, MR routes |
| | C. VR: day, answer, resume, close notice | `apps/server/src/pipeline/vr-*.ts`, `apps/server/src/domain/vr/` |
| | D. IB: pause, release, due cancels, close notice | `apps/server/src/domain/ib/`, `apps/server/src/wire/ib-*.ts` |
| | E. Web: the cause in lists, run pages and Dashboard | `apps/web/` with its two catalogs |
| Last hand | Wiring, `scripts/e2e.ts`, indexes, removal check | `apps/server/src/main.ts` |

**PR 2, the hooks**

| Step | Task | Files it owns |
| --- | --- | --- |
| First hand | Migration, platform and port types, approvals and order repositories, the account queue, the fake's desk and cues | `packages/brokers/src/types.ts`, `packages/brokers/src/fake/`, schema and repository files |
| Parallel | A. Meritz: desk, windows, fee, stream | `packages/brokers/src/meritz/` |
| | B. Sync: match, finality, the broker's day | `apps/server/src/domain/broker/` but the ports |
| | C. VR's day list and rung charging, VR port | `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/domain/vr/`, `apps/server/src/pipeline/vr-*.ts` |
| | D. MR and IB ports | `apps/server/src/domain/broker/port-mr.ts`, `port-ib.ts` |
| | E. The gate and the platform pause, over the fake | `apps/server/src/wire/broker/gate.ts`, `need-broker.ts`, their Telegram catalog |
| | F. The "would place" list: route and panel | its route file, `apps/web/src/components/broker/`, the web catalogs |
| Last hand | The switch, wiring, e2e, `AGENTS.md`, indexes | `apps/server/src/wire/broker/wiring.ts`, `apps/server/src/wire/deps.ts` |

B is merged before E. F starts on the port types and swaps test ports for real ones at the end.

**Documentation**, each with the task that owns the behaviour:
- Split pause: `docs/agentic_dev/shared/run-split-holds.md` and its four sister files (`run-split-holds-answer.md`, `run-split-holds-books.md`,
  `run-split-holds-jobs.md`, `run-split-holds-web.md`), `docs/agentic_dev/shared/runs-and-locks.md`, `docs/agentic_dev/shared/split-notice.md`,
  `docs/agentic_dev/shared/dashboard.md`; for IB `split-holds.md`, `split-expected.md`, `split-after.md`, `day-cancel.md` and `states.md` in
  `docs/agentic_dev/strategies/ib/`; `states.md` of MR and VR.
- Hooks: new `docs/agentic_dev/platforms/placing.md` (desk, gate, approvals, switch) and `docs/agentic_dev/platforms/broker-port.md` (ports, the
  would-place list) — names are the builder's; changed `interface-and-registry.md`, `meritz-orders.md`, `orders-and-fills.md`, `tables.md`,
  `sweeps.md`, `web.md` and `routes.md` of the same folder; VR's `method.md` (rungs) and `states.md` (day list).
- `docs/agentic_dev/shared/migrations.md`, the design records of the folders, and `AGENTS.md` for the new tables and `BROKER_PLACING`.

## Left to the builder

- Names marked (new), catalog keys and final texts in both languages, file splits under 300 lines.
- Whether `pauseForSplits` reads all runs of a ticker in one query.
- The HTTP shape of the "would place" answer and of the skipped runs in bulk resume.
- Which cases of `suspectDays` are dead.
- Whether `livePrices`, `markets` and `fills` of `PlatformInfo`, which nothing reads either, go too.

## Risks

| Risk | Answer |
| --- | --- |
| The split pause stops Manual runs that go on today. An IB run with a recorded split, and a run with no shares, now need a press | His decision. The message says what to press, and a line each morning repeats it |
| A false price jump pauses every run on the ticker | Once per day and ticker; Resume for MR and VR, "no split" for IB |
| A calendar entry that is wrong keeps runs paused | As today for orders. The message links to the entry, where he closes it |
| First start with the change: MR and VR runs already held become paused | Wanted. `splitPauseFrom` keeps old splits of IB out |
| A Meritz code means something else than we think | Unknown codes stop and pause. Known ones come from measurements only |
| An accepted order shows up later than a minute | The run is paused, not healed; the later sync matches the row. How late it can be is not measured |
| The unique key on `plan_ref` fails on old rows | All stored values are null; the migration test checks it |

## Left open

| Question | Who | When it matters |
| --- | --- | --- |
| The code for lack of cash, and that it leaves no row | Measurement | P4. Until then such a day pauses the run |
| How late an accepted order can show | Measurement | P4. It may change the 60 seconds |
| `loc` near an early close | Measurement, on the next such day | C9's 60 minutes |
| `moc`, `market`, `moo` | Measurement | P3 and P4. Each adds one window |
| Should a Telegram message carry a Resume button? P1 sends him to the run page | Owner | Can be added at any time |
