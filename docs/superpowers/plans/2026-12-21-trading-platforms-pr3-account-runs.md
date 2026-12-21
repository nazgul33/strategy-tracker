# Trading platforms PR 3: account runs at Manual — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A run of MR, VR or IB can name a Meritz account instead of mPOP. Such a run is at Manual: the owner places every order at Meritz. The app reads the account's orders, reservations and executions, and an order's fills land in the run's Pending tab once the order is final, with one Telegram line. An owner order on a ticker that several runs of the account trade is routed by the owner's answer (a run, or Personal). Screenshots are off for account runs. The run page shows a Broker panel. Nothing places, changes or cancels an order.

**Architecture:** Migration `0058` adds `run_brokers`, `broker_orders` and `broker_fills`, a foreign key from the six `broker_fill_id` columns to `broker_fills.id`, and `broker_accounts.retired_at`. The brokers package gains parsed Meritz times (`Asia/Seoul`), the order history read, read fixes, `close()`, a notice stream type and a richer fake. Run creation takes `brokerAccountId`: the ticker is resolved through the account's platform (cached in `broker_symbols`), and the `run_brokers` row is written in the run repository's own create transaction. A new domain folder, `apps/server/src/domain/broker/`, stores what a read returns, decides finality, routes owner orders and takes final orders into Pending as broker rows (the PR 2 contract). The real `brokerEvidenceRepo` joins `broker_fills` to `broker_orders`. One wiring factory, `apps/server/src/wire/broker/wiring.ts`, builds the account service, the create check, the close sweeps (16:20 and 20:10 New York on trading days, and at start-up), the Telegram notices and the `bk:` answers, the Broker panel service and, last, one live connection per account. That connection only triggers REST reads.

**Tech Stack:** Bun workspaces, TypeScript, Hono, Drizzle (drizzle-orm 0.44.7, drizzle-kit 0.30.6) over MariaDB 11, grammY, React + Vite + Tailwind web, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`: row 3 of "Delivery"; "Starting a run" (no level field); "A day at each level" (Manual); "The run page" (account, level text, live state, orders, reservations); "Data model"; "Order states and executions"; "When an order is final"; "The intake"; "Close sweeps" (steps 1 to 4, without the auto-press); "Meritz facts the adapter must honour". "Auto-booking", "IB days", the dry run, approvals, halts and the stop watcher are PR 4 and PR 5.

---

## Global Constraints

- **PR 3 places no order.** No order, modify, cancel or reservation request is written: no POST other than the existing token request in `packages/brokers/src/meritz/token.ts`. No auto-press of a Pending day and no IB day settle.
- English only in code, comments, tests and docs. No Hanzi or Cyrillic character anywhere. Korean (Hangul) only in UX catalog strings and in broker order-type text such as `매수/LOC`.
- Money is bigint myriadths (`@st/core/money`), never float. Fees are integer cents; a broker fee in myriadths becomes cents with `centsFromUsd` (half away from zero).
- No source file over about 300 lines; split by responsibility. `packages/*` never import `apps/*`.
- All user-facing copy goes through the en/ko catalogs: web `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json` (sorted with `localeCompare`, en/ko parity, pinned by `apps/web/src/catalog.test.ts`), Telegram `packages/telegram/src/i18n-*.ts`.
- Stored timestamps are UTC. Read timestamp columns through `unix_timestamp(col) * 1000`, as `apps/server/src/db/repos-broker.ts` does. Schedules are `America/New_York`.
- `fetch`, the WebSocket constructor, the clock and `sleep` are always injected. No test opens a network connection. Never call Meritz or any other service.
- Never log `EnvConfig`, a secret, a token, the full account number or a notice's `acnm`. Account numbers print as `****<last4>`.
- Commit style is `feat|fix|docs|test|refactor|chore:`. Work in a dedicated worktree (the AGENTS.md default).
- Existing behavior for mPOP runs is unchanged. An existing test may change only where this plan names it (the DB tests the new foreign key breaks, the in-memory fakes that gain a field, a pattern list that gains a job); each such edit is listed in the task's report.
- Migrations: edit the schema, run `bun run --cwd apps/server db:generate --name broker_orders` from the repo root, and pin every hand-edited statement in a `migration-sql*` test.
- Agent docs: a behavior change updates its topic file in the same commit, and a symbol named on a `Code:` line moves with its code. `bun test` runs the checker (`scripts/agentic-docs.test.ts`).
- Size caps: an index is 8192 bytes, a topic 25600, `AGENTS.md` 32768. Do not grow these files:
  - `docs/agentic_dev/shared/README.md` (8178 bytes): add no shared topic.
  - `docs/agentic_dev/shared/capture-and-bot.md` (25296 bytes).
  - `docs/agentic_dev/strategies/ib/confirm-checked.md` (25433 bytes).
  - `docs/agentic_dev/shared/migrations-2.md` (23511 bytes): the 0058 note stays under 1800 bytes and links `docs/agentic_dev/platforms/tables.md` for the columns.
- Verification, from the repo root: `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. The test DB is `docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11`.

## Review Focus

1. **Nothing places an order.** The Meritz client has exactly one POST (the token request), and the fake has no place call. Tests: Task 1's `the Meritz adapter sends no POST but the token request`, and Task 4's `the fake platform offers no way to place, change or cancel an order`.
2. **An execution reaches Pending once, in the PR 2 shape.** One row per order, price and New York day; shares summed; linked to the first `broker_fills` row; nothing written again on a second sync. A known fee (commission plus local costs) goes in cents on the first row and `0` on the rest; an unknown fee leaves every row `null`. Tests: Task 7's `a final order becomes one pending row per order and price, shares summed, the fee on the first`, `later rows of an order with a known fee carry 0` and `a second sync of a taken order writes nothing`.
3. **Routing follows the spec's decision 12.** One candidate run gets the order at once. Two or more get one ask, sent when the order is final with fills. No candidate means no run. The first answer wins, and a second answer is told the stored one. Tests: Task 7's `an owner order is routed by its candidate runs: one, two or none`, Task 7's `the first answer wins and a second is told the stored route`, and Task 10's `a bk:f press routes the order once and answers a second press with the stored route`.
4. **Screenshots are off for account runs and unchanged for mPOP runs.** Tests: Task 9's `a pinned photo of an account run is refused before the vision call` and `a scoped photo never lands on an account run`, with every existing capture test unchanged.
5. **Meritz times are `Asia/Seoul`, and a sweep finds a US session's orders in either zone.** Tests: Task 1's `Meritz times are read as Asia/Seoul instants`, and Task 7's `a sync reads today's orders and the history from the trading day before, keeping one row per order`.

## Decisions this plan makes (the spec or the controller left them open)

1. **Atomic create.** `NewRun`, `NewVrRun` and `NewIbRun` gain an optional `brokerAccountId?: number`. Each repository's own `create` transaction inserts the `run_brokers` row (`level` `manual`). Wrapping the routes in `deps.inTransaction` was rejected: `InTransaction` hands out a `RepoSurface`, which has no `vrRunRepo` or `ibRunRepo`.
2. **The wire key is `brokerAccountId`.** An absent key means mPOP, so existing clients and tests keep working. The web forms make the choice required (decision 4). The create refusals are shared by the three forms:
   - 400 `invalid brokerAccountId`: not a positive integer;
   - 404 `broker-account-unknown`;
   - 422 `broker-ticker-unknown`: `resolve` gave no symbol;
   - 502 `broker-unreachable`: `resolve` threw;
   - 503 `broker-off`: no secret key, or no service.

   The check runs after the body checks and before the repository insert, so a refusal writes nothing.
3. **The level is never asked.** Every account run is written `manual`. The `semi` and `full` enum values exist, but nothing writes them.
4. **The web Broker field.**
   - With no stored account, the field lists only "mPOP (screenshots)", already chosen. It posts no key, so every existing create test stays as it is.
   - With accounts, a "Choose a broker" placeholder forces a choice, and the client error is `broker.field.required`.
   - The MR delayed-prices warning is client-side only. It shows when the chosen account's `lastCheck` is ok with `prices: 'delayed'` and the cut-loss is above 0.
5. **The run page learns that a run is an account run** from `GET /api/runs/:id/broker` (`{ broker: null }` or `{ broker: {...} }`). The client reads any answer without a `broker` object as null, so existing page tests (unmatched GET answers `[]`) see an mPOP run. No run DTO changes.
6. **`broker_orders` columns beyond the spec:** `ticker`, `order_exchange`, `original_order_no` (a modify or cancel row's target), `placed_at` (the parsed Meritz order time, UTC), `route` (`run`, `wait`, `asked`, `personal`, `none`), `asked_at`, `answered_at`, `taken_at` (so an order is taken in once), and `fee` (bigint myriadths) with `fee_shares` (decision 21). `broker_fills.fee` is in cents, set on the order's first execution only. A CHECK refuses a null price for `limit`, `loc` and `loo`.
7. **Routing.** The candidate runs of an owner order are the runs that are not closed, are on the order's account, trade its ticker, and whose `run_brokers.created_at` (as a New York day) is on or before the order's trade date, so a new run never picks up the owner's earlier trades from the history window. mPOP runs are never candidates: they use another broker. The route is set when the order first appears: `run` with its id for one candidate, `wait` for two or more, `none` for none. At finality, `wait` becomes `asked` when the order has fills (the ask goes out) and `none` when it has none. The candidates are worked out again when an answer comes, so a run closed in the meantime is no longer offered. An answer is a guarded `UPDATE ... WHERE route = 'asked'`, so the first answer wins.
8. **Reading a US session (owner decision 4).** New York day D runs from Korea D 17:00 to D+1 10:00, so its orders carry Korea date D or D+1, and today's list alone at 16:20 New York (06:20 Korea, D+1) would miss those placed before Korea midnight. Each sync reads `todayOrders()` and `ordersBetween(from, D+1)`; `from` is the earliest of the trading day before D and the oldest order not yet final (at most 7 days back), and the start-up sweep reads 7 days back, so a missed session is caught. One row per order date and number is kept, today's row first (only it carries the fee). Cost: one paged history read per sync.
9. **Finality and expiry.** An order is final when its filled shares equal its shares (shares above 0), when Meritz shows it cancelled or refused, or when it expires. A day order expires when it is not final and its trade date is before New York today. On its own trade date, a `loc`, `moc`, `loo` or `moo` order expires at or after `sessionCloseOf(day)` + 20 minutes, and any order expires at or after 20:00. Expiry at 16:20 is therefore only for the at-the-close and at-the-open types, since limit and market orders may still fill after hours.
10. **Modify and cancel rows.** `foldAmendments` makes a confirmed cancel row mark its target (followed back through its modify chain) `cancelled`, keeping the filled shares. A confirmed modify row makes its target final as `cancelled` and is stored as a new order, with `original_order_no` set: a modify takes a new order number, and executions are read per order number. History has no confirmed quantity, so there a cancel row with state `0` counts as confirmed, cancelling the target's shares minus its filled shares.
11. **What the intake skips.** It skips orders of type `other` (VWAP, TWAP), fractional orders or executions, and orders whose run is closed. Each skip writes one log line, and the panel still shows the order. These are known limits.
12. **Owner reservations** are stored with `kind` `reservation` and `origin` `owner`. `broker_order_no` and `broker_order_date` hold `rsev_acpt_srno` and `rsev_acpt_date`. Their route follows decision 7. A daily order gets `parent_id` only when exactly one live reservation of the account matches its ticker, side, type and price on the day. The reservations read covers New York [D-14, D+1].
13. **The fills-waiting line.** After each sync, one notice goes out per run with new rows, through `broadcastNotice` with the run id: "Run #7 SOXL: 1 Meritz fill waits in Pending". The routing ask also goes through `broadcastNotice`, recorded with run id null and the keyboard on the message.
14. **The `bk:` branch** sits in `createBot` after `sc:` and before `deps.blocked` (a parked photo does not swallow it), takes the keyboard off first, and the handler replies with a new message.
15. **Screenshots off.** `CaptureRouteRepos` gains an optional `runBrokerRepo?: Pick<RunBrokerRepo, 'accountRuns'>` that `getRepos` always provides, so the 24 capture test files are untouched. A pinned photo of an account run gets the event `account-run`, a scoped photo never matches one, the web upload answers 409 `account-run`, and account run pages show no Upload.
16. **Restoring a rejected MR or IB broker row is deferred** (accepted): neither strategy has a rejected list or restore today. A rejected row keeps its `broker_fill_id`, so the unique key stops a second intake; the owner books a wrongly rejected fill by hand. VR's restore already works. Followups item.
17. **Account removal retires an account with history (owner decision).** A run that is not closed refuses it (409 `account-in-use` with the names). An account with no `run_brokers` and no `broker_orders` row is deleted as today. Any other is retired, since the foreign keys keep its history:
    - one guarded `UPDATE` sets `retired_at`, writes `secrets_enc = ''` (`text not null`; an empty string never opens), sets `settings_json` to `{"fields":{},"secretKeys":[]}`, and clears the token and the last check; the session is dropped; the answer is the removal's;
    - a retired account is left out of `list` (so of Settings, the create dropdown and the `credential-taken` check) and `liveAccountIds`; the create check refuses it (404 `broker-account-unknown`); a closed run's panel still shows its label (`labelOf`);
    - its nickname is free again: a stored generated column `live_nickname` (`IF(retired_at IS NULL, nickname, NULL)`) carries `broker_accounts_live_nickname_unique`, replacing `broker_accounts_nickname_unique` (many NULLs are allowed); `NICKNAME_UNIQUE` names it.
18. **The 03:30 token check is deferred to PR 4** (accepted), where morning placement needs it; PR 3's reads renew the token through the existing keeper. Followups item.
19. **The live connection is separable and last (Tasks 12, 13).** Without it the sweeps still bring every fill; until Task 13 the panel's live state is `off`.
20. **The account-number check.** `check()` answers `match` or `mismatch` only after the session's live stream has seen a notice. It compares the stored number with `acno` (8 digits) and with `acno` + `asno` (10 digits). Otherwise it stays `unchecked`.
21. **The fee (owner decision).** An order's fee is `oder_cfee` + `acpl_oder_cexpn` (commission plus local costs), only on today's read. Each sync that sees a today row with a fee stores `fee` and `fee_shares` (that row's filled shares). The intake knows the fee only when `fee_shares` equals the final `filled_shares`: the first group gets `centsFromUsd(fee)`, every later group `0` (a pending `null` means "auto", the run's cost rate, and would charge again). Otherwise every group is `null` (the cost rate, like a screenshot row), with one log line; a known limit and a to-confirm item.
22. **History rows:** ticker = `iscd` before its last `.`; `orderExchange` from the suffix through `US_EXCHANGES` (`OQ`→`0537`, `NY`→`0321`, `AX`→`0066`), else `''`: the row is kept, and the store keeps `''` until today's read gives a code (routing uses the ticker). Shares from `oder_dqty`, filled from `cntg_dqty` (`toShares`; a fraction or `entm_onsl_intg_clcd` `30` is fractional). State `1`, `2`, `4` → `refused`, `3` → `cancelled`, else by filled against shares (`filled` only when shares > 0). `fee: null`.

## Where the spec disagrees with the code

1. **The spec's `broker_orders` has no ticker, no order time and no routing state.** The intake needs the ticker to route, the evidence needs an order time, and the spec's decision 12 ask needs a stored state. Decision 6 adds them.
2. **"`todayOrders` after each reconnect and on each close sweep"** misses a US session when Meritz dates orders in Korea time: a 16:20 New York sweep is the next Korea day. Decision 8 adds the history read.
3. **No REST read returns the account number.** Only a notice's `acno`/`asno` does (r2 section 6). Decision 20.
4. **A notice carries no execution number and no fee, and history has no fee either.** Executions come from `ovs_orders_detail` at finality. The fee is only on today's read: `oder_cfee` plus `acpl_oder_cexpn` (commission plus local costs, decision 21), not `oder_cfee` alone as the spec says.
5. **Foreign keys make history permanent.** With `run_brokers.account_id`, `broker_orders.account_id` and the pending/fill foreign keys, an account with history cannot be deleted; it is retired (decision 17).
6. **"Close sweeps: 4. runs the intake and the auto-press; 5. settles IB days".** The auto-press and the IB settle are PR 4. PR 3 runs steps 1 to 3 and the intake.
7. **"Routed by the level each run has"**: in PR 3 every run is Manual, so the rule reduces to decision 7. mPOP runs are not candidates, even though the spec's "any run trades the ticker" could be read that way.
8. **"Broker: a required dropdown"**: the server keeps an absent key as mPOP for older clients (decision 2, a controller ruling); only the web forms require the choice.
9. **The run page's dry run, level dropdown, Cancel open orders and halts** belong to PR 4. The panel shows the level as text.
10. **`ovs_orders_history` (resolved).** The MCP facts in Task 1 replace the research digests: the row has no plain symbol and no vendor exchange (decision 22), no fee and no confirmed cancel quantity (decision 10), and `cntg_no` is always 0.

## Values the tests use

| What | Value |
| --- | --- |
| Account | nickname `Main US`, platform `meritz`, account number `1234567801` (last4 `7801`), label `Main US · Meritz · ****7801` |
| Fake symbols | `SOXL` → `{ orderExchange: '0066', priceExchange: 'AX' }`; `TQQQ` → `{ orderExchange: '0537', priceExchange: 'OQ' }`; `NOPE` unresolved |
| Session day | D = `2026-12-18` (Friday, EST: Korea = New York + 14 h); history window `2026-12-17`..`2026-12-19` (start-up: `2026-12-11`..`2026-12-19`) |
| Sweep instants | 16:20 NY = `2026-12-18T21:20:00Z`; 20:10 NY = `2026-12-19T01:10:00Z`; early close day `2026-12-24` (13:00) |
| VR owner order | SOXL buy LOC 3 @ `200_000n` ($20.00), order `1741315`, `oder_exec_ymdh` `2026-12-18 23:40:05` (NY `09:40:05`), one execution `cntg_no` `1`, 3 @ `199_800n`, `cntg_ymdh` `2026-12-19 06:00:00` (NY day D), `oder_cfee` `0.0300`, no `acpl_oder_cexpn` → fee 3 cents |
| MR owner order (two runs) | TQQQ sell limit 10 @ `600_000n`, order `1741400`; executions `1`: 3 @ `600_000n`, `2`: 3 @ `600_000n`, `3`: 4 @ `600_500n`; `oder_cfee` `0.0512` → rows 6 @ `600_000n` fee 5, 4 @ `600_500n` fee 0 |
| Sell with local costs | the MR order with `oder_cfee` `0.0512` + `acpl_oder_cexpn` `0.0040` → `552n` → 6 cents (commission alone: 5) |
| Fee rounding | `0.0150` → 2 cents; `0.0149` → 1; `0` → 0 (a real zero, not "auto"); unknown fee → every row `null` |
| Retire | after the three runs close, `DELETE` retires the account; a new `Main US` account is then accepted |
| Runs | VR `SOXL VR` (cash 100000.00); MR `TQQQ A`, `TQQQ B` (pool 50000.00); an mPOP MR run `TQQQ M` |
| Account match | stored `1234567801` matches `acno` `12345678` + `asno` `01`; stored `12345678` matches `acno` `12345678`; `9999999901` is a mismatch |
| Notice sample | r2's accept sample (`aspr_prc` `".688"` → `6_880n`), its fill twin (`cntg_qty` `1`, `cntg_prc` `0.6883`) |

Where a fixture has its own day constants, use them and keep the other values.

## Task graph

| Wave | Tasks (parallel within a wave) | Needs |
| --- | --- | --- |
| 1 | Task 1 (brokers reads) ∥ Task 2 (tables, repositories, evidence) ∥ Task 3 (web create forms) | — |
| 2 | Task 4 (fake platform) ∥ Task 5 (Telegram texts and `bk:`) ∥ Task 6 (account runs on the server) ∥ Task 7 (store, finality, routing, intake) ∥ Task 8 (web Broker panel) | Task 4: 1. Task 6: 1, 2. Task 7: 1, 2. Tasks 5 and 8: — |
| 3 | Task 9 (screenshots off) ∥ Task 10 (sweeps, jobs, notices, answers) | Task 9: 2, 5. Task 10: 4, 5, 6, 7 |
| 4 | Task 11 (panel routes) ∥ Task 12 (Meritz notice stream) ∥ Task 13 (live connections) | Task 11: 10. Task 12: 1. Task 13: 4, 10 |
| 5 | Task 14 (e2e story, cross-links, followups, verification) | all |

The files of parallel tasks do not overlap; each task's Files block is its whole write set. A file outside a task's list that fails typecheck is reported back, not edited. Doc ownership per wave:
- `docs/agentic_dev/platforms/README.md`: Task 2 (wave 1), Task 5 (wave 2), Task 10 (wave 3), Task 13 (wave 4).
- `docs/agentic_dev/platforms/web.md`: Task 3, then Task 8.
- `docs/agentic_dev/platforms/meritz.md`: Task 1, then Task 12.
- `docs/agentic_dev/platforms/interface-and-registry.md`: Task 1, then Task 4.

---

### Task 1: Brokers package: read fixes, Meritz times, the history read, `close()` and the notice types

**Files:**
- Modify: `packages/brokers/src/types.ts` (the Produces block).
- Create: `packages/brokers/src/meritz/times.ts`, `packages/brokers/src/meritz/amend.ts`, `packages/brokers/src/meritz/history.ts` (the read; the row mapping of decision 22 goes into `packages/brokers/src/meritz/history-rows.ts` if one file would pass 300 lines).
- Modify: `packages/brokers/src/numbers.ts` (`toMyriadths` takes a leading dot: `".688"`).
- Modify: `packages/brokers/src/meritz/reads.ts`:
  - `rowsOf`: a `data` that is present and not an array throws `BrokerError('parse', ...)`; absent `data` with code `5820` or `5822` is no rows;
  - `orderOf` sets `placedAtMs`, and `fee`/`feeParts` from `oder_cfee` and `acpl_oder_cexpn` (a missing fee is no longer `0n`); `readExecutions` sets `filledAtMs`;
  - `readTodayOrders` returns `foldAmendments(rows, 'today')`.
- Modify: `scripts/broker-check.ts` and `scripts/broker-check.test.ts`: print the commission, the local costs and the total (case `prints both fee parts and their total`).
- Modify: `packages/brokers/src/meritz/client.ts`: `accept` treats a 2xx answer as refused when `data` is not an array and the stripped `rsp_cd` is not in `MERITZ_OK_CODES` (`''`, `0000`, `5762`, `5766`, `5820`, `5822`). A 2xx answer with an array `data` stays a success whatever its code (the NUL-byte case).
- Modify: `packages/brokers/src/meritz/codes.ts`: `orderStatusOf` gives `filled` only when the shares are above 0; a 0/0 row is `open` unless the cancel or refuse rules match.
- Modify: `packages/brokers/src/meritz/session.ts`:
  - `ordersBetween` reads through `history.ts`;
  - `close()` resolves (no stream yet; Task 12 adds one);
  - `notices` stays undefined.
- Modify: `packages/brokers/src/fake/fake.ts`, minimally: `ordersBetween` gives `seed.history` filtered by order date, `close()` records `'close'`, and the new fields come from the seeded rows.
- Modify: `packages/brokers/src/index.ts` (exports).
- Test: create `packages/brokers/test/meritz-times.test.ts`, `packages/brokers/test/meritz-amend.test.ts`, `packages/brokers/test/meritz-history.test.ts`, `packages/brokers/test/meritz-no-post.test.ts` and the fixture (Step 0). Modify `packages/brokers/test/meritz-codes.test.ts` (the 0/0 case), `packages/brokers/test/numbers.test.ts` (leading dot) and `packages/brokers/test/meritz-reads.test.ts` (`rowsOf`, `accept`), only for the cases this task changes.
- Docs: `docs/agentic_dev/platforms/meritz.md` (times, the history read, the read fixes, the folding of amendments; the open time-zone question becomes "read as `Asia/Seoul`, still to confirm on the account"); `docs/agentic_dev/platforms/interface-and-registry.md` (the new `PlatformSession` members, `WebSocketCtor`, the notice types).

**Interfaces:**
- Consumes: nothing new.
- Produces:
```ts
// packages/brokers/src/types.ts
export interface OrderState {
  /* as now, but: */ placedAt: string; placedAtMs: number | null        // epoch ms; null when the text does not parse
  fee: bigint | null                                                    // commission + local costs, myriadths; null when the read has neither (every history row)
  feeParts: { commission: bigint | null; local: bigint | null } | null  // for the check script
}
export interface Execution { /* as now */ filledAt: string; filledAtMs: number | null }
export interface OrderNotice {
  orderNo: string; originalOrderNo: string | null; orderDate: ISODate | null
  kind: 'new' | 'modify' | 'cancel'; ticker: string; side: Side | null
  shares: number; price: bigint | null; filledShares: number; fillPrice: bigint | null   // filledShares: this event only
  refused: boolean; account: { acno: string; asno: string }                               // never logged
}
export interface NoticeHandlers { notice(n: OrderNotice): void; state(s: 'up' | 'down'): void; trouble(t: { code: string; detail: string }): void }
export interface NoticeStream { close(): Promise<void> }
export interface WebSocketLike {
  readonly readyState: number; send(data: string): void; close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null; onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number; reason: string }) => void) | null; onerror: ((ev: unknown) => void) | null
}
export type WebSocketCtor = new (url: string) => WebSocketLike
export interface PlatformDeps { /* as now */ WebSocket?: WebSocketCtor }                  // absent: no live stream
export interface PlatformSession {
  /* as now */
  ordersBetween(from: ISODate, to: ISODate): Promise<OrderState[]>                         // Meritz order dates, both ends included
  notices?(h: NoticeHandlers): NoticeStream                                                // absent: the platform or deps give no stream
  close(): Promise<void>                                                                   // closes any stream; idempotent
}
// packages/brokers/src/meritz/times.ts
export const MERITZ_TIME_ZONE = 'Asia/Seoul'
export function meritzInstant(text: string): number | null                // 'YYYY-MM-DD HH:MM:SS'
export function meritzDateTime(date: string, time: string): number | null // 'YYYYMMDD' + 'HHMMSS' or 'HHMMSSmmm'; '000' or '' is null
// packages/brokers/src/meritz/amend.ts
export function foldAmendments(rows: readonly OrderState[], source: 'today' | 'history'): OrderState[]   // history: a cancel row in state 0 is confirmed (decision 10)
// packages/brokers/src/meritz/history.ts
export async function readOrderHistory(c: MeritzClient, from: ISODate, to: ISODate): Promise<OrderState[]>   // folded with 'history'
// packages/brokers/src/meritz/client.ts
export const MERITZ_OK_CODES: ReadonlySet<string>
```
Korea has kept +09:00 all year since 1988. `meritzInstant` may compute with that fixed offset, but the zone appears in the code only as `MERITZ_TIME_ZONE`, and a test checks the offset with `Intl` for the sample dates.

- [ ] **Step 0: The history read's facts** (meritz-dev MCP `get_api_detail`, authoritative; record them in `docs/agentic_dev/platforms/meritz.md`).
  - `GET /trading/v1/overseas/orders/history`, TR `obtro_oder_201r`, TPS 10. Query: `oder_sta_date`, `oder_fin_date` (`YYYYMMDD`, required; start after end is `3174`), `cntg_cls_code` `0` (required), `seln_byov_clcd` `0` (an unlisted value silently gives `5820`), and `tr_cont=1` with `tr_cont_key` sent back byte for byte, in the query string, for later pages. Success `5762` more, `5766` done, `5820` nothing; response `tr_cont` `1` more, `0` last, with `tr_cont_key` only on `1`. Errors are HTTP 500 with `rsp_cd`/`rsp_msg` and no `data`.
  - Row fields read: `oder_date`, `oder_no`, `orgl_oder_no` (0 for new, else the order just before), `iscd` (suffixed, `PLTR.OQ`; no plain symbol or vendor code), `seln_byov_clcd`, `oder_dqty`/`cntg_dqty` (10 decimals), `ovrs_stck_oder_prc` (8), `ovrs_stck_oder_stat_cls_code`, `oder_rctf_cncl_cls_code`, `oder_exec_ymdh`, `aspr_type_code` (today's codes), `ovrs_stck_rfus_reas`, `entm_onsl_intg_clcd`. `ncnt_odqt` is unreliable; `cntg_no`, `oder_amt`, `oder_unpr` are always 0; no fee, no confirmed cancel quantity. Mapping: decision 22.
  - The fixture `packages/brokers/test/fixtures/meritz/orders-history.json` uses the documented sample's shapes (`20260102`, `oder_no` 1, `NVDA.OQ`/`AAPL.OQ`, `"1.0000000000"`, `"100.00000000"`, `"0.0000000000"`, `"2026-08-24 11:21:47"`, `aspr_type_code` `"2"`): page 1 `5762`, `tr_cont` `"1"`, a key with trailing spaces; page 2 `5766`, `tr_cont` `"0"`, adding a filled row, a refused row (state `1`), a cancel row (state `0`) and a `ZZ` suffix.
- [ ] **Step 1: Write the failing tests.**
  - `packages/brokers/test/meritz-times.test.ts`:
    - `Meritz times are read as Asia/Seoul instants`: `meritzInstant('2026-12-18 23:40:05')` is `Date.parse('2026-12-18T14:40:05Z')`; `meritzInstant('2026-07-01 22:30:00')` is `Date.parse('2026-07-01T13:30:00Z')`; `meritzDateTime('20261014', '204144000')` is `Date.parse('2026-10-14T11:41:44Z')`.
    - `the zone constant is Asia/Seoul and agrees with Intl`: `Intl.DateTimeFormat` in `MERITZ_TIME_ZONE` formats both instants back to their text.
    - `text that is not a time is null`: `''`, `'2026-13-01 00:00:00'`, `'000'` and `'20261014'` with time `''` each give null.
  - `packages/brokers/test/meritz-amend.test.ts`:
    - `a confirmed cancel row cancels its order and keeps its filled shares`: A 10 shares, 4 filled, cancel row with `cancelledShares` 6 gives A `cancelled`, `filledShares: 4`, `cancelledShares: 6`; the cancel row is dropped.
    - `a cancel of a modified order reaches the first order through the modify chain`: A, modify B of A, cancel C of B: A and B `cancelled`, C dropped.
    - `a confirmed modify row is its own order and ends its target`: A `cancelled`; B stays (`kind: 'modify'`, `originalOrderNo` A).
    - `an unconfirmed cancel changes nothing` (`cancelledShares` 0, today source).
  - `packages/brokers/test/meritz-history.test.ts`:
    - `the history read pages with the key unchanged`: with `meritzFetch` (`packages/brokers/test/meritz-fetch.ts`), the second request carries `tr_cont=1` and the first key byte for byte (trailing spaces as `%20`).
    - `the history read asks for both dates and every side`: `ordersBetween('2026-12-17', '2026-12-19')` sends `oder_sta_date=20261217`, `oder_fin_date=20261219`, `cntg_cls_code=0`, `seln_byov_clcd=0`.
    - `history rows map by decision 22`: `NVDA.OQ` gives ticker `NVDA`, `orderExchange` `0537`; `ZZ` gives `''` and is kept; shares 1, filled 0, `open`; the refused row is `refused`; every row has `fee: null` and `placedAtMs` set.
    - `a history cancel row in state 0 cancels the rest of its target`: target 10 shares, 4 filled gives `cancelled` with `cancelledShares: 6`.
  - Today's fee, in `meritz-reads.test.ts`: `the fee is commission plus local costs`: `oder_cfee` `0.0512` + `acpl_oder_cexpn` `0.0040` gives `fee: 552n`, `feeParts` `{ commission: 512n, local: 40n }`; neither field gives `fee: null`.
  - `packages/brokers/test/meritz-no-post.test.ts`, `the Meritz adapter sends no POST but the token request`: read every file under `packages/brokers/src/meritz/`, count `method: 'POST'` (and `"POST"`), and expect exactly one occurrence, in `token.ts`.
  - Edits:
    - `meritz-codes.test.ts`: `orderStatusOf: a 0/0 row is open`.
    - `numbers.test.ts`: `toMyriadths reads a leading dot`; `'.688'` gives `6_880n`, while `'.'` and `''` still throw.
    - `meritz-reads.test.ts`:
      - `a data that is not an array is a parse error`;
      - `a 2xx answer with an error code and no data is refused with that code` (code `IGW50004`);
      - `a 5820 answer with no data is no rows`.
- [ ] **Step 2: Run the tests and see them fail.** `bun test packages/brokers/test`.
- [ ] **Step 3: Implement** the Files list. Keep `reads.ts` under 300 lines; if it grows past, move the order mapping into `packages/brokers/src/meritz/orders.ts`, and name it on the `Code:` lines.
- [ ] **Step 4: Run the tests and see them pass.** Run `bun test packages/brokers/test`, `bun test scripts/broker-check.test.ts apps/server/test/broker-sessions.test.ts` and `bun run typecheck`. A server fake that implements `PlatformSession` and now fails typecheck is reported, not edited.
- [ ] **Step 5: Write the docs** as listed. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add packages/brokers scripts/broker-check.ts scripts/broker-check.test.ts docs/agentic_dev/platforms`, then `git commit -m "feat: Meritz times, the order history read and read fixes"`.

---

### Task 2: Tables, repositories, the foreign keys and the real evidence lookup

**Files:**
- Create: `apps/server/src/db/schema-broker-orders.ts`:
  - `runBrokers`: `run_id` int PK, FK `strategy_runs.id`; `account_id` int not null, FK `broker_accounts.id`; `level` enum `manual`, `semi`, `full`, default `manual`; `halted_reason`, `halted_from`, `halted_at`, `halt_detail_json`, all null; `created_at`, `updated_at`.
  - `brokerOrders`: one column per field of `BrokerOrderRow` below, in snake_case, with the enums of its types. Instants are `timestamp` (null where the type allows null), days are `date`, `price` is `bigint`, numbers are varchar(24), `ticker` varchar(16), `strategy` varchar(32), `plan_ref` varchar(64), `refusal_text` varchar(255). Foreign keys: `account_id`, `run_id`, and `parent_id` to `broker_orders.id`. Also:
    - unique `broker_orders_number_unique` on (`account_id`, `kind`, `broker_order_date`, `broker_order_no`);
    - index `broker_orders_run_idx` on (`run_id`, `trade_date`);
    - `check('broker_orders_price_known', sql\`price IS NOT NULL OR type IN ('market', 'moc', 'moo', 'other')\`)`.
  - `brokerFills`: the fields of `BrokerFillRow`, with `fee` int null (cents), `filled_at` timestamp and `created_at`. Unique `broker_fills_exec_unique` on (`broker_order_id`, `exec_no`).
- Modify: `apps/server/src/db/schema-broker.ts` (`brokerAccounts`, decision 17): `retired_at` timestamp null; `live_nickname` varchar(64), stored, `generatedAlwaysAs(sql\`IF(retired_at IS NULL, nickname, NULL)\`, { mode: 'stored' })`; the unique index moves from `nickname` to `live_nickname` as `broker_accounts_live_nickname_unique`. Pin the generated column and the index swap whatever drizzle-kit emits.
- Modify: `apps/server/src/db/schema.ts` (re-export, and `mrPendingFills.brokerFillId`, `mrFills.brokerFillId` reference `brokerFills.id` through a lazy callback), `apps/server/src/db/schema-vr.ts` (`vrPendingFills`, `vrFills`), `apps/server/src/db/schema-ib.ts` (`ibPendingFills`, `ibFills`). Foreign key names are `<table>_broker_fill_fk`. If the import cycle breaks drizzle-kit, write the six `ADD CONSTRAINT ... FOREIGN KEY` statements into the migration by hand, pin them, and say so in the note.
- Create (generated): `apps/server/db/migrations/0058_broker_orders.sql`, `apps/server/db/migrations/meta/0058_snapshot.json`. Modify (generated): `apps/server/db/migrations/meta/_journal.json`.
- Modify: `apps/server/src/domain/broker/repo-types.ts` (the Produces types).
- Create: `apps/server/src/db/repos-run-brokers.ts` (`getRunBrokerRepos(db)`: `runBrokerRepo`), `apps/server/src/db/repos-broker-orders.ts` (`brokerOrderRepo`, `brokerFillRepo`).
- Modify: `apps/server/src/db/repos-broker-evidence.ts`: the real lookup; `noBrokerEvidenceRepo` is removed from `apps/server/src`.
- Modify: `apps/server/src/db/repos-broker.ts`: `COLUMNS` leaves out `tokenEnc` (PR 1 followup) and `liveNickname`; `list` leaves out retired accounts; add `retire` and `labelOf`. Modify `apps/server/src/domain/broker/repo-types.ts`: `NICKNAME_UNIQUE` becomes `'broker_accounts_live_nickname_unique'`.
- Modify: `apps/server/src/db/repos.ts`: spread the two new repository sets.
- Modify: `apps/server/src/domain/repo-types.ts`: `RepoSurface.brokerEvidenceRepo` becomes required. `HttpRepoSurface` in `apps/server/src/http/app.ts` inherits it; `app.ts` changes only if typecheck asks.
- Modify: `apps/server/src/domain/pending-evidence.ts`: `brokerEvidenceOf` throws `Error('priced broker order without a price')` for `limit`, `loc` or `loo` with a null price. The CHECK makes this impossible in stored rows; the throw guards the lookup's mapping.
- Modify: `apps/server/src/domain/ny-time.ts`: add `etClock(date)`, which gives 'HH:MM:SS' in New York.
- Modify (existing tests the foreign key breaks): `apps/server/test/db-broker-fill-source.test.ts`, `apps/server/test/db-mr-broker-rows.test.ts`, `apps/server/test/db-vr-broker-rows.test.ts`, `apps/server/test/db-ib-broker-rows.test.ts`, `apps/server/test/db-broker-key-reads.test.ts`. Each made-up id becomes `await insertBrokerFill(db, {...})` from the new helper. No assertion changes, except where an id value was asserted literally; then it asserts the inserted id.
- Modify (in-memory fakes gain the required field): `apps/server/test/http-fakes.ts` and any other fake that typecheck names. Add `brokerEvidenceRepo: fakeBrokerEvidenceRepo([])` from `apps/server/test/broker-evidence-fake.ts`.
- Test: create `apps/server/test/broker-fill-rows.ts` (helper), `apps/server/test/migration-sql-broker-orders.test.ts`, `apps/server/test/db-broker-orders.test.ts`, `apps/server/test/db-broker-evidence.test.ts`, `apps/server/test/ny-clock.test.ts`.
- Docs:
  - `docs/agentic_dev/platforms/tables.md`: the three tables, their enums and keys; `broker_accounts.retired_at` and `live_nickname`.
  - `docs/agentic_dev/shared/migrations-2.md`: `## 0058: broker orders, fills and run links`, at most 1800 bytes.
  - Create `docs/agentic_dev/platforms/account-runs.md`, with `## A run's broker link` (`run_brokers`, `RunBrokerRepo`).
  - Create `docs/agentic_dev/platforms/orders-and-fills.md`, with `## Orders, reservations and executions are stored per account`, `## The route column` and `## The evidence of a broker row` (the lookup).
  - Add both rows to `docs/agentic_dev/platforms/README.md`.
  - `AGENTS.md`: the Conventions shared-tables list gains `run_brokers`, `broker_orders`, `broker_fills`.

**Interfaces:**
- Consumes: `BrokerEvidence`, `brokerEvidenceOf` (PR 2).
- Produces:
```ts
// apps/server/src/domain/broker/repo-types.ts
export type BrokerLevel = 'manual' | 'semi' | 'full'
export type BrokerOrderStatus = 'asked' | 'sending' | 'open' | 'partly' | 'filled' | 'cancelling' | 'cancelled' | 'refused' | 'expired' | 'unknown'
export type BrokerRoute = 'run' | 'wait' | 'asked' | 'personal' | 'none'
export type BrokerOrderType = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo' | 'other'
export interface RunBrokerRow { runId: number; accountId: number; level: BrokerLevel; createdAt: number }
export interface AccountRun { runId: number; name: string; ticker: string; strategyKey: string; status: 'active' | 'paused' | 'closed'; level: BrokerLevel; createdAt: number }   // createdAt: run_brokers.created_at
export interface BrokerAccountRepo { /* as now */ retire(id: number): Promise<boolean>; labelOf(id: number): Promise<{ nickname: string; platform: string; accountLast4: string; retired: boolean } | null> }   // retire: guarded on retired_at IS NULL; labelOf includes retired accounts
export interface RunBrokerRepo {
  get(runId: number): Promise<RunBrokerRow | null>
  // No insert here: the run repositories' create transactions write the row (NewRun.brokerAccountId, Task 6).
  runsOnAccount(accountId: number): Promise<AccountRun[]>
  /** Account runs, every status, with their account's platform. */
  accountRuns(): Promise<Map<number, string>>
  /** Accounts that a run which is not closed names; never a retired one. */
  liveAccountIds(): Promise<number[]>
  accountHasRecords(accountId: number): Promise<boolean>   // any run_brokers or broker_orders row
}
export interface BrokerOrderRow {
  id: number; accountId: number; runId: number | null; kind: 'order' | 'reservation'; parentId: number | null
  strategy: string | null; tradeDate: string; planRef: string | null; origin: 'app' | 'owner' | 'adopted'
  ticker: string; orderExchange: string; side: 'buy' | 'sell'; type: BrokerOrderType; price: bigint | null; shares: number
  status: BrokerOrderStatus; filledShares: number; brokerOrderNo: string | null; brokerOrderDate: string | null
  originalOrderNo: string | null; startsOn: string | null; endsOn: string | null; placedAt: number | null
  route: BrokerRoute; askedAt: number | null; answeredAt: number | null; takenAt: number | null; finalAt: number | null
  refusalCode: string | null; refusalText: string | null; createdAt: number; updatedAt: number
  fee: bigint | null; feeShares: number | null                    // decision 21: the last today fee, and the filled shares it was seen at
}
export type NewBrokerOrder = Omit<BrokerOrderRow, 'id' | 'askedAt' | 'answeredAt' | 'takenAt' | 'finalAt' | 'createdAt' | 'updatedAt'>
export type BrokerOrderPatch = Partial<Pick<BrokerOrderRow, 'status' | 'filledShares' | 'shares' | 'price' | 'orderExchange' | 'refusalCode' | 'refusalText' | 'parentId' | 'endsOn' | 'fee' | 'feeShares'>> & { final?: true }
export interface BrokerOrderRepo {
  byNumber(accountId: number, kind: 'order' | 'reservation', date: string, no: string): Promise<BrokerOrderRow | null>
  insert(o: NewBrokerOrder): Promise<number>
  update(id: number, patch: BrokerOrderPatch): Promise<void>                    // final: sets final_at once
  notFinal(accountId: number): Promise<BrokerOrderRow[]>
  finalUntaken(accountId: number): Promise<BrokerOrderRow[]>                    // final_at set, taken_at null, kind order
  markTaken(id: number): Promise<boolean>                                       // guarded: taken_at IS NULL
  setRoute(id: number, route: BrokerRoute, runId: number | null): Promise<void>
  /** Guarded on route 'asked': true when this call answered. */
  answer(id: number, to: { route: 'run'; runId: number } | { route: 'personal' }): Promise<boolean>
  get(id: number): Promise<BrokerOrderRow | null>
  forRun(runId: number, tradeDate: string): Promise<BrokerOrderRow[]>           // that day's, plus any not final
  asksFor(accountId: number, ticker: string): Promise<BrokerOrderRow[]>         // route 'asked'
  liveReservations(accountId: number, day: string): Promise<BrokerOrderRow[]>
}
export interface BrokerFillRow { id: number; brokerOrderId: number; execNo: string; shares: number; price: bigint; fee: number | null; filledAt: number }
export interface BrokerFillRepo {
  /** Inserts what is new (unique order and execution number); answers every row of the order, by exec_no order. */
  putMany(orderId: number, rows: Omit<BrokerFillRow, 'id' | 'brokerOrderId'>[]): Promise<BrokerFillRow[]>
  forOrder(orderId: number): Promise<BrokerFillRow[]>
}
// apps/server/src/domain/repo-types.ts
export interface RepoSurface { /* as now */ brokerEvidenceRepo: BrokerEvidenceRepo }
export interface NewRun { /* as now */ brokerAccountId?: number }               // Task 6 writes it; declared here so Task 6 and Task 2 share the type file once
// apps/server/src/domain/ny-time.ts
export function etClock(date?: Date): string                                    // 'HH:MM:SS', h23
// apps/server/test/broker-fill-rows.ts
export async function insertBrokerFill(db: Db, o?: { shares?: number; price?: bigint; execNo?: string }): Promise<number>   // makes an account and an order when needed; answers broker_fills.id
```
Declare `NewRun.brokerAccountId` here, but write it in Task 6. Task 6 edits the VR and IB type files.

The evidence lookup is one query over any number of ids (`broker_fills` join `broker_orders`), with no query for no ids:
- `filledOn` = `todayEt(new Date(filledAt))`;
- `orderTime` = `etClock(new Date(placedAt))`, or null;
- `type` `other` gives no entry.

- [ ] **Step 1: Write the failing tests.**
  - `apps/server/test/migration-sql-broker-orders.test.ts`:
    - `exactly one migration is named broker_orders`: the glob `/^\d{4}_broker_orders\.sql$/` matches one file.
    - `the broker_orders migration is the generated SQL, pinned whole`: the statement list, copied after Step 3's check.
    - `the six broker_fill_id foreign keys come after broker_fills is created`: each `<t>_broker_fill_fk` statement's index is greater than the `CREATE TABLE \`broker_fills\`` index.
    - `the price check names bare columns`: the CHECK text contains `price IS NOT NULL OR type IN`.
    - `the live nickname is a stored generated column carrying the unique index`: one statement adds `live_nickname` `GENERATED ALWAYS AS (IF(retired_at IS NULL, nickname, NULL)) STORED` (as emitted, or written by hand), `broker_accounts_nickname_unique` is dropped, and `broker_accounts_live_nickname_unique` is created after the column.
  - `apps/server/test/db-broker-orders.test.ts` (`describeIf`, real `getRepos(db)`):
    - `an order is unique per account, kind, order date and number`: a second insert rejects; the same number as a `reservation` resolves.
    - `a limit order without a price is refused by the database`.
    - `putMany inserts each execution once and answers every row in exec order`: putting `[1, 2]` and then `[2, 3]` gives three rows, the second call answering all three.
    - `markTaken and answer are guarded`: the second `markTaken` is false; `answer` on a row with route `asked` is true, the second is false, and the stored route stays the first answer's.
    - `runsOnAccount, liveAccountIds and accountRuns`: two runs on the account (one closed) and one mPOP run. `runsOnAccount` lists both account runs; `liveAccountIds` is `[account]`; `accountRuns` has both account runs, mapped to `'meritz'`.
    - `a pending row with a broker_fill_id that is not a broker_fills row is refused`: MR, VR and IB, one each.
    - `account rows no longer carry token_enc`: `'tokenEnc' in (await brokerAccountRepo.list())[0]` is false; `getToken` still reads it.
    - `retire wipes the secrets, the settings fields, the token and the check, once`: afterwards the row has `secrets_enc` `''`, `getToken` null, `list` without it, `labelOf` with `retired: true`; a second `retire` is false.
    - `a retired account's nickname can be used again`: inserting a new `Main US` resolves; a second live `Main US` rejects with `NICKNAME_UNIQUE`.
    - `a retired account is not a live account id`.
  - `apps/server/test/db-broker-evidence.test.ts`:
    - `the lookup gives brokerEvidenceOf of the order, in New York, keyed by fill id`: the VR owner order of the values table, placed `2026-12-18T14:40:05Z` (NY `09:40:05`) and filled `2026-12-18T21:00:00Z`. The map's entry equals `brokerEvidenceOf({ brokerFillId, side: 'buy', filledOn: '2026-12-18', type: 'loc', price: 200_000n, shares: 3, orderTime: '09:40:05' })`.
    - `a missing id, an empty list and a type other give no entry`: the empty list issues no query (count with a wrapped `db.execute` spy, or assert through a repo built on a throwing db).
    - `a market order's evidence has order price 0`.
  - `apps/server/test/ny-clock.test.ts`, `etClock is New York HH:MM:SS`: `etClock(new Date('2026-12-18T14:40:05Z'))` is `'09:40:05'`; `'2026-07-01T13:30:00Z'` gives `'09:30:00'`.
  - Test in `apps/server/test/pending-evidence.test.ts` (an addition), `brokerEvidenceOf throws on a priced type without a price`: `loc` with `price: null` throws; `moc` with null gives `0n`.
- [ ] **Step 2: Run the tests and see them fail.** Run `bun test apps/server/test/migration-sql-broker-orders.test.ts apps/server/test/ny-clock.test.ts apps/server/test/pending-evidence.test.ts`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-broker-orders.test.ts apps/server/test/db-broker-evidence.test.ts`.
- [ ] **Step 3: Edit the schema and generate.** Run `bun run --cwd apps/server db:generate --name broker_orders`. Read the SQL:
  - it creates three tables, adds six foreign keys, one CHECK and the two `broker_accounts` columns, swaps the nickname index, and drops nothing else;
  - `broker_fills` is created before the foreign keys that point to it;
  - the CHECK carries bare column names.

  Move, append or write by hand what drizzle-kit gets wrong, and record it in the note. Fill the pin test's list from the file.
- [ ] **Step 4: Write the repositories, the lookup and the ripples.** Run `bun run typecheck`, and fix each fake that lacks `brokerEvidenceRepo` by adding the empty fake. Then update the five DB test files to `insertBrokerFill`.
- [ ] **Step 5: Run the tests and see them pass.** Run the new files, `bun test`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Every existing DB test passes, including the five edited ones.
- [ ] **Step 6: Write the docs** as listed.
  - The 0058 note says: what the file does; the hand edits made, or "no hand edit"; the pin; "the FK makes the made-up ids of older DB tests real `broker_fills` rows".
  - Its lines:
    - `- Code: \`apps/server/db/migrations/0058_broker_orders.sql\`, \`apps/server/src/db/schema-broker-orders.ts\` (\`runBrokers\`, \`brokerOrders\`, \`brokerFills\`)`
    - `- Tests: \`apps/server/test/migration-sql-broker-orders.test.ts\`, \`apps/server/test/db-broker-orders.test.ts\``
    - `- Spec: \`docs/superpowers/specs/2026-12-20-trading-platforms-design.md\` (Data model)`

  Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 7: Commit.** `git add apps/server AGENTS.md docs/agentic_dev`, then `git commit -m "feat: broker orders, fills and run links, with the real evidence lookup"`.

---

### Task 3: Web: the Broker field on the three create forms

**Files:**
- Create: `apps/web/src/components/forms/BrokerField.tsx` (`BrokerField`, `useBrokerChoices`), `apps/web/src/components/forms/brokerChoice.ts` (pure: `brokerChoiceOf`, `delayedWarningFor`).
- Modify: `apps/web/src/components/forms/CreateRunForm.tsx`, `apps/web/src/components/forms/createRunInput.ts`, `apps/web/src/components/vr/VrCreateForm.tsx`, `apps/web/src/components/ib/IbCreateForm.tsx`.
- Modify: `apps/web/src/api.inputs.types.ts` (`CreateRunInput.brokerAccountId?: number`), `apps/web/src/api.ts` (`createRun` body), `apps/web/src/api.vr.types.ts` and `apps/web/src/api.vr.ts` (`VrCreateInput.brokerAccountId`, added to `CREATE_KEYS`), `apps/web/src/api.ib.entries.types.ts` and `apps/web/src/api.ib.ts` (`createBody` copies `brokerAccountId`).
- Modify: `apps/web/src/api.call.ts` (`ApiErrorCode` gains `broker-account-unknown`, `broker-ticker-unknown`, `broker-unreachable`, `broker-off`).
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (the keys below, sorted).
- Modify: every existing create-form test file whose form now reads `/api/broker/accounts`. Add `accountsRoute([])` from `apps/web/src/testing/brokerAccounts.ts` to its stub, and nothing else: `apps/web/src/components/forms/CreateRunForm.test.tsx`, `apps/web/src/components/forms/CreateRunFormCost.test.tsx`, `apps/web/src/components/vr/VrCreateForm.test.tsx`, `apps/web/src/components/ib/IbCreateForm.test.tsx`, `apps/web/src/components/ib/IbCreateFormReverse.test.tsx`, and the page tests that open a form (`apps/web/src/pages/RunsList.test.tsx`, `apps/web/src/pages/VrRuns.test.tsx`, `apps/web/src/pages/IbRuns.test.tsx`, where present). If the unmatched GET answer `[]` already reads as "no accounts" through `brokerApi.list`, leave that file untouched and say so.
- Test: create `apps/web/src/components/forms/BrokerField.test.tsx`, `apps/web/src/components/forms/brokerChoice.test.ts`, `apps/web/src/components/forms/CreateRunFormBroker.test.tsx`, `apps/web/src/components/vr/VrCreateFormBroker.test.tsx`, `apps/web/src/components/ib/IbCreateFormBroker.test.tsx`.
- Docs: `docs/agentic_dev/platforms/web.md`: `## The Broker field on the create forms` (choices, the required placeholder, no level field, the warning, the error words).

**Interfaces:**
- Consumes: `brokerApi.list()` and `accountLabel(a, t)` (PR 1); the server codes of Decision 2 (by contract).
- Produces:
```ts
// apps/web/src/components/forms/brokerChoice.ts
export type BrokerChoice = { kind: 'unset' } | { kind: 'mpop' } | { kind: 'account'; id: number }
export function brokerChoiceOf(accounts: readonly BrokerAccountDto[]): BrokerChoice                     // none: mpop; some: unset
export function brokerAccountIdOf(choice: BrokerChoice): number | undefined | 'missing'                 // 'missing' for unset
export function delayedWarningFor(choice: BrokerChoice, accounts: readonly BrokerAccountDto[], cutLossPpm: number): boolean
// apps/web/src/components/forms/BrokerField.tsx
export function useBrokerChoices(): { accounts: BrokerAccountDto[]; choice: BrokerChoice; setChoice(c: BrokerChoice): void; loading: boolean }
export function BrokerField(props: { accounts: readonly BrokerAccountDto[]; choice: BrokerChoice; onChange(c: BrokerChoice): void }): JSX.Element   // data-testid="brokerField"
```
Catalog keys (en / ko):

| Key | en | ko |
| --- | --- | --- |
| `broker.field.label` | Broker | 증권사 |
| `broker.field.choose` | Choose a broker | 증권사를 선택하세요 |
| `broker.field.required` | Choose a broker. | 증권사를 선택하세요. |
| `broker.field.manualNote` | Account runs start at Manual: you place the orders at the broker, and the fills come in by themselves. | 계좌 런은 수동 단계로 시작합니다. 주문은 직접 넣고, 체결은 자동으로 들어옵니다. |
| `broker.field.delayedWarning` | This account's last check found delayed prices. Cut-loss stops and alerts need real-time prices. | 이 계좌의 마지막 확인에서 지연 시세가 확인되었습니다. 손절 주문과 알림에는 실시간 시세가 필요합니다. |
| `fillErr.broker-account-unknown`, `vrErr.broker-account-unknown`, `ibErr.broker-account-unknown` | That broker account no longer exists. Choose another. | 선택한 증권사 계좌가 없습니다. 다른 계좌를 선택하세요. |
| `fillErr.broker-ticker-unknown`, `vrErr.…`, `ibErr.…` | The broker does not know this ticker. | 증권사에서 이 종목을 찾지 못했습니다. |
| `fillErr.broker-unreachable`, `vrErr.…`, `ibErr.…` | The broker could not be reached to look up the ticker. Try again. | 종목을 확인하려 했지만 증권사에 연결하지 못했습니다. 다시 시도하세요. |
| `fillErr.broker-off`, `vrErr.…`, `ibErr.…` | Broker accounts are off on this server (no BROKER_SECRET_KEY). | 이 서버에서는 증권사 계좌가 꺼져 있습니다 (BROKER_SECRET_KEY 없음). |

The mPOP choice reads `platform.mpop`, and an account choice reads `accountLabel`.

- [ ] **Step 1: Write the failing tests.**
  - `brokerChoice.test.ts`:
    - `no account means mPOP chosen; accounts mean unset`;
    - `brokerAccountIdOf: unset is missing, mPOP is undefined, an account is its id`;
    - `the delayed warning needs a passed check with delayed prices and a cut-loss above 0`: a check with `prices: 'realtime'`, a failed check, `cutLossPpm: 0` and the mPOP choice each give false.
  - `BrokerField.test.tsx`: `lists mPOP then each account by its label`. With `accountsRoute([...])` of the fixture account, the options read `mPOP (screenshots)` and `Main US · Meritz · ****7801` (`en`), after the placeholder `Choose a broker`.
  - `CreateRunFormBroker.test.tsx`:
    - `with an account, submitting without a choice shows broker.field.required and posts nothing`;
    - `choosing the account posts brokerAccountId`: `stub` POST body `.brokerAccountId` equals the account id;
    - `choosing mPOP posts no brokerAccountId key`;
    - `a delayed account with a cut-loss shows the warning and still posts`;
    - `a 422 broker-ticker-unknown is worded and keeps the form open`.
  - `VrCreateFormBroker.test.tsx` and `IbCreateFormBroker.test.tsx`: the same three cases (required, posts the id, mPOP posts no key), plus `a 404 broker-account-unknown is worded`.
  - Add `'createRun sends brokerAccountId only when given'` to `apps/web/src/api.test.ts`, `apps/web/src/api.vr.test.ts` and `apps/web/src/api.ib.test.ts` (one test each, additions only).
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/web/src/components/forms apps/web/src/components/vr apps/web/src/components/ib apps/web/src/api.test.ts apps/web/src/api.vr.test.ts apps/web/src/api.ib.test.ts`.
- [ ] **Step 3: Implement.** Put the field directly above the ticker in each form. The note shows under it when an account is chosen. The warning is MR only, under the cut-loss input. Then add `accountsRoute([])` to the existing stubs that need it.
- [ ] **Step 4: Run the tests and see them pass,** then `bun test apps/web` and `bun run typecheck`. `apps/web/src/catalog.test.ts` passes (order and parity).
- [ ] **Step 5: Write the docs** as listed; run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/web docs/agentic_dev/platforms/web.md`, then `git commit -m "feat: the Broker field on the three create forms"`.

---

### Task 4: Brokers package: the fake platform grows (parallel with Tasks 5, 6, 7 and 8)

**Files:**
- Modify: `packages/brokers/src/fake/fake.ts`; create `packages/brokers/src/fake/fake-cues.ts` (the cue functions) and `packages/brokers/src/fake/fake-stream.ts` (the fake notice stream).
- Modify: `packages/brokers/src/index.ts`.
- Test: create `packages/brokers/test/fake-cues.test.ts`, `packages/brokers/test/fake-stream.test.ts`.
- Docs: `docs/agentic_dev/platforms/interface-and-registry.md`, `## The fake platform` (the cues, the stream, the day roll).

**Interfaces:**
- Consumes: Task 1's types.
- Produces:
```ts
// packages/brokers/src/fake/fake.ts
export interface FakeSeed { /* as now */ history?: OrderState[]; fees?: Record<string, bigint> }   // fees by order number, myriadths
export interface FakeBroker { seed: FakeSeed; calls: string[]; opened: AccountSecrets[]; streams: FakeStream[] }
// packages/brokers/src/fake/fake-cues.ts
export function fakeOwnerOrder(b: FakeBroker, o: { orderNo: string; orderDate: ISODate; ticker: string; orderExchange?: string; side: Side; type: OrderType; price: bigint | null; shares: number; placedAt: string }): OrderState
export function fakeOwnerReservation(b: FakeBroker, r: { reservationNo: string; date: ISODate; ticker: string; side: Side; type: OrderType; price: bigint | null; shares: number; firstDay: ISODate; lastDay: ISODate }): ReservationState
export function fakeFill(b: FakeBroker, orderNo: string, fills: { execNo: string; shares: number; price: bigint; filledAt: string }[], fee?: bigint): void
export function fakeCancel(b: FakeBroker, orderNo: string): void          // the rest cancelled, as Meritz shows it (a confirmed cancel row)
export function fakeRefuse(b: FakeBroker, orderNo: string, reason: string): void
export function fakeRollDay(b: FakeBroker): void                           // today's orders move to history (the Korea date turns), losing fee and feeParts
// packages/brokers/src/fake/fake-stream.ts
export interface FakeStream { handlers: NoticeHandlers; closed: boolean }
export function fakeNotice(b: FakeBroker, n: OrderNotice): void            // to every open stream
export function fakeDropStreams(b: FakeBroker): void                       // state('down') then, on the next notices() call, a fresh stream
```
`fakeFill` updates the order's `filledShares`, `filledAmount`, `avgFillPrice` and `fee`, and its status by `orderStatusOf`'s rules. It appends executions with `filledAtMs` from `meritzInstant`. The fake session's `notices(h)` exists only when `deps.WebSocket` is given (any value), as on Meritz; it records `'notices'` in `calls`.

- [ ] **Step 1: Write the failing tests.**
  - `fake-cues.test.ts`:
    - `an owner order shows in todayOrders, open, with its parsed time`;
    - `fakeFill fills partly then fully and sets the fee`: 6 of 10 gives `partly`, 10 of 10 gives `filled`, `fee` `512n`, and `executions` has three rows;
    - `fakeRollDay moves today's orders to history, where ordersBetween finds them by order date, with fee null`;
    - `fakeCancel leaves the filled shares and marks the order cancelled`;
    - `an owner reservation shows in reservations for overlapping dates`;
    - `the fake platform offers no way to place, change or cancel an order`: the fake session's keys equal the `PlatformSession` method names (`check`, `cash`, `holdings`, `resolve`, `todayOrders`, `ordersBetween`, `executions`, `reservations`, `notices`, `close`), and `Object.keys` of the package's fake exports contain no `place`, `modify` or `cancelOrder`.
  - `fake-stream.test.ts`:
    - `a notice reaches every open stream`;
    - `a dropped stream reports down and a new notices() call reports up`;
    - `close() closes the stream and records close`;
    - `no WebSocket in deps means no notices method`.
- [ ] **Step 2: Run them and see them fail.** `bun test packages/brokers/test/fake-cues.test.ts packages/brokers/test/fake-stream.test.ts`.
- [ ] **Step 3: Implement**, keeping `fake.ts` under 300 lines.
- [ ] **Step 4: Run them and see them pass,** then `bun test packages/brokers` and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add packages/brokers docs/agentic_dev/platforms/interface-and-registry.md`, then `git commit -m "feat: the fake platform plays owner orders, fills, reservations and notices"`.

---

### Task 5: Telegram: the broker texts, the routing keyboard and the `bk:` branch (parallel with Tasks 4, 6, 7 and 8)

**Files:**
- Create: `packages/telegram/src/i18n-broker.ts` (`BROKER_CATALOG`), `packages/telegram/src/broker.ts` (renderers and the keyboard).
- Modify: `packages/telegram/src/i18n.ts` (spread), `packages/telegram/src/bot.ts` (`BotDeps.onBrokerAction?`, the branch), `packages/telegram/package.json` (`"./broker": "./src/broker.ts"`).
- Test: create `packages/telegram/test/i18n-broker.test.ts` (the shape of `packages/telegram/test/i18n-split-holds.test.ts`), `packages/telegram/test/broker.test.ts`, `packages/telegram/test/bot-broker.test.ts`.
- Docs: create `docs/agentic_dev/platforms/telegram.md` (`## The bk: branch`, `## The routing ask`, `## The fills-waiting line`, `## The photo refusal`, each with its exact en text) and its row in `docs/agentic_dev/platforms/README.md`.

**Interfaces:**
- Consumes: nothing new.
- Produces:
```ts
// packages/telegram/src/broker.ts
export interface RouteQuestion { account: string; orderNo: string; side: 'buy' | 'sell'; shares: number; ticker: string; price: string }   // price: '$20.15'
export function renderRouteQuestion(q: RouteQuestion, lang: Lang): string
export function buildBrokerRouteKeyboard(orderId: number, runs: readonly { id: number; name: string }[], lang: Lang): { inline_keyboard: { text: string; callback_data: string }[][] }   // one row per run, `bk:f:<orderId>:<runId>`, then Personal `bk:f:<orderId>:0`
export function renderFillsWaiting(v: { runId: number; ticker: string; n: number; platform: string }, lang: Lang): string
export type RouteAnswer =
  | { kind: 'run'; orderNo: string; runId: number; name: string; n: number } | { kind: 'personal'; orderNo: string }
  | { kind: 'already-run'; orderNo: string; runId: number; name: string } | { kind: 'already-personal'; orderNo: string }
  | { kind: 'stale'; orderNo: string; ticker: string } | { kind: 'failed'; orderNo: string }
export function renderRouteAnswer(a: RouteAnswer, lang: Lang): string
export function platformName(platform: string, lang: Lang): string   // 'meritz' → Meritz / 메리츠증권; anything else: the id
// packages/telegram/src/bot.ts
export interface BotDeps { /* as now */ onBrokerAction?(chatId: string, cbData: string): Promise<void> | void }   // every callback whose data starts with `bk:`
```
`BROKER_CATALOG` (en / ko); placeholders must match across languages:

| Key | en | ko |
| --- | --- | --- |
| `broker-fills-waiting-one` | Run #{id} {ticker}: 1 {platform} fill waits in Pending | 런 #{id} {ticker}: {platform} 체결 1건이 확인 대기 탭에서 기다립니다 |
| `broker-fills-waiting` | Run #{id} {ticker}: {n} {platform} fills wait in Pending | 런 #{id} {ticker}: {platform} 체결 {n}건이 확인 대기 탭에서 기다립니다 |
| `broker-route-question` | {account}: {side} {shares} sh {ticker} @ {price}, order {orderNo}. Several runs trade {ticker}: which run are these fills for? Personal books them to no run. | {account}: {ticker} {shares}주 {side} @ {price}, 주문 {orderNo}. {ticker}를 거래하는 런이 여럿입니다. 이 체결은 어느 런의 것인가요? '개인'을 누르면 어느 런에도 기록하지 않습니다. |
| `broker-side-buy` | bought | 매수 |
| `broker-side-sell` | sold | 매도 |
| `broker-route-btn-run` | Run #{id} {name} | 런 #{id} {name} |
| `broker-route-btn-personal` | Personal | 개인 |
| `broker-route-to-run` | Order {orderNo} goes to Run #{id} {name}. Fills waiting in Pending: {n}. | 주문 {orderNo}을(를) 런 #{id} {name}에 넣었습니다. 확인 대기 체결: {n}건. |
| `broker-route-personal` | Order {orderNo} is Personal: it is booked to no run. | 주문 {orderNo}은(는) 개인 거래로 두었습니다. 어느 런에도 기록하지 않습니다. |
| `broker-route-already-run` | Order {orderNo} was already given to Run #{id} {name}. | 주문 {orderNo}은(는) 이미 런 #{id} {name}에 넣었습니다. |
| `broker-route-already-personal` | Order {orderNo} was already kept as Personal. | 주문 {orderNo}은(는) 이미 개인 거래로 두었습니다. |
| `broker-route-stale` | That answer no longer fits order {orderNo}: the run is closed or no longer trades {ticker}. Answer on a run's Broker panel. | 주문 {orderNo}에 그 답을 쓸 수 없습니다. 런이 닫혔거나 더 이상 {ticker}를 거래하지 않습니다. 런의 증권사 패널에서 답하세요. |
| `broker-route-failed` | Order {orderNo} could not be routed. Try again from a run's Broker panel. | 주문 {orderNo}을(를) 배정하지 못했습니다. 런의 증권사 패널에서 다시 시도하세요. |
| `broker-photo-refused` | Run #{id} gets its fills from {platform}. | 런 #{id}은(는) {platform}에서 체결을 받습니다. |
| `broker-platform-meritz` | Meritz | 메리츠증권 |

- [ ] **Step 1: Write the failing tests.**
  - `i18n-broker.test.ts`: `the broker catalog has exactly these keys` (the sorted list above); `every broker entry is non-empty in en and ko with equal placeholders` (through `catalogEntry`).
  - `broker.test.ts`:
    - `renderFillsWaiting words one fill and several`: `{ runId: 7, ticker: 'SOXL', n: 1, platform: 'meritz' }` in `en` is exactly `Run #7 SOXL: 1 Meritz fill waits in Pending`; `n: 3` is `Run #7 SOXL: 3 Meritz fills wait in Pending`; `ko` with `n: 3` is `런 #7 SOXL: 메리츠증권 체결 3건이 확인 대기 탭에서 기다립니다`.
    - `the route keyboard has one row per run and Personal last`: `buildBrokerRouteKeyboard(41, [{ id: 7, name: 'TQQQ A' }, { id: 9, name: 'TQQQ B' }], 'en')` gives three rows, with data `bk:f:41:7`, `bk:f:41:9`, `bk:f:41:0` and texts `Run #7 TQQQ A`, `Run #9 TQQQ B`, `Personal`. Every `callback_data` is at most 64 bytes for the order id `2147483647` and the run id `2147483647`.
    - `renderRouteQuestion fills every placeholder`: en, the values table's MR order, `Main US · Meritz · ****7801: sold 10 sh TQQQ @ $60.00, order 1741400. Several runs trade TQQQ: which run are these fills for? Personal books them to no run.`
    - `renderRouteAnswer words each kind`: one assertion per kind, in `en`.
  - `bot-broker.test.ts` (drive `createBot` through the update handler the way existing bot tests do; read `packages/telegram/test/` for the helper):
    - `a bk: press takes the keyboard off and reaches onBrokerAction even when the chat is blocked`: `blocked` answers true; `onBrokerAction` is called with `('<chat>', 'bk:f:41:7')`; `editMessageReplyMarkup` is called once; `onConfirm` is never called.
    - `a bk: press with no onBrokerAction does nothing else`: `onConfirm` is not called.
- [ ] **Step 2: Run them and see them fail.** `bun test packages/telegram/test/i18n-broker.test.ts packages/telegram/test/broker.test.ts packages/telegram/test/bot-broker.test.ts`.
- [ ] **Step 3: Implement.** Put the branch right after `sc:`:
  ```ts
  } else if (data.startsWith('bk:')) {
    // A routing answer counts once: its buttons come off first, and a parked screenshot does not matter to it.
    try { await ctx.editMessageReplyMarkup() } catch (e) { console.error('[bot] removing the routing question buttons failed:', String(e)) }
    await deps.onBrokerAction?.(chatId, data)
  }
  ```
- [ ] **Step 4: Run them and see them pass,** then `bun test packages/telegram` and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add packages/telegram docs/agentic_dev/platforms`, then `git commit -m "feat: broker texts, the routing keyboard and the bk: branch"`.

---

### Task 6: Account runs on the server: create, sessions, `runsUsing` and removal (parallel with Tasks 4, 5, 7 and 8)

**Files:**
- Create: `apps/server/src/domain/broker/run-broker.ts` (`RunBrokerRefusal`, `brokerAccountIdOf`, `makeRunBrokerCreate`).
- Create: `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `BrokerWiringDeps`, `BrokerWiring`: in this task `{ accounts, runCreate }`).
- Modify: `apps/server/src/wire/broker/sessions.ts`:
  - `drop` becomes `async` and awaits the cached promise and `close()`;
  - add `closeAll()`;
  - the account's own `PlatformDeps.WebSocket` passes through when given.
- Modify: `apps/server/src/wire/broker/accounts.ts`:
  - `BrokerAccounts.sessions: BrokerSessions | null`;
  - `remove`, after `runsUsing`, deletes an account without records and otherwise calls `retire` (decision 17), then drops the session; both answer as a removal;
  - the deps gain `hasRecords`; the create check (`check`) uses `list`, so a retired account is 404.
- Modify: `apps/server/src/http/app.ts` (`HttpDeps.runBroker?: RunBrokerCreate`), `apps/server/src/http/routes/runs-create.ts`, `apps/server/src/http/routes/vr.ts`, `apps/server/src/http/routes/ib.ts`. Each create calls `prepareBroker` (a helper in `run-broker.ts`) and maps `RunBrokerRefusal`.
- Modify: `apps/server/src/domain/vr/repo-types.ts` (`NewVrRun.brokerAccountId?`), `apps/server/src/domain/ib/repo-types.ts` (`NewIbRun.brokerAccountId?`), `apps/server/src/db/repos-mr-runs.ts`, `apps/server/src/db/repos-vr.ts`, `apps/server/src/db/repos-ib.ts`. Each `create` transaction inserts `run_brokers` when the id is given.
- Modify: `apps/server/src/main.ts`. The broker block (the comment and `makeBrokerAccounts({...})`) becomes `const broker = makeBrokerWiring({ repos, env, send, lang: live.lang })`, placed after `send`, and `createApp` gets `brokerAccounts: broker.accounts, runBroker: broker.runCreate`. That is a net loss of lines.
- Modify (fakes pass the new field through): `apps/server/test/http-fakes.ts`, `apps/server/test/vr-fakes.ts`, `apps/server/test/ib-fakes.ts`, only if typecheck asks.
- Test: create `apps/server/test/run-broker-create.test.ts`, `apps/server/test/http-runs-broker.test.ts`, `apps/server/test/db-run-broker-create.test.ts`, `apps/server/test/broker-sessions-close.test.ts`, `apps/server/test/broker-accounts-remove.test.ts`, `apps/server/test/broker-wiring.test.ts`.
- Docs: `docs/agentic_dev/platforms/account-runs.md` (`## Creating an account run`, with the codes; `## Removing an account retires it when it has history`); `docs/agentic_dev/platforms/accounts-and-secrets.md` (`drop` closes the session; `runsUsing` is real; retiring wipes the secrets and the token; the PR 1 known limits that this task closes are removed); `docs/agentic_dev/platforms/routes.md` (`DELETE` deletes or retires).

**Interfaces:**
- Consumes: Task 1's `close()`; Task 2's `RunBrokerRepo`, `NewRun.brokerAccountId`; `resolveCached` (`apps/server/src/domain/broker/symbols.ts`).
- Produces:
```ts
// apps/server/src/domain/broker/run-broker.ts
export class RunBrokerRefusal extends Error { constructor(readonly status: 400 | 404 | 422 | 502 | 503, readonly code: string) }
export function brokerAccountIdOf(body: unknown): number | undefined                    // throws RunBrokerRefusal(400, 'invalid brokerAccountId')
export interface RunBrokerCreate { check(accountId: number, ticker: string): Promise<void> }   // refusal or nothing; caches the symbol
export function makeRunBrokerCreate(deps: { accountRepo: Pick<BrokerAccountRepo, 'list'>; symbolRepo: BrokerSymbolRepo; sessions: BrokerSessions }): RunBrokerCreate
export async function prepareBroker(runBroker: RunBrokerCreate | undefined, body: unknown, ticker: string): Promise<number | undefined>   // undefined: mPOP
// apps/server/src/wire/broker/sessions.ts
export interface BrokerSessions { session(account: BrokerAccountRow): Promise<PlatformSession>; drop(accountId: number): Promise<void>; closeAll(): Promise<void> }
// apps/server/src/wire/broker/wiring.ts
export interface BrokerWiringDeps {
  repos: BrokerWiringRepos                                  // brokerAccountRepo, brokerSymbolRepo, runBrokerRepo (later tasks widen it)
  env: Pick<EnvConfig, 'brokerSecretKey' | 'telegram'>      // never logged
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  registry?: Registry; fetch?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void
  WebSocket?: WebSocketCtor                                 // production: globalThis.WebSocket
}
export interface BrokerWiring { accounts: BrokerAccounts; runCreate: RunBrokerCreate | undefined }   // undefined: no key
export function makeBrokerWiring(deps: BrokerWiringDeps): BrokerWiring
```
`check` finds the account with `list()`, or 404 `broker-account-unknown`. It refuses with 503 `broker-off` when the platform has no `open`. It maps a `SecretsUnreadable` or a thrown `resolve` to 502 `broker-unreachable`, and a null symbol to 422 `broker-ticker-unknown`.

- [ ] **Step 1: Write the failing tests.**
  - `run-broker-create.test.ts` (fake platform through `makeRegistry([fakePlatform(fake), mpopPlatform])`, in-memory repos):
    - `brokerAccountIdOf: absent is undefined; 0, -1, 1.5 and '3' are refused 400`;
    - `a known account and a resolvable ticker pass and cache the symbol`: `broker_symbols` gets `SOXL`, and `fake.calls` has `resolve:SOXL` once over two checks;
    - `an unknown or retired account is 404 broker-account-unknown`;
    - `an unresolvable ticker is 422 broker-ticker-unknown`;
    - `a session that cannot open or a resolve that throws is 502 broker-unreachable` (`seed.fail: 'unreachable'`);
    - `prepareBroker with no service and an account id is 503 broker-off`.
  - `http-runs-broker.test.ts` (in-memory app):
    - `each create route writes the account id it was given`: MR, VR and IB with `brokerAccountId`. The fake run repo saw `brokerAccountId`, and the response is 201.
    - `each create route refuses before writing`: with `NOPE`, each route is 422 `broker-ticker-unknown`, and the fake repo saw no create.
    - `a create with no brokerAccountId is unchanged`: no service call is made.
  - `db-run-broker-create.test.ts` (`describeIf`):
    - `a run and its broker link are written together`: for MR, VR and IB, `runBrokerRepo.get(id)` is `{ accountId, level: 'manual' }`.
    - `a duplicate name writes no link`: the second create throws the name-taken error, and `run_brokers` holds one row.
  - `broker-sessions-close.test.ts`:
    - `drop closes the cached session`: `fake.calls` ends with `close`;
    - `two concurrent session() calls open once`;
    - `closeAll closes every open session`.
  - `broker-accounts-remove.test.ts` (on `makeHarness` in `apps/server/test/broker-accounts-harness.ts`):
    - `remove names the runs that are not closed`: 409 `account-in-use`, with `runs` `[{ id, name }]` leaving out a closed run;
    - `an account with only closed runs is retired: gone from the list, its secrets and token wiped, its session dropped` (`fake.calls` ends with `close`; the answer equals a plain removal's);
    - `an account with no records is deleted as before`.
  - `broker-wiring.test.ts`:
    - `no key means no runCreate and accounts not storable`;
    - `the wiring never logs the env`: capture `log` and `console.log`, then assert that no line contains the key's base64 or `brokerSecretKey`.
- [ ] **Step 2: Run them and see them fail.** Run `bun test apps/server/test/run-broker-create.test.ts apps/server/test/http-runs-broker.test.ts apps/server/test/broker-sessions-close.test.ts apps/server/test/broker-accounts-remove.test.ts apps/server/test/broker-wiring.test.ts`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-run-broker-create.test.ts`.
- [ ] **Step 3: Implement.** In each route, call `prepareBroker(deps.runBroker, body, input.ticker)` after the body checks and before `create`, then pass `brokerAccountId` into the create input. `runsUsing` is `(id) => runBrokerRepo.runsOnAccount(id)` filtered to status not `closed`, mapped to `{ id: runId, name }`. Check `wc -l apps/server/src/main.ts`: it must not grow.
- [ ] **Step 4: Run them and see them pass,** then `bun test`, `bun run typecheck` and the DB suite.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server docs/agentic_dev/platforms`, then `git commit -m "feat: account runs at Manual: create, sessions that close, real runsUsing"`.

---

### Task 7: The broker domain: store, finality, routing and intake (parallel with Tasks 4, 5, 6 and 8)

**Files:**
- Create in `apps/server/src/domain/broker/`:
  - `account-read.ts` (`readAccount`, `readFrom`: the reads of decision 8 and 12, merged);
  - `order-store.ts` (`storeRead`: upserts, first-appearance routes, parent links);
  - `finality.ts` (`finalityOf`, `expiresAt`);
  - `routing.ts` (`candidatesFor`, `answerRoute`);
  - `intake.ts` (`takeIn`);
  - `pending-rows.ts` (`mrRowsOf`, `vrRowsOf`, `ibRowsOf`, `groupFills`);
  - `sync.ts` (`syncAccount`, `SyncResult`).
- Test: create `apps/server/test/broker-domain-fakes.ts` (in-memory `BrokerOrderRepo`, `BrokerFillRepo`, `RunBrokerRepo`), `apps/server/test/broker-account-read.test.ts`, `apps/server/test/broker-finality.test.ts`, `apps/server/test/broker-routing.test.ts`, `apps/server/test/broker-pending-rows.test.ts`, `apps/server/test/broker-sync.test.ts`, `apps/server/test/db-broker-intake.test.ts`.
- Docs:
  - `docs/agentic_dev/platforms/orders-and-fills.md`: `## A sync reads both Korea dates of a session`, `## When an order is final`, `## Owner orders are routed by their candidate runs`, `## The intake writes broker rows into Pending`, `## What the intake skips`.
  - One line each, linking `orders-and-fills.md#the-intake-writes-broker-rows-into-pending`, under the broker-row sections of `docs/agentic_dev/strategies/mr/confirm-checked.md`, `docs/agentic_dev/strategies/vr/confirm-checked.md` and `docs/agentic_dev/strategies/ib/pending.md`.

**Interfaces:**
- Consumes: Task 1's `OrderState`, `Execution`, `ReservationState`, `PlatformSession`; Task 2's repositories, `etClock`; `withRunLock` (`apps/server/src/domain/run-lock.ts`); `sessionCloseOf` (`apps/server/src/domain/ib/order-day.ts`); `brokerOrderTypeText`; `centsFromUsd`; the pending repositories' `insertMany`; `isDuplicateKey`.
- Produces:
```ts
// account-read.ts
export interface AccountRead { orders: OrderState[]; reservations: ReservationState[]; day: ISODate }
export async function readAccount(session: Pick<PlatformSession, 'todayOrders' | 'ordersBetween' | 'reservations'>, day: ISODate, from: ISODate): Promise<AccountRead>   // history from..day+1
export function readFrom(day: ISODate, oldestOpen: ISODate | null, reason: 'sweep' | 'startup'): ISODate   // decision 8: previous trading day or the oldest open order, at most 7 days back; startup: 7 days back
export function sessionDayOf(nowMs: number): ISODate      // the latest New York trading day on or before now
// finality.ts
export type Finality = { final: false } | { final: true; status: 'filled' | 'cancelled' | 'refused' | 'expired' }
export function finalityOf(o: Pick<BrokerOrderRow, 'status' | 'shares' | 'filledShares' | 'type' | 'tradeDate'>, nowMs: number): Finality
// routing.ts
export async function candidatesFor(repos: { runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'> }, accountId: number, ticker: string, tradeDate: ISODate): Promise<AccountRun[]>   // not closed, same ticker, todayEt(createdAt) <= tradeDate
export type AnswerOutcome =
  | { kind: 'now'; route: 'run'; runId: number; written: number } | { kind: 'now'; route: 'personal' }
  | { kind: 'before'; route: 'run' | 'personal'; runId: number | null } | { kind: 'stale' } | { kind: 'no-ask' }
export async function answerRoute(deps: IntakeDeps, orderId: number, to: { route: 'run'; runId: number } | { route: 'personal' }): Promise<AnswerOutcome>
// pending-rows.ts
export interface FillGroup { firstFillId: number; side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate; feeCents: number | null }   // known fee: cents on the first group, 0 on later ones; unknown: null on every group
export function groupFills(order: BrokerOrderRow, fills: readonly BrokerFillRow[]): FillGroup[]    // per price and New York day; known fee = fee set and feeShares === filledShares (decision 21)
export function mrRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewPending[]
export function vrRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewVrPending[]
export function ibRowsOf(runId: number, order: BrokerOrderRow, groups: readonly FillGroup[]): NewIbPending[]
// intake.ts
export interface IntakeDeps {
  repos: { brokerOrderRepo: BrokerOrderRepo; brokerFillRepo: BrokerFillRepo; runBrokerRepo: RunBrokerRepo; pendingRepo: Pick<PendingRepo, 'insertMany'>; vrPendingRepo: Pick<VrPendingRepo, 'insertMany'>; ibPendingRepo: Pick<IbPendingRepo, 'insertMany'> }
  log: (line: string) => void
}
export async function takeIn(deps: IntakeDeps, order: BrokerOrderRow, runId: number): Promise<number>   // rows written; 0 when skipped or taken before
// sync.ts
export interface SyncResult { final: number; waiting: { runId: number; ticker: string; n: number }[]; asks: { orderId: number }[] }
export async function syncAccount(deps: IntakeDeps & { now: () => number }, account: Pick<BrokerAccountRow, 'id' | 'platform'>, session: Pick<PlatformSession, 'todayOrders' | 'ordersBetween' | 'reservations' | 'executions'>, reason: 'sweep' | 'startup'): Promise<SyncResult>
```
The rules are pinned in the tests below:
- `takeIn` writes `broker_fills` at finality whatever the route (`putMany`).
- It writes pending rows only for route `run`, under `withRunLock(runId)`, and only when `markTaken` wins.
- Row shapes are the PR 2 contract:
  - MR: `captureId: null`, `bucketIdx: null`, `status: 'pending'`.
  - VR: `dateRead: true`, `dupPrice: null`, `orderType: brokerOrderTypeText(side, type)`, `orderedShares: order.shares`, `orderTime: etClock(placedAt)` or null, `orderPrice` = the price, or null for `market`, `moc` and `moo`.
  - IB: `dateRead: true`, `dupPrice: null`, `orderPrice` as for VR.
- The strategy comes from `runsOnAccount`'s `strategyKey` (`mean-reversion`, `value-rebalancing`, `infinite-buying`).
- A duplicate key on `*_broker_fill_unique` counts as already written.

`syncAccount` works in this order:
1. `readAccount` from `readFrom(...)`.
2. `storeRead`: a new order gets `origin: 'owner'`, the route of decision 7 and `placedAt` from `placedAtMs`; a known order gets its status and filled shares; a row with a non-null `fee` stores `fee` and `feeShares` (decision 21); a non-empty `orderExchange` replaces `''`.
3. Each order not final that is now final gets `update(..., { final: true })`.
4. For each final untaken order, read `executions` once and `putMany`, then by route:
   - `run`: `takeIn`, which claims the order with `markTaken` itself;
   - `wait` with fills: `setRoute(..., 'asked')`, added to `asks`, left untaken (the answer's `takeIn` or Personal claims it);
   - `wait` without fills: `setRoute(..., 'none')`, then `markTaken`;
   - `none` and `personal`: `markTaken`.

- [ ] **Step 1: Write the failing tests.**
  - `broker-account-read.test.ts` (fake platform):
    - `a sync reads today's orders and the history from the trading day before, keeping one row per order`: an order in today's list and history (status differs) keeps today's status; one only in history is kept. The calls are `todayOrders`, `ordersBetween:2026-12-17:2026-12-19` and `reservations:2026-12-04:2026-12-19`.
    - `readFrom`: an older order not final widens the window, at most 7 days; `startup` gives `2026-12-11`.
    - `sessionDayOf`: `2026-12-18T21:20:00Z` gives `2026-12-18`; a Saturday instant gives the Friday.
  - `broker-finality.test.ts`, one case per rule:
    - filled 10 of 10 is final `filled`; 0 of 0 is not final;
    - Meritz `cancelled` or `refused` is final;
    - a LOC at `2026-12-18T21:19:59Z` is not final and at `21:20:00Z` is `expired`;
    - a limit at 16:20 is not final and at 20:00 NY is `expired`;
    - on the early close `2026-12-24`, a LOC expires at 13:20 NY;
    - an order dated before today's New York day is `expired`.
  - `broker-routing.test.ts`:
    - `an owner order is routed by its candidate runs: one, two or none`: one account run on TQQQ gives route `run` with its id; two give `wait` and no run; none (only the mPOP `TQQQ M` trades it) gives `none`.
    - `a closed run is not a candidate`.
    - `an order from a day before the run was created is not routed to it`: run created `2026-12-18T15:00:00Z`, order dated `2026-12-17` gives `none`; dated `2026-12-18` gives `run`.
    - `the first answer wins and a second is told the stored route`: `answerRoute(..., { route: 'run', runId: B })` gives `now` with `written: 2`, a second answer with A gives `before` with B, and the pending repo got two rows for B only.
    - `an answer for a run that is no longer a candidate is stale and writes nothing`.
    - `Personal writes no row and keeps no run`.
  - `broker-pending-rows.test.ts`:
    - `a final order becomes one pending row per order and price, shares summed, the fee on the first`: the MR order of the values table gives two MR rows, `{ shares: 6, price: 600_000n, fee: 5, brokerFillId: <exec 1 id> }` and `{ shares: 4, price: 600_500n, fee: 0, brokerFillId: <exec 3 id> }`, both with `filledOn: '2026-12-18'`, `captureId: null`, `bucketIdx: null`.
    - `later rows of an order with a known fee carry 0`; with local costs (`552n`) the first row is 6.
    - `a fee seen at fewer filled shares than the final count is unknown, and every row's fee is null`: `feeShares` 6, `filledShares` 10.
    - `history rows bring no fee`: an order stored only from history has every row `null`, and one log line names it.
    - `VR rows carry the order columns`: the VR order gives `orderType: '매수/LOC'`, `orderPrice: 200_000n`, `orderedShares: 3`, `orderTime: '09:40:05'`, `dateRead: true`, `dupPrice: null`, `fee: 3`.
    - `market, MOC and MOO rows store a null order price on VR and IB`.
    - `fee rounding is half up to cents and zero stays zero`: `150n` gives 2, `149n` gives 1, `0n` gives 0.
    - `a group splits by New York day`.
  - `broker-sync.test.ts` (fake platform, in-memory fakes):
    - `an owner order on a run's ticker is stored with origin owner and the run's id at once`.
    - `a filled order's fills reach Pending in one sync and the result names the run`: `waiting` is `[{ runId, ticker: 'SOXL', n: 1 }]`.
    - `a second sync of a taken order writes nothing`: no new pending rows, and `executions` is not read again.
    - `an open order is not taken in, and the LOC rest expires at 16:20 with its partial fills taken in`.
    - `two candidate runs: no rows, one ask once the order is final with fills, and no second ask on the next sync`.
    - `an order of type other, a fractional order and an order whose run is closed are stored and not taken in, with one log line each`.
    - `an owner reservation is stored, and its daily order links to it only when one reservation matches`.
  - `db-broker-intake.test.ts` (`describeIf`, real repositories):
    - `takeIn writes MR, VR and IB rows that the pending views read as broker rows`: after `takeIn`, `pendingEvidence('vr', rows, repos)` gives `BrokerEvidence` for the VR row.
    - `a racing second takeIn writes nothing`: two `takeIn` calls under `Promise.all` give rows `[2, 0]` in some order.
- [ ] **Step 2: Run them and see them fail.** Run `bun test apps/server/test/broker-account-read.test.ts apps/server/test/broker-finality.test.ts apps/server/test/broker-routing.test.ts apps/server/test/broker-pending-rows.test.ts apps/server/test/broker-sync.test.ts`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-broker-intake.test.ts`.
- [ ] **Step 3: Implement**, each file under 300 lines. Status mapping from `OrderState.status`: `open`→`open`, `partly`→`partly`, `filled`→`filled`, `cancelled`→`cancelled`, `refused`→`refused`. The trade date is `todayEt(new Date(placedAtMs))`, falling back to the order date.
- [ ] **Step 4: Run them and see them pass,** then `bun test`, the DB suite and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** check that `docs/agentic_dev/strategies/ib/confirm-checked.md` is untouched. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server/src/domain/broker apps/server/test docs/agentic_dev`, then `git commit -m "feat: broker orders become final, are routed and are taken into Pending"`.

---

### Task 8: Web: the Broker panel, no upload on account runs, the `broker` fill badge (parallel with Tasks 4, 5, 6 and 7)

**Files:**
- Create: `apps/web/src/api.runBroker.types.ts` (wire types), `apps/web/src/api.runBroker.ts` (`runBrokerApi`: `get`, `answer`), `apps/web/src/components/broker/useRunBroker.ts`, `apps/web/src/components/broker/BrokerPanel.tsx`, `apps/web/src/components/broker/BrokerOrderList.tsx`, `apps/web/src/components/broker/BrokerAskList.tsx`, `apps/web/src/components/broker/brokerPanelText.ts`.
- Modify: `apps/web/src/pages/RunDetail.tsx`, `apps/web/src/pages/VrRun.tsx`, `apps/web/src/pages/IbRun.tsx` (the panel card under the banners, and no Upload when `broker` is not null), `apps/web/src/components/RunHeader.tsx` and `apps/web/src/components/ib/IbRunHeader.tsx` (hide Upload when their `onUpload` is absent, if they do not already).
- Modify: `apps/web/src/api.run.types.ts` (MR fill `source` gains `'broker'`), `apps/web/src/components/FillTable.tsx` and `apps/web/src/viewmodels.ts` (`fillSourceTone('broker')`), `apps/web/src/components/vr/VrFillsPanel.tsx` (a `broker` badge), `apps/web/src/components/ib/IbRunDayDetail.tsx` (reads `ib.fillSource.broker`).
- Modify: the upload dialog's error words. Find the prefix it passes to `errorText`, and add `<prefix>.account-run`.
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`.
- Test: create `apps/web/src/components/broker/BrokerPanel.test.tsx`, `apps/web/src/components/broker/useRunBroker.test.ts`, `apps/web/src/api.runBroker.test.ts`, `apps/web/src/pages/RunDetailBroker.test.tsx`, `apps/web/src/pages/VrRunBroker.test.tsx`, `apps/web/src/pages/IbRunBroker.test.tsx`, `apps/web/src/components/FillTableBroker.test.tsx`; and a fixture, `apps/web/src/testing/runBroker.ts`.
- Docs: `docs/agentic_dev/platforms/web.md` (`## The Broker panel`, `## Account run pages have no upload`, `## The broker fill badge`).

**Interfaces:**
- Consumes (the contract Task 11 serves):
```ts
// apps/web/src/api.runBroker.types.ts
export type BrokerOrderStatusDto = 'asked' | 'sending' | 'open' | 'partly' | 'filled' | 'cancelling' | 'cancelled' | 'refused' | 'expired' | 'unknown'
export interface BrokerOrderDto { id: number; brokerOrderNo: string | null; tradeDate: string; side: 'buy' | 'sell'; type: 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo' | 'other'; price: string | null; shares: number; filledShares: number; status: BrokerOrderStatusDto; origin: 'app' | 'owner' | 'adopted'; placedAt: string | null }   // price: myriadths as a string (jsonBig); placedAt: 'YYYY-MM-DD HH:MM:SS' UTC
export interface BrokerReservationDto { id: number; brokerOrderNo: string | null; side: 'buy' | 'sell'; type: BrokerOrderDto['type']; price: string | null; shares: number; filledShares: number; startsOn: string | null; endsOn: string | null; status: BrokerOrderStatusDto }
export interface BrokerAskDto { orderId: number; brokerOrderNo: string | null; ticker: string; side: 'buy' | 'sell'; filledShares: number; avgPrice: string }   // avgPrice: myriadths string
export interface RunBrokerDto { account: { id: number; nickname: string; platform: string; accountLast4: string }; level: 'manual' | 'semi' | 'full'; live: 'up' | 'down' | 'off'; orders: BrokerOrderDto[]; reservations: BrokerReservationDto[]; asks: BrokerAskDto[] }
export interface RouteAnswerDto { answered: 'now' | 'before'; route: 'run' | 'personal'; runId: number | null }
// GET  /api/runs/:id/broker                 → 200 { broker: RunBrokerDto | null } | 404 { error: 'not found' }
// POST /api/runs/:id/broker/asks/:orderId   body { to: 'run' | 'personal' } → 200 RouteAnswerDto | 400 { error: 'invalid to' } | 404 { error: 'not found' } | 409 { error: 'route-stale' }
```
- Produces:
```ts
// apps/web/src/api.runBroker.ts
export function createRunBrokerApi(http?: Http): { get(runId: number): Promise<RunBrokerDto | null>; answer(runId: number, orderId: number, to: 'run' | 'personal'): Promise<RouteAnswerDto> }   // get: any answer without a `broker` object is null
export const runBrokerApi: ReturnType<typeof createRunBrokerApi>
// apps/web/src/components/broker/useRunBroker.ts
export function useRunBroker(runId: number): { broker: RunBrokerDto | null; reload(): Promise<void> }   // reloads on focus (useRefreshOnFocus)
// apps/web/src/components/broker/BrokerPanel.tsx
export function BrokerPanel(props: { runId: number; broker: RunBrokerDto; onChanged(): void }): JSX.Element   // data-testid="brokerPanel"
```
Catalog keys (en / ko):

| Key | en | ko |
| --- | --- | --- |
| `broker.panel.title` | Broker | 증권사 |
| `broker.panel.account` | Account | 계좌 |
| `broker.panel.level` | Level | 자동화 단계 |
| `broker.level.manual` | Manual | 수동 |
| `broker.level.semi` | Semi-automatic | 반자동 |
| `broker.level.full` | Full automatic | 완전 자동 |
| `broker.panel.live` | Live connection | 실시간 연결 |
| `broker.live.up` | up | 연결됨 |
| `broker.live.down` | down | 끊김 |
| `broker.live.off` | off | 꺼짐 |
| `broker.panel.orders` | Today's orders | 오늘의 주문 |
| `broker.panel.noOrders` | No broker orders today. | 오늘 증권사 주문이 없습니다. |
| `broker.panel.orderLine` | {side} {shares} sh {type} {price} · filled {filled} · {status} · by {origin} | {side} {shares}주 {type} {price} · 체결 {filled}주 · {status} · {origin} |
| `broker.panel.reservations` | Reservations | 예약 주문 |
| `broker.panel.noReservations` | No reservations. | 예약 주문이 없습니다. |
| `broker.panel.reservationLine` | {side} {shares} sh {type} {price} · {first} to {last} · filled {filled} | {side} {shares}주 {type} {price} · {first} ~ {last} · 체결 {filled}주 |
| `broker.panel.asks` | Which run? | 어느 런의 주문인가요? |
| `broker.panel.askLine` | Order {orderNo}: {side} {shares} sh {ticker} @ {price} | 주문 {orderNo}: {ticker} {shares}주 {side} @ {price} |
| `broker.panel.askThisRun` | This run | 이 런 |
| `broker.panel.askPersonal` | Personal | 개인 |
| `broker.panel.answeredBefore` | Already answered. | 이미 답했습니다. |
| `broker.err.route-stale` | This order can no longer go to this run. | 이 주문은 더 이상 이 런에 넣을 수 없습니다. |
| `broker.side.buy` / `broker.side.sell` | Buy / Sell | 매수 / 매도 |
| `broker.status.asked` … `broker.status.unknown` | asked, sending, open, partly filled, filled, cancelling, cancelled, refused, expired, unknown | 승인 대기, 전송 중, 미체결, 부분 체결, 체결, 취소 중, 취소됨, 거부됨, 만료, 알 수 없음 |
| `broker.origin.owner` / `.app` / `.adopted` | you / the app / adopted | 직접 / 앱 / 인계됨 |
| `broker.type.limit` / `.market` / `.loc` / `.moc` / `.loo` / `.moo` / `.other` | Limit / Market / LOC / MOC / LOO / MOO / Other | 지정가 / 시장가 / LOC / MOC / LOO / MOO / 기타 |
| `fillSourceBroker` | broker | 증권사 |
| `ib.fillSource.broker` | broker | 증권사 |
| `<upload prefix>.account-run` | This run gets its fills from its broker account: screenshots are off. | 이 런은 증권사 계좌에서 체결을 받습니다. 스크린샷은 꺼져 있습니다. |

A market order's price shows as `broker.type.market` with no price.

- [ ] **Step 1: Write the failing tests.**
  - `api.runBroker.test.ts`: `get reads the broker object, and null for { broker: null }, [] or an object without broker`; `answer posts { to } to the ask's address`.
  - `BrokerPanel.test.tsx` (the fixture `runBroker({...})`):
    - `shows the account label, Manual and the live state`: the text has `Main US · Meritz · ****7801`, `Manual` and `off`.
    - `lists today's orders with status and who placed them`: `Buy 3 sh LOC $20.00 · filled 3 · filled · by you`.
    - `lists reservations when there are some, and says none otherwise`.
    - `an ask has This run and Personal; pressing This run posts and reloads`: the POST body is `{ to: 'run' }`, and `onChanged` is called.
    - `a 409 route-stale is worded`.
    - `no level dropdown, no dry run, no cancel button`: no `select` and no button other than the ask buttons.
  - `RunDetailBroker.test.tsx`, `VrRunBroker.test.tsx`, `IbRunBroker.test.tsx`, each with two cases:
    - `an account run shows the Broker panel and no Upload button`: `GET /api/runs/<id>/broker` answers the fixture;
    - `an mPOP run shows no panel and keeps Upload`: it answers `{ broker: null }`.
  - `FillTableBroker.test.tsx`: `an MR broker fill shows the broker badge`; add one case each in new files for VR (`VrFillsPanel`) and IB (`IbRunDayDetail`) if they render through different components.
  - `useRunBroker.test.ts`: `reloads on focus`.
- [ ] **Step 2: Run them and see them fail.** `bun test apps/web/src/components/broker apps/web/src/pages apps/web/src/api.runBroker.test.ts apps/web/src/components/FillTableBroker.test.tsx`.
- [ ] **Step 3: Implement.** Price text goes through `myriadthsToUsdText` (`apps/web/src/viewmodels.ts`). Placement:
  - MR: a `<Card>` after `SplitHoldBanner`;
  - VR: after `VrCycleDriftNote`;
  - IB: after the banners.
- [ ] **Step 4: Run them and see them pass,** then `bun test apps/web` (every existing page test passes unchanged) and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/web docs/agentic_dev/platforms/web.md`, then `git commit -m "feat: the Broker panel, no upload on account runs, the broker fill badge"`.

---

### Task 9: Screenshots off for account runs (parallel with Task 10)

**Files:**
- Modify: `apps/server/src/wire/capture-route.ts`:
  - `CaptureRouteRepos` gains `runBrokerRepo?: Pick<RunBrokerRepo, 'accountRuns'>`;
  - the `CaptureEvent` arm `{ type: 'account-run'; runId: number; ticker: string; platform: string }`;
  - the pinned check comes after the closed check and before `getVision`.
- Modify: `apps/server/src/wire/capture-route-candidates.ts`: `activeCandidates` leaves out account runs when the map is given.
- Modify: `apps/server/src/wire/capture.ts`: a `reply` arm with `t('broker-photo-refused', lang, { id, platform: platformName(platform, lang) })`, sent as a reply to the photo.
- Modify: `apps/server/src/http/routes/captures.ts`: `events[0]?.type === 'account-run'` answers 409 `{ error: 'account-run' }`.
- Modify, as a typecheck ripple only: any other exhaustive switch over `CaptureEvent` in `apps/server/src` (for example `apps/server/src/wire/capture-queue-parts.ts`). An account run stores nothing.
- Test: create `apps/server/test/capture-account-run.test.ts`, `apps/server/test/http-captures-account-run.test.ts`, `apps/server/test/capture-reply-account-run.test.ts`.
- Docs: `docs/agentic_dev/shared/capture-upload.md`: `## An account run takes no screenshot` (pinned, scoped and web; the reply text; `docs/agentic_dev/platforms/account-runs.md` linked). Do not edit `docs/agentic_dev/shared/capture-and-bot.md`.

**Interfaces:**
- Consumes: Task 2's `RunBrokerRepo.accountRuns`; Task 5's `broker-photo-refused` and `platformName`.
- Produces: the `account-run` capture event; the web code `account-run` (409).

- [ ] **Step 1: Write the failing tests.**
  - `capture-account-run.test.ts` (in-memory repos, a `getVision` spy):
    - `a pinned photo of an account run is refused before the vision call`: the events are `[{ type: 'account-run', runId: 12, ticker: 'SOXL', platform: 'meritz' }]`, `getVision` was not called, and no capture row was stored.
    - `a scoped photo never lands on an account run`: with an active account run on SOXL and no other SOXL run, the event is `no-run`; with an mPOP SOXL run as well, the photo goes to the mPOP run.
    - `with no runBrokerRepo the routing is unchanged`.
  - `capture-reply-account-run.test.ts`: `the pinned photo reply is the broker refusal`. `en`: `Run #12 gets its fills from Meritz.`; `ko`: `런 #12은(는) 메리츠증권에서 체결을 받습니다.`; with `reply_to_message_id` passed through.
  - `http-captures-account-run.test.ts`: `a web upload pinned to an account run is 409 account-run`.
- [ ] **Step 2: Run them and see them fail.** `bun test apps/server/test/capture-account-run.test.ts apps/server/test/http-captures-account-run.test.ts apps/server/test/capture-reply-account-run.test.ts`.
- [ ] **Step 3: Implement.** Read the map once per request (`accountRuns()`).
- [ ] **Step 4: Run them and see them pass,** then `bun test` (every existing capture test unchanged) and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server docs/agentic_dev/shared/capture-upload.md`, then `git commit -m "feat: screenshots are off for account runs"`.

---

### Task 10: Close sweeps, jobs, notices, the `bk:` answers and the panel service (parallel with Task 9)

**Files:**
- Create in `apps/server/src/wire/broker/`:
  - `sweeps.ts` (`makeBrokerSweeps`: one in-flight sweep shared by every caller; `refresh(accountId)` for one account; a per-account promise chain, so no two `syncAccount` calls for one account overlap);
  - `notices.ts` (`makeBrokerNotices`: `fillsWaiting`, `askRoute`);
  - `route-actions.ts` (`makeBrokerRouteActions`: `onBrokerAction`);
  - `panel.ts` (`makeBrokerPanel`: `panel`, `answer`).
- Create: `apps/server/src/pipeline/broker-sweep.ts` (`runBrokerSweep`).
- Modify: `apps/server/src/wire/broker/wiring.ts`: `BrokerWiring` gains `jobs`, `onBrokerAction`, `panel`, `start()` and `stop()`. `start()` runs the start-up sweep as a void-chained promise. `stop()` waits for an in-flight sweep, then calls `sessions.closeAll()`. The `liveState` is `() => 'off'` until Task 13.
- Modify: `apps/server/src/pipeline/day.ts` (`DayDeps.broker?`), `apps/server/src/pipeline/wire.ts` (`cron('20 16 * * 1-5', ...)` and `cron('10 20 * * 1-5', ...)`, each calling `runBrokerSweep(deps, slot)`).
- Modify: `apps/server/src/main.ts`, four lines:
  - `onBrokerAction: broker.onBrokerAction,` in `createBot`;
  - `broker: broker.jobs,` in `dayDeps`;
  - `broker.start()` after the IB start-up chain;
  - `await broker.stop()` in `shutdown` before `closeDb`.
- Modify: `apps/server/test/pipeline-jobs.test.ts` (the pattern list gains the two patterns), and `apps/server/test/main-boot-order.test.ts` only if it pins the shutdown order.
- Test: create `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/broker-notices.test.ts`, `apps/server/test/broker-route-actions.test.ts`, `apps/server/test/broker-panel.test.ts`, `apps/server/test/pipeline-broker-sweep.test.ts`.
- Docs:
  - create `docs/agentic_dev/platforms/sweeps.md` (`## The close sweeps`, `## The start-up sweep`, `## One sweep at a time`, `## A sweep that fails`) and its row in `docs/agentic_dev/platforms/README.md`;
  - `docs/agentic_dev/shared/jobs.md`: two cron rows, and the start-up line in its start-up section;
  - `docs/agentic_dev/platforms/telegram.md`: where the ask and the line are sent, and the answer rules;
  - `docs/agentic_dev/platforms/account-runs.md`: `## The panel's answer`.

**Interfaces:**
- Consumes: Task 4 (tests), Task 5's renderers and keyboard, Task 6's wiring and sessions, Task 7's `syncAccount`, `answerRoute`, `candidatesFor`; `broadcastNotice` (`apps/server/src/wire/broadcast.ts`); `dayInfo`, `todayEt`.
- Produces:
```ts
// apps/server/src/pipeline/day.ts
export type BrokerSweepReason = 'close' | 'evening' | 'startup' | 'notice'
export interface DayDeps { /* as now */ broker?: { sweep(reason: BrokerSweepReason): Promise<string> } }
// apps/server/src/pipeline/broker-sweep.ts
export async function runBrokerSweep(deps: DayDeps, slot: 'close' | 'evening'): Promise<string>   // 'off' | 'closed' | the sweep's summary
// apps/server/src/wire/broker/sweeps.ts
export interface BrokerSweeps { sweep(reason: BrokerSweepReason): Promise<string>; refresh(accountId: number): Promise<void>; idle(): Promise<void> }
export function makeBrokerSweeps(deps: { repos: SweepRepos; sessions: BrokerSessions; notices: BrokerNotices; now: () => number; log: (l: string) => void }): BrokerSweeps
// apps/server/src/wire/broker/notices.ts
export interface BrokerNotices {
  fillsWaiting(w: { runId: number; ticker: string; n: number; platform: string }): Promise<void>
  askRoute(orderId: number): Promise<void>                               // reads the order and the candidates; records with run id null
}
export function makeBrokerNotices(deps: { repos: NoticeRepos; allowedChatIds: string[]; send: SendFn; lang: LangSource }): BrokerNotices
// apps/server/src/wire/broker/route-actions.ts
export function makeBrokerRouteActions(deps: { panel: BrokerPanel; allowedChatIds: string[]; send: SendFn; lang: LangSource; log: (l: string) => void }): { onBrokerAction(chatId: string, data: string): Promise<void> }
// apps/server/src/wire/broker/panel.ts
export interface BrokerPanel {
  panel(runId: number): Promise<{ broker: RunBrokerWire | null } | null>  // null: no such run
  answer(runId: number | null, orderId: number, to: { route: 'run'; runId: number } | { route: 'personal' }): Promise<AnswerOutcome>   // runId: the panel's run, null from Telegram
}
export function makeBrokerPanel(deps: { repos: PanelRepos; intake: IntakeDeps; notices: BrokerNotices; liveState: (accountId: number) => 'up' | 'down' | 'off'; today: () => ISODate }): BrokerPanel
```
`RunBrokerWire` is the server twin of Task 8's `RunBrokerDto`, sent through `jsonBig`.

The sweep:
- One in-flight promise is shared by every caller.
- It works on each account of `liveAccountIds()`: open the session, `syncAccount` (with `reason` `startup` for the start-up sweep, so the read goes 7 days back), then `fillsWaiting` for each `waiting` entry and `askRoute` for each ask.
- Every `syncAccount`, from a sweep or a `refresh`, goes through the account's promise chain; the guarded writes (`markTaken`, `answer`) stay as the second line.
- An account that throws is logged as `[broker] account <id>: sweep failed: <kind>` (the `BrokerError` kind only, never the message), and the sweep goes on with the next account.
- It answers `"<accounts> accounts, <final> orders final, <rows> fills waiting, <asks> asks"`.

`runBrokerSweep` answers `off` without `deps.broker`, and `closed` when `!dayInfo(today).open`. `onBrokerAction`:
- parses `bk:f:<orderId>:<runId>`, ignoring any other shape with a log;
- checks `allowedChatIds`;
- calls `panel.answer(null, ...)`, with `0` meaning Personal;
- replies with `renderRouteAnswer`.

A web answer with a run makes `fillsWaiting` go out, as a Telegram answer does.

- [ ] **Step 1: Write the failing tests.**
  - `broker-sweeps.test.ts` (fake platform, in-memory repos, a `send` recorder):
    - `a sweep takes a filled owner order into Pending and sends one line`: the VR order gives the sent text `Run #<id> SOXL: 1 Meritz fill waits in Pending`, and a `notifications` row with that run id.
    - `two concurrent sweeps share one run`: `Promise.all([sweep('close'), sweep('startup')])` gives one `todayOrders` call per account.
    - `an account that fails does not stop the others and logs only its kind`: the log has `sweep failed: unreachable`, and no secret or token appears in any log line.
    - `an ask is sent once with one button per candidate run and Personal`: `extra.reply_markup.inline_keyboard` data is `['bk:f:<oid>:<A>', 'bk:f:<oid>:<B>', 'bk:f:<oid>:0']`.
    - `only accounts that a run which is not closed names are swept`.
    - `a refresh during a sweep of the same account waits for it`: with a gated `todayOrders`, `refresh(id)` makes no read until the sweep's sync ends.
  - `pipeline-broker-sweep.test.ts`: `off without broker deps`; `closed on a holiday (2026-12-25)`; `runs on a trading day`.
  - `broker-route-actions.test.ts`:
    - `a bk:f press routes the order once and answers a second press with the stored route`: the first press is answered `Order 1741400 goes to Run #<B> TQQQ B. Fills waiting in Pending: 2.`, the second `Order 1741400 was already given to Run #<B> TQQQ B.`;
    - `bk:f:<oid>:0 keeps it Personal`;
    - `a press from a chat that is not allowed does nothing`;
    - `a malformed bk: press is logged and ignored`;
    - `a stale run is answered with broker-route-stale`.
  - `broker-panel.test.ts`:
    - `an mPOP run answers { broker: null } and an unknown run null`;
    - `an account run lists today's orders and the asks it is a candidate for`;
    - `a closed run's panel lists its orders and no asks`;
    - `a closed run's panel still names a retired account` (the label from `labelOf`);
    - `an answer from the panel for its own run routes and sends the fills line`.
  - `apps/server/test/pipeline-jobs.test.ts`: `20 16 * * 1-5` and `10 20 * * 1-5` are among the patterns (the existing list assertion, extended).
- [ ] **Step 2: Run them and see them fail.** `bun test apps/server/test/broker-sweeps.test.ts apps/server/test/broker-notices.test.ts apps/server/test/broker-route-actions.test.ts apps/server/test/broker-panel.test.ts apps/server/test/pipeline-broker-sweep.test.ts apps/server/test/pipeline-jobs.test.ts`.
- [ ] **Step 3: Implement.** Keep `wiring.ts` under 150 lines; each concern lives in its own file. Check `wc -l apps/server/src/main.ts`: at most 4 lines more than after Task 6.
- [ ] **Step 4: Run them and see them pass,** then `bun test`, the DB suite and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server docs/agentic_dev`, then `git commit -m "feat: close sweeps, fills-waiting lines and routing answers"`.

---

### Task 11: The run broker routes (parallel with Tasks 12 and 13)

**Files:**
- Create: `apps/server/src/http/routes/run-broker.ts` (`runBrokerRouter`).
- Modify: `apps/server/src/http/app.ts` (`HttpDeps.brokerPanel?: BrokerPanel`, mount), `apps/server/src/main.ts` (`brokerPanel: broker.panel,`; one line).
- Test: create `apps/server/test/http-run-broker.test.ts`.
- Docs: `docs/agentic_dev/platforms/routes.md` (`## The run broker routes`: both routes, every code, with `Code:` and `Tests:` lines).

**Interfaces:**
- Consumes: Task 10's `BrokerPanel`; Task 8's contract.
- Produces: `GET /api/runs/:id/broker` and `POST /api/runs/:id/broker/asks/:orderId`, as in Task 8's Consumes block. Without `deps.brokerPanel`, GET answers `{ broker: null }` for any id, and POST answers 404 `not found`.

- [ ] **Step 1: Write the failing tests** (`http-run-broker.test.ts`, a fake `BrokerPanel`):
  - `GET answers the panel, { broker: null } for an mPOP run and 404 for an unknown run`;
  - `GET answers { broker: null } when no panel is wired`;
  - `POST { to: 'run' } answers 200 with answered now, and again with answered before`;
  - `POST refuses a bad to with 400 invalid to, a bad id with 400, a stale answer with 409 route-stale and an unknown ask with 404`;
  - `prices go out as myriadths strings`: `orders[0].price` is `'200000'`.
- [ ] **Step 2: Run it and see it fail.** `bun test apps/server/test/http-run-broker.test.ts`.
- [ ] **Step 3: Implement.** Ids go through `parseId` (`apps/server/src/http/params.ts`); answers through `jsonBig`.
- [ ] **Step 4: Run it and see it pass,** then `bun test` and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server docs/agentic_dev/platforms/routes.md`, then `git commit -m "feat: the run broker routes"`.

---

### Task 12: The Meritz notice stream, the account-number match and the check script's times (parallel with Tasks 11 and 13)

**Files:**
- Create: `packages/brokers/src/meritz/notices.ts` (`MERITZ_WS_URL`, `subscribeFrame`, `parseNoticeFrame`), `packages/brokers/src/meritz/stream.ts` (`openNoticeStream`, `BACKOFF_MS`, `SESSION_LIMIT_BACKOFF_MS`), `packages/brokers/src/meritz/account-match.ts` (`accountNumberMatches`).
- Modify: `packages/brokers/src/meritz/session.ts`:
  - `notices(h)` exists when `deps.WebSocket` is given;
  - a notice's account is compared once per session, and `check()` answers `match` or `mismatch` from it (decision 20);
  - `close()` closes the stream.
- Modify: `scripts/broker-check.ts`: for each order and execution, print the raw time, the parsed UTC instant, the New York time and the Korea time (the owner's decision 4). Test: `scripts/broker-check.test.ts` (one added case).
- Test: create `packages/brokers/test/meritz-notices.test.ts`, `packages/brokers/test/meritz-stream.test.ts`, `packages/brokers/test/meritz-account-match.test.ts`, and a fake socket, `packages/brokers/test/fake-socket.ts`.
- Docs: `docs/agentic_dev/platforms/meritz.md` (`## The notice stream`, `## The account-number match`; the check script section gains the time columns).

**Interfaces:**
- Consumes: Task 1's types.
- Produces:
```ts
// packages/brokers/src/meritz/notices.ts
export const MERITZ_WS_URL = 'wss://openapi.imeritz.com:29443/websocket'
export function subscribeFrame(token: string): string   // {"header":{"token":"Bearer <t>","tr_type":"1"},"body":{"tr_cd":"ohhts_cntg_exst"}}
export type NoticeFrame = { kind: 'ack' } | { kind: 'notice'; notice: OrderNotice } | { kind: 'error'; code: string; detail: string } | { kind: 'skip' }
export function parseNoticeFrame(raw: unknown): NoticeFrame
// packages/brokers/src/meritz/stream.ts
export const BACKOFF_MS: readonly number[]            // [1_000, 2_000, 5_000, 10_000, 30_000, 60_000], the last repeated
export const SESSION_LIMIT_BACKOFF_MS = 600_000       // after WSC00110
export function openNoticeStream(deps: { WebSocket: WebSocketCtor; token: () => Promise<string>; sleep: (ms: number) => Promise<void>; log: (l: string) => void }, h: NoticeHandlers): NoticeStream
// packages/brokers/src/meritz/account-match.ts
export function accountNumberMatches(stored: string, acno: string, asno: string): boolean
```
`parseNoticeFrame` behavior:
- An empty, non-JSON or `{}` frame is `skip`.
- `header.rsp_cd` `'00000'` is `ack`.
- A top-level `rsp_cd` that is not success is `error`.
- `body.tr_cd` or `header.tr_cd` `ohhts_cntg_exst` is `notice`:
  - `aspr_prc` is read with `toMyriadths` (a leading dot is fine after Task 1);
  - `cntg_qty` is this event's shares;
  - `deal_cls_code` `1` sell, `2` buy, otherwise null;
  - `rctf_cncl_cls_code` `1` new, `2` modify, `3` cancel;
  - refused when `aspr_rfus_reas_code` or `rfus_reas` is non-empty.
- `acnm` is never read into the notice.

The stream:
- It sends the subscribe frame on every open, and reports `state('up')` on the ack and `state('down')` on a close.
- It reconnects after `BACKOFF_MS[i]`, resetting `i` after an ack.
- On `WSC00110` it calls `trouble` once per run of such errors and waits `SESSION_LIMIT_BACKOFF_MS`.
- `close()` stops every reconnect.

- [ ] **Step 1: Write the failing tests.**
  - `meritz-notices.test.ts`:
    - `the subscribe frame is exact`: `subscribeFrame('t0k')` equals `'{"header":{"token":"Bearer t0k","tr_type":"1"},"body":{"tr_cd":"ohhts_cntg_exst"}}'`.
    - `the accept sample parses with a leading-dot price and no fill`: `price: 6_880n`, `filledShares: 0`, `fillPrice: null`, `kind: 'new'`, `originalOrderNo: null` (`"0"` is null).
    - `the fill sample parses its fill`: `filledShares: 1`, `fillPrice: 6_883n`.
    - `acnm never reaches the notice`: `JSON.stringify(notice)` has no `acnm` value.
    - `an ack, an error and empty frames`: `''`, `'{}'`, `'  '` and a non-JSON frame are `skip`; `{"rsp_cd":"WSC00110","rsp_msg":"..."}` is `error` with that code.
  - `meritz-stream.test.ts` (fake socket and `sleep` recorder):
    - `subscribes on open and reports up on the ack`;
    - `resubscribes after a reconnect with the backoff in order`: the sleeps are `[1000, 2000, 5000]` after three drops;
    - `the backoff resets after an ack`;
    - `WSC00110 is reported once and waits ten minutes`: two such errors in a row give one `trouble` call and sleeps containing `600000`;
    - `close stops reconnecting`;
    - `a fresh token is asked for on each connect`.
  - `meritz-account-match.test.ts`: `10 digits match acno plus asno, 8 digits match acno, anything else is a mismatch`, with the values table's numbers.
  - An addition to `packages/brokers/test/meritz-check.test.ts`: `check is unchecked until a notice, then match or mismatch`.
  - `scripts/broker-check.test.ts`: `prints raw and parsed times`. The output for the VR order has `2026-12-18 23:40:05`, `2026-12-18T14:40:05Z`, `09:40:05 NY` and `23:40:05 KST`.
- [ ] **Step 2: Run them and see them fail.** `bun test packages/brokers/test scripts/broker-check.test.ts`.
- [ ] **Step 3: Implement.** The log lines name the code only, never the frame body.
- [ ] **Step 4: Run them and see them pass,** then `bun test` and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add packages/brokers scripts/broker-check.ts scripts/broker-check.test.ts docs/agentic_dev/platforms/meritz.md`, then `git commit -m "feat: the Meritz order notice stream and the account-number match"`.

---

### Task 13: Live connections on the server (parallel with Tasks 11 and 12)

**Files:**
- Create: `apps/server/src/wire/broker/live.ts` (`makeLiveConnections`).
- Modify: `apps/server/src/wire/broker/wiring.ts`:
  - `start()` starts the live connections after the start-up sweep is queued;
  - `stop()` stops them first;
  - `liveState` reads them;
  - `panel(...)` calls `live.ensure(accountId)`;
  - each sweep ends with `live.refreshAccounts()`;
  - `WebSocket` passes into the sessions.
- Test: create `apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`.
- Docs: create `docs/agentic_dev/platforms/live-connection.md` (`## One connection per account a run names`, `## A notice only triggers reads`, `## Reconnects read again`, `## The panel's live state`, `## Known limits`), and its row in `docs/agentic_dev/platforms/README.md`.

**Interfaces:**
- Consumes: Task 1's `notices?`, Task 4's fake stream, Task 6's sessions, Task 10's `BrokerSweeps.refresh`.
- Produces:
```ts
// apps/server/src/wire/broker/live.ts
export interface LiveConnections {
  refreshAccounts(): Promise<void>                    // opens for every live account, closes for the rest
  ensure(accountId: number): Promise<void>
  state(accountId: number): 'up' | 'down' | 'off'     // off: no stream (no WebSocket, or the platform has none)
  stop(): Promise<void>
}
export function makeLiveConnections(deps: {
  accounts: () => Promise<BrokerAccountRow[]>         // the accounts of liveAccountIds()
  sessions: BrokerSessions
  refresh: (accountId: number) => Promise<void>
  sleep: (ms: number) => Promise<void>; log: (l: string) => void
  debounceMs?: number                                 // default 3000
}): LiveConnections
```
A notice calls `refresh(accountId)` once per `debounceMs` window, calling `sleep` before the refresh. A `state('up')` after a `state('down')` also calls `refresh`. A notice never writes anything itself.

- [ ] **Step 1: Write the failing tests.**
  - `broker-live.test.ts` (fake platform with `WebSocket` given, `fakeNotice`, `fakeDropStreams`):
    - `one stream per live account, none for an account with only closed runs`;
    - `notices within the window trigger one refresh`: three `fakeNotice` calls give one `refresh(accountId)`;
    - `a reconnect triggers a refresh`;
    - `the state is up, down after a drop, and off without WebSocket`;
    - `stop closes every stream and later notices do nothing`;
    - `a notice writes nothing by itself`: the repositories are untouched until `refresh` runs.
  - `broker-wiring-live.test.ts`:
    - `fills reach Pending through the sweeps when the stream never connects`: the fake socket never opens, and a sweep still writes the VR row;
    - `the panel reports the live state`.
- [ ] **Step 2: Run them and see them fail.** `bun test apps/server/test/broker-live.test.ts apps/server/test/broker-wiring-live.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them and see them pass,** then `bun test` and `bun run typecheck`.
- [ ] **Step 5: Write the docs;** run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server docs/agentic_dev/platforms`, then `git commit -m "feat: one live connection per account, triggering reads only"`.

---

### Task 14: The e2e story, cross-links, followups, the design record and the full verification

**Files:**
- Create: `scripts/e2e-broker.ts` (`checkBrokerRuns`); modify `scripts/e2e.ts` (one call line after `checkConfirmChecked`).
- Create: `docs/agentic_dev/testing/e2e-broker.md` (story `BRK`, its steps); add a row to `docs/agentic_dev/testing/README.md`, and one link line in `docs/agentic_dev/testing/e2e-order.md`.
- Create: `docs/superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md`.
- Modify:
  - `docs/agentic_dev/platforms/design-record.md`: one line, `- Trading platforms, PR 3 account runs at Manual (run links, broker orders and fills, finality, intake and routing, close sweeps, screenshots off, the Broker panel, the live connection): spec \`docs/superpowers/specs/2026-12-20-trading-platforms-design.md\`, plan \`docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md\`, \`docs/superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md\``.
  - `## Known limits` of `docs/agentic_dev/platforms/orders-and-fills.md`, `docs/agentic_dev/platforms/live-connection.md` and `docs/agentic_dev/platforms/account-runs.md`: one line each, linking the followups file.
  - `docs/agentic_dev/platforms/accounts-and-secrets.md`: the PR 1 known limits that PR 3 closed are removed (`runsUsing`, `close()`, `token_enc` in reads, 0/0 status, 2xx errors, non-array data).

**Interfaces:**
- Consumes: everything above; `makeHarness`, `ok`, `TODAY` (`scripts/e2e-harness.ts`, `scripts/e2e-ctx.ts`).
- Produces: nothing in code beyond the story.

The story builds its own wiring:
- `makeBrokerWiring({ repos, env: { brokerSecretKey: <32 random bytes>, telegram: null }, send: <recorder>, lang, registry: makeRegistry([fakePlatform(fake), mpopPlatform]), fetch: <throwing fetch>, now: <story clock>, sleep: async () => {} })`;
- an app: `createApp({ ...httpDeps, brokerAccounts: w.accounts, runBroker: w.runCreate, brokerPanel: w.panel })`.

Its dates are the story's own (D = the values table's day, injected through the clock), not `TODAY`.

- [ ] **Step 1: Write the story** (`checkBrokerRuns`), asserting with `ok`:
  1. `POST /api/broker/accounts` (Main US, meritz, fake credentials) answers 201, and the label reads `****7801`.
  2. `POST /api/vr/runs` with `brokerAccountId`, ticker `NOPE`, answers 422 `broker-ticker-unknown`, and no run is written. With `SOXL`: 201. `GET /api/runs/<id>/broker` gives `level: 'manual'`, `live: 'off'`, and no orders.
  3. A pinned web upload to that run answers 409 `account-run`.
  4. `fakeOwnerOrder` plus `fakeFill` (the VR owner order), then `w.jobs.sweep('close')` at the 16:20 instant, with no `fakeRollDay`, so today's list still holds the order and its fee (the US-date case). Then:
     - the panel shows the order `filled` by `owner`;
     - `GET` of the VR Pending view has one broker row (source `broker`, 3 @ 19.98, fee 0.03);
     - `vr_fills` is unchanged;
     - the recorder has `Run #<id> SOXL: 1 Meritz fill waits in Pending`.
  5. A second sweep writes nothing and sends nothing.
  6. MR runs `TQQQ A` and `TQQQ B` on the account. The MR owner order fills, and a sweep sends one ask with keyboard data `bk:f:<oid>:<A>`, `bk:f:<oid>:<B>` and `bk:f:<oid>:0`. The panel of `TQQQ A` lists the ask. `w.onBrokerAction(chat, 'bk:f:<oid>:<B>')` replies `goes to Run #<B> TQQQ B`; MR Pending of B has two broker rows (6 @ 60.00 fee 0.05, 4 @ 60.05 fee 0.00); the panel of A lists no ask. A second press replies `already given to Run #<B>`.
  7. `DELETE /api/broker/accounts/<id>` answers 409 `account-in-use`, naming the three runs. After the three runs are closed, `DELETE` answers like a removal, `GET /api/broker/accounts` no longer lists the account, the VR run's panel still shows `Main US · Meritz · ****7801`, and a new `Main US` account is accepted (201).
- [ ] **Step 2: Run it.** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: all stories pass, and the scratch database is dropped.
- [ ] **Step 3: Write the followups file**, one item each:
  - restore of rejected MR and IB broker rows (decision 16);
  - the 03:30 token check (decision 18);
  - `ovs_orders_history` on the account: which date `oder_date` uses, and the cancel-row rule of decision 10;
  - Meritz's time zone and date (Korea or US) to confirm;
  - an unknown fee (history-only orders, or a fee seen before the last fill) falls back to the run's cost rate (decision 21); to confirm whether today's read still lists a session's orders at 16:20 New York. If Meritz dates orders by Korea date, almost every fee is unknown: before PR 4 auto-books, read the fee another way (the `transactions` read's `ovsc_deal_fee`, matched by date, ticker and shares) or hold auto-booking while a fee is unknown;
  - whether reservation daily orders show in the reads and notices, and how they are recognised;
  - `rsev_acpt_srno` against `oder_rsev_mst_no`, and `rsev_qty` against `odqt`;
  - modify handling (decision 10) to confirm;
  - `other`, fractional and closed-run orders not taken in;
  - an order placed after 20:00 New York gets that day as its trade date;
  - candidates worked out again at answer time;
  - a retired account stays as a row with wiped secrets; it cannot be restored (decision 17);
  - the WebSocket session limit and heartbeats;
  - recorded choice, not a limit: the server keeps a create without a broker as mPOP (decision 2, controller ruling).

  Then the known-limit lines and the design-record line.
- [ ] **Step 4: Check the docs.**
  - `wc -c docs/agentic_dev/platforms/*.md docs/agentic_dev/shared/README.md docs/agentic_dev/shared/migrations-2.md docs/agentic_dev/shared/capture-and-bot.md docs/agentic_dev/strategies/ib/confirm-checked.md docs/agentic_dev/testing/README.md AGENTS.md`: every file is under its cap, and the last three protected files are unchanged.
  - `git diff --stat <base>..HEAD -- docs/agentic_dev/shared/capture-and-bot.md docs/agentic_dev/strategies/ib/confirm-checked.md docs/agentic_dev/shared/README.md` is empty.
  - `grep -rn "method: 'POST'" packages/brokers/src` shows only `packages/brokers/src/meritz/token.ts`.
  - `rg -n '[\x{3400}-\x{9FFF}\x{0400}-\x{04FF}]' docs apps packages scripts AGENTS.md` finds nothing.
- [ ] **Step 5: Run the full verification.**
  - `bun run typecheck`: no errors.
  - `bun test`: all pass, the agent-docs checker included.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: all pass.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: `e2e OK`.
  - `git diff --name-status <base>..HEAD -- apps/server/test 'apps/web/src/**/*.test.*'`: every `M` line is a file named in some task's Files block (the foreign-key DB tests, fakes, the job pattern list, form stubs, the codes, numbers and reads cases).
- [ ] **Step 6: Commit.** `git add scripts docs`, then `git commit -m "test: the broker e2e story; docs: PR 3 known limits, followups and the design record"`.

---

## Self-review

- **Spec coverage, Delivery row 3:** `run_brokers` at Manual (Tasks 2, 6); the Broker field (3, 6); the live connection and reconnects (12, 13, separable and last: owner decision 1); `broker_orders` and `broker_fills` for owner orders and reservations (2, 7); finality, intake and routing with Personal (7, then 10 on Telegram and 11 on the panel: owner decision 3); close sweeps (10); screenshots off (9, 8); the panel's order list (8, 10, 11). Owner decision 2 (no level field; labels `nickname · platform · ****1234`): Task 3. Owner decision 4 (`Asia/Seoul`, both-zone reads, raw and parsed times in the check script): Tasks 1, 7 and 12.
- **Controller decisions:** all are adopted, with these refinements:
  - the MR warning is client-side only (decision 4);
  - an absent key means mPOP (decision 2);
  - the capture lookup is an optional repository that `getRepos` always provides, rather than a `captureRouteDepsOf` parameter (decision 15);
  - a DTO-free broker route (decision 5);
  - restore is deferred, with its reason (decision 16);
  - the 03:30 check is deferred (decision 18);
  - removing an account with history retires it, as the owner decided (decision 17).
- **Owner and controller answers of 2026-12-21:** the history facts (decision 22, Task 1 Step 0), the fee as commission plus local costs kept until finality (decision 21), candidates bounded by the run's creation day (decision 7), the wider read window (decision 8), one sync per account (Task 10), retiring (decision 17).
- **No order placed:** Global Constraints, Review Focus 1, Task 1's no-POST test, Task 4's fake test, and Task 14's grep.
- **PR 1 followups folded in:** `rowsOf` and `accept` (Task 1), 0/0 status (Task 1), cancel and modify pairing (Task 1, decision 10), `token_enc` out of `COLUMNS` (Task 2), `close()` and `drop` (Tasks 1 and 6), the session tests (Task 6), `runsUsing` (Task 6), the account-number check (Task 12).
- **PR 2 followups folded in:** the real lookup (Task 2), the foreign key (Task 2), the intake (Task 7), the `broker` badges and the MR wire `source` (Task 8), routing (Task 7).
- **Placeholder scan:** `<prefix>` in Task 8 is the upload dialog's existing error prefix, which the implementer reads from the code. `0058` is the next number; if another migration lands first, the pin test's glob still finds the file, and the note is renumbered. Task 1's Step 0 now states the history facts.
- **Type consistency:**
  - `BrokerOrderType` (server) is `OrderType | 'other'` (package).
  - The `BrokerEvidence` mapping refuses `other`.
  - `RunBrokerDto` (web) mirrors `RunBrokerWire` (server), with money as myriadths strings through `jsonBig`.
  - `AnswerOutcome` (Task 7) feeds both `renderRouteAnswer` (Task 5) and `RouteAnswerDto` (Task 11).
- **File overlap:** the waves' Files blocks are disjoint; the shared files go in wave order:
  - `main.ts`: Task 6, then 10, then 11;
  - `wiring.ts`: Task 6, then 10, then 13;
  - `app.ts`: Task 2 (only if typecheck asks), then 6, then 11;
  - the web catalogs: Task 3, then 8;
  - `scripts/broker-check.ts`: Task 1, then 12;
  - `docs/agentic_dev/platforms/README.md`: Task 2, then 5, then 10, then 13.
- **Size:** `main.ts` ends at most 2 lines longer than it is today (282); every new file is planned under 300 lines.

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md`. Two execution options:

1. **Subagent-driven (recommended):** a fresh subagent per task, with a review between tasks. The waves:
   - Wave 1: Tasks 1, 2 and 3;
   - Wave 2: Tasks 4, 5, 6, 7 and 8 (five at most);
   - Wave 3: Tasks 9 and 10;
   - Wave 4: Tasks 11, 12 and 13;
   - Wave 5: Task 14.

   Use Sonnet 5.5 high for Tasks 1, 2, 6, 7, 10, 12 and 13, and Sonnet 5.5 medium for Tasks 3, 4, 5, 9, 11 and 14. Tasks 3 and 8 are UX work: per AGENTS.md, plan their layout with Fable 5.2 first if it is available.
2. **Inline execution:** run the tasks in this session with executing-plans, in wave order, with a checkpoint after each wave.

Which approach?
