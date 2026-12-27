# Broker read alerts: followups

Plan: `docs/superpowers/plans/2026-12-27-broker-read-alerts.md`. Left alone on the way.

- Only a read that fails as a whole is told. An order whose executions cannot be read is logged `sync failed`, stays untaken and is read again at every read, with no message (`syncAccount` in `apps/server/src/domain/broker/sync.ts`).
- While the state row cannot be loaded nothing is told, and while it cannot be stored a message comes again at each read that gives one; both are in the log (`apps/server/src/wire/broker/read-watch.ts`).
- What is older than the oldest run that is not closed is dropped, so closing an account's only run and creating another forgets an open outage and the last good read: the next read goes one trading day back, and no days are named (`stateSince` in `apps/server/src/domain/broker/read-outage.ts`).
- When the days to enter by hand reach no chat, the last good read is kept, so that they are named again. Named on a later day, the range can then take in a day that the first good read did bring.
