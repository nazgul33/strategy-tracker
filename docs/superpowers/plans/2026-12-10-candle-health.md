# Candle job health and the split calendar reader (G11b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ticker whose fetches keep failing reads `failing` and is named; each ticker's last outcome, failed-run streak and release are stored (migration 0043); a failing run list keeps the stored run tickers and every caller logs under its own label; a recovered ticker is named once; the Settings lists reload on focus; the split calendar reader reads `1 : 1,000`, refuses a mostly unreadable list, asks back to the last complete read and tells after every read; a mass-miss refusal stores nothing, asks the owner with two buttons (Telegram and Settings) and ends only when the splits are listed again or he accepts, an Accept applying a fresh read in full; every recorded split an IB run assumes reaches the owner on Telegram; two smoke stories and the demo seed's H, I and states.

**Architecture:** Stored health goes on `price_bar_tickers` (four columns, migration 0043) and is read by the status route and the daily notice. The refusal is one JSON settings value (`splitCalendarRefusal`), judged by a pure `judgeRead` in `apps/server/src/domain/split-calendar-refusal.ts`; reads and answers run one at a time through `inQueue` in `apps/server/src/pipeline/split-calendar.ts`; the question, the broadcasts and `answerRefusal` live in `apps/server/src/pipeline/split-calendar-refusal.ts`; Telegram presses go through `makeSplitCalendarActions` (`apps/server/src/wire/split-calendar-actions.ts`) and the web through `POST /api/split-calendar/refusal`. No change to which candles IB reads, to `packages/strategies` or to `IB_ENGINE_VERSION` (5).

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-10-candle-health-design.md` (head 17cd9ca; the owner's decisions 1 to 7 and the controller's K1 to K5 are binding; this plan never reopens them).

## Measured

Prototype: `git worktree add -b g11b-proto /tmp/opencode/g11b-proto 17cd9ca` (removed after, with its branch; its diff kept at `/tmp/opencode/g11b-proto.diff`, nothing committed). Scratch databases only (`st_g11bproto_<time>` for the DB suite and the smoke, `st_demo_g11bproto` for the seed; dropped after). `st_test.__drizzle_migrations` before and after: 43 rows, md5 of the hashes `e6e3170d62d002590372d47fce671e7e`.

Baseline at 17cd9ca: typecheck clean; `bun test` **8781 pass / 441 skip / 0 fail**; DB suite **9163 pass**; smoke **`e2e OK — 1620 assertions passed`**; demo seed **195 checks passed** (`--at 2026-12-08T10:00:00-05:00`).

The prototype built every server behaviour of decisions 1 to 6, 9 to 11, 13, 15 to 20 and 24 (not the web, not the two new smoke stories), plus a rough demo-seed H, I and states.

1. **Migration 0043 generates cleanly** (`bun run --cwd apps/server db:generate --name price_bar_health` after the schema edit), with no hand edit:
   ```
   ALTER TABLE `price_bar_tickers` ADD `last_outcome` varchar(16);--> statement-breakpoint
   ALTER TABLE `price_bar_tickers` ADD `last_outcome_at` timestamp;--> statement-breakpoint
   ALTER TABLE `price_bar_tickers` ADD `fail_streak` int DEFAULT 0 NOT NULL;--> statement-breakpoint
   ALTER TABLE `price_bar_tickers` ADD `released_at` timestamp;
   ```
2. **The refusal end to end works** on the fakes (`split-calendar-fixture.ts`): 13 stored, a read lacking 8 and adding one is `refused` with nothing stored (no new row, every `missed` 0, the read time unchanged), one question with `sc:a:<token>` naming the tracked ticker first; the same answer again sends no question and keeps the token; Keep answers `kept`, a made-up token `stale`; Accept runs one more fetch, stores the new row, gives the 8 one miss, empties the state; the next read of the same list turns the 8 gone and sends no question. `expectedSplitOf` over the stored rows keeps blocking a run on a held key's ticker on a day weeks after the key's day.
3. **Existing tests that move** (every one is listed again, old → new, in its task): 40 unit/DB failures, all explained — 24 by the `split-recorded-ib` hint and the runs-unknown line (Task 7), 7 by the `bars-no-candles` wording and the two catalogs' key lists (Tasks 3, 5), 3 mass-miss tests (Task 5), 3 by the route's `last` parameter going (Task 2), 1 `ratiosDifferTold` (Task 4), 1 back-from-gone `askedAt` (fake and DB, Task 4), 2 status-row `toEqual`s that gain the four fields (Task 1, type errors). `barState`'s 33 calls in `price-bars-state.test.ts` do **not** move (see departure 4).
4. **Smoke assertions that move: 9**, in 6 files (the spec's "none expected" is wrong): the look-back (196.6) moves 5, the restore's `asked_at` (196.11) 1, the release line (decision 6) 1, the stored outcome (decision 1) 2. With them changed the smoke passed **1620/1620** (count unchanged).
5. **The demo seed:** H, I and the states as the spec writes them pass, but the count is **223, not 207**: the kit helpers the two new runs use (`createRun`, `playDay` → `morningOf`/`closeOf`, one job check each) add 16 checks beside the spec's 12. Two existing aggregate checks change: the runs list holds 9 runs (was 7) and the dashboard 8 active IB runs (was 6). Story I needs the 04:30 job run with the seed's clock (`now`), else the sent row is stamped with the real clock and no candle of the seed's day can follow it.
6. **The agent docs checker passes** with the prototype's code (the `tickerList` re-export keeps the symbol in `apps/server/src/pipeline/price-bars.ts`).

## Where the spec is wrong or silent, and how this plan resolves it

1. **Demo seed count 207** (decision 21): measured 223 (Measured 5). **Resolution:** the count is pinned at 223 in `docs/agentic_dev/testing/tools.md`; Task 10 authorises the two aggregate checks.
2. **Demo story I's clock:** `openStory`'s job deps have no `now`. **Resolution:** story I runs `runIbMorning({ ...st.k.deps(today), now: () => st.k.now() }, { kind: 'early' })` itself.
3. **"The stories that move: none expected"** (The smoke): 9 assertions move (Measured 4). **Resolution:** listed in Tasks 2, 3 and 4.
4. **`barWhy`'s input "becomes the row"** (decision 2): that moves 33 calls of `price-bars-state.test.ts` for no behaviour. **Resolution (departure):** `barState(row, lastFinishedDay, outcome, collected)` keeps its signature, its row gaining an optional `failStreak`; `barWhy(state, outcome)` keeps its signature and answers `failing` too. The route passes `row.lastOutcome`; the notice passes the run's outcome, the value it has just stored, so they cannot differ.
5. **`MASS_MISS_FROM` in `apps/server/src/pipeline/split-calendar.ts`** while `judgeRead` (domain) needs it. **Resolution:** it moves to `apps/server/src/domain/split-calendar-refusal.ts` and is re-exported from the pipeline file.
6. **The question's tracked-first order** needs the candle job's list in the pipeline: a seventh `tickerList` caller. **Resolution:** label `split-calendar refusal`; the doc says "six callers and the question's examples".
7. **Decision 24 path 2** says to announce an `alone` member when `announced(member, day, recentFrom, starts)` says so; `announced` is true for every recent reported member, which would announce every recent alone split, not only those an IB run assumes. **Resolution:** an `alone` member is announced when `starts === null || starts.some((s) => day >= s)` (the `cycleAssumes` test on the starts; starts that cannot be read count as assumed, as in `announced`).
8. **The Accept reply's count** ("the number of splits the list lacked"): the held keys' `missing` may differ from what the fresh read lacked. **Resolution:** the reply names how many listed upcoming keys (stored, `missed` 0) the applied read lacked, each of which gained a miss.
9. **`scripts/e2e.ts` has 304 lines.** **Resolution:** one import and one call: `checkCandleHealth` (step 17) calls `checkSplitCalendarRefusal` (step 18) at its end.
10. **The candle kit's provider has candles up to 2027-11-02 only** (`DAYS` is 200 trading days from 2027-01-19). **Resolution:** `DAYS` grows to 210 (to 2027-11-16); no earlier value moves.
11. **The kit's "restarted server" router goes** (decision 1): keeping it costs nothing and it is now the proof that the stored outcome survives. **Resolution (departure):** `restartedStatus` stays as a fresh `priceBarsRouter(http)`; its two ZZZX assertions change (Task 2).
12. **`e2e-candles.md` (18,975 bytes) plus two sections** lands near the cap. **Resolution:** the two sections go in a new `docs/agentic_dev/testing/e2e-candles-health.md`.
13. **The board guard on the web** (`isBoard`): requiring `refusal` breaks the existing board fixtures. **Resolution:** `refusal` is optional in the guard (absent reads as null).
14. **Closing list:** checked one issue at a time; no issue closes (Task 11 gives the evidence).

## Global Constraints

- One migration, `0043_price_bar_health.sql`, generated, no hand edit; pinned whole in `apps/server/test/migration-sql-price-bar-health.test.ts`. The refusal state uses the `settings` table (key `splitCalendarRefusal`) and adds no migration. `packages/strategies` is not changed; `IB_ENGINE_VERSION` stays 5. Nothing of G11c (189.x, 196.8, 196.9, 196.15, 196.16, the 1.4x line).
- Numbers, exactly: `FAILING_AFTER_RUNS = 4`; `fail_streak` +1 for `failed` and `no-data`, else 0; `MASS_MISS_FROM = 10` with "lacking × 2 > listed"; `FORMAT_CHECK_FROM = 10` with "bad × 2 > rows"; the comma rule `/(\d),(?=\d{3}(?!\d))/g`; `LOOK_BACK_DAYS = 14`, `FIRST_LOOK_BACK_DAYS = 180`; `STUCK_AFTER_MS = 30 * 60 * 1000` for the queue and the decisions takeover; the token is 12 lower-case hex characters; the focus reload at most once per 30 000 ms; five examples, then "and N more".
- Log lines are English only; their prefixes stay (`[price-bars]`, `[split-calendar] read refused: …`, `[split-decisions] …`). The new ones are verbatim from the spec: `[price-bars] outcome not stored:`, `[split-calendar] read refused: the answer lacks X of the Y upcoming entries the last answers listed (held: Z); nothing applied, waiting for the owner`, `[split-decisions] a call from <ISO time> never finished; starting a new one`; run-list labels `${label}: run list failed:` (unchanged), `${label}: owner list failed:`, `${label}: sim list failed:`.
- Texts verbatim from the spec's "Texts" tables (en and ko). No Chinese or Russian characters anywhere. No particle that depends on the last syllable follows a placeholder.
- No source or test file over ~300 lines (`wc -l` every file you grow; split a test into a new file rather than pass 300). `packages/*` never import `apps/*`. Money in bigint myriadths. Schedules in `America/New_York`.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new). An existing assertion that fails and is not listed in your task: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks that touch the server or the scripts also run the DB suite `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (9163 pass at the start, plus the new tests) and the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root: `e2e OK — 1620 assertions passed` until Task 9, which adds steps 17 and 18 (more than 1620). Any other change of the count is a stop-and-ask.
- Agent docs (`AGENTS.md` "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topics ≤ 25,600 bytes, indexes ≤ 8,192; `wc -c` every doc you grow. Topics touched add `docs/superpowers/specs/2026-12-10-candle-health-design.md` (with the decision number) to their `- Spec:` line. Sizes at the start: `docs/agentic_dev/shared/candles-job.md` 23,151, `docs/agentic_dev/shared/split-calendar.md` 24,155, `docs/agentic_dev/shared/splits.md` 23,689, `docs/agentic_dev/shared/split-decisions.md` 23,320, `docs/agentic_dev/shared/capture-and-bot.md` 22,674, `docs/agentic_dev/strategies/ib/split-expected.md` 20,947, `docs/agentic_dev/shared/candles-store.md` 18,057, `docs/agentic_dev/shared/migrations.md` 16,614, `docs/agentic_dev/shared/candles-ui.md` 12,930, `docs/agentic_dev/shared/settings.md` 8,645, `docs/agentic_dev/testing/e2e-candles.md` 18,975, `docs/agentic_dev/testing/tools.md` 6,748, `docs/agentic_dev/testing/README.md` 6,406, `docs/agentic_dev/shared/README.md` 4,752, `docs/agentic_dev/shared/design-record.md` 5,130, `AGENTS.md` 15,409. A heading that moves to another file: fix every link to it (the checker names them; today `#barstate-a-tickers-state`, `#barwhy-why-a-ticker-is-behind-or-has-no-candles`, `#the-notices-day-is-kept-only-when-a-copy-was-recorded` of `candles-job.md` and `#a-read-that-lacks-most-of-the-listed-entries-is-refused` of `split-calendar.md` are linked).
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A ticker held while its streak is 4 or more, or taken off the list mid-streak.** Expected: `terms-changed` and `not-collected` win over `failing` (the order of decision 2). Test in Task 2 (`price-bars-state-failing.test.ts`).
2. **The run lists fail and `withSource('run')` throws too.** Expected: the job serves the list as given, logs `price bars: stored run tickers could not be read:` once, and never throws. Test in Task 2 (`price-bars-job-runs-failed.test.ts`).
3. **`recordOutcome` for a ticker whose row was removed between `ensure` and the record** (a removal check). Expected: no row is made and nothing throws. Test in Task 1 (`db-price-bars-outcome.test.ts`).
4. **The stored refusal is not JSON, or is `''`.** Expected: read as no state; a text that does not parse is logged once per process (the same text again is not logged); `''` is silent. Test in Task 5 (`split-calendar-refusal-state.test.ts`).
5. **Accept pressed twice (Telegram and the web, or a double tap).** Expected: the second press waits in the queue, then finds no state and answers `stale` with "read as usual again"; one fetch only. Test in Task 6 (`split-calendar-answer.test.ts`).

---

### Task 1: Migration 0043 and the repository (decisions 1, 4, 6; 197.4)

**Files:**
- Modify: `apps/server/src/db/schema-price-bars.ts` (`priceBarTickers`), `apps/server/src/db/repos-price-bars.ts` (`status`, `restart`, `tickers.hold`, `tickers.release`, new `tickers.recordOutcome`, `tickers.withSource`, `tickers.clearReleased`), `apps/server/src/domain/repo-types.ts` (`PriceBarStatusRow`, `PriceBarRepo`), `apps/server/test/price-bar-fakes.ts` (`makePriceBarFake`)
- Create (generated): `apps/server/db/migrations/0043_price_bar_health.sql`, `apps/server/db/migrations/meta/0043_snapshot.json`; `apps/server/db/migrations/meta/_journal.json` changes
- Test: `apps/server/test/migration-sql-price-bar-health.test.ts` (new), `apps/server/test/db-price-bars-outcome.test.ts` (new, DB), `apps/server/test/db-price-bars-release.test.ts` (new, DB; `db-price-bars-hold.test.ts` has 233 lines), `apps/server/test/price-bar-fakes-outcome.test.ts` (new)
- Docs: `docs/agentic_dev/shared/candles-store.md` (where `price_bar_tickers` is described: the four columns; `release` stamps `released_at`, `hold` and `restart` clear it; `recordOutcome`, `withSource`, `clearReleased`, `status(ticker?)` in its `Code:` line), `docs/agentic_dev/shared/migrations.md` (a section "0043: the candle tickers' health": four `ADD`s, no hand edit, nothing filled in for old rows, pinned by `apps/server/test/migration-sql-price-bar-health.test.ts`).

**Interfaces:**
- Consumes: `CollectOutcome` (`apps/server/src/market/price-bars.ts`; a type-only import into `repo-types.ts` is fine).
- Produces:

```ts
// apps/server/src/db/schema-price-bars.ts, priceBarTickers, after removalToldOn:
lastOutcome: varchar('last_outcome', { length: 16 }), lastOutcomeAt: timestamp('last_outcome_at', { mode: 'string' }),
failStreak: int('fail_streak').notNull().default(0), releasedAt: timestamp('released_at', { mode: 'string' }),

// apps/server/src/domain/repo-types.ts
interface PriceBarStatusRow { /* existing fields */
  lastOutcome: CollectOutcome | undefined   // undefined for null or a text the outcome list does not know
  lastOutcomeAt: number | null              // epoch ms (read through unix_timestamp, as the other instants)
  failStreak: number
  releasedAt: number | null                 // epoch ms
}
interface PriceBarRepo {
  status(ticker?: string): Promise<PriceBarStatusRow[]>   // with a ticker: `where ticker = ?` (normTicker) on both queries
  tickers: { /* existing */
    recordOutcome(ticker: string, outcome: CollectOutcome): Promise<void>   // one UPDATE: last_outcome, last_outcome_at = now(), fail_streak = fail_streak + 1 for failed/no-data else 0; no row: nothing
    withSource(source: BarSource): Promise<string[]>                         // tickers with that stored source, ascending
    clearReleased(ticker: string, releasedAt: number): Promise<void>         // released_at = null only while unix_timestamp(released_at) * 1000 = releasedAt
  }
}
// release(): NOT_HELD plus released_at = now(); restart(): also released_at = null;
// hold(): the hand-written ON DUPLICATE KEY UPDATE gains `released_at = null` (after held_at's assignment); its INSERT column list is unchanged.
```

- The fake (`makePriceBarFake`) gains the same four fields on its ticker rows (optional, defaulting to null/0), the three methods, `status(only?)`, and the stamps in `release` (`now()`), `hold` and `restart` (null).

**Authorised changes (type errors, no behaviour):**

| File | Test | Old → new |
| --- | --- | --- |
| `apps/server/test/db-price-bars.test.ts` | the status test (`const expected: PriceBarStatusRow[]`) | both rows gain `lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null` |
| `apps/server/test/price-bar-fakes.test.ts` | the status `toEqual` of AAA and BBB | the same four fields added to both rows |

- [ ] **Step 1: Failing tests.**

```ts
// migration-sql-price-bar-health.test.ts (as migration-sql-price-bars.test.ts reads 0027)
test('0043 adds the four health columns to price_bar_tickers, and nothing else') // files === ['0043_price_bar_health.sql']; stmts toEqual the four ALTERs of Measured 1
// db-price-bars-outcome.test.ts (DB-gated like db-price-bars-hold.test.ts)
test('failed and no-data grow the streak; stored and every held outcome reset it')  // failed,no-data,failed -> 3; stored -> 0; failed,gap -> 0; terms-changed/split-pending/splits-changed -> 0
test('the outcome, its time and the streak are read back by status') // lastOutcome 'failed', lastOutcomeAt within 5 s of Date.now(), failStreak 1
test('an unknown stored text reads as undefined') // UPDATE price_bar_tickers SET last_outcome = 'surprise' -> status().lastOutcome undefined
test('recordOutcome for a ticker with no row makes no row and does not throw') // Review Focus 3
test('status(ticker) answers that ticker only, counts included; an unknown ticker answers []')
test('withSource answers the tickers of one source, ascending')
// db-price-bars-release.test.ts
test('release stamps released_at; hold and restart clear it') // hold -> release -> releasedAt near now; hold again -> null; release, then hold+restart -> null
test('clearReleased clears only the value read: a stamp changed in between is kept') // read r1; UPDATE released_at to r1+2s; clearReleased(t, r1) -> still set; clearReleased(t, r2) -> null
// price-bar-fakes-outcome.test.ts: the same rules on the fake (streak, unknown ticker, release/hold/restart stamps, clearReleased by value)
```

- [ ] **Step 2: Run them; they fail** (`bun test apps/server/test/price-bar-fakes-outcome.test.ts`, and the DB ones with `TEST_DATABASE_URL`).
- [ ] **Step 3: Edit the schema, then generate:** `bun run --cwd apps/server db:generate --name price_bar_health` from the repo root. The SQL must equal Measured 1; nothing is edited by hand.
- [ ] **Step 4: Implement the repository, the types and the fake** as in Interfaces; fix the two authorised rows.
- [ ] **Step 5: Docs** (`candles-store.md`, `migrations.md`), `wc -c` both.
- [ ] **Step 6: Verify** typecheck, `bun test`, DB suite (9163 + new), smoke 1620.
- [ ] **Step 7: Commit** `feat: store each candle ticker's last outcome, failed runs in a row and its release (migration 0043)`.

---

### Task 2: The job and the status route on the stored outcome, `failing`, the run-list fallback and labels (decisions 1, 2, 3; 191.1, 191.2, 191.3, #236; 197.4, 197.6)

**Files:**
- Create: `apps/server/src/pipeline/bar-ticker-list.ts`
- Modify: `apps/server/src/pipeline/price-bars.ts` (`tickerList` moves out and is re-exported: `export { tickerList, type TickerList } from './bar-ticker-list'`; `runPriceBars` records each outcome and uses the fallback), `apps/server/src/pipeline/close-tickers.ts` (`coveredTickers` gains `onFailed?: () => void`), `apps/server/src/pipeline/close-catchup.ts` (`liveTickers` gains `onFailed?`), `apps/server/src/wire/price-bars-notice.ts` (`BarState`, `FAILING_AFTER_RUNS`, `barState`, `barWhy`), `apps/server/src/http/routes/price-bars.ts` (`priceBarsRouter`: no `last` parameter; the restart route reads `status(ticker)`), the other callers of `tickerList` (`apps/server/src/wire/split-decisions-notice.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `apps/server/src/pipeline/split-sweep.ts`, `apps/server/src/http/routes/split-calendar.ts`), `apps/server/src/market/price-bars.ts` (`DailyAnswer` loses `bars`), `apps/server/src/wire/price-bars.ts` (`makePriceBarsDeps`'s `fetchDaily` answers `{ splits }`)
- Modify (scripts): `scripts/e2e-price-bars.ts` (`restartedStatus` builds `priceBarsRouter(http)`), `scripts/e2e-price-bars-kit.ts` (the `Story.restartedStatus` comment: a router built anew), `scripts/e2e-price-bars-end.ts` (two assertions)
- Test: `apps/server/test/price-bars-state-failing.test.ts` (new), `apps/server/test/price-bars-job-outcome.test.ts` (new), `apps/server/test/price-bars-job-runs-failed.test.ts` (new), `apps/server/test/http-price-bars.test.ts`, `apps/server/test/http-price-bars-norows.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`, `apps/server/test/http-price-bars-restart.test.ts` (one new test)
- Docs: split `docs/agentic_dev/shared/candles-job.md`: "The daily candle notice", "The notice's day is kept only when a copy was recorded", "barState: a ticker's state" and "barWhy: why a ticker is behind or has no candles" move to a new `docs/agentic_dev/shared/candles-health.md` (`# Shared: Candle health: stored outcomes, states and the daily notice`, `Scope:`, `Read with:`, `Main code:` `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-ticker-list.ts`), which also gets "The stored outcome and the streak", `failing` in barState, and "A failing run list and the labels"; `candles-job.md` keeps the job, renames "tickerList and its five callers" to "tickerList and its six callers" (the six labels, the move to `bar-ticker-list.ts`), corrects "The counts and lastPriceBarsResult" (the memory is the tests' only; the route reads the store), and points to the new topic; row added in `docs/agentic_dev/shared/README.md`; `docs/agentic_dev/shared/candles-ui.md`: the status route reads the stored outcome, `failing`, the restart route's one-row read; fix the links to the moved headings; `docs/agentic_dev/shared/candles-collect.md` if it names `DailyAnswer.bars`.

**Interfaces:**
- Consumes: Task 1's `recordOutcome`, `withSource`, `status(ticker?)`, `PriceBarStatusRow.lastOutcome/failStreak`.
- Produces:

```ts
// apps/server/src/pipeline/bar-ticker-list.ts
export interface TickerList { tickers: { ticker: string; source: BarSource }[]; runsFailed: boolean }
/** runs (via liveTickers(deps, label, onFailed)), then owner, then sim; each once, first source wins; runsFailed: any of the three run lists threw. */
export function tickerList(deps: { repos: LiveRepos }, ownerTickers: () => Promise<string[]>, simTickers: () => Promise<string[]>, label: string): Promise<TickerList>
/** list.tickers as is unless runsFailed; then the stored `run` tickers it lacks are appended with source 'run'. A throwing `stored` is logged `${label}: stored run tickers could not be read:` and the list is used as is. */
export function withStoredRuns(list: TickerList, stored: () => Promise<string[]>, label: string): Promise<TickerList['tickers']>

// apps/server/src/wire/price-bars-notice.ts
export type BarState = 'ok' | 'backfilling' | 'behind' | 'failing' | 'terms-changed' | 'no-candles' | 'not-collected'
export const FAILING_AFTER_RUNS = 4
export function barState(row: Pick<PriceBarStatusRow, 'backfilled30m' | 'newestTradeDate30m' | 'held'> & Partial<Pick<PriceBarStatusRow, 'failStreak'>>,
  lastFinishedDay: ISODate, outcome: CollectOutcome | undefined, collected: boolean): BarState
// order: not-collected, terms-changed, no-candles, backfilling (no candle, no outcome), behind, failing ((failStreak ?? 0) >= 4), backfilling (not marked), ok
export function barWhy(state: BarState, outcome: CollectOutcome | undefined): BarWhy | null   // also answers for 'failing'
```

- Labels: the job `'price bars'`, the status route `'price-bars status'`, the board route `'split-calendar route'`, `notifySplitCalendar` `'split-calendar notice'`, `boardOf` (decisions) `'split decisions'`, the sweep `'split sweep'`. Callers read `.tickers`. Only the job and the status route call `withStoredRuns` (with `repo.tickers.withSource('run')`).
- `runPriceBars`: after each ticker's outcome (a throw counts `failed`), `await priceBars.repo.tickers.recordOutcome(ticker, outcome)` in its own try; a throw is logged `[price-bars] outcome not stored:` with the ticker and changes no count. The token check before each ticker stays where it is.
- The route: `const outcome = row.lastOutcome`; `barState(row, lastFinished, outcome, collected.has(row.ticker))`, `why: barWhy(state, outcome)`. `lastPriceBarsResult` stays (tests read it).

**Authorised changes:**

| File | Test | Old → new |
| --- | --- | --- |
| `apps/server/test/http-price-bars.test.ts` | helper `last` and `getStatus` | `last` goes; `getStatus(f, outcomes)` first runs `await f.bars.priceBarRepo.tickers.recordOutcome(ticker, outcome)` for each entry of `outcomes ?? {}`, then `priceBarsRouter(makeDeps(f))` (every other expectation of the file stays) |
| same | "a ticker with no candle whose newest run failed is no-candles; with no run since the start it is backfilling" | renamed "…no-candles, and a router built anew still reads it so (the outcome is stored)"; `expect(await states(null)).toEqual(['backfilling'])` → `toEqual(['no-candles'])` (no run since the start is covered by the next test, unchanged) |
| `apps/server/test/http-price-bars-norows.test.ts` | the router with outcomes | `priceBarsRouter(deps, () => ({ … outcomes }))` → record each outcome on `t.f.priceBarRepo` first, then `priceBarsRouter(deps)`; the expectation stays |
| `apps/server/test/price-bars-job-sim.test.ts` | "the list is the runs, then the owner list, then the sim tickers…" | `tickerList(…)` gains `'price bars'`; `toEqual([...])` → `toEqual({ tickers: [...same three...], runsFailed: false })` |
| same | "a sim list that throws is logged and counts as none" | same two changes; the `sim list failed` substring check stays |
| same | "not-collected for a sim ticker whose last sim is 60 days old…" | `priceBarsRouter(deps, () => null)` → `priceBarsRouter(deps)` |
| `scripts/e2e-price-bars-end.ts` | step 9, `restartedStatus` states | `['ZZZX', 'backfilling']` → `['ZZZX', 'no-candles']`; label "after a restart ZZZX reads no-candles (its outcome is stored) and CNDC terms-changed" |
| same | step 9, `restartedStatus` why | `?.why === null` → `?.why === 'unknown-symbol'`; label "and the stored outcome still gives the reason" |
| `scripts/e2e-price-bars.ts` | `restartedStatus` | `priceBarsRouter(http, () => null)` → `priceBarsRouter(http)` (label unchanged) |

- [ ] **Step 1: Failing tests.**

```ts
// price-bars-state-failing.test.ts (LAST '2026-12-15'; row(...) as price-bars-state.test.ts builds it, plus failStreak)
test('a streak of 3 is ok, 4 is failing, for a ticker with candles that is not behind') // row('2026-12-15', { failStreak: 3 }) -> 'ok'; 4 -> 'failing'
test('behind wins over failing, and no candle with a streak is no-candles') // row('2026-12-14', { failStreak: 9 }) -> 'behind'; row(null, { failStreak: 9 }), 'failed' -> 'no-candles'
test('terms-changed and not-collected win over failing') // Review Focus 1
test('failing comes before the unmarked backfilling') // row('2026-12-15', { backfilled30m: false, failStreak: 4 }) -> 'failing'
test('barWhy answers failing as behind') // ('failing','failed') -> 'request-failed'; ('failing','no-data') -> 'unknown-symbol'
// price-bars-job-outcome.test.ts (price-bars-job-fixture.ts)
test('one recordOutcome per ticker served, with its outcome; a throwing ticker records failed')
test('a throwing recordOutcome is logged and changes no count') // spy console.error: '[price-bars] outcome not stored:'; result counts as without the throw
test('four failed runs in a row read failing on the status route, with why request-failed; a stored run resets it to ok')
// price-bars-job-runs-failed.test.ts
test('a throwing IB list keeps a stored run ticker served, after the list, logged under price bars') // console.error 'price bars: run list failed:' 'IB'; served order [...list, stored]
test('the status route reads that ticker as collected, not not-collected; its line carries price-bars status')
test('the sweep logs a failing run list under split sweep') // runSplitSweep with a throwing ibRunRepo.list -> 'split sweep: run list failed:'
test('owner and sim list failures carry the label') // `${label}: owner list failed:`, `${label}: sim list failed:`
test('with withSource throwing too, the job serves the list as given and logs once') // Review Focus 2
// http-price-bars-restart.test.ts
test('the restart route reads the one row it restarts') // spy priceBarRepo.status: called once with 'TQQQ'
```

- [ ] **Step 2: Run them; they fail.**
- [ ] **Step 3: Implement** as in Interfaces; drop `DailyAnswer.bars` and fix whatever fake still builds it (typecheck finds them).
- [ ] **Step 4: Apply the authorised changes**; run typecheck, `bun test`, the DB suite and the smoke (1620).
- [ ] **Step 5: Docs** (the split of `candles-job.md`, `candles-health.md`, the shared index row, `candles-ui.md`, links); `wc -c` each.
- [ ] **Step 6: Commit** `feat: candle tickers read failing from the stored outcome; a failing run list keeps the stored run tickers`.

---

### Task 3: The daily candle notice: `bars-failing`, `bars-released` and the neutral wording (decisions 2, 5, 6; 191.5, 196.14/189.c)

**Files:**
- Modify: `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`), `packages/telegram/src/i18n-price-bars.ts` (`bars-no-candles` changed; `bars-failing`, `bars-released` new), `scripts/e2e-split-calendar-kit.ts` (`daily` gains `released?: string[]`), `scripts/e2e-split-calendar.ts` (one assertion)
- Test: `apps/server/test/price-bars-notice-health.test.ts` (new; `price-bars-notice.test.ts` has 268 lines), the authorised ones below
- Docs: `docs/agentic_dev/shared/candles-health.md` (the notice's lines and their order, the release line and its clear).

**Interfaces:**
- Consumes: Task 1 (`status()` rows' `releasedAt`, `failStreak`; `tickers.clearReleased`), Task 2 (`barState` with `failStreak`).
- `notifyPriceBars`: per row of the run (`result.outcomes[row.ticker]` defined): `barState({ ...row }, lastFinished, outcome, true)` (the row carries `failStreak`); `failing` is named like `behind` (not for source `sim`); a row that is not held and has `releasedAt !== null` is named under `released` (any source) and remembered as `{ ticker, at: releasedAt }`; any named list makes the notice worth sending. Lines, in this order: `bars-behind`, `bars-failing`, `bars-terms-changed`, `bars-terms-explained`, `bars-no-candles`, `bars-decisions`, `bars-released` (tickers sorted), then the calendar line. After `recorded >= 1`: set `barNoticeDay`, then `clearReleased(ticker, at)` for each remembered release (a failure is logged `[price-bars] notice failed:` and the rest go on).
- Texts (en/ko verbatim from the spec): `bars-no-candles`, `bars-failing`, `bars-released`.

**Authorised changes:**

| File | Test | Old → new |
| --- | --- | --- |
| `packages/telegram/test/i18n-price-bars.test.ts` | "the English texts are the ones the design words…" | the `bars-no-candles` expected text → `'No price candles have been fetched yet for ZZZ, QQQ1. The Settings page shows why; the app tries again every 30 minutes.'` |
| same | "every text is registered in the catalog…" | the key list gains `'bars-failing'`, `'bars-released'` (sorted); the `['tickers']` placeholder loop gains both |
| `apps/server/test/price-bars-notice.test.ts` | "a ticker that never gets a first candle is reported on the first day…"; "a ticker with no candle whose run answered stored…" | the literal `No price candles could be fetched for X. Check the symbol on the Settings page; the app tries again every 30 minutes.` → `No price candles have been fetched yet for X. The Settings page shows why; the app tries again every 30 minutes.` |
| same | "the three lines in one message…" | `lines[2]` `toStartWith('No price candles could be fetched for DDD.')` → `toStartWith('No price candles have been fetched yet for DDD.')` (and its ko literal, if any, to the spec's ko) |
| `apps/server/test/price-bars-notice-decisions.test.ts` | "the lines in one message: behind, unexplained, explained, no candles, decisions, stale" | the no-candles literal as above |
| `apps/server/test/price-bars-job-stuck.test.ts` | "the old run, when it resumes, serves no further ticker…" | the `notice` literal as above |
| `scripts/e2e-split-calendar.ts` | step "the split is announced (the calendar lists it…), then the day's message…" | `daily({ explained: ['SPC', 'SPE'], items: ['SPD'] })` → `daily({ explained: ['SPC', 'SPE'], items: ['SPD'], released: ['SPA'] })` (SPA's hold was released that run); label gains ", and SPA's release" |

- [ ] **Step 1: Failing tests** (`price-bars-notice-health.test.ts`).

```ts
test('one bars-failing line names a ticker of the run with a streak of 4; a sim ticker is not named')
test('a released ticker is named once: the next day it is not named again') // releasedAt set -> line; after a recorded copy releasedAt null
test('no copy recorded (no chat, failing notification insert) keeps the stamp: named again the next day')
test('a stamp changed between the read and the clear is kept') // clearReleased spy shows the old value; the fake row's new stamp stays
test('a sim ticker is named on the release line')
test('the lines in order: behind, failing, terms-changed, explained, no-candles, decisions, released')
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Apply the authorised changes.**
- [ ] **Step 5: Verify** typecheck, `bun test`, DB suite, smoke 1620. **Step 6: Docs** (`candles-health.md`). **Step 7: Commit** `feat: the daily candle message names failing and recovered tickers, and words "nothing fetched" neutrally`.

---

### Task 4: The reader and the small comparisons (decisions 16 to 20; 196.3, 196.4, 196.6, 196.10, 196.11, 197.1, 197.2, 197.3, 197.8)

**Files:**
- Modify: `packages/market-data/src/split-calendar.ts` (`scaled`, `parseSplitCalendar`, new `FORMAT_CHECK_FROM`), `apps/server/src/pipeline/split-calendar.ts` (`fromOf` new and exported; `runSplitCalendar` uses it and calls `notifySplitCalendar(deps, today)` after a failed read), `apps/server/src/db/repos-split-calendar.ts` (`restore` and the back-from-gone update clear `asked_at`), `apps/server/test/split-calendar-fakes.ts` (the same), `apps/server/src/domain/split-calendar-read.ts` (`calendarStale`: a read time later than now is stale), `apps/server/src/domain/split-decisions.ts` (`ratiosDifferTold` strict; `candidates(i, restartException = true)`; `holdContext` passes false; `HoldExplanation`'s `lagging` gains `restartedOn?: ISODate`), `apps/server/src/wire/split-decisions-notice.ts` (`notifySplitDecisions` takeover)
- Modify (scripts): `scripts/e2e-split-calendar-ib.ts`, `scripts/e2e-split-calendar-ibsz.ts`, `scripts/e2e-split-calendar.ts`, `scripts/e2e-split-calendar-more.ts` (assertions below)
- Test: `packages/market-data/test/split-calendar-format.test.ts` (new; the existing file has 250 lines), `apps/server/test/split-calendar-job-reach.test.ts` (new), `apps/server/test/split-calendar-cases.ts` (two new shared cases: restore, back from gone), `apps/server/test/split-calendar-notice-after-fail.test.ts` (new), `apps/server/test/split-decisions-takeover.test.ts` (new), `apps/server/test/split-decisions-context.test.ts` (new), `apps/server/test/split-decisions-notice-restored.test.ts` (new)
- Docs: `docs/agentic_dev/shared/split-calendar.md` ("Ratio texts", "A complete answer", "Applying an answer" (asked_at), "The repository's reads and marks" (restore), "The calendar job" (look-back, the notice after every read), "The last read and stale" (future time), "Known limits" (196.5, 196.7, 196.10's day-passed entry), and the "Its `asked_at` stays" sentence goes); `docs/agentic_dev/shared/split-decisions.md` (`ratiosDifferTold`, `holdContext`'s `restartedOn`, the takeover).

**Interfaces:**

```ts
// packages/market-data/src/split-calendar.ts
export const FORMAT_CHECK_FROM = 10
// scaled(text): reads text.trim().replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
// parseSplitCalendar: `bad` counts rows whose fields are not strings, an empty symbol, a date that is not a real day, or a ratio parseSplitRatio cannot read
// (1-for-1 is not bad and is left out as today; an over-long symbol is not bad and is left out as today); data.rows.length >= 10 && bad * 2 > rows.length -> null

// apps/server/src/pipeline/split-calendar.ts
/** The earlier of today-14 and (NY day of readAt)-14, never before today-180; today-180 when `empty` or readAt is missing or not a time. */
export function fromOf(today: ISODate, readAt: string | undefined, empty: boolean): ISODate

// apps/server/src/domain/split-decisions.ts
export function ratiosDifferTold(askedAt: number | null, split: Pick<PriceSplitRow, 'recordedAtMs'>): boolean  // askedAt > recordedAtMs
// HoldExplanation lagging: { kind: 'lagging'; effectiveOn; numerator; denominator; restartedOn?: ISODate } — set only by holdContext, for a candidate the restart exception would drop
```

- `notifySplitDecisions`: `running: { token: object; startedAt: number } | null`; a call while one runs answers 0 unless `Date.now() - running.startedAt > 30 min`, then it logs `[split-decisions] a call from <ISO> never finished; starting a new one` and takes over; `finally` clears `running` only when it still holds its own token.

**Authorised changes:**

| File | Test | Old → new |
| --- | --- | --- |
| `apps/server/test/split-decisions.test.ts` | "Ratios differ › is told when the entry was asked about at or after the record…" | renamed "…asked about after the record (strictly)…"; `e.askedAt = 10_000` → `expect(await told()).toBe(false)`; add `e.askedAt = 11_000` → `true` before the `20_000` line |
| `apps/server/test/split-calendar-cases.ts` | "an entry that comes back from gone loses the marks that it was announced and told gone…" | renamed "…announced, told gone and asked…"; `askedAt: goneRow!.askedAt` → `askedAt: null` (fake and DB both run it) |
| `scripts/e2e-split-calendar-ib.ts` | "the next read asks 14 days back, tells nothing again and counts no miss" | `list.asked.at(-1) === addDays(d2, -14)` → `=== addDays(d1, -14)`; label "the next read asks 14 days before the last complete read (d1), tells nothing again and counts no miss" |
| same | "the read of the first day tells of the new entry only, from 14 days back" | `=== addDays(d1, -14)` → `=== '2027-02-03'` (14 days before the IBSX story's last read, 2027-02-17); label "…from 14 days before the last complete read" |
| `scripts/e2e-split-calendar-ibsz.ts` | "the 04:15 read of day 3 sees the entry and tells nothing again" | `addDays(z3, -14)` → `addDays(z2, -14)` (the 20:15 read of day 2 was the last complete one) |
| `scripts/e2e-split-calendar.ts` | "the table is not empty (the Infinite Buying half's rows): a read asks 14 days back" | label only → "…: with no stored read time (the candle story cleared it) a read asks 180 days back" |
| same | "the first read of the story stores 6 rows and tells of 4…" | `addDays(d1, -14)` → `addDays(d1, -180)` |
| same | "the next read tells nothing again and the day's run has nothing to say" | `addDays(d2, -14)` → `addDays(d1, -14)` |
| `scripts/e2e-split-calendar-more.ts` | "a restored entry is not told again: its mark stays" | `run.msgs.length === 0 && w.told(…) === before + 1` → `same(run.msgs, [notSeen('SPD', 2, 1, d2)]) && w.told(notSeen('SPD', 2, 1, d2)) === before + 2`; label "a restored entry is told again: the restore cleared its mark" |

- [ ] **Step 1: Failing tests.**

```ts
// split-calendar-format.test.ts
test('a thousands separator is read') // parseSplitRatio('1 : 1,000') -> {1,1000}; '1,000 : 1' -> {1000,1}; '1 : 10,000.5' -> {2, 20001}; '1,5 : 1' -> null
test('ten rows with six bad is not the list; five bad is read') // parseSplitCalendar -> null / 5 rows
test('nine rows all bad but one are read as now') // -> 1 row
test('a 1-for-1 row and an over-long symbol are not bad')
// split-calendar-job-reach.test.ts (split-calendar-fixture.ts, today 2026-12-16)
test('a read time 30 days old asks from 44 days back; 300 days old asks 180; none asks 180') // t.asked.at(-1) '2026-11-02', '2026-06-19', '2026-06-19'
test('a read time today asks 14 days back')
test('a future read time is stale') // calendarStale('2026-12-17T09:15:00Z', FOUR_15) -> true
// split-calendar-cases.ts (shared by the fake and the DB)
test('restore clears asked_at with dismissed_at')
test('an entry back from gone has asked_at cleared') // (the authorised case above covers it on the existing data)
// split-calendar-notice-after-fail.test.ts
test('a failed read still tells an untold entry a failed broadcast left') // first read: send throws -> not marked; second read: fetch throws -> told once, marked; no request beyond the failing fetch
// split-decisions-takeover.test.ts
test('a hung call is taken over after 30 minutes, and the old call ending does not free the new one') // fake clock via Date.now spy
test('a call within 30 minutes of a running one answers 0')
// split-decisions-context.test.ts
test('a restarted hold has no explanation but its context is the lagging split with restartedOn') // holdExplanation null; holdContext { kind: 'lagging', …, restartedOn }
// split-decisions-notice-restored.test.ts
test('a restored entry\'s not-seen item is sent again')
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Apply the authorised changes.**
- [ ] **Step 5: Verify** typecheck, `bun test`, DB suite, smoke 1620. **Step 6: Docs.** **Step 7: Commit** `fix: the split calendar reader reads thousands separators, refuses a mostly unreadable list, asks back to the last read and tells after every read`.

---

### Task 5: The refusal: state, judgement, queue, question and daily lines (decisions 9, 10, 12, 13, 15; Q2, O1, O2)

**Files:**
- Create: `apps/server/src/domain/split-calendar-refusal.ts`, `apps/server/src/pipeline/split-calendar-refusal.ts`
- Modify: `apps/server/src/pipeline/split-calendar.ts` (`inQueue`, `readCalendar`, `runSplitCalendar`, `SplitCalendarResult`, `MASS_MISS_FROM` re-exported), `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`: the refusal lines), `packages/telegram/src/bot.ts` (`buildSplitCalendarRefusalKeyboard`), `packages/telegram/src/i18n-split-calendar.ts` (the `calendar-refusal-*` keys), `packages/telegram/src/i18n-price-bars.ts` (`bars-calendar-refused`, `bars-calendar-kept`)
- Test: `apps/server/test/split-calendar-mass-miss.test.ts` (rewritten), `apps/server/test/split-calendar-refusal.test.ts` (new), `apps/server/test/split-calendar-refusal-state.test.ts` (new), `apps/server/test/split-calendar-refusal-ib.test.ts` (new), `apps/server/test/split-calendar-queue.test.ts` (new), `apps/server/test/price-bars-notice-refusal.test.ts` (new), `packages/telegram/test/bot-refusal-keyboard.test.ts` (new)
- Docs: new `docs/agentic_dev/shared/split-calendar-refusal.md` (`# Shared: The split calendar's refusal and the owner's answer`; decisions 9 to 15 as built, the state, the texts' keys, the queue; "## Known limits" with decision 9's five lines and the question not repeated), row in `docs/agentic_dev/shared/README.md`; `docs/agentic_dev/shared/split-calendar.md`: "A read that lacks most of the listed entries is refused" moves out (a one-line pointer stays in "The calendar job", which also names `inQueue` and the `refused` result); `docs/agentic_dev/shared/settings.md` (the key `splitCalendarRefusal`); `docs/agentic_dev/strategies/ib/split-expected.md` (one sentence in the block's section: a held entry under a refusal stays open and keeps blocking, linking the refusal topic); `docs/agentic_dev/shared/candles-health.md` (the two lines replace the stale and never-read lines).

**Interfaces:**

```ts
// apps/server/src/domain/split-calendar-refusal.ts
export const SPLIT_CALENDAR_REFUSAL = 'splitCalendarRefusal'
export const MASS_MISS_FROM = 10
export interface RefusalState { token: string; since: string; keys: string[]; listed: number; missing: number; askedAt: string | null; answer: null | 'keep' | 'accept'; answeredAt: string | null }
/** null for no key or ''; a text that does not parse (or lacks token/keys) is logged `[split-calendar] the refusal state cannot be read; taken as none:` once per distinct text per process, and is null. */
export function readRefusal(settings: Record<string, string>): RefusalState | null
export type ReadJudgement =
  | { kind: 'apply'; ended: RefusalState | null; accepted: RefusalState | null }
  | { kind: 'refuse'; state: RefusalState; opened: boolean; lacking: number; listed: number }
/** Decision 9's four steps in order: answer 'accept' -> apply (accepted); a state with a held key not answered -> refuse (missing refreshed, same token, opened false);
 *  a state with every key answered -> ended, then step 4; step 4: listed >= 10 and lacking*2 > listed -> refuse with a new state (keys = the lacking keys sorted, token(), since now, askedAt null, answer null, opened true); else apply. */
export function judgeRead(i: { state: RefusalState | null; listed: readonly { ticker: string; effectiveOn: string }[]; answered: ReadonlySet<string>; now: Date; token: () => string }): ReadJudgement
/** Up to five keys as { ticker, effectiveOn }: tracked tickers first, then by day, then ticker. */
export function examplesFrom(keys: readonly string[], tracked: readonly string[]): { ticker: string; effectiveOn: string }[]

// apps/server/src/pipeline/split-calendar.ts
export type SplitCalendarResult = 'off' | 'failed' | 'refused' | { rows: number; announced: number }
/** Runs `job` when the call before it has finished; when that one started more than STUCK_AFTER_MS ago, logs `[split-calendar] a read from <ISO> never finished; not waiting for it` and runs now. Token-guarded like runPriceBars: a late finish of a stuck job never clears a newer one. */
export function inQueue<T>(job: () => Promise<T>): Promise<T>
/** One read, not queued (callers queue it): fromOf; fetch (a throw -> notifySplitCalendar(deps, today), 'failed'); listedKeys; judgeRead;
 *  refuse -> refused(...), log line, notifySplitCalendar, notifySplitDecisions, 'refused';
 *  apply -> goneBefore, applyAnswer, read time, applied(...), sendForGone, notifySplitCalendar, notifySplitDecisions. `lacked`: the listed keys the applied answer lacked (0 when refused or failed). */
export function readCalendar(deps: DayDeps, pressed: boolean): Promise<{ result: SplitCalendarResult; lacked: number }>
export const runSplitCalendar = (deps: DayDeps): Promise<SplitCalendarResult> => inQueue(async () => (await readCalendar(deps, false)).result)

// apps/server/src/pipeline/split-calendar-refusal.ts
export const newToken = (): string            // randomBytes(6).toString('hex')
/** Stores the state; when state.askedAt is null, broadcasts calendar-refusal-question (kind 'split-calendar-refusal', extra { reply_markup: buildSplitCalendarRefusalKeyboard(token, labels) }) and, when a copy was recorded, stores askedAt. */
export function refused(deps: DayDeps, state: RefusalState, today: ISODate): Promise<void>
/** accepted -> state removed (set to ''), and when !pressed one calendar-refusal-applied broadcast; ended -> state removed, one calendar-refusal-ended ({date} = NY day of since). */
export function applied(deps: DayDeps, j: Extract<ReadJudgement, { kind: 'apply' }>, pressed: boolean): Promise<void>

// packages/telegram/src/bot.ts
export function buildSplitCalendarRefusalKeyboard(token: string, labels: { accept: string; keep: string }): { inline_keyboard: [[{ text: string; callback_data: `sc:a:${string}` }, { text: string; callback_data: `sc:k:${string}` }]] }
```

- The question's `{examples}`: `examplesFrom(state.keys, tracked)` as `TICKER YYYY-MM-DD` joined by `, `, plus ` ${t('calendar-refusal-more', { n })}` when more keys exist; `tracked` from `tickerList(deps, splitCalendar.ownerTickers, sims, 'split-calendar refusal')`. `{missing}` = state.missing, `{listed}` = state.listed.
- A removed state is `settings.set(SPLIT_CALENDAR_REFUSAL, '')`. Every state write happens inside the queue.
- `notifyPriceBars`: reads `readRefusal(await deps.splitCalendar.settings.getAll())`; a state is a reason to send; its line replaces the stale/never line: `bars-calendar-kept` when `answer === 'keep'`, else `bars-calendar-refused` (`{date}` = NY day of `since`, `{missing}`, `{listed}`).
- Texts (en/ko verbatim from the spec): every `calendar-refusal-*` key and `bars-calendar-refused`, `bars-calendar-kept`.

**Authorised changes:**

| File | Test | Old → new |
| --- | --- | --- |
| `apps/server/test/split-calendar-mass-miss.test.ts` | the whole file | rewritten as decision 9's seven tests (below). Of the old six: "10 stored and 5 lacking is applied…", "9 stored and all lacking is applied…" and "only the entries dated today or later count…" keep their expectations; "10 stored and 6 lacking is failed…" → `'refused'` with a state of the 6 keys and the new log line `…lacks 6 of the 10 upcoming entries the last answers listed (held: 6); nothing applied, waiting for the owner`; "an entry that already missed…" → `'refused'`, same new line; "a failed read leaves the board as it was…" → `'refused'`, the read time unchanged |
| `packages/telegram/test/i18n-split-calendar.test.ts` | "both languages have every key…" | the key list gains the twelve `calendar-refusal-*` keys (sorted) |
| `packages/telegram/test/i18n-price-bars.test.ts` | "every text is registered…" | the key list gains `'bars-calendar-kept'`, `'bars-calendar-refused'`; their placeholders `['date', 'listed', 'missing']` and `['date', 'missing']` |

- [ ] **Step 1: Failing tests.**

```ts
// split-calendar-mass-miss.test.ts (rewritten; split-calendar-fixture.ts, today 2026-12-16)
test('the first mass miss stores nothing and opens a state with the lacking keys and one question') // no new row, every missed 0, read time unchanged; state.keys = the 6; askedAt set; one send with extra.reply_markup sc:a:<token>, sc:k:<token>
test('the same answer again keeps the state and its token, refreshes missing, and asks nothing')
test('a read that lacks one held key, even one dated before today, is refused') // clock moved past the key's day
test('a read listing every held key closes the state with one calendar-refusal-ended and is applied')
test('listing every held key but dropping most of the others replaces the state: a new token, a new question')
test('with the answer accept the read skips the check, every missing split gains one miss, the read time is stored and the state is gone; the next read lacking the same splits opens no state; one lacking ten or more others does')
test('an acceptance stored by a press whose read failed is applied by the next complete read, with one calendar-refusal-applied')
// + the three applied tests kept from the old file
// split-calendar-refusal.test.ts
test('the question names five examples, tracked first, then by day, and "and N more"') // 12 keys, tracked T9 -> 'T9 …, T0 …, …' + ' and 7 more'
test('a question that reached nobody is asked again by the next refused read') // first broadcast with failing insert and no chat recorded -> askedAt null; next read sends it
test('the daily candle message is not part of a refused read') // runSplitCalendar sends only the question
// split-calendar-refusal-state.test.ts
test('readRefusal: no key and \'\' are null and silent; bad JSON is null and logged once per text') // Review Focus 4
test('judgeRead is pure: a state answered accept applies; 30 days later a state still refuses when its keys are missing')
// split-calendar-refusal-ib.test.ts
test('an IB run on a held entry\'s ticker is blocked split-expected on the entry\'s day and later while refused reads continue') // expectedSplitOf over cal.rows
test('a provider\'s split recorded near it unblocks the run') // answeredBy within three trading days -> null
// split-calendar-queue.test.ts
test('two reads started together apply one after the other: one miss each, never two applies interleaved')
test('a call behind one hung for 31 minutes runs, with one log line') // Date.now spy
// price-bars-notice-refusal.test.ts
test('an unanswered state gives bars-calendar-refused and no stale line, and makes the notice worth sending')
test('a kept state gives bars-calendar-kept; an accepted one not yet applied gives bars-calendar-refused')
// bot-refusal-keyboard.test.ts
test('the keyboard is one row: accept sc:a:<token>, keep sc:k:<token>')
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Apply the authorised changes.**
- [ ] **Step 5: Verify** typecheck, `bun test`, DB suite, smoke 1620 (no smoke list holds ten upcoming rows). **Step 6: Docs.** **Step 7: Commit** `feat: a split calendar read that drops most of its splits is refused, stored as a state, and asked about`.

---

### Task 6: The owner's answer: `answerRefusal`, the Telegram buttons and the web route (decisions 11, 14, 15)

**Files:**
- Create: `apps/server/src/wire/split-calendar-actions.ts`
- Modify: `apps/server/src/pipeline/split-calendar-refusal.ts` (`answerRefusal`, `RefusalAnswer`), `packages/telegram/src/bot.ts` (`BotDeps.onSplitCalendarAnswer`, the `sc:` branch), `apps/server/src/http/routes/split-calendar.ts` (`GET` gains `refusal`; `POST /split-calendar/refusal`), `apps/server/src/http/app.ts` (`HttpDeps.answerRefusal?`), `apps/server/src/main.ts` (wiring)
- Test: `apps/server/test/split-calendar-answer.test.ts` (new), `apps/server/test/wire-split-calendar-actions.test.ts` (new), `apps/server/test/http-split-calendar-refusal.test.ts` (new), `packages/telegram/test/bot-split-calendar.test.ts` (new, as `bot-choice-buttons.test.ts` drives a callback)
- Docs: `docs/agentic_dev/shared/split-calendar-refusal.md` (the buttons, the replies, the route, the wiring), `docs/agentic_dev/shared/capture-and-bot.md` (one line in the callbacks section: `sc:` presses, buttons taken off first, handled before the parked-screenshot check), `docs/agentic_dev/shared/split-calendar.md` (the board's `refusal` field in the route section, if the route is described there).

**Interfaces:**

```ts
// apps/server/src/pipeline/split-calendar-refusal.ts
export type RefusalAnswer = { result: 'accepted'; missing: number } | { result: 'accepted-later' } | { result: 'kept' } | { result: 'stale'; none: boolean }
/** In the queue: no state or another token -> stale (none: no state); keep -> answer 'keep', answeredAt (a second Keep answers the same);
 *  accept -> answer 'accept', answeredAt stored first, then readCalendar(deps, true): an object result -> { accepted, missing: lacked }, else accepted-later. */
export function answerRefusal(deps: DayDeps, token: string, kind: 'accept' | 'keep'): Promise<RefusalAnswer>

// apps/server/src/wire/split-calendar-actions.ts
export function makeSplitCalendarActions(deps: { answer: (token: string, kind: 'accept' | 'keep') => Promise<RefusalAnswer>; send: (chatId: string, text: string) => Promise<void>; lang: Lang }):
  { onSplitCalendarAnswer(chatId: string, cbData: string): Promise<void> }
// cbData /^sc:([ak]):([0-9a-f]{12})$/ else nothing; replies in the pressing chat: calendar-refusal-accepted {missing} | -accepted-later | -kept |
// calendar-refusal-stale {state: t(none ? 'calendar-refusal-stale-none' : 'calendar-refusal-stale-newer')}. Never throws (a failure is logged '[split-calendar] answer failed:').

// packages/telegram/src/bot.ts
interface BotDeps { /* … */ onSplitCalendarAnswer?(chatId: string, cbData: string): Promise<void> | void }
// callback branch, after cs: and before `blocked`: data.startsWith('sc:') -> editMessageReplyMarkup() (a failure logged '[bot] removing the split calendar question buttons failed:'), then onSplitCalendarAnswer

// apps/server/src/http/app.ts
interface HttpDeps { /* … */ answerRefusal?: (token: string, kind: 'accept' | 'keep') => Promise<RefusalAnswer> }
// GET /split-calendar: refusal: null | { token, since, listed, missing, examples: examplesFrom(keys, the board's tracked), answer, answeredAt }
// POST /split-calendar/refusal { action: 'accept' | 'keep', token: 12 hex }: 200 { result: 'accepted' | 'accepted-later' | 'kept' }; 409 { error: 'stale' }; 400 { error: 'invalid-body' }; 503 { error: 'off' } without answerRefusal
```

- `main.ts`: `let answerSplitCalendar: ((token, kind) => Promise<RefusalAnswer>) | null = null` before the bot (as `dailyChanged`); the bot gets `onSplitCalendarAnswer` from `makeSplitCalendarActions({ answer: (tk, k) => answerSplitCalendar ? answerSplitCalendar(tk, k) : Promise.resolve({ result: 'stale', none: true }), send, lang: digestLang })`; after `dayDeps`: `answerSplitCalendar = (tk, k) => answerRefusal(dayDeps, tk, k)`; `createApp` gets `answerRefusal: (tk, k) => answerRefusal(dayDeps, tk, k)`. `wc -l apps/server/src/main.ts` stays ≤ 225.

- [ ] **Step 1: Failing tests.**

```ts
// split-calendar-answer.test.ts (split-calendar-fixture.ts; a refusal opened first)
test('keep stores the answer and its time; a second keep answers kept again')
test('accept stores the answer, runs one fresh read at once, applies it in full and answers accepted with the count it lacked') // t.asked grows by 1; missing 8 each missed 1; state ''; no calendar-refusal-applied
test('accept whose read fails answers accepted-later; the next complete read applies it with one calendar-refusal-applied')
test('a made-up token is stale (newer); no state is stale (none)')
test('accept pressed twice: the second waits, then is stale with none; one fetch only') // Review Focus 5
// wire-split-calendar-actions.test.ts
test('each answer replies its text in the pressing chat; bad data does nothing')
// http-split-calendar-refusal.test.ts
test('the board carries refusal with five examples, the tracked first') ; test('null without a state')
test('accept and keep answer 200 with their result'); test('a stale token is 409 stale'); test('a bad body is 400'); test('without answerRefusal it is 503 off')
// bot-split-calendar.test.ts
test('an sc: press takes the buttons off, then calls onSplitCalendarAnswer, even while a screenshot is parked')
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Verify** typecheck, `bun test`, DB suite, smoke 1620. **Step 5: Docs.** **Step 6: Commit** `feat: the owner answers a refused split calendar in Telegram or on the Settings page`.

---

### Task 7: Every split an IB run assumes reaches the owner (decision 24, O3)

**Files:**
- Modify: `apps/server/src/market/splits.ts` (an `alone` member that an IB run assumes is announced; the log line `… with no stored price before it; no notice` only when it stays quiet; the `RecordedContext.alone` comment), `apps/server/src/wire/split-notice.ts` (`makeSplitNotice`: the runs-unknown fallback), `packages/telegram/src/i18n.ts` (`split-recorded-ib` changed, `split-recorded-runs-unknown` new; keep the file ≤ 300 lines)
- Test: `apps/server/test/split-recorder-announce.test.ts`, `apps/server/test/split-recorder-alone.test.ts`, `apps/server/test/split-notice-hint.test.ts` (new), `apps/server/test/ib-orders-split-button.test.ts` (new; `apps/server/test/ib-day-assumed-split.test.ts` is its model), the authorised ones
- Docs: `docs/agentic_dev/shared/splits.md` ("The split notice": the run line's way to answer, the line for runs that cannot be listed, an `alone` member an IB run assumes being announced; the failed broadcast not retried, the orders message's channel).

**Interfaces:**
- In the recorder's member loop: for an `alone` member, `announce = (await readStarts()) === null || starts.some((s) => write.effectiveOn >= s)` (one read per call, as now); `ctx.alone` stays true; the "no notice" log only when `ctx.alone && !ctx.announce`.
- `makeSplitNotice`: when the runs cannot be listed, the text is `${renderSplitRecordedHead(head, lang)}\n${t('split-recorded-runs-unknown', lang)}`.
- Texts (en/ko verbatim): `split-recorded-ib`, `split-recorded-runs-unknown`.

**Authorised changes:** in each test below, every expected `split-recorded-ib` line (en `IB runs assume it until you answer: <list>.`, ko `IB 런은 답하기 전까지 분할을 가정합니다: <list>.`) gains the hint sentence of the spec (en ` Answer on the run's page, or with "Split as assumed" under its next orders message.`, ko ` 런 페이지에서 답하거나, 다음 주문 메시지 아래의 "가정대로 분할" 버튼으로 답하세요.`); write it through a constant or `t('split-recorded-ib', …)` so the apostrophe needs no escaping. Measured: these and no others fail.

| File | Tests |
| --- | --- |
| `apps/server/test/split-notice.test.ts` | "names the IB runs and the MR and VR runs…", "stores one notification of kind price-split…", "tickers are compared trimmed…", "the notice in Korean", the four "the IB runs by their answer…" tests and "the three lines in Korean"; and "when the {mr,vr,ib} runs cannot be listed, the head line is sent alone…": `[['c1', HEAD]]` and the row's `text: HEAD` → `` `${HEAD}\n${RUNS_UNKNOWN}` `` (`RUNS_UNKNOWN` the en text), label "…the head line and the runs-unknown line are sent…" |
| `apps/server/test/split-notice-near-owner.test.ts` | "the line comes last, after the run lines, and in Korean" |
| `apps/server/test/split-notice-affected.test.ts` | "an IB run whose latest cycle began after the split…", "a cycle that cannot be read keeps the run…", "the older line closes the notice…", and "a notice whose runs cannot be listed keeps the refreshed head and the amendment head" (each head gains `\n${RUNS_UNKNOWN}`) |
| `packages/telegram/test/splits.test.ts` | `IB_EN`, `IB_KO` and the literals of "IB runs that already answered…" and "a run name that looks like a placeholder…" (covers the seven `renderSplitRecorded` tests) |

- [ ] **Step 1: Failing tests.**

```ts
// split-recorder-announce.test.ts (new tests)
test('a split 15 trading days old dated on the IB run\'s latest cycle start is announced; one day before it, with no other reason, is quiet')
test('a paused run counts like an active one')
// split-recorder-alone.test.ts (new tests)
test('an alone split that an IB run\'s cycle assumes is announced (refreshed false); one before every cycle stays silent with its log line')
test('an alone split with starts that cannot be read is announced')
// split-notice-hint.test.ts
test('the IB line carries the answer hint; the runs-unknown fallback carries its line, en and ko')
// ib-orders-split-button.test.ts
test('after a split notice whose sends all fail, the run\'s next orders message explains the assumed split and carries its button') // send throws for the notice; next 04:30: the orders text holds the split's explanation; extra.reply_markup has callback_data `ib:s:<runId>:<day>`
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Apply the authorised changes.**
- [ ] **Step 5: Verify** typecheck, `bun test`, DB suite, smoke 1620 (`scripts/e2e-ib-split-amend.ts` builds its line with `t(...)`, so it follows). **Step 6: Docs** (`splits.md`, `wc -c`: ≤ 25,600). **Step 7: Commit** `feat: every recorded split an IB run assumes is told, with how to answer it`.

---

### Task 8: The web: the refusal banner, `failing`, the neutral label, the restarted context, the focus reload (decisions 2, 5, 7, 14, 19)

**Files:**
- Create: `apps/web/src/components/SplitCalendarRefusal.tsx`, `apps/web/src/components/SplitCalendarRefusal.test.tsx`, `apps/web/src/components/hooksFocus.test.tsx`
- Modify: `apps/web/src/api.pricebars.ts` (`PriceBarState` gains `'failing'`), `apps/web/src/components/PriceBarHold.tsx` (the why line also for `failing`), `apps/web/src/api.splitcalendar.ts` (`SplitBoardDto.refusal?`, `RefusalDto`, `HoldExplanationDto` lagging `restartedOn?`, `splitCalendarApi.answerRefusal`), `apps/web/src/components/SplitDecisions.tsx` (`contextLaggingRestarted`), `apps/web/src/components/hooks.tsx` (`useRefreshOnFocus`), `apps/web/src/pages/Settings.tsx` (the banner above the split table; `useRefreshOnFocus(() => setRefresh((n) => n + 1))`), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/PriceBarsStatus.test.tsx`, `apps/web/src/components/SplitDecisions.test.tsx`, `apps/web/src/api.splitcalendar.test.ts` (new tests)
- Docs: `docs/agentic_dev/shared/candles-ui.md` (`failing`, the neutral label, the focus reload), `docs/agentic_dev/shared/split-calendar-refusal.md` (the banner), `docs/agentic_dev/shared/split-decisions.md` (the restarted context text), `docs/agentic_dev/shared/web-shell.md` only if it lists the hooks.

**Interfaces:**

```ts
// apps/web/src/api.splitcalendar.ts
export interface RefusalDto { token: string; since: string; listed: number; missing: number; examples: { ticker: string; effectiveOn: string }[]; answer: null | 'keep' | 'accept'; answeredAt: string | null }
// SplitBoardDto gains `refusal?: RefusalDto | null` (isBoard accepts it absent, null or an object)
answerRefusal(action: 'accept' | 'keep', token: string): Promise<'accepted' | 'accepted-later' | 'kept' | 'stale'>  // 409 'stale' -> 'stale'; other errors throw ApiError

// apps/web/src/components/hooks.tsx
/** Calls `bump` when the window gains focus or the document turns visible, at most once per `minGapMs`. */
export function useRefreshOnFocus(bump: () => void, minGapMs = 30_000): void

// apps/web/src/components/SplitCalendarRefusal.tsx
export function SplitCalendarRefusal(props: { refusal: RefusalDto; onChanged: () => void }): JSX.Element
// settings.splits.refusal {missing,listed,date,examples}; after keep also settings.splits.refusalKept {date} and only the Accept button;
// buttons off while a request runs; 'stale' -> settings.splits.refusalStale then onChanged(); 'accepted-later' -> settings.splits.refusalLater; done -> onChanged()
```

- Web texts (en/ko verbatim): `settings.bars.state.no-candles` (changed), `settings.bars.state.failing`, `settings.splits.refusal`, `settings.splits.refusalKept`, `settings.splits.refusalAccept`, `settings.splits.refusalKeep`, `settings.splits.refusalStale`, `settings.splits.refusalLater`, `settings.decisions.contextLaggingRestarted`.

**Authorised changes:**

| File | Test | Old → new |
| --- | --- | --- |
| `apps/web/src/components/PriceBarsStatus.test.tsx` | the test reading `cells('AAA')[6]` for `no-candles` | `'Nothing fetched: check the symbol'` → `'Nothing fetched yet'` |

- [ ] **Step 1: Failing tests.**

```tsx
// hooksFocus.test.tsx
test('a focus event bumps once'); test('two focus events within 30 s bump once'); test('visibilitychange to visible bumps; to hidden does not')
// PriceBarsStatus.test.tsx (new tests)
test('a failing row reads "Fetches failing" with "The requests to the provider fail."')
// SplitCalendarRefusal.test.tsx
test('the question with five examples and both buttons'); test('after keep: the kept line and only Accept')
test('buttons are off while a request runs'); test('stale shows the stale line and reloads the board'); test('accepted-later shows its line')
// SplitDecisions.test.tsx (new test)
test('a lagging context with restartedOn reads contextLaggingRestarted with {ratio}, {date}, {restarted}')
// api.splitcalendar.test.ts (new tests)
test('a board without refusal is still a board; with one it is passed through'); test('answerRefusal maps 200 and 409')
```

- [ ] **Step 2: Run; they fail.** **Step 3: Implement.** **Step 4: Verify** typecheck, `bun test`. **Step 5: Docs.** **Step 6: Commit** `feat: Settings shows failing candles, the split calendar's refusal with its two buttons, and reloads on focus`.

---

### Task 9: The smoke stories (steps 17 and 18)

**Files:**
- Create: `scripts/e2e-candle-health.ts` (`checkCandleHealth`), `scripts/e2e-split-calendar-refusal.ts` (`checkSplitCalendarRefusal`)
- Modify: `scripts/e2e.ts` (one import, one call after `checkIbSafeCandles`: `await checkCandleHealth(ctx, dayDeps, httpDeps, repos, sent, db.$client)`), `scripts/e2e-price-bars-kit.ts` (`DAYS` 200 → 210; `BASE` gains `CHLT: 180`; `Provider.fail: Set<string>` — a ticker in it is answered 500 for every chart request)
- Docs: new `docs/agentic_dev/testing/e2e-candles-health.md` (`# Testing: Candle health and the split calendar's refusal in the smoke`; sections "CHLT: a failing ticker and a recovered one" and "RFZ: the split calendar's refusal"), rows 17 and 18 in the operator smoke table of `docs/agentic_dev/testing/README.md` (and the new file's row), link from `docs/agentic_dev/testing/e2e-candles.md`.

**Interfaces:**
- Consumes: everything above. `checkCandleHealth` builds its own kit with `makeKit(dayDeps, repos, pool)` (`scripts/e2e-price-bars-kit.ts`) but run lists filtered to nothing (`only(…, () => false)` on all three), `barTickers` set to `chlt` (`PUT /settings`), and **no `splitCalendar`** on the step-17 deps (no stale line can join the message); it ends by calling `checkSplitCalendarRefusal(c, kit, …)`, then deleting CHLT's `price_bars`/`price_bar_tickers` rows, the RFZ/CHLT `split_calendar` rows and the settings key `splitCalendarRefusal`, and restoring `barTickers` and the HTTP clock.
- Step 18's deps add `splitCalendar: calendarDeps(repos, list)` (`scripts/e2e-split-calendar-kit.ts`), the presses go through `makeSplitCalendarActions({ answer: (tk, k) => answerRefusal(deps, tk, k), send, lang: 'en' })` and `POST /api/split-calendar/refusal` through the HTTP app with `httpDeps.answerRefusal` set for the step.
- Step 17 timeline (EDT): Mon 2027-11-01 04:33 (stored, nothing to say), 08:03 (60d backfill: marked), then `fail.add('CHLT')`: 09:03, 09:33, 10:03 → status `ok`; 10:33 → `failing`, why `request-failed`, one daily message with `bars-failing` for CHLT; a fresh `priceBarsRouter(http)` answers the same; `fail.delete`: 11:03 → `ok`, `fail_streak` 0, no second message. Tue 08:03 `scale.set('CHLT', { before: Tue, factor: 2 })` → held, the day's message `bars-terms-changed` CHLT; `scale.delete`, 08:33 → released, `ok`. Wed 04:33 → one message holding `bars-released` with CHLT; 05:03 → nothing; `released_at` null.
- Step 18 timeline (EST, Mon 2027-11-08, Tue 2027-11-09): as the spec's steps 1 to 9; `CHLT`'s entry dated 2027-11-16 (≥ four trading days after Tue), the RFZA–RFZM entries dated 2027-11-11 to 2027-11-23; Mon 12:15 lacks 8 (CHLT among them) and adds `RFZN`.

- [ ] **Step 1: Write the two story files** with the spec's assertions (every bullet of The smoke's steps 17 and 18 is one `c.ok`; exact texts through `t(...)`).
- [ ] **Step 2: Run the smoke**; record the new count `N` (> 1620).
- [ ] **Step 3: Docs** (`e2e-candles-health.md` with `N`, the README rows). `wc -c`.
- [ ] **Step 4: Verify** typecheck, `bun test`, DB suite. **Step 5: Commit** `test: smoke steps for a failing and recovered ticker and the split calendar's refusal`.

---

### Task 10: The demo seed: H, I and the states (decision 21; 194.5 to 194.9)

**Files:**
- Create: `scripts/demo-seed-splits.ts` (`storyH`, `storyI`, `seedStates`, `verifySplits`)
- Modify: `scripts/demo-seed.ts` (`main`: stories `[…, storyG, storyH, storyI]`, then `await seedStates(s)`, then `verify` and `verifySplits`; the header comment names H, I and the states), `scripts/demo-seed-verify.ts` (two aggregate checks)
- Docs: `docs/agentic_dev/testing/tools.md` (H, I, the states, what a server started on the seed does with them, the count **223**; `Code:` gains `scripts/demo-seed-splits.ts` (`storyH`, `storyI`, `seedStates`, `verifySplits`)).

**Interfaces:**
- `storyH(s)`: `openStory(s, 'DEMOH', …)`, `createRun(st, s.P(3))`, `playDay` on P(3) (`firstBuy`), P(2), P(1) (`mainOnly`); `s.repos.splitCalendarRepo.applyAnswer('nasdaq', addDays(today, -14), [DEMOH today 1 : 10 (n 1, d 10), DEMOA addTradingDays(today, 5) 2 : 1])`; the 04:30 job of today (`st.k.job(today)`) → `skipped === 1`.
- `storyI(s)`: as H's three days, then `runIbMorning({ ...st.k.deps(today), now: () => st.k.now() }, { kind: 'early' })` (Measured 5) with `st.pre[today]` set → `sent === 1`; `sentOn(st, today)`'s take-profit price `tp`; `priceBarRepo.tickers.ensure('DEMOI', 'run')` and `store('DEMOI', '30m', [04:00, 04:30, 05:00 pre candles], today, '')`, every close = the previous close, the 05:00 high = `tp + 100n`, the others' high = close + 100n (G11a's guard passes). The instants are New York wall times of `today` (the seed's `--at` may be in either offset: work out the offset, do not hard-code −05:00).
- `seedStates(s)`: `barTickers` = `DEMOX,DEMOY`; both ensured `owner`, two regular candles of P(1) stored, 30m marked; `hold('DEMOX', { compared: 12, differed: 12, factorPpm: 2_000_000, through: P(1) })`; four `recordOutcome('DEMOY', 'failed')`; the refusal state: 12 keys `DEMOR0`…`DEMORB` (hex suffix) dated `today + 10 + i`, `listed` 15, `missing` 12, token `a1b2c3d4e5f6`, `askedAt` = since = the seed's instant, unanswered; no `split_calendar` rows for them.
- `verifySplits(s, made)`: the spec's twelve checks (board DEMOH `waiting`; day log `skipped` on today; `plan.blocked === 'split-expected'` with the entry's day and 1 : 10; DEMOA `upcoming`; I's `plan.early[0]` `why 'assumed'`, `seen.session 'pre'`, `seen.at` = today 05:00 New York as ISO; DEMOI `backfilling` or `ok` with `count30m` 3; DEMOX `terms-changed` with `factorPpm` 2 000 000; the board's `prices-changed` for DEMOX; DEMOY `failing` / `request-failed`; `refusal.missing === 12` with five examples; `judgeRead` 30 days later still `refuse`; `judgeRead` with answer `accept` → `apply` with `accepted`).

**Authorised changes:**

| File | Check | Old → new |
| --- | --- | --- |
| `scripts/demo-seed-verify.ts` | "the runs list holds the seven runs" | `list.length === 7` → `=== 9`, "…the nine runs" |
| same | "dashboard: six active IB runs, closes up to date" | `ibGroup.runs.length === 6` → `=== 8`, "dashboard: eight active IB runs…" |

- [ ] **Step 1: Write the module and wire it.** **Step 2: Run** `bun scripts/demo-seed.ts st_demo_g11b --at 2026-12-08T10:00:00-05:00` from the repo root: `223 checks passed` (195 + 16 kit checks + 12); drop `st_demo_g11b` after. Also run it once with an `--at` in summer time (for example `2027-06-08T10:00:00-04:00`) to prove the candle instants. **Step 3: Docs** (`tools.md`, count 223). **Step 4: Verify** typecheck, `bun test`. **Step 5: Commit** `feat: the demo seed shows a run blocked by a listed split, an early take-profit seen by a candle, a stopped and a failing ticker and a refused calendar`.

---

### Task 11: Followups, the design record and the closing list

**Files:**
- Create: `docs/superpowers/followups/2026-12-10-candle-health-followups.md`
- Modify: `docs/agentic_dev/shared/design-record.md` (one line: "G11b: candle job health and the split calendar reader (191.1, 191.2, 191.3, 191.5, 191.8, 196.3 to 196.7, 196.10, 196.11, 196.14, 197.1 to 197.9, the mass-miss latch, 194.5 to 194.9, #236's label)" → the spec, this plan, the followups), `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md` and `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` (each line G11b changed is marked "changed by G11b" with a link to the new followups), `docs/agentic_dev/shared/candles-job.md` (decision 8's note and query in "The evening candles and the provider's cut", if Task 2 did not).

**The followups file holds:**
- **Deploy notes**, verbatim from the spec's "Deploy notes".
- **Departures** from the spec: this plan's "Where the spec is wrong or silent" 1 to 13, one line each, and whatever the build adds.
- **Known limits**: decision 9's five, the question not repeated, a ticker failing or released after the day's message named the next day, a hold never told told as recovered, 196.5, 196.7, 196.10's day-passed entry, the split notice's failed broadcast not retried.
- **Left open**: "MR and VR split pause" (the next group, owner's decision 4); #252 (a failed split notice send is not retried); G11c's items (189.2 to 189.9, 196.8, 196.9, 196.15, 196.16, the 1.4x line); 197.x left (run lists read twice, `calendar-no-run` vs `split-recorded-none` (G12), `checkLog`, the old board under a failed re-read, no `loadSplitBoard` test on the real repositories); `nyDateTime`'s zone line (#191); won't fix (owner's decision 2).
- **For the owner: checks by eye**: #190's nine points and #194's lists, each with its log line, query or page (#190.2 and #190.9 from `price bars:` lines; #190.8 is decision 8's query; #194.1 `docker logs <container> 2>&1 | grep '\[split-calendar\]'`), the browser look at the demo seed's H, I, DEMOX, DEMOY and the refusal banner, the Korean of the new texts (#224).
- **Measured**: this plan's Measured section, plus the final counts (unit, DB, smoke `N`, demo seed 223).
- **The PR's issue list**, checked with `gh issue view N --json body` one issue at a time (done at planning, 2026-12-10; recheck before the PR). **None closes**; the PR says "Refs" for each and the merge adds a comment of what G11b covered:
  - **#189**: covered 189.c (the recovered line); open: every G11c guard item, `store`'s deadlock retry test, REPEATABLE READ.
  - **#190**: an owner's checklist; open until he ticks it.
  - **#191**: covered 191.1, 191.2, 191.3, 191.5, the table reload, 191.8 (note); won't fix 191.6, 191.9 to 191.12; fixed 191.13 (#198); open: `nyDateTime`'s zone line.
  - **#194**: covered the demo seed's blocked run; open: the real-list and browser checks (owner's checklist).
  - **#196**: covered 196.3, 196.4, 196.6, 196.10 in part, 196.11, 196.14, the mass-miss latch; known limits 196.5, 196.7; won't fix 196.1, 196.2, 196.12, 196.13; open: 196.8, 196.9, 196.15, 196.16 and the 1.4 line (G11c).
  - **#197**: covered 197.1, 197.2, 197.3, the restart route's one-row read, `DailyAnswer.bars`, `calendarStale`, the hand-written `hold` kept (checked at deploy), the smoke's mass-miss refusal; open: run lists read twice, overlapping texts, `checkLog`, the old board, the `loadSplitBoard` test, the other smoke gaps, the 07:00 retry test.
  - **#236**: covered the `tickerList` label bullet; open: every other bullet.

- [ ] **Step 1: Write the followups and the record lines.** **Step 2: Verify** `bun test` (the docs checker). **Step 3: Commit** `docs: candle job health and the split calendar reader (G11b) followups and design record`.
