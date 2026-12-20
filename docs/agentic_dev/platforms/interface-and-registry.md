# Platforms: The interface and the registry
Scope: the types every platform adapter speaks, the error type, the registry that lists the platforms, what mPOP and Meritz declare about themselves, the readers for the broker's number text and the masking of secrets in a message.
Read with: [README.md](README.md), [the capture masking](../shared/capture-masking.md) (the other masking in the app).
Main code: `packages/brokers/src/types.ts`, `packages/brokers/src/errors.ts`, `packages/brokers/src/numbers.ts`, `packages/brokers/src/mask.ts`, `packages/brokers/src/registry.ts`, `packages/brokers/src/meritz/info.ts`, `packages/brokers/src/fake/fake.ts`, `packages/brokers/src/index.ts`

## A platform states what it can do
`PlatformInfo` is a platform's own description: its id (`meritz` or `mpop`), its markets (`us`), its credential fields, its order abilities (`null` when the app cannot place orders there), where its fills come from (`api`, `screenshot`) and whether it gives live prices. A credential field names its key, a catalog key for its label, whether it is secret, its longest length and whether it is `unique` (no two accounts of the platform may hold the same value: Meritz issues one token per app key). A `Platform` is an info plus an optional `open`, which builds a `PlatformSession` for one account from its secrets and the injected `PlatformDeps` (`fetch`, the clock, `sleep`, a token store bound to the account and a log line). A platform with no `open` has no API.
- Code: `packages/brokers/src/types.ts` (`PlatformInfo`, `CredentialField`, `Platform`, `PlatformDeps`, `AccountSecrets`, `TokenStore`, `StoredToken`)
- Tests: `packages/brokers/test/registry.test.ts`

## A session reads one account
A `PlatformSession` is bound to one account and offers `check` (the login and account check, an `AccountCheck`: either `ok` with the account number's `match`, `mismatch` or `unchecked`, the orderable USD, the holding count and whether prices are `realtime`, `delayed` or `unknown`, or a failure with its `reason`, a `code` and a masked `detail` of at most 300 characters), `cash`, `holdings`, `resolve` (a ticker to its order and price exchanges, or null), `todayOrders`, `executions` of one order and `reservations` over a date range. Money is bigint myriadths and share counts are whole numbers with a `fraction` flag; dates are `ISODate` and other times are the platform's text.
- Code: `packages/brokers/src/types.ts` (`PlatformSession`, `AccountCheck`, `CheckFailure`, `Holding`, `SymbolRef`, `OrderRef`, `OrderState`, `OrderStatus`, `Execution`, `ReservationRef`, `ReservationState`)

## A broker failure is a BrokerError
`BrokerError` carries a `kind` (`login`, `unreachable`, `refused` or `parse`), a short `code` and a message that is already masked: no credential or token is in it. When no message is given it is the code.
- Code: `packages/brokers/src/errors.ts` (`BrokerError`, `BrokerErrorKind`)

## The registry lists the platforms
`makeRegistry` takes the platforms and refuses two with one id (`duplicate platform <id>`); it gives `get` (null for an unknown id), `list` in the given order and `withOrders` (the platforms whose `orders` is not null). `defaultRegistry` holds `meritzPlatform` (the full Meritz platform: its info and `openMeritz`, see [meritz.md](meritz.md)) and mPOP, in that order. `isPlatformId` narrows a value to `meritz` or `mpop`.
- Code: `packages/brokers/src/registry.ts` (`makeRegistry`, `defaultRegistry`, `isPlatformId`, `Registry`), `packages/brokers/src/meritz/session.ts` (`meritzPlatform`)
- Tests: `packages/brokers/test/registry.test.ts`

## mPOP has no API
`MPOP_INFO` has no credential fields, no order abilities, fills from screenshots only and no live prices; `mpopPlatform` is that info with no `open`.
- Code: `packages/brokers/src/registry.ts` (`MPOP_INFO`, `mpopPlatform`)
- Tests: `packages/brokers/test/registry.test.ts`

## What Meritz declares
`MERITZ_INFO` has three credential fields: `appKey` (secret, 256, unique), `appSecret` (secret, 256) and `macAddress` (not secret, 64); their labels are `settings.accounts.field.meritz.<key>`. It places limit, market, LOC, MOC, LOO and MOO orders, no stop orders, takes reservations and has a cut-off of 30 minutes before the close. Its fills come from the API and its prices are live. The base URL, the request time limit (15 s) and the pace between requests (120 ms) are constants of the same file.
- Code: `packages/brokers/src/meritz/info.ts` (`MERITZ_INFO`, `MERITZ_BASE_URL`, `MERITZ_TIMEOUT_MS`, `MERITZ_PACE_MS`)
- Tests: `packages/brokers/test/registry.test.ts`
- Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`

## The fake platform
`makeFakeBroker(seed)` builds a `FakeBroker` (the `seed`, the `calls` log and the `opened` accounts); `fakePlatform(broker, info)` is a read-only platform over it, with Meritz's info unless one is given, which tests register in Meritz's place (import `@st/brokers/fake`). It has no place, cancel or reserve and never uses the network. `open` records the account; each session method logs its name (`check`, `cash`, `holdings`, `resolve:<ticker>`, `todayOrders`, `executions:<orderNo>`, `reservations:<from>:<to>`). On its first call a session puts the token `fake-token` (valid 7 days from `now`) into the token store when the store holds none. The seed is read on every call. With `fail` set, `check` answers `ok: false` (reason `fail`, code `fake`, detail `fake <fail>`) and every other method throws a `BrokerError` of that kind. `check` counts the distinct tickers held with shares or a fraction, and defaults `prices` to `realtime` and `accountNumber` to `unchecked`. `reservations` keeps those whose days overlap the range.
- Code: `packages/brokers/src/fake/fake.ts` (`makeFakeBroker`, `fakePlatform`, `FakeSeed`, `FakeBroker`)
- Tests: `packages/brokers/test/fake.test.ts`

## Numbers come from text without floats
`toMyriadths` reads decimal text (`-12.3456`, trimmed; no exponent, no thousands comma, no bare `.5` or `5.`) or a number (through its `String`) into bigint myriadths, rounded half away from zero; anything else is a `BrokerError` `parse` `bad-number`. `toMyriadthsOrNull` turns an empty text, null and undefined into null. `toShares` keeps the whole part of a non-negative count as a safe integer and flags a fraction held back; anything else is `parse` `bad-shares`.
- Code: `packages/brokers/src/numbers.ts` (`toMyriadths`, `toMyriadthsOrNull`, `toShares`)
- Tests: `packages/brokers/test/numbers.test.ts`

## Secrets are masked in any text that leaves
`maskSecrets` takes a text and the secrets that may be in it. It masks the longest secret first, so a short secret inside a long one cannot fragment it. Empty, null and undefined secrets are skipped; a secret of more than 8 characters goes through `maskKey` (its first and last 4 characters stay, so `ABCDEFGHIJKLMNOP` shows as `ABCD....MNOP`), a shorter one is replaced whole by `....`.
- Code: `packages/brokers/src/mask.ts` (`maskSecrets`), `packages/ingest/src/mask-key.ts` (`maskKey`)
- Tests: `packages/brokers/test/mask.test.ts`
