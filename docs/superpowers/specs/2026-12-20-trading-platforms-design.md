# Trading platforms: a platform layer and the Meritz broker — design

> **Revised 2027-01-01.** PR 4 and PR 5 are replaced by the six pieces of `docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md`, which
> says where each item of this file went. What this file says on provisional plans, replaced orders and reconcile at a resend is stale since #346.

Date: 2026-12-20. Branch `docs/trading-platforms-design`, from `main` at `47ea9226`. Owner: the app's single user. Related issues: #182 (Korean platforms and the Korean market, left for later) and #98 (the mPOP-specific screenshot path).

## Intent

Today the owner places every order at the broker by hand. The app plans the orders, and fills come back from mPOP screenshots or are typed in. This project adds **trading platforms**: broker accounts that the app reads fills from, and, at the owner's choice, places orders through. Meritz Securities is the first. Meritz has a REST API (orders, reservation orders, order history, holdings, cash) and a WebSocket feed (order notices, live prices).

A **platform layer** sits between the strategies and the brokers, so a later platform is one adapter plus one registry entry. The layer has two halves:
- an **orders half**, which only API platforms implement;
- a **fills half**, which every fill source goes through: the Meritz feed, mPOP screenshots and typed fills.

## Decisions

Decided with the owner:
1. **Every run names its broker.** When a run (MR, VR or IB) is created, a required **Broker** dropdown picks either **mPOP (screenshots)** or one of the stored accounts.
   - The broker never changes after the run starts.
   - Every run that exists today reads as an mPOP run.
2. **Automation level.** A run on an account has one of three levels. An mPOP run has no level; it works as today.

   | Level | Who places the orders | Fills |
   | --- | --- | --- |
   | **Manual** | The owner, at Meritz. The app suggests the orders as today, and shows exactly what it would have sent and whether its checks would have passed (the **dry run**). | Arrive from Meritz and wait in Pending for the owner's press |
   | **Semi-automatic** | The app, after the owner's tap on Telegram or the web | Booked by themselves |
   | **Full automatic** | The app | Booked by themselves |

   The create form offers all three levels, with Manual as the default. A run created at Semi or Full needs no preview, since it has no orders yet: it places from its first plan event.
3. **The dry run, not paper trading.** The Manual level never makes up fills. The run's books are real, built from the owner's own trades, so the dry run's account checks stay meaningful. The owner chose this over paper trading and over a separate rehearsal switch.
4. **Changing the level.** The level can change at any time.
   - **Raising** a run from Manual goes through a preview: it adopts matching orders the owner already placed, shows what it will place and cancel, and acts only on the owner's confirm. Nothing is ever placed twice.
   - **Moving between Semi-automatic and Full automatic** takes effect at once.
   - **Lowering** to Manual leaves the app's open orders at Meritz, unless the owner also asks to cancel them.
5. **Halts.** An unexpected event drops the run to Manual, keeping the reason and the level it was at. The run keeps planning, and its orders still go out on Telegram, so the owner can place them by hand. **Resume** raises the run back, through the same preview.

   The run's status (`active`, `paused`, `closed`) is untouched.
6. **Approvals only at Semi-automatic.** At that level every change to what is at the broker needs a tap: the first placement, a replacement or a cancellation. Two exceptions need no tap:
   - the app-side stop, which was approved with the morning's orders;
   - safety cancels (decision 16).
7. **Accounts.** Broker accounts live in Settings. Each has a nickname. Wherever an account is chosen, a dropdown shows `nickname · platform · ****1234`.
8. **Market.** US stocks only. The Korean market stays in #182, and nothing here may block it.
9. **Cut-loss.** At Semi-automatic and Full automatic, an MR run's cut-loss is an **app-side stop**, because Meritz's API has no stop order for US stocks. The app watches the live Meritz price and sends a market sell when the trigger is touched.
   - mPOP is Samsung Securities' app, so the owner's existing mPOP stops are at another broker.
   - A stop the owner sets in Meritz's own app, if it offers one, is invisible to the API until it triggers. The preview of a raise therefore reminds the owner to remove any such stop for the run, since the app-side stop takes over.
10. **Structure: approach B.**
    - One platform interface with an orders half and a fills half.
    - Every fill source writes into the strategies' existing pending rows, so one review keeps a fill from being booked twice.
    - A broker fill is booked by itself only when all of these hold:
      - the run is at Semi or Full;
      - the app placed the order;
      - the fill pairs with nothing already booked or waiting.

      Anything else waits in Pending for the owner.
11. **No screenshots on account runs.** A run on an account takes its fills from the broker: Telegram never offers it as a screenshot target, and its page has no upload. Typing, editing and deleting fills, settles and the cycle tools all stay, as the owner's corrections.
12. **Shared accounts.** Several runs may share one account, and the owner may also trade in it for himself.
    - The fills of an order the app placed go to the run that placed it, matched by the order number Meritz returned.
    - An order the app did not place is routed by account and ticker to the runs that are not closed and name that account:
      - exactly one such run trades the ticker, and it is at Manual: the fills go to that run's Pending tab. At Manual the owner's orders are the run's orders.
      - one such run at Semi or Full, or several runs: Telegram asks which run, with one button per run and a **Personal** button. At Semi or Full an owner order is unusual, so it is never routed without asking.
      - none does: it is a personal trade, stored but ignored.
13. **VR rungs: day limit orders or reservations, by a run option.** (The owner's decision of 2026-12-30. It replaces "VR rungs as reservations, with day limit orders as the fallback", after the real account showed that a reservation's order cannot be linked back to it: see [Measured on the real account](#measured-on-the-real-account-2026-12-28-and-2026-12-29).) Both ways are built, and an option of the VR account run chooses between them:
    - **Day limit orders, the default.** Every morning the app places each rung's unfilled rest as a day limit order. The order's number comes back from the place call, so each fill is tied to its rung exactly.
    - **Reservations.** Each rung is placed once per cycle as a Meritz reservation of type "period, remaining quantity". On every trading day of the cycle, Meritz submits whatever of the rung is still unfilled. The order Meritz makes carries no reference to its reservation, so it is matched to its rung by ticker, side, type, price and shares.
    - **A change of the option applies from the next cycle.** The cycle that is running goes on the way it started.
    - **Semi-automatic with day limit orders asks every morning by default.** The ask has an option that silences it for the remaining days of the cycle: the app then places each morning's rungs without asking until the cycle ends, and the next cycle asks again.
14. **The waiting-fill guard.** An automated run places nothing while a Meritz fill of the run waits in Pending, because that means a real trade is missing from its books. A typed or screenshot entry never blocks.

Proposed in the conversation and kept here. To confirm at review:

15. **Approval timing.** An ask is reminded once, 60 minutes later. An unanswered ask expires at the close-order cutoff, and that day's orders are then not placed.
16. **Safety cancels.** A cancel that only removes an order made wrong by events is made without a tap and is reported. It applies to every open order or reservation the app placed, at whatever level the run is now, a run lowered or halted to Manual included. The events:
    - a split hold;
    - the run closing;
    - the stop's sequence;
    - a bucket emptied.
17. **Real fees.** A broker fill is booked with the fee Meritz reports, not the run's cost rate. Fill and pending tables store fees in whole cents, so the fee is rounded to the cent, half up.
18. **Order types.** How each strategy's orders map onto Meritz's is in the table under "What each plan wants". Two of them are choices:
    - MR's forced exit is a market-on-open order, since the simulator fills it at the day's open (its code calls it limit-on-open);
    - VR's buy instruction is a market-on-close order.
19. **Warnings.** A Meritz order warning (`warn_cls_code` `1` or `3`) is never confirmed by the app. The order is not placed, and the run halts. The message has a **Place anyway** button, which is Resume with that order's warning confirmed: its preview lists the warned order, marked as confirmed, together with the rest of the day's changes. A hold (`2`) is a refusal.
20. **Encryption.** Credentials and tokens are encrypted at rest with AES-256-GCM, under a key from a new environment variable, `BROKER_SECRET_KEY`.
21. **A stop alert at Manual.** Meritz's API holds no stop order, so a Manual MR run with a cut-loss gets a Telegram alert when its trigger is touched: "sell by hand".
22. **IB's questions at Semi and Full.** The automatic press of an IB day handles IB's own questions this way:
    - **The cycle end:** it accepts a cycle end that Meritz's fills make, since the sale did happen. The owner is told: "Run #12 TQQQ: cycle 3 ended with the sale of 40 sh @ $70.10".
    - **`early-loss` and `rebook-later`:** it never accepts these. They arise only from fills booked out of order by hand. The day's rows wait for the owner.
    - **A cycle end refused for `sale-before-close`:** it is pressed again at the 20:10 sweep, after the evening job has stored the close.
23. **Pausing.** Pausing a run cancels the reservations the app placed for it. Today's day orders stay, unless a safety cancel removes them, and the notice says so. A reservation would otherwise keep trading for the rest of the cycle on a run the owner stopped. A VR run on day limit orders (decision 13) has no reservation: it is simply sent no rungs on the mornings it is paused.

## Terms

- **Platform**: a broker or fill source the app knows: `meritz` and `mpop`.
- **Account**: one stored set of credentials for an API platform, with a nickname.
- **Account run**: a run whose broker is an account. Its link (`run_brokers`) holds the level and any halt.
- **Wanted orders**: the broker orders a run's current plan calls for.
- **Broker order**: one order or reservation the app placed, or found, at the broker. It is stored with Meritz's order or reservation number.
- **Reservation**: a Meritz reservation order. Meritz turns it into a daily order on each trading day of its period.
- **Execution**: one fill event of a broker order, as Meritz's order-detail read lists it.
- **Final**: a broker order that can change no more: filled, cancelled, refused or expired. A reservation is final when it is filled, cancelled, or past its end date.
- **Dry run**: the record, for a Manual run, of what the app would have sent and what its checks found.
- **Close-order cutoff**: the last time of a trading day a market-on-close or limit-on-close order may be placed or cancelled. It comes from the platform. Meritz's default of 15:30 New York is to be confirmed. On an early-close day it is 30 minutes before the close.
- **Halt**: a run dropped to Manual by an unexpected event, with its reason kept.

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

The MR, VR and IB create forms each get:
- **Broker**: a required dropdown listing **mPOP (screenshots)** and every stored account (`Main US · Meritz · ****1234`).
- **Automation level**, for an account only: Manual (the default), Semi-automatic, Full automatic.
- On the VR form, for an account only: how the rungs go out, day limit orders (the default) or reservations (decision 13).

For an account run, the server resolves the ticker's exchange through the account's platform when the run is created. A ticker it cannot resolve refuses the create, with an error the form shows.

An MR run with a cut-loss above 0, on an account whose last check found delayed prices, gets a warning (not a block): app-side stops and stop alerts need real-time prices.

### A day at each level

**Manual.**
- The plan messages are as today, and the owner places the orders at Meritz.
- When an order is final, its fills land in the run's Pending tab, with one line on Telegram such as "Run #7 SOXL: 1 Meritz fill waits in Pending". The owner presses Confirm checked.
- The run page's Broker panel lists today's dry run, "Would have sent", next to the orders the owner placed. Each line is marked placed or not placed, and the panel shows the checks that would have failed.

**Semi-automatic.** Each placement first sends an ask:

```
Run #12 TQQQ (IB) · Main US · Meritz · ****1234
Place these 4 orders?
  Buy  5 LOC  $60.86  (average-price buy)
  ...
[Place]  [Skip today]
```

The run page shows the same ask with the same two buttons. After the tap, the day goes as at Full automatic.

**Full automatic.**
1. When a run's plan is ready, the app places its orders. The times are under "When orders are placed".
2. The usual plan message (MR digest, VR cycle and buy messages, IB orders) gains one line naming the account, such as "Placing at Meritz (Main US · ****1234)". A follow-up says "Placed 3 of 3", or what went wrong.
3. Fills arrive over the feed and are booked once their order is final.
4. Each booked order sends one line, for example "Run #12 TQQQ: bought 5 sh @ $60.80, fee $0.03 — booked".

### When something goes wrong

A halt sends one message and shows a banner on the run page:

> ⛔ Run #12 TQQQ: dropped to Manual: {reason}. Orders already at Meritz stay. Today's plan goes out for you to place. [Resume Full automatic]

Each reason has its own text; the causes are listed under "Halts". Resume shows its preview first ("Changing the level").

### The run page

The MR, VR and IB run pages of an account run share one **Broker** panel. It shows:
- the account, the level as a dropdown, and whether the account's live connection is up;
- today's broker orders of the run, each with its status (sending, open, partly filled, filled, cancelled, refused, expired) and who placed it (the app or the owner); a VR run on reservations also lists its cycle's reservations;
- at Manual, the dry run;
- at Semi-automatic, any open ask;
- the halt banner and Resume;
- **Cancel open orders**: cancels the orders the app placed for the run and lowers it to Manual.

The page has no screenshot upload.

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
  orders: null | {
    types: readonly OrderType[]
    stopOrders: boolean
    reservations: boolean                   // period, remaining-quantity reservations
    cutoffBeforeCloseMin: number
  }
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
  reserve(req: ReservationRequest): Promise<PlaceResult>   // req: order, first day, last day, submit time
  cancelReservation(ref: ReservationRef): Promise<CancelResult>
  reservations(from: ISODate, to: ISODate): Promise<ReservationState[]>   // with the filled shares so far
  todayOrders(): Promise<OrderState[]>
  executions(ref: OrderRef): Promise<Execution[]>   // one per execution, with its own id
  stream(sub: StreamSubscription, on: StreamHandlers): Stream   // order notices, price ticks (with a delayed flag)
}
```

- **Money.** In the package, every price, cash figure and fee is in bigint myriadths (`@st/core/money`). Meritz takes prices to 4 decimals, which a myriadth matches exactly. The server stores prices in myriadths and fees in whole cents (decision 17).
- **Place results.**
  - `unknown` means the request went out and no answer came back, so the order may or may not exist. Recovery is under "Crash and timeout safety".
  - `warning` carries Meritz's warning code and text.
- **mPOP** is a registry entry with no orders half and `fills: ['screenshot']`. Its screenshot readers stay as they are: MR's `classifyOrderType`, VR's raw order-type text and IB's order price. #98 is where other screenshot layouts would go.
- **The fake platform** (`packages/brokers/src/fake/`) is an in-memory broker for tests and the e2e smoke:
  - it accepts orders and reservations and keeps their states;
  - it turns reservations into daily orders;
  - it fills limit-on-close and market-on-close orders at a close the test gives, and limit orders at prices the test gives;
  - it can refuse orders, warn, time out or drop the stream on cue.

  Only test wiring registers it.

### The fills half

The fills half is the one way into the books: every source's fills become pending rows of the run, and the strategy's pending review and press book them. The sources differ only in how they write those rows.

- **Screenshots** (mPOP runs only) keep their intake unchanged:
  - MR: `ingestCapture`, in `apps/server/src/domain/capture-ingest.ts`;
  - VR: `ingestVrCapture`, in `apps/server/src/domain/vr/capture.ts`;
  - IB: `ingestIbCapture`, in `apps/server/src/domain/ib/capture.ts`.

  Their duplicate rules are there because a picture can be sent twice or read differently: drops, correction proposals and possible-duplicate marks.
- **The broker** (account runs) writes one pending row per order and price (see "The intake"). Its only duplicate check is the execution's identity: the unique `broker_fill_id`. It does not run the screenshot rules, because they would drop or mark real fills.
- **Typed fills** keep booking directly, as today, since typing is the owner's own decision.

On an account run, a broker row can overlap three kinds of booked fill:
- **A typed fill.** The review pairs the two: `same` when price, shares and fee agree; `differs` otherwise, for example a typed fill's cost-rate fee next to Meritz's real fee. Such a row waits for the owner.
- **A booked broker fill of the same order.** A partly filled order's later rows share its identity, so a waiting broker row is held apart from every booked broker fill and shows as `new`.
- **An IB assumed fill.** It pairs by order price, as today, so the press replaces it (see "IB days").

The review keeps broker rows out of the screenshot rules too, not only the intake: no possible-duplicate mark (VR, IB) and no VR cleared-`same` stamp, since a marked row would be hand only and never auto-pressed. A booked broker fill on a `booked-only` or `differs` line is hand only (`from-broker`), so no review button deletes or replaces it.

Changes to the stored rows:
- **Pending rows.** `mr_pending_fills`, `vr_pending_fills` and `ib_pending_fills` gain `broker_fill_id`, nullable and unique. `capture_id` becomes nullable on VR and IB; MR's already is. A VR or IB row has exactly one of the two. An MR row has at most one, since MR rows with neither already exist.
- **Evidence.** A pending row's evidence is its `capture_reads` row or its broker order, read through one function. Today's callers of `captureReadRepo.forPending` move to it:
  - the MR matcher (`apps/server/src/domain/capture-dedup.ts`);
  - the MR press and single confirm (`apps/server/src/domain/confirm-pending.ts`);
  - `apps/server/src/domain/mr-replace.ts`;
  - the VR and IB row edits (`apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/ib/pending.ts`);
  - `GET /api/pending` (`apps/server/src/http/routes/pending.ts`);
  - the review views and the three presses: `apps/server/src/domain/mr-pending-view.ts`, `apps/server/src/domain/mr-confirm-checked-steps.ts`, `apps/server/src/domain/vr/confirm-checked.ts`, `apps/server/src/domain/vr/pending-support.ts`, `apps/server/src/domain/ib/confirm-checked.ts` and `apps/server/src/domain/ib/pending-list.ts`.

  A broker row's evidence fills the same fields from the broker order:
  - order type: the text VR keeps in `order_type`, and the class MR's `classifyOrderType` would give, such as `target` for a limit-on-close sell;
  - order price;
  - ordered shares;
  - order time.

  VR and IB rows keep their order columns on the row itself, and their presses book from the row, so the intake (PR 3) writes those columns. The evidence changes only MR's booked order columns and IB's market flag.
- **Booked fills.** `mr_fills.source`, `vr_fills.source` and `ib_fills.source` gain `broker`, and the three fill tables gain `broker_fill_id`, nullable and unique. A booked broker fill keeps its `broker_fill_id` on every write path (the press, MR's single confirm and replace in place, VR's replace, IB's rebook move), and its order columns are filled from the broker order.
- **Screenshot routing.** `makeCaptureRouting` (`apps/server/src/wire/capture-route.ts`) leaves account runs out of its candidates.
  - A photo pinned to an account run gets a reply: "Run #12 gets its fills from Meritz."
  - The web's capture route refuses an account run.

### The server

- **`apps/server/src/db/schema-broker.ts`**: the new tables (below).
- **`apps/server/src/domain/broker/`**:
  - wanted orders per strategy;
  - the reconcile step;
  - the gate and its guards;
  - the dry run;
  - approvals;
  - level changes, the preview and halts;
  - the broker fill intake, owner-order routing and auto-booking;
  - IB's day settle from broker fills.
- **`apps/server/src/wire/broker/`**:
  - the account sessions and the token store;
  - one live connection per account that a run which is not closed names;
  - the stop watcher;
  - the Telegram asks, buttons and notices.
- **`apps/server/src/pipeline/`**:
  - the placement steps after each strategy's plan;
  - the close sweeps;
  - the token check.

  They are added to the cron table in `apps/server/src/pipeline/wire.ts`.
- **Routes**:
  - the accounts under `/api/broker/accounts`;
  - a run's broker link, level, preview and orders under `/api/runs/:id/broker`, shared by MR, VR and IB since `strategy_runs.id` is shared.
- **Web**:
  - the Accounts section in `apps/web/src/pages/Settings.tsx`;
  - the Broker and Automation level fields in the three create forms;
  - one shared `BrokerPanel` on the three run pages;
  - no upload on account runs.
- **Telegram**:
  - a new callback prefix `bk:`, routed in `createBot` (`packages/telegram/src/bot.ts`);
  - the texts in the en/ko catalogs.

## Data model

Shared tables, without a strategy prefix:

| Table | Columns (main) |
| --- | --- |
| `broker_accounts` | `id`; `nickname` (unique); `platform`; `account_last4`; `secrets_enc` (the credential fields, the full account number among them, as one encrypted JSON); `settings_json` (fields that are not secret); `token_enc`; `token_expires_at`; `last_check_json`; `last_check_at`; `created_at`; `updated_at` |
| `run_brokers` | `run_id` (PK, FK `strategy_runs`); `account_id`; `level` (`manual`, `semi` or `full`); `halted_reason` (null unless a halt dropped the run); `halted_from` (the level it was at); `halted_at`; `halt_detail_json` |
| `broker_symbols` | `platform`; `ticker`; `order_exchange` (Meritz vendor code, such as `0537`); `price_exchange` (such as `OQ`); `resolved_at`. Unique: platform and ticker. |
| `broker_orders` | `id`; `account_id`; `run_id` (null for an owner order not routed to a run); `kind` (`order` or `reservation`); `parent_id` (the reservation a daily order came from); `strategy`; `trade_date` (New York; a reservation's first day); `plan_ref` (below; null for an owner order); `origin` (`app`, `owner`, or `adopted`, for an owner order a preview took over); `side`; `type`; `price` (null for a market type); `shares`; `status` (`asked`, `sending`, `open`, `partly`, `filled`, `cancelling`, `cancelled`, `refused`, `expired`, `unknown`); `filled_shares`; `broker_order_no` (the reservation number for a reservation); `broker_order_date`; `starts_on` and `ends_on` (reservations); `refusal_code`; `refusal_text`; `created_at`; `updated_at`; `final_at` |
| `broker_fills` | `id`; `broker_order_id`; `exec_no` (Meritz `cntg_no`); `shares`; `price`; `fee`; `filled_at`. Unique: order and execution number. |
| `broker_approvals` | `id`; `run_id`; `trade_date`; `changes_json` (the orders to place and to cancel); `status` (`asked`, `approved`, `skipped`, `expired`, `replaced`); `asked_at`; `reminded_at`; `answered_at` |
| `broker_dry_runs` | `id`; `run_id`; `trade_date`; `requests_json` (the Meritz requests the app would have sent); `checks_json` (each guard's result); `created_at` |

`plan_ref` names the order in the strategy's plan:
- MR: the `mr_orders.id`.
- VR: cycle id, side and rung index; or `buy` for the buy instruction.
- IB: the sent `ib_day_logs` row id and the order's index in it.

An mPOP run has no `run_brokers` row. `AGENTS.md`'s list of shared tables gains the seven tables.

## Orders: from plan to broker

### What each plan wants

| Strategy | Plan order | Meritz order |
| --- | --- | --- |
| MR | `buy_loc`, `sell_loc` | limit on close (`32`) |
| MR | `market_sell` (forced exit) | market on open (`33`), placed in the morning, since the simulator fills it at the open (`apps/server/src/sim/sim.ts`); placed after 09:30 (a late approval or a raise), a market order (`05`) |
| MR | `stop_sell` | not placed; watched by the app-side stop |
| VR | each rung of the cycle's ladder, on day limit orders (the default, decision 13) | day limit (`01`) at the rung price for the rung's unfilled shares, placed every morning |
| VR | each rung, on reservations (the run's option) | a reservation: limit (`rsev_aspr_tpcd` `1`) at the rung price for the rung's unfilled shares, type "period, remaining quantity" (`oder_rsev_cls_code` `2`), submitted at the open (`oder_rsev_hour_clcd` `0`), from the cycle's first trading day to its last |
| VR | the buy instruction (run with no share) | market on close (`34`) for `floor(target ÷ last close)` shares |
| IB | `loc` | limit on close (`32`) |
| IB | `moc` | market on close (`34`) |
| IB | `limit` (a take-profit of type `normal`) | day limit (`01`) |

- `oder_cond_cls_code` is always sent: `0` for `01` and `05`, `2` for `31` and `33`, `7` for `32` and `34`.
- The exchange comes from `broker_symbols`.
- MR wants today's `open` `mr_orders`.
- VR wants the rungs the current cycle has left (`ladderOf`, `apps/server/src/domain/vr/view.ts`), or the buy instruction. How a rung goes out is the run's option (decision 13), read when the cycle opens.
  - On day limit orders, each rung's unfilled rest is placed every morning; nothing of the old cycle is left to cancel, since a day order ends with its day. The bullets below are about a run on reservations.
  - Its reservations are placed when the cycle opens (cycle 1 or a roll), and the old cycle's are cancelled.
  - A reservation placed after the open (a late approval or a raise) starts on the next trading day. That day's rungs go out the same day as day limit orders.
  - A reservation already carries a rung's unfilled rest from day to day, so a rung filled at Meritz is never placed again, even while the books lag. Reconcile pairs a reservation by its rung, not by shares (below).
  - VR wants no ladder while the run is held for a split, since the prices would be in the old share basis; the hold's safety cancel removes the reservations.
  - VR wants no ladder while the roll is held or no close is stored. The old cycle's reservations end with its last day, and the owner is told the run has no ladder at Meritz.
- IB wants the orders of the day's newest sent `ib_day_logs` row. That covers resends, replacements of provisional orders and the sends after a settle. Two exceptions:
  - Orders the row marks out of range (`above-range`, `below-range`) are never wanted, since the method does not place them (`ibAssumeDay` reads them as `not-placed`).
  - A blocked IB plan wants nothing new and cancels nothing.

### The reconcile rule

For each run at Semi or Full, the broker follows the newest plan:
1. It reads the wanted orders, and the run's broker orders and reservations that are not final.
2. It pairs the wanted orders with the live ones, and leaves pairs alone:
   - A **reservation** pairs with the wanted rung of the same cycle, side and rung index (its `plan_ref`) and the same price. Its remaining shares are Meritz's, so a difference in shares never breaks the pair.
   - An **order with a fill today** pairs with any wanted order of the same side, type and price. The books may not have that fill yet, so its shares are never compared.
   - **Any other order** pairs with a wanted order of the same side, type and price whose shares equal its unfilled shares.
3. A live order that pairs with nothing is cancelled. A wanted order that pairs with nothing is placed.

There is no "modify": a change is a cancel and a place.

Reconcile runs under the run lock (`withRunLock`). The calls of one account are serialized and paced under Meritz's limit of 10 calls a second.

Reconcile runs:
- after each plan event: the MR and VR morning (07:30), every IB pass that sends or replaces orders, a resend, and the sends after a settle or a press;
- after an approval tap;
- after a confirmed raise;
- after an MR booking that retires legs (`retireLegs`). The broker then cancels them, and the notice says so instead of asking the owner to pull them.

After the close-order cutoff, it neither places nor cancels a close order.

When a run is paused, its reservations are cancelled and its day orders stay, unless a safety cancel removes them (decision 23). An IB split hold pauses the run, and its safety cancel removes that day's orders. Closing a run cancels the open orders and reservations the app placed for it, as closing already cancels MR's open orders (`cancelOpenOrders`). The owner's own orders are never cancelled by the app.

### When orders are placed

- **IB:** at the 04:30 pass, provisional plans included, as the owner would place them. Then, at each replacement or resend, through reconcile.
- **MR:** right after the 07:30 morning.
- **VR:**
  - on day limit orders (the default), the rungs every morning, in the 07:30 morning;
  - on reservations, the reservations when the cycle opens, in the 07:30 morning, before the open;
  - the buy instruction every morning a run holds no share.

Meritz's window at those hours is measured (2026-12-29, below): limit and limit-on-close orders are accepted from 04:00 New York, so IB's 04:30 orders and the 07:30 orders go out as real orders, and no same-day reservation is needed.

### The gate and its guards

Every place, reserve and cancel goes through one gate function. Nothing else calls the session's order methods. Before any place or reserve, the gate checks these in order; the first that fails halts the run and names the check:
1. **The level allows it.** The run is active, at Semi or Full, and the account's session logs in.
2. **Nothing waits.** Every day order and every reservation's daily order of the run's past days is final, and no Meritz fill of the run waits in Pending (decision 14). A reservation itself stays live through its period and does not count.
3. **Shares are there.** For sells, the account's holdings of the ticker are at least the sum of the shares that the runs at Semi or Full on that account and ticker hold in their books. Each sell is also at most the run's own shares.
4. **Cash is there.** Two checks, costing a market order at the last close plus 10%:
   - **Orders:** the cost of the buy orders about to be placed is at most the USD Meritz reports as orderable. That figure already holds back the cash of orders open at Meritz, which is to be confirmed.
   - **Reservations:** a reservation holds no cash until Meritz submits its daily order. So when reserving, the cost of every live buy reservation the app holds on the account, plus the new ones, is at most the orderable USD.

   A daily order that Meritz refuses later for lack of cash is a refusal, and halts the run.
5. **Within the run's means.** No order exceeds the size its plan computed, and the run's buys do not exceed its cash as its books compute it.

### The dry run (Manual)

At each plan event of a Manual account run, the app computes the run's whole set of wanted orders: for VR, every rung the cycle has left, as day limit orders or as reservations by the run's option. It runs guards 2 to 5 with real reads (cash, holdings), without calling any order method. It stores the result in `broker_dry_runs`: the exact requests the set would take, and each check's result.

The Broker panel shows the newest dry run of the day. Each line is marked **placed** when a live owner order or owner reservation on the account and ticker has the same side, type, price and unfilled shares. The kind is not compared: the owner may cover a rung with a day order. A raise's preview, by contrast, lists only what is not yet covered.

### Approvals (Semi-automatic)

Where Full automatic would place or cancel, Semi-automatic writes a `broker_approvals` row with the changes and sends the ask:
- **Place** applies the changes only if the wanted orders still equal the asked ones. Otherwise a new ask replaces the old one, and the old one is marked `replaced`.
- **Skip today** places nothing for the day, and no further ask is sent that day. The day's fills the owner places by hand arrive as owner orders.
- **Reminder:** once, 60 minutes after the ask.
- **Expiry:** at the close-order cutoff. A message says the orders were not placed.
- **A VR run on day limit orders** is asked every morning, and its ask has one more choice: place, and do not ask again in this cycle (decision 13). From the next morning to the cycle's last, its rungs are then placed without an ask, as at Full; the next cycle asks again.

The callbacks:
- `bk:p:<approvalId>`: Place;
- `bk:k:<approvalId>`: Skip today;
- `bk:r:<runId>`: Resume, which replies with its preview;
- `bk:rc:<runId>:<token>`: Confirm the previewed raise;
- `bk:w:<brokerOrderId>`: Place anyway, which replies with Resume's preview;
- `bk:f:<brokerOrderId>:<runId>`, or `bk:f:<brokerOrderId>:0` for Personal: where an owner order's fills belong (decision 12).

### Changing the level

The level dropdown on the Broker panel, and Resume, both go through these rules:
- **Raising from Manual** (a change or Resume) never acts blindly:
  1. **Adopt.** The owner's live orders on the run's account and ticker that equal a wanted order (same kind, side, type, price and unfilled shares) are adopted: they get the run's id and `origin` `adopted`, and from then on they count as orders the app placed.
  2. **Preview.** It lists:
     - what it would still place and cancel;
     - the owner's orders on the ticker that it leaves alone;
     - for an MR run with a cut-loss, the reminder to remove any stop the owner set in Meritz's own app.

     The web shows it as a dialog; Telegram as a reply with a Confirm button.
  3. **Confirm.** Confirming sets the level, clears any halt, and runs reconcile. At Semi, the confirm counts as the tap for the previewed changes. A preview older than 10 minutes, or one whose wanted orders have changed since, is shown again instead.
- **Between Semi and Full**, the change takes effect at once. An open ask is withdrawn, and at Full reconcile places it without asking.
- **Lowering to Manual** keeps the app's open orders and reservations at Meritz, unless the owner ticks "also cancel the app's open orders". The run's later fills of those orders wait in Pending.

### Crash and timeout safety

Order rows:
- A broker order is written `sending` before its place or reserve call.
- An accepted answer sets `open` and the number. For a reservation, that is the reservation number from code `5620`; sending the same reservation again would book it twice.
- A refusal sets `refused`.
- No answer sets `unknown`.

An `unknown` or `sending` row, after a timeout or at start-up, is resolved against `todayOrders`, or against `reservations` for a reservation:
- one order of the same ticker, side, type, price and shares that no row claims links to the row;
- none, after two reads a minute apart, marks the row `refused` with the text "not found at the broker";
- more than one halts the run.

A second place for the same plan order is never sent while its row is unresolved.

## Fills: from broker to books

### Order states and executions

The account's live connection subscribes to Meritz's order notices (`ohhts_cntg_exst`). Each notice (accepted, modified, cancelled, filled or refused) updates the `broker_orders` row with its order number. A notice is only a signal. What is stored as truth comes from REST reads:
- **`todayOrders`:** the status and filled shares of every order. It is read after each reconnect, on each close sweep, and to resolve `unknown` rows.
- **`executions`:** Meritz's order-detail read, one row per execution with its execution number. It fills `broker_fills` once an order is final.
- **`reservations`:** each reservation's filled shares so far, and whether it is cancelled. It is read on each close sweep and before VR's reconcile.

The fee is the order's `oder_cfee` from today's orders. It goes on the order's first execution row.

**A reservation's daily order** is stored as an order row whose `parent_id` is the reservation. It is linked by account, ticker, side, type and price on the day, and that link is unique within a run, since a VR cycle's rungs have distinct prices. A daily order that matches the reservations of two runs halts both.

**An order the app did not place** but that appears in the account's notices or order list is stored with `origin` `owner`. So is a reservation the owner made in the Meritz app; the account's reservations are read on each sweep. Their daily orders are owner orders too. An owner order is routed by decision 12, by the level each run has when the order first appears:
- **One run at Manual** trades the ticker: the order gets that run's id at once, so the run's Broker panel shows it.
- **Otherwise**, if any run trades the ticker: the ask (runs and Personal) is sent once the order is final with fills. Until the owner answers, the fills wait unrouted. An answered Personal keeps no run.
- **No run** trades the ticker: the order keeps no run.

An app-placed order cancelled by anything other than the gate (the owner, at Meritz) halts its run, because reconcile would otherwise place it again.

### When an order is final

An order is final when one of these holds:
- its filled shares equal its shares;
- Meritz confirms it cancelled or refused;
- for a day order, the session is over. The close sweep marks the unfilled rest `expired` once `todayOrders` shows nothing more can fill.

The intake runs at finality, so a market sell from the app-side stop is taken in as soon as it fills.

### The intake

At finality, the order's executions become pending rows of the run: one per order and price, with the shares summed and the order's fee on the first. Each row links to its first `broker_fills` row. An execution already linked is never written again.

### Auto-booking

Right after the intake, the run's day is pressed automatically, through the strategy's own press code:
- MR: `confirmCheckedMr`;
- VR: `confirmCheckedVr`;
- IB: `confirmCheckedIb`.

The press ticks the broker rows that pair `new` (it books them) and the rows that pair `same` (it clears them, as the owner's press would). It does this only when all of these hold:
- the run is at Semi or Full;
- every ticked row comes from an order the app placed or a preview adopted, or from a daily order of such a reservation;
- no row of the day pairs `update` or `differs`.

Otherwise nothing is pressed. The rows wait in Pending, and the owner is told why, for example "2 Meritz fills of Run #12 wait in Pending: one differs from a typed fill".

A broker row names its MR order directly through `plan_ref`, so the sell attribution steps (`attributeSell`) only confirm what the order already says. The plan checks how far that goes.

### IB days

An IB run has its day settled from the broker only when all of these hold:
- it is at Semi or Full;
- the app placed, or a preview adopted, every wanted order of the day's newest sent row;
- each of those orders is final.

A day it did not wholly place (Skip today, an expired ask, a halt) is left to the owner, as on a Manual run: the owner's own orders may be part of it. The settle takes up to two steps, both the owner's own paths, with IB's questions handled by decision 22:
1. **Book the day's broker rows.** The auto-press books them. A booked fill that is not a take-profit settles the day by itself (`isSettled`, `apps/server/src/domain/ib/assumed.ts`).
2. **Settle the rest.** When nothing settled the day (no fills, or take-profit fills only), the day is settled as an assumed day with nothing more filled. This uses the press's assumed-day path, with no order ticked.

IB settles the oldest day first: "nothing filled" is refused while an earlier assumed day is open (`earlierUnsettled`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`). A day behind an unsettled older one therefore waits, and guard 2 has already halted the run.

Until then, the assumption reads as today. If a day cannot be resolved (Meritz unreachable through every sweep), the next morning's guard 2 halts the run, and its plan goes out for the owner to place.

### Close sweeps

Each sweep, per account that a run which is not closed names:
1. reads `todayOrders` and the reservations;
2. marks final orders;
3. reads executions;
4. runs the intake and the auto-press;
5. settles IB days.

They run:
- at 16:20 and 20:10 New York on trading days. The 20:10 sweep comes after the evening job has stored the day's close, so a cycle end that IB held for the close goes through there;
- at start-up;
- before each morning's placement.

## The app-side stop (MR)

- **What is watched.** Each held bucket of an MR account run with a `stop_sell` planned today. The trigger is the order's `limitPrice`.
- **When.** From 09:30 New York to the close-order cutoff, on the run's account's live connection. It uses the regular-session trade feed `ohhts_exst_cntg`, with the key `<price exchange>@<ticker>`.
- **At Semi or Full, on a day the app placed the run's orders.** On the first real-time trade at or below the trigger, it:
  1. marks the stop as firing, at most once a bucket a day;
  2. cancels the bucket's limit-on-close target through the gate, and waits up to 30 seconds for Meritz to confirm the cancel;
  3. places a market sell (`05`) for the bucket's shares;
  4. tells the owner.

  If step 2 fails, it does not sell. The run halts, so shares are never sold twice.
- **At Manual, and on a day the app did not place (Skip today, an expired ask, a halt).** It only alerts, once a bucket a day: "Run #3 SOXL: bucket 2's stop $41.20 was touched: sell by hand" (decision 21).
- **Delayed prices.** A trade marked delayed (`dely_yn` `1`) never fires the stop or the alert. When the feed for a watched ticker is delayed, or the connection is down for more than 2 minutes during the session, the owner is told once a day that the run's stops are not being watched.
- **After the cutoff.** A touch after the cutoff is reported, not acted on, because the target can no longer be cancelled.
- **Ticks.** Pre-market and after-hours trades are ignored.
- **Booking.** The fired sell books through the normal intake. Its plan order is the bucket's `stop_sell`.

## Halts

A halt drops the run to Manual and keeps the cause. Each cause has a message key and a line on the run page:
- an order refused, held (`warn_cls_code` `2`) or warned (`1`, `3`; the message has **Place anyway**);
- login failed, or the token cannot be renewed;
- Meritz unreachable at a placement, after three tries a minute apart;
- a past day's broker orders not final, or a Meritz fill waiting in Pending (guard 2);
- shares short at the account (guard 3);
- cash short (guard 4);
- an order beyond the run's means (guard 5);
- a broker order of unknown outcome that matches several orders;
- a reservation's daily order that matches two runs;
- an app-placed order cancelled outside the app;
- the stop's target cancel not confirmed.

A halt changes no books and cancels nothing at the broker.

## Security

- **Encryption.** Credential fields, the full account number and the token are encrypted with AES-256-GCM (WebCrypto), under `BROKER_SECRET_KEY` (32 bytes, base64). Each value gets a fresh nonce. The key never enters the database.
- **Never exposed.** No route returns a secret: the accounts API answers `hasSecret` flags and `account_last4`. Secrets and tokens are never logged, and error details mask them, as `maskKey` does for the vision key today.
- **Tokens.**
  - One per app key.
  - Stored with its expiry and reused.
  - Renewed when under 24 hours are left; a daily check at 03:30 New York renews it.
  - The app never calls Meritz's revoke, which would end every session of the key.
- **Behind the login.** The accounts and run broker routes sit behind the existing session login.
- **No test or script in this project sends an order to Meritz.** The first real order is the owner's own act: choosing Semi or Full, when creating a run or by raising one. A read-only check script (`scripts/broker-check.ts`) logs in with an account and runs `check`, `holdings`, `todayOrders`, `reservations` and one price read. Only the owner runs it, against his own account.

## Meritz facts the adapter must honour

From the meritz-dev MCP:
- **Endpoints.** REST at `https://openapi.imeritz.com:9443`. One WebSocket endpoint at `wss://openapi.imeritz.com:29443/websocket`; the subscribe message's `tr_cd` picks the channel, and the portal's channel paths are not addresses.
- **Token.** `POST /oauth2/token`, form-urlencoded (`grant_type=client_credentials`, `client_id`, `client_secret`, `scope=login`); JSON is refused with `EGW00116`. The response's `expires_in` is about 7 days.
- **Headers.** `authorization: Bearer <token>`, and `mac_address` on every call (`IGW50024` without it). GET sends the query string; POST sends a top-level JSON body.
- **Results.**
  - Account reads page with `rsp_cd` `5762` and `tr_cont_key`, which is sent back exactly as received, trailing spaces included, in the query string. `5766`, `5820` and `5822` mean the read is done or empty.
  - `0001` means an order was accepted, not filled. `5620` means a reservation was accepted.
  - WebSocket errors arrive as a top-level `rsp_cd`; a subscribe acknowledgement is `00000`. `WSC00110` means the session limit is reached.
- **Orders.**
  - Buy: `POST /trading/v1/overseas/orders/buy`. Sell, modify and cancel are the matching endpoints.
  - Fields: symbol, vendor exchange code (NYSE `0321`, Nasdaq `0537`, AMEX `0066`), `oder_cls_code`, `oder_cond_cls_code`, `odqt` (the shares) and the price (`0` for market types; at most 4 decimals, or `IGW50002`).
  - A cancel takes the order date and the number of the order being cancelled (that of the latest modification, if any) and the original `oder_cls_code`.
- **Reservations.**
  - Buy: `POST /trading/v1/overseas/reserved-orders/buy`; sell and cancel are the matching endpoints. The list is `GET /trading/v1/overseas/reserved-orders`.
  - The order type is `rsev_aspr_tpcd`: `1` limit, `2` market, `4` LOO, `5` LOC, `6` MOO, `7` MOC.
  - The kind is `oder_rsev_cls_code`: `1` normal (today), `2` period, remaining quantity, `3` period, `4` a given day.
  - The submit time is `oder_rsev_hour_clcd`: `0` at the open, `1` 10 minutes before the close, `2` 30 minutes before, `3` 30 minutes after the open.
  - The first and last days (`oder_sta_date`, `oder_fin_date`) are always sent. A reservation sent without them is accepted but cannot be cancelled. For US stocks the first day may be today.
  - A cancel takes the reservation's date and number (`oder_rsev_mst_date`, `oder_rsev_mst_no`). The list gives the filled shares so far (`acml_cntg_qty`) and whether a reservation can be cancelled (`cncl_able_yn`).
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
  - The order and reservation code tables.
  - The fake platform's behavior.
- **Server unit tests.**
  - The wanted orders per strategy, VR's rungs as day limit orders and as reservations among them, and an option changed in a cycle taking effect at the next.
  - The reconcile pairing.
  - Each guard and each halt.
  - The dry run.
  - The approval flow, with its reminder and expiry.
  - The level changes: adoption, the preview and its staleness, lowering with and without the cancel.
  - The crash and timeout recovery.
  - Finality, the intake grouping and owner-order routing.
  - The auto-press decision, with IB's questions: a cycle end accepted, `early-loss` and `rebook-later` left, `sale-before-close` retried at 20:10.
  - A day the app did not wholly place: no IB settle, and only the stop alert.
  - Safety cancels on a run lowered to Manual, and pausing a VR run with reservations.
  - The reconcile pairing of a reservation, and of an order with a fill today.
  - The screenshot routing leaving account runs out.
  - The stop watcher, on a fake clock and fake ticks: firing, the Manual alert, cancel failure, delayed ticks and the cutoff.
- **DB tests.**
  - The new tables and the migration, with the nullable `capture_id` on VR and IB pending rows.
  - The auto-press through each strategy's real press.
  - IB's day settle from broker fills.
- **E2E smoke.** New stories on the fake platform:
  1. add an account;
  2. start a Manual VR run on it, place an owner order on the fake broker, and check that its fills wait in Pending, are not booked, and that the dry run marks the line placed;
  3. place an owner order on a ticker two runs trade, and check the routing ask;
  4. raise an IB run and an MR run to Full: place, fill at a given close, sweep, and check the auto-booking and the settled IB day;
  5. check that a typed fill with the same fee pairs `same` with the broker fill, and one with another fee pairs `differs` and waits;
  6. open a VR cycle at Full on day limit orders and check that its rungs go out every morning and that a fill reaches its rung; then one on reservations, and check that its rungs go out as reservations and that a daily order's fill reaches its rung.
- **In real life.** The owner keeps a run at Manual for a few days, comparing the dry run with his own orders, before raising it.

## Agent docs

A new folder, `docs/agentic_dev/platforms/`, with an index linked from `docs/agentic_dev/README.md` and from the table in `AGENTS.md`. Its topics:
- the interface and registry;
- accounts and secrets;
- the Meritz adapter;
- account runs and levels;
- orders, reservations and reconcile;
- the gate, guards and halts;
- the dry run and approvals;
- fills, routing and auto-booking;
- the app-side stop;
- the web;
- Telegram;
- routes.

`AGENTS.md` changes:
- the repo map gains `packages/brokers/`;
- the shared tables list gains the seven new tables;
- the commands gain `BROKER_SECRET_KEY` and the check script.

The capture docs, and each strategy's pending and booking docs, are updated where the fills half and the screenshot routing change them.

## Delivery

Five PRs, each in its own worktree, built by subagents. Each lands only on the owner's word.

| PR | Scope | Needs |
| --- | --- | --- |
| 1. Platforms and accounts | `packages/brokers` (types, registry, Meritz read side, fake platform); `broker_accounts`, `broker_symbols`, encryption, the token store; Settings Accounts with Test connection; the check script. Nothing places an order. | — |
| 2. The fills half | Pending rows with a broker source: `broker_fill_id`, nullable `capture_id` on VR and IB, source `broker` on the fill tables; the evidence reader and its callers; the review and the three presses reading a broker row's evidence. Screenshot behavior unchanged, its tests untouched. | — |
| 3. Account runs at Manual | `run_brokers` (Manual only); the Broker field on the three create forms; the live connection and reconnects; `broker_orders` and `broker_fills` for owner orders and owner reservations; finality, intake into Pending and routing, with the Personal answer; close sweeps; screenshots off for account runs; the Broker panel's order list. This alone replaces screenshots for Meritz runs. | 1, 2 |
| 4. Automation | Wanted orders per strategy, VR's rungs both as day limit orders and as reservations (decision 13); the dry run; Semi and Full, at creation and by a raise; reconcile, the gate and guards; approvals; level changes, previews, Place anyway and halts; safety cancels and pausing; crash recovery; Meritz place, cancel and reservations; auto-press with IB's questions; IB day settles. The first PR that can send a real order. The plan may split it in two. | 3 |
| 5. The app-side stop | The price subscription, the delayed check, the stop watcher and the Manual alert. | 4 |

**PR 4 and PR 5 are replaced** by the six pieces of `docs/superpowers/specs/2027-01-01-platforms-pr4-pieces.md`. Each piece has its own design; the
first piece has two: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` and
`docs/superpowers/specs/2027-01-01-platforms-pr4-p1b-hooks-design.md`.

PRs 1 and 2 can be built in parallel.

## Out of scope

- The Korean market and Korean platforms (#182).
- Platforms other than Meritz and mPOP.
- Currency exchange.
- Changing a run's broker.
- Screenshots on account runs, and Meritz screenshots as a fill source.
- Using Meritz for closes or candles in place of Yahoo.
- Simulator changes.

## Measured on the real account (2026-12-28 and 2026-12-29)

Measured with the owner's word by a timed script: buys of 1 INTC at $30.00 (the market was near $57), each cancelled seconds after it was read back; about 50 attempts, none filled. The reservations were of type "normal" (`oder_rsev_cls_code` `1`, one day), submitted at the open. PR 4's plan starts from these facts; they move to the agent docs when order placing is built.

Meritz's sessions for US stocks, in New York time (winter):

| Code | Session | Hours |
| --- | --- | --- |
| `001` | day market | 20:00 to 04:00 |
| `003` | pre-market | 04:00 to 09:30 |
| `004` | regular | 09:30 to 16:00 |
| `005` | after-market | 16:00 to 19:50 |
| `006` | closed | 19:50 to 20:00 |

What was accepted:

| Slot | Session | Limit day order | Limit-on-close | Reservation |
| --- | --- | --- | --- | --- |
| 19:55 | `006` | refused `6005` | refused `6005` | accepted |
| 20:05, 22:00, 03:35 | `001` | accepted | refused `4035` | accepted |
| 04:05, 04:30, 07:30 | `003` | accepted | accepted | accepted |
| 09:35, 12:00 | `004` | accepted | accepted | refused `4069` |
| 15:25 to 15:40 | `004` | not tried | accepted, cancelled | not tried |
| 15:50 | `004` | not tried | accepted; its cancel refused by the exchange | not tried |
| 15:55, 15:58 | `004` | not tried | accepted, then refused by the exchange | not tried |
| 16:05 | `005` | accepted | refused `4159` | refused `4069` |

- **The order date** is the trading day and steps forward at 20:00 New York. The business date is the Korean calendar date and is not the trading day.
- **A limit order is live outside regular hours.** One placed before the open stands in the pre-market, and one left open stood into the after-market until it was cancelled; an unfilled one ends at 19:50 with "Done for day".
- **Limit-on-close:** accepted from 04:00; place by 15:50, and treat 15:50 as the last moment to cancel too. It ends unfilled with "Market is closed".
- **Accepted is not final.** At 15:55 and 15:58 the place call answered "accepted" and the order read back refused seconds later. Every placed order is read back.
- **Reservations:**
  - accepted (`5620`) from 19:55 through 07:30 and refused (`4069`) from 09:35 through 16:05; the edges between those slots are not measured;
  - a reservation "at the open" became an order at 09:31:20, about 80 seconds after the open, with a new order number;
  - nothing links the two: today's orders, the history, the reservation list and the notices carry no number of the other, so an order can only be matched to its reservation by ticker, side, type, price, shares and time;
  - once it has run, a reservation cannot be cancelled (`7188`); the order it made is cancelled instead;
  - a cancelled reservation stays in the list, with `pros_cls_code` `4` and `cncl_able_yn` `N` (a live one: `1` and `Y`).
- **The notice stream went silent without closing** after four frames. Timed reads are the main path; notices only make it faster.
- **Not measured:** a reservation of type "period, remaining quantity" (none was placed, so neither what it carries into the next day nor whether it can be cancelled for its later days after it has run for today), sells, market orders, a partly filled order, an early-close day, and Meritz's handling of reservations on a split.

For PR 4's plan to settle, from decision 13:
- the option's name and where it is set (the create form and the Broker panel of a VR account run), and what a paused or held run does with a waiting change;
- on reservations: the matching of a reservation's daily order to its rung, and the halt when two candidates match (the owner's own order at the same price, or two runs on one ticker and price); one "period, remaining quantity" reservation placed on the real account before the reservation way is trusted;
- on day limit orders: whether rungs may fill in the pre-market and the after-market, where a 07:30 limit order is live (a reservation's order starts at 09:31);
- the silenced ask: what ends it besides the cycle (a halt, a pause, a lowered or raised level), and what the morning message says while it is silenced.

## To confirm against the real account (PR 1 and the first Manual days)

- Meritz's order window for US orders and reservations at 04:30 and 07:30 New York, and its close-order cutoff. *(Measured 2026-12-29, above.)*
- Whether a limit order placed before the open can fill in the pre-market session. *(It is accepted and live there; no fill was made.)*
- How a reservation's daily order appears in `ovs_orders_today` and the order notices, and whether it can be linked back to its reservation. The owner can place one reservation by hand in the Meritz app, and the check script lists both. *(Measured 2026-12-29: an ordinary order with a new number and no link.)*
- Whether a "period, remaining quantity" reservation carries only the unfilled rest of a partly filled day into the next.
- Whether Meritz adjusts or cancels reservations on a split.
- What `mac_address` must hold.
- Whether asking for a token again returns the same token.
- The WebSocket session limit per app key.
- Which orderable USD figure to use (integrated margin or not), and whether it already holds back the cash of open orders.
- Whether `ovs_orders_today` pages.
