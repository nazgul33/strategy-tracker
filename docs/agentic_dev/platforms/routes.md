# Platforms: Routes
Scope: the five session-guarded routes under `/api/broker/accounts` (list, add, edit, remove, Test connection), their answers and errors, the two run broker routes, and how all are wired.
Read with: [README.md](README.md), [accounts-and-secrets.md](accounts-and-secrets.md) (the service the routes call and its rules).
Main code: `apps/server/src/http/routes/broker-accounts.ts`, `apps/server/src/http/routes/run-broker.ts`, `apps/server/src/http/app.ts`, `apps/server/src/main.ts`

## The routes
All five sit behind the session login (the app's auth middleware, 401 without it). An account is the `AccountWire` of the service and never carries a secret value or the full number.

| Route | Answer |
| --- | --- |
| `GET /api/broker/accounts` | 200 `AccountsListWire`: `storable`, `platforms` (id and credential fields of each platform with an orders half) and `accounts`. |
| `POST /api/broker/accounts` | 201 `AccountWire`. |
| `PATCH /api/broker/accounts/:id` | 200 `AccountWire`. |
| `DELETE /api/broker/accounts/:id` | 200 `{ ok: true }`: the account is deleted, or retired when it has runs or orders on record ([account-runs.md](account-runs.md#removing-an-account-retires-it-when-it-has-history)); 409 `account-in-use` while a run that is not closed names it. |
| `POST /api/broker/accounts/:id/test` | 200 `{ check, checkedAt }`, also when the check failed (`check.ok` false). |

- Code: `apps/server/src/http/routes/broker-accounts.ts` (`brokerAccountsRouter`), `apps/server/src/http/app.ts` (`createApp`)
- Tests: `apps/server/test/http-broker-accounts.test.ts`

## Errors
- Without `HttpDeps.brokerAccounts` every route answers 503 `{ error: 'off' }`.
- A `BrokerAccountError` of the service answers its status with `{ error: code, ...extra }`: 400 for a refused input (`invalid-platform`, `invalid-nickname`, `invalid-account-number`, `invalid-credential` with `field`, `immutable-field`), 404 `not-found`, 409 for `nickname-taken`, `credential-taken` (with `field`), `broker-key-missing`, `secrets-unreadable` and `account-in-use` (with `runs`).
- An `:id` that is not a canonical positive decimal (`parseId`) is 404 `{ error: 'not-found' }`, as is an id the service does not know (without a key, an edit or a Test connection answers 409 `broker-key-missing` first).
- The body of an add or an edit must be a JSON object: `null`, an array, a string, a number, an empty body or unparseable JSON is 400 `{ error: 'invalid-body' }` before the service is called (the service alone would read it as `{}`, and an edit would then change only `updated_at`).
- Any other throw (a driver error can carry the sealed value in its message) is 500 `{ error: 'internal' }`; the log line names the method, the path and the error's class name, never its message.
- Code: `apps/server/src/http/routes/broker-accounts.ts` (`brokerAccountsRouter`)
- Tests: `apps/server/test/http-broker-accounts.test.ts`

## The run broker routes
Two session-guarded routes serve the web's Broker panel of an account run, over `HttpDeps.brokerPanel` (`broker.panel` of the wiring, built with or without `BROKER_SECRET_KEY`).
- `GET /api/runs/:id/broker` answers 200 `{ broker }` (the run's account, level, live state, day, orders, reservations and asks; prices and average prices are myriadths strings through `jsonBig`), `{ broker: null }` for an mPOP run, 404 `{ error: 'not found' }` for no such run and 400 `{ error: 'invalid id' }` for an id `parseId` refuses. Without a panel it answers `{ broker: null }` for any id.
- `POST /api/runs/:id/broker/asks/:orderId` with `{ to: 'run' | 'personal' }` answers the ask. A run answer names the URL's run (`{ route: 'run', runId }`). 200 `{ answered: 'now' | 'before', route, runId }` (`runId` null for Personal); 400 `invalid to` for any other body (before the panel is called) and `invalid id` for a bad id; 409 `route-stale` when the run is no longer a candidate; 404 `not found` for no such ask, an ask of another account or ticker, and for any answer without a panel.
- Ruling: the panel's outcome `no-ask` is 404 `not found`, `stale` is 409 `route-stale`, `before` is 200 (an answer given earlier is told, not refused).
- Code: `apps/server/src/http/routes/run-broker.ts` (`runBrokerRouter`), `apps/server/src/http/app.ts` (`HttpDeps`), `apps/server/src/wire/broker/panel.ts` (`BrokerPanel`)
- Tests: `apps/server/test/http-run-broker.test.ts`

## No trace of a secret
A Meritz answer that echoes the app key, the app secret, the token and the account number leaves none of them in a response, in the stored check or in a log line; the number appears only as `****` and its last four digits. Three layers share the work. The Meritz client masks every detail and log line it builds (`makeMasker`: the key, the secret and the current token through `maskSecrets`, then the account number whole as `****<last4>`). The service masks only an error that is thrown (`maskSecrets` in the fallback of `run`, after the number is replaced whole by `****<last4>`). The router never echoes an unexpected error's message.
- Code: `packages/brokers/src/meritz/http.ts` (`makeMasker`), `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`), `packages/brokers/src/mask.ts` (`maskSecrets`), `apps/server/src/http/routes/broker-accounts.ts` (`brokerAccountsRouter`)
- Tests: `apps/server/test/http-broker-accounts-secrets.test.ts`

## Wiring
`main.ts` calls `makeBrokerWiring` once and hands its `accounts` to `createApp` as `brokerAccounts` (its `runCreate` as `runBroker`, its `panel` as `brokerPanel`). The wiring builds the one service with the repository, `defaultRegistry()`, the secret box (null without `BROKER_SECRET_KEY`), the global `fetch`, `Date.now`, `Bun.sleep`, the runtime's `WebSocket` and a `[broker]`-prefixed log; `runsUsing` is the account's runs that are not closed, and `hasRecords` is `accountHasRecords`. Neither the env nor the key is logged.
- Code: `apps/server/src/main.ts` (`main`), `apps/server/src/http/app.ts` (`HttpDeps`), `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `BrokerWiringDeps`)
- Tests: `apps/server/test/main-boot-order.test.ts`, `apps/server/test/broker-wiring.test.ts`
