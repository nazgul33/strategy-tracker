# Shared: The split calendar's refusal and the owner's answer
Scope: the job's refusal of an answer that lacks most of the listed entries: the stored state, the judgement of a read, the question, the queue the reads run in, the daily lines and the known limits.
Read with: [Split calendar](split-calendar.md#the-calendar-job), [Candle health](candles-health.md#the-daily-candle-notice).
Main code: `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/domain/split-calendar-refusal.ts`, `apps/server/src/pipeline/split-calendar-refusal.ts`

## A read that lacks most of the listed entries is refused
Before it applies an answer, the job counts the stored rows of the source dated from New York's today on that the last answers listed (`missed` 0, `listedKeys`). When they number ten or more (`MASS_MISS_FROM`) and the answer lacks more than half of them, the read is refused: a list that dropped most of its rows at once failed, it did not postpone them. A refused read stores nothing (no entry, no miss, no read time); it stores the state below and asks the owner. Fewer than ten such rows are read as they are, so a quiet calendar that really drops every row still counts its misses. The result is `refused`, and one line is logged: `[split-calendar] read refused: the answer lacks X of the Y upcoming entries the last answers listed (held: Z); nothing applied, waiting for the owner` (X, Y: the lacking and the listed upcoming rows of this read; Z: the held keys this read lacked). The advance notice and the decision messages run after it as after any read; `sendForGone` does not.
- Code: `apps/server/src/pipeline/split-calendar.ts` (`readCalendar`, `MASS_MISS_FROM`, `SplitCalendarResult`), `apps/server/src/domain/split-calendar-refusal.ts` (`MASS_MISS_FROM`), `apps/server/src/db/repos-split-calendar.ts` (`listedKeys`)
- Tests: `apps/server/test/split-calendar-mass-miss.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 9)

## The state
One refusal at most, in the settings key `splitCalendarRefusal` (`SPLIT_CALENDAR_REFUSAL`), a JSON text; no migration. `RefusalState`: `token` (12 lower-case hex characters, `newToken`), `since` (the ISO instant of the first refused read), `keys` (`TICKER|YYYY-MM-DD` the first refused read lacked, the held keys, sorted, never shortened by date), `listed` (the listed upcoming count of that read), `missing` (the held keys the newest refused read lacked), `askedAt` (the question's broadcast recorded a copy, else null), `answer` (null, `keep` or `accept`) and `answeredAt`. `readRefusal(settings)` answers null for no key, for `''` (a removed state is written as `''`: nothing deletes a settings row) and for a text that does not parse or lacks its token, its start time or its keys; such a text is logged once per distinct text per process (`[split-calendar] the refusal state cannot be read; taken as none:`) and the next mass miss opens a new state. Every state write happens inside [the queue](#one-read-at-a-time). `GET /api/settings` lists named keys only, so the state never leaks there.
- Code: `apps/server/src/domain/split-calendar-refusal.ts` (`SPLIT_CALENDAR_REFUSAL`, `RefusalState`, `readRefusal`), `apps/server/src/pipeline/split-calendar-refusal.ts` (`newToken`)
- Tests: `apps/server/test/split-calendar-refusal-state.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 13)

## How a read is judged
`judgeRead` is pure (the state, the listed upcoming keys, the answer's keys, the clock and the token maker come in) and takes the first step that holds:
1. The state's answer is `accept`: the read skips the check and is applied in full (`applyAnswer`: every missing split gains one miss), its read time is stored and the state is removed; `applied` sends one `calendar-refusal-applied` unless the read was a press (`pressed`, the press has its reply). A missed split has `missed` 1, which `listedKeys` no longer lists, so the same splits never form the same question again.
2. A state holds a key the answer lacks, whatever its date: refused, with the same token, `missing` refreshed and no new question.
3. A state whose every key is in the answer ended: it is removed and `calendar-refusal-ended` ({date}: New York's day of `since`) is sent once, then the read goes on as step 4. When step 4 refuses, the new state replaces the old one (a new token; the old buttons answer stale) and its question follows the ended message.
4. No state: ten or more listed upcoming keys and more than half lacking: refused, with a new state of the lacking keys. Otherwise applied.

A held entry keeps `missed` 0, so it stays open and an IB run on its ticker stays blocked from its day on ([a blocked run](../strategies/ib/split-expected.md#when-a-run-is-blocked-by-an-expected-split)) until the provider records the split, the owner answers it, or an accepted read turns it gone.
- Code: `apps/server/src/domain/split-calendar-refusal.ts` (`judgeRead`, `ReadJudgement`), `apps/server/src/pipeline/split-calendar.ts` (`readCalendar`), `apps/server/src/pipeline/split-calendar-refusal.ts` (`applied`, `tellEnded`)
- Tests: `apps/server/test/split-calendar-mass-miss.test.ts`, `apps/server/test/split-calendar-refusal-state.test.ts`, `apps/server/test/split-calendar-refusal-ib.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 9, 12)

## The question
When a state opens (and again while `askedAt` is null and the owner has not answered), `refused` stores the state and sends `calendar-refusal-question` through `broadcastNotice` (kind `split-calendar-refusal`; the keyboard goes as the text object's `extra`, so it reaches `send` as the third argument). `{missing}` and `{listed}` are the state's; `{examples}` is `examplesFrom(keys, tracked)`: five `TICKER YYYY-MM-DD`, the tracked tickers first (`tickerList` with the label `split-calendar refusal`, [the list](candles-job.md#tickerlist-and-its-six-callers-and-the-questions-examples)), then by day, then ticker, followed by `calendar-refusal-more` ({n} = the keys not shown) when there are more. The keyboard (`buildSplitCalendarRefusalKeyboard`) is one row: `calendar-refusal-accept` `sc:a:<token>` and `calendar-refusal-keep` `sc:k:<token>`. `askedAt` is stored only when a copy was recorded, so a question that reached nobody is sent again by the next refused read; it is not repeated otherwise, and a restart never repeats it. A state that cannot be stored sends nothing. The keys of the texts: `calendar-refusal-question`, `-more`, `-accept`, `-keep`, `-accepted`, `-accepted-later`, `-applied`, `-kept`, `-stale` with `-stale-none` and `-stale-newer`, `-ended` (en and ko in `packages/telegram/src/i18n-split-calendar.ts`).
- Code: `apps/server/src/pipeline/split-calendar-refusal.ts` (`refused`), `apps/server/src/domain/split-calendar-refusal.ts` (`examplesFrom`), `packages/telegram/src/bot.ts` (`buildSplitCalendarRefusalKeyboard`), `packages/telegram/src/i18n-split-calendar.ts` (`SPLIT_CALENDAR_CATALOG`)
- Tests: `apps/server/test/split-calendar-refusal.test.ts`, `packages/telegram/test/bot-refusal-keyboard.test.ts`, `packages/telegram/test/i18n-split-calendar.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 10, 11)

## The daily lines
While a state exists, `notifyPriceBars` ([the daily notice](candles-health.md#the-daily-candle-notice)) reads it from `deps.splitCalendar.settings`: a state is a reason to send, and its line replaces the stale and never-read lines: `bars-calendar-kept` when the answer is `keep`, else `bars-calendar-refused` (also for an acceptance not yet applied), with {date} = New York's day of `since`, {missing} and {listed}.
- Code: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`), `packages/telegram/src/i18n-price-bars.ts` (`PRICE_BARS_CATALOG`)
- Tests: `apps/server/test/price-bars-notice-refusal.test.ts`, `packages/telegram/test/i18n-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 12)

## One read at a time
Every read runs through `inQueue`, one per process, so that no two writes of the state or of an answer interleave: a call starts when the one before it has finished. A call that finds the one before started more than 30 minutes ago (`STUCK_AFTER_MS`) and unfinished (a call behind one that has not started yet waits for that one to start, then times it the same way, so a hung call frees every call queued behind it) logs `[split-calendar] a read from <ISO time> never finished; not waiting for it` and runs now. Each call ends its own slot only, so a stuck call that finishes late never frees a newer one. `runSplitCalendar` is `inQueue` over `readCalendar(deps, false)`; `readCalendar` is the one unqueued read (`{ result, lacked }`, `lacked` the listed upcoming entries an applied answer lacked).
- Code: `apps/server/src/pipeline/split-calendar.ts` (`inQueue`, `readCalendar`, `runSplitCalendar`)
- Tests: `apps/server/test/split-calendar-queue.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 15)

## Known limits
- New splits on a refused list are not learned until the owner answers or the list recovers: no advance notice, no IB block on their day; the provider's report and IB's price-jump hold still catch a real split.
- The calendar reads stale: no read time is stored, so the board's stale note shows after two days, the "not on the split calendar" line is silent and each IB start-up pass in its window makes one extra read.
- Each read asks further back (14 days before the last complete read, at most 180), so the answer grows by a day each day.
- A held split that is truly postponed (listed again on another day) keeps the refusal until the owner accepts.
- After 166 days or more of refusal a held key can fall before the 180-day reach and never be listed again; only Accept ends it.
- The question is not repeated while a state lasts: after the first, the daily line is the owner's reminder (decision 10).
