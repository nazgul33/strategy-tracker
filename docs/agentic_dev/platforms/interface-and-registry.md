# Platforms: The interface and the registry
Scope: the types every platform adapter speaks, the error type, the registry that lists the platforms, what mPOP and Meritz declare about themselves, the readers for the broker's number text and the masking of secrets in a message.
Read with: [README.md](README.md), [the capture masking](../shared/capture-masking.md) (the other masking in the app).
Main code: `packages/brokers/src/types.ts`, `packages/brokers/src/errors.ts`, `packages/brokers/src/numbers.ts`, `packages/brokers/src/mask.ts`, `packages/brokers/src/registry.ts`, `packages/brokers/src/meritz/info.ts`, `packages/brokers/src/fake/fake.ts`, `packages/brokers/src/index.ts`

## A platform states what it can do
`PlatformInfo` is a platform's own description: its id (`meritz` or `mpop`), its markets (`us`), its credential fields, its order abilities (`null` when the app cannot place orders there), where its fills come from (`api`, `screenshot`) and whether it gives live prices. A credential field names its key, a catalog key for its label, whether it is secret, its longest length and whether it is `unique` (no two accounts of the platform may hold the same value: Meritz issues one token per app key). A `Platform` is an info plus an optional `open`, which builds a `PlatformSession` for one account from its secrets and the injected `PlatformDeps` (`fetch`, the clock, `sleep`, a token store bound to the account, a log line and an optional `WebSocket` constructor; without one there is no live stream). A platform with no `open` has no API.
- Code: `packages/brokers/src/types.ts` (`PlatformInfo`, `CredentialField`, `Platform`, `PlatformDeps`, `AccountSecrets`, `TokenStore`, `StoredToken`)
- Tests: `packages/brokers/test/registry.test.ts`

## A session reads one account
A `PlatformSession` is bound to one account and offers `check` (the login and account check, an `AccountCheck`: either `ok` with the account number's `match`, `mismatch` or `unchecked`, the orderable USD, the holding count and whether prices are `realtime`, `delayed` or `unknown`, or a failure with its `reason`, a `code` and a masked `detail` of at most 300 characters), `cash`, `holdings`, `resolve` (a ticker to its order and price exchanges, or null), `todayOrders`, `ordersBetween` (the order history over platform order dates, both ends included), `executions` of one order and `reservations` over a date range, and `close`, which closes any stream and is idempotent (a session with no stream resolves at once). `notices`, when present, opens a live stream of order events. Money is bigint myriadths and share counts are whole numbers with a `fraction` flag; dates are `ISODate`; a time is the platform's text and, for an order's `placedAt` and an execution's `filledAt`, also an epoch-ms instant (`placedAtMs`, `filledAtMs`; null when the text does not parse). An order's `fee` is the commission plus the local costs in myriadths, with both in `feeParts`, and null when the read has neither (every history row).
- Code: `packages/brokers/src/types.ts` (`PlatformSession`, `AccountCheck`, `CheckFailure`, `Holding`, `SymbolRef`, `OrderRef`, `OrderState`, `OrderStatus`, `Execution`, `ReservationRef`, `ReservationState`)

## A live stream has its own types
The types of a live order stream are in the same file and carry no platform detail. `OrderNotice` is one order event: the order number, the number of the order it amends (null for a new order), the order date (null when the event gives none), its `kind` (`new`, `modify`, `cancel`), ticker, `side` (null when unknown), shares, price (null when none), `filledShares` and `fillPrice` of this event only, whether it was `refused`, whether it says the order `expired` ([how Meritz is read](meritz-notices.md#a-frame-is-an-ack-an-error-a-notice-or-nothing)), and the account's `acno` and `asno`, which are never logged. `NoticeHandlers` gives the three callbacks of a stream (`notice`, `state` with `up` or `down`, and `trouble` with a code and a detail) and a `NoticeStream` closes it. `WebSocketLike` is the part of a socket the stream uses (`readyState`, `send`, `close` and the four `on...` handlers) and `WebSocketCtor` builds one from a URL, so tests inject a fake socket and the app injects the runtime's.
- Code: `packages/brokers/src/types.ts` (`OrderNotice`, `NoticeHandlers`, `NoticeStream`, `WebSocketLike`, `WebSocketCtor`, `PlatformDeps`)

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
`makeFakeBroker(seed)` builds a `FakeBroker` (the `seed`, the `calls` log and the `opened` accounts); `fakePlatform(broker, info)` is a read-only platform over it, with Meritz's info unless one is given, which tests register in Meritz's place (import `@st/brokers/fake`). It has no place, cancel or reserve and never uses the network. `open` records the account; each session method logs its name (`check`, `cash`, `holdings`, `resolve:<ticker>`, `todayOrders`, `ordersBetween:<from>:<to>`, `executions:<orderNo>`, `reservations:<from>:<to>`, `close`). On its first `check` or read a session puts the token `fake-token` (valid 12 hours from `now`) into the token store when the store holds none. The seed is read on every call. With `fail` set, `check` answers `ok: false` (reason `fail`, code `fake`, detail `fake <fail>`) and every read throws a `BrokerError` of that kind. `check` counts the distinct tickers held with shares or a fraction, and defaults `prices` to `realtime` and `accountNumber` to `unchecked`. `reservations` keeps those whose days overlap the range, and `ordersBetween` keeps the seeded `history` orders whose order date is inside the range, both ends included. `close` records `close`, closes every fake stream and may be called again. The `FakeBroker` also holds `streams`; `packages/brokers/src/fake/fake.ts` re-exports the cues and the stream functions, so `@st/brokers/fake` reaches all of them.
- Code: `packages/brokers/src/fake/fake.ts` (`makeFakeBroker`, `fakePlatform`, `FakeSeed`, `FakeBroker`)
- Tests: `packages/brokers/test/fake.test.ts` (the date ranges), `apps/server/test/broker-account-read.test.ts`, `apps/server/test/broker-accounts.test.ts`, `apps/server/test/broker-sessions.test.ts`

### The cues play the owner at the broker
The session has no `place`, `modify` or `cancel`; tests and the e2e smoke call cue functions that change the seed as the owner would. `fakeOwnerOrder` adds an open order to `orders` (its time parsed by `meritzInstant`, the exchange from `symbols` unless given, `fee` null). `fakeOwnerReservation` adds a period reservation. `fakeFill` appends executions (with `filledAtMs`), adds to the order's filled shares, amount and average price, sets `fee` (and `feeParts` with the whole fee as commission) when a fee is given, and sets the status by `orderStatusOf`. `fakeRefuse` marks the order refused with a reason. `fakeRollDay` moves every order of `orders` to `history` with `fee` and `feeParts` null, as a history read shows them, and empties `orders`. The seed has no fees map: `OrderState.fee` holds it.
- Code: `packages/brokers/src/fake/fake-cues.ts` (`fakeOwnerOrder`, `fakeOwnerReservation`, `fakeFill`, `fakeRefuse`, `fakeRollDay`)
- Tests: `apps/server/test/broker-sync.test.ts`, `apps/server/test/broker-account-read.test.ts`

### The fake notice stream
A session has `notices` only when `deps.WebSocket` is given (any value), as on Meritz. Each `notices(h)` call records `notices`, adds a `FakeStream` to `broker.streams` and reports `up`; the stream's `close()` records `close` and marks it closed. `fakeNotice` gives a notice to every open stream; `fakeDropStreams` closes every open stream and reports `down`, and the next `notices()` call opens a fresh one.
- Code: `packages/brokers/src/fake/fake-stream.ts` (`FakeStream`, `openFakeStream`, `fakeNotice`, `fakeDropStreams`)
- Tests: `apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`

## Numbers come from text without floats
`toMyriadths` reads decimal text (`-12.3456`, trimmed; no exponent, no thousands comma, a leading dot such as `.688` is read, a bare `.` or `5.` is not) or a number (through its `String`) into bigint myriadths, rounded half away from zero; anything else is a `BrokerError` `parse` `bad-number`. `toMyriadthsOrNull` turns an empty text, null and undefined into null. `toShares` keeps the whole part of a non-negative count as a safe integer and flags a fraction held back; anything else is `parse` `bad-shares`.
- Code: `packages/brokers/src/numbers.ts` (`toMyriadths`, `toMyriadthsOrNull`, `toShares`)
- Tests: `packages/brokers/test/numbers.test.ts`

## Secrets are masked in any text that leaves
`maskSecrets` takes a text and the secrets that may be in it. It masks the longest secret first, so a short secret inside a long one cannot fragment it. Empty, null and undefined secrets are skipped; a secret of more than 8 characters goes through `maskKey` (its first and last 4 characters stay, so `ABCDEFGHIJKLMNOP` shows as `ABCD....MNOP`), a shorter one is replaced whole by `....`.
- Code: `packages/brokers/src/mask.ts` (`maskSecrets`), `packages/ingest/src/mask-key.ts` (`maskKey`)
- Tests: `packages/brokers/test/mask.test.ts`
