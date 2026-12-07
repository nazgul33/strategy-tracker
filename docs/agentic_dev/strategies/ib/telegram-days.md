# IB: Telegram messages of a day with no orders
Scope: the messages the 04:30 job sends for a run whose orders did not go out: the skipped-day messages by reason (`renderIbSkipped`, the waiting message), the retry and held lines appended to them, the final message of a day whose orders never went out (`ib-unsent-final`), and the job's error messages.
Read with: [telegram.md](telegram.md), [morning.md](morning.md), [split-expected.md](split-expected.md).
Main code: `apps/server/src/pipeline/ib-day-skip.ts`, `packages/telegram/src/ib.ts`, `packages/telegram/src/i18n-ib.ts`

## Skipped-day messages
The first pass that finds a run blocked sends one message for the skipped day ([morning.md](morning.md#skipped-days-waits-and-the-replan)), kind `ib-skipped` (`ib-waiting` for the `unsettled` message: the label only names the message in the log line of a failed insert or send), by `renderIbSkipped`, with the retry line (and the held line) whose `until` is `retryUntilOf` of the day; later passes send nothing. The message takes a send turn right after the `skipped` row and is sent after the lock, once the turn comes, so that the orders a trigger sends right after it arrive behind it; the turn is done whatever the text build or the send does ([the turns](../../shared/runs-and-locks.md#send-turns-one-runs-messages-in-row-order)). The head says "No orders yet today ({date})" (Korean "오늘({date}) 주문이 아직 나가지 않았습니다"): the orders may still go out later the same day.

| Reason | Key | Says |
| --- | --- | --- |
| `no-data` | `ib-skipped` | the last close could not be fetched |
| `no-funds` | `ib-skipped-no-funds` | not enough cash to start a new cycle; close this run and start a new one (unchanged: "No orders today", the day counts as a skipped day, no retry and no hold) |
| `split-pending` | `ib-skipped-split-pending` | the provider reports a split, but the price history could not be refreshed; the orders go out by themselves once the split is recorded |
| `unsettled` | `ib-skipped-unsettled` | the cycle looks finished, but assumed days or an assumed split before its end are not settled yet; settle them on the run page to start the next cycle, its orders then go out (the head of the waiting message) |
| `unsettled`, waiting for a close only | `ib-skipped-unsettled-close` | the cycle looks finished, but the close of {day} is not stored yet, so that day cannot be settled now; once its close is stored, settle it on the run page to start the next cycle, its orders then go out. `{day}` is the plan's `waitingClose`, passed as `closeDay` (`waitingNotice`); the retry line and the waiting body follow as for `unsettled`, and no day hold is written |
| `split-expected` | `ib-skipped-split-expected` | below |
| `split-merge` | `ib-skipped-split-merge` | the owner's split of {ownerOn} and the provider's of {providerOn} may be one; decide on the run's page, the orders go out as soon as you do |
| `split-books` | `ib-skipped-split-books` | the assumed split of {effectiveOn} leaves the books below zero; answer fix shares and price, or no split; the orders go out as soon as you do |

`ib-skipped-split-expected`: "{name} ({ticker}): the split calendar lists {ratio} for {date} and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there." `{date}` is the entry's day and `{ratio}` is `ib-expected-ratio` (`N-for-D`) or `ib-expected-ratio-unread` (`a split ("text")`). `renderIbSkipped` throws without the entry, and for `split-merge` and `split-books` without a split block of that kind (`splitBlockLine`). The waiting message (`renderIbWaiting`) is `ib-skipped-unsettled` (or `ib-skipped-unsettled-close`) followed by the assumed splits and days as the orders message words them (the `-waiting` how-lines), with the orders message's buttons (`waitingNotice`).

The Korean of `ib-skipped-split-merge` writes the owner's day as "{ownerOn}자로 직접 입력한", so the particle does not depend on how the date is read (a particle after a placeholder must not depend on its last syllable).
- Code: `packages/telegram/src/ib.ts` (`renderIbSkipped`, `renderIbWaiting`), `packages/telegram/src/i18n-ib.ts` (`IB_CATALOG`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `waitingNotice`)
- Tests: `packages/telegram/test/ib-skipped-close.test.ts`, `apps/server/test/ib-day-waiting-close.test.ts`, `packages/telegram/test/ib-skipped.test.ts`, `packages/telegram/test/ib-split-texts.test.ts` (the pre-market hold and the `split-merge` and `split-books` skipped texts, not the merge notices), `packages/telegram/test/ib-assumed-days.test.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (Texts)

## The retry and held lines
`renderIbSkipped` and `renderIbWaiting` take an optional `until`, the day's cutoff as `HH:MM` (`retryUntilOf`: `15:00`, or `12:00` before a 13:00 close). Without it the message is the head alone. With it every reason but `no-funds` gets `ib-skipped-retry` ("The app keeps trying until {until} New York.") after the head, and the reasons the job holds the day for (`no-data`, `split-pending`, `split-expected`, `split-merge`, `split-books`) get `ib-skipped-held` ("If they never go out today, the day is held: it does not count toward reverse mode.") after that, each separated by one space. `unsettled` gets the retry line only (no hold is written for it), so the first line of the waiting message ends with the retry line. `no-funds` gets neither.
- Code: `packages/telegram/src/ib.ts` (`renderIbSkipped`, `renderIbWaiting`), `packages/telegram/src/i18n-ib.ts` (`IB_CATALOG`), `apps/server/src/domain/ib/session-close.ts` (`retryUntilOf`)
- Tests: `packages/telegram/test/ib-skipped-lines.test.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (Texts)

## The final message
`ib-unsent-final`, by `renderIbUnsentFinal({ name, ticker, date, until, close })`: "{name}  {ticker} — Today's orders ({date}) were not sent, and the app has stopped trying ({until} New York). The day is held: it does not count toward reverse mode. Once the run is unblocked before {close}, "Resend to Telegram" on the run's page still sends them." `{until}` is the cutoff (`15:00`, or `12:00` before a 13:00 close) and `{close}` the day's close (`16:00` or the early close), both `HH:MM`. The Korean avoids a particle after either placeholder.

The `final` pass sends it after serving every run (`unsentAtFinal`, also when the pass answers `idle`), once to each active run that has a day hold dated today and no `morning` or `resend` row today, kind `ib-skipped`. A run sent at any hour (a pass, "Resend") has no hold left and gets none; a run skipped `unsettled` or `no-funds` has no hold and gets none. It is the only sender of this text. A failure is logged (`ib final message failed:`) and never thrown.
- Code: `packages/telegram/src/ib.ts` (`renderIbUnsentFinal`), `packages/telegram/src/i18n-ib.ts` (`IB_CATALOG`), `apps/server/src/pipeline/ib-day-skip.ts` (`unsentAtFinal`)
- Tests: `packages/telegram/test/ib-skipped-lines.test.ts`, `apps/server/test/ib-day-final.test.ts`
- Spec: `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md` (Texts)

## Errors of the 04:30 job
`ib-warn-run-error` ("IB run error — run #{id} ({ticker}) could not be processed this morning. Open the run's page in the web app to check it.", kind `run-error`) when a run's planning throws; `ib-warn-list-error` (kind `ib-list-error`, no run id) when the run list cannot be read. Each goes once a day: `ib-warn-run-error` once per run and day, `ib-warn-list-error` once a day (`noticeOnce` over the repositories object, keys `run-error|{runId}|{today}` and `list-error|{today}`, kept in memory, so a restart tells again); every failure is still logged on every pass.
- Code: `apps/server/src/pipeline/ib-day.ts` (`processRun`, `ibMorningPass`), `apps/server/src/pipeline/ib-morning-state.ts` (`noticeOnce`)
- Tests: `apps/server/test/ib-day-final.test.ts`
