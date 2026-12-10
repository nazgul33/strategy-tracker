# Candle job health and the split calendar reader (G11b) — Design

Owner's decisions, 2026-12-10. This is fix group G11b of the IB issue triage. `main` is at 38ec530, which holds G1 to G10 and G11a. G11 ("candles and calendar") is
built as three groups; this one is sub-groups C ("candle job health and messages") and D ("the split calendar reader") of the recon, plus its
demo-seed task. Items: 191.1, 191.2 (with #236's log label), 191.3, 191.5, 191.8 (#191); 196.14 / 189.c (#196, #189); 196.3, 196.4, 196.5,
196.6, 196.7, 196.10, 196.11 and the mass-miss latch (#196); 197.1, 197.2, 197.3 and the code leftovers 197.4 to 197.9 (#197); and 194.5 to 194.9
(the demo seed, #194). The owner's-eyes checks #190 and #194 go to a checklist in the followups. The recon is `/tmp/opencode/g11-recon.md` (not
committed; its code references are at d1ffd5a). I checked every finding this spec relies on again at 38ec530, and each is restated where it is used.

## Intent and why

The candle job (`runPriceBars`, `apps/server/src/pipeline/price-bars.ts`) and the split calendar job (`runSplitCalendar`,
`apps/server/src/pipeline/split-calendar.ts`) have run since early December. Three kinds of fault remain in them:

- **Told late or wrong.** A ticker whose every request fails all day still reads "Up to date". This is because `barState`
  (`apps/server/src/wire/price-bars-notice.ts`) looks only at the newest candle's day.
  - A failing run list drops tickers quietly, and the status route then calls them "No longer collected".
  - The reason line (`why`) follows `lastPriceBarsResult`, which is kept in memory, so a restart loses it.
  - "Nothing fetched: check the symbol" blames a typo even when the reason is something else.
  - When a stopped ticker recovers, nobody is told.
  - The Settings lists never reload by themselves.
- **The split calendar reader.**
  - A ratio written with a thousands separator is stored as unreadable.
  - A list whose format changed half way still counts as complete.
  - An outage longer than 14 days leaves a hole that is never read.
  - A restored entry is never asked about again.
  - Above all, the mass-miss guard latches. A read that lacks more than half of ten or more listed upcoming entries is refused and stores nothing,
    so the next read is compared with the same rows. For up to two weeks no entry is learned and none turns gone, and the owner sees only "could
    not be read" after the second day.
- **Small code faults.** `notifySplitDecisions` has an in-process guard with no takeover. `ratiosDifferTold` compares instants of whole seconds.
  `holdContext` shows nothing for a hold after "Start again". There are a few leftovers as well.

After G11b:
- a ticker whose fetches fail run after run reads `failing` on the Settings page and is named in the daily message;
- every ticker's last outcome, and the count of failed runs in a row, are stored, so a restart keeps the reason line;
- a failing run list keeps the tickers that were already stored as run tickers, and each caller logs under its own label;
- a stopped ticker that recovers is named once in the next daily message;
- the Settings lists reload when the page regains focus;
- when the split calendar drops most of its listed splits, the owner gets a question with two buttons. Until he answers, the missing splits are not
  counted as missing, everything else on the list is still read, and the daily message says "waiting for your answer";
- the reader reads `1 : 1,000`, refuses a list that is mostly unreadable, and asks back to the last complete read after an outage;
- the demo seed shows the split pages, a stopped and a failing ticker, a refused calendar and an IB run blocked by a listed split.

## The owner's decisions (binding)

1. **Split**: G11 is three groups and this is G11b. G11c (the collector's guards: 189.x, 196.8, 196.9, 196.15, 196.16, the 1.4x line) comes later,
   and none of its items is here.
2. **Won't fix**: 201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6 and 191.9 to 191.12. They are not in this spec beyond one line under
   Left open.
3. **Q2 (the mass-miss latch): ask the owner each time.** The app never accepts a refused list by itself. When a read is refused, the owner gets a
   Telegram question with two buttons, "Accept the new list" and "Keep refusing". Decisions 9 to 15 design it.

## The controller's calls (binding)

- **K1**: the recon's minimal and complete fixes are the starting point for each C and D item. I pick one per item and say why. Items the recon
  marks "accept" become Known limits.
- **K2**: decide whether 191.3 and 196.14 need a migration. If they do, it is 0043, generated, and any hand edit is pinned in a `migration-sql*` test
  (decision 4).
- **K3**: close 191.8 with a note and the recon's measuring query, unless the code fix is trivial (decision 8).
- **K4**: the demo seed gains candles, a split calendar entry and a blocked run, and its check count grows from 195 (decision 21).
- **K5**: #190 and #194 become a checklist in the followups, not a build (decision 22).
- **R1 (after the builder check; decisions 9, 17, 21)**: a refused state never ends by the app accepting it. It ends when its keys are listed
  again, when the owner presses Accept, or as each held key's day passes (an entry dated before today is no longer upcoming; the provider's own
  report decides whether the split happened). It closes when no held key remains. While a state exists, an otherwise complete read stores its read
  time and `from` follows the normal rule, whether or not the owner pressed Keep. Cost if wrong: an announced split that a broken list dropped can be
  told gone a day or two after its day.
- **R2 (decisions 9 and 11)**: after an Accept, the accepted keys are counted missing once and left out of that read's new mass-miss check, out of
  both the lacking count and the listed count, so they can never form a state again; only keys newly missing beyond them can. Cost if wrong: a list
  that drops more rows right at the press is judged only on the rows beyond the accepted ones.
- **R3 (decision 9)**: a refused read still stores the new entries the list gives; only the missing keys are held back, uncounted, until the owner
  answers. Cost if wrong: a broken page's new rows are stored (the parser validates them; later reads judge them).

Each of these is marked "the controller's call" where it is applied, with its cost if wrong. The calls I make myself are marked "my call", each with
its cost if wrong.

## Goals

- `barState` gains `failing`. `price_bar_tickers` stores each ticker's last 30-minute outcome, its time, the failed runs in a row and the moment of
  a release. The status route reads the stored outcome.
- `tickerList` reports whether the run lists failed and takes a log label per caller. While the run lists fail, the job and the status route keep the
  stored run tickers.
- The daily candle notice gains `bars-failing`, `bars-released` and the refusal lines. `bars-no-candles` and the Settings label become neutral.
- `notifySplitDecisions` is taken over after 30 minutes. `ratiosDifferTold` needs a later mark. `holdContext` shows a lagging split that came after
  "Start again".
- `parseSplitRatio` reads thousands separators. An answer that is mostly unreadable is incomplete. A read asks back to 14 days before the last
  complete read (at most 180). The advance notice runs after every read attempt. A restore, or an entry back from gone, clears `asked_at`.
- The split calendar refusal: one stored state, one question per state, two buttons in Telegram and on the Settings page, the missing entries
  exempt from misses until the answer, reads made one at a time.
- Two smoke stories and the demo seed's new runs and states.

## Non-goals

- G11c's collector guards; anything in `collectBars` other than stamping the release.
- A change to which candles IB reads (G11a's guard stands), to `packages/strategies` or to `IB_ENGINE_VERSION` (it stays 5).
- New provider requests beyond one read for each "Accept" press.
- The wording overlap of `calendar-no-run` and `split-recorded-none`, which is G12's wording review (Left open).

## Constraints

- **One migration, 0043** (decision 4). The refusal state uses the `settings` table and adds no migration (decision 13).
- **No source file over ~300 lines.** The refusal goes into new files (`apps/server/src/domain/split-calendar-refusal.ts`,
  `apps/server/src/pipeline/split-calendar-refusal.ts`, `apps/server/src/wire/split-calendar-actions.ts`).
  - `apps/server/src/pipeline/price-bars.ts` (279 lines) moves `tickerList` to a new `apps/server/src/pipeline/bar-ticker-list.ts`. It is
    re-exported, so its importers keep working.
- **The unit fakes and the e2e kits keep working.** The fake price-bar repository gains the new methods. A fake split list that never drops most of its
  rows behaves as today.

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 191.1 | 1, 2 | Built: `failing` state, `bars-failing` line |
| 191.2 + #236 label | 3 | Built: run-list failure kept; one label per caller |
| 191.3 | 1, 4 | Built: stored outcome (migration 0043) |
| 191.5 | 5 | Built: neutral wording (web and Telegram) |
| 196.14 / 189.c | 6, 7 | Built: `bars-released` line (0043's `released_at`); Settings reloads on focus |
| 191.8 | 8 | Closed with a note and the measuring query (no code) |
| mass-miss latch (Q2) | 9 to 15 | Built: the question, the buttons, the held-back misses |
| 196.3 | 16 | Built: thousands separator |
| 196.4 | 16 | Built: mostly unreadable answer is incomplete |
| 196.5 | 16 | Known limit (my call) |
| 196.6 | 17 | Built: look back to the last complete read |
| 196.7 | 17 | Known limit |
| 196.10 | 18 | Built in part: the advance notice runs after every read; an entry whose day passed is still never told (Known limit) |
| 196.11 | 18 | Built: `asked_at` cleared on restore and on back-from-gone |
| 197.1 | 19 | Built: takeover after 30 minutes |
| 197.2 | 19 | Built: strict comparison |
| 197.3 | 19 | Built: the context names the "Start again" |
| 197.4 to 197.9 | 20 | Built: restart route reads one row; `DailyAnswer.bars` removed; `calendarStale` treats a future time as stale. Kept: the hand-written `hold` SQL. Left open: run lists read twice, overlapping texts, `checkLog` |
| 194.5 to 194.9 | 21 | Built: demo seed; the browser and Korean look is the owner's (checklist) |
| #190, #194.1 to 194.4 | 22 | Owner's checklist in the followups |

## Decisions

### 1. A ticker's last outcome is stored (191.3)

**Today.** `lastPriceBarsResult()` keeps the newest run's outcome per ticker in memory only. The status route (`priceBarsRouter`,
`apps/server/src/http/routes/price-bars.ts`) reads it for `barState`'s `no-candles` and for `barWhy`. After a restart every row has no reason,
and a ticker with no candle reads "Filling in history" until a run has served it.

**The change.** `price_bar_tickers` gains `last_outcome` (varchar 16, null), `last_outcome_at` (timestamp, null) and `fail_streak` (int, not
null, default 0), all in migration 0043.
- After `serveTicker` answers (or throws, which counts as `failed`), `runPriceBars` calls `priceBarRepo.tickers.recordOutcome(ticker, outcome)`, one
  statement: `last_outcome` = the 30-minute outcome, `last_outcome_at` = now, and `fail_streak` = `fail_streak + 1` for `failed` or `no-data`,
  else 0.
- A failed write is logged (`[price-bars] outcome not stored:`). The run's own outcome and counts are unchanged.
- An old run that was taken over records nothing after its token is gone: the check comes before each ticker, as today.
- `status()` returns `lastOutcome` (a `CollectOutcome`, or undefined when it is null or a value the list does not know), `lastOutcomeAt` (ms) and
  `failStreak`.
- The route passes `row.lastOutcome` to `barState` and `barWhy` in place of the memory.
- `lastPriceBarsResult` stays: the job's tests read it. The route's `last` parameter goes, and so does the smoke kit's "restarted server" router,
  which the stored outcome makes the same as the normal one.

The daily notice (`notifyPriceBars`) still judges only the tickers of the run that calls it, from that run's `result.outcomes`. That is the same
value the run has just stored.

My call: store the outcome rather than read it from the log or rebuild it. Cost if wrong: about 34 small `UPDATE`s per ticker per trading day, on a
table of a few dozen rows.

- Code: `apps/server/src/db/schema-price-bars.ts` (`priceBarTickers`), `apps/server/src/db/repos-price-bars.ts` (`recordOutcome`, `status`),
  `apps/server/src/domain/repo-types.ts` (`PriceBarStatusRow`, `PriceBarRepo`), `apps/server/src/pipeline/price-bars.ts` (`runPriceBars`),
  `apps/server/src/http/routes/price-bars.ts` (`priceBarsRouter`).
- Tests:
  - `apps/server/test/db-price-bars-outcome.test.ts` (new, DB): the streak grows on `failed` and `no-data`, `stored` and the held outcomes reset it,
    and an unknown stored text reads as undefined.
  - `apps/server/test/http-price-bars.test.ts`: a router built after the run, with no memory, answers `why` from the stored outcome.
  - `apps/server/test/price-bars-job.test.ts`: one `recordOutcome` per ticker served; a throwing `recordOutcome` changes no count.

### 2. A ticker whose fetches keep failing reads `failing` (191.1)

**The rule.** `barState` gains `failing`. It is tested after `behind` and before the second `backfilling`: a ticker that has 30-minute candles,
is not behind, and whose `fail_streak` is 4 or more (`FAILING_AFTER_RUNS`). The order becomes `not-collected`, `terms-changed`, `no-candles`,
`backfilling` (no candle, no outcome), `behind`, `failing`, `backfilling` (not marked) and `ok`.

`barWhy` answers for `failing` as it does for `behind`: `request-failed` or `unknown-symbol`. Its input becomes the row (it reads `lastOutcome`),
so the notice and the route cannot differ.

Why four runs: one failed request is noise (a provider hiccup or a 15-second limit). Four in a row is two hours of runs during the day, or the
evening's last runs plus the next morning's first. A count rather than a time is used because there are no runs overnight or on a closed day, so a
time would mislead.

My call. Cost if wrong: a ticker failing since 04:33 reads "Up to date" until about 06:03.

**What the owner sees.**
- Settings: the state cell reads "Fetches failing" (`settings.bars.state.failing`), with the existing why line ("The requests to the provider
  fail.").
- Telegram: the daily message gains `bars-failing` naming such tickers. A `sim` ticker is not named, by the same rule as `bars-behind`.
- The notice is still once a New York day. A ticker that starts failing after that day's message is named the next day, unless it is also behind,
  and the Settings page shows it at once (Known limit).

- Code: `apps/server/src/wire/price-bars-notice.ts` (`barState`, `BarState`, `barWhy`, `FAILING_AFTER_RUNS`, `notifyPriceBars`),
  `packages/telegram/src/i18n-price-bars.ts` (`bars-failing`), `apps/web/src/components/PriceBarsStatus.tsx`, `apps/web/src/i18n/en.json`,
  `apps/web/src/i18n/ko.json`.
- Tests:
  - `apps/server/test/price-bars-state.test.ts`: streak 3 is `ok`, streak 4 is `failing`; behind wins over failing; no candle with a streak is
    `no-candles`.
  - `apps/server/test/price-bars-notice.test.ts`: one `bars-failing` line; a `sim` ticker is not named.
  - `apps/web/src/components/PriceBarsStatus.test.tsx`: the label and the why line.

### 3. A failing run list keeps the stored run tickers, and each caller has its own label (191.2, #236)

**Today.** `coveredTickers` (`apps/server/src/pipeline/close-tickers.ts`) logs a failing list under the caller's label and counts it as empty.
`tickerList` always passes `'price bars'`, so the split sweep, the notices and the routes log under the candle job's label (#236). The tickers of
that strategy then drop out of the run, and the status route calls them `not-collected` for that request.

**The change.**
- `tickerList` moves to `apps/server/src/pipeline/bar-ticker-list.ts` and becomes
  `tickerList(deps, ownerTickers, simTickers, label): Promise<TickerList>`, with
  `TickerList = { tickers: { ticker, source }[]; runsFailed: boolean }`.
  - `runsFailed` is true when any of the three run lists threw. `coveredTickers` gains an optional `onFailed` callback to say so.
  - The owner and sim list errors are logged as `${label}: owner list failed:` and `${label}: sim list failed:`.
- The six callers pass their own labels:
  - the job, `price bars`;
  - the status route, `price-bars status`;
  - the board route, `split-calendar route`;
  - the advance notice, `split-calendar notice`;
  - the decisions notice, `split decisions`;
  - the split sweep, `split sweep`.

  The recon and `candles-job.md` say "five callers"; the sweep is the sixth, and the docs are corrected.
- **When `runsFailed`**, the job and the status route add every `price_bar_tickers` row whose stored source is `run` and which the list lacks. Its
  source stays `run`, it is served after the list's tickers, and it counts as collected. This uses a light read,
  `priceBarRepo.tickers.withSource('run')`.
  - A ticker whose run was closed during the outage is collected one more time. That costs one request.
- The other callers (the notices, the board and the sweep) use the list as given. A notice judged on a short list says less, never something wrong.

My call. Cost if wrong: while the database answers the ticker table but not a run table, closed runs' tickers keep being fetched. That is cheap.

- Code: `apps/server/src/pipeline/bar-ticker-list.ts` (new: `tickerList`, `TickerList`), `apps/server/src/pipeline/close-tickers.ts`
  (`coveredTickers`), `apps/server/src/pipeline/close-catchup.ts` (`liveTickers`), `apps/server/src/db/repos-price-bars.ts` (`withSource`), the
  six callers.
- Tests: `apps/server/test/price-bars-job-sim.test.ts`: a throwing IB list leaves a stored `run` ticker served and logged under `price bars`; the
  status route reads it as collected, not `not-collected`; the sweep's failure line carries `split sweep`.

### 4. Migration 0043 (the controller's call, K2)

`0043_price_bar_health.sql` (`drizzle-kit generate --name price_bar_health`) adds to `price_bar_tickers`:
- `last_outcome` varchar(16) null;
- `last_outcome_at` timestamp null;
- `fail_streak` int not null default 0;
- `released_at` timestamp null (decision 6).

There are four `ALTER TABLE ... ADD` statements and no hand edit, and nothing is filled in for old rows (decision 23). Following the folder's habit,
the statement is pinned whole in `apps/server/test/migration-sql-price-bar-health.test.ts`, although nothing in it was edited by hand.

Why a migration rather than settings: the outcome and the release are per ticker and change on every run, `price_bar_tickers` is their natural home,
and `status()` already reads that row. A settings JSON would be rewritten 34 times a day.

Cost if wrong: one more migration. `varchar` rather than an enum, so that a new outcome needs no migration.

The hand-written `hold` statement (`priceBarRepo.tickers.hold`) gains `released_at = null` in its `ON DUPLICATE KEY UPDATE` and nothing in its
insert. It stays hand-written (197.5: Drizzle cannot order the assignments).

- Code: `apps/server/db/migrations/0043_price_bar_health.sql`, `apps/server/db/migrations/meta/_journal.json`,
  `apps/server/src/db/schema-price-bars.ts` (`priceBarTickers`).
- Tests: `apps/server/test/migration-sql-price-bar-health.test.ts` (new); `apps/server/test/db-price-bars-hold.test.ts`: a hold clears
  `released_at`.

### 5. Neutral wording for a ticker with no candle (191.5)

The Settings label `settings.bars.state.no-candles` becomes "Nothing fetched yet". The why line under it (decision 1, now stored) already gives the
reason: unknown symbol, requests fail, nothing new, or catching up.

The Telegram line `bars-no-candles` drops "Check the symbol" and points to the Settings page for the reason. See Texts. No code change.

- Code: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `packages/telegram/src/i18n-price-bars.ts`.
- Tests: the existing state and notice tests read the keys.

### 6. A recovered ticker is named once (196.14 / 189.c)

**Today.** The collector releases a hold (`priceBarRepo.tickers.release`, `apps/server/src/market/price-bars.ts`) when the held days agree again,
or when a held ticker has no stored candle at all. Nothing is told.

**The change.**
- `release(ticker)` stamps `released_at = now()`.
- `hold` (decision 4) and `restart` set it to null. A restart is the owner's own act, and the dialog already tells him what happens.
- `status()` returns `releasedAt`.
- `notifyPriceBars` gains a line, `bars-released`, naming the tickers of the run that are not held and have `released_at` set, sorted. These tickers
  also make the notice worth sending.
- After the broadcast recorded a copy, `tickers.clearReleased(ticker, releasedAt)` clears each named row, and only while its `released_at` is still
  the value read. A ticker held and released again in between keeps its new stamp.
- `sim` tickers are named too: unlike "behind", a recovery is never a list the owner should prune.

The line goes in the daily message, not in a message of its own. A release is not urgent: the Settings row reads "Up to date" at once. Holds are
also told in that same daily message.

My call. Cost if wrong: a release after the day's message is told at the next trading day's first message, and a hold that lasted only between two
messages (for example 189.9's lone corrected candle, G11c) is told as "recovered" with no hold ever told.

- Code: `apps/server/src/db/repos-price-bars.ts` (`release`, `restart`, `clearReleased`, `status`), `apps/server/src/wire/price-bars-notice.ts`
  (`notifyPriceBars`), `packages/telegram/src/i18n-price-bars.ts` (`bars-released`).
- Tests:
  - `apps/server/test/price-bars-notice.test.ts`: the line once, then not again; no copy recorded means named again next day; a stamp changed between
    the read and the clear is kept.
  - `apps/server/test/db-price-bars-hold.test.ts`: release stamps, and hold and restart clear.

### 7. The Settings lists reload on focus (196.14, the web half)

`apps/web/src/pages/Settings.tsx` holds the `refresh` counter that `PriceBarsStatus` and the board (`splitCalendarApi.board`) read. A new hook,
`useRefreshOnFocus(bump)` (`apps/web/src/components/hooks.tsx`), calls `bump` when the window regains focus or the document becomes visible, at
most once per 30 seconds. Settings passes it its `refresh` increment.

There is no polling. My call. Cost if wrong: a page left open in front of the owner does not move. Pressing a button or switching back to the tab
refreshes it.

- Code: `apps/web/src/components/hooks.tsx` (`useRefreshOnFocus`), `apps/web/src/pages/Settings.tsx`.
- Tests: `apps/web/src/components/hooksFocus.test.tsx` (new): a focus event bumps once; two within 30 s bump once; `visibilitychange` to
  visible bumps.

### 8. 191.8, the winter evening candles: closed with a note (the controller's call, K3)

The open question is whether the 04:33 `5d` answer of the next morning still serves the previous winter evening's 19:00 and 19:30 candles. If it
does, a failed evening loses nothing, because earlier days are insert-only and the 04:33 run would store them. If it does not, they are lost. The 20:33
and 21:03 runs already read them a second and third time.

There is no code fix that does not cost a request: a 21:33 run would be one more request per ticker each trading day and would only cover a failure
of the 19:33 to 21:03 runs. The item is closed with a note in the followups and in `candles-job.md` ("The evening candles and the provider's cut"),
with the measuring query:

```sql
SELECT trade_date, COUNT(*) AS candles FROM price_bars
WHERE bar_size = '30m' AND ticker = '<T>' AND trade_date >= '2026-11-02'
GROUP BY trade_date ORDER BY trade_date;
```

A winter day collected live has 32 candles; 30 means its 19:00 and 19:30 were lost. Alternatively, one `5d` request by hand at 04:33 New York.

Cost if wrong (the candles are not served and an evening fails): two post-market candles of that day are missing. IB's rule 3 (a take-profit
reached after the close) then reads that day as `uncertain` rather than "after the close".

### 9. The refusal: what is refused, and what a refused read still does (Q2)

**Today.** When `listedKeys('nasdaq', today)` (the stored rows from today on with `missed` 0) number ten or more (`MASS_MISS_FROM`) and the answer
lacks more than half of them, `runSplitCalendar` logs `read refused` and answers `failed`. Nothing is applied, so no entry is learned, none gains a
miss and no read time is stored.

**The change (the controller's call, R3).** A refused read is applied **in part**: every row the answer lists is stored as usual (new
entries are learned, ratios refreshed, `missed` 0), but the entries it lacks that the refusal holds are **exempt** and gain no miss. Only the
owner's "Accept" lets them be counted. So "Keep refusing" means "keep refusing to count them as missing".

Why: the guard's purpose is that a broken list must not make real splits go missing, and exempting the missing rows achieves exactly that. Throwing
away the rows the list does give was the cost the issue complains of ("no entry is learned"). A row the list gives is a real row of the list, and a
list whose format broke is caught before this point (decision 16).

Cost if wrong (the controller's): a broken page's new rows are stored. The parser validates each row, later reads judge them as they judge any row
(a row a later list lacks gains its misses), and their new entries are told in the advance message, as any entry is.

**The state** (decision 13) is one stored refusal at most: the keys (`TICKER|YYYY-MM-DD`) it holds back, the token of its question, when it began,
the newest counts, and the owner's answer.

**The rule of a read**, in `apps/server/src/pipeline/split-calendar.ts` with the pure parts in `apps/server/src/domain/split-calendar-refusal.ts`
(`judgeRead`):
1. `from` is the read's range start, by the normal rule (decision 17), whether or not a state exists. The answer's keys are `answered`.
2. **Ageing out by date (the controller's call, R1 (c)).** A held key whose day is before today is no longer upcoming, and it leaves the state
   before anything else: whether that split happened is the provider's report to decide, not the list's. `held` is the state's keys dated today or
   later, or none.
3. **Accepted keys (the controller's call, R2).** When the state's answer is `accept`, every held key is `accepted`: it is not exempt (the read
   counts its miss once, step 5), and it is left out of step 4's check, out of both the listed count and the lacking count. `held` then becomes
   none. Because an applied miss leaves the row with `missed` 1, `listedKeys` (which reads `missed` 0) no longer lists it, so the same keys can never
   form a state again; only keys newly missing beyond them can.
4. **A new mass miss.** Take the listed upcoming keys (`listedKeys('nasdaq', today)`) that are neither held nor accepted. When there are ten or more
   and the answer lacks more than half of them (today's rule over those rows), the lacking ones join the state. A new state, or a state that grows,
   gets a new token and its answer is reset (decision 10). After an Accept this makes a new state, and the press answers `changed` (decision 11).
5. **Apply** with `exempt` = the held keys the answer lacks: `applyAnswer('nasdaq', from, rows, exempt)`. The repository skips the miss of a row
   whose key is in `exempt`. Everything else is as today, accepted keys included.
6. **What is left held** is the held keys the answer still lacks, plus any new ones from step 4. A key the list gives again is no longer held
   (R1 (a)). When no key is left, the state closes and is removed from settings:
   - by Accept (R1 (b)): no extra message (the press's reply, or `calendar-refusal-applied` for an acceptance applied later, says it);
   - by keys listed again or aged out (R1 (a), (c)): `calendar-refusal-ended` is sent once.
7. **The read time (the controller's call, R1).** A read that is otherwise complete stores `splitCalendarReadAt` as any read does, whether keys were
   held back or not, and whether or not the owner pressed Keep. So the Settings board's stale note, the "not on the split calendar" line
   (`notOnCalendar`, `apps/server/src/wire/split-notice.ts`), the IB start-up pass's `calendarBehind` and the next read's look-back all behave as
   after a normal read. The refusal is told by its own lines (decisions 10, 12, 14), not through staleness.
8. The rest of the read (`sendForGone`, the advance notice, the decision messages) runs after every read, refused or not.

**A key that aged out (R1 (c)).** Once out of the state it is an ordinary past entry: a later read that lacks it, while its day is within the
read's reach, counts its miss, and two such misses make it gone. Cost if wrong (the controller's): an announced split that did happen, dropped
from a broken list, can be told gone (`calendar-split-gone`) a day or two after its day. The gone mark changes no IB block or advance message
(they look at today and later), a provider's split near it is still recorded, and only a `not-seen` item about it is lost (gone entries are
ignored by the board).

The result: `{ rows, announced, held? }` with `held = { missing, listed }` when keys were held back. The cron logs
`split calendar: N rows, N told, N held back`. The log line keeps its prefix for anyone grepping:
`[split-calendar] read refused in part: the answer lacks X of the Y upcoming entries the last answers listed; held back until the owner answers`.

**Old behaviour and the latch's own end.** Today the latch ends when fewer than ten listed rows are upcoming or half or fewer are lacking. That would
count every missing row as missing with no answer, which is an acceptance by the app itself. Here no upcoming held key is ever counted without the
owner, whatever the counts, so the owner's "never by itself" holds. A state ends only in the three ways of R1: its keys are listed again, the owner
presses Accept, or their days pass. A state therefore lasts at most until its latest key's day.

- Code: `apps/server/src/domain/split-calendar-refusal.ts` (new: `judgeRead`, `RefusalState`), `apps/server/src/pipeline/split-calendar.ts`
  (`runSplitCalendar`, `MASS_MISS_FROM`, `SplitCalendarResult`), `apps/server/src/db/repos-split-calendar.ts` (`applyAnswer`),
  `apps/server/src/domain/split-calendar-types.ts` (`SplitCalendarRepo`).
- Tests:
  - `apps/server/test/split-calendar-mass-miss.test.ts` (rewritten):
    - the first mass miss stores the listed rows and a new row, the lacking rows keep `missed` 0, and the read time is stored;
    - the same answer again keeps the state and its token, and `from` is the normal one (14 days before the stored read);
    - a key listed again leaves the state;
    - a key whose day is yesterday leaves the state, and the next read that lacks it counts its miss;
    - the last key leaving (listed again or aged out) closes the state with one `calendar-refusal-ended`;
    - a second mass miss over the rows not held grows the state (new token);
    - a normal postponement of a row not held still gains its miss;
    - Accept: the held keys gain one miss each, the state closes with no `calendar-refusal-ended`, and the next read lacking the same keys opens
      no state (they are not listed with `missed` 1);
    - Accept with more keys missing beyond them: the accepted keys are out of both counts, and only the new ones form a state (new token).
  - `apps/server/test/db-split-calendar.test.ts`: `exempt` keys gain no miss.

### 10. When the owner is asked (Q2)

- **One question per state.** The question (`calendar-refusal-question`, with the buttons) is sent when a state is opened or grows (a new token),
  through `broadcastNotice` (kind `split-calendar-refusal`, its `extra` the inline keyboard). Its `askedAt` is stored only when a copy was
  recorded. A question that reached nobody is sent again by the next read; a restart never sends it again.
- **Not repeated while the state lasts.** I chose this over "once a day": a refusal can last until its latest key's day (weeks for a split listed far
  ahead), and a daily question would ask the same thing every day of it. The reminder is the daily candle message's refusal line (decision 12), and the Settings page carries the same two buttons
  (decision 14). My call. Cost if wrong: an owner who ignores the first question is reminded only by a line, not by buttons, in Telegram.
- **After "Keep refusing"**, he is asked again only when the state grows (more listed splits go missing). That is a different drop from the one he
  answered. The daily line changes to say he chose to keep refusing, and the Settings page still offers "Accept the new list".
- **What the question names**: how many listed upcoming splits the list lacks and of how many, the day it began, and up to five of them as
  `TICKER YYYY-MM-DD`. The tracked tickers come first (the candle job's list), then by day. When more are missing, it adds "and N more".

### 11. What each button does (Q2)

Buttons: `calendar-refusal-accept` "Accept the new list" (`sc:a:<token>`) and `calendar-refusal-keep` "Keep refusing" (`sc:k:<token>`). The
token is 12 hex characters, made with the state.

The bot (`createBot`, `packages/telegram/src/bot.ts`) gains `onSplitCalendarAnswer(chatId, cbData)` for data starting `sc:`. As for `cs:`, the
buttons are taken off the pressed message first (`editMessageReplyMarkup`), and the press is handled before the parked-screenshot check: a calendar
answer has nothing to do with a parked screenshot. The handler is `makeSplitCalendarActions` (`apps/server/src/wire/split-calendar-actions.ts`),
which calls `answerRefusal(deps, token, kind)` and replies in the pressing chat.

`answerRefusal` (`apps/server/src/pipeline/split-calendar-refusal.ts`) runs in the read's queue (decision 15):
- **Stale**: no state, or a state with another token. It replies `calendar-refusal-stale`, which says whether the calendar is read as usual again
  or a newer question was sent. Nothing changes.
- **Keep**: the state's answer becomes `keep`, with the time. Reply `calendar-refusal-kept`. A second press of Keep answers the same.
- **Accept**: the state's answer becomes `accept`, stored first. Then one read runs at once (`runSplitCalendar`, the request this press costs):
  - the read applies with no key exempt, the state closes, and the read time is stored. Reply `calendar-refusal-accepted`, with the count now
    counted missing. Those entries gain one miss; any still missing at the next read turns gone (two misses, as today), and an IB run a gone entry
    held back gets its orders then (`sendForGone`);
  - the read lacks more listed splits beyond the accepted ones (decision 9, steps 3 and 4; the controller's call, R2): the accepted keys are
    counted once and kept out of the check, so only the newly missing keys form a new state and a new question. Reply
    `calendar-refusal-changed`;
  - the read fails (the list cannot be read now): the acceptance stays stored and is applied by the next complete read. Reply
    `calendar-refusal-accepted-later`. When that read applies it, it sends `calendar-refusal-applied` once to every allowed chat.

  So "Accept" applies the newest complete list, not the refused read's rows. No answer is held in storage: the list that was refused is older than
  the press, and the next read gives the list as it is now. The bound is the keys the owner saw. My call. Cost if wrong: one extra request per press,
  and an outage at the press delays the acceptance to the next read (04:15, 12:15 or 20:15 New York).

### 12. The daily message while refusing (Q2)

`notifyPriceBars` reads the state, through `deps.splitCalendar.settings`. While a state exists it is a reason to send. Its line comes where the
calendar lines are; a read that holds keys back still stores its read time (decision 9, step 7), so the stale or never-read line appears beside it
only when reads are also failing:
- `bars-calendar-refused` when the state is unanswered or accepted-but-not-applied: "...lacks N of the M upcoming splits it listed before (since
  D); they are not counted as missing until you answer the question of D (or on the Settings page)";
- `bars-calendar-kept` when the owner chose Keep.

It never says "could not be read". The candle notice is sent on trading days only (the candle job's days). On a weekend the question itself, sent by
the read, is what the owner has.

### 13. Where the state lives (Q2)

Settings key `splitCalendarRefusal` (`SPLIT_CALENDAR_REFUSAL`, `apps/server/src/domain/split-calendar-refusal.ts`), a JSON text:

```ts
interface RefusalState {
  token: string            // 12 hex, the question's
  since: string            // ISO instant the state began (the first refusal)
  grownAt: string          // ISO instant of the newest growth (the question's)
  keys: string[]           // TICKER|YYYY-MM-DD held back, sorted
  listed: number           // the newest read's listed upcoming count
  missing: number          // how many of keys the newest read lacked
  askedAt: string | null   // the question's broadcast recorded a copy
  answer: null | 'keep' | 'accept'
  answeredAt: string | null
}
```

`readRefusal(settings)` answers null for no key or a text that does not parse. Such a text is logged once and treated as no state, which is
conservative: the next mass miss opens a new one.

Stored, not in memory, so that a restart neither loses the question (the buttons still work, the daily line still shows) nor sends it again, nor
accepts anything. No migration: `settings.value` is `text`, and a state of a few hundred keys is a few kilobytes. `GET /api/settings` lists only
named keys, so the state never leaks there.

My call: settings over a table. Cost if wrong: one JSON value to read and write per read, with no history of past refusals beyond the log lines.

### 14. The web's view (Q2)

`GET /api/split-calendar` gains `refusal`: null, or
`{ token, since, listed, missing, examples: { ticker, effectiveOn }[], answer, answeredAt }`. The examples are the same five the question named,
worked out again from the keys.

`POST /api/split-calendar/refusal` takes `{ action: 'accept' | 'keep', token }`. It answers:
- 200 `{ result: 'accepted' | 'accepted-later' | 'changed' | 'kept' }`;
- 409 `{ error: 'stale' }`;
- 400 for any other body;
- 503 `{ error: 'off' }` without the dependency. `HttpDeps` gains `answerRefusal?`, wired in `apps/server/src/main.ts` with `dayDeps`.

The Settings "Split calendar" section shows a banner above the table (`apps/web/src/components/SplitCalendarRefusal.tsx`, new). It has the
question's text with the examples and the two buttons; after Keep, "You chose to keep refusing on {date}" and only "Accept the new list". The
buttons are off while a request runs. A stale answer shows "This question is no longer current" and reloads the board. The existing stale note
under the table stays.

- Code: `apps/server/src/http/routes/split-calendar.ts` (`splitCalendarRouter`), `apps/server/src/http/app.ts` (`HttpDeps`),
  `apps/web/src/components/SplitCalendarRefusal.tsx` (new), `apps/web/src/api*.ts` (the board's type, `splitCalendarApi.answerRefusal`).
- Tests: `apps/server/test/http-split-calendar-refusal.test.ts` (new): the board's `refusal` field, both actions, stale, bad body, off;
  `apps/web/src/components/SplitCalendarRefusal.test.tsx` (new).

### 15. One read at a time, and the decisions guard (Q2, 197.1)

**Today.** `runSplitCalendar` has no guard. The 04:15 read and the IB start-up pass's read can overlap, and two applies of one answer add two misses
to a lacking row. With the state, a press and a read could also overwrite each other's settings write.

**The change.** `runSplitCalendar` and `answerRefusal` run through one queue per process (`inQueue`, `apps/server/src/pipeline/split-calendar.ts`):
a call starts when the one before it has finished. If the one before started more than 30 minutes ago (`STUCK_AFTER_MS`, the candle job's figure), the
call logs one line and does not wait for it. Every state write happens inside the queue, so there is no lost update.
- A press waits behind a running read: seconds, because the fetch has its 15-second limit.
- The cron, the start-up pass and the presses all await their turn.

My call. Cost if wrong: a press can wait up to 30 minutes behind a hung database call. The reply then comes late, and the state is still right.

**197.1.** `notifySplitDecisions` (`apps/server/src/wire/split-decisions-notice.ts`) keeps its "a call while one runs answers 0", now with a takeover:
`running = { token, startedAt }`. A call more than 30 minutes after the start of the running one logs
`[split-decisions] a call from <time> never finished; starting a new one` and takes over. The old call's `finally` clears only its own token.

- Code: `apps/server/src/pipeline/split-calendar.ts` (`inQueue`), `apps/server/src/pipeline/split-calendar-refusal.ts` (`answerRefusal`),
  `apps/server/src/wire/split-decisions-notice.ts` (`notifySplitDecisions`).
- Tests:
  - `apps/server/test/split-calendar-queue.test.ts` (new): two reads started together apply one after the other (one miss each, never two applies
    interleaved); a press during a read waits; a call behind one hung for 31 minutes runs.
  - `apps/server/test/split-decisions-notice.test.ts`: a hung call is taken over after 30 minutes, and the old one's end does not free the new one.

### 16. The list's texts and a format change (196.3, 196.4; 196.5 kept)

- **196.3.** `scaled` (`packages/market-data/src/split-calendar.ts`) removes a comma between digits that is followed by exactly three digits
  (`/(\d),(?=\d{3}(?!\d))/g`) before it reads the number: `1 : 1,000` is 1 for 1000 and `1,000 : 1` is 1000 for 1. A comma elsewhere (`1,5`) stays
  unreadable. Old rows stored with a null ratio from such a text are rewritten by the next read that lists them (the upsert sets the ratio), within
  the look-back.
- **196.4.** `parseSplitCalendar` counts the rows it cannot use (`bad`): a row whose fields are not strings, an empty symbol, a date that is not
  a real day, or a ratio that cannot be read. A row that is 1 for 1 is not bad, and neither is an over-long symbol. When `data.rows` has ten or more
  rows (`FORMAT_CHECK_FROM`) and more than half are bad, the answer is not the list (`null`), so the fetch throws and the read is `failed` as
  today. Below ten rows it is read as now.

  My call (the threshold). Cost if wrong: a real list where more than half the rows have new ratio forms is unreadable until the parser learns them.
  The stale line says so after two days.
- **196.5 (Known limit, my call).** The recon's fix (accept a well-formed answer with no row from the asked day on as complete and empty) cannot
  tell a quiet fortnight from a server that ignores `date`. The guard against the second is why the rule exists. A fortnight with no split listed
  across every US stock and ETF has not been seen (the live list had 478 rows over 180 days), whereas a server ignoring `date` would turn every read
  "fresh and empty". It stays as is. Cost if wrong: one stale line after two quiet days.

- Code: `packages/market-data/src/split-calendar.ts` (`scaled`, `parseSplitRatio`, `parseSplitCalendar`, `FORMAT_CHECK_FROM`).
- Tests: `packages/market-data/test/split-calendar.test.ts`: `1 : 1,000`, `1,000 : 1`, `1 : 10,000.5`, `1,5 : 1` unreadable; 10 rows with 6 bad is
  null, 5 bad is read; 9 rows all bad but one is read.

### 17. A read asks back to the last complete read (196.6; 196.7 kept)

`from` becomes the earlier of `today − 14` and `readDay − 14`, where `readDay` is the New York date of `splitCalendarReadAt`. It is never earlier
than `today − 180` (`FIRST_LOOK_BACK_DAYS`), and it is `today − 180` when the table is empty or no read time is stored.

So after an outage (reads that failed and stored no read time) the first complete read covers the hole, and its rows are stored and counted against
what is there. The request count is unchanged: one request, with a longer answer. A refusal does not widen the look-back: a read that holds keys
back still stores its read time (decision 9, step 7; the controller's call, R1), so `from` follows this rule whether or not a state exists.

**196.7 (Known limit, the recon's "accept").** An entry more than 14 days past cannot gain a miss any more and so never turns gone. A gone mark on
a split two weeks past changes nothing an owner acts on (IB's block and the advance message look at today and later).

- Code: `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`, `LOOK_BACK_DAYS`, `FIRST_LOOK_BACK_DAYS`, `fromOf`).
- Tests: `apps/server/test/split-calendar-job.test.ts`: a read time 30 days old asks from 44 days back; 300 days old asks 180; none asks 180.

### 18. Telling after a failed read, and asking again (196.10, 196.11)

- **196.10, in part.** `notifySplitCalendar` runs after every read attempt, including a fetch that failed (with no gone runs), inside the read's
  queue. It reads only stored rows, so after a failed read it tells exactly the untold entries a failed broadcast left, and costs no request. An entry
  whose day passed before any notice reached a chat is still never told (Known limit: the run's block or the decision board shows it).
- **196.11.** `restore(id)` sets `asked_at` = null with `dismissed_at`. In `applyAnswer`, step 2 (an entry back from gone) also clears `asked_at`.
  So a reopened `not-seen` or `ratios-differ` item is messaged again, as a new one is. The docs' "Its `asked_at` stays" goes.

  My call. Cost if wrong: a restore of an entry whose item was already answered by message is asked once more.

- Code: `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`), `apps/server/src/db/repos-split-calendar.ts` (`restore`, `applyAnswer`).
- Tests: `apps/server/test/split-calendar-notice.test.ts`: a failed read retries an untold entry; `apps/server/test/db-split-calendar.test.ts`:
  restore and back-from-gone clear `asked_at`; `apps/server/test/split-decisions-notice.test.ts`: a restored entry's item is sent again.

### 19. Two comparisons and a context (197.2, 197.3)

- **197.2.** `ratiosDifferTold` (`apps/server/src/domain/split-decisions.ts`) counts a mark as told only when it is strictly after the record
  (`askedAt > recordedAtMs`). Both are whole seconds, so a mark in the same second as the record belongs to the `not-seen` item the record closed.
  Cost if wrong: a `ratios-differ` item told in the very second of its record is told once more.
- **197.3.** `holdContext` reads the candidates with the restart exception off. When the first candidate is a `lagging` one that the exception would
  have dropped, the context carries `restartedOn` (`HoldExplanation`'s `lagging` gains `restartedOn?: ISODate`, used only in the context).
  `holdExplanation` is unchanged: the hold is still a decision.
  - The web reads `settings.decisions.contextLaggingRestarted`: "A {ratio} split is recorded for {date}, and this ticker's candles were started
    again on {restarted}, before it: the candles fetched then may have been adjusted twice."

- Code: `apps/server/src/domain/split-decisions.ts` (`ratiosDifferTold`, `holdContext`, `candidates`, `HoldExplanation`),
  `apps/web/src/components/SplitDecisions.tsx`.
- Tests: `apps/server/test/split-decisions.test.ts` (equal seconds not told; one second later told; a restarted hold's context is the lagging split
  with `restartedOn`); `apps/web/src/components/SplitDecisions.test.tsx`.

### 20. The code leftovers (197.4 to 197.9)

- **Built:**
  - The restart route reads one row: `priceBarRepo.status(ticker?)` gains an optional filter (`where ticker = ?` on both of its queries).
  - `DailyAnswer.bars` goes: `fetchDaily` answers the splits only, and `makePriceBarsDeps` stops mapping bars.
  - `calendarStale` counts a read time later than now as stale. Clock skew of seconds costs at most a silent "not on the calendar" line for those
    seconds.
- **Kept:** the hand-written `hold` statement (197.5: needed; decision 4 extends it). `hold`'s run on the production image `mariadb:11.4` is
  checked at deploy (Deploy notes).
- **Left open:**
  - the run lists read twice per advance notice;
  - `calendar-no-run` overlapping `split-recorded-none` (G12's wording);
  - `checkLog` validating only the shape;
  - the Settings page keeping the old board under the error of a failed re-read;
  - no test of `loadSplitBoard` on the real repositories.

- Code: `apps/server/src/http/routes/price-bars.ts`, `apps/server/src/db/repos-price-bars.ts` (`status`), `apps/server/src/market/price-bars.ts`
  (`DailyAnswer`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`), `apps/server/src/domain/split-calendar-read.ts` (`calendarStale`).
- Tests: `apps/server/test/split-calendar-job.test.ts` (a future read time is stale); `apps/server/test/http-price-bars.test.ts` (restart unchanged
  in behaviour).

### 21. The demo seed (the controller's call, K4; 194.5 to 194.9)

`scripts/demo-seed.ts` gains `storyH` and `storyI` in a new `scripts/demo-seed-splits.ts`, and states written through the repositories (the
provider is fake, so the candles and holds are stored directly, not fetched).

- **H, an IB run blocked by a listed split (`DEMOH`).**
  - A `split_calendar` entry for `DEMOH` dated today, 1-for-10, is stored through `applyAnswer`. The 04:30 job of today skips the run
    `split-expected`.
  - Checks:
    - `GET /api/split-calendar` lists the entry with state `waiting`;
    - the day log holds the `skipped` row;
    - `GET /api/ib/runs/:id` answers `plan.blocked === 'split-expected'` with the entry's day and ratio (the banner, "Enter the split" filled in);
    - a second entry, `DEMOA` five trading days ahead, is listed `upcoming`.
- **I, an early take-profit seen by a candle (`DEMOI`).**
  - Orders are sent today, and 30-minute candles of today are stored (`priceBarRepo.store`). A 05:00 pre-market candle's high reaches the
    take-profit, and the candles agree with the previous close (G11a's guard).
  - Checks: the plan's early take-profit is assumed, seen at 05:00 pre-market; the status route lists `DEMOI` `backfilling` or `ok` with its count.
- **Candle and calendar states:**
  - `DEMOX` on the owner's list, held with figures (`tickers.hold`). Checks: status `terms-changed` with the hold figures; the board's decisions
    hold `prices-changed` for `DEMOX`.
  - `DEMOY` on the owner's list, with candles and four `recordOutcome(failed)`. Check: status `failing`, why `request-failed`.
  - A refusal state written to settings: 12 keys of fake tickers (`DEMOR0` to `DEMORB`), **all dated the seed's "today"**, unanswered. No
    `split_calendar` rows are made for them (the state stands alone). Checks:
    - the board's `refusal` has `missing` 12 and five examples;
    - `judgeRead` (pure, decision 9) on the seed's next trading day, with an answer that lists none of the keys, closes the state by date
      (R1 (c)) and asks for one `calendar-refusal-ended`.

That is eleven new checks. **The count grows from 195 to 206** (the builder pins the exact number in `docs/agentic_dev/testing/tools.md`). Runs A to G
and their checks do not move: the new tickers are their own, and today's candles are stored only for `DEMOI`.

A server started on the seed later runs the real jobs:
- the refusal state closes as the rule decides (the controller's call, R1). A Nasdaq read on the seed's own day keeps it, because its keys are
  still upcoming that day and a real list never lists fake tickers. The first read on any later day finds every key's day passed, so the state
  closes with one `calendar-refusal-ended` (decision 9, steps 2 and 6). Pressing Accept on the Settings page also closes it (its keys have no rows,
  so nothing gains a miss);
- `DEMOX` stays held (the provider's requests for fake tickers fail);
- `DEMOY` keeps failing.

That is acceptable for a look in a browser.

- Code: `scripts/demo-seed.ts` (`main`), `scripts/demo-seed-splits.ts` (new: `storyH`, `storyI`, `seedStates`), `scripts/demo-seed-verify.ts`
  (`verify`).

### 22. The owner's checklist (the controller's call, K5; #190, #194)

The followups file gets a section, "For the owner: checks by eye", with #190's nine points and #194's lists. Each point either has the log line,
query or page that answers it, or is marked done when production already shows it. For example:
- #190.2 and #190.9 come from `price bars:` log lines;
- #190.8 is decision 8's query;
- #194.1 is `docker logs ... | grep '\[split-calendar\]'`.

It also includes:
- the browser look at the demo seed's H, I, `DEMOX`, `DEMOY` and the refusal banner (194.5 to 194.9);
- the Korean of the new texts (G12/#224).

No build depends on the answers.

### 23. Old stored data

- `price_bar_tickers`: every row starts with `last_outcome` null, `fail_streak` 0 and `released_at` null. Until the first run after the deploy, a row
  reads as today's restarted server does (`backfilling` for a row with no candle and no outcome). The first run fills it in. Nothing is backfilled.
- `split_calendar`:
  - rows stored with a null ratio from a `1,000` text are rewritten at the next read that lists them;
  - `asked_at` of restored or back-from-gone rows is cleared only by the next such event, not retroactively.
- Settings: no refusal state at the deploy. If production is mid-latch at the deploy (`[split-calendar] read refused` in the log), the first read
  after it opens a state and sends the question. That is the intended start.

## Texts (en / ko)

The Korean goes to the owner's review (#224). No particle follows a placeholder. Log lines are English only.

Telegram, `packages/telegram/src/i18n-price-bars.ts`:

| Key | en | ko |
| --- | --- | --- |
| `bars-no-candles` (changed) | No price candles have been fetched yet for {tickers}. The Settings page shows why; the app tries again every 30 minutes. | 아직 가격 캔들을 하나도 가져오지 못한 종목: {tickers}. 이유는 설정 페이지에서 볼 수 있으며, 앱이 30분마다 다시 시도합니다. |
| `bars-failing` (new) | Fetching price candles keeps failing for {tickers} (four runs or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings page shows why. | 가격 캔들 가져오기가 계속 실패하는 종목: {tickers} (네 번 이상 연속). 저장된 캔들은 그대로 두고 앱이 30분마다 다시 시도하며, 이유는 설정 페이지에서 볼 수 있습니다. |
| `bars-released` (new) | Price candles are stored again for {tickers}: the provider's prices agree with the stored candles. | 다시 가격 캔들을 저장하는 종목: {tickers}. 가격 제공처의 가격이 저장된 캔들과 다시 일치합니다. |
| `bars-calendar-refused` (new) | The split calendar's list lacks {missing} of the {listed} upcoming splits it listed before (since {date}). They are not counted as missing until you answer the question of {date}, or on the Settings page. | 분할 일정 목록에서 이전에 올라 있던 예정 분할이 빠졌습니다 (빠진 수: {missing}, 이전 목록: {listed}, 시작: {date}). 질문에 답하거나 설정 페이지에서 결정할 때까지 빠진 것으로 세지 않습니다. |
| `bars-calendar-kept` (new) | The split calendar's list still lacks {missing} upcoming splits it listed before (since {date}). As you chose, they are not counted as missing; to accept the new list, use the Settings page. | 분할 일정 목록에서 이전 예정 분할이 아직 빠져 있습니다 (빠진 수: {missing}, 시작: {date}). 선택하신 대로 빠진 것으로 세지 않습니다. 새 목록을 받아들이려면 설정 페이지를 이용하세요. |

Telegram, `packages/telegram/src/i18n-split-calendar.ts`:

| Key | en | ko |
| --- | --- | --- |
| `calendar-refusal-question` (new) | ⚠️ Split calendar: the newest list lacks {missing} of the {listed} upcoming splits it listed before, for example {examples}. A list that drops most of its splits at once is usually broken, so the app does not count them as missing (other splits on the list are still read). Accept the new list (the missing splits then count as not listed, and turn gone if still missing at the next read), or keep refusing (you are asked again only if more go missing). | ⚠️ 분할 일정: 최신 목록에서 이전에 올라 있던 예정 분할이 빠졌습니다 (빠진 수: {missing}, 이전 목록: {listed}). 예: {examples}. 목록에서 분할 대부분이 한꺼번에 빠지면 보통 목록 오류이므로 앱은 이를 빠진 것으로 세지 않습니다 (목록의 다른 분할은 계속 읽습니다). 새 목록을 받아들이면 빠진 분할은 목록에 없는 것으로 세고, 다음 읽기에도 없으면 사라진 것으로 처리합니다. 계속 거부하면 더 많이 빠질 때만 다시 묻습니다. |
| `calendar-refusal-more` (new; appended to `{examples}`) | and {n} more | 외 {n} |
| `calendar-refusal-accept` (button) | Accept the new list | 새 목록 받아들이기 |
| `calendar-refusal-keep` (button) | Keep refusing | 계속 거부 |
| `calendar-refusal-accepted` (reply) | Accepted: the split calendar's new list is applied. The {missing} splits it lacks count as not listed; any still missing at the next read turns gone. | 받아들였습니다: 분할 일정의 새 목록을 적용했습니다. 빠진 분할(수: {missing})은 목록에 없는 것으로 세며, 다음 읽기에도 없으면 사라진 것으로 처리합니다. |
| `calendar-refusal-accepted-later` (reply) | Accepted. The list cannot be read just now; it is applied at the next read (04:15, 12:15 or 20:15 New York). | 받아들였습니다. 지금은 목록을 읽을 수 없어 다음 읽기(뉴욕 시간 04:15, 12:15, 20:15)에 적용합니다. |
| `calendar-refusal-applied` (new, broadcast) | Split calendar: the new list you accepted is applied. | 분할 일정: 받아들이신 새 목록을 적용했습니다. |
| `calendar-refusal-changed` (reply) | Accepted, but the list changed since the question: more listed splits are missing. Those you accepted are applied; a new question follows for the others. | 받아들였지만 질문 이후 목록이 바뀌어 더 많은 예정 분할이 빠졌습니다. 받아들인 부분은 적용했고, 나머지는 새 질문으로 묻습니다. |
| `calendar-refusal-kept` (reply) | Kept refusing: the missing splits are not counted as missing. The list is still read three times a day; you are asked again only if more go missing. To accept later, use the Settings page. | 계속 거부합니다: 빠진 분할은 빠진 것으로 세지 않습니다. 목록은 하루 세 번 계속 읽으며, 더 많이 빠질 때만 다시 묻습니다. 나중에 받아들이려면 설정 페이지를 이용하세요. |
| `calendar-refusal-stale` (reply) | This question is no longer current: {state} | 이 질문은 더 이상 유효하지 않습니다: {state} |
| `calendar-refusal-stale-none` ({state}) | the split calendar is read as usual again. | 분할 일정을 다시 평소대로 읽고 있습니다. |
| `calendar-refusal-stale-newer` ({state}) | a newer question was sent; answer that one. | 더 최근 질문이 있으니 그 질문에 답하세요. |
| `calendar-refusal-ended` (new, broadcast) | Split calendar: the splits that went missing on {date} are listed again or their days have passed; no answer is needed any more. | 분할 일정: 빠졌던 분할이 다시 올라왔거나 날짜가 지났습니다 (시작: {date}). 더 이상 답할 필요가 없습니다. |

Web, `apps/web/src/i18n/en.json` and `ko.json`:

| Key | en | ko |
| --- | --- | --- |
| `settings.bars.state.no-candles` (changed) | Nothing fetched yet | 아직 가져온 캔들 없음 |
| `settings.bars.state.failing` (new) | Fetches failing | 가져오기 실패 중 |
| `settings.splits.refusal` (new) | The newest list lacks {missing} of the {listed} upcoming splits it listed before (since {date}), for example {examples}. They are not counted as missing until you decide. | 최신 목록에서 이전 예정 분할이 빠졌습니다 (빠진 수: {missing}, 이전 목록: {listed}, 시작: {date}). 예: {examples}. 결정할 때까지 빠진 것으로 세지 않습니다. |
| `settings.splits.refusalKept` (new) | You chose to keep refusing on {date}. | 계속 거부하기로 선택함: {date} |
| `settings.splits.refusalAccept` (new) | Accept the new list | 새 목록 받아들이기 |
| `settings.splits.refusalKeep` (new) | Keep refusing | 계속 거부 |
| `settings.splits.refusalStale` (new) | This question is no longer current. | 이 질문은 더 이상 유효하지 않습니다. |
| `settings.splits.refusalLater` (new) | Accepted; the list is applied at the next read. | 받아들였습니다. 다음 읽기에 적용합니다. |
| `settings.decisions.contextLaggingRestarted` (new) | A {ratio} split is recorded for {date}, and this ticker's candles were started again on {restarted}, before it: the candles fetched then may have been adjusted twice. | {date} 분할({ratio})이 기록되어 있는데, 이 종목의 캔들은 그보다 앞선 {restarted}에 다시 시작되었습니다. 그때 가져온 캔들은 두 번 조정되었을 수 있습니다. |

## Request cost

| Source | Requests |
| --- | --- |
| Stored outcome, `failing`, release line, run-list fallback, wording, focus reload, takeover, comparisons | 0 (about 34 small `UPDATE`s per ticker per trading day, decision 1) |
| Run-list fallback (decision 3) | +1 per closed-run ticker per run, only while a run list fails |
| Look back to the last read (decision 17) | 0 extra requests; one longer answer after an outage (at most 180 days) |
| Advance notice after every read (decision 18) | 0 (database only) |
| "Accept" (decision 11) | +1 Nasdaq request per press |

## Lock and concurrency

- **The candle job** is unchanged: one run at a time with its takeover. `recordOutcome` is one statement per ticker inside the run, and an old run
  taken over stops before its next ticker.
- **`released_at`** is cleared only when it still has the value the notice read (decision 6), so a release that lands between the notice's read and
  its clear is kept.
- **The split calendar** reads and the refusal answers go through one queue per process (decision 15). Every write of the refusal state happens
  inside it. The web route and the Telegram press share it.
- **`notifySplitDecisions`** is taken over after 30 minutes (197.1). Its "answers 0 while another runs" rule stays, so the candle run and the
  calendar read never both send one item.
- No run lock is taken by anything here. The gone-entry sender (`sendForGone`) takes each run's lock, as today.

## The smoke

There are two new stories, run by `scripts/e2e.ts` after the IBSC story (step 16), each on its own clock and tickers after IBSC's 2027-10-21.

**Step 17, `scripts/e2e-candle-health.ts` (`checkCandleHealth`).** Ticker `CHLT` on the owner's list, the candle story's fake chart endpoint
(`scripts/e2e-price-bars-kit.ts`), Monday 2027-11-01 to Wednesday 2027-11-03 (EDT). Its rows in `price_bars` and `price_bar_tickers` are deleted at
the end.
1. **Mon.**
   - From 09:03 the fake chart answers 500 to every request.
   - After the 09:03, 09:33 and 10:03 runs, the status route reads `ok`.
   - After the 10:33 run, it reads `failing` with why `request-failed`, and one daily message holds `bars-failing` with `CHLT` (the day's first
     message: the 04:33 run had nothing to say).
   - A status router built anew (as after a restart) answers the same.
   - From 11:03 the chart answers again: state `ok`, `fail_streak` 0, no second message that day.
2. **Tue.**
   - At 08:03 the fake chart answers the past candles at ×2: held `terms-changed`, and the day's message names `CHLT` under `bars-terms-changed`.
   - At 08:33 it answers in the stored terms: released, state `ok`.
3. **Wed.** The 04:33 run's message holds `bars-released` with `CHLT`, exactly once. A run at 05:03 sends nothing, and the row's `released_at` is
   null.

**Step 18, `scripts/e2e-split-calendar-refusal.ts` (`checkSplitCalendarRefusal`).** The split calendar kit's fake list behind the real reader
(`scripts/e2e-split-calendar-kit.ts`), tickers `RFZA` to `RFZM` plus a tracked one (`CHLT`, still on the owner's list), Monday 2027-11-08 to
Tuesday 2027-11-09 (EST). `CHLT`'s entry is dated at least four trading days after 2027-11-09, so the candle run of step 6 looks for no factor of
it. Its `split_calendar` rows, the settings key and `CHLT`'s candle rows (made again by step 6) are deleted at the end.
1. **Mon 04:15.** The list gives 13 upcoming rows, all dated after 2027-11-10 (so none ages out during the story): stored, no state.
2. **Mon 12:15.** The list lacks 8 of them (`CHLT`'s among them) and adds `RFZN`.
   - The result has `held` 8 of 13; `RFZN` is stored; the 8 keep `missed` 0; the read time is stored (R1).
   - One `calendar-refusal-question` message carries two buttons `sc:a:<t1>` and `sc:k:<t1>`, with `CHLT` first among the examples.
3. **Mon 20:15.** The same answer: no second question, and the token stays `t1`.
4. **Keep.** `t1`'s Keep is pressed (through `makeSplitCalendarActions` with the kit's send): reply `calendar-refusal-kept`; the board's
   `refusal.answer` is `keep`.
5. **Tue 04:15.** The list also lacks `RFZA` and `RFZB` (two of the rows not held). The listed upcoming rows not held number 6 (fewer than
   ten), so this is no new mass miss: `RFZA` and `RFZB` gain one miss each as usual, no question is sent, and the state stays `t1`. Growth of a
   state, its new token and the old token's stale reply are unit-tested (decision 9, `apps/server/test/split-calendar-mass-miss.test.ts`).
6. **Tue 08:03.** The candle run's daily message holds `bars-calendar-kept` and no stale line (the reads stored their times).
7. **Stale.** A press with a made-up token replies `calendar-refusal-stale` and changes nothing. `POST /api/split-calendar/refusal` with it answers
   409 `stale`.
8. **Accept.** Accept `t1` (the current token).
   - One read runs at once (`asked` grows by one).
   - The fake list is still step 5's. The 8 accepted keys gain one miss each and are out of the new mass-miss check (R2). The rows left for that
     check are the 4 still listed with `missed` 0 (`RFZA` and `RFZB` now carry a miss), fewer than ten, so no new state forms.
   - The state is gone, with no `calendar-refusal-ended`; the read time is stored; the reply is `calendar-refusal-accepted`. `RFZA` and `RFZB`,
     lacking again, reach two misses and turn gone as usual.
9. **Tue 12:15.** The same list: the 8 turn gone (`missed` 2). `CHLT`'s entry was announced, so one `calendar-split-gone` names it.

The stories that move: none expected.
- The earlier split calendar stories' fake lists hold fewer than ten upcoming rows.
- `MASS_MISS_FROM` is unchanged.
- The kits' fake price-bar repository gains `recordOutcome`, `withSource`, `clearReleased` and `releasedAt`.

Documented in `docs/agentic_dev/testing/e2e-candles.md`, with sections "CHLT: a failing ticker and a recovered one" and "RFZ: the split calendar's
refusal", and rows 17 and 18 in the operator smoke table of `docs/agentic_dev/testing/README.md`. `e2e-candles.md` is at 18,975 bytes; if the two
sections take it over the cap, they go in a new `docs/agentic_dev/testing/e2e-candles-health.md`.

## Agent docs and the design record (the Same change rule)

- **`docs/agentic_dev/shared/candles-job.md`** (23,151 bytes, near the cap) is split.
  - "The daily candle notice", "The notice's day is kept only when a copy was recorded", "barState" and "barWhy" move to a new topic,
    `docs/agentic_dev/shared/candles-health.md` ("Shared: Candle health: stored outcomes, states and the daily notice"). That topic also gets the
    stored outcome and streak, `failing`, the release line, the run-list fallback and the labels.
  - `candles-job.md` keeps the job, with "tickerList and its six callers" and "The counts and lastPriceBarsResult" corrected, and a pointer.
  - The evening section gains decision 8's note.
  - Row added in `docs/agentic_dev/shared/README.md`.
- **`docs/agentic_dev/shared/split-calendar.md`** (24,155 bytes):
  - "A read that lacks most of the listed entries is refused" moves to a new topic, `docs/agentic_dev/shared/split-calendar-refusal.md` ("Shared:
    The split calendar's refusal and the owner's answer": decisions 9 to 15, texts, routes, the state). Row added in the shared index.
  - "Ratio texts", "A complete answer", "Applying an answer" (exempt, `asked_at`), "The repository's reads and marks" (`restore`), "The calendar
    job" (look-back, queue, notice after every read), "The last read and stale" (future time) and "Known limits" are updated.
- **`docs/agentic_dev/shared/split-decisions.md`**: `ratiosDifferTold`, `holdContext`'s `restartedOn`, the takeover of the decision messages.
- **`docs/agentic_dev/shared/candles-ui.md`**: the status route reads the stored outcome; `failing`; the restart route's one-row read; the focus
  reload.
- **`docs/agentic_dev/shared/candles-store.md`**: `price_bar_tickers`' new columns (where the table is described); `release`, `hold` and `restart`
  stamps.
- **`docs/agentic_dev/shared/migrations.md`**: a "0043: the candle tickers' health" section.
- **`docs/agentic_dev/shared/capture-and-bot.md`**: the bot's `sc:` callbacks (one line in the callbacks section).
- **`docs/agentic_dev/shared/settings.md`**: the settings key `splitCalendarRefusal`.
- **Testing docs**: `docs/agentic_dev/testing/e2e-candles.md` (or the new file), `docs/agentic_dev/testing/README.md`,
  `docs/agentic_dev/testing/tools.md` (the demo seed's H, I, the states and the check count).
- **Design record**: one row in `docs/agentic_dev/shared/design-record.md`, "G11b: candle job health and the split calendar reader (191.1, 191.2,
  191.3, 191.5, 191.8, 196.3 to 196.7, 196.10, 196.11, 196.14, 197.1 to 197.9, the mass-miss latch, 194.5 to 194.9, #236's label)". It points to
  this spec, `docs/superpowers/plans/2026-12-10-candle-health.md` and `docs/superpowers/followups/2026-12-10-candle-health-followups.md`.
  - The older followups files (`docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`,
    `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`) mark their lines "changed by G11b", linking the new followups.

## Deploy notes

- **Migration 0043** adds four columns to `price_bar_tickers`, a small table, and the change is quick. The server, the web app and the Telegram
  package change. `IB_ENGINE_VERSION` stays 5.
- Deploy at any time. The new states fill in from the first candle run after the restart (until then rows read as after any restart).
- **The first split calendar read after the deploy** may send the refusal question, if Nasdaq's list is dropping most of its rows at that moment
  (`docker logs <container> 2>&1 | grep 'read refused'` before deploying shows whether it was). Answer it in Telegram or on the Settings page.
- `hold`'s hand-written statement changes: after the deploy, a held ticker (if any) is the first real run of it on `mariadb:11.4`. The log's
  `[price-bars] terms changed, ticker held` line with no SQL error is the check.
- The Korean of the new texts goes to the owner's review (#224).

## Size

About 8 tasks (subagent-sized), one group, in this order:
1. Migration 0043, the repository (`recordOutcome`, `withSource`, `clearReleased`, the `released_at` stamps in `release`, `hold` and `restart`,
   `status(ticker?)`), the fakes; DB and SQL-pin tests.
2. The job: record the outcome, `tickerList` in its own file with `runsFailed` and labels, the run-list fallback; `barState`'s `failing`,
   `barWhy` on the row; the status route on the stored outcome; the restart route's one row; `DailyAnswer.bars` removed; tests.
3. The daily notice: `bars-failing`, `bars-released` with its clear, the `bars-no-candles` wording; tests.
4. The reader: `scaled` and the format check, `fromOf`, the notice after every read, `asked_at` on restore and back from gone, `calendarStale`'s
   future, `ratiosDifferTold`, `holdContext`'s restart, the decisions takeover; tests.
5. The refusal: the state and `judgeRead`, `applyAnswer`'s `exempt`, the queue, the question and its buttons, the bot's `sc:` route,
   `makeSplitCalendarActions` and `answerRefusal`, the replies, the ended and applied broadcasts, the daily lines; tests.
6. The web: the refusal banner and its route, the `failing` label and the neutral label, the restarted context text, the focus reload; tests.
7. The two smoke stories, and the demo seed's H, I and states.
8. The agent docs (the two splits), the followups (the owner's checklist, 191.8's note), the design record.

## Left open

- **What "Keep refusing" keeps** is settled by the controller's call R3: a refused read stores the new entries the list gives, and only the
  missing keys are held back, uncounted (decision 9). Cost if wrong: a broken page's new rows are stored.
- **The question is not repeated** while a state lasts (decision 10). The daily line and the Settings page are the reminders, and there is no daily
  line on weekends.
- **A ticker that starts failing after the day's candle message** is named the next day (decision 2). A release after it is also named the next day
  (decision 6).
- **A hold that never got told** can be told as "recovered" (decision 6).
- **Keys that age out of a refusal** (R1 (c)): a held key leaves the state once its day is before today. From then on it is an ordinary past
  entry, so a later read that lacks it counts its miss and can make it gone; an announced split that did happen can then be told gone a day or two
  after its day (decision 9). A state lasts at most until its latest key's day.
- **196.5** (a quiet fortnight counts as unreadable), **196.7** (an entry over 14 days past never turns gone) and **196.10's** day-passed entry are
  Known limits.
- **197.x left**: the run lists read twice per advance notice; `calendar-no-run` overlapping `split-recorded-none` (G12); `checkLog` validating only
  the shape; the Settings page keeping the old board under a failed re-read's error; no test of `loadSplitBoard` on the real repositories.
- **191.8** is closed with a note. The measurement is in the owner's checklist.
- **G11c** (not touched here): 189.2 to 189.9, 196.8, 196.9, 196.15, 196.16 and the 1.4x line (Q3).
- **Won't fix** (owner's decision 2): 201.11, 201.12, 201.15, 196.1, 196.2, 196.12, 196.13, 191.6, 191.9 to 191.12. **Fixed by #198**: 191.13.
- **Closing list**:
  - **#191**: 191.1 (decision 2), 191.2 (3), 191.3 (1), 191.5 (5), 191.8 (8, closed with a note); "the table does not reload" (7);
    `nyDateTime`'s zone line is not in this group's list and stays open.
  - **#196**: 196.3 and 196.4 (16), 196.6 (17), 196.10 in part (18), 196.11 (18), 196.14 (6, 7), the mass-miss latch (9 to 15); 196.5 and 196.7 as
    Known limits; the collector rows stay for G11c.
  - **#197**: 197.1 (15), 197.2 and 197.3 (19), the code leftovers per decision 20; the test leftovers: the smoke now drives the mass-miss refusal
    (step 18); the rest stay open.
  - **#189**: 189.c, the "recovered" message (6); the rest stay for G11c.
  - **#190** and **#194**: the owner's checklist (22); the demo seed's blocked run (21).
  - **#236**: the `tickerList` label bullet (3).
