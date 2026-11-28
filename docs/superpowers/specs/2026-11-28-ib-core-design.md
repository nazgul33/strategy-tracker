# Infinite Buying core — Design

Date: 2026-11-28
Status: approved by the owner on 2026-11-28

## Intent and why

The owner wants to run Laoer's Infinite Buying method, V4.0 (IB, 무한매수법), next to the
mean-reversion (MR) and Value Rebalancing (VR) runs, possibly on the same ticker. As with MR and
VR, the owner places every order by hand. The app does the maths, says what to place on Telegram
every trading day, and keeps the books.

IB's maths changes every day: T, the star %, the star price, the first-half / second-half split,
reverse mode, the ladder and the big-number cap all depend on yesterday's fills and today's
pre-market price. Done by hand every morning before 04:30 New York, it is easy to get wrong.
The app takes that over.

The method itself, with every rule the owner decided, is in
`docs/superpowers/specs/2026-11-28-ib-v4-method.md`. **Section 11 there is the rule book for this
design**; this document does not repeat it and refers to it as "§11.x". Where this document and
§11 differ, §11 wins unless this document says it changes §11.

This is **piece 1 of 2** for IB:

1. **IB core (this document):** engine, `ib_` tables, the 04:30 job, Telegram orders message,
   IB screens, fills typed in by hand, the dashboard row.
2. **IB screenshot intake (next):** screenshot fills for IB runs, IB in the "which strategy?"
   Telegram question, an IB pending tab. (My call; the owner did not choose.)

## Goals

- Create an IB run from cash with the §11.1 settings.
- On every trading day, right after the pre-market price is collected at 04:30 New York, send one
  Telegram message per active IB run with all of the day's orders: buys, ladder, quarter sell and
  take-profit (normal mode), or reverse-mode orders, each with its acceptance-range remark.
- Keep IB books (cash, surplus, shares, average price, T, total fees) from fills typed in on the
  IB run page.
- An IB run page that always shows today's orders as they stand after the latest fills.
- Pause a run on a suspected split; let the owner resume it with a split ratio or a manual fix,
  and show the corrected orders at once.
- Explain every day's orders in detail (mode and why, how each price and quantity was
  computed) and keep that as a daily activity log that can be re-checked later.
- Show IB on the dashboard next to MR and VR.

## Non-goals

- Screenshot intake for IB (piece 2). Until then a screenshot whose ticker has only an IB run is
  "no run"; IB runs are ignored by screenshot routing.
- Placing orders with a broker. The app never talks to a broker.
- Intraday tracking. The only intraday price the app reads is the 04:30 pre-market price.
- A simulator / backtest for IB.
- Taking over an IB run already in progress. Every run starts fresh, from cash with nothing held
  (owner's decision).
- Handling half-day sessions, holidays and halts beyond skipping non-trading days (decision D6).

## Anti-goals

- Orders that silently differ from §11. Every rule there is pinned by a test, including the
  author's worked examples that still apply (method report §14).
- A morning message based on a price the owner can't see. The message always says whether the
  reference price is the pre-market price or the last close.
- Stored books. Cash, shares, average price, T and mode are always recomputed from fills, frozen
  cycle rows, corrections and stored prices, so a late or edited fill fixes everything after it.
- Floats for money. Prices are bigint myriadths, amounts integer cents, fees integer ppm, as in
  the rest of the app.

## Approaches considered

1. **Replay from fills (picked).** Store fills, frozen cycle rows, corrections and the daily
   reference prices. Mode (normal / reverse), reverse-day count and the "returned" flag are
   worked out by replaying the trading days of the current cycle, morning by morning, with the
   fills booked before each morning. Matches the VR convention ("books are computed, never
   stored"); a fill typed in late or edited changes every later day correctly. Cost: the replay
   needs the closes of every day of the cycle (they are in `price_history`) and is a little more
   code to test.
2. **Store the state each morning.** The 04:30 job writes mode, reverse-day count and flags.
   Simpler to read, but a late or edited fill leaves the stored state wrong, and fixing it needs
   a "recompute from day X" job anyway. Rejected: it is approach 1 with a cache that can go
   stale.
3. **Extend MR's bucket engine.** MR keeps a stored state machine of buckets. IB has no buckets;
   bending MR's model would make both harder to change. Rejected.

## The method, as built

All rules are §11. This section covers what §11 leaves to the app.

### Days and timing

- **Trading days** come from `@st/calendar` (`isTradingDay`, `prevTradingDay`). The 04:30 job
  does nothing on a non-trading day.
- **The 04:30 job** (cron `30 4 * * 1-5`, `America/New_York`) runs, for each active IB run:
  collect the reference price `R` (below), check the last close `L`, run the split check (§11.3),
  replay the cycle, compute the day's orders, send them, record what was sent.
- **Retries.** If the job could not compute a run's orders (for example the last close is
  missing), it tries again at 05:00, 06:00 and 07:00, like the evening close job. A run whose
  orders were sent is not sent again by a retry. If the 07:00 try still fails, the job sends a
  "no orders today for <run>: <reason>" warning and the day counts as a skipped day, like a
  paused day (my call).
- **"Today"** for an IB run's orders is the New York trading date of the job.
- **Yesterday's close** `L` is the close of `prevTradingDay(today)`, stored by the evening close
  job (17:00–19:00). If it is missing at 04:30, the job fetches it the same way the morning
  catch-up does (`pipeline/close.ts`), stores it, and continues. `liveTickers`
  (`pipeline/close-catchup.ts`) and the evening job include active and paused IB runs' tickers.

### The reference price

- New `fetchPreMarketPrice(ticker, date, fetch)` in `packages/market-data/src/yahoo.ts`: the
  chart endpoint with `interval=1m&includePrePost=true&range=1d`; take the close of the last
  1-minute bar at or before 04:30 New York on `date` and after 04:00. No bar in that window, or
  any error, means "missing".
- Stored in a new shared-by-ticker table `ib_reference_prices` (ticker, date, price, source
  `premarket` | `last-close`), one row per ticker per day, so every IB run on the same ticker uses
  the same `R`, and replays use the stored value.
- Missing pre-market price: `R = L`, source `last-close`.
- The Telegram message and the run page say which source was used.

### Replaying a cycle

The engine (`packages/strategies/src/infinite-buying.ts`, pure) exposes one function that, given
the run settings, the current cycle row, the cycle's fills and corrections in order, and for each
trading day since the cycle started its `R`, `L` and previous five closes, returns:

- the state at this morning: cash, surplus, shares, `A`, `T`, mode, reverse-day number, the
  "returned" flag, total fees in the cycle;
- the day's order set (§11.4–§11.7) with each order's side, type (LOC, MOC, "normal" limit),
  price, shares, row kind (main / average / ladder / quarter / take-profit / reverse-sell /
  reverse-buy) and remark (acceptance range, forced minimum, no cash);
- warnings: forced 1-share minimum, buys skipped for lack of cash, `R` fell back to `L`.

Replay rules (my calls, consistent with §11):

- Morning `d` sees every fill dated before `d`. A fill dated `d` (filled during `d`) first counts
  on the next trading day's morning.
- Mode changes follow §11.3 exactly, evaluated each morning in order from the cycle's first day.
- If the stored data for a past day of the cycle is missing (no close, no `R`), the replay uses
  `L` for `R` on that day and, for reverse-mode star prices, the closes that exist; if fewer than
  five closes exist since the run started, it uses the ones there are. Shown as a warning.
- **Paused days are skipped** (my call). A day on which the run was paused (by the owner or for
  a suspected split) gets no orders, runs no mode test and does not advance the reverse-day
  count. Pauses are recorded as intervals in `ib_holds` (from, to, reason), so the replay knows
  them. A run paused on reverse day 1 and resumed later is still on reverse day 1.
- **Settings and history** (my call). Split count `N`, accepted volatility range `c` and the pool
  are frozen in the cycle row when the cycle starts, because they decide past mode changes;
  changing them in the settings applies from the next cycle. Take-profit %, take-profit order
  type, acceptance range, big numbers and ladder settings only shape orders, not
  the mode, so a change applies from the next morning's orders (and to today's orders shown on
  the page at once). **The fee rate is kept per cycle** (owner's decision): each cycle row
  carries its own rate; changing it in the settings changes the current cycle and the rate new
  cycles start with, never an earlier cycle. Fees already booked on fills never change.
- **Splits and stored closes** (my call). For days before a split correction's date, the replay
  divides the stored closes of that ticker by the split ratio on the fly. `price_history` is
  shared with MR and VR and is never rewritten.

### How the orders are explained, and the daily log

Owner's decision: every day's orders come with a detailed explanation, kept as a daily activity
log that can be read back later to check and debug.

- The engine returns, with the order set, an **explanation**: a list of steps, each with a
  label, the formula in words, the inputs and the result. It covers:
  - the mode and why (for example "reverse mode, day 3: entered on 2026-12-02 because T 39.214
    > N − 1 = 39; exit needs a close above 34.17 and T ≤ 39 — yesterday's close 31.02");
  - the half (first / second) and why (T against N/2);
  - unit, buy amount, fee-adjusted amount, cash test;
  - T = shares × A / unit, with the numbers;
  - star % = c × (1 − 2T / N) and star price = A × (1 + star %), or the five-day mean in
    reverse mode with the five closes listed;
  - `R` and its source, the acceptance range, whether the big number capped any row and which;
  - for each order row: how its price and its share count were computed, and its remark;
  - the take-profit price and quantity, the quarter-sell quantity;
  - warnings (forced minimum, buys skipped for lack of cash, `R` fell back to `L`).
- **One log row per run per day** for the 04:30 message (`morning`), plus a row for every
  resend, every provisional evening view the owner saves or resends, every skipped day and every
  paused day. Each row keeps the state, the orders and the explanation exactly as shown, with
  the engine version.
- **Where it shows:**
  - Telegram: the morning message carries the orders and a short explanation (mode and why, T,
    star % and star price, `R` and source, cash); the full explanation is on the run page.
  - Run page: the "today's orders" panel has a "how these were computed" section with the full
    explanation; the **daily log** tab lists every log row, newest first, each opening to its
    state, orders and explanation.
- **Debug check:** each log row has "check against current books". It replays that day with the
  fills, corrections and prices stored now and shows any difference from what was logged (for
  example a fill typed in late, or a corrected close). The log row itself never changes.

### What the run page shows

My call:

- From the 04:30 send until the close (16:00 New York): today's orders as sent, plus any change a
  settings edit makes.
- After the close: **tomorrow's provisional orders**, computed with every fill booked so far
  (including today's) and `R` = today's close, labelled "provisional; final at 04:30 with the
  pre-market price". The owner can check the plan in the evening.
- "Resend to Telegram" sends what the page shows, with the same label when provisional.

### Cycles

- A cycle row (`ib_cycles`) is frozen when the cycle starts: sequence number, start date, pool,
  surplus carried in, and the id of the last fill before it (like VR's `open_fill_id`), so only
  later fills belong to the cycle.
- **First cycle:** opened when the run is created, with pool = the configured pool and surplus 0.
- **Next cycle:** when a morning's replay finds the holding at 0 after at least one sell, the job
  (or the next page load / fill booking, under the run lock) freezes the new cycle per §11.8 and
  D51: merge cycle cash and surplus, then compounding on → pool = everything, surplus 0;
  off → pool = min(configured pool, reserve), surplus = the rest. The new cycle starts that
  morning with a first buy.
- Changing the compounding setting or the configured pool affects only cycles that start after
  the change.
- Editing or deleting a fill that would un-end a cycle (the holding is no longer 0) is refused if
  a later cycle already has fills; otherwise the later empty cycle row is removed. (Same shape as
  VR's guard on edits that would break a cycle.)

### Splits and corrections

- **Detection** (§11.3, D44): the 04:30 job pauses the run with hold reason `split-suspected`
  when `price_history` has no close for the ticker on the last two trading days (after the
  job's own attempt to fetch them), or when
  `L / previous close` falls in a split band. Paused runs get no orders; the Telegram message
  says why and links to the run page.
- **Corrections** (`ib_corrections`, dated): `split` with a ratio (for example 2 for a 2-for-1
  split, 1/4 for a 1-for-4 merge) — the replay multiplies shares and divides prices of every
  earlier fill of the cycle by the ratio from that date; or `manual` with shares and average
  price — the replay replaces shares and `A` from that date. Either one clears the hold, and the
  run page shows the recomputed orders at once; the owner can resend them to Telegram with a
  button.
- **Cash adjustment** (`cash`, owner's decision): a signed amount, a date and a note. It moves
  the cycle cash from that day on (for example a broker fee that differs from the run's rate, a
  dividend, or rounding), so `B`, the `cash < u` trigger and the reverse-mode `Bq` follow the
  account. It does not change shares, `A` or `T`.
- The owner can also clear a hold with "no split" (false alarm), which records a `none`
  correction dated the day that tripped the check. The check ignores close pairs dated up to that
  day; a later pair in a band pauses the run again (my call).
- A false alarm on a real crash of about −42.5% or worse is accepted (method report §13).

### Fees

- Per fill, like VR: `ib_fills.fee` (integer cents), filled in from the fee rate of the fill's
  cycle (`ib_cycles.cost_ppm`) when left empty. Sizing uses `Bn = B / (1 + f)` with
  `f = cost_ppm / 1e6` of the cycle (§11.4–§11.7).
- Total fees per cycle and per run are shown on the run page.

### Rounding

As §11: star price and five-day mean rounded half-up to the cent; ladder prices floored to the
cent; take-profit price ceilinged to the cent; share counts floored. `T` kept as an exact
fraction (bigint numerator and denominator) inside the engine, shown with 3 decimals.

## Books

- **Cash** = cycle pool − buy costs − fees + sell proceeds, over the cycle's fills.
- **Surplus** = the cycle row's surplus (unchanged during the cycle).
- **Shares** and **A** = from the cycle's fills (buys add shares and cost; sells remove shares
  and leave `A`), after corrections.
- **T** = min(N, shares × A / (pool / N)).
- **Realized P&L** per cycle = sell proceeds − cost of the shares sold − fees; shown per cycle.
- **Value** for the dashboard = shares × newest stored close + cash + surplus.

## Data model

New tables, prefix `ib_` (in `apps/server/src/db/schema-ib.ts`, re-exported from `schema.ts`,
one plain `drizzle-kit generate` migration `0019_ib_tables.sql`):

| Table | Columns |
| --- | --- |
| `ib_runs` | `run_id` (PK, FK `strategy_runs`), `splits` (20/30/40), `pool_cents`, `volatility_ppm` (accepted volatility range `c`), `take_profit_ppm`, `take_profit_type` (`normal`/`loc`), `acceptance_ppm` (default 300000), `first_big_ppm` (default 100000), `mid_big_ppm` (default 150000), `ladder_cover_ppm` (default 300000), `ladder_max_rows` (default 30), `compounding` (bool), `hold_reason` (null / `split-suspected`) |
| `ib_cycles` | `id`, `run_id`, `seq` (unique with run), `start_date`, `pool_cents`, `surplus_cents`, `splits`, `volatility_ppm`, `cost_ppm`, `open_fill_id` |
| `ib_holds` | `id`, `run_id`, `from_date`, `to_date` (null while the hold lasts), `reason` (`owner`/`split-suspected`/`no-data`) |
| `ib_fills` | `id`, `run_id`, `side`, `shares`, `price` (myriadths), `fee` (cents), `filled_on`, `source` (`manual`; `capture` reserved for piece 2), `order_kind` (nullable: which order row it filled, for display) |
| `ib_corrections` | `id`, `run_id`, `kind` (`split`/`manual`/`none`/`cash`), `effective_on`, `ratio_num`, `ratio_den`, `shares`, `avg_price`, `amount_cents` (signed, `cash` only), `note` |
| `ib_reference_prices` | `ticker`, `date` (PK together), `price`, `source` |
| `ib_day_logs` | `id`, `run_id`, `trade_date`, `kind` (`morning`/`resend`/`provisional`/`skipped`/`paused`), `created_at`, `state_json` (mode, T, cash, A, shares, `R` and source, `L`, five closes), `orders_json` (every order row), `explain_json` (the explanation, below), `engine_version` — the daily activity log; never read back as state |

`strategy_runs` gets the run as usual (`strategy_key = 'infinite-buying'`, ticker, name,
`cost_ppm`, status). Settings defaults by ticker per §11.1 (SOXL 20%, others 15%).

## Server

- `packages/strategies/src/infinite-buying.ts` (+ split files if it passes ~300 lines): settings
  type and defaults, star %, star price, order sets, ladder, big-number cap, acceptance remarks,
  split-band test, cycle replay. Exported as `@st/strategies/infinite-buying`. Pure; no I/O.
- `apps/server/src/domain/ib/`: `repo-types.ts`, `runs.ts` (create, settings, status), `booking.ts`
  (fills and corrections under `withRunLock`, with book checks: no negative shares or cash),
  `cycles.ts` (freezing the next cycle), `view.ts` (run detail: books, today's orders, warnings,
  cycles, days), `corrections.ts`.
- `apps/server/src/db/repos-ib.ts` merged into `db/repos.ts`.
- `apps/server/src/pipeline/ib-day.ts`: the 04:30 job per §"Days and timing"; one failing run
  never stops the others (as `vr-day.ts`). Wired in `pipeline/wire.ts`.
- HTTP under `/api/ib` (`http/routes/ib.ts`, `ib-entries.ts`): `GET/POST /runs`,
  `GET/PATCH /runs/:id` (status), `POST /runs/:id/settings`, `GET /runs/:id/cycles`,
  `GET /runs/:id/log` (paged, newest first), `GET /runs/:id/log/:logId/check`, `GET/POST /runs/:id/fills`, `PUT/DELETE /runs/:id/fills/:fillId`,
  `POST /runs/:id/corrections`, `POST /runs/:id/resend`.
- Telegram (`packages/telegram/src/ib.ts`, i18n `ib-*` keys en/ko): the morning orders message
  (header with ticker, mode, T to 3 decimals, star % and star price, `R` and its source, cash,
  then one line per order with remark), the paused message, warnings; `/status` and `/orders`
  gain IB blocks (`wire/ib-status.ts`).
- Dashboard (`domain/dashboard.ts`, `GET /api/dashboard`): groups become a list of three;
  IB value per above.
- Screenshot routing (`wire/capture-route.ts`): IB runs are not candidates in piece 1, so routing
  for MR and VR is unchanged.

## Web

- Routes `#/ib` and `#/ib/:id`; nav item "IB" (`navIb`) in `Layout`.
- `pages/IbRuns.tsx`: runs table (ticker, name, cycle, mode, T, cash, shares, value, status) and a
  create form with the §11.1 settings and ticker-based defaults.
- `pages/IbRun.tsx`, like `VrRun.tsx`:
  - header: name, ticker, status actions (pause / resume / close), settings modal;
  - hold banner when paused for a suspected split, with "enter split ratio", "fix shares and
    price" and "no split" actions;
  - summary: mode (normal first half / second half / reverse day k), T, star %, star price,
    `A`, shares, cash, surplus, pool, unit, total fees, `R` and source;
  - **today's orders** panel: the same rows as the Telegram message, recomputed after every fill
    change, with remarks and warnings, and a "resend to Telegram" button;
  - tabs: fills (add / edit / delete), cycles (pool, surplus, start, end, realized P&L), daily
    log (see "How the orders are explained, and the daily log"), corrections.
- `api.ib.ts`, `api.ib.types.ts`, `components/ib/*`, i18n `ib.*` keys in `en.json` and `ko.json`.
- Dashboard page: an IB group.

## Verification

- Engine unit tests: every §11 rule, every still-valid author example (method report §14),
  N = 20, 30, 40 star % (including X = 1.333… at N = 30, ceiling 20), the half boundary at
  T = N/2, reverse entry on both triggers, reverse exit needing both tests, T capped at N, the
  big-number cap and row merging, acceptance remarks, ladder depth and the 30-row cap, the
  1-share minimum warning, the cash skip, fee sizing, split bands, cycle end and the next pool
  with compounding on and off.
- Explanation tests: every step listed under "How the orders are explained" appears with the
  right numbers; the log row stores exactly what was sent; "check against current books" shows
  a late fill as a difference.
- Replay tests: late and edited fills change later days; a cash adjustment moves `B` and the
  `cash < u` trigger from its date; paused and skipped days do not advance reverse mode; a split correction gives the same
  orders as a run that had always held the split-adjusted shares.
- Server tests with fakes (as VR): the 04:30 job per run, retries, missing `R` falls back to `L`,
  paused runs, Telegram rendering in en and ko.
- DB tests (`TEST_DATABASE_URL`): `ib_` repos and the migration.
- Web tests for the IB pages and panels.
- `scripts/e2e-ib.ts` added to the operator smoke: create a run, first buy, fills through first
  half, second half and into reverse mode, back to normal, cycle end and the next cycle, a split
  pause and correction; pre-market and closes injected.
- `bun test` and `bun run typecheck` pass; AGENTS.md repo map, conventions and test matrix
  updated.

## Left to the builder

- File splits inside the ~300-line rule.
- The exact Telegram layout, within the content listed above.
- The Yahoo pre-market response parsing details, with a recorded fixture.
- Index choices on the new tables.
