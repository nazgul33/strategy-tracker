# Platforms: agent index

Scope: the trading platforms (the brokers an account can sit at): the platform types and the registry in `packages/brokers/`, what each platform can do, and the numbers and masking helpers every adapter uses.

A platform is a broker the owner trades at. Meritz has an Open API that the app reads (and, in later stages, orders through); mPOP has no API, so its fills come in as screenshots. Each platform states what it can do in a `PlatformInfo`, and the registry is the one place that lists them. The package `packages/brokers/` never imports `apps/`.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [interface-and-registry.md](interface-and-registry.md) | The platform types, the error type, the registry with mPOP and Meritz's settings, the number readers and the secret masking. | `packages/brokers/src/` |
| [meritz.md](meritz.md) | The Meritz client (token, requests, pacing, errors, paging, masking) and its reads, code maps, ticker resolution and account check. | `packages/brokers/src/meritz/` |
| [accounts-and-secrets.md](accounts-and-secrets.md) | The `BROKER_SECRET_KEY` variable, the secret box that seals stored broker credentials and tokens, and what a lost or changed key does. | `apps/server/src/wire/broker/secret-box.ts`, `apps/server/src/wire/deps.ts` |
| [tables.md](tables.md) | The `broker_accounts` and `broker_symbols` tables, what `settings_json` holds, how instants are stored and the two repositories. | `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/domain/broker/repo-types.ts` |
| [design-record.md](design-record.md) | The specs and plans behind this folder. | none |
