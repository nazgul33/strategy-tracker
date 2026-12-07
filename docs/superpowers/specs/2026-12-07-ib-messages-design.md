# Messages and resends (G6) — Design

Owner's decisions, 2026-12-07; fix group G6 of the IB issue triage (`main` at dca38ed, which holds G5, G1, G2, G3 and G4). Items: 201.1 to
201.6, 201.16, 165.4, 168.1, 168.3, 167.1 to 167.3, 161.21, 200.4, 200.12, 171.11, the recon's new findings N1 to N6, and two items of #238
("Message order", "Owner answers on a skipped morning wait up to 30 minutes"). The issues are #201, #165, #168, #167, #161, #200, #171 and
#238. Earlier documents this one changes: `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (its Non-goal and Left open line
"owner answers are sent by the next pass", and the "within half an hour" texts) and
`docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` (its known limits on resends, the wait and Telegram failures).

## Intent and why

Today "sent" means "logged": the orders row is written under the run lock and the Telegram send that follows may reach no chat, yet the day
counts as sent, the run page reads "sent", every web answer says "sent to Telegram", and no pass tries again. Orders that change while the
server is down (a restart that loses the gained-candle days, a deploy whose rule moves the plan) are never sent again by themselves. Two sends
of one run can arrive out of order, and the step after a candle run waits for a pass with no bound. A few texts say the wrong thing (a wait
for a close told as a wait for a settle, "Today's orders" on tomorrow's orders, "within half an hour" for answers that could be sent at once).
After G6 every orders message records whether it reached a chat; the page and the web answers say so; the passes send an undelivered message
again until the cutoff; a start-up sends the orders that changed while the server was down; one run's messages go out in the order their rows
were written; the owner's answers on a skipped morning send at once.

## The owner's decisions (binding)

1. **D1 (201.1, 201.3): a start-up check.** On a trading day before the close, at server start-up, each active run whose orders went out
   today and whose final orders now differ gets them again with the replace line (replace only, as `sendChangedOrders` with
   `onlyReplace: true`). No new table. It may also carry a change from a fill the owner typed (accepted).
2. **D2 (165.4, 201.2, 168.1, N1): record, page, auto-retry.** The app records when an orders message reached no Telegram chat (a small
   migration); the run page says "did not reach Telegram; press Resend"; the web texts say "logged but not delivered" instead of "sent to
   Telegram" wherever "sent" means only "recorded"; the passes until the cutoff send it again until it reaches a chat; the day still counts as
   sent (assumed).

The controller's calls are marked "the controller's call" where they are made: the delivery states and what clears them (decision 2), the
replace head (decision 3), the send turns instead of the morning waits (decision 4), the start-up check's place (decision 1), the routing of
the owner's answers (decision 5), the waiting-for-a-close text (decision 6), `/orders` (decision 7), the wording (Texts), and the items closed
with no change (decision 9).

## Goals

- An orders message that reached no allowed chat is known as such: on the run page, in the web answer of the action that sent it, and to
  every pass until the cutoff, which sends it again.
- After any restart on a trading day before the close, a run whose final orders differ from the ones sent today gets them again.
- Two messages of one run arrive in the order their rows were written; no step waits without a bound.
- Every text that promises a send or names a cause is true.

## Non-goals

- Delivery of any message other than an orders message (skipped-day, waiting, final, split and take-profit messages record nothing new).
- The Notices feed: it keeps listing what was recorded, delivered or not (N2; Left open).
- The clocks of a sent row (201.10 to 201.12), the splits-and-candles items (201.13 to 201.15): G11.
- A day the server never served, early-close days after the close, the sent row and the hold removal in one transaction, `noticeOnce`
  pruning and a `waiting` count in the pass line (#238 items that stay).

## Constraints

- One migration, 0041 (decision 2). `IB_ENGINE_VERSION` does not change: no stored row is replayed differently.
- The run lock rules stay: the plan is read and its row written under the run lock, the message is sent after the lock is let go; nothing
  that holds a run lock calls a sender. `withRunLock` stays non-reentrant.
- No source file over ~300 lines: `apps/server/src/pipeline/ib-day.ts` (232) takes the undelivered path; the start-up check is a new file.

## Decisions

### 1. The start-up check (D1; 201.1, 201.3)

`runIbStartupResend(deps, log)` (a new `apps/server/src/pipeline/ib-startup-resend.ts`). `main` calls it after `runIbStartupPass` has
returned, in the same promise chain and not awaited (`void runIbStartupPass(...).then(() => runIbStartupResend(...))`), whatever the pass
answered (`outside`, `busy` or counts). The controller's call on its place:

- **After the start-up pass**, so that a run the pass sends is read with its fresh row (`same`, nothing sent) and the check never doubles a
  pass's message.
- **Not behind the busy flag**: it neither awaits `ibMorningIdle` nor registers as a pass (`ibMorningBusy` stays the job's). A cron pass
  running meanwhile is safe: each run is read under its own lock, so the check reads it either before the pass's row (no sent row:
  `onlyReplace` answers null) or after it (`same`); the send turns of decision 4 keep the messages in row order.
- **No lock held by a caller**: it is called from `main` only and holds no lock; each run's lock is taken inside `resendIfChanged`.

Its window: a trading day, New York time from 04:30 (`MORNING_PASS_AT`; before it no row of today is a sent row) to before the day's real
close (`sessionCloseOf`), and `orderDay(now) === today`. So it runs also between the cutoff and the close, when the start-up pass does not.
Outside the window it answers `outside`. Inside it, for each active IB run: `sendChangedOrders(run, lang, deps, { onlyReplace: true })`, one
after the other; a run that throws is logged and the others go on. Final plans only (a provisional or blocked plan, a pending split, orders
the same as the sent ones, and a run with nothing sent today send nothing). It logs `[jobs] ib orders (start-up check): N sent again` and
never rejects.

What it covers: the gained-candle days a restart lost (201.1), a deploy whose rule moved the plan (201.3), a change a typed fill made while
nothing resent it (accepted by D1, as 201.4 already does), and a confirm or settle whose resend died with the process.

- Code: a new `apps/server/src/pipeline/ib-startup-resend.ts` (`runIbStartupResend`), `apps/server/src/main.ts`.

### 2. Delivery is recorded; an undelivered message is sent again (D2; 165.4, 201.2, 168.1, N1)

**What "reached a chat" means (the controller's call).** `broadcastNotice` gains `delivered` in `NoticeResult`: the number of allowed chats
that got every part of the message (each chunk, the buttons with the last). An orders message's *delivery* is then:

| Delivery | When |
| --- | --- |
| `telegram` | at least one allowed chat got every part (other chats' failures are logged, as today) |
| `none` | there is at least one allowed chat and none got every part |
| `web` | there is no allowed chat: the message is recorded for the web only (`WEB_ONLY_CHAT_ID`), there is no chat to reach and nothing to retry |
| `pending` | the row is written and its message not sent yet |

So with several allowed chats one is enough (the owner is one person); with none the message is `web`: it is not "delivered to Telegram"
for the wording of the action's answer (below), but it is not *undelivered*: no page line, no retry.

**Stored per sent row (migration 0041).** `ib_day_logs` gains a nullable column `delivery enum('pending','telegram','web','none')`. Every
`morning`, `resend` and `provisional` row is inserted with `pending`; `skipped` and `paused` rows and every row written before the migration
keep null (null reads as delivered: unknown, never retried). After the send, `sendIbOrders` (every orders message goes through it: the pass,
"Resend", `sendChangedOrders`) writes the row's delivery (`ibDayLogRepo.setDelivery(id, delivery)`, by id, outside the lock). A send that
throws before it ends writes `none`.

**A boot sweep.** `runBootSweeps` gains a fifth step: `ibDayLogRepo.sweepPendingDelivery()` sets every `pending` row to `none` (a send the
process did not finish before it stopped; it may or may not have arrived). It runs before the bot, the jobs and HTTP, so after it `pending`
only ever means "in flight in this process".

**Two kind sets (the controller's call).** A `provisional` row is an orders message too (an evening "Resend" of a provisional plan for
tomorrow, or any send before 04:30, is written `provisional`). A new `MESSAGE_KINDS = ['morning', 'resend', 'provisional']` beside
`SENT_KINDS` in `apps/server/src/domain/ib/sent-orders.ts` names *the day's newest orders message row*. It is read for three things only: the
delivery state (`undelivered` on the run page), the retry of an undelivered message, and `/orders` (decision 7). `SENT_KINDS` (`morning`,
`resend`) stays as it is for everything else: `servedToday`, the day hold's lift, the 04:30 pass's "already sent" check, `sentAgainst` and
the assumption. A provisional row never serves a day. Cost if wrong: a provisional row that should have served a day would be planned again
by the next pass, which is what happens today.

**The day's state.** A run's order day is *undelivered* when its newest `MESSAGE_KINDS` row of that day has delivery `none`. A later message
row of the day clears it when its own delivery is `telegram` or `web`; a later `none` keeps it. Nothing else clears it (the day's hold and the
assumption do not look at delivery, and `/orders` lists the row whatever its delivery: the day stays a sent day, assumed from its sent
orders; N5).

**The passes send it again (the controller's call: every pass, not only from 07:00).** `servedToday` keeps its `SENT_KINDS` rule, with one
exception: an active run whose newest `MESSAGE_KINDS` row of today is a `morning` or `resend` row with delivery `none` is not served.
`planRun` then, instead of `nothing`, calls `resendIfChanged(run, lang, read, { undelivered: true })`: under the run lock, null unless the
newest `MESSAGE_KINDS` row of the plan's day is a `morning` or `resend` row with delivery `none`; otherwise the plan is logged as a `resend`
row and sent, whether it is the same as the sent orders or not, provisional plans included (they were sent provisional once). A blocked plan
sends nothing. The run counts `sent` when the new row's delivery is `telegram` or `web`, else `failed` (the next pass tries again). The
`early` passes do it too (a 04:30 message lost at 04:30 is retried at 05:00); the last try is the `final` pass at the cutoff. An evening
"Resend" for tomorrow written as a `resend` row (a final plan) and undelivered is retried by the next morning's 04:30 pass. A run with nothing
else to do costs no provider request beyond what a `retry` pass already makes for a run not served.

**An undelivered provisional row.** It is never retried on its own. Before 04:30 (an evening "Resend" for tomorrow, or a send in the night)
the page shows `undelivered` until the 04:30 pass, which does not count the provisional row as sent (`SENT_KINDS`), plans the run as usual
and writes the `morning` row; that row is the day's newest message row and supersedes it. No separate retry runs in the evening. Cost if
wrong: an evening provisional message that did not arrive is not repeated before 04:30; the owner has the page line, "Resend" and `/orders`.

**The run page.** The run detail gains `undelivered: boolean` (the order day is undelivered, by `MESSAGE_KINDS`); `IbSentRow` and
`IbSentDayRow` carry `delivery`, and the repository gains a read of the day's newest `MESSAGE_KINDS` row (`latestForDate` with that set).
The orders card, when the plan is not blocked, shows `ib.ordersUndelivered` (Texts).

**The web answers.** `sendChangedOrders` answers the delivery (`null` when nothing was logged or recorded, else `telegram`, `web` or `none`)
instead of a boolean; its callers that count sends count a non-null answer. The routes keep `resent` (or `sent`) with today's meaning
(logged and recorded) and add `delivered: boolean` (`telegram`): `POST /runs/:id/assumed`, `PUT /runs/:id/assumed/:date`,
`DELETE /runs/:id/settles/:settleId`, `POST /runs/:id/pending/:pid/confirm`, `POST /runs/:id/pending/confirm-all`, `POST /runs/:id/settings`
(`reverseFrom: 'now'`), `POST /runs/:id/reference` and `POST /runs/:id/resend`. The web shows today's "sent to Telegram" text when
`delivered`, and the new "logged but not delivered" text when `resent` and not `delivered` (Texts).

- Code: `apps/server/src/wire/broadcast.ts` (`NoticeResult`, `broadcastNotice`), `apps/server/src/wire/ib-orders.ts` (`sendIbOrders`,
  `sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`logPlan`, `resendIfChanged`, `IbResendOpts`),
  `apps/server/src/pipeline/ib-day.ts` (`planRun`), `apps/server/src/pipeline/ib-day-skip.ts` (`servedToday`),
  `apps/server/src/db/schema-ib.ts` (`ibDayLogs`), `apps/server/src/db/repos-ib.ts`, `apps/server/src/domain/ib/repo-types.ts`
  (`IbDayLogRow`, `IbSentRow`, `IbDayLogRepo`), `apps/server/src/domain/ib/sent-orders.ts` (`MESSAGE_KINDS`), `apps/server/src/domain/ib/view.ts`
  (`buildIbDetail`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`), the routes `ib-entries.ts`, `ib-pending.ts`,
  `ib-settings.ts`, `ib-reference.ts`, `ib-log.ts` (all in `apps/server/src/http/routes/`), `apps/web/src/api.ib.ts`,
  `apps/web/src/components/ib/IbOrdersPanel.tsx`, `IbSettingsModal.tsx`, `IbConfirmAllSummary.tsx`, `IbPendingPanel.tsx`,
  `IbPendingRows.tsx`, `useIbPendingActions.ts`, `IbAssumedDialog.tsx` (in `apps/web/src/components/ib/`).

### 3. The replace head counts only what reached the owner (the controller's call)

`logPlan`'s `replacesSent` (the head "These replace the orders sent earlier today") is true when the plan differs from the newest sent row of
the day (as today) **and** some sent row of the day has delivery `telegram`, `web`, `pending` or null. So the first message that ever reaches
the owner (a retry of an undelivered 04:30 message, or a changed plan after it) carries no replace head; `replacesProvisional` follows the
same rule.

In the undelivered retry (the controller's call after Task 5's review) the head is decided against the newest sent row of the day that
reached the owner (`telegram`, `web`, `pending` or null), not the newest sent row: `replacesSent` is true when such a row exists and its
orders differ from the plan, `replacesProvisional` when that row was provisional and the plan is final. So a replacement that failed and is
retried keeps its head, and orders the owner already holds carry none.

**`pending` counts as reached (the controller's call).** With send turns (decision 4) the earlier message is usually still in flight when the
replacement is logged, and the head is decided under the lock, before either send. Deciding it at send time would restructure `logPlan`,
`resendIfChanged` and `sendIbOrders` (render after the turn). Cost if wrong: in the rare case the earlier send then fails, the replacement
says it replaces orders the owner never got; the earlier row is then `none`, and the page shows `undelivered` only if the replacement failed
too (Left open).

- Code: `apps/server/src/domain/ib/resend.ts` (`logPlan`).

### 4. One run's messages go out in row order: send turns (201.5, 201.6, #238 "Message order", N4)

The recon's per-run send queue, in its simplest form (the controller's call). A new `apps/server/src/domain/send-turns.ts`:
`takeSendTurn(runId)` is called **inside the run lock, right after the row is written**, and answers a turn `{ wait(), done() }`. Turns of a
run form a chain like the lock's own: `wait()` resolves when the previous turn of that run is done, or after `SEND_TURN_WAIT_MS` (2 minutes;
one log line), whichever comes first; `done()` is idempotent. Because the lock orders the row writes, the turns are in row order, and so are
the sends. The sender, after the lock: `await turn.wait()`, send, `turn.done()` in a `finally`.

Who takes a turn: every orders message (`planRun`, `logIbPlan` for "Resend", `resendIfChanged` for every `sendChangedOrders` caller; all
send through `sendIbOrders`, which waits and marks done) and the skipped-day message (`skippedDay`, after its `skipped` row): a skip message
must not arrive after the orders a trigger sends right after it. A turn that is taken and never used (a throw between the lock and the send)
holds the next one at most 2 minutes.

Why not the alternatives: sending inside the lock (a slow Telegram would hold every write of the run); registering every sender like a pass
(still racy between two triggers). The turns replace the waits that existed for this purpose: `resendAfterCandles` and
`referenceAfterCandles` no longer await `ibMorningIdle` (201.6: no unbounded wait is left in the candle step). `ibMorningIdle` stays for the
reference press and the collect route (`POST /runs/:id/reference`, the candle collect route), which also keep the provider from being asked
during a pass.

- Code: a new `apps/server/src/domain/send-turns.ts` (`takeSendTurn`, `SEND_TURN_WAIT_MS`), `apps/server/src/domain/ib/resend.ts`,
  `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`), `apps/server/src/wire/ib-orders.ts`,
  `apps/server/src/http/routes/ib-log.ts`, `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`),
  `apps/server/src/wire/ib-premarket.ts` (`referenceAfterCandles`).

### 5. The owner's answers on a skipped morning send at once (#238, G4's N5)

After the write commits, and outside any lock, each of these calls `sendWaitingOrders(deps, run.ticker, [], label)` and awaits it, as the
dismissal does: `POST /runs/:id/splits` (the owner's split), `POST /runs/:id/corrections` (any answer: a split, "fix shares and price",
"no split", a cash correction; the sender sends only a run skipped today, unsent and now unblocked), `POST /runs/:id/splits/:ownerOn/merge`
(a pair decided) and the Telegram split answer (`answerSplit` in `apps/server/src/wire/ib-actions.ts`). The guards are the sender's (today's
order day, before the day's real close, once). The answer of each is unchanged; a sender failure is logged. The bot passes no
`fetchPreMarketPrice` when it has none (the stored 04:00 candle, else provisional, as the sender says). The G4 texts that promised "within
half an hour" change (Texts).

- Code: `apps/server/src/http/routes/ib-entries.ts` (`ibEntriesRouter`), `apps/server/src/wire/ib-actions.ts` (`answerSplit`).

### 6. A wait for a close is told as one (167.2, 168.3)

`endsOnAssumption` answers why: `waitingClose(parts, cycle, morning)` (beside it in `apps/server/src/domain/ib/cycles.ts`) is the
not-counted-yet day when every cause is that day (it is before the end morning, or an early take-profit dated on it) and none is an unanswered
split or an open assumed day; else null. `IbPlanView` carries it as `waitingClose: ISODate | null` on an `unsettled` plan. The skip message of
such a plan has the head `ib-skipped-unsettled-close` (with `{day}`), followed as today by `ib-skipped-retry` and the waiting body; the web's
blocked text is `ib.blocked.unsettledClose`. No day hold (N6; the controller's call): the cycle looks ended, so there is no reverse day to
count, as for `unsettled`.

- Code: `apps/server/src/domain/ib/cycles.ts` (`waitingClose`), `apps/server/src/domain/ib/view.ts` (`IbPlanView`, `planView`),
  `apps/server/src/pipeline/ib-day-skip.ts` (`waitingNotice`), `packages/telegram/src/ib.ts` (`renderIbWaiting`),
  `apps/web/src/components/ib/IbOrdersPanel.tsx`.

### 7. `/orders` lists the order day and says what the take-profit is (200.4, N3)

`ibOrdersBlocks` lists, per active run, the newest `MESSAGE_KINDS` row (decision 2) of the order day (`orderDay(now)`; after 16:00 an
evening "Resend" for tomorrow, written `resend` or `provisional`), else today's. A provisional row's block is listed like any other (the
orders message itself says it is provisional; `/orders` adds nothing). When the row's day is today and today's plan has an early take-profit (loaded unlocked, as
`ibStatusBlocks` loads, and read as the orders message reads it, `earlyOf`), the block ends with that message's own line
(`ib-orders-early-assumed` or `ib-orders-early-booked`). No new key; 200.1's wording (G7) applies here whenever it lands. N5: `/orders` stays
the owner's fallback and ignores delivery.

- Code: `apps/server/src/wire/ib-status.ts` (`ibOrdersBlocks`), `apps/server/src/domain/ib/day-log.ts` (`earlyOf`),
  `packages/telegram/src/ib.ts` (`renderIbOrdersBlock`).

### 8. Small wording

- **171.11**: `ib-assumed-days-how` and `-nobutton` say "These orders build on this." (one wording for today's and tomorrow's orders).
- **200.12**: the waiting messages (the `unsettled` skip message and `tellWaiting`'s) are labelled `ib-waiting` in `notifyDay` instead of
  `ib-skipped` (the label names only the log line of a failed insert or send).

- Code: `packages/telegram/src/i18n-ib-assumed.ts`, `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`),
  `apps/server/src/wire/ib-after-candles.ts` (`tellWaiting`).

### 9. Closed with no change

- **201.4** (a gained-candle resend carries other waiting changes): by design; the orders sent are the right ones and the replace head names
  no cause. A doc line in `telegram.md`.
- **201.16** (the take-profit step and the run page read without the run lock): by design, as `/status`; a later read shows the change.
- **167.1, 167.3, 161.21**: fixed by G4 (dca38ed). Tests: `apps/server/test/ib-day-first-block.test.ts` ("unsettled and no-funds get the
  skip and one message, no hold"; "settled at 10:00 without a send is sent by the 10:30 pass") and
  `apps/server/test/ib-day-skip-race.test.ts` ("a press queued behind the plan settles first: the skip replans and sends the next cycle's
  orders").
- **200.12**: obsolete in substance (the feed stores no kind); the label is renamed (decision 8).

### 10. Migration 0041

`ALTER TABLE ib_day_logs ADD delivery enum('pending','telegram','web','none');` (nullable, no default), generated by `db:generate` from
`apps/server/src/db/schema-ib.ts` and named `0041_ib_day_log_delivery.sql` like the earlier ones. Nothing is edited by hand; a new
`apps/server/test/migration-sql-ib-delivery.test.ts` pins the statement anyway, as `migration-sql-ib-notices.test.ts` pins 0039's. Rows before
it read null (delivered, unknown).

## Texts (en / ko)

Telegram (`packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/i18n-ib-assumed.ts`). Korean goes to the owner's review in #224. No
particle follows a placeholder whose form depends on its last syllable.

| Key | en | ko |
| --- | --- | --- |
| `ib-skipped-unsettled-close` (new) | {name}  {ticker} — No orders yet today ({date}): the cycle looks finished, but the close of {day} is not stored yet, so that day cannot be settled now. Once its close is stored, settle it on the run page to start the next cycle; its orders then go out. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않아 그날은 지금 확정할 수 없습니다. 종가가 저장되면 런 페이지에서 확정하세요. 그러면 다음 사이클이 시작되고 그 주문이 나갑니다. |
| `ib-skipped-split-expected` (changed) | {name} ({ticker}): the split calendar lists {ratio} for {date} and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there. | {name} ({ticker}): 분할 일정에 {date}에 {ratio} 분할이 올라 있지만 가격 제공처가 아직 보고하지 않아 주문을 아직 보내지 않았습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나가고, 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다. |
| `ib-skipped-split-merge` (changed) | … Decide on the run's page; the orders go out as soon as you do. (head unchanged) | … 런 페이지에서 정하세요. 정하면 주문이 바로 나갑니다. (앞부분 그대로) |
| `ib-skipped-split-books` (changed) | … Answer it on the run's page: fix shares and price, or no split; the orders go out as soon as you do. (head unchanged) | … 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님. 답하면 주문이 바로 나갑니다. (앞부분 그대로) |
| `ib-assumed-days-how` (changed) | These orders build on this. Settle it with the button, on the run page, or by booking the fills. | 이 주문은 이것을 바탕으로 계산했습니다. 버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요. |
| `ib-assumed-days-how-nobutton` (changed) | These orders build on this. Settle it on the run page, or by booking the fills. | 이 주문은 이것을 바탕으로 계산했습니다. 런 페이지에서, 또는 체결을 기록해서 확정하세요. |

`{day}` is the not-counted-yet day (`waitingClose`). Unchanged and reused: `ib-orders-replace`, `ib-orders-early-assumed`,
`ib-orders-early-booked`, `ib-skipped-retry`, `ib-skipped-unsettled`.

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.ordersUndelivered` (new) | The last orders message for this day did not reach Telegram; press "Resend to Telegram". Until one hour before the close the app also sends it again every half hour. | 이 날의 마지막 주문 메시지가 텔레그램에 전달되지 않았습니다. "텔레그램으로 다시 보내기"를 누르세요. 장 마감 1시간 전까지는 앱도 30분마다 다시 보냅니다. |
| `ib.assumed.resultLogged` (new) | The orders changed; the new ones were logged but not delivered to Telegram. | 주문이 바뀌었습니다. 새 주문은 기록했지만 텔레그램으로 전달하지 못했습니다. |
| `ib.fetchRef.storedLogged` (new) | A pre-market price was stored: the orders are final. They were logged but not delivered to Telegram. | 프리마켓 가격을 저장했습니다. 주문이 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다. |
| `ib.settingsSavedLogged` (new) | Settings saved. The changed orders were logged but not delivered to Telegram. | 설정을 저장했습니다. 바뀐 주문은 기록했지만 텔레그램으로 전달하지 못했습니다. |
| `ib.resendLogged` (new) | Logged but not delivered to Telegram (entry #{id}). | 기록했지만 텔레그램으로 전달하지 못했습니다 (#{id}). |
| `ib.blocked.unsettledClose` (new) | The cycle looks finished, but the close of {day} is not stored yet, so that day cannot be settled now. Once its close is stored, settle it to start the next cycle. | 사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않아 그날은 지금 확정할 수 없습니다. 종가가 저장되면 확정하세요. 그러면 다음 사이클이 시작됩니다. |
| `ib.expected.text` (changed) | The split calendar lists {ratio} for {date} and the price provider has not reported it. No orders are sent until this is answered. They go out by themselves once the provider reports the split, and at once when you dismiss the entry, enter the split or fix shares and price (until the close). | 분할 일정에 {date}자 {ratio} 항목이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 답하기 전까지 주문을 보내지 않습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나가고, 이 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다(장 마감 전까지). |

Where they show: `ib.assumed.resultLogged` wherever `ib.assumed.resultResent` shows today (the confirm, confirm-all, settle, "Edit and book"
and Undo answers) when `resent` and not `delivered`; `ib.fetchRef.storedLogged` in place of `ib.fetchRef.storedSent`;
`ib.settingsSavedLogged` in place of `ib.settingsSavedResent`; `ib.resendLogged` for a Resend answered `sent` and not `delivered`
(`ib.resendNoSend` stays for `sent: false`). Unchanged: `ib.assumed.resultResent`, `ib.fetchRef.storedSent`, `ib.settingsSavedResent`,
`ib.resendSent` (now shown only when delivered). Log lines are English only and not listed.

## Tests

New or changed, at least (fakes unless marked DB):

- `apps/server/test/broadcast.test.ts`: `delivered` counts chats that got every part; a chat whose second part threw is not delivered; no
  allowed chat answers `delivered: 0`.
- A new `apps/server/test/ib-orders-delivery.test.ts`: `sendIbOrders` writes `telegram`, `none` (every chat throws), `web` (no allowed chat)
  and `none` for a send that throws; the row is `pending` between the insert and the send; `sendChangedOrders` answers the delivery.
- A new `apps/server/test/ib-day-undelivered.test.ts`: a 04:30 message whose sends all throw leaves the run unserved; the 05:00 pass sends a
  `resend` row with no replace head (counts `sent`); a second failure counts `failed`; a `web` row is never retried; a blocked plan sends
  nothing; a later delivered "Resend" clears the day (the run detail's `undelivered` goes from true to false); an evening undelivered
  `resend` row for tomorrow makes the 04:30 pass send a `resend` row (counts `sent`), while a delivered one leaves the run alone.
- The same file, provisional rows: an evening "Resend" at 20:00 of a provisional plan for tomorrow whose sends all throw writes a
  `provisional` row with delivery `none`; at 21:00 and at 04:00 the run detail answers `undelivered: true` and `/orders` lists that row
  (tomorrow's date); no pass or step sends anything before 04:30; the 04:30 pass does not count the row as sent (`servedToday` false), plans
  the run and writes a `morning` row with its own delivery; after it, `undelivered` is false when that row is `telegram` and `/orders` lists
  the `morning` row. A `provisional` row never makes `servedToday` true and never lifts a day hold.
- `apps/server/test/ib-resend-changed.test.ts`: the replace head is set when an earlier row of the day is `telegram`, `web`, `pending` or null,
  and not when every earlier row is `none` (one case each); `undelivered: true` sends the same orders again only after a `morning` or
  `resend` row with `none`, and answers null for a `provisional` row with `none`.
- A new `apps/server/test/send-turns.test.ts`: two turns of one run send in turn order even when the first send is slower; turns of two runs
  do not wait for each other; a turn never done holds the next one `SEND_TURN_WAIT_MS` and no longer (fake timer injected); `done()` twice is
  harmless.
- A new `apps/server/test/ib-send-order.test.ts`: a skip message and the orders a dismissal sends right after it arrive skip first; a pass's
  morning message and a settle's replacement arrive in row order (201.5).
- `apps/server/test/ib-after-candles-pass.test.ts` and the reference step's tests: no wait for a running pass; the order still holds
  through the turns (201.6).
- A new `apps/server/test/ib-startup-resend.test.ts`: nothing before 04:30, at or after the close (16:00, or 13:00 on an early-close day of
  `NYSE_YEARS`), on a closed day; a run sent today whose plan now differs is sent once with the replace head; `same`, nothing sent, provisional
  or blocked: nothing; runs at 15:30 (after the cutoff); a typed fill's change rides along; it runs after the start-up pass and while a cron
  pass is busy. `apps/server/test/main-boot-order.test.ts`: the check follows the start-up pass.
- `apps/server/test/boot-sweeps.test.ts`: `pending` rows become `none`; a failing sweep step does not stop the boot.
- `apps/server/test/db-ib-day-delivery.test.ts` (DB): `setDelivery`, `sweepPendingDelivery`, `listSent` and `latestForDate` carry the
  column; a new `apps/server/test/migration-sql-ib-delivery.test.ts` pins 0041.
- Routes: `apps/server/test/http-ib-log.test.ts` (`delivered`), `apps/server/test/http-ib-runs-assumed.test.ts` (settle, Undo),
  the pending confirm and confirm-all tests, the settings and reference route tests: `delivered` beside `resent`; the run detail's
  `undelivered`.
- `apps/server/test/ib-waiting-send.test.ts` and the entries/actions tests: an owner's split, a "fix shares and price", a pair decided and a
  Telegram split answer on a skipped morning send the run once, at once; after the close nothing; a run not skipped nothing.
- `apps/server/test/ib-day-first-block.test.ts` (or a new `ib-day-waiting-close.test.ts`): a plan waiting only for a close writes the
  `unsettled` skip with `ib-skipped-unsettled-close` and no hold; a plan waiting on an open day keeps `ib-skipped-unsettled`. A
  `waitingClose` unit test in the cycles tests (each cause alone and mixed).
- `apps/server/test/wire-ib-status.test.ts`: `/orders` after 16:00 lists tomorrow's evening `resend` row and, in a second case, tomorrow's
  evening `provisional` row (its date and orders); before 16:00 it lists today's row though a row for tomorrow cannot exist; today's
  take-profit assumed or booked adds the line; none otherwise.
- `apps/server/test/http-ib-runs.test.ts` (or the nearest run detail test): `undelivered` reads the newest `MESSAGE_KINDS` row: a
  `provisional` row with `none` after a delivered `resend` row of the same day makes it true; a `skipped` row after a `none` row does not
  clear it.
- `packages/telegram/test/ib-skipped.test.ts`, `packages/telegram/test/ib-split-texts.test.ts`, the assumed-lines tests (every
  "build on this" assertion), the catalog tests: the changed and new keys.
- Web: `apps/web/src/components/ib/IbOrdersPanel.test.tsx` (the undelivered line in the unblocked branch only; the logged texts of Resend
  and the price fetch; `ib.blocked.unsettledClose`), the settings modal, pending panel, confirm-all summary and assumed dialog tests (the
  logged text when `resent` and not `delivered`), `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` (the text).
- The agent docs checker (`bun test`) passes.

## The smoke

- `scripts/e2e-ib.ts` (or its kit): one new story: a run whose allowed chat's send throws at 04:30 shows `undelivered` on the run page and
  `delivered: false`; the 05:00 pass sends it again with the send working, the page line goes, and the text carries no replace head. The kit
  gets a switchable failing send.
- `scripts/e2e-split-calendar-ib.ts` (IBSY): the owner's split now sends at once (today a pass or "Resend" does); the assertion moves from
  the pass to the route. Texts asserted with "within half an hour" follow the keys.
- `scripts/e2e-ib-assumed-end.ts`: a close-only wait, if the story reaches one, reads `ib-skipped-unsettled-close`.
- Every story asserting `sent`/`resent` is unchanged (their meaning stays); stories asserting "Today's orders build on this" follow the key.
- Documented in `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-calendar-and-sim.md`.

## Agent docs and the design record (the Same change rule)

One line in `docs/agentic_dev/strategies/ib/history.md`: "G6: messages and resends (closes 201.1–201.6, 165.4, 167.2, 168.1, 168.3, 200.4,
200.12, 171.11)": this spec, its plan, its followups file. Topic files changed in the same commits as the behaviour:

- `docs/agentic_dev/strategies/ib/morning.md`: the undelivered retry in the passes and `servedToday`; `sendChangedOrders` answers the
  delivery; the replace head rule; the start-up check; "Resend" answers `delivered`.
- `docs/agentic_dev/strategies/ib/telegram.md`: delivery in "How an IB message goes out"; the send turns; 201.4's line and the end of the
  wait in "Orders sent again after a past day gains candles"; `/orders` (order day, early line); the `ib-waiting` label; "These orders build
  on this". It is at 22,460 bytes: if it passes 25 KB, "/status and /orders" moves to `telegram-days.md` (7,173 bytes).
- `docs/agentic_dev/strategies/ib/telegram-days.md`: `ib-skipped-unsettled-close`; the split texts "at once".
- `docs/agentic_dev/strategies/ib/day-log.md`: the `delivery` column, `pending` and the boot sweep, what null means; `MESSAGE_KINDS` beside `SENT_KINDS` and what reads each.
- `docs/agentic_dev/strategies/ib/split-expected.md` and `split-pairs.md`: the owner's answers call the waiting orders' sender.
- `docs/agentic_dev/strategies/ib/states.md`: `unsettled` with `waitingClose`.
- `docs/agentic_dev/strategies/ib/settles.md`: a typed fill's change can go out with the start-up check.
- `docs/agentic_dev/strategies/ib/reference.md`: the reference step no longer waits for a pass.
- `docs/agentic_dev/strategies/ib/web.md`, `api.md`, `api-more.md`: `undelivered`, `delivered` in the eight answers, the new texts.
- `docs/agentic_dev/shared/notices.md`: `NoticeResult.delivered`.
- `docs/agentic_dev/shared/runs-and-locks.md`: send turns beside `withRunLock`.
- `docs/agentic_dev/shared/jobs.md`: "What runs at start-up" (the check after the pass; the boot sweep).
- `docs/agentic_dev/shared/candles-job.md`: the after-candles and reference steps no longer await `ibMorningIdle`.
- `docs/agentic_dev/shared/migrations.md`: 0041.
- `docs/agentic_dev/testing/e2e-ib.md`, `docs/agentic_dev/testing/e2e-calendar-and-sim.md`: the smoke changes.

No new topic file: the IB index is at 8,149 of 8,192 bytes.

## Deploy notes

- **Migration 0041** (one nullable column on `ib_day_logs`); server, web and bot change; no `IB_ENGINE_VERSION` change.
- **A deploy on a trading day between 04:30 and the close now runs the start-up check**: a run whose final orders differ from today's sent
  ones gets them again with "These replace the orders sent earlier today." That is the point of D1 (a rule change of the release, a lost
  gained-candle step); watch `[jobs] ib orders (start-up check)`.
- **Rows before the deploy read as delivered**: no day before it is retried.
- **Expect sends after the owner's answers**: entering a split, fixing shares and price, deciding a pair or answering a split on Telegram
  on a skipped morning sends the orders at once.
- **A Telegram outage** now shows on the run page, and the passes resend every half hour until the cutoff; a message cut off by a restart
  mid-send may arrive twice.

## Left open

- **Closing list (no issue closes with G6 alone):**
  - **#201**: G6 closes 201.1 to 201.6 and 201.16; G1 built 201.7 to 201.9 and 201.c. Open: 201.10 to 201.15 (clocks; splits and candles):
    G11.
  - **#165**: G6 closes 165.4 (165.5 by #208). Open: 165.1 to 165.3: G7.
  - **#167**: 167.1 and 167.3 fixed by G4, 167.2 by G6. Open: 167.4 to 167.7: G7.
  - **#168**: G6 closes 168.1 and 168.3. Open: 168.2, 168.4 to 168.10: G12.
  - **#161**: 161.21 ticked as fixed by G4. Open: the rest (G2, G3, G12, G14).
  - **#200**: G6 closes 200.4 and 200.12. Open: 200.1 to 200.3, 200.5 to 200.7, 200.9, 200.10, 200.14 to 200.17: G7 and G12.
  - **#171**: G6 closes 171.11. Open: 171.1 to 171.9 and 171.12: G14.
  - **#238**: G6 ticks "Message order" and "Owner answers on a skipped morning wait up to 30 minutes". Open: a day never served, early-close
    days after the close, the sent row and the hold removal in one transaction, the Settings `run` state, the gone sentence, quiet record
    merge notices, the `waiting` count, `noticeOnce` pruning, the `planRun`/`skippedDay` near-copies (G14), the Korean particles (#224).
- The Notices feed lists an undelivered orders message as any other (N2); the cycle view's "resent {time}" does not mark delivery.
- Only orders messages record delivery: a lost skipped-day, waiting, final or split message is in the log only.
- After the cutoff an undelivered day is not retried: the page line and "Resend" remain until the close.
- A message cut off by a restart is marked `none` and sent again: it may arrive twice.
- The replace head counts a `pending` earlier row as reached (decision 3): if that send then fails, the replacement says it replaces orders
  the owner never got; the page shows `undelivered` only if the replacement failed too.
- An undelivered provisional row (an evening "Resend" for tomorrow) is not retried; the 04:30 pass's message supersedes it.
- A turn that hangs holds the run's next message 2 minutes, then the order is no longer guaranteed (one log line).
- The reference press and the collect route still await `ibMorningIdle` (bounded by a pass).
- The Korean of every new or changed text goes to the owner's review (#224).
