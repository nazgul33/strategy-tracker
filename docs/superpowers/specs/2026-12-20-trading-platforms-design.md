# Trading platforms: a platform layer and the Meritz broker — design

Date: 2026-12-20. Branch `docs/trading-platforms-design`, from `main` at `47ea9226`. Owner: the app's single user. Related issues: #182 (Korean platforms and the Korean market, left for later) and #98 (the mPOP-specific screenshot path).

## Intent

Today the owner places every order at the broker by hand. The app plans the orders, and fills come back from mPOP screenshots or are typed in. This project adds **trading platforms**: broker accounts the app can trade through on the owner's behalf. Meritz Securities is the first. Meritz has a REST API (orders, order history, holdings, cash) and a WebSocket feed (order notices, live prices).

A **platform layer** sits between the strategies and the brokers, so a later platform is one adapter plus one registry entry. The layer has two halves:
- an **orders half**, which only API platforms implement;
- a **fills half**, which every fill source goes through: the Meritz feed, mPOP screenshots and typed fills.

That way, one run can mix fill sources, and the same pending review keeps a fill from being booked twice.

## Decisions

Decided with the owner:
1. **Run modes.** Each run (MR, VR or IB) is one of:
   - **manual**: as today;
   - **automated, hands-off**: the app places the orders and books the fills;
   - **automated, approve-first**: the app asks on Telegram, places the orders on a tap, and books the fills.

   The mode is chosen when the run starts.
2. **Accounts.** Broker accounts live in Settings. Each has a nickname. Wherever an account is chosen, a dropdown shows `nickname · platform · ****1234`.
3. **Market.** US stocks only. The Korean market stays in #182, and nothing here may block it.
4. **Cut-loss.** An automated MR run's cut-loss is an **app-side stop**, because Meritz has no stop order for US stocks. The app watches the live Meritz price and sends a market sell when the trigger is touched.
5. **Structure: approach B.**
   - There is one platform interface with an orders half and a fills half.
   - Every fill source writes into the strategies' existing pending rows.
   - A broker fill is booked by itself only when two things hold: the app placed its order, and the fill pairs with nothing already booked or waiting. Anything else waits in Pending for the owner.
   - Every manual correction stays available on automated runs: typing, editing and deleting fills, screenshots, settles and the cycle tools.

Proposed in the conversation and kept here. To confirm at review:

6. **Fixed for the run's life.** The broker, and the choice between manual and automated, never change after the run starts. Moving between hands-off and approve-first is allowed at any time, and so is the rehearsal switch (decision 9).
7. **Shared accounts.** Several runs, manual or automated, may share one account. The fills of an order the app placed go to the run that placed it, matched by the order number Meritz returned. Other fills are routed by decision 15.
8. **Halts.** An unexpected event **halts the run's automation**, not the run.
   - The run keeps planning, and its orders still go out on Telegram as for a manual run.
   - Nothing more is sent to the broker until the owner presses **Resume automation**.
   - The run's status (`active`, `paused`, `closed`) is untouched.
9. **Rehearsal.** Each automated run has a rehearsal switch.
   - The app does everything except the order calls: it reads the real account, runs the guards and asks for approvals.
   - It records the orders it would have sent, and auto-books nothing.
   - The owner places the orders by hand at Meritz. Their fills arrive in Pending as for a manual run on the account (decision 17).
   - A new automated run starts in rehearsal.
   - Rehearsal is not paper trading: it never makes up fills. The run's books are real, built from the owner's own trades, so the account checks stay meaningful. The owner chose this over paper trading and over dropping rehearsal.
10. **Approve-first.** Every change to what is at the broker needs a tap: the first placement, a replacement or a cancellation.
    - An ask is reminded once, 60 minutes later.
    - An unanswered ask expires at the close-order cutoff. That day's orders then are not placed.
    - The app-side stop is approved together with the morning's orders, and fires without another tap.
11. **Real fees.** A broker fill is booked with the fee Meritz reports, not the run's cost rate. Fill and pending tables store fees in whole cents, so the fee is rounded to the cent, half up.
12. **Order types.** How each strategy's orders map onto Meritz's are in the table in "Orders: from plan to broker". Two of them are choices:
    - MR's forced exit is a market-on-open order, as the simulator assumes;
    - VR's buy instruction is a market-on-close order.
13. **Warnings.** A Meritz order warning (`warn_cls_code` `1` or `3`) is never confirmed by the app. The order is not placed, the run halts, and the message has a **Place anyway** button that resends it confirmed. A hold (`2`) is a refusal.
14. **Encryption.** Credentials and tokens are encrypted at rest with AES-256-GCM, under a key from a new environment variable, `BROKER_SECRET_KEY`.
15. **Owner-placed orders.** The owner may also trade by hand in the account, for manual runs or for himself. An order the app did not place is routed by account and ticker to the runs that are not closed and name that account as their broker, in any mode:
    - one such run trades the ticker: the fills go to its Pending tab;
    - several do: Telegram asks which run, one button per run;
    - none does: it is a personal trade, stored but ignored.

Decided with the owner after the first review:

16. **Every run names its broker.** When a run is created, a required **Broker** dropdown picks either **mPOP (screenshots)** or one of the stored accounts. Existing runs read mPOP. Automated modes are offered only when the broker is an account of a platform with an orders half.
17. **Manual runs on an account.** A manual run whose broker is a Meritz account gets its Meritz fills in its Pending tab: the owner places its orders by hand at Meritz, and the fills arrive by themselves. They are never booked without the owner's press. Screenshots and typing still work on it. Rehearsal works the same way, so during rehearsal the owner trades by hand at Meritz.

## Terms

- **Platform**: a broker or fill source the app knows: `meritz` and `mpop`.
- **Account**: one stored set of credentials for an API platform, with a nickname.
- **Run broker**: a run's link to an account (`run_brokers`), with its mode, its rehearsal switch and, for an automated run, its halt state. A run without one is an mPOP run.
- **Wanted orders**: the broker orders a run's current plan calls for today.
- **Broker order**: one order the app placed, or found, at the broker. It is stored with the order number Meritz returned.
- **Execution**: one fill event of a broker order, as Meritz's order-detail read lists it.
- **Final**: a broker order that can change no more: filled, cancelled, refused or expired.
- **Close-order cutoff**: the last time of a trading day a market-on-close or limit-on-close order may be placed or cancelled. It comes from the platform. Meritz's default of 15:30 New York is to be confirmed. On an early-close day it is 30 minutes before the close.
- **Halt**: the state of a run whose automation stopped on an unexpected event.

## What the owner sees

### Settings: Accounts

A new **Accounts** section of the Settings page lists the stored accounts, each with its nickname, platform, `****1234` and the result of its last check. From it the owner can:
- **Add** an account: a nickname, a platform (only platforms with an orders half are offered: Meritz), the account number, and the platform's credential fields.
  - Meritz asks for the app key, the app secret and the `mac_address` value Meritz requires on every call.
  - The fields come from the platform's registry entry, so the form is the same for every platform.
- **Edit** an account. Secret fields are never shown again; they can only be replaced.
- **Remove** an account. This is refused while a run that is not closed uses it.
- **Test connection.** It logs in and reads the account. Then it reports:
  - whether the account number matches;
  - the USD available for orders;
  - the number of holdings;
  - whether Meritz's live US prices are real-time or delayed.

  It never places an order.

Without `BROKER_SECRET_KEY`, the section says accounts cannot be stored and offers no Add.

### Starting a run

The MR, VR and IB create forms each get two new fields:
- **Broker**: a required dropdown listing **mPOP (screenshots)** and every stored account (`Main US · Meritz · ****1234`).
- **Mode**: Manual, Automated – hands-off, or Automated – approve first. The automated choices are offered only for an account whose platform has an orders half; mPOP is always manual.

An automated run also shows a **Rehearsal** box, ticked by default.

For a run on an account, the server resolves the ticker's exchange through the account's platform when the run is created. A ticker it cannot resolve refuses the create, with an error the form shows.

An automated MR run with a cut-loss above 0 gets a warning, not a block, when the account's last check found delayed prices: app-side stops need real-time prices.

### A day of an automated run

**Hands-off.**
1. When a run's plan is ready, the app places its orders. The times are under "When orders are placed".
2. The usual plan message (MR digest, VR cycle and buy messages, IB orders) gains one line naming the account, such as "Placing at Meritz (Main US · ****1234)". A follow-up says "Placed 3 of 3", or what went wrong.
3. Fills arrive over the feed and are booked once their order is final.
4. Each booked order sends one line, for example "Run #12 TQQQ: bought 5 sh @ $60.80, fee $0.03 — booked".

**Approve-first.** The same day, but each placement first sends an ask:

```
Run #12 TQQQ (IB) · Main US · Meritz · ****1234
Place these 4 orders?
  Buy  5 LOC  $60.86  (average-price buy)
  ...
[Place]  [Skip today]
```

The run page shows the same ask with the same two buttons.

**Rehearsal.** The same messages read "Rehearsal: would place …". The run page lists the recorded orders, and nothing reaches Meritz. The owner places the orders himself at Meritz, and their fills wait in Pending.

### A manual run on a Meritz account

The plan messages are as today. The owner places the orders by hand at Meritz. When an order is final, its fills land in the run's Pending tab, routed by decision 15, with one line on Telegram such as "Run #7 SOXL: 1 Meritz fill waits in Pending". The owner presses Confirm checked as he does for screenshot fills.

### When something goes wrong

A halt sends one message and shows a banner on the run page:

> ⛔ Run #12 TQQQ: automation stopped: {reason}. Orders already at Meritz stay. Today's plan goes out as for a manual run. [Resume automation]

Each reason has its own text. The causes are listed under "Halts". Resume first shows what it would place and cancel, and acts only after the owner confirms ("Resume" under "Orders: from plan to broker").

### The run page

The MR, VR and IB run pages of a run on an account share one **Broker** panel. It shows:
- the account and the mode, and whether the account's live connection is up;
- today's broker orders of the run, each with its status (sending, open, partly filled, filled, cancelled, refused, expired, rehearsal) and who placed it (the app or the owner).

For an automated run it also shows:
- the rehearsal switch;
- the halt banner and Resume;
- any open ask;
- **Cancel open orders**, which cancels the orders the app placed for the run and halts its automation.

## Architecture

### The package: `packages/brokers`

A new package holds the platform-neutral types, the registry, the Meritz adapter and a fake platform. It never imports `apps/*`. Network access, the WebSocket constructor and the clock are always injected.

```ts
type PlatformId = 'meritz' | 'mpop'
type OrderType = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'

interface PlatformInfo {
  id: PlatformId
  markets: readonly 'us'[]
  credentials: readonly CredentialField[]   // what Settings asks for: { key, labelKey, secret }
  orders: null | { types: readonly OrderType[]; stopOrders: boolean; cutoffBeforeCloseMin: number }
  fills: readonly ('api' | 'screenshot')[]
  livePrices: boolean
}

interface Platform {
  info: PlatformInfo
  open(account: AccountSecrets, deps: PlatformDeps): PlatformSession   // deps: fetch, WebSocket, now, tokenStore, log
}

interface PlatformSession {
  check(): Promise<AccountCheck>                    // login, account number, cash, holdings count, delayed prices
  cash(): Promise<{ usdOrderable: bigint }>
  holdings(): Promise<Holding[]>                    // ticker, shares, sellable shares
  resolve(ticker: string): Promise<SymbolRef | null>
  place(req: OrderRequest): Promise<PlaceResult>    // accepted {ref} | refused | warning | unreachable | unknown
  cancel(ref: OrderRef): Promise<CancelResult>
  todayOrders(): Promise<OrderState[]>
  executions(ref: OrderRef): Promise<Execution[]>   // one per execution, with its own id
  stream(sub: StreamSubscription, on: StreamHandlers): Stream   // order notices, price ticks (with a delayed flag)
}
```

- **Money.** In the package, every price, cash figure and fee is in bigint myriadths (`@st/core/money`). Meritz takes prices to 4 decimals, which a myriadth matches exactly. The server stores prices in myriadths and fees in whole cents (decision 11).
- **Place results.**
  - `unknown` means the request went out and no answer came back, so the order may or may not exist. Recovery is under "Crash and timeout safety".
  - `warning` carries Meritz's warning code and text.
- **mPOP** is a registry entry with no orders half and `fills: ['screenshot']`. Its screenshot readers stay as they are: MR's `classifyOrderType`, VR's raw order-type text and IB's order price. #98 is where other screenshot layouts would go.
- **The fake platform** (`packages/brokers/src/fake/`) is an in-memory broker for tests and the e2e smoke:
  - it accepts orders and keeps their states;
  - it fills limit-on-close and market-on-close orders at a close the test gives, and limit orders at prices the test gives;
  - it can refuse orders, warn, time out or drop the stream on cue.

  Only test wiring registers it.

### The fills half

The fills half is the one way into the books: every source's fills become pending rows of the run, and the strategy's pending review and press book them. The sources differ only in how they write those rows.

- **Screenshots** keep their intake unchanged:
  - MR: `ingestCapture`, in `apps/server/src/domain/capture-ingest.ts`;
  - VR: `ingestVrCapture`, in `apps/server/src/domain/vr/capture.ts`;
  - IB: `ingestIbCapture`, in `apps/server/src/domain/ib/capture.ts`.

  Their duplicate rules are there because a picture can be sent twice or read differently: drops, correction proposals and possible-duplicate marks.
- **The broker** writes one pending row per order and price (see "The intake"). Its only duplicate check is the execution's identity: the unique `broker_fill_id`. It does not run the screenshot rules, because they would drop or mark real fills. They drop a fill against a rejected row or a typed fill, and mark two prices of one order as twins.

  Where a broker fill overlaps a typed or screenshot entry, the review pairs the two:
  - `same` when price, shares and fee agree;
  - `differs` otherwise, for example a typed fill's cost-rate fee next to Meritz's real fee. Such a row waits for the owner.
- **Typed fills** keep booking directly, as today, since typing is the owner's own decision.

Changes to the stored rows:
- **Pending rows.** `mr_pending_fills`, `vr_pending_fills` and `ib_pending_fills` gain `broker_fill_id`, nullable and unique. `capture_id` becomes nullable on VR and IB; MR's already is. A row has exactly one of the two.
- **Evidence.** A pending row's evidence is its `capture_reads` row or its broker order, read through one function. Today's callers of `captureReadRepo.forPending` move to it:
  - the MR matcher (`apps/server/src/domain/capture-dedup.ts`);
  - the MR press and single confirm (`apps/server/src/domain/confirm-pending.ts`);
  - `apps/server/src/domain/mr-replace.ts`;
  - the VR and IB row edits (`apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/ib/pending.ts`);
  - `GET /api/pending` (`apps/server/src/http/routes/pending.ts`).

  A broker row's evidence fills the same fields from the broker order:
  - order type: the text VR keeps in `order_type`, and the class MR's `classifyOrderType` would give, such as `target` for a limit-on-close sell;
  - order price;
  - ordered shares;
  - order time.
- **Booked fills.** `mr_fills.source`, `vr_fills.source` and `ib_fills.source` gain `broker`. A booked broker fill keeps its `broker_fill_id`, and its order columns are filled from the broker order.

### The server

- **`apps/server/src/db/schema-broker.ts`**: the new tables (below).
- **`apps/server/src/domain/broker/`**:
  - wanted orders per strategy;
  - the reconcile step;
  - the guards;
  - approvals;
  - halts;
  - the broker fill intake and auto-booking;
  - IB's day settle from broker fills.
- **`apps/server/src/wire/broker/`**:
  - the account sessions and the token store;
  - one live connection per account that a run which is not closed names, in any mode;
  - the stop watcher;
  - the Telegram asks, buttons and notices.
- **`apps/server/src/pipeline/`**:
  - the placement steps after each strategy's plan;
  - the close sweeps;
  - the token check.

  They are added to the cron table in `apps/server/src/pipeline/wire.ts`.
- **Routes**:
  - the accounts under `/api/broker/accounts`;
  - a run's broker under `/api/runs/:id/broker`, shared by MR, VR and IB since `strategy_runs.id` is shared.
- **Web**:
  - the Accounts section in `apps/web/src/pages/Settings.tsx`;
  - the broker, mode and rehearsal fields in the three create forms;
  - one shared `BrokerPanel` on the three run pages.
- **Telegram**:
  - a new callback prefix `bk:`, routed in `createBot` (`packages/telegram/src/bot.ts`);
  - the texts in the en/ko catalogs.

## Data model

Shared tables, without a strategy prefix:

| Table | Columns (main) |
| --- | --- |
| `broker_accounts` | `id`; `nickname` (unique); `platform`; `account_last4`; `secrets_enc` (the credential fields, the full account number among them, as one encrypted JSON); `settings_json` (fields that are not secret); `token_enc`; `token_expires_at`; `last_check_json`; `last_check_at`; `created_at`; `updated_at` |
| `run_brokers` | `run_id` (PK, FK `strategy_runs`); `account_id`; `mode` (`manual`, `auto` or `approve`); `rehearsal`; `halted_reason` (null while on; automated runs only); `halted_at`; `halt_detail_json` |
| `broker_symbols` | `platform`; `ticker`; `order_exchange` (Meritz vendor code, such as `0537`); `price_exchange` (such as `OQ`); `resolved_at`. Unique: platform and ticker. |
| `broker_orders` | `id`; `account_id`; `run_id` (null for an owner order not routed to a run); `strategy`; `trade_date` (New York); `plan_ref` (the plan's own identity, below; null for an owner order); `origin` (`app`, `owner`, or `adopted` for an owner order that Resume took over); `side`; `type`; `price` (null for a market type); `shares`; `status` (`asked`, `sending`, `open`, `partly`, `filled`, `cancelling`, `cancelled`, `refused`, `expired`, `unknown`, `rehearsal`); `filled_shares`; `broker_order_no`; `broker_order_date`; `refusal_code`; `refusal_text`; `created_at`; `updated_at`; `final_at` |
| `broker_fills` | `id`; `broker_order_id`; `exec_no` (Meritz `cntg_no`); `shares`; `price`; `fee`; `filled_at`. Unique: order and execution number. |
| `broker_approvals` | `id`; `run_id`; `trade_date`; `changes_json` (the orders to place and to cancel); `status` (`asked`, `approved`, `skipped`, `expired`, `replaced`); `asked_at`; `reminded_at`; `answered_at` |

`plan_ref` names the order in the strategy's plan:
- MR: the `mr_orders.id`.
- VR: cycle id, side and rung index; or `buy` for the buy instruction.
- IB: the sent `ib_day_logs` row id and the order's index in it.

An mPOP run has no `run_brokers` row, and every run that exists today reads as one. `AGENTS.md`'s list of shared tables gains the six tables.

## Orders: from plan to broker

### What each plan wants

| Strategy | Plan order | Meritz order |
| --- | --- | --- |
| MR | `buy_loc`, `sell_loc` | limit on close (`32`) |
| MR | `market_sell` (forced exit) | market on open (`33`), placed in the morning, since the simulator fills it at the open (`apps/server/src/sim/sim.ts`); placed after 09:30 (a late approval, Resume or Place anyway), a market order (`05`) |
| MR | `stop_sell` | not placed; watched by the app-side stop |
| VR | each rung the ladder has left (`remainingRungs`) | day limit (`01`) at the rung price, for the rung's unfilled shares |
| VR | the buy instruction (run with no share) | market on close (`34`) for `floor(target ÷ last close)` shares |
| IB | `loc` | limit on close (`32`) |
| IB | `moc` | market on close (`34`) |
| IB | `limit` (a take-profit of type `normal`) | day limit (`01`) |

- `oder_cond_cls_code` is always sent: `0` for `01` and `05`, `2` for `31` and `33`, `7` for `32` and `34`.
- The exchange comes from `broker_symbols`.
- MR wants today's `open` `mr_orders`.
- VR wants the remaining ladder of the current cycle (`ladderOf`, `apps/server/src/domain/vr/view.ts`), or the buy instruction. It wants nothing when:
  - the run is held for a split, since the ladder would be in the old share basis;
  - the morning step held the books;
  - no close is stored.

  Its orders are day orders, so on such a day the run has none at the broker, and the owner is told why.
- IB wants the orders of the day's newest sent `ib_day_logs` row. That covers resends, replacements of provisional orders and the sends after a settle. Two exceptions:
  - Orders the row marks out of range (`above-range`, `below-range`) are never wanted, since the method does not place them (`ibAssumeDay` reads them as `not-placed`).
  - A blocked IB plan wants nothing new and cancels nothing.

### The reconcile rule

For each automated run and trading day, the broker follows the newest plan:
1. It reads the wanted orders, and the run's broker orders of the day that are not final.
2. It pairs each wanted order with a live one of the same side, type and price whose unfilled shares equal the wanted shares. Pairs are left alone.
3. A live order that pairs with nothing is cancelled. A wanted order that pairs with nothing is placed.

There is no "modify": a change is a cancel and a place.

Reconcile runs under the run lock (`withRunLock`). The calls of one account are serialized and paced under Meritz's limit of 10 calls a second.

Reconcile runs:
- after each plan event: the MR and VR morning (07:30), every IB pass that sends or replaces orders, a resend, and the sends after a settle or a press;
- after an approval tap;
- after Resume;
- after an MR booking that retires legs (`retireLegs`). The broker then cancels them, and the notice says so instead of asking the owner to pull them.

After the close-order cutoff, it neither places nor cancels a close order.

When a run is paused, its open broker orders stay, and the notice says so. Closing a run cancels the open orders the app placed for it, as closing already cancels MR's open orders (`cancelOpenOrders`). The owner's own orders are never cancelled by the app.

### When orders are placed

- **IB:** at the 04:30 pass, provisional plans included, as the owner would place them. Then, at each replacement or resend, through reconcile.
- **MR and VR:** right after the 07:30 morning.

Meritz's window for US orders at those hours has to be confirmed in the read-only phase. If it opens later, the platform's `orderWindow` makes the step wait for it.

### Guards

Before any place call, these are checked in order. The first that fails halts the run and names the check:
1. **Automation is on.** The run is active, its automation is not halted, and the account's session logs in.
2. **Nothing waits.** Every broker order of the run's past days is final, and no fill of the run, from any source, waits in Pending.

   A waiting fill means the books lag the broker. The plan could then buy into a bucket that is already bought, or place a VR rung that has already filled.
3. **Shares are there.** For sells, the account's holdings of the ticker are at least the sum of the shares that the automated runs on that account and ticker hold in their books. Each sell is also at most the run's own shares.
4. **Cash is there.** The cost of all buy orders the account will have open, across every automated run on it, is at most the USD Meritz reports as orderable. Open buy orders hold cash. A market order is costed at the last close plus 10%.
5. **Within the run's means.** No order exceeds the size its plan computed, and the run's buys of the day do not exceed its cash as its books compute it.

Every place and cancel goes through one gate function that runs the guards. Nothing else calls the session's `place` or `cancel`.

### Approve-first

Where hands-off would place or cancel, approve-first writes a `broker_approvals` row with the changes and sends the ask:
- **Place** applies the changes only if the wanted orders still equal the asked ones. Otherwise a new ask replaces the old one, and the old one is marked `replaced`.
- **Skip today** places nothing for the day, and no further ask is sent that day. The plan stays manual for that day, so fills the owner brings in wait in Pending.
- **Reminder:** once, 60 minutes after the ask.
- **Expiry:** at the close-order cutoff. A message says the orders were not placed.

The callbacks:
- `bk:p:<approvalId>`: Place;
- `bk:k:<approvalId>`: Skip today;
- `bk:r:<runId>`: Resume automation, which replies with its preview;
- `bk:rc:<runId>:<token>`: Confirm the previewed Resume;
- `bk:w:<brokerOrderId>`: Place anyway;
- `bk:f:<brokerOrderId>:<runId>`: the run an owner order's fills belong to (decision 15).

### Resume

While a run is halted, the owner may place its orders by hand at Meritz. Those orders are stored with `origin` `owner` and routed by decision 15. Resume must not place them a second time, so it never acts blindly, in either mode:
1. **Adopt.** The owner's live orders on the run's account and ticker that equal a wanted order (same side, type, price and unfilled shares) are adopted: they get the run's id and `origin` `adopted`, and from then on they count as orders the app placed.
2. **Preview.** It lists what it would still place and cancel, and the owner's orders on the ticker it leaves alone. The web shows it as a dialog; Telegram as a reply with a Confirm button.
3. **Confirm.** Confirming clears the halt and runs reconcile. A preview older than 10 minutes, or one whose wanted orders have changed since, is shown again instead.

### Rehearsal

A rehearsal run's gate swaps the session's `place` and `cancel` for a recorder:
- an order is stored with status `rehearsal` and an order number `R-<id>`;
- a cancel marks the order `cancelled`;
- the close sweep marks the rest `expired`.

Reads (cash, holdings, symbols) still go to the real account, so the guards and the connection get exercised. Rehearsal never books a broker fill.

### Crash and timeout safety

Order rows:
- A broker order is written `sending` before its place call.
- An accepted answer sets `open` and the order number.
- A refusal sets `refused`.
- No answer sets `unknown`.

An `unknown` or `sending` row, after a timeout or at start-up, is resolved against `todayOrders`:
- one order of the same ticker, side, type, price and shares that no row claims links to the row;
- none, after two reads a minute apart, marks the row `refused` with the text "not found at the broker";
- more than one halts the run.

A second place for the same plan order is never sent while its row is unresolved.

## Fills: from broker to books

### Order states and executions

The account's live connection subscribes to Meritz's order notices (`ohhts_cntg_exst`). Each notice (accepted, modified, cancelled, filled or refused) updates the `broker_orders` row with its order number. A notice is only a signal. What is stored as truth comes from REST reads:
- **`todayOrders`:** the status and filled shares of every order. It is read after each reconnect, on each close sweep, and to resolve `unknown` rows.
- **`executions`:** Meritz's order-detail read, one row per execution with its execution number. It fills `broker_fills` once an order is final.

The fee is the order's `oder_cfee` from today's orders. It goes on the order's first execution row.

An order the app did not place but that appears in the account's notices or order list is stored with `origin` `owner`. It is routed by decision 15:
- **One run** on the account trades the ticker: the order gets that run's id when it first appears, so the run's Broker panel shows it.
- **Several runs** do: the ask is sent once the order is final with fills. Until the owner answers, the fills wait unrouted.
- **None** does: the order keeps no run.

An app-placed order cancelled by anything other than the gate (the owner, at Meritz) halts its run, because reconcile would otherwise place it again.

### When an order is final

An order is final when one of these holds:
- its filled shares equal its shares;
- Meritz confirms it cancelled or refused;
- for a day order, the session is over. The close sweep marks the unfilled rest `expired` once `todayOrders` shows nothing more can fill.

The intake runs at finality, so a market sell from the app-side stop is taken in as soon as it fills.

### The intake

At finality, the order's executions become pending rows of the run: one per order and price, with the shares summed and the order's fee on the first. Each row links to its first `broker_fills` row. An execution already linked is never written again.

An owner order's fills go to the run it is routed to. They are never auto-booked: they wait for the owner's press, as on a manual run.

### Auto-booking

Right after the intake, the run's day is pressed automatically, through the strategy's own press code:
- MR: `confirmCheckedMr`;
- VR: `confirmCheckedVr`;
- IB: `confirmCheckedIb`.

The press ticks the broker rows that pair `new` (it books them) and the rows that pair `same` (it clears them, as the owner's press would). It does this only when all of these hold:
- the run's automation is on;
- every ticked row comes from an order the app placed or Resume adopted;
- no row of the day pairs `update` or `differs`, or carries a possible-duplicate mark.

Otherwise nothing is pressed. The rows wait in Pending, and the owner is told why, for example "2 Meritz fills of Run #12 wait in Pending: one differs from a typed fill".

A broker row names its MR order directly through `plan_ref`, so the sell attribution steps (`attributeSell`) only confirm what the order already says. The plan checks how far that goes.

### IB days

An automated IB run's day settles from the broker once every app-placed order of the day is final. It takes up to two steps, both the owner's own paths:
1. **Book the day's broker rows.** The auto-press books them. A booked fill that is not a take-profit settles the day by itself (`isSettled`, `apps/server/src/domain/ib/assumed.ts`).
2. **Settle the rest.** When nothing settled the day (no fills, or take-profit fills only), the day is settled as an assumed day with nothing more filled. This uses the press's assumed-day path, with no order ticked.

IB settles the oldest day first: "nothing filled" is refused while an earlier assumed day is open (`earlierUnsettled`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`). A day behind an unsettled older one therefore waits, and guard 2 has already halted the run.

Until then, the assumption reads as today. If a day cannot be resolved (Meritz unreachable through every sweep), the next morning's guard 2 halts the run, and its plan goes out as for a manual run.

### Close sweeps

Each sweep, per account that a run which is not closed names:
1. reads `todayOrders`;
2. marks final orders;
3. reads executions;
4. runs the intake and the auto-press;
5. settles IB days.

They run:
- at 16:20 and 20:10 New York on trading days;
- at start-up;
- before each morning's placement.

## The app-side stop (MR)

- **What is watched.** Each held bucket of an automated MR run with a `stop_sell` planned today. The trigger is the order's `limitPrice`.
- **When.** From 09:30 New York to the close-order cutoff, on the run's account's live connection. It uses the regular-session trade feed `ohhts_exst_cntg`, with the key `<price exchange>@<ticker>`.
- **When it fires.** On the first real-time trade at or below the trigger, it:
  1. marks the stop as firing, at most once a bucket a day;
  2. cancels the bucket's limit-on-close target through the gate, and waits up to 30 seconds for Meritz to confirm the cancel;
  3. places a market sell (`05`) for the bucket's shares;
  4. tells the owner.

  If step 2 fails, it does not sell. The run halts, so shares are never sold twice.
- **Delayed prices.** A trade marked delayed (`dely_yn` `1`) never fires the stop. When the feed for a watched ticker is delayed, or the connection is down for more than 2 minutes during the session, the owner is told once a day that the run's stops are not being watched.
- **After the cutoff.** A touch after the cutoff is reported, not acted on, because the target can no longer be cancelled.
- **Ticks.** Pre-market and after-hours trades are ignored.
- **Booking.** The fired sell books through the normal intake. Its plan order is the bucket's `stop_sell`.

## Halts

Each cause has a message key and a line on the run page:
- an order refused, held (`warn_cls_code` `2`) or warned (`1`, `3`; the message has **Place anyway**);
- login failed, or the token cannot be renewed;
- Meritz unreachable at a placement, after three tries a minute apart;
- a past day's broker orders not final, or a fill waiting in Pending (guard 2);
- shares short at the account (guard 3);
- cash short (guard 4);
- an order beyond the run's means (guard 5);
- a broker order of unknown outcome that matches several orders;
- an app-placed order cancelled outside the app;
- the stop's target cancel not confirmed;
- the owner pressed **Cancel open orders**.

A halt changes no books and cancels nothing at the broker.

## Security

- **Encryption.** Credential fields, the full account number and the token are encrypted with AES-256-GCM (WebCrypto), under `BROKER_SECRET_KEY` (32 bytes, base64). Each value gets a fresh nonce. The key never enters the database.
- **Never exposed.** No route returns a secret: the accounts API answers `hasSecret` flags and `account_last4`. Secrets and tokens are never logged, and error details mask them, as `maskKey` does for the vision key today.
- **Tokens.**
  - One per app key.
  - Stored with its expiry and reused.
  - Renewed when under 24 hours are left; a daily check at 03:30 New York renews it.
  - The app never calls Meritz's revoke, which would end every session of the key.
- **Behind the login.** The accounts and automation routes sit behind the existing session login.
- **No test or script in this project sends an order to Meritz.** The first real order is the owner's own act: turning a run's rehearsal off. A read-only check script (`scripts/broker-check.ts`) logs in with an account and runs `check`, `holdings`, `todayOrders` and one price read. Only the owner runs it, against his own account.

## Meritz facts the adapter must honour

From the meritz-dev MCP:
- **Endpoints.** REST at `https://openapi.imeritz.com:9443`. One WebSocket endpoint at `wss://openapi.imeritz.com:29443/websocket`; the subscribe message's `tr_cd` picks the channel, and the portal's channel paths are not addresses.
- **Token.** `POST /oauth2/token`, form-urlencoded (`grant_type=client_credentials`, `client_id`, `client_secret`, `scope=login`); JSON is refused with `EGW00116`. The response's `expires_in` is about 7 days.
- **Headers.** `authorization: Bearer <token>`, and `mac_address` on every call (`IGW50024` without it). GET sends the query string; POST sends a top-level JSON body.
- **Results.**
  - Account reads page with `rsp_cd` `5762` and `tr_cont_key`, which is sent back exactly as received, trailing spaces included, in the query string. `5766`, `5820` and `5822` mean the read is done or empty.
  - `0001` means an order was accepted, not filled.
  - WebSocket errors arrive as a top-level `rsp_cd`; a subscribe acknowledgement is `00000`. `WSC00110` means the session limit is reached.
- **Orders.**
  - Buy: `POST /trading/v1/overseas/orders/buy`. Sell, modify and cancel are the matching endpoints.
  - Fields: symbol, vendor exchange code (NYSE `0321`, Nasdaq `0537`, AMEX `0066`), `oder_cls_code`, `oder_cond_cls_code`, `odqt` (the shares) and the price (`0` for market types; at most 4 decimals, or `IGW50002`).
  - A cancel takes the order date and the number of the order being cancelled (that of the latest modification, if any) and the original `oder_cls_code`.
- **Two exchange code systems.** Orders take vendor codes (`0537`); prices take exchange codes (`OQ`, `NY`, `AX`). There is no symbol lookup, so `resolve` probes the current-price read (`ovs_market_prices`) across the US exchange codes and caches the result in `broker_symbols`.
- **Reads.**
  - Today's orders: `ovs_orders_today`. It gives the status, filled shares, average fill price, filled amount and the order fee `oder_cfee`.
  - Order detail: `ovs_orders_detail`. One row per execution, keyed by `cntg_no`.
  - Holdings: `ovs_holdings`, with the sellable shares.
  - Orderable cash: `ovs_orders_estimate`.

## Testing

- **`packages/brokers`.**
  - The Meritz request building and response parsing, against recorded response fixtures, with `fetch` and the WebSocket injected.
  - The paging loop.
  - The warning and hold rules.
  - The order code table.
  - The fake platform's behavior.
- **Server unit tests.**
  - The wanted orders per strategy.
  - The reconcile pairing.
  - Each guard and each halt.
  - The approval flow, with its reminder and expiry.
  - The crash and timeout recovery.
  - Finality and the intake grouping.
  - The auto-press decision.
  - The stop watcher, on a fake clock and fake ticks: firing, cancel failure, delayed ticks and the cutoff.
- **DB tests.**
  - The new tables and the migration, with the nullable `capture_id` on VR and IB pending rows.
  - The auto-press through each strategy's real press.
  - IB's day settle from broker fills.
- **E2E smoke.** A new story on the fake platform:
  1. add an account;
  2. start an automated IB run and an automated MR run;
  3. place;
  4. fill at a given close;
  5. sweep;
  6. check the auto-booking and the settled IB day;
  7. check that a typed fill with the same fee pairs `same` with the broker fill, and one with another fee pairs `differs` and waits;
  8. start a manual VR run on the account, place an owner order on the fake broker, and check that its fills wait in the run's Pending and are not booked;
  9. place an owner order on a ticker two runs trade, and check the routing ask.
- **Rehearsal in real life.** The owner runs automated runs in rehearsal against his real account for a few days, trading by hand at Meritz, before turning one live.

## Agent docs

A new folder, `docs/agentic_dev/platforms/`, with an index linked from `docs/agentic_dev/README.md` and from the table in `AGENTS.md`. Its topics:
- the interface and registry;
- accounts and secrets;
- the Meritz adapter;
- orders and reconcile;
- guards and halts;
- approvals and rehearsal;
- fills and auto-booking;
- the app-side stop;
- the web;
- Telegram;
- routes.

`AGENTS.md` changes:
- the repo map gains `packages/brokers/`;
- the shared tables list gains the six new tables;
- the commands gain `BROKER_SECRET_KEY` and the check script.

The capture docs and each strategy's pending and booking docs are updated where the fills half changes them.

## Delivery

Five PRs, each in its own worktree, built by subagents. Each lands only on the owner's word.

| PR | Scope | Needs |
| --- | --- | --- |
| 1. Platforms and accounts | `packages/brokers` (types, registry, Meritz read side, fake platform); `broker_accounts`, `broker_symbols`, encryption, the token store; Settings Accounts with Test connection; the check script. Nothing places an order. | — |
| 2. The fills half | Pending rows with a broker source: `broker_fill_id`, nullable `capture_id` on VR and IB, source `broker` on the fill tables; the evidence reader and its callers; the review and the three presses reading a broker row's evidence. Screenshot behavior unchanged, its tests untouched. | — |
| 3. Run brokers and orders | `run_brokers`, `broker_orders`, `broker_approvals`; the Broker and Mode fields on the three create forms; the Broker panel; wanted orders, reconcile, guards, approvals, Resume, rehearsal, halts, crash recovery; Meritz place and cancel. **Rehearsal only**: the switch cannot be turned off yet. | 1 |
| 4. Fills from the broker | Live connection and reconnects; `broker_fills`; finality, intake and auto-press; IB day settles; close sweeps; owner orders and their routing, so manual runs on an account get their fills. Lets the rehearsal switch be turned off. | 2, 3 |
| 5. The app-side stop | The price subscription, the delayed check and the stop watcher. | 4 |

PRs 1 and 2 can be built in parallel.

## Out of scope

- The Korean market and Korean platforms (#182).
- Platforms other than Meritz and mPOP.
- Currency exchange.
- Meritz reservation orders.
- Changing a run's broker, or switching between manual and automated.
- Meritz screenshots as a fill source.
- Using Meritz for closes or candles in place of Yahoo.
- Simulator changes.

## To confirm against the real account (PR 1 and rehearsal)

- Meritz's order window for US orders at 04:30 and 07:30 New York, and its close-order cutoff.
- Whether a limit order placed before the open can fill in the pre-market session.
- What `mac_address` must hold.
- Whether asking for a token again returns the same token.
- The WebSocket session limit per app key.
- Which orderable USD figure to use (integrated margin or not).
- Whether `ovs_orders_today` pages.
