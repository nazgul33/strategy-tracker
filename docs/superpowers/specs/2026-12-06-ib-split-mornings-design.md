# Split mornings in the 04:30 job (G4) — Design

Owner's decisions, 2026-12-06; fix group G4 of the IB issue triage (`main` at 59ec1d4, which holds G5, G1, G2 and G3). Items: 195.1, 195.2,
195.3, 195.4, 195.5, 195.7, 195.9, 195.10, 195.11, 154.3, 194.10, 194.11, 194.12, the recon's new findings N1 to N5, the leftover L1 (195.6's
first half, handed on by the G1 and G2 followups) and G2's leftover "a merge or books block with no last close at 07:00". The issues are #195,
#194, #154 and (for the boundary of 154.3) #236. Earlier documents this one changes: `docs/superpowers/specs/2026-12-01-split-calendar-design.md`
("The Infinite Buying morning"), Part 1 of `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` ("The 04:30 job": the 07:00 last
pass), `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` (its known limits on split mornings) and
`docs/superpowers/followups/2026-12-05-ib-splits-followups.md` (the merge/books leftover).

## Intent and why

Today the 04:30 job gives up at 07:00: whatever blocks a run then (a split the calendar lists, a split that cannot be recorded, a pair, a
broken book, a missing close) costs the day, and only one path sends the orders later (a provider's record of an expected split). That path
misses an entry that is dismissed or drops off the calendar, a split-pending day (whose `no-data` hold makes even "Resend" give nothing), a
restart across 07:00 and a server that was down over the morning. A split-wait day with no orders still counts as a reverse-mode day.
After G4 the job keeps trying until 15:00 New York for every active run whose orders have not gone out, starts trying as soon as the server
comes up, sends at once whenever the split a run waited on is answered, and a day whose orders never go out is held: it does not count.

## The owner's decisions (binding)

1. **D1 (195.1): a dismissal, and an entry that drops off the calendar, send the waiting orders.** "Yes, both": when an expected split is
   dismissed on the web (run page or Settings) or an entry turns gone at a calendar read, the day's waiting orders go out by themselves, with
   the guards of the send after a recorded split (before 16:00, once, only runs the morning skipped).
2. **D2 (195.5, N3, 194.12): keep trying until 15:00.** "keep trying to send out order until 15:00, if none sent out during the day." The
   job's passes go on after 07:00 for every active IB run whose orders for today were not sent, until 15:00 New York; a start-up on a trading
   day between 04:30 and 15:00 runs a pass at once.
3. **D3 (N1, 154.3): a day is held until its orders go out.** "hold until order could be sent out successfully. 7:00AM is not relevant." A run
   whose orders could not be sent has the day held (not a reverse-mode day, no assumed fills) until they are sent later that day, by any path;
   a day never sent stays held.
4. **D4 (195.9): the calendar keeps blocking.** "keep blocking and let human decide": on the listed day the entry blocks even when the
   pre-market price shows no split; the owner dismisses it (which, by D1, sends).

The controller's calls (marked "the controller's call" where they are made): the retry cadence (decision 1), which skip reasons hold and when
the messages go (decision 2), the skip reason taken from the plan read under the lock (decision 3, 195.7 and the G2 leftover), the shared
sender taking every run the morning skipped on the ticker (decision 4), 195.2 folded into D1 (decision 5), 195.3 (decision 7), 195.11
(decision 8), the wording (Texts), L1 accepted (decision 9), one run-error message per run and day (decision 10).

## Goals

- From 04:30 to 15:00 New York (one hour before an early close), an active IB run whose orders have not gone out is tried again at least
  every 30 minutes, also after a restart; a run skipped `no-funds` is not.
- Every event that unblocks a run the morning skipped (a provider's record, a dismissal, an entry gone) sends its orders at once, until the
  day's close (16:00, or the early close).
- A day whose orders never go out does not count toward reverse mode; a day whose orders go out late counts as any sent day.
- Every message that promises an automatic send is true.

## Non-goals

- #236 item 1 (a split that can never be recorded: a page or nudge for pending splits, dropping a row). G4 only makes each such day held and
  recoverable the same day.
- An immediate send after the owner enters a split, fixes shares and price, decides a pair or answers a split on Telegram (N5): those are sent
  by the next pass (at most 30 minutes, until 15:00) or by "Resend" (Left open).
- A day the server never served at all (down from before 04:30 to after 15:00) is not held after the fact (Left open).
- The pre-market jump, the safety-net holds and the calendar's own rules (G2, G11) are unchanged.

## Constraints

- No source file over ~300 lines: `apps/server/src/pipeline/ib-day.ts` is at 287, so the skip step and the 15:00 step move to a new
  `apps/server/src/pipeline/ib-day-skip.ts` and the start-up pass to a new `apps/server/src/pipeline/ib-startup.ts`; the shared sender leaves
  `apps/server/src/wire/ib-after-split.ts` (192) for a new `apps/server/src/wire/ib-waiting-send.ts`.
- No migration: the day hold is an `ib_holds` row of the existing reason `no-data` (decision 2). `IB_ENGINE_VERSION` does not change: no stored
  row is replayed differently, only new rows are written and one kind of row is deleted.
- Every send keeps its run lock rules: the plan is read and logged under the run lock, the message is sent after it is released; nothing that
  holds a run lock asks the provider.

## Decisions

### 1. The passes go on until 15:00 (D2; 195.5, N3, 194.12)

**Three kinds of pass.** `runIbMorning(deps, { kind })` replaces `{ last }`, with `IbPassKind = 'early' | 'retry' | 'final'`:

| When (New York, trading days) | Cron | Kind | What differs |
| --- | --- | --- | --- |
| 04:30, 05:00, 06:00 | `30 4 * * 1-5`, `0 5,6 * * 1-5` | `early` | as today's passes before 07:00 |
| 07:00, 07:30, 08:00 … 14:30 | `0,30 7-14 * * 1-5` | `retry` | serves only runs not served yet; asks the provider only for their tickers |
| 15:00 | `0 15 * * 1-5` | `final` | a `retry` pass, then the final message (decision 2); on an early-close day see below |

Nothing is a "last pass" any more: every pass serves every run the same way (decision 2 says what a blocked run gets). The one rule that keeps
its 07:00 boundary is G2's safety net: the `missing` trigger of `splitSuspected` (two missing closes) counts on `retry` and `final` passes,
i.e. from 07:00 as today (154.5 was kept as decided by G2).

**Early-close days (the controller's call).** The owner's 15:00 means "one hour before the close". The day's close is
`sessionCloseOf(day)`: `dayInfo(day).earlyCloseET` when set, else 16:00; the cutoff is one hour before it (`retryUntilOf(day)`: 15:00, or
12:00 for a 13:00 close). The crons stay as in the table; each `retry` or `final` slot works out its kind from the job's clock and the cutoff
(`passKindAt`): a slot before the cutoff runs as `retry`; the last slot at or before the cutoff runs as `final` (12:00 on a 13:00-close day,
15:00 on a full day; a cutoff off the half hour makes the slot before it the final one); a slot after the cutoff answers `over` (a new
`IbMorningResult`, logged, no request, no run served). So on a 13:00-close day the 12:00 pass is `final`, and 12:30 to 15:00 answer `over`.
The start-up window ends at the cutoff too.

**Served.** A pass lists the runs as today; an active run with a `morning` or `resend` row today (`SENT_KINDS`) is *served*, and so is a
paused run with its `paused` row today, and an active run whose latest `skipped` row today was written for `no-funds` (the `blocked` its
logged plan holds; the controller's call): its cycle cannot open until the owner closes the run, so no retry can change it, and it gets no
retry and no provider request. A run skipped `unsettled` is not served and is retried: a settle that day (on the web or by the button) opens
the next cycle and can unblock it, and its settle sends at once only through `sendChangedOrders`, which a later pass backs up (a settle that
failed to send, a cycle opened by the next pass's `ensureCycle`).

**A `retry` pass is cheap when there is nothing to do.** With every run served it answers `idle` (a new
`IbMorningResult`, logged `ib morning: idle`) and makes no provider request. Otherwise `askForSplits`, `noticeSplitFractions` and
`finalizePass` run only for the tickers of active runs not served, then each run is served as today. `early` passes keep asking for every
ticker (the 05:00 and 06:00 replacements of provisional orders on fully sent tickers stay where they are; from 07:00 the candle runs at
minutes 3 and 33 do those, as they already do).

**Why every 30 minutes (the controller's call).** The causes that have an event of their own send at once (decision 4: a record, a
dismissal, an entry gone; a settle or a confirm sends through `sendChangedOrders` as today), so the cadence only bounds the recovery of causes
that have none: a close or a reference price that arrives late, a pair decided or a split entered or fixed on the web (N5). Thirty minutes
keeps the slots the job table already reserves (on the hour and at :30, clear of the candle runs at :03 and :33, the calendar reads at :15
and the checks at :45) and gives the owner at least 50 minutes before the 15:50 close of limit-on-close orders after the 15:00 pass. A
`retry` pass costs at most three requests per ticker with a run not served (the last-close request, the pre-market price while none is
stored, a close missing; a `no-funds` run is served and costs nothing), so a bad day costs at most
17 passes of that (11 on a 13:00-close day), a normal day nothing; every 15 minutes would double it for at most 15 minutes less
waiting. After 09:30 the last-close request answers the day in progress, so a close still missing cannot be fetched by the pass (it counts as
missing, as today; the evening job stored it the night before in the normal case).

**The start-up pass.** `main`, after `startJobs`, calls `runIbStartupPass(dayDeps)` without awaiting it (HTTP is served meanwhile). On a
trading day with New York time from 04:30 to before the cutoff (15:00, or one hour before an early close) it runs one pass, `early` before 07:00 and `retry` from 07:00, unless
`ibMorningBusy()`; it logs `[jobs] ib morning (start-up): …`. Before that pass, when the split calendar's stored read time
(`SPLIT_CALENDAR_READ_AT`) is older than the latest read slot passed (04:15, 12:15 or 20:15 New York), it runs `runSplitCalendar` once and
awaits it (the controller's call: a server down at 04:15 would otherwise plan on yesterday's list). At or after the cutoff nothing runs: the final
message of that day is lost (Left open). Passes are safe to overlap (one sent row and one skipped row a day, each written under the run lock
after a fresh check), so a cron firing during the start-up pass needs no guard.

**What follows (said in the docs and the deploy notes).** Any active run with no orders out by 07:00 is now tried again all day, not only
split mornings: a run resumed, released or created during the day gets its orders at the next pass (today it waits for "Resend" or the next
morning).

- Code: `apps/server/src/pipeline/ib-day.ts` (`runIbMorning`, `ibMorningPass`, `IbPassKind`, `IbMorningResult`), `apps/server/src/pipeline/wire.ts`
  (`startJobs`), a new `apps/server/src/pipeline/ib-startup.ts` (`runIbStartupPass`), a new `apps/server/src/domain/ib/session-close.ts`
  (`sessionCloseOf`, `retryUntilOf`, `passKindAt`), `apps/server/src/main.ts`.

**Not changed: the order day.** `orderDay()` and `IB_SESSION_END` (16:00) stay as they are for the rest of the app: on an early-close day
"Resend", the run page and the other senders still treat today as the order day until 16:00. Only the sends this design adds or routes (the
retry passes and the shared sender of decision 4) stop at the real close. A wider change is left open.

### 2. The first block writes the skip and holds the day; a send lifts it (D3; N1, 154.3)

**When the skip is written (the controller's call).** On the first pass that finds a run blocked, whatever the kind of pass, `skippedDay`
writes as today: one `skipped` row and one message (decision 3 gives the reason; Texts the words). Later passes that find it still blocked
write nothing and send nothing (the row exists) and count it `failed` (retried), as the passes before 07:00 do today. So the owner hears at
04:30, not 07:00 (this also answers 167.1 for split and close waits), at most once when the run is first blocked and once at the final pass.
The reasons written at the first block are all of them: `no-data`, `split-pending`, `split-expected`, `split-merge`, `split-books`,
`unsettled` (its waiting message with the buttons) and `no-funds` (already today). A run skipped `no-funds` is then served for the rest of the
day (decision 1): no later pass serves or asks for it.

**The day hold.** With the skip, for the reasons `no-data`, `split-pending`, `split-expected`, `split-merge` and `split-books`, `skippedDay`
inserts an `ib_holds` row with reason `no-data` from today to the next trading day, as it does today for the first two. That row is *the day
hold*. Not for `unsettled` and `no-funds` (the controller's call): their cycle looks ended, so the run holds no shares, there is no reverse
day to count and no order to assume, and a hold would block the first morning of the next cycle when the owner settles later that day.

**Left out of the order day.** The day hold of day D is left out of every replay whose target is D while D is the order day
(`orderDay(now)`): the plan the passes, the run page, "Resend", `resendIfChanged` and every sender read for today still shows its real block
(the expected-split banner, the merge or books banner), and the moment it is unblocked it has orders. The hold counts from the first replay
past D (after 16:00 the order day is the next trading day): D is `held`, its mode is kept and `reverseDay` is not counted. Where the rule sits
is the plan's call (the parts loader of the order day, `loadIbParts` with its `target`, is the candidate); the rule is one function, beside
`isHeld`'s callers, not a new hold reason.

**Lifted by any send.** When a `morning` or `resend` row dated D is written (the pass in `planRun`, `logPlan` for "Resend" and every
`sendChangedOrders` caller), the run's `no-data` holds whose `from_date` is D are deleted under the same run lock, before the message goes
out (`liftDayHold`, a new `ibHoldRepo.removeDayHold(runId, day)`, fake and DB). So a day sent at 11:30 counts as any sent day; a day never
sent keeps its hold. A `no-data` hold of an earlier day is never touched. This makes 154.3's day recoverable: after a split-pending skip,
"Resend" and the senders get orders as soon as the split is recorded (today they get nothing for the rest of the day).

**The final message.** After serving every run, the `final` pass (15:00, or one hour before an early close) sends, for each active run that
has a day hold dated today and no sent row today, one message `ib-unsent-final` (kind `ib-skipped`), naming the cutoff and the close. It is
the only sender of that text and runs once a day.

**The log check (the controller's call).** `checkLog` of a `skipped` row leaves out the day hold of the row's own day: the row is written
with the plan read before its hold, so it checks as it was written. (Today a `no-data` skipped row checks as differing in `kind`.)

- Code: a new `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `waitingNotice`, `DAY_HOLD_REASONS`, `unsentAtFinal`),
  `apps/server/src/domain/ib/load.ts` (or where the plan puts the order-day rule), a new `liftDayHold` beside `logPlan` in
  `apps/server/src/domain/ib/resend.ts`, `apps/server/src/db/repos-ib.ts` (`removeDayHold`), `apps/server/src/domain/ib/repo-types.ts`,
  `apps/server/src/domain/ib/log-check.ts` (`checkLog`).

### 3. The plan under the lock names the skip; the retry guard writes it (195.7, G2 leftover)

Inside `skippedDay`'s lock the plan is read again, with no stored reference, as today. Then:

- **Unblocked** and nothing sent today: `replan`, and `planRun` plans the run once more in the same pass. When that second plan is blocked
  again, it goes to `skippedDay` with `retried` set, which writes the skip from the plan it reads (below) instead of planning a third time; when
  that read is unblocked once more, the run counts `failed` and the next pass serves it. The guard that left a run with no row, no message and
  no later send (195.7) goes.
- **Blocked**: the reason written is the plan's block (`no-close` reads `no-data`), not the caller's, except `split-pending`, whose plan is read
  with no last close and keeps its reason. So a run that reaches `skippedDay(..., 'no-data')` before its plan is read (no last close) while a
  pair or a broken book blocks it gets `split-merge` or `split-books`: the right row, its hold and its own message (G2's leftover).
- **Sent** today (a press or a "Resend" in between): nothing.

- Code: `apps/server/src/pipeline/ib-day.ts` (`planRun`, `waitingDay`, `Pass.retried`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`).

### 4. One sender for every event that unblocks a skipped run (D1; 195.1, N2, 154.3)

**The sender.** `sendWaitingOrders(deps, ticker)` (new file `apps/server/src/wire/ib-waiting-send.ts`) is `makeIbAfterSplit`'s
`waitingRuns`, `unblocked`, `ensureReference` and send loop taken out whole, with one change in who waits: every active IB run on the ticker
that has a `skipped` row dated today and no `morning` or `resend` row today, read under the run lock (the controller's call: not only rows
whose plan was `split-expected`). The rest is as today: `expectedSplitNow` must be null; nothing when the order day is not today or the
day's real close (`sessionCloseOf`, 13:00 on an early-close day) has passed (one log line; the controller's call); the day's reference stored first when there is one (`referencePrice`); then `sendChangedOrders(..., { sendProvisional: true })` per
run, which itself sends nothing for a plan still blocked. It answers the runs it sent. Never rejects.

Why the wider set is still "only runs skipped for the split": the sender is called for one ticker, and on that ticker a run the morning
skipped for another reason that is unblocked now would be sent by the next pass anyway (decision 1); sending it now is the same send earlier.
It is also what N2 and 154.3 need: a run skipped `split-merge`, `split-books` or `split-pending` is sent when a record unblocks it, and a
split-pending row (logged `no-close`) needs no new marker.

**Its callers.**

1. *A recorded split*: `makeIbAfterSplit` keeps its release step (`releaseExplainedHolds`) and the amendment step, and sends the released
   runs and the sender's runs, each once (as today).
2. *A calendar read*: `runSplitCalendar`, after `applyAnswer` and the read time, calls the sender for each distinct ticker of the active IB
   runs whose entries this read turned gone, before `notifySplitCalendar`, and hands the sent runs by ticker to it (decision 5). A read after
   the day's close sends nothing (after 16:00 the order day is tomorrow; on an early-close day the close guard) and the 04:15 read finds no skipped row yet.
3. *A dismissal*: `POST /api/split-calendar/:id/decision` with `dismiss`, after `calendar.dismiss(id)`, awaits the sender for the entry's
   ticker (built from `HttpDeps`: `repos`, `send`, `allowedChatIds`, `fetchPreMarketPrice`), so the page that reads the run again sees the
   orders sent. The answer stays `{ ok: true }`; a sender failure is logged and the dismissal still answers 200. The same route serves the run
   page's banner and the Settings page, so both send. `restore`, `watch` and `ack` send nothing.

The guards are the after-split ones: only today's order day and before the day's real close (16:00 New York, or the early close; a
dismissal at 13:30 on a 13:00-close day sends nothing, though `orderDay()` still reads today), only runs with a skipped row and nothing
sent (so a second event sends nothing), only plans that are now unblocked.

- Code: a new `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`), `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`),
  `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`), `apps/server/src/http/routes/split-calendar.ts` (`splitCalendarRouter`).

### 5. The gone message says what was sent (195.2)

`calendar-gone-orders` ("If a run's orders waited for this split today, send them again from the run's page.") goes. `notifySplitCalendar`
takes the runs the read's sender sent, by ticker, and the gone message of an entry on that ticker gets `calendar-gone-sent` naming them
(`runList`); with none sent nothing is added, whatever the entry's day and the read's time. The orders message goes before the gone message.

- Code: `apps/server/src/wire/split-calendar-notice.ts` (`notifySplitCalendar`, `goneText`), `packages/telegram/src/i18n-split-calendar.ts`.

### 6. The calendar keeps blocking on its day (D4; 195.9)

No rule changes: `expectedSplitOf` blocks from the entry's day on until it is answered, whatever the pre-market price says. A wrong date is
dismissed by the owner, which now sends at once (decision 4); a calendar a day late is covered by G2's pre-market jump. 195.9 closes as
decided.

### 7. A split recorded alone runs the IB steps (195.3; the controller's call)

In `makeSplitRecorder`, a written member with no stored price before it, not replacing an owner's row and not amending, is no longer skipped:
it joins the `onRecorded` chain with `announce: false` and a new `alone: true` in `RecordedContext`, so the merge step and the after-split step
run (a pair it forms is merged or asked about at once; a run skipped for its split is sent). The notice sends nothing for it, as for any quiet
record, and `addSummary` leaves an `alone` member out of the "Also recorded N older splits" line (it changed no stored price, and the notices
of today stay as they are). Its log line is `[splits] TICKER: recorded the split of DATE with no stored price before it; no notice` instead of
the "quietly (older than ten trading days …)" line.

- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`, `RecordedContext`), `apps/server/src/market/split-group.ts` (`addSummary`).

### 8. A run's correction answers the entry on the Settings list (195.11; the controller's call)

`loadSplitBoard` gives an entry that no split row answers (`answeredBy` null) the new state `run` when an active or paused IB run on the ticker
has a `split` or `manual` correction dated on or after the entry's day and no more than three trading days after it (the window of
`answeredBy`, the corrections `expectedSplitOf` already counts for that run). Such an entry opens no `not-seen` item, so `decision-not-seen`
is not sent. Per-run blocking is unchanged: another IB run on the ticker without such a correction is still blocked, and "Dismiss" shows on a
`run` entry for that reason. `BoardRepos` gains the IB run list and corrections.

- Code: `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`, `EntryState`, `BoardRepos`), `apps/web/src/components/SplitCalendarTable.tsx`.

### 9. L1 (195.6, first half) is accepted

After "fix shares and price" with no split row and no stored reference, a plan is provisional on the old-basis close. Since G1 the pass's step
stores the reference for blocked tickers on every pass, so this needs both the pre-market price and the 04:00 candle to be missing; the run
page marks the orders provisional. The doc line in `split-expected.md` stays, pointing at this design instead of "left to the split-morning
work".

### 10. One run-error message per run and day (the controller's call)

With up to 20 passes a day, a run that throws on every pass would send `ib-warn-run-error` up to 20 times. It goes once per run and New York
day (an in-memory set in `ib-morning-state.ts`; a restart may send it once more), and `ib-warn-list-error` once per day. Each failure is still
logged.

### 11. Closed with no change

- **195.4** (a split recorded after the close sends nothing that evening): by design, documented in `split-expected.md`; the next 04:30 pass
  plans the run.
- **195.10** (a hand-entered split a day off counts twice): built by G2 with 155.2 (refusal at entry, the automatic merge or `split-merge`).
- **194.12** (do not restart 04:15 to 07:05): no longer needed after decision 1; the deploy notes say so.

### 12. Migration

None; 0041 stays free. The day hold reuses reason `no-data` (its name now reads "the job's day hold"; renaming the enum would need a
migration for no behaviour).

## Texts (en / ko)

Telegram (`packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/i18n-split-calendar.ts`). `renderIbSkipped` appends `ib-skipped-retry` to
every skip message except `no-funds`, and `ib-skipped-held` to the five held reasons; for `unsettled` the waiting message's head gets
`ib-skipped-retry`. Korean goes to the owner's review in #224.

| Key | en | ko |
| --- | --- | --- |
| `ib-skipped` (changed) | {name}  {ticker} — No orders yet today ({date}): the last close could not be fetched. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 최근 종가를 가져오지 못했습니다. |
| `ib-skipped-split-pending` (changed) | {name}  {ticker} — No orders yet today ({date}): the provider reports a split, but the price history could not be refreshed. The orders go out by themselves once the split is recorded. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 가격 제공처가 분할을 보고했지만 저장된 가격을 새로 받지 못했습니다. 분할이 기록되면 주문이 자동으로 나갑니다. |
| `ib-skipped-split-expected` (changed) | {name} ({ticker}): the split calendar lists {ratio} for {date} and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split or you dismiss the calendar entry on the run's page (if it is wrong), and within half an hour after you enter the split or fix shares and price there. | {name} ({ticker}): 분할 일정에 {date}에 {ratio} 분할이 올라 있지만 가격 제공처가 아직 보고하지 않아 주문을 아직 보내지 않았습니다. 가격 제공처가 분할을 보고하거나 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하면 주문이 자동으로 나가고, 그곳에서 분할을 입력하거나 수량과 가격을 수정하면 30분 안에 나갑니다. |
| `ib-skipped-split-merge` (changed) | {name}  {ticker} — No orders yet today ({date}): the {num}-for-{den} split you entered for {ownerOn} and the provider's of {providerOn} may be the same split, and both count now. Decide on the run's page; the orders go out within half an hour after you do. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: {ownerOn}자로 직접 입력한 {num}대 {den} 분할과 가격 제공처의 {providerOn} 분할이 같은 분할일 수 있는데 지금은 둘 다 반영됩니다. 런 페이지에서 정하세요. 정하면 30분 안에 주문이 나갑니다. |
| `ib-skipped-split-books` (changed) | {name}  {ticker} — No orders yet today ({date}): the assumed {num}-for-{den} split of {effectiveOn} leaves the run's books below zero. Answer it on the run's page: fix shares and price, or no split; the orders go out within half an hour after you do. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: {effectiveOn}의 {num}대 {den} 분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 아님. 답하면 30분 안에 주문이 나갑니다. |
| `ib-skipped-unsettled` (changed) | {name}  {ticker} — No orders yet today ({date}): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle; its orders then go out. | {name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작되고 그 주문이 나갑니다. |
| `ib-skipped-retry` (new) | The app keeps trying until {until} New York. | 앱은 뉴욕 시간 {until}까지 계속 시도합니다. |
| `ib-skipped-held` (new) | If they never go out today, the day is held: it does not count toward reverse mode. | 오늘 끝내 주문이 나가지 않으면 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다. |
| `ib-unsent-final` (new) | {name}  {ticker} — Today's orders ({date}) were not sent, and the app has stopped trying ({until} New York). The day is held: it does not count toward reverse mode. Once the run is unblocked before {close}, "Resend to Telegram" on the run's page still sends them. | {name}  {ticker} — 오늘({date}) 주문을 보내지 못했고, 앱은 시도를 멈췄습니다(뉴욕 시간 {until}). 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다. {close} 전에 막힌 것이 풀리면 런 페이지의 "텔레그램으로 다시 보내기"로 보낼 수 있습니다. |
| `calendar-gone-sent` (new) | The orders of {list} that waited for it today were sent. | 오늘 이 분할을 기다리던 {list}의 주문을 보냈습니다. |
| `calendar-gone-orders` (removed) | — | — |

`{until}` is the day's cutoff (`retryUntilOf`: `15:00`, or `12:00` before a 13:00 close) and `{close}` the day's close (`16:00` or the early
close), both as `HH:MM`.

Unchanged: `ib-skipped-no-funds` (no retry and no hold), `ib-expected-ratio*`, `calendar-split-gone`.

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.expected.text` (changed) | The split calendar lists {ratio} for {date} and the price provider has not reported it. No orders are sent until this is answered. They go out by themselves once the provider reports the split or you dismiss the entry, and within half an hour after you enter the split or fix shares and price (until one hour before the close). | 분할 일정에 {date}자 {ratio} 항목이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 답하기 전까지 주문을 보내지 않습니다. 가격 제공처가 분할을 보고하거나 이 항목을 무시하면 주문이 자동으로 나가고, 분할을 입력하거나 수량과 가격을 수정하면 30분 안에 나갑니다(장 마감 1시간 전까지). |
| `settings.splits.state.run` (new) | Answered on a run | 런에서 답함 |

`ib.blocked.splitExpected` ("… The orders go out by themselves once it does.") stays: it is true until the day's close and, after that, for the next
morning's plan it describes. Log lines are English only and not listed.

## Tests

New or changed, at least (fakes unless marked DB):

- `apps/server/test/ib-day*.test.ts` (rename `{ last }` to `{ kind }` throughout): the first pass that finds a run blocked writes the skipped
  row, the hold (five reasons) or none (`unsettled`, `no-funds`) and one message with the retry and held lines; a later pass writes and sends
  nothing and counts `failed`; a run unblocked at 11:00 is sent by the 11:00 `retry` pass as a `morning` row and its day hold is deleted;
  a `retry` pass with every run served answers `idle` and asks the provider nothing; a `retry` pass asks only for the tickers not served; the
  `missing` trigger counts from the 07:00 pass and not on `early` passes; the `final` pass sends `ib-unsent-final` once to a held run and to no
  sent or `unsettled` run; a run skipped `no-funds` is served: a later pass neither serves it nor asks the provider for its ticker (a pass
  whose only unsent run is `no-funds` answers `idle`); a run skipped `unsettled` and settled at 10:00 without a send is sent by the 10:30 pass.
- A new `apps/server/test/ib-early-close.test.ts` (a 13:00-close day from `NYSE_YEARS`): `passKindAt` makes 11:30 `retry`, 12:00 `final` and
  12:30 to 15:00 `over` (no run served, no request); the final message goes at 12:00 naming 12:00 and 13:00; the start-up pass runs at 11:50
  and not at 12:10; a dismissal at 13:30 and a record at 13:30 send nothing (one log line), while `orderDay()` still reads today; on a full
  day the final pass is 15:00 and a dismissal at 15:30 sends.
- `apps/server/test/ib-day-expected-split-gate.test.ts`: the blocked-again retry now writes the skip from the plan it reads; an unblocked
  second read counts `failed`, writes nothing (195.7).
- `apps/server/test/ib-day-split-blocks.test.ts`: a pair or a broken book with no last close writes `split-merge` or `split-books`, its hold and
  its own message, not `no-data` (G2 leftover).
- A new `apps/server/test/ib-day-hold.test.ts`: the day hold is left out of the order day's plan (page, "Resend", `resendIfChanged`) and
  counts in the replay of the next trading day (`reverseDay` not counted, mode kept); "Resend" after a split-pending skip and a record sends
  and deletes the hold (154.3); a `no-data` hold of an earlier day is never deleted; `checkLog` of a `skipped` row reads `same`.
- `apps/server/test/ib-after-split*.test.ts`: the record sends a run skipped `split-pending`, `split-merge` or `split-books` that it unblocks
  (N2); a run still blocked is sent nothing; the amendment step is unchanged.
- A new `apps/server/test/ib-waiting-send.test.ts`: once per run; nothing after the day's close (16:00, or the early close); nothing without a skipped row; nothing for a run sent.
- `apps/server/test/split-calendar-job.test.ts` and `apps/server/test/split-calendar-notice-gone.test.ts`: an entry gone at 12:15 sends the
  waiting run once and the gone message names it (`calendar-gone-sent`); the 20:15 read sends nothing and adds no line; a second read sends
  nothing; an entry gone on a ticker with no skipped run adds no line.
- `apps/server/test/http-split-calendar.test.ts`: a dismissal sends the waiting run of its ticker and answers `{ ok: true }`; a dismissal of
  another ticker sends nothing; a sender that throws still answers 200.
- `apps/server/test/split-recorder-quiet.test.ts` (or `split-recorder-announce.test.ts`): a split recorded alone runs the merge and after-split
  steps with `announce: false`, `alone: true`, is left out of `older`, and logs the new line.
- `apps/server/test/split-decisions-board.test.ts`: a `manual` correction of an IB run two trading days after the entry gives state `run` and
  no `not-seen` item; one four trading days after does not.
- A new `apps/server/test/ib-startup.test.ts`: nothing before 04:30, at the cutoff or later, on a closed day or while a pass runs; an `early` pass
  at 06:10 and a `retry` pass at 08:00; a stale calendar read runs first.
- `apps/server/test/pipeline-jobs.test.ts`: the new cron patterns; the slots ask `passKindAt` for their kind. `apps/server/test/main-boot-order.test.ts`: the start-up pass
  comes after `startJobs`.
- `apps/server/test/db-ib-*.test.ts` (DB): `removeDayHold` deletes only `no-data` rows of that run and day.
- `packages/telegram/test/ib-skipped.test.ts`, `packages/telegram/test/ib-split-texts.test.ts`, `packages/telegram/test/i18n-split-calendar.test.ts`:
  the changed and new keys, the appended lines per reason, none for `no-funds`.
- Web: `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` (the text), `apps/web/src/components/SplitCalendarTable.test.tsx` (state
  `run` with "Dismiss").
- The agent docs checker (`bun test`) passes.

## The smoke

- `scripts/e2e-split-calendar-ib.ts` (IBSX, IBSY): the 04:30 pass of day 3 now writes the skipped row, the day hold and the message (counts
  `skipped: 1`); the 05:00 and 06:00 passes `failed: 1` with no message; the old "07:00 pass gives the day up" and "a second 07:00 pass adds
  nothing" become "a later pass adds nothing"; "one skipped row, no hold" becomes "one skipped row and its day hold"; after the 09:40 record
  the hold is gone. IBSY: after the owner's split, a `retry` pass (or "Resend", as now) sends; the hold is gone. New third ticker (IBSZ): an
  entry gone at the 12:15 read sends the waiting orders once, the gone message carries `calendar-gone-sent`; a fourth case or IBSZ's next day:
  a dismissal through the route sends at once. The header comment changes with them.
- `scripts/e2e-ib-assumed-end.ts` days 10 and 13: the "cycle looks finished" message comes on the first pass (with `ib-skipped-retry`), not on
  the 07:00 one; no hold (as asserted today); the later pass sends nothing.
- `scripts/e2e-ib-kit.ts`, `scripts/e2e-ib-candles-kit.ts`, `scripts/e2e-ib-split-amend.ts`, `scripts/e2e-ib-split-morning.ts`: `{ last }`
  becomes `{ kind }`; no assertion of the jump story changes (it never reaches a skip).
- `scripts/e2e-price-bars-holds.ts` steps 12 and 13 (recorded alone): still no message; the recorder now runs the IB steps, which find
  nothing to do there.
- `scripts/demo-seed-verify.ts`: the `ib-skipped-unsettled` check follows the key (it uses `t`); its pass counts may move to the first pass.
- Documented in `docs/agentic_dev/testing/e2e-calendar-and-sim.md` and `docs/agentic_dev/testing/e2e-ib.md`.

## Agent docs and the design record (the Same change rule)

One line in `docs/agentic_dev/strategies/ib/history.md`: "G4: split mornings in the 04:30 job (closes #195, #154)": this spec, its plan, its
followups file. Topic files changed in the same commits as the behaviour:

- `docs/agentic_dev/strategies/ib/morning.md`: the three kinds of pass, the start-up pass, the first-block skip, the day hold and its lift, the
  final message, the run-error message once a day, the cutoff and close of an early-close day (`sessionCloseOf`), what "served" means
  (`no-funds` included), and that `orderDay()` is unchanged.
- `docs/agentic_dev/strategies/ib/split-expected.md`: the waits (no 07:00), the retry guard, the shared sender, its three callers and its close guard, L1's line.
- `docs/agentic_dev/strategies/ib/states.md` (plan blocked: "The 04:30 job" column) and `states-more.md` (the hold table: the day hold,
  written for five reasons, left out of its own order day, deleted by a send).
- `docs/agentic_dev/strategies/ib/telegram.md`: the skipped-day messages and the final one. It is at 25,078 bytes: the "Skipped-day messages"
  section moves to a new `docs/agentic_dev/strategies/ib/telegram-days.md` with a row in the IB index (the index is at 8,034 of 8,192 bytes:
  the plan keeps the row short or trims a row).
- `docs/agentic_dev/strategies/ib/day-log.md`: a `morning` row may follow a `skipped` row; a sent row deletes the day hold; the log check of a
  `skipped` row.
- `docs/agentic_dev/strategies/ib/split-holds.md`: the `missing` trigger "from the 07:00 pass" (wording only).
- `docs/agentic_dev/strategies/ib/writes.md`: the "07:00 cycle looks finished message" becomes the first-block message.
- `docs/agentic_dev/strategies/ib/web.md`: the expected-split banner's text and that a dismissal sends.
- `docs/agentic_dev/shared/jobs.md`: the cron table (the slots after an early cutoff answer `over`) and "What runs at start-up".
- `docs/agentic_dev/shared/split-calendar.md`: the read calls the sender; the gone message's line.
- `docs/agentic_dev/shared/split-decisions.md`: the dismissal sends; the `run` state; the 195.11 sentence goes.
- `docs/agentic_dev/shared/splits.md`: a split recorded alone runs the IB steps (near its 25 KB cap: the plan checks the size).
- `docs/agentic_dev/shared/split-pending.md`: a split-pending day is held and sent the same day once recorded.
- `docs/agentic_dev/testing/e2e-calendar-and-sim.md`, `docs/agentic_dev/testing/e2e-ib.md`: the smoke changes.

## Deploy notes

- **No migration**; server and web change; no `IB_ENGINE_VERSION` change.
- **A deploy on a trading day between 04:30 and 15:00 now runs a pass at start-up**: runs not served yet that morning are tried at once. The
  operational note of 194.12 (do not restart 04:15 to 07:05) is withdrawn.
- **Rows written before the deploy are read as written**: a split-wait day skipped before it has no hold and counts as it did; a `no-data`
  hold dated the deploy day is left out of that day's plan from the deploy on, and a send deletes it.
- **The first days after the deploy**: messages about runs that cannot be sent come at 04:30 instead of 07:00; a run with nothing out may get
  its orders late in the day (watch `[jobs] ib morning` lines from 07:00 on: `idle` on a normal day).
- **The owner's production checks of #194 (194.10, 194.11), on the first real split morning of an IB ticker**: that the split was listed
  ahead (the calendar's advance message); the `[jobs] ib morning` lines from 04:30; the first-block message and its time; when the provider
  reported the split; whether the orders went out by themselves (the orders message, or the log line `ib orders after a recorded split`);
  and, if nothing went out, the final message and that the next morning's plan does not count the day toward reverse mode.

## Left open

- **Issues the PR closes**: #195 (195.1 to 195.5, 195.7, 195.9 to 195.11; 195.6 and 195.8 were G1's) and #154 (154.3 is its last open item).
  **#194 stays open** until the owner reports the production checks of 194.10 and 194.11 (194.12 is answered here; 194.1 to 194.9 belong to G11
  and G12). #236 keeps item 1.
- A split that can never be recorded holds each day it blocks, with one message at the first block and one at the final pass, every day (#236 item 1).
- A day the server never served (down across the whole 04:30 to 15:00 window, or a run that throws on every pass) has no skipped row and no
  hold, so it counts as a normal day; a start-up between the cutoff and the close runs no pass and sends no final message.
- **Early-close days, the rest of the app**: `orderDay()` and `IB_SESSION_END` stay at 16:00, so between an early close and 16:00 the run page,
  "Resend" and the senders this design does not route (a settle, a confirm, the candle steps) still treat today as the order day. Moving the
  order day to the real close is left open.
- The owner's split entry, "fix shares and price", a pair decided and the Telegram split answer on a skipped morning are sent by the next pass
  (up to 30 minutes) or "Resend", not at once (N5).
- After 09:30 a pass cannot fetch a missing last close (the provider answers the day in progress).
- The run-error message is kept once per day in memory: a restart may send it once more.
