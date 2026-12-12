# VR: Telegram
Scope: what the bot tells the owner about VR runs: the morning messages, the reply to a screenshot taken in for a VR run, and the VR blocks of `/status` and `/orders`.
Read with: [method.md](method.md), [capture.md](capture.md), [web.md](web.md), [states.md](states.md).
Main code: `packages/telegram/src/vr.ts`, `packages/telegram/src/i18n-vr.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/wire/vr-status.ts`, `apps/server/src/wire/vr-capture-message.ts`, `apps/server/src/wire/capture.ts`

## How the messages go out
The morning messages go through `notifyDay`: every allowed chat gets them and the `notifications` table records them under the run's id (no run for `vr-list-error`), so they show on the run page's Alerts tab and in the system notices feed (`docs/agentic_dev/shared/notices.md`). Each send names a log kind (`vr-buy`, `vr-cycle`, `vr-held`, `data-error`, `run-error`, `vr-list-error`), a label of the server log only: `notifications` has no kind column. Texts are in the catalog in English and Korean, in the language of the digest. An amount is `$` and `formatUsd` of its cents (two decimals, no thousands separator), the sign before the dollar (`-$12.34` for a negative Pool); a price is `$` and `formatUsd` of its myriadths (two decimals, up to four when the third or fourth is not 0).
- Code: `apps/server/src/pipeline/notify.ts` (`notifyDay`), `packages/telegram/src/vr.ts` (`usd`, `px`)
- Tests: `packages/telegram/test/vr.test.ts`

## The buy instruction message
Sent while the run holds no share (see [the morning job's decision](method.md#the-morning-jobs-decision)), kind `vr-buy`, three lines: `vr-buy-head` ("{name}  {ticker} — VR buy instruction"), `vr-last-close` ("Last close: {price} ({date})") and `vr-buy-line` ("Buy {shares} sh (target {target} ÷ last close). Order type is your choice."), or `vr-buy-small` when the share count is 0 ("The target ({target}) is less than the price of one share at the last close ({price}), so there is nothing to buy yet.").
- Code: `packages/telegram/src/vr.ts` (`renderVrBuyInstruction`), `apps/server/src/pipeline/vr-day.ts` (`renderVrCycleMessage`)
- Tests: `packages/telegram/test/vr.test.ts`, `apps/server/test/vr-day.test.ts`

## The cycle message
Sent when cycle 1 opens or a cycle rolls, kind `vr-cycle`, once per cycle: a cycle whose message was never recorded is sent again by the next morning run ([once a day](method.md#the-messages-go-out-once-a-day)). Lines, in order: `vr-cycle-head` ("{name}  {ticker} — VR cycle {seq}: {start} to {end}", the end being the scheduled start + 13), `vr-last-close`, `vr-target` ("V: {v}  Band: {min} – {max}"), `vr-books` ("Shares: {shares}  Pool: {pool}  Buy budget: {budget}", the cycle's opening figures), `vr-deposit` or `vr-withdraw` when the cycle booked one ("Deposit booked for this cycle: {amount}"), `vr-v-kept` when V was kept, `vr-cycle-short` ("This cycle is short: the next one is due on {next}, on the original schedule.") or `vr-cycle-reanchored` ("The schedule restarted today; the next cycle is due on {next}.") when the schedule differs from the plain step ([the schedule](method.md#rolling-a-cycle-and-the-schedule)). Then, for a cycle that opened with no share, `vr-no-ladder` ("No shares held, so this cycle has no ladder.") and the buy line for the new V; otherwise every rung of each side: `vr-side-buy` ("Buy {count} rungs, {shares} sh each:") followed by the prices five to a line when every rung has the same shares, `vr-side-buy-mixed` and one `vr-rung` line ("{shares} sh @ {price}") per rung otherwise, and `vr-side-buy-none` ("Buy: no rungs (the budget or the Pool is too small).") for an empty side; the sell side likewise (`vr-side-sell`, `vr-side-sell-mixed`, `vr-side-sell-none`: "Sell: no rungs (too few shares)."). The text is cut between lines into messages of at most 4000 characters.
- Code: `packages/telegram/src/vr.ts` (`renderVrCycle`, `side`, `chunk`, `MAX_CHUNK`, `PRICES_PER_ROW`), `apps/server/src/pipeline/vr-day.ts` (`renderVrCycleMessage`)
- Tests: `packages/telegram/test/vr.test.ts`, `apps/server/test/vr-day.test.ts`

## The hold and the warnings
- `vr-cycle-held` (kind `vr-held`): "{name}  {ticker} — VR: screenshot fills waiting to be confirmed: {n}. This morning's cycle step is held; orders already placed still stand. Confirm or reject the waiting fills on the run's Pending tab; a later morning run continues once none are waiting. Once nothing waits, 'Run morning pipeline' in the web app continues today."
- `vr-cycle-held-question` (kind `vr-held`), when only a parked Telegram photo holds the run: it asks the owner to choose a strategy for the screenshot (a screenshot expires 24 hours after it was sent); it ends with the same sentence about 'Run morning pipeline'.
- `vr-cycle-held-queued` (kind `vr-held`), when only a screenshot pinned to this run, or one being taken in (claimed), holds it: "{name}  {ticker} — A screenshot for this run is queued and being read; the cycle step waits until it is in."
- `vr-cycle-held-overdue`, a second line of every hold message of a due step, from its due day on: "The cycle step has been due since {due}. If it is still held on {reanchor}, the schedule restarts from the day it clears, and the deposits of the skipped cycles are not booked."
- Each hold message goes out once per run and day.
- `vr-warn-data-error` (kind `data-error`): the last close is missing or out of date, so the run was skipped this morning and is retried on the next morning run.
- `vr-warn-run-error` (kind `run-error`): the run could not be processed; open its page.
- `vr-warn-list-error` (kind `vr-list-error`): the VR runs could not be loaded; mean-reversion runs were processed as usual.

When each is sent: [the hold](capture.md#waiting-fills-hold-the-next-cycle-step), [the morning job](method.md#the-morning-job-serves-the-active-vr-runs).
- Code: `apps/server/src/pipeline/vr-day.ts` (`processVrRuns`, `processVrRun`), `packages/telegram/src/i18n-vr.ts` (`vr-cycle-held`, `vr-cycle-held-question`, `vr-cycle-held-queued`, `vr-cycle-held-overdue`, `vr-cycle-short`, `vr-cycle-reanchored`, `vr-warn-data-error`, `vr-warn-run-error`, `vr-warn-list-error`)
- Tests: `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day.test.ts`

## The reply to a screenshot
When a screenshot is taken in for a VR run (event `vr-outcome`), the chat gets one message; there are no buttons and nothing is confirmed on Telegram:
- `vr-capture-duplicate`: "VR run #{id} {ticker}: this screenshot was already taken in for this run. Nothing was added.";
- no row written: `vr-capture-none` ("VR run #{id} {ticker}: nothing new to confirm. Fills in this screenshot already booked, waiting or rejected: {n}.", n the dropped count);
- otherwise `vr-capture-waiting` ("VR run #{id} {ticker}: fills waiting: {n}. Confirm on the run's Pending tab in the web app."), then `vr-capture-dropped` when fills were dropped and `vr-capture-possible-dup` ("Marked as possible duplicates: {n}. Check them before confirming.") when rows were marked.

The photo queue, the strategy question and the other capture replies are shared (`docs/agentic_dev/shared/capture-and-bot.md`).
- Code: `apps/server/src/wire/vr-capture-message.ts` (`vrCaptureMessage`), `apps/server/src/wire/capture.ts` (`makeCaptureHandlers`)
- Tests: `apps/server/test/wire-vr-capture-message.test.ts`

## /status and /orders
`/status` adds one block per `active` or `paused` VR run: `vr-run-line` ("VR run #{id} {ticker}"), `vr-paused-line` ("Paused.") for a paused run, `vr-holdings` ("Shares: {shares}  Pool: {pool}"), `vr-target` with the latest cycle's V and band, or `vr-no-cycle` ("No cycle yet"), and `vr-waiting` ("Fills waiting to be confirmed: {n}") when n is above 0. `/orders` adds one block per active VR run that has rungs left ([what is left of the ladder](method.md#what-is-left-of-the-ladder)) or no share and a stored close: `vr-run-line`, `vr-orders-held` ("Held for a split: answer it on the run page before using these orders.") when the run is held for a split, the buy line of a run with no share (the cycle message's `vr-buy-line` or `vr-buy-small`, for the cycle's V, or the run's initial V with no cycle, over the stored close read through the run's answers), and each side's rungs as in the cycle message, with no line for an empty side; a run adds nothing when it has no rungs left and either holds shares or has no stored close. A hold that cannot be read is logged and counts as held; a no-share run with a stored close then gets the held line and no buy line. A closed run is in neither command. The reads are not locked. A VR run held for a split ([the split hold](../../shared/run-split-holds-jobs.md#telegram-status-orders-and-the-notice)) adds a line `split-hold-status-line` before the blocks, to both commands. Where the VR blocks go among the strategies' and the answer when there is no block: [commands](../../shared/capture-and-bot.md#commands).
- Code: `apps/server/src/wire/vr-status.ts` (`vrStatusBlocks`, `vrOrdersBlocks`), `packages/telegram/src/vr.ts` (`renderVrStatus`, `renderVrOrders`), `apps/server/src/wire/capture-status.ts` (`onStatus`, `onOrders`)
- Tests: `apps/server/test/wire-vr-status.test.ts`, `packages/telegram/test/vr.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Server: Telegram)
