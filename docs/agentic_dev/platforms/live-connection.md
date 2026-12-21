# Platforms: The live connection
Scope: the server side of the live order-notice stream: which accounts hold a connection, what a notice or a reconnect does (only a read of the account), the debounce, the live state of the panel and what turns it off. The stream itself (frames, reconnect and backoff) is the platform's: [the Meritz notice stream](meritz-notices.md).
Read with: [README.md](README.md), [meritz-notices.md](meritz-notices.md) (the stream), [sweeps.md](sweeps.md) (the reads a notice triggers), [account-runs.md](account-runs.md) (the panel and the live accounts).
Main code: `apps/server/src/wire/broker/live.ts`, `apps/server/src/wire/broker/wiring.ts`

## One connection per account a run names
`makeLiveConnections` keeps at most one notice stream for each account of `RunBrokerRepo.liveAccountIds()` (the accounts a run which is not closed names; a retired account is never one). It gets the stream from the account's cached session (`BrokerSessions.session`, `PlatformSession.notices`), so the stream and the reads share one session and one token. `refreshAccounts()` opens a stream for each live account that has none and closes the stream of each account that is no longer live; `ensure(accountId)` does the same for one account. Opens and closes run one after the other, so concurrent callers never open one account twice. An account whose session was dropped (edited or removed) gets a new stream at the next `refreshAccounts` or `ensure`: the stream of a session that is no longer the cached one is closed first. A session that cannot open is logged `account <id>: live open failed: <kind>` (a kind, never a message) and tried again at the next call.
The wiring calls `refreshAccounts` at the end of every sweep (close, evening and start-up: a sweep that throws still ends with it), calls it without waiting from `start()` right after the start-up sweep is queued, and awaits `ensure` for the run's account before the panel reads its live state. Without a secret key there are no sessions and no connections.
`WebSocket` reaches the platforms through `BrokerWiringDeps.WebSocket`: `main` passes `runtimeWebSocket()` (the runtime's `globalThis.WebSocket`, cast to `WebSocketCtor`, because Bun types its handlers with `Event` where `WebSocketLike` has `unknown`). The wiring never defaults it, so no test opens a real socket. Without it a platform has no `notices` and every state is `off`.
- Code: `apps/server/src/wire/broker/live.ts` (`makeLiveConnections`, `LiveConnections`), `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `runtimeWebSocket`), `apps/server/src/wire/broker/sessions.ts` (`BrokerSessions`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`

## A notice only triggers reads
A notice is a hint that something happened, never data to store: its content is not read, stored or logged. It asks for one `refresh(accountId)`, which is `BrokerSweeps.refresh` (the account's promise chain, [one sweep at a time](sweeps.md#one-sweep-at-a-time)): the read of `todayOrders`, the sync and the intake do all the writing. The notices of one window share one read: the first notice calls `sleep(debounceMs)` (3000 ms; in the wiring, the wiring's `sleep`) and, when it ends, the read runs; notices that come meanwhile add nothing, and a notice after the sleep ended starts the next window. A refresh that throws is logged by its kind. A `trouble` event is logged as `account <id>: live trouble <code>` (the code only, never the detail). Nothing here places, changes or cancels an order. After `stop()`, a stream that was closed, or an account whose stream was replaced, a notice does nothing, even one that was waiting out its window.
- Code: `apps/server/src/wire/broker/live.ts` (`makeLiveConnections`), `apps/server/src/wire/broker/sweeps.ts` (`BrokerSweeps`)
- Tests: `apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`

## Reconnects read again
The platform's stream reconnects by itself and reports `down` and `up`. A `state('up')` that follows a `state('down')` asks for the same debounced `refresh`, so what happened while the connection was down is read; the first `up` after an open is not a reconnect. `BrokerWiring.stop()` closes the connections first (`LiveConnections.stop`: every stream closed, later opens refused), then waits for the running sweep and closes the sessions.
- Code: `apps/server/src/wire/broker/live.ts` (`makeLiveConnections`), `apps/server/src/wire/broker/wiring.ts` (`BrokerWiring`)
- Tests: `apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`

## The panel's live state
`LiveConnections.state(accountId)` is `up` (the stream reported `up` and no `down` since), `down` (opened but not up: a socket that never opens, a drop, or a session that could not open) or `off` (no stream: no `WebSocket`, a platform without `notices`, an account that no live run names, or after `stop`). The panel's `broker.live` shows it ([the panel](account-runs.md#the-panels-answer)). The fills never depend on it: a stream that never connects leaves the close sweeps and the start-up sweep to bring every fill into Pending.
- Code: `apps/server/src/wire/broker/live.ts` (`LiveConnections`), `apps/server/src/wire/broker/panel.ts` (`makeBrokerPanel`)
- Tests: `apps/server/test/broker-wiring-live.test.ts`

## Known limits
- The platform's stream has no ping or idle watch ([the notice stream](meritz-notices.md)), so a connection that stays open but silent shows `up` and its notices are missed until the next close sweep.
- An account whose session was dropped gets its new stream only at the next sweep's end or the next panel view, so a notice in between is not seen.
- A notice window is not extended by later notices (the read runs once per window), and a reconnect's read also waits out the window.
- The live state is in memory: after a restart the panel shows `down` or `off` until `start()` has opened the streams.
