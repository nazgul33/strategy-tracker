# Platforms: Telegram
Scope: the Telegram texts and buttons of account runs: the `bk:` callback branch, the routing ask, the fills-waiting line and the photo refusal. The renderers are pure; the server calls them.
Read with: [README.md](README.md), [orders-and-fills.md](orders-and-fills.md), [account-runs.md](account-runs.md).
Main code: `packages/telegram/src/broker.ts`, `packages/telegram/src/i18n-broker.ts`, `packages/telegram/src/bot.ts`

## The bk: branch
Every callback whose data starts with `bk:` is handled in `createBot` after `sc:` and before the `blocked` check, so a parked screenshot does not swallow it. The keyboard comes off first (a failed removal is logged); then `BotDeps.onBrokerAction(chatId, data)` runs when set, and the handler replies with a new message. Without a handler the press does nothing else; `onConfirm` is never called for it.
- Code: `packages/telegram/src/bot.ts` (`createBot`, `BotDeps`)
- Tests: `packages/telegram/test/bot-broker.test.ts`

## The routing ask
An owner order that several runs could own is asked as: `Main US · Meritz · ****7801: sold 10 sh TQQQ @ $60.00, order 1741400. Several runs trade TQQQ: which run are these fills for? Personal books them to no run.` The keyboard has one row per run (`Run #7 TQQQ A`, data `bk:f:<orderId>:<runId>`), then `Personal` (`bk:f:<orderId>:0`); every data string is at most 64 bytes. The answer reads: `Order 1741400 goes to Run #7 TQQQ A. Fills waiting in Pending: 2.`, `Order 1741400 is Personal: it is booked to no run.`, `Order 1741400 was already given to Run #7 TQQQ A.`, `Order 1741400 was already kept as Personal.`, `That answer no longer fits order 1741400: the run is closed or no longer trades TQQQ. Answer on a run's Broker panel.` or `Order 1741400 could not be routed. Try again from a run's Broker panel.`
- Code: `packages/telegram/src/broker.ts` (`renderRouteQuestion`, `buildBrokerRouteKeyboard`, `renderRouteAnswer`, `RouteQuestion`, `RouteAnswer`), `packages/telegram/src/i18n-broker.ts` (`BROKER_CATALOG`)
- Tests: `packages/telegram/test/broker.test.ts`, `packages/telegram/test/i18n-broker.test.ts`

## The fills-waiting line
After a sync stored new rows for a run: `Run #7 SOXL: 1 Meritz fill waits in Pending`, or `Run #7 SOXL: 3 Meritz fills wait in Pending`. The platform shows as `Meritz` (`메리츠증권` in ko); an unknown platform id is shown as it is.
- Code: `packages/telegram/src/broker.ts` (`renderFillsWaiting`, `platformName`)
- Tests: `packages/telegram/test/broker.test.ts`

## The photo refusal
A photo for an account run is answered `Run #7 gets its fills from Meritz.` (catalog key `broker-photo-refused`; the server picks the moment).
- Code: `packages/telegram/src/i18n-broker.ts` (`BROKER_CATALOG`)
- Tests: `packages/telegram/test/i18n-broker.test.ts`
