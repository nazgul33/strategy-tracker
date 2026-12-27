# Platforms: agent index

Scope: the trading platforms (the brokers an account can sit at), all of it: the platform layer and registry in `packages/brokers/`, the Meritz client and its reads, accounts and secrets (the secret box, the accounts service), the `broker_*` tables, account runs (their orders and fills, the sweeps, the live connection, Telegram and the Broker panel), the `/api/broker/accounts` routes and the two run broker routes, the Settings Accounts section and the owner's check script.

A platform is a broker the owner trades at. Meritz has an Open API that the app reads (and, in later stages, orders through); mPOP has no API, so its fills come in as screenshots. Each platform states what it can do in a `PlatformInfo`, and the registry is the one place that lists them. The package `packages/brokers/` never imports `apps/`.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [interface-and-registry.md](interface-and-registry.md) | The platform types, the error type, the registry with mPOP and Meritz's settings, the number readers and the secret masking. | `packages/brokers/src/` |
| [meritz.md](meritz.md) | The Meritz client (token, requests, pacing, errors, paging, masking) and its reads, code maps, ticker resolution and account check. | `packages/brokers/src/meritz/` |
| [meritz-notices.md](meritz-notices.md) | The Meritz live notice stream: the subscribe frame, reading a frame into an order notice, reconnect and backoff, the session limit, and the account-number match. | `packages/brokers/src/meritz/notices.ts`, `packages/brokers/src/meritz/stream.ts`, `packages/brokers/src/meritz/account-match.ts` |
| [accounts-and-secrets.md](accounts-and-secrets.md) | The `BROKER_SECRET_KEY` variable, the secret box, what a lost or changed key does, and the accounts service: input rules, token and session of each account, add, edit, remove, Test connection. | `apps/server/src/wire/broker/` |
| [tables.md](tables.md) | The broker tables (`broker_accounts` with its retired state, `broker_symbols`, `run_brokers`, `broker_orders`, `broker_fills`), what `settings_json` holds, how instants are stored, the account repository and the symbol cache. | `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/domain/broker/repo-types.ts` |
| [account-runs.md](account-runs.md) | A run's broker link: the `run_brokers` row and `RunBrokerRepo`, the create check and its codes, the removal that retires an account with history, and the Broker panel's answer. | `apps/server/src/db/repos-run-brokers.ts`, `apps/server/src/domain/broker/run-broker.ts` |
| [orders-and-fills.md](orders-and-fills.md) | The stored orders, reservations and executions of an account, the route column, the evidence lookup of a broker row, the account sync, finality, routing and the intake into Pending. | `apps/server/src/db/repos-broker-orders.ts`, `apps/server/src/db/repos-broker-evidence.ts` |
| [sweeps.md](sweeps.md) | The close sweeps (16:20 and 20:10), the start-up sweep, one sweep at a time with a promise chain per account, and a sweep that fails. | `apps/server/src/wire/broker/sweeps.ts`, `apps/server/src/pipeline/broker-sweep.ts` |
| [live-connection.md](live-connection.md) | The live notice connection on the server: one stream per account a run names, a notice or a reconnect only triggers a read of the account, and the live state the panel shows. | `apps/server/src/wire/broker/live.ts`, `apps/server/src/wire/broker/wiring.ts` |
| [telegram.md](telegram.md) | The Telegram side of account runs: the `bk:` callback branch, the routing ask, the fills-waiting line, the late-fill warning and the photo refusal. | `packages/telegram/src/broker.ts`, `packages/telegram/src/i18n-broker.ts` |
| [routes.md](routes.md) | The five `/api/broker/accounts` routes (answers, errors, the body check, no echo of a secret), the two run broker routes and the wiring in `main.ts`. | `apps/server/src/http/routes/broker-accounts.ts`, `apps/server/src/http/routes/run-broker.ts` |
| [web.md](web.md) | The web side of broker accounts: the client, the Accounts section of the Settings page, the add, edit and remove dialogs, Test connection, what is shown and sent, the catalog keys, the Broker field of the three create forms, the Broker panel of the run pages, no upload on an account run, the `broker` fill badge. | `apps/web/src/components/broker/`, `apps/web/src/api.broker.ts`, `apps/web/src/components/forms/BrokerField.tsx` |
| [design-record.md](design-record.md) | The specs and plans behind this folder. | none |
