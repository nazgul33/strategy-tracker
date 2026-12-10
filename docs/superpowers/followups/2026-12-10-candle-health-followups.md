# Candle job health and the split calendar reader (G11b): followups

Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md`.
Plan: `docs/superpowers/plans/2026-12-10-candle-health.md`.
Agent docs: [candle health](../../agentic_dev/shared/candles-health.md), [the candle job](../../agentic_dev/shared/candles-job.md#the-evening-candles-and-the-providers-cut), [the split calendar's refusal](../../agentic_dev/shared/split-calendar-refusal.md), [the split calendar](../../agentic_dev/shared/split-calendar.md), [the split notice](../../agentic_dev/shared/split-notice.md), [splits](../../agentic_dev/shared/splits.md), [the decision messages](../../agentic_dev/shared/split-decisions.md), [the candle web](../../agentic_dev/shared/candles-ui.md), [migrations](../../agentic_dev/shared/migrations.md), [the smoke](../../agentic_dev/testing/e2e-candles-health.md), [the demo seed](../../agentic_dev/testing/tools.md#the-demo-seed).

Issues (the closing list below has the evidence, checked with `gh issue view N --json body` one issue at a time on 2026-12-10): **#191 closes** with this work (the PR's keyword; every item of it is covered, won't fix, fixed by #198, or closed with a note). **#189, #190, #194, #196, #197 and #236 are Refs**: each keeps open items, named in its line. The token cannot comment on or edit issues, so the PR body carries the closing list.

## Deploy notes

- **Migration 0043** adds four columns to `price_bar_tickers`, a small table, and the change is quick. The server, the web app and the Telegram
  package change. `IB_ENGINE_VERSION` stays 5.
- Deploy at any time. The new states fill in from the first candle run after the restart (until then rows read as after any restart).
- **The first split calendar read after the deploy** may send the refusal question, if Nasdaq's list is dropping most of its rows at that moment
  (`docker logs <container> 2>&1 | grep 'read refused'` before deploying shows whether it was). Answer it in Telegram or on the Settings page.
  Until it is answered, or the splits are listed again, nothing from the list is stored and the calendar reads stale (decision 9's Known limits).
  So answer it on the day it comes.
- The split notice's IB line gains how to answer (decision 24). No stored data changes.
- `hold`'s hand-written statement changes: after the deploy, a held ticker (if any) is the first real run of it on `mariadb:11.4`. The log's
  `[price-bars] terms changed, ticker held` line with no SQL error is the check.
- The Korean of the new texts goes to the owner's review (#224).

## Where the build departs from the design

The thirteen points of the plan's "Where the spec is wrong or silent" (its fourteenth, the closing list, is the last section below):

1. **The demo seed's count is 223, not 207** (decision 21): the kit helpers the two new runs use (`createRun`, `playDay`, each with a job check) add 16 checks beside the spec's 12. Two existing aggregate checks changed (the runs list holds 9 runs, was 7; the dashboard 8 active IB runs, was 6). The count is pinned in [the demo seed's doc](../../agentic_dev/testing/tools.md#the-demo-seed).
2. **Story I runs the 04:30 job itself with the seed's clock** (`runIbMorning({ ...st.k.deps(today), now: () => st.k.now() }, { kind: 'early' })`): `openStory`'s job deps have no `now`, and without it the sent row is stamped with the real clock and no candle of the seed's day can follow it.
3. **"The stories that move: none expected" was wrong: nine smoke assertions moved**, in six files: the look-back (196.6) five, the restore's `asked_at` (196.11) one, the release line (decision 6) one, the stored outcome (decision 1) two. Each is listed in its task's report (`.superpowers/sdd/2026-12-10-candle-health/`, not committed). The count did not move until steps 17 and 18 were added.
4. **`barState` and `barWhy` keep their signatures** (the spec said `barWhy`'s input becomes the row, which would have moved 33 calls of `apps/server/test/price-bars-state.test.ts`): the row gains an optional `failStreak`, the route passes `row.lastOutcome` and the notice passes the outcome the run has just stored, so the two cannot differ.
5. **`MASS_MISS_FROM` moved** to `apps/server/src/domain/split-calendar-refusal.ts` (`judgeRead` needs it) and is re-exported from `apps/server/src/pipeline/split-calendar.ts`.
6. **The question's examples are a seventh `tickerList` caller** (label `split-calendar refusal`, tracked tickers first): the candle job's doc says "six callers and the question's examples".
7. **An announced `alone` split** (decision 24 path 2): the spec's `announced(...)` is true of every recent reported member, which would announce every recent alone split. An `alone` member is announced when `starts === null || starts.some((s) => day >= s)`, so only a split an IB run assumes is.
8. **The Accept reply's count** is the number of listed upcoming keys (stored, `missed` 0) the applied read lacked, each of which gained a miss, not the held keys' `missing` (the two can differ).
9. **`scripts/e2e.ts` is 306 lines** (one import, one call: `checkCandleHealth` calls `checkSplitCalendarRefusal` at its end). Splitting the runner is out of scope.
10. **The candle kit's fake provider reaches 2027-11-16**: `DAYS` of `scripts/e2e-price-bars-kit.ts` grew from 200 to 210 (the new stories run in November 2027); no earlier value moved.
11. **The kit's "restarted server" router stays** (`restartedStatus`, a fresh `priceBarsRouter(http)`): it is now the proof that the stored outcome survives; its two ZZZX assertions changed.
12. **The smoke's two sections are in a new topic**, `docs/agentic_dev/testing/e2e-candles-health.md` (`e2e-candles.md` would have passed its cap).
13. **`refusal` is optional in the web's `isBoard` guard** (absent reads as null), so the existing board fixtures stay valid.

The pre-flight rulings the build applied (`.superpowers/sdd/2026-12-10-candle-health/preflight.md`; not committed):

- **F1** the price-bar types moved unchanged into `apps/server/src/domain/repo-types-price-bars.ts` (re-exported from `apps/server/src/domain/repo-types.ts`, which was at 295 lines).
- **F3** `recordOutcome` is called only while the run is still current, so a run taken over records nothing and a streak is not counted twice (decision 1).
- **F4** the seventh `tickerList` caller is written into the candle job's doc.
- **F5** the refusal question goes through `broadcastNotice`'s text object form (`{ record, send, extra }`), so the keyboard reaches `send`; the `NoticeLog.extra` would have dropped the buttons.
- **F6** (superseded by F-C below) a refusal that replaces a state sent `calendar-refusal-ended` once before the new question (`ReadJudgement`'s `refuse` variant gained `ended`).
- **F7, F9** two assertions were authorised: the GET body of `apps/server/test/http-split-calendar.test.ts` gains `refusal: null`; the Korean `no-candles` label of `apps/web/src/components/PriceBarsStatus.test.tsx` changed with its text.
- **F8** the doc split of `docs/agentic_dev/shared/split-calendar.md` (below).
- **F11** the banner's placeholders: `{examples}` is `TICKER YYYY-MM-DD` joined by `, ` with no "and N more"; `{date}` is `nyDate` of `refusal.since` (`refusal.answeredAt` for the kept line).
- **F12** the smoke's refusal story has 13 upcoming rows (CHLT and RFZA to RFZL), where the spec lists 14 names.
- **F13, F14** the made-up token is 12 lower-case hex characters (`000000000000`); step 18 wraps `send` to read the keyboard.
- **F15** story I of the demo seed sets its send instant from the real New York offset of its day, so the summer run (`--at 2027-06-08T10:00:00-04:00`) holds as well; the kit's UTC-5 `clock` is untouched.
- **P1** the merge adds no issue comment (the token cannot): the PR body carries the closing list.
- **P2** 191.7 is built: `nyDateTime` in `apps/web/src/format.ts` reads a date-time string with no zone designator as UTC (every caller passes a server instant), with one test under a non-UTC zone. With it #191 has no open item and closes.

The controller's rulings and the build's calls while the plan ran (`.superpowers/sdd/2026-12-10-candle-health/progress.md` is the record):

- **R7a** a new catalog key, `split-recorded-head-plain`, is the head of an announced `alone` split whose record refreshed nothing: "{ticker}: the provider reports a {num}-for-{den} split on {date}. No stored price is dated before it, so none changed." The spec's Texts table had none, and the existing head says the stored prices were refreshed. **R7c** its test `packages/telegram/test/splits.test.ts` ("refreshed absent or true renders as today; false uses the plain head of a replacing record") changed its last line from the old head to the new one (plus a Korean assertion).
- **R8a** the Korean `settings.decisions.contextLaggingRestarted` is reworded: "{date}자 {ratio} 기록이 있는데, 이 종목의 캔들은 그보다 앞선 {restarted}에 다시 시작되었습니다. 그때 가져온 캔들은 두 번 조정되었을 수 있습니다." The spec's text rendered "분할(1대 10 분할)이" because the ratio words already end in "분할".
- **R8b** the refusal banner also shows "applied at the next read" for a stored answer `accept` (an acceptance whose read failed), so a reload does not show the bare question.
- **The doc splits:** `docs/agentic_dev/shared/candles-health.md` (from `candles-job.md`, as the spec says), `docs/agentic_dev/shared/split-calendar-refusal.md` (from `split-calendar.md`, which Task 4 would have taken over its cap) and `docs/agentic_dev/shared/split-notice.md` (from `splits.md`, 211 bytes from its cap after Task 7). The spec did not plan the third; Task 4 made the second earlier than planned.
- **Task 9:** step 17 makes `simTickers` answer `[]` (SIMC of the simulator story was still inside its 60 days), as IBSC does.
- **Task 3:** the brief's test "no chat keeps the stamp" was wrong (no chat records a web-only copy, so a release is told and cleared); it is two tests. A failing notification insert still sends the Telegram message, so the next day names the release again (a Known limit).
- **Task 4:** the "notice after a failed read" test makes the insert throw (a throwing send still records); a refused read calls the notice after the failed read, as Task 5 keeps.
- **Task 5:** `(held: Z)` in the log line is the held keys the read lacked; the question is asked only while `askedAt` and the answer are null; a stored refusal needs a valid `since`; `inQueue` races the previous call against a timer (a depth-two hang was found and fixed at review).
- **Task 6:** `split-calendar-refusal.ts` and `split-calendar.ts` import each other (use inside function bodies only; loads in either order, checked); `answerRefusal` calls `readCalendar(deps, true)` inside its own queue slot (calling `runSplitCalendar` there would deadlock).
- **Task 11:** the Known-limits lines G11b added in `docs/agentic_dev/shared/candles-health.md`, `docs/agentic_dev/shared/split-calendar-refusal.md` and `docs/agentic_dev/shared/splits.md` link this file; `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` names the refusal's new file; decision 8's note and query are in the candle job's doc.
- **F-A** (the final review): a Telegram press made before `dayDeps` exists waits for it (`lateAnswer` in `apps/server/src/wire/split-calendar-actions.ts`, resolved by `main`) instead of being answered `stale` ("read as usual again") with its buttons already removed.
- **F-B** (the final review): a throw from `answerRefusal` is answered in the pressing chat with the new text `calendar-refusal-failed` ("Your answer could not be saved. Answer on the Settings page."; ko "답을 저장하지 못했습니다. 설정 페이지에서 답하세요."), beside the existing log line; a failing reply is logged `[split-calendar] the failure reply failed:`.
- **F-C** (the final review): a read that ends an old refusal and refuses again sends the new question only, with no `calendar-refusal-ended` (the ended text says no answer is needed). `ReadJudgement`'s `refuse` variant lost the `ended` field F6 gave it (no caller needs it); `tellEnded` is private to `apps/server/src/pipeline/split-calendar-refusal.ts` and tells only an applied read's end.

The README passages that went stale are listed below (the build never edits `README.md`).

## Known limits

The spec's decision 9 for a refused read (each also a line in [the refusal's doc](../../agentic_dev/shared/split-calendar-refusal.md#known-limits)):

- **New splits on a refused list are not learned** until the owner answers or the list recovers: no advance notice, no IB block on their day. A real split is still caught by the provider's report (the recorder, then decision 24's notice) and by IB's price-jump hold on the morning.
- **The calendar reads stale**: no read time is stored, so after two days the board shows its stale note, the "not on the split calendar" line is silent, and each IB start-up pass in its window makes one extra read.
- **Each read asks further back** (14 days before the last complete read, at most 180): the answer grows by a day each day, still one request.
- **A held split that is truly postponed** (listed again on another day) keeps the refusal until the owner accepts. While such a refusal lasts, an IB run on that ticker stays blocked from the split's day on, unless the provider records the split or the owner answers or dismisses it on the run.
- **After 166 days or more of refusal** a held key can fall before the 180-day reach and never be listed again; only Accept ends it. While such a refusal lasts, an IB run on that ticker stays blocked from the split's day on, unless the provider records the split or the owner answers or dismisses it on the run.
- **An Accept press waits for the queue and then for a fresh fetch**, and grammY handles updates one at a time, so other Telegram updates wait meanwhile (up to 30 minutes behind a hung read).
- **If removing the state fails after an applied Accept**, the next read applies the acceptance again: the missing splits gain a second miss (turning gone a read early) and `calendar-refusal-applied` is sent again.

What the spec's decisions add:

- **The question is not repeated** while a state lasts (decision 10): the daily line and the Settings page are the reminders, and there is no daily line on weekends.
- **A ticker that starts failing, or is released, after the day's candle message** is named the next day (decisions 2 and 6).
- **A hold that never got told** can be told as "recovered" (decision 6).
- **196.5**: a quiet fortnight (no row from the asked day on) counts as an unreadable read: one stale line after two quiet days. A server that ignores `date` would turn every read "fresh and empty", which is what the rule guards against.
- **196.7**: an entry more than 14 days past cannot gain a miss and never turns gone.
- **196.10's day-passed entry**: the advance notice runs after every read, but an entry whose day passed before any notice reached a chat is never told (the run's block or the decision board shows it).
- **The split notice's failed broadcast is not retried** (decision 24): an active run's next orders message carries the split with its button, a paused run's comes at its resume; #252 asks for a retry.

What the build added:

- **The run-list fallback** serves every stored `run` row while a list fails, so a closed run's ticker is fetched and reads `collected` until the removal check deletes its row ([candle health](../../agentic_dev/shared/candles-health.md#known-limits)).
- **Every notification insert failing while the send succeeds** repeats the day's candle message each 30-minute run, the release line included (the long-standing `barNoticeDay` rule).
- **The recorder's `alone` path counts only IB runs with a cycle** while the notice counts a run with no cycle as assuming: an `alone` split on a ticker whose only IB run has no cycle yet is not announced ([splits](../../agentic_dev/shared/splits.md#known-limits)).

## Left open

- **MR and VR split pause (the next group, the owner's decision 4).** Mean reversion and Value Rebalancing have no split handling: a run of theirs on a ticker with a held or listed split is not paused. The next group designs it: pause on the split's day, confirm or adjust, resume.
- **#252**: a failed split notice send is not retried (the Known limit above).
- **G11c** (not touched here): 189.2 to 189.9, 196.8, 196.9, 196.15, 196.16 and the 1.4x line. [Built: see [the G11c followups](2026-12-10-collector-guards-followups.md).]
- **197.x left**: the run lists read twice per advance notice; `calendar-no-run` overlapping `split-recorded-none` (G12's wording review); `checkLog` validating only the shape; the Settings page keeping the old board under a failed re-read's error; no test of `loadSplitBoard` on the real repositories; the smoke's other gaps (a `ratios-differ` item, a `lagging` explanation, an unreadable ratio, an entry back from gone, a split near a weekend or holiday, `bars-behind`); the 07:00 pass's one-retry guard has no test through the job.
- **Won't fix (the owner's decision 2)**, reasons as in the G11a followups ([the won't-fix list](2026-12-09-ib-safe-candles-followups.md#wont-fix-the-owners-decision-3)): 196.1, 196.2, 196.12, 196.13, 191.6, 191.9 to 191.12 (and 201.11, 201.12, 201.15, closed in G11a). **Fixed by #198**: 191.13.
- **#224**: the Korean of the new texts goes to the owner's review. Keys: Telegram `bars-no-candles` (changed), `bars-failing`, `bars-released`, `bars-calendar-refused`, `bars-calendar-kept`, `calendar-refusal-question`, `calendar-refusal-more`, `calendar-refusal-accept`, `calendar-refusal-keep`, `calendar-refusal-accepted`, `calendar-refusal-accepted-later`, `calendar-refusal-applied`, `calendar-refusal-kept`, `calendar-refusal-stale`, `calendar-refusal-stale-none`, `calendar-refusal-stale-newer`, `calendar-refusal-ended`, `calendar-refusal-failed`, `split-recorded-ib` (changed), `split-recorded-runs-unknown`, `split-recorded-head-plain`; web `settings.bars.state.no-candles` (changed), `settings.bars.state.failing`, `settings.splits.refusal`, `settings.splits.refusalKept`, `settings.splits.refusalAccept`, `settings.splits.refusalKeep`, `settings.splits.refusalStale`, `settings.splits.refusalLater`, `settings.decisions.contextLaggingRestarted` (reworded, R8a).
- **Marked in the older followups** ("changed by G11b", each with a link here): the lines of `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md` on the winter evening candles (191.8), the reason after a restart, "Nothing fetched", a failing run list, a ticker failing all day, the table that does not reload, the "recovered" and "last run failed" deferrals and `nyDateTime`; and of `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` the mass-miss refusal, the restored entry's `asked_at`, the partial format change, the notice after a successful read only, the decision messages' guard, `ratiosDifferTold`, `holdContext`, the restart route, the hole after an outage, `DailyAnswer.bars` and the "recovered" deferral.

## For the owner: checks by eye

No build depends on the answers. The old checklists were written for the first day of production; each point below says where the answer is today (tick it when production already shows it).

**#190** (the candle collector's first look):

| # | Point | Where to look |
| --- | --- | --- |
| 1 | After a restart the table starts empty with its note; nothing runs until the next :03 or :33 | Settings, the candle table, right after a restart. A row's reason and state now survive a restart (they are stored), so look for the reason line on a ticker that failed before the restart |
| 2 | The 04:33 log line has the right counts | `docker logs <container> 2>&1 \| grep 'price bars:'`: `price bars: N tickers, N stored, 0 held, 0 failed, 0 backfilled`; N is the runs' tickers plus the list |
| 3 | After 04:33 every ticker is "Filling in history" with about 130 to 160 30-minute candles, Newest 04:00 of today in New York time | Settings, the candle table. A row "Nothing fetched yet" is a wrong symbol or the provider refusing (the label no longer blames a typo; the row's reason says which), and "Fetches failing" is four runs in a row |
| 4 | The 04:30 order message came at its usual time | The Telegram chat, or the IB run's day log |
| 5 | After 08:03 two tickers a run turn "Up to date" with about 1,850 and 12,000 candles | Settings, the candle table; `grep 'price bars:'` for the backfilled count |
| 6 | Any "Stopped" row: read its line | Settings, the candle table; the log's `[price-bars] terms changed, ticker held` |
| 7 | A closed run's ticker reads "No longer collected" at the next page load | Settings, the candle table |
| 8 | After 20:03 a winter day has 32 rows per ticker; whether the 04:33 `5d` answer still serves yesterday's 19:00 and 19:30 | Decision 8's query (below), or one `5d` request by hand at 04:33 New York |
| 9 | The second morning: no message, every collected row "Up to date", `held` 0 in every log line | `docker logs <container> 2>&1 \| grep 'price bars:' \| grep -v ' 0 held'` answers nothing; Settings |

Decision 8's query (191.8, closed with a note; a winter day collected live has 32 candles, 30 means its 19:00 and 19:30 were lost):

```sql
SELECT trade_date, COUNT(*) AS candles FROM price_bars
WHERE bar_size = '30m' AND ticker = '<T>' AND trade_date >= '2026-11-02'
GROUP BY trade_date ORDER BY trade_date;
```

**#194** (the split calendar's first look):

- The first reads: `docker logs <container> 2>&1 | grep '\[split-calendar\]'`: no `read failed`; a `read refused` line now means the owner was asked (answer it, see the deploy notes).
- Settings, "Split calendar": entries of the tracked tickers, "Last read ... (New York)", "Needs your decision" empty or sensible; the stale line and, while a refusal lasts, the refusal banner with "Accept the new list" and "Keep refusing".
- The first messages: one advance message per upcoming entry of a tracked ticker; a "not seen" item for a split of the last 180 days that was never reported; the daily candle message says "has not been read yet" only until the first read.
- A ticker that was already stopped at the deploy: told once as a decision.
- In a browser, "Needs your decision" (each kind's text, "Start again" and its dialog, "Keep watching", "Dismiss", "OK", every button off while a request runs), the calendar's states ("Dismiss", "Take back"), the candle table's stopped rows with no button.
- The demo seed now carries the blocked IB run, so the browser look is possible: `bun scripts/demo-seed.ts` (what it builds and how to serve it: [the demo seed](../../agentic_dev/testing/tools.md#the-demo-seed)). Look at `DEMOH` (blocked by a listed split: the banner, "Enter the split" filled in, "Fix shares and price", "The calendar is wrong: dismiss", then "Resend"), `DEMOI` (an early take-profit seen by a pre-market candle), `DEMOX` (held, "Stopped: needs your decision"), `DEMOY` (fetches failing) and the refusal banner (12 held keys, five examples, both buttons).
- The first real split morning of a ticker under Infinite Buying: whether the split was on the list ahead of its day (forward ETF splits were seen only after); the 04:30 to 07:00 passes, the 07:00 message and whether the orders went out by themselves.
- Operational: do not restart the server between 04:15 and 07:05 New York on a morning a run is blocked.
- The Korean of every new text (#224, the keys above).

## README passages for the owner

`README.md` is the owner's document and was not edited. These places are stale or incomplete after G11b:

- **The daily candle message paragraph** ("message to the allowed chats and lists it under System notices ... It has a line for each kind that applies"): it lacks the `bars-failing` line ("Fetching price candles keeps failing for X (four runs or more in a row). ..."), quotes the old no-candles line ("No price candles could be fetched for X. Check the symbol on the Settings page; ...", now "No price candles have been fetched yet for X. The Settings page shows why; ...") and lacks the `bars-released` line ("Price candles are stored again for X: the provider's prices agree with the stored candles.", once, for a ticker whose stop ended).

  Proposed new text for the owner (the paragraph's list, from "It has a line for each kind that applies"):

  > message to the allowed chats and lists it under System notices (a ticker that is still *Filling in
  > history* does not count). It has a line for each kind that applies, in this order: "Price candles are
  > behind for X: nothing new was stored for the last trading day. The app tries again every 30 minutes;
  > the Settings page shows each ticker's state."; "Fetching price candles keeps failing for X (four runs
  > or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings
  > page shows why."; "Price candles for X are not being stored: the
  > provider's prices changed and neither a reported split nor the split calendar explains it. Decide on
  > the Settings page ("Needs your decision")." (for a stop nothing explains); "Price candles for X wait
  > for a split to be recorded or for the provider's candles to follow it. Nothing to do." (for a stop
  > that is explained); "No price candles have been fetched yet for X. The Settings page shows why; the
  > app tries again every 30 minutes."; "Waiting for your decision on the Settings page ("Needs your
  > decision"): X (calendar), Y (calendar)." (the tickers of the open calendar items); "Price candles are
  > stored again for X: the provider's prices agree with the stored candles." (once, for a ticker whose
  > stop ended); "The split calendar could not be read since 2026-12-02." (or "The split calendar has not
  > been read yet."). A ticker that is *Stopped* is named every day while it lasts, and so is an open
  > decision.
- **The split calendar paragraph** (about line 659): it says each read asks "14 days back (180 ... the first time)"; each read now asks back to the last read (decision 17).
- **The "Split calendar" intro**, the sentence "A read that cannot be understood ... So does an answer that lacks more than half of ten or more upcoming entries ... (the log says "read refused" ...)": a refused read now also stores a state, sends a question with Accept and Keep buttons and ends only when the missing splits are listed again or you accept; the log line's text changed too.
- **"Price candles", "The daily message"** (starts "Once a trading day, after the first run that finds a ticker ..."): it does not mention the two refusal lines ("The split calendar is refused since ..." and "... as you chose ..."), which replace the "could not be read since" line while a refusal lasts, and a refusal is now itself a reason to send the message.
- **The "Split calendar" job-table row** (04:15, 12:15, 20:15): "The advance message and the decision messages are the only messages" now also has the refusal question and its ended and applied messages (an ended message only when the read is then applied; a read that refuses again sends the new question alone).
- **About line 552** ("... it does not reload by itself otherwise", the candle table): it now also reloads when the window gains focus (at most once per 30 seconds).
- **About line 611** (*Nothing fetched: check the symbol*): the state now reads "Nothing fetched yet" (ko "아직 가져온 캔들 없음") and there is a new state "Fetches failing" after four runs in a row.
- **About lines 634 and 666** (the split calendar's "read refused"): the Settings page now shows the refusal with "Accept the new list" and "Keep refusing" buttons.

## Measured

Baseline at 17cd9ca (the plan's "Measured", a throw-away prototype in a worktree, scratch databases only; `st_test.__drizzle_migrations` before and after: 43 rows, md5 of the hashes `e6e3170d62d002590372d47fce671e7e`) and the head of this group (c91b7a9, the final counts of the build):

| Run | Baseline (17cd9ca) | G11b (c91b7a9) |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` (with the agent docs checker) | 8781 pass, 441 skip, 0 fail | 8919 pass, 453 skip, 0 fail |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 9163 pass | 9311 pass |
| Smoke (`scripts/e2e.ts`) | 1620 | 1662 (+42: steps 17 and 18; Tasks 1 to 7 left 1620 unchanged) |
| Demo seed (`--at 2026-12-08T10:00:00-05:00` and `--at 2027-06-08T10:00:00-04:00`) | 195 checks | 223 checks, both |

After the final review's fixes (the wave after 13cca91; the tests it added are the `lateAnswer` wait and the failure reply of the Telegram press):

| Run | After the final review's fixes |
| --- | --- |
| `bun run typecheck` | clean |
| `bun test` | 8921 pass, 453 skip, 0 fail |
| DB suite | 9313 pass, 0 fail |
| Smoke (`scripts/e2e.ts`) | 1662 (unchanged) |
| Demo seed (`--at 2026-12-08T10:00:00-05:00`, scratch database dropped after) | 223 checks |

What the prototype showed (the plan's "Measured"):

1. Migration 0043 generates cleanly with no hand edit: four `ALTER TABLE ... ADD` statements (`last_outcome` varchar(16), `last_outcome_at` timestamp, `fail_streak` int default 0 not null, `released_at` timestamp), pinned whole in `apps/server/test/migration-sql-price-bar-health.test.ts`.
2. The refusal works end to end on the fakes: 13 stored, a read lacking 8 and adding one is refused with nothing stored; one question with `sc:a:<token>`, tracked ticker first; the same answer again sends no question and keeps the token; Accept runs one more fetch, stores the new row, gives the 8 one miss and empties the state; the next read of the same list turns the 8 gone with no question. `expectedSplitOf` keeps blocking a run on a held key's ticker weeks after the key's day.
3. Forty existing unit and DB tests moved, all explained (24 by the `split-recorded-ib` hint and the runs-unknown line, 7 by the `bars-no-candles` wording and the catalogs' key lists, 3 mass-miss tests, 3 by the route's `last` parameter going, 1 `ratiosDifferTold`, 1 back-from-gone `askedAt`, 2 status-row `toEqual`s that gain the four fields); `barState`'s 33 calls did not move (departure 4).
4. Nine smoke assertions moved (departure 3); with them changed the smoke passed 1620 of 1620.
5. The demo seed's 223 (departure 1) and the 04:30 job story I needs.
6. The agent docs checker passed with the prototype's code (the `tickerList` re-export keeps the symbol in `apps/server/src/pipeline/price-bars.ts`).

Doc sizes at the end (`wc -c`; caps 25,600 for a topic, 8,192 for an index): `docs/agentic_dev/shared/split-calendar.md` 25,511 (the tightest), `docs/agentic_dev/shared/split-decisions.md` 25,052, `docs/agentic_dev/shared/capture-and-bot.md` 22,963, `docs/agentic_dev/strategies/ib/split-expected.md` 21,197, `docs/agentic_dev/shared/candles-job.md` 20,251, `docs/agentic_dev/shared/candles-store.md` 20,284, `docs/agentic_dev/testing/e2e-candles.md` 19,055, `docs/agentic_dev/shared/splits.md` 18,274, `docs/agentic_dev/shared/migrations.md` 17,405, `docs/agentic_dev/shared/split-calendar-refusal.md` 15,703, `docs/agentic_dev/shared/candles-ui.md` 14,352, `docs/agentic_dev/shared/candles-health.md` 13,461, `docs/agentic_dev/testing/tools.md` 9,387, `docs/agentic_dev/shared/split-notice.md` 8,327, `docs/agentic_dev/testing/README.md` 7,318, `docs/agentic_dev/shared/README.md` 5,566, `AGENTS.md` 15,409 (not changed).

## The PR's closing list, with evidence

Every issue was read with `gh issue view N --json body` one at a time on 2026-12-10 (the token cannot comment on or edit issues). The issues number their items by position in the triage's numbering; the PR body carries these lines.

- **Closes #191**: covered 191.1 (`failing`, decision 2), 191.2 (a failing run list keeps the stored run tickers, decision 3), 191.3 (the stored outcome, migration 0043, decision 1), 191.5 (neutral wording, decision 5), 191.7 (`nyDateTime` reads a zone-less string as UTC), the table reload (the focus reload, decision 7), 191.8 (closed with a note and the measuring query, decision 8); won't fix 191.6, 191.9 to 191.12; fixed 191.13 (#198).
- **Refs #189**: covered 189.c (the "recovered" line when a held ticker is released: `bars-released`, decision 6). Open: every G11c guard item (189.2 to 189.9), `store`'s deadlock retry test, the REPEATABLE READ reliance.
- **Refs #190**: an owner's checklist (the section above); open until he ticks it.
- **Refs #194**: covered the demo seed's blocked run and the seed's other states (194.5 to 194.9: `DEMOH`, `DEMOI`, `DEMOX`, `DEMOY`, the refusal). Open: the real-list and browser checks (the owner's checklist), the Korean texts (#224).
- **Refs #196**: covered 196.3 (`1 : 1,000`), 196.4 (a mostly unreadable answer is incomplete), 196.6 (a read asks back to the last complete read), 196.10 in part (the advance notice runs after every read), 196.11 (`asked_at` cleared on restore and back from gone), 196.14 (the "recovered" message and the Settings reload), the mass-miss latch (the refusal: state, question, two buttons, Accept applies a fresh read in full). Known limits: 196.5, 196.7, 196.10's day-passed entry. Won't fix: 196.1, 196.2, 196.12, 196.13. Open (G11c): 196.8, 196.9, 196.15, 196.16 and the 1.4 line.
- **Refs #197**: covered 197.1 (the decisions guard's takeover after 30 minutes), 197.2 (`ratiosDifferTold` strict), 197.3 (`holdContext` names the "Start again"), the restart route's one-row read, `DailyAnswer.bars` removed, `calendarStale` counts a future time as stale, the hand-written `hold` statement kept (checked at the deploy: the first run on `mariadb:11.4`), the smoke's mass-miss refusal (step 18). Open: the run lists read twice, the overlapping texts (`calendar-no-run`, `split-recorded-none`), `checkLog`, the old board under a failed re-read, the `loadSplitBoard` test on the real repositories, the other smoke gaps, the 07:00 retry test.
- **Refs #236**: covered the `tickerList` label bullet (the sweep's run, owner and sim list failures are logged under their caller's label: `${label}: run list failed:`, `owner list failed:`, `sim list failed:`). Open: every other bullet (the split notice's runs-unknown line is new, but the "Also recorded N older splits" line is still lost with the runs).
