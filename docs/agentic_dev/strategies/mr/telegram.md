# MR: Telegram
Scope: what the bot tells the owner about mean-reversion runs: the morning digest and its notice lines, the morning warnings, the order and booking notices, the reply to a screenshot taken in for an MR run with its Yes and No buttons, and the MR blocks of `/status` and `/orders`.
Read with: [engine.md](engine.md), [engine-morning.md](engine-morning.md), [booking.md](booking.md), [capture.md](capture.md), [capture-confirm.md](capture-confirm.md), [web.md](web.md), [web-pending.md](web-pending.md), [states.md](states.md), [capture-and-bot.md](../../shared/capture-and-bot.md), [notices.md](../../shared/notices.md), [jobs.md](../../shared/jobs.md).
Main code: `packages/telegram/src/digest.ts`, `packages/telegram/src/i18n.ts`, `packages/telegram/src/bot.ts`, `apps/server/src/pipeline/day.ts`, `apps/server/src/wire/mr-booking-notifier.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/mr-capture-confirm.ts`, `apps/server/src/wire/capture-status.ts`, `apps/server/src/wire/mr-capture-pending-message.ts`

## How the messages go out
Every message the app sends on its own goes through `broadcastNotice` ([notices.md](../../shared/notices.md)): to every allowed chat, recorded in `notifications` against the run, or with no run for the pipeline error. Each send names a log kind (`digest`, `already-planned`, `data-error`, `run-error`, `pipeline-error`, `order-cancelled`, `run-closed-orders-cancelled`, `sell-attributed`, `sibling-cancelled`, `buy-removed`), a label of the server log only: `notifications` has no kind column. The answers to the owner's own messages and presses (the capture reply, the answer to Yes or No, `/status`, `/orders`) go out as [`broadcastNotice`](../../shared/notices.md#broadcastnotice-record-first-then-send-never-throw) says of such answers. Texts are in the catalog in English and Korean, in the digest language ([the Telegram catalog](../../shared/web-shell.md#the-telegram-catalog-and-the-digest-language)). A price is `formatUsd` of its myriadths (at least two decimals, up to four, no thousands separator): the digest and `order-cancelled` print it bare, the other texts put `$` before it. Buckets are numbered from 1 (`bucketNo`). The morning's global lines (market closed, calendar conflict), the 16:05 reminder and the December nudge are in [jobs.md](../../shared/jobs.md).
- Code: `apps/server/src/wire/broadcast.ts` (`broadcastNotice`), `apps/server/src/pipeline/notify.ts` (`notifyDay`), `packages/telegram/src/i18n.ts` (`t`, `bucketNo`), `packages/core/src/money.ts` (`formatUsd`)
- Tests: `packages/telegram/test/i18n.test.ts`

## The morning digest
One digest per planned run (log kind `digest`, [the morning pipeline](engine-morning.md#the-morning-pipeline)), its lines in this order:
1. `header`: "{name}  {ticker}".
2. `trade-date`: "Trade date: {date}  Last close: {price} ({lastDate})".
3. The buy: "Buy  LOC  {shares} sh  @ {limit}  → bucket {n}".
4. For each bucket by number, its target and then its stop: "Sell  LOC  {shares} sh  @ {limit}  → bucket {n}  (age {age})" and "Sell  STOP  {shares} sh  trigger {trigger}  → bucket {n}".
5. The market sells by bucket: "Market  SELL  {shares} sh  bucket {n}  (age {age} — forced exit)".
6. The notice lines (next section), in the plan's order.

The age is the order's own `ageDays` (else the state's age of the bucket); with neither the clause is left out. The lines are packed into parts of at most 4000 characters, cut between lines; each part is its own message and the recorded text is the parts joined by a blank line.
- Code: `packages/telegram/src/digest.ts` (`renderDigest`), `apps/server/src/pipeline/mr-day-plan.ts` (`sendDigest`)
- Tests: `packages/telegram/test/digest.test.ts`, `apps/server/test/day.test.ts`

## The digest's notice lines
- `no-bucket-available`: "no bucket available" (no empty bucket for the buy, [the daily buy](engine.md#the-daily-buy)).
- `shares-zero`: "shares zero" (the bucket budget buys no share at the limit).
- `cut-loss-immediate`: "⚠️ {n} stop trigger(s) already at or above the last close — the stop may fire as soon as it is placed" ([the cut-loss stop](engine.md#the-cut-loss-stop)).
- `unconfirmed`: "⚠️ Unconfirmed orders from {date}: {count}", one per trade date, oldest first ([the unconfirmed-orders line](engine-morning.md#the-unconfirmed-orders-line)).
- Code: `packages/strategies/src/mean-reversion.ts` (`computeOrders`), `packages/telegram/src/i18n.ts` (`CATALOG`)
- Tests: `packages/strategies/test/mean-reversion.test.ts`, `packages/strategies/test/mean-reversion-prices.test.ts`, `packages/telegram/test/digest.test.ts`, `apps/server/test/day-unconfirmed.test.ts`

## The morning warnings
When each is sent: [the morning pipeline](engine-morning.md#the-morning-pipeline).
- `warn-data-error` (log kind `data-error`): "Market data error — run #{id} {ticker}: last close unavailable or stale. Today's orders for this run could not be computed."
- `warn-run-error` (log kind `run-error`): "Morning pipeline error — run #{id} {ticker}: today's orders could not be planned. Check this run's Orders tab in the web app; if today's orders are missing, run the morning pipeline again."
- `run-already-planned` (log kind `already-planned`): "ℹ️ Run #{id} {ticker}: today's orders were already planned, so this run was not planned again."
- `warn-pipeline-error` (log kind `pipeline-error`, no run): "Morning pipeline error — the pipeline stopped before any run was planned. Check the server log, then run the morning pipeline again."
- Code: `apps/server/src/pipeline/day.ts` (`runMorningPipeline`, `processRun`, `skipPlanned`), `apps/server/src/pipeline/close.ts` (`fetchCheckedClose`)
- Tests: `apps/server/test/day-failures.test.ts`, `apps/server/test/day-data-error.test.ts`

## Order and booking notices
- `order-cancelled` (log kind `order-cancelled`, after a cancel on the web, [cancelling an order](engine-morning.md#cancelling-an-order)): "🚫 Cancelled: {kind} bucket {bucket} — {reason} ({price})", the kind as stored (`sell_loc`) and the reason `reason-broker-filled` "filled elsewhere at broker", `reason-strategy-change` "strategy change", `reason-stale-price` "price no longer valid" or `reason-other` "other".
- `run-closed-orders-cancelled` (log kind `run-closed-orders-cancelled`, after a close that cancelled at least one open order, once per closed run, [cancelling an order](engine-morning.md#cancelling-an-order)): "🚫 Run #{id} {ticker} closed. Open orders cancelled here: {count}. Cancel any still live at your broker."
- `sibling-cancelled`: "⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} (${limit}) at your broker — the other leg already filled, so this order is no longer needed."; `sibling-cancelled-market` the same without the limit.
- `buy-removed-cancelled`: "⚠️ Run #{id} {ticker}: cancel bucket {bucket} {leg} (${limit}) at your broker — the buy it was placed for was deleted, so this order is no longer needed."; `buy-removed-cancelled-market` without the limit.
- `sell-attributed`: "ℹ️ Run #{id} {ticker}: sell {shares} sh @ ${price} was booked to {chosen}. Also possible: {alts}. {why}"; a leg reads "bucket {bucket} {leg} (${limit}, ${distance} away)" (`sell-attributed-alt`), "bucket {bucket} {leg} (${limit}, ${distance} from the order price)" when `order-price` decided (`sell-attributed-alt-order-price`), "bucket {bucket} {leg} (${limit}, {legShares} sh)" when `ordered-shares` decided (`sell-attributed-alt-limit`; a market sell "bucket {bucket} {leg} ({legShares} sh)", `sell-attributed-alt-market-shares`) or, for a market sell otherwise, "bucket {bucket} {leg}" (their order and separator: [the attribution notice](booking-orders.md#the-attribution-notice)); `{why}` is `sell-attributed-why-<rule>` (one sentence per rule: the limit nearest the order price, which it names as `${orderPrice}`, the ordered quantity, named as `{orderedShares} sh`, the bucket holding exactly {shares} sh, the price nearest the fill price, the bucket bought earliest).

A leg is `leg-sell_loc` "target", `leg-stop_sell` "stop" or `leg-market_sell` "market sell"; a stored order of any other kind would read its raw key (`leg-<kind>`), which no booking notice meets: only sell legs are cancelled or lose their buy. When the booking notices are sent, and how they name the run: [notices after a change to the fills](booking.md#notices-after-a-change-to-the-fills), [the attribution notice](booking-orders.md#the-attribution-notice).
- Code: `apps/server/src/wire/mr-booking-notifier.ts` (`makeBookingNotifier`, `legWord`), `apps/server/src/http/routes/mr-order-cancel.ts` (`mrOrderCancelRouter`), `apps/server/src/http/mr-close-notice.ts` (`announceClosedRun`), `apps/server/src/http/routes/mr-runs-books.ts` (`mrRunsBooksRouter`)
- Tests: `apps/server/test/mr-booking-notifier.test.ts`, `apps/server/test/mr-booking-notifier-sell.test.ts`, `apps/server/test/http-mr-orders.test.ts`

## The reply to a screenshot
Which lines come, and when, is [what Telegram says about a capture](capture.md#what-telegram-says-about-a-capture); the routing events and the failed-read messages are shared ([capture-and-bot.md](../../shared/capture-and-bot.md)). The texts:
- `duplicate-capture`: "Duplicate capture — all fills already booked or pending, or a correction is waiting in Pending."
- `capture-conflicts-head`: "Conflicts — these were not booked:"
- `capture-conflict`: "⚠️ Conflict: {side} {shares} {ticker} on {date} — extracted ${extracted}, booked fill #{id} has ${dupPrice}. Correction listed in Pending."; `capture-conflict-dismissed` ends "You dismissed this correction before; not listed again.", `capture-conflict-gone` "... but booked fill #{id} no longer exists. Nothing to correct.", `capture-conflict-pending` "... but pending row #{id} has ${dupPrice}. Resolve that row first."
- `capture-conflict-grew-booked`: "⚠️ Conflict: {side} {ticker} on {date} — the screenshot shows {shares} sh @ ${extracted}, but booked fill #{id} has {from} sh @ ${dupPrice}. Correction listed in Pending."; `capture-conflict-grew` "... but pending row #{id} has {from} sh @ ${dupPrice}. Resolve that row first: edit it to {shares} sh in the web app and confirm it, or confirm it and send this screenshot again."; `capture-conflict-grew-dismissed` "... booked fill #{id}: {from} → {shares} sh @ ${extracted}. You dismissed this correction before; not listed again."; `capture-conflict-several` "... but this order is booked in {count} fills ({from} sh in all, the first is #{id}). Check the fills yourself; no correction was made." ([the order identity](capture.md#the-order-identity))
- `capture-booked-earlier`: "ℹ️ Fills from this image were already confirmed earlier — the rows below may be duplicates. Check before confirming."
- Each row: `capture-booked` "Booked {ticker} {side} {shares} sh @ ${price} on {date} — confirm?", with the Yes and No buttons or, for a flagged row, the reason lines of [flags on a pending row](capture.md#flags-on-a-pending-row) instead (`capture-date-substituted` names the capture date {date} that was used).
- Code: `apps/server/src/wire/capture.ts` (`makeCaptureHandlers`), `apps/server/src/wire/mr-capture-pending-message.ts` (`pendingMessage`)
- Tests: `apps/server/test/wire-capture-photo.test.ts`, `apps/server/test/capture-replies.test.ts`

## Yes and No
The Yes and No buttons ([Telegram Yes and No](capture-confirm.md#telegram-yes-and-no)) sit in one row (`buildPendingKeyboard`) and stay on the message. The bot hands every press that is none of `cs:`, `sc:`, `ib:` and `sp:` to `onConfirm`, after the parked-photo check ([a chat with a parked photo answers nothing else](../../shared/capture-and-bot.md#a-chat-with-a-parked-photo-answers-nothing-else)); data that is not `yes:` or `no:` with a canonical id gets no reply. What a press does: [Telegram Yes and No](capture-confirm.md#telegram-yes-and-no). The answers: `booked` "Booked {ticker} {side} {shares} sh @ ${price} on {date} into bucket {bucket}" (`booked-no-bucket` without the bucket); `rejected-line` "Rejected — fill discarded."; a refusal `confirm-err-<code>`, such as `confirm-err-already-handled` "Already handled — this fill was already confirmed or rejected.", `confirm-err-choose-bucket` "The tracker cannot tell which bucket sold this — choose the bucket in the web app's Pending view." or `confirm-err-ticker-mismatch` "Ticker does not match the run — tap No to reject this fill, then re-capture.", `confirm-err-run-closed` "This run is closed: its fills can no longer be booked. Tap No to reject this fill." ([a closed run is a record](edits.md#a-closed-run-is-a-record)); any code without a line `confirm-err-unknown` "Could not confirm this fill ({code})."

The codes only an override raises (`invalid-side`, `invalid-fee`, and a chosen bucket's `invalid-bucket`, `bucket-changed`, `bucket-not-found`, `bucket-not-held` and `bucket-not-mergeable`) have no line: a Yes sends no overrides, so one that still arrives reads `confirm-err-unknown`.
- Code: `packages/telegram/src/bot.ts` (`createBot`, `buildPendingKeyboard`), `apps/server/src/wire/mr-capture-confirm.ts` (`onConfirm`, `CONFIRM_ERROR_KEYS`)
- Tests: `apps/server/test/wire-mr-capture-confirm.test.ts`, `apps/server/test/capture-route-closed.test.ts`, `packages/telegram/test/bot.test.ts`

## /status and /orders
`/status` starts with one block per `active` mean-reversion run, ascending id: `status-run-line` "Run #{id} {ticker}", `status-cash` "Cash: ${amount}" (the state's cash), then a line per bucket of the state aged to today: `bucket-idle` "Bucket {index}: idle", `bucket-held` "Bucket {index}: held {shares} sh @ ${price}" or `bucket-force-sell` "Bucket {index}: FORCE SELL {shares} sh @ ${price}". `/orders` lists the mean-reversion orders dated today (the server's New York date) that are still `open`, one `orders-line` "#{id} {kind} {shares} sh @ ${price}" each. A filled, cancelled or stale order is left out (the read is `orderRepo.listOpenForDate`), so a run with no open order today adds no block. The run headers, the VR and IB blocks after these, the packing and the answer when nothing is listed (`no-runs` "No runs yet — start one from the web app.", `no-orders` "No orders due on {date}."): [commands](../../shared/capture-and-bot.md#commands). The reads take no run lock. A run held for a split ([the split hold](../../shared/run-split-holds-jobs.md#telegram-status-orders-and-the-notice)) adds a line `split-hold-status-line` before these blocks, to both commands.
- Code: `apps/server/src/wire/capture-status.ts` (`onStatus`, `onOrders`), `apps/server/src/wire/split-hold-status.ts` (`splitHoldStatusLines`), `apps/server/src/db/repos.ts` (`listOpenForDate`)
- Tests: `apps/server/test/wire-capture-status.test.ts`, `apps/server/test/wire-mr-close-orders.test.ts`, `apps/server/test/db.test.ts`

## Removed or legacy
- The skip line ("SKIP  {kind}  bucket {n}  {reason}", the reason being the first unused notice of that bucket): `renderDigest` still prints it, but the digest is rendered only from a fresh plan, whose skips are always empty.
- `sell-capped` ("sell capped (price {price})"): no plan makes it, and the Telegram catalog no longer has it; a notice code the catalog lacks reads as itself ([the Telegram catalog](../../shared/web-shell.md#the-telegram-catalog-and-the-digest-language)). The web keeps `digest.sell-capped` for stored simulations ([sim.md](sim.md#removed-or-legacy)).
