# Platforms: Telegram
Scope: the Telegram texts and buttons of account runs: the `bk:` callback branch, the routing ask, the fills-waiting line, the late-fill warning and the photo refusal, and where the server sends them and how it answers a `bk:` press. The renderers are pure; the server calls them.
Read with: [README.md](README.md), [orders-and-fills.md](orders-and-fills.md), [account-runs.md](account-runs.md).
Main code: `packages/telegram/src/broker.ts`, `packages/telegram/src/i18n-broker.ts`, `packages/telegram/src/bot.ts`, `apps/server/src/wire/broker/notices.ts`, `apps/server/src/wire/broker/route-actions.ts`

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

## The late-fill warning
A final order that Meritz later shows with more filled shares is announced as: `Order 1741400 TQQQ: Meritz now shows 3 more shares filled after the app closed it on 2026-12-18. They were not booked; book them by hand.` (catalog key `broker-late-fill`; the date is the order's trade date).
- Code: `packages/telegram/src/broker.ts` (`renderLateFill`), `packages/telegram/src/i18n-broker.ts` (`BROKER_CATALOG`)
- Tests: `packages/telegram/test/broker.test.ts`, `packages/telegram/test/i18n-broker.test.ts`

## The photo refusal
A photo for an account run is answered `Run #7 gets its fills from Meritz.` (catalog key `broker-photo-refused`; the server picks the moment).
- Code: `packages/telegram/src/i18n-broker.ts` (`BROKER_CATALOG`), `apps/server/src/wire/capture-route-candidates.ts` (`accountRunEvent`), `apps/server/src/wire/capture.ts` (`platformName`)
- Tests: `packages/telegram/test/i18n-broker.test.ts`, `apps/server/test/capture-reply-account-run.test.ts`, `apps/server/test/capture-account-run.test.ts`

## Where the ask and the line are sent
`BrokerNotices` (`makeBrokerNotices`) sends them through `broadcastNotice` to every allowed chat (with none allowed, one row with chat id `web`). `fillsWaiting` sends the fills-waiting line and records it with the run's id; a sweep, and a notice's read (`BrokerSweeps.refresh`), sends one per run with new rows, and a web answer that wrote rows sends it too, as does a Telegram answer. `lateFill({ orderId, extra, platform })` reads the order (nothing is sent for one that is gone) and sends the late-fill warning, recorded with the order's run id (null with none); a sweep or a notice's read sends one per `SyncResult.late` entry. `askRoute(orderId)` reads the order (nothing is sent unless its route is `asked`), the candidate runs (`candidatesFor`) and its stored executions: the question names the account as `<nickname> · <platform> · ****<last4>` (`accountLabel`), the filled shares and the average price (`$60.02`), with the keyboard of one button per candidate run and Personal on the message, and is recorded with run id null.
- Code: `apps/server/src/wire/broker/notices.ts` (`makeBrokerNotices`, `BrokerNotices`, `accountLabel`), `apps/server/src/wire/broadcast.ts` (`broadcastNotice`)
- Tests: `apps/server/test/broker-notices.test.ts`, `apps/server/test/broker-sweeps.test.ts`

## The answer rules
`makeBrokerRouteActions` handles `BotDeps.onBrokerAction`. It ignores a press from a chat that is not in `allowedChatIds` (nothing sent). It parses `bk:f:<orderId>:<runId>` (positive integers; run id `0` is Personal); any other shape is logged `bk press ignored: malformed` and sends nothing. It calls `BrokerPanel.answer(null, orderId, to)` and replies with `renderRouteAnswer`: `run` and `personal` for the first answer, `already-run` and `already-personal` for a second press (the first answer wins, whatever the second press names), `stale` when the run is not a candidate (closed, another account or ticker, or linked after the order's trade date), and `failed` for an order that was never asked, a thrown error (logged by its name) or an unknown order. A run answer that wrote rows sends the fills-waiting line before the reply. The reply is a new message; the keyboard was already taken off by the bot.
- Code: `apps/server/src/wire/broker/route-actions.ts` (`makeBrokerRouteActions`), `apps/server/src/wire/broker/panel.ts` (`BrokerPanel`)
- Tests: `apps/server/test/broker-route-actions.test.ts`
