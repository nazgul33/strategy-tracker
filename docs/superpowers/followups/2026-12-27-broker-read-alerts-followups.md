# Broker read alerts: followups

Plan: `docs/superpowers/plans/2026-12-27-broker-read-alerts.md`. Left alone on the way.

- Only a read that fails as a whole is told. An order whose executions cannot be read is logged `sync failed`, stays untaken and is read again at every read, with no message (`syncAccount` in `apps/server/src/domain/broker/sync.ts`).
- While the state row cannot be loaded nothing is told, and while it cannot be stored a message comes again at each read that gives one; both are in the log (`apps/server/src/wire/broker/read-watch.ts`).
- A state is dropped when no read was counted since the oldest open run was created. So a run made and the older one closed with no read between forgets an open outage and the last good read of an account that was watched all along; the read still goes back to the new run's day (`stateSince` in `apps/server/src/domain/broker/read-outage.ts`).
- No days are named for a state with no good read and no open outage, so those of a run made while the server was off for more than 7 days are lost without a word (`gapBefore`, same file).
- With an outage stored and no good read, the days start at the creation of the oldest open run. An account that was there before `broker_account_reads` and whose first counted read after the deploy fails is so told, at its recovery, of days from its run's creation on, though the app read them before. Starting at the later of `failedAt` and that creation would end it.
- When the days to check reach no chat, the last good read is kept, so that they are named again. Named on a later day, the range can then take in a day that the first good read did bring.
- A 20:10 sweep that comes while a start-up sweep runs shares it, so that day's reminder is left out.
