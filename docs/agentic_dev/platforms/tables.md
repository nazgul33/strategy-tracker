# Platforms: The tables and their repositories
Scope: the broker tables the platforms feature stores (`broker_accounts`, `broker_account_reads`, `broker_symbols`, `run_brokers`, `broker_orders`, `broker_fills`), what `settings_json` holds, how the instants are kept and read, and the repositories over them.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md), [account-runs.md](account-runs.md), [orders-and-fills.md](orders-and-fills.md), [the stored timestamps](../shared/timestamps.md), [the migrations](../shared/migrations-2.md#0056-broker-accounts-and-symbols).
Main code: `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/schema-broker-orders.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/db/repos-broker-reads.ts`, `apps/server/src/domain/broker/repo-types.ts`, `apps/server/src/domain/broker/symbols.ts`

## broker_accounts holds one row per account
Columns: `id`, `nickname` (VARCHAR 64), `platform` (the platform id), `account_last4` (CHAR 4), `secrets_enc` (the sealed secrets), `settings_json`, `token_enc` and `token_expires_at` (the platform's session token, sealed; both null when there is none), `last_check_json` and `last_check_at` (the last account check; both null before the first), `retired_at` (null for a live account), `live_nickname` and `created_at` and `updated_at`. `live_nickname` is a stored generated column, `IF(retired_at IS NULL, nickname, NULL)`, and carries the unique index `broker_accounts_live_nickname_unique` (exported as `NICKNAME_UNIQUE`): a live nickname is unique, a retired one is free again, and many NULLs are allowed. The repository types do not import `@st/brokers`: `platform` is a plain string there, and a row has neither `token_enc` nor `live_nickname` nor `retired_at`.
- Code: `apps/server/src/db/schema-broker.ts` (`brokerAccounts`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerAccountRow`, `NewBrokerAccount`, `NICKNAME_UNIQUE`)
- Tests: `apps/server/test/db-broker-repos.test.ts`, `apps/server/test/db-broker-orders.test.ts`

## settings_json names the fields and the secret keys
`settings_json` is the JSON of an `AccountSettings`: `fields` (the non-secret credential values by key, such as the MAC address) and `secretKeys` (the keys whose values are in `secrets_enc`, so a reader knows what is stored without opening it). The repository stringifies it on a write and parses it on a read; a row's `settings` is always an object.
- Code: `apps/server/src/domain/broker/repo-types.ts` (`AccountSettings`), `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## Instants are epoch milliseconds
Every instant a row gives (`createdAt`, `updatedAt`, `lastCheckAt`, a token's `expiresAt`, a symbol's `resolvedAt`) is read as `unix_timestamp(col) * 1000`, exact in any session zone. A write stamps with `now()` (`updated_at` by `update` and `retire`, `retired_at`, `last_check_at`, `resolved_at`) or, for a token's expiry, with `from_unixtime(<whole seconds>)`, so the expiry keeps whole seconds.
- Code: `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## The account repository
`brokerAccountRepo` lists live accounts by id, gets one live row or null (a retired account reads as null), inserts (a taken nickname throws the driver's duplicate-key error, which `isDuplicateKey(e, NICKNAME_UNIQUE)` recognises), updates, removes, and keeps the token and the last check. `update` takes a patch of the fields to change, sets `updated_at` to now and answers false when there is no row; `clearToken` in the patch nulls both token columns, `clearCheck` nulls both check columns. `putToken`, `clearToken` and `putCheck` do not touch `updated_at`. `putCheck` stores the check as JSON and answers the stored `last_check_at`, or null when there is no row. `getToken` answers null unless both token columns are set. `remove` answers false when there is no row. `retire` is one update guarded on `retired_at IS NULL`: it sets `retired_at`, writes `secrets_enc` `''` (an empty string never opens), sets `settings_json` to `{"fields":{},"secretKeys":[]}`, nulls the token and the check, and answers false the second time. `labelOf` answers the nickname, platform, last four digits and a `retired` flag of any row, or null.
- Code: `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerAccountRepo`, `BrokerAccountPatch`), `apps/server/src/db/repos.ts` (`getRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`, `apps/server/test/db-broker-orders.test.ts`

## broker_account_reads, one row per account
How the reads of an account go: `account_id` (primary key; a foreign key to `broker_accounts`, on delete cascade, so a removed account takes its row and a retired one keeps it), `last_read_at` (when the last good read began), `last_tried_at` (the last read that counted, good or failed), `failed_at` (the first failure of the outage that is open), `failures` (INT, default 0), `failure`, `told_at` and `told_failure` (what the owner was last told of it); all but `failures` are nullable. A failure is a `ReadFailure`: `login`, `secrets`, `unreachable`, `refused`, `parse` or `error`. `brokerReadRepo.get` answers an `AccountReadState` or null with no row; `put` is an upsert of the whole state. Instants are epoch milliseconds, kept to whole seconds.
- Code: `apps/server/src/db/schema-broker.ts` (`brokerAccountReads`), `apps/server/src/db/repos-broker-reads.ts` (`getBrokerReadRepos`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerReadRepo`, `AccountReadState`, `ReadFailure`)
- Tests: `apps/server/test/db-broker-reads.test.ts`, `apps/server/test/migration-sql-broker-reads.test.ts`

## broker_symbols caches a platform's exchanges for a ticker
One row per platform and ticker (the primary key): the `order_exchange` and the `price_exchange` a platform resolved, and when (`resolved_at`). `brokerSymbolRepo.put` is an upsert that sets both exchanges and moves `resolved_at` to now; `get` answers the pair and the instant, or null.
- Code: `apps/server/src/db/schema-broker.ts` (`brokerSymbols`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerSymbolRepo`), `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## The symbol cache
`resolveCached` trims and upper-cases the ticker (as a session stores it) and answers its exchanges from `broker_symbols` when a row exists, without calling the platform. Otherwise it asks the session's `resolve`, stores a hit with `brokerSymbolRepo.put` and answers it; a miss (null) is never stored, so the next call asks the platform again. Rows never expire in this stage.
- Code: `apps/server/src/domain/broker/symbols.ts` (`resolveCached`)
- Tests: `apps/server/test/broker-symbols.test.ts`

## run_brokers, broker_orders and broker_fills
`run_brokers`: `run_id` (primary key, foreign key `run_brokers_run_fk` to `strategy_runs`), `account_id` (NOT NULL, `run_brokers_account_fk` to `broker_accounts`, index `run_brokers_account_idx`), `level` (`manual`, `semi`, `full`; default `manual`), `halted_reason`, `halted_from`, `halted_at`, `halt_detail_json` (all null), `created_at`, `updated_at`. A run with no row is an mPOP run.

`broker_orders` holds one row per order or reservation of an account: `account_id` and `run_id` (null while no run owns it) and `parent_id` (an order's reservation) are foreign keys (`broker_orders_account_fk`, `_run_fk`, `_parent_fk`); `kind` (`order`, `reservation`), `strategy`, `trade_date`, `plan_ref`, `origin` (`app`, `owner`, `adopted`), `ticker`, `order_exchange`, `side`, `type` (`limit`, `market`, `loc`, `moc`, `loo`, `moo`, `other`), `price` (BIGINT myriadths, null for an unpriced type), `shares`, `status` (`asked`, `sending`, `open`, `partly`, `filled`, `cancelling`, `cancelled`, `refused`, `expired`, `unknown`), `filled_shares`, `broker_order_no` and `broker_order_date` (the broker's number and day), `original_order_no`, `starts_on`, `ends_on`, `placed_at`, `route` (see [the route column](orders-and-fills.md#the-route-column)), `asked_at`, `answered_at`, `taken_at`, `final_at`, `refusal_code`, `refusal_text`, `fee` (BIGINT myriadths) and `fee_shares`, `created_at`, `updated_at`. The unique key `broker_orders_number_unique` is (`account_id`, `kind`, `broker_order_date`, `broker_order_no`), so an order and a reservation may share a number; the index `broker_orders_run_idx` is (`run_id`, `trade_date`). The CHECK `broker_orders_price_known` is `price IS NOT NULL OR type IN ('market', 'moc', 'moo', 'other')`.

`broker_fills` holds one row per execution: `broker_order_id` (`broker_fills_order_fk`), `exec_no`, `shares`, `price` (BIGINT myriadths), `fee` (INT cents, null), `filled_at`, `created_at`; unique `broker_fills_exec_unique` on (`broker_order_id`, `exec_no`). The six pending and fill tables point to it with `<table>_broker_fill_fk` on `broker_fill_id`, which each also holds unique (`<table>_broker_fill_unique`). The instants of the three tables are read as epoch milliseconds, like the accounts'.
- Code: `apps/server/src/db/schema-broker-orders.ts` (`runBrokers`, `brokerOrders`, `brokerFills`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerOrderRow`, `BrokerFillRow`, `RunBrokerRow`, `BrokerOrderType`, `BrokerOrderStatus`, `BrokerRoute`, `BrokerLevel`)
- Tests: `apps/server/test/db-broker-orders.test.ts`, `apps/server/test/migration-sql-broker-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (Data model)
