# Platforms: Account runs
Scope: how a run is tied to a broker account: the `run_brokers` row and the repository that reads it, the create check and its refusal codes, and what removing an account does.
Read with: [README.md](README.md), [tables.md](tables.md), [orders-and-fills.md](orders-and-fills.md), [accounts-and-secrets.md](accounts-and-secrets.md) (the sessions and the removal's service).
Main code: `apps/server/src/wire/broker/panel.ts`, `apps/server/src/domain/broker/run-broker-wire.ts`, `apps/server/src/db/repos-run-brokers.ts`, `apps/server/src/db/schema-broker-orders.ts`, `apps/server/src/domain/broker/repo-types.ts`, `apps/server/src/domain/broker/run-broker.ts`, `apps/server/src/wire/broker/wiring.ts`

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

## Creating an account run
The create body of the three strategies (`POST /api/runs`, `/api/vr/runs`, `/api/ib/runs`) may carry `brokerAccountId`; an absent key is an mPOP run, so older clients and tests are unchanged. After its own body checks and before the insert, each route calls `prepareBroker`, which reads the key (`brokerAccountIdOf`) and runs `RunBrokerCreate.check(accountId, ticker)`. A refusal is a `RunBrokerRefusal` that the route answers as `{ error: code }` with its status, and nothing is written:
- 400 `invalid brokerAccountId`: the key is present and not a positive 32-bit integer (`0`, `-1`, `1.5`, `'3'` and `null` are all refused).
- 404 `broker-account-unknown`: no live account has the id (`list`, so a retired account is unknown too).
- 503 `broker-off`: the account's platform has no orders half, or the server has no service (no `BROKER_SECRET_KEY`).
- 502 `broker-unreachable`: the session cannot open (unreadable secrets, a login or network failure) or `resolve` throws.
- 422 `broker-ticker-unknown`: `resolve` gave no symbol. A miss is never cached; a hit is stored in `broker_symbols` (`resolveCached`), so the second check of a ticker makes no platform call.
The write is atomic: the create transaction of each run repository inserts the `run_brokers` row (level `manual`) beside the run when `brokerAccountId` is given (`NewRun`, `NewVrRun`, `NewIbRun`), so a duplicate name leaves no link. `main.ts` builds the service with `makeBrokerWiring` and passes `runBroker` to `createApp`; `runCreate` is undefined without a key.
- Code: `apps/server/src/domain/broker/run-broker.ts` (`RunBrokerRefusal`, `brokerAccountIdOf`, `makeRunBrokerCreate`, `prepareBroker`, `RunBrokerCreate`), `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `BrokerWiring`), `apps/server/src/http/routes/runs-create.ts` (`runsCreateRouter`), `apps/server/src/http/routes/vr.ts` (`vrRouter`), `apps/server/src/http/routes/ib.ts` (`ibRouter`), `apps/server/src/db/repos-mr-runs.ts` (`getMrRunRepos`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`), `apps/server/src/db/repos-ib.ts` (`getIbRepos`), `apps/server/src/domain/vr/repo-types.ts` (`NewVrRun`), `apps/server/src/domain/ib/repo-types.ts` (`NewIbRun`)
- Tests: `apps/server/test/run-broker-create.test.ts`, `apps/server/test/http-runs-broker.test.ts`, `apps/server/test/db-run-broker-create.test.ts`

## Removing an account retires it when it has history
`DELETE /api/broker/accounts/:id` refuses with 409 `account-in-use` and `runs` (`{ id, name }` of each) while a run that is not closed names the account (`runsUsingOf`: `runsOnAccount` without the closed runs). Otherwise `accountHasRecords` decides: an account with no `run_brokers` and no `broker_orders` row is deleted as before; any other is retired (`BrokerAccountRepo.retire`), because the foreign keys keep its history. A retired account leaves `list` (Settings, the create dropdown, the `credential-taken` check), its secrets and token are wiped, its nickname is free again and a closed run's panel still reads its label (`labelOf`). Both ways drop the account's session, which closes it, and answer as a plain removal; the log line says `retired` or `removed`.
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`), `apps/server/src/wire/broker/wiring.ts` (`runsUsingOf`)
- Tests: `apps/server/test/broker-accounts-remove.test.ts`, `apps/server/test/broker-wiring.test.ts`

## The panel's answer
`BrokerPanel` (`makeBrokerPanel`, built by `makeBrokerWiring` as `BrokerWiring.panel`) is the service the web's Broker panel reads; the routes are a later task.
- `panel(runId)` answers null for no such run (no `run_brokers` row and none of the MR, VR or IB run repositories has it), `{ broker: null }` for an mPOP run, else `{ broker: RunBrokerWire }`: the account (`id`, `nickname`, `platform`, `accountLast4`, read with `labelOf`, so a retired account still shows), the `level`, the live state (`off` until the live connection exists), the run's orders and reservations (`forRun` of the New York today: that day's rows plus any not final; a reservation or order whose route is still `wait` has no run and is not listed) and the asks. The asks are the account's `asked` orders on the run's ticker that the run is a candidate for (`candidatesFor`); a closed run has none. `RunBrokerWire` is the server twin of the web's `RunBrokerDto` and goes through `jsonBig`: prices and `avgPrice` are bigint myriadths, `placedAt` is `YYYY-MM-DD HH:MM:SS` UTC.
- `answer(runId, orderId, to)` calls `answerRoute`. A `runId` from the panel must name a run on the order's account and ticker, else the outcome is `no-ask`; Telegram passes null. An outcome of `now` with a run and rows written sends `fillsWaiting`. `routeInfo(orderId)` gives the order number, ticker and the account's runs for a reply's wording.
- Code: `apps/server/src/wire/broker/panel.ts` (`makeBrokerPanel`, `BrokerPanel`, `PanelRepos`), `apps/server/src/domain/broker/run-broker-wire.ts` (`RunBrokerWire`, `toOrderWire`, `toReservationWire`, `toAskWire`, `avgPriceOf`), `apps/server/src/wire/broker/wiring.ts` (`BrokerWiring`)
- Tests: `apps/server/test/broker-panel.test.ts`
