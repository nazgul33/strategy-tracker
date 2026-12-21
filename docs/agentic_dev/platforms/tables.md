# Platforms: The tables and their repositories
Scope: the two tables the platforms feature stores, what `settings_json` holds, how the instants are kept and read, and the repositories over them.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md), [the stored timestamps](../shared/timestamps.md), [the migrations](../shared/migrations-2.md#0056-broker-accounts-and-symbols).
Main code: `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/domain/broker/repo-types.ts`, `apps/server/src/domain/broker/symbols.ts`

## broker_accounts holds one row per account
Columns: `id`, `nickname` (VARCHAR 64, unique: `broker_accounts_nickname_unique`, exported as `NICKNAME_UNIQUE`), `platform` (the platform id), `account_last4` (CHAR 4), `secrets_enc` (the sealed secrets), `settings_json`, `token_enc` and `token_expires_at` (the platform's session token, sealed; both null when there is none), `last_check_json` and `last_check_at` (the last account check; both null before the first), `created_at` and `updated_at`. The repository types do not import `@st/brokers`: `platform` is a plain string there.
- Code: `apps/server/src/db/schema-broker.ts` (`brokerAccounts`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerAccountRow`, `NewBrokerAccount`, `NICKNAME_UNIQUE`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## settings_json names the fields and the secret keys
`settings_json` is the JSON of an `AccountSettings`: `fields` (the non-secret credential values by key, such as the MAC address) and `secretKeys` (the keys whose values are in `secrets_enc`, so a reader knows what is stored without opening it). The repository stringifies it on a write and parses it on a read; a row's `settings` is always an object.
- Code: `apps/server/src/domain/broker/repo-types.ts` (`AccountSettings`), `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## Instants are epoch milliseconds
Every instant a row gives (`createdAt`, `updatedAt`, `lastCheckAt`, a token's `expiresAt`, a symbol's `resolvedAt`) is read as `unix_timestamp(col) * 1000`, exact in any session zone. A write stamps with `now()` (`updated_at` on every update, `last_check_at`, `resolved_at`) or, for a token's expiry, with `from_unixtime(<whole seconds>)`, so the expiry keeps whole seconds.
- Code: `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## The account repository
`brokerAccountRepo` lists by id, gets one row or null, inserts (a taken nickname throws the driver's duplicate-key error, which `isDuplicateKey(e, NICKNAME_UNIQUE)` recognises), updates, removes, and keeps the token and the last check. `update` takes a patch of the fields to change, sets `updated_at` to now and answers false when there is no row; `clearToken` in the patch nulls both token columns, `clearCheck` nulls both check columns. `putToken`, `clearToken` and `putCheck` do not touch `updated_at`. `putCheck` stores the check as JSON and answers the stored `last_check_at`, or null when there is no row. `getToken` answers null unless both token columns are set. `remove` answers false when there is no row.
- Code: `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerAccountRepo`, `BrokerAccountPatch`), `apps/server/src/db/repos.ts` (`getRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## broker_symbols caches a platform's exchanges for a ticker
One row per platform and ticker (the primary key): the `order_exchange` and the `price_exchange` a platform resolved, and when (`resolved_at`). `brokerSymbolRepo.put` is an upsert that sets both exchanges and moves `resolved_at` to now; `get` answers the pair and the instant, or null.
- Code: `apps/server/src/db/schema-broker.ts` (`brokerSymbols`), `apps/server/src/domain/broker/repo-types.ts` (`BrokerSymbolRepo`), `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`)
- Tests: `apps/server/test/db-broker-repos.test.ts`

## The symbol cache
`resolveCached` trims and upper-cases the ticker (as a session stores it) and answers its exchanges from `broker_symbols` when a row exists, without calling the platform. Otherwise it asks the session's `resolve`, stores a hit with `brokerSymbolRepo.put` and answers it; a miss (null) is never stored, so the next call asks the platform again. Rows never expire in this stage.
- Code: `apps/server/src/domain/broker/symbols.ts` (`resolveCached`)
- Tests: `apps/server/test/broker-symbols.test.ts`
