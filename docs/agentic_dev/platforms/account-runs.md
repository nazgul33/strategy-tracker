# Platforms: Account runs
Scope: how a run is tied to a broker account: the `run_brokers` row and the repository that reads it.
Read with: [README.md](README.md), [tables.md](tables.md), [orders-and-fills.md](orders-and-fills.md).
Main code: `apps/server/src/db/repos-run-brokers.ts`, `apps/server/src/db/schema-broker-orders.ts`, `apps/server/src/domain/broker/repo-types.ts`

## A run's broker link
A run that trades at a broker account has one `run_brokers` row (`run_id`, `account_id`, `level`); a run without one is an mPOP run, whose fills come in as screenshots. The row is written by the run repositories' create transactions (`NewRun.brokerAccountId`), never by `RunBrokerRepo`, which only reads. `level` is `manual` for every row the app writes. `getRepos` gives `runBrokerRepo`:
- `get(runId)` answers the row (`level`, `createdAt` as epoch milliseconds) or null.
- `runsOnAccount(accountId)` lists the account's runs by run id with their name, ticker, strategy key and status, whatever the status.
- `accountRuns()` maps the run id of every account run, closed ones included, to its account's platform.
- `liveAccountIds()` lists the accounts that a run which is not closed names, never a retired account.
- `accountHasRecords(accountId)` is true when a `run_brokers` row or a `broker_orders` row names the account.
- Code: `apps/server/src/db/repos-run-brokers.ts` (`getRunBrokerRepos`), `apps/server/src/domain/broker/repo-types.ts` (`RunBrokerRepo`, `RunBrokerRow`, `AccountRun`), `apps/server/src/domain/repo-types.ts` (`NewRun`)
- Tests: `apps/server/test/db-broker-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md` (Data model)
