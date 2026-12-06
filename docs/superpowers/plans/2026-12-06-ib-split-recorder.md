# The split recorder and its notices (G3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every split the provider reports is recorded sooner or later, every stored daily price before a recorded provider's split is on the basis its row describes (a day the refresh left out and a ratio the provider later changes included), a group of splits is recorded whole or not at all, the owner hears once about the splits that matter now, and no price request waits without limit on Telegram.

**Architecture:** Migration `0040` adds the shared table `price_split_pending`. The split repositories move to `apps/server/src/db/repos-price-splits.ts` and gain `recordGroup` (one transaction per group: rows, `adjustHistoryBefore`, `adjustBarsBefore`, the bars, the pending rows) and `priceSplitPendingRepo`. The recorder (`apps/server/src/market/splits.ts`, with its rules in a new `apps/server/src/market/split-group.ts`) reads the pending rows on every call, writes a group with one `recordGroup`, amends a ratio the provider changed, decides per member whether it is announced, and hands `RecordedContext` to the `onRecorded` chain (merge, notice, after-split). Then the notice's texts, the after-split resend on a corrected ratio, a 10:45 daily sweep job, `recordOwner`'s plain insert, the smoke, the demo seed and the docs; two conditional removals last.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY (Telegram), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md` (head d13cfb5; the owner's decisions D1 to D6 and the controller's calls are binding; this plan never reopens them).

## How the blast radius was measured

Baseline on this branch (`main` bdf4782 plus the spec only), measured first in a throw-away worktree: `bun run typecheck` clean; `bun test` **7952 pass / 394 skip / 0 fail** (8346 tests, 800 files); DB suite **8299 pass / 0 fail**; smoke **`e2e OK — 1417 assertions passed`**.

A throw-away prototype (`git worktree add -b ib-g3-proto /tmp/opencode/ib-g3-proto` from d13cfb5; removed with `git worktree remove --force` and its branch deleted, nothing committed) applied at once and minimally the server-side rules: the `price_split_pending` schema and the generated migration; `recordGroup` (rows, history and candle adjustment, amendment, `kept_apart` cleared, pending rows deleted) and the pending repository, real and fake; the recorder rewritten (pending rows read and joined by the hour rule, groups in one call, the left-out days, amendments, the announce rule per member, `quiet`, the summary); the recorder called on empty lists by `fetchCloseOutcome`, the bar cache (gap pieces quiet) and the collector; `RecordedContext` through the merge, the notice (announce, the cycle and `createdAt` drops, `none-affected`, the refreshed and amended heads, `older`) and the after-split step; `parseSplits`, `ibCloseAt`, `recordOwner`'s plain insert, `makeSend`'s limit. **The DB suite and the smoke ran against a scratch database `st_proto_19462` created for it and dropped after; `st_test` was never given 0040** (checked: `st_test` has 40 applied migrations and no `price_split_pending` table). The demo seed ran as `st_demo_ib_g3proto` and was dropped.

| Run | Result under the prototype |
| --- | --- |
| typecheck | clean after the mechanical changes below (34 `onRecorded`-step calls that passed a boolean, 2 test lambdas; grammY's `AbortSignal` type, see "Cannot be built" 4) |
| `bun test` | 7921 pass / 31 fail, of which 4 are prototype artifacts (the docs checker's `recordWithBars` symbol, three catalog tests over placeholder Korean texts) |
| the same, after the setup patches of this plan (the fixture spy and the injected failures moved from `record` to `recordGroup`) | 2 recorder tests left failing, both subjects the spec removes ("Cannot be built" 5, R3 and R8 below) |
| DB suite (on `st_proto_19462`) | 8275 pass / 24 fail: the same unit failures; no DB-only failure (`recordOwner`'s plain insert passes `apps/server/test/db-price-splits-owner.test.ts`) |
| smoke (on a scratch database of `st_proto_19462`'s server) | **`e2e OK — 1417 assertions passed`**: no existing smoke assertion changes |
| demo seed | **195 checks passed** (`st_demo_ib_g3proto`, dropped after) |

A first prototype pass made the old `priceSplitRepo.record(split, [], null)` a one-member `recordGroup` (so it also adjusted the stored closes): **15 tests failed** (`ib-pending-days`, `ib-cycle-days`, `ib-assumed-prices`, `ib-day-assumed-split`, `ib-day-assumed-fills`, `ib-split-jump` and others), all fixtures that seed closes already on the new basis and then write the provider's row. Hence "Cannot be built" 1.

The failing existing assertions by cause (each listed again, with old → new, in the task that changes it):

| Cause (task) | Assertions |
| --- | --- |
| The recorder writes through `recordGroup` and adjusts a left-out day (Task 4) | `apps/server/test/split-recorder.test.ts` 'warns once when the refresh does not cover …' :44; `apps/server/test/split-recorder-quiet.test.ts` 'ignores a split already recorded …' :22; one test replaced (R3, 'a failed read of the stored days counts as pending': its read is gone, 157.4); four setups move from `record` to `recordGroup` (no assertion changes) |
| The recorder is called on every answer (Task 5) | 14: `apps/server/test/price-bars-guards.test.ts` :52, :88, :89, :123, :184; `apps/server/test/price-bars-hold.test.ts` :191; `apps/server/test/price-bars-hold-repro.test.ts` :67; `apps/server/test/price-bars-hold-agree.test.ts` :261; `apps/server/test/price-bars-calendar-factor.test.ts` :166; `apps/server/test/wire-price-bars.test.ts` :68; `apps/server/test/close-splits.test.ts` :86, :90; `apps/server/test/bars-splits.test.ts` :38, :66; plus (by the spec's own test) `apps/server/test/split-recorder-quiet.test.ts` 'an empty report makes no read at all' :42 |
| A corrected ratio (Task 7) | one test replaced (R8, `apps/server/test/split-recorder-answer.test.ts` 'a reported split whose recorded ratio differs is left alone, with one warning') |
| `[splits]` before the notice's log lines (Task 8, by grep) | 3: `apps/server/test/split-notice.test.ts` :172, :199; `apps/server/test/split-notice-near-owner.test.ts` :58 |
| Mechanical, no expectation changes | `onRecorded` steps take `RecordedContext` (Task 4: 16 calls in `apps/server/test/split-notice.test.ts`, 9 in `apps/server/test/split-notice-calendar.test.ts`, 2 in `apps/server/test/split-notice-near-owner.test.ts`, 7 in `apps/server/test/ib-split-merge.test.ts`, the lambdas of `apps/server/test/http-ib-owner-split.test.ts` :199 and `apps/server/test/split-recorder-fixture.ts` :42); `cycleStarts` added to the 14 test, 2 script and 1 `main.ts` constructions of `makeSplitRecorder` (Task 6) |

No Telegram, web or smoke text changes for an existing assertion: `SplitRecordedView.refreshed` is optional and absent reads as true (55 existing `renderSplitRecorded` calls stay), and the smoke's notices are all recent splits.

## Where the spec cannot be built as written, and how this plan resolves it

1. **`record` cannot simply "become" `recordGroup`.** `priceSplitRepo.record(split, [], null)` is called 139 times in 58 test files as "the provider's row, with the stored prices already on its basis"; a `record` that adjusts the stored closes failed 15 tests (measured above). **Resolution:** `recordGroup` is new and is the recorder's only write; `record` stays on `PriceSplitRepo` with today's behaviour (no adjustment of `price_history`, `exists` for any provider's row), documented as the single-row write of tests and fixtures; it gains only the `kept_apart` reset (#228), as every provider's write must. Its `lastCloseRef` goes with Task 16 if that task is built.
2. **Migration pinning.** The spec's decision 12 says the migration needs no `migration-sql` test (nothing is edited by hand); the controller asks for one. **Resolution:** Task 1 pins `0040` whole in a new `apps/server/test/migration-sql-price-split-pending.test.ts` (stronger, harmless).
3. **An MR or VR run's `createdAt` "read as a New York day".** `createdAt` is a `TIMESTAMP` read with `dateStrings` in the database session's zone, which the app does not know. **Resolution:** Task 8 drops an MR or VR run when `createdAt.slice(0, 10) > effectiveOn` (the stored date is after the split day). With a UTC session, a run created on the split day after 19:00/20:00 New York is also dropped; it began after that day's open, so it assumes nothing anyway. A missing `createdAt` keeps the run.
4. **grammY's signal type.** `Api.sendMessage(chat_id, text, other?, signal?)` types `signal` as the `abort-controller` shim's `AbortSignal`, which the global `AbortSignal.timeout(...)` is not assignable to (measured: TS2322 in `apps/server/src/main.ts` and `apps/server/test/send.test.ts`). At run time grammY accepts any object with `addEventListener` (`validateSignal` in grammY's `out/core/client.js`). **Resolution:** `MessageApi.sendMessage(chatId, text, other?, signal?: unknown)`; `makeSend` passes `AbortSignal.timeout(timeoutMs)`.
5. **Two recorder tests whose subject the spec removes.** 'a failed read of the stored days counts as pending' (`apps/server/test/split-recorder.test.ts` :91) tests the refresh's `listForTicker` read, which 157.4 removes: replaced in Task 4 by 'the recorder never reads the stored rows'. 'a reported split whose recorded ratio differs is left alone, with one warning' (`apps/server/test/split-recorder-answer.test.ts` :92) is replaced in Task 7 by the amendment.
6. **The sweep's "always tries every pending row".** `RecordSplits` gets only `{ quiet?: boolean }` in the spec. **Resolution:** `RecordSplitsOptions = { quiet?: boolean; retryAll?: boolean }`; the sweep passes `retryAll: true`.
7. **An amendment's ratio parts.** "Old over new, in lowest terms" multiplies two ratios: its parts can reach 10^12, while `adjustBarsBefore`'s whole-number SQL is sized for parts of at most 10^6 (`MAX_SPLIT_PART`; a price of 10^10 times 2 × 10^12 passes BIGINT). **Resolution:** `amendmentRatio` throws when a reduced part exceeds `MAX_SPLIT_PART`; the group rolls back and stays pending, logged (no real split pair comes near it).
8. **"A refresh answer covering the day … no longer lists the split".** A refresh asks up to the last finished day, so a pending split dated today is never in its answer. **Resolution (Task 5):** a pending row is dropped only when `refreshFrom < day && day <= lastFinished`, the answer does not list the day and this call's request did not report it; a pending row that was the group's head and is dropped leaves the group with the answer's other unrecorded splits (none: nothing is written).
9. **`last_tried_at` against the app's clock.** The spec has the database stamp `now()`; the recorder compares with its own clock. **Resolution:** the repository reads `unix_timestamp(last_tried_at) * 1000` as `lastTriedAtMs` (as `recordedAtMs`), the recorder compares with `deps.now?.() ?? new Date()`. In the smoke (story clock in 2027) every stored row reads as old enough; the hour rule is pinned in unit tests on the fake.
10. **A joined split that fails is stored with `quiet: true`.** "`quiet` is whether the call that first reported the split was quiet"; a joined split was not reported. **Resolution:** its pending row stores `quiet: true`, so it stays judged as a joined one when it is later retried.

## Builder's calls

- **Files.** New: `apps/server/src/db/repos-price-splits.ts` (`getPriceSplitRepos`: `priceSplitRepo`, `priceSplitPendingRepo`, `amendmentRatio`), `apps/server/src/domain/repo-types-splits.ts` (the split row and repository types, re-exported by `apps/server/src/domain/repo-types.ts`), `apps/server/src/market/split-group.ts`, `apps/server/src/wire/split-cycles.ts` (`cycleStartsOf`), `apps/server/src/wire/ib-after-split-amend.ts` (`resendAfterAmendment`), `apps/server/src/pipeline/split-sweep.ts`, `packages/telegram/src/i18n-splits.ts` (`SPLITS_CATALOG`: `packages/telegram/src/i18n.ts` is at 281 lines), `apps/server/test/price-split-fakes.ts` (the fake moves out of `apps/server/test/day-fakes.ts`, which re-exports `makePriceSplitFake`), `apps/server/test/recorded-ctx.ts` (`ctxOf`).
- **The smaller change of decision 9:** `getBarRepos` returns `{ priceHistoryRepo, barCoverageRepo }`; `getRepos` spreads `...getPriceSplitRepos(db)`. Only `apps/server/src/db/repos.ts` and `apps/server/test/db-bar-coverage-lock.test.ts` call `getBarRepos`, neither for splits. `apps/server/src/db/repos-price-splits.ts` imports `upsertBarRows`, `SPLIT_BAR_CHUNK`, `isDeadlock`, `deadlockBackoffMs` (and from Task 11 `isDuplicateKey`) from `apps/server/src/db/repos-bars.ts`, which exports them; no import goes the other way.
- `DayRepoSurface` and `HttpRepoSurface` gain `priceSplitPendingRepo: PriceSplitPendingRepo` (the fakes of `apps/server/test/day-fakes.ts` and `apps/server/test/http-fakes.ts` carry it; `apps/server/test/http-fakes.ts` also returns the store as `pendingSplits`).
- `SplitRecordedView.refreshed?: boolean` (absent: true), `amendedFrom?`, `older?`, `noneAffected?` are optional; the notice always sets them.
- `cycleStarts` is a required dependency of `makeSplitRecorder`; `SplitNoticeDeps.repos.ibCycleRepo` is required (`main.ts` and the kits pass the real repos object, which has it).
- `makeIbAfterSplit`'s step takes `ctx?: Pick<RecordedContext, 'amendedFrom'>` (optional: its many direct test calls stay).
- The recorder's clock: `SplitRecorderDeps.now?: () => Date`.
- Agent docs: the pending table and the sweep get a new topic file, `docs/agentic_dev/shared/split-pending.md`, with a row in `docs/agentic_dev/shared/README.md` (so `docs/agentic_dev/shared/splits.md`, 13 KB, keeps room for the recorder's new rules).
- New DB tests go to new files (`apps/server/test/db-price-splits.test.ts` is at 154 lines): `apps/server/test/db-price-splits-group.test.ts`, `apps/server/test/db-price-split-pending.test.ts`.
- The smoke's IB step is a new file `scripts/e2e-ib-split-amend.ts`, run last by `scripts/e2e-ib-stories.ts` (the IB steps become ten); the recorder story is `scripts/e2e-split-recorder.ts`, called by `scripts/e2e-split-calendar.ts` after `checkSplitCalendarMore`.

## Global Constraints

- "No file over ~300 lines: `apps/server/src/db/repos-bars.ts` is at 240, `apps/server/src/domain/repo-types.ts` at 331 (decision 9 moves the split parts out of both), `apps/server/src/market/splits.ts` at 149 (the group rules go to a sibling)." `wc -l` every file you grow, tests included; new tests go in sibling files.
- "Money and prices in bigint myriadths; ratios compared by cross-multiplication; every price adjustment written into SQL as whole numbers (`sql.raw` of the parts, as `adjustBarsBefore` does)."
- "`IB_ENGINE_VERSION` stays as it is: no stored row is read differently."
- "The recorder never throws (unchanged)."
- `packages/*` never import `apps/*`. Every user-facing string in English and Korean, copied verbatim from the spec's "Texts (en / ko)" table; log lines English only. No Chinese or Russian characters anywhere.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new, intent kept). A test is replaced only where the spec removes its subject (named with its replacement). An existing assertion that fails and is not listed: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 1, 11 and 16 (repositories, the migration) also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. A task that changes a shared type or contract fixes every caller and test in the same task.
- Agent docs (AGENTS.md "Agent docs" rules): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; every path repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192; facts once, linked elsewhere.
- **The smoke** (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`, from the repo root) was measured green under the whole prototype: **no task is expected to break it**. Run it at the end of Tasks 4 to 10 and 12; a failure there is a stop-and-ask, not a listed change. Task 12 adds the new stories and records the new count.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **Two price requests of one ticker retry the same split at once** (the 04:33 candle run and the 04:30 close request). Expected: one `recordGroup` records it, the other answers `exists` for it; the stored closes and candles are adjusted once. Test in Task 1 (DB, two `recordGroup` calls at once).
2. **A ticker typed in lower case or with spaces** reaches the pending table through a bar read or the sweep. Expected: `put`, `list`, `tried`, `remove` and `tickers` normalize (`normTicker`); one row, found by `' aaa '` and `'AAA'`. Tests in Task 1 (fake and DB).
3. **A pending split dated today** (its refresh failed this morning). Expected: a later refresh, whose answer ends on the last finished day, does not drop it as "no longer reported"; it stays pending until recorded. Test in Task 5.
4. **An amendment on a ticker where one IB run answered the split day `none` and another assumes it.** Expected: the notice lists the first as answered, the second with `split-amended-ib`; only the second (active, orders sent today) gets a replacing message. Test in Task 9.
5. **The sweep on a Sunday or a holiday.** Expected: it runs (every day), asks `today − 92` through the last finished trading day (the Friday), and logs its end line. Test in Task 10.

---

### Task 1: Migration 0040 and the split repositories (decisions 2 storage, 4 and 5 repository halves, 9 files, 12; #228 `kept_apart`; 161.4)

**Files:**
- Modify: `apps/server/src/db/schema.ts` (`priceSplitPending` after `priceSplits`), `apps/server/src/db/repos-bars.ts` (the split repository moves out; export `upsertBarRows` and `SPLIT_BAR_CHUNK`; `getBarRepos` returns `{ priceHistoryRepo, barCoverageRepo }`), `apps/server/src/db/repos.ts` (`...getPriceSplitRepos(db)`), `apps/server/src/db/price-bar-adjust.ts` (`adjustHistoryBefore`), `apps/server/src/domain/repo-types.ts` (re-exports; `DayRepoSurface.priceSplitPendingRepo`), `apps/server/src/http/app.ts` (`HttpRepoSurface.priceSplitPendingRepo`), `apps/server/test/day-fakes.ts` (re-exports `makePriceSplitFake` from the new file; `makeRepos` carries the pending fake), `apps/server/test/http-fakes.ts` (carries it, returns `pendingSplits`), `apps/server/test/price-bar-fakes.ts` (passes it through)
- Create: `apps/server/db/migrations/0040_price_split_pending.sql` and `apps/server/db/migrations/meta/0040_snapshot.json` (generated), `apps/server/src/db/repos-price-splits.ts`, `apps/server/src/domain/repo-types-splits.ts`, `apps/server/test/price-split-fakes.ts`, `apps/server/test/migration-sql-price-split-pending.test.ts`, `apps/server/test/db-price-splits-group.test.ts`, `apps/server/test/db-price-split-pending.test.ts`, `apps/server/test/price-split-fakes-group.test.ts`
- Docs: `docs/agentic_dev/shared/migrations.md` (new section "## 0040: pending provider splits"), `docs/agentic_dev/shared/splits.md` ("Main code:" header; "`price_splits`", "Stored prices follow the provider's splits", "Writing a provider's record" (now `recordGroup`, `record` as the tests' single-row write), "The owner's rows at the repository level": every `Code:` path from `apps/server/src/db/repos-bars.ts` to `apps/server/src/db/repos-price-splits.ts`, `PriceSplitRepo` to `apps/server/src/domain/repo-types-splits.ts`), new `docs/agentic_dev/shared/split-pending.md` (header and "## `price_split_pending`: one row per split still to record") with a row in `docs/agentic_dev/shared/README.md`, `docs/agentic_dev/shared/candles-store.md` (the "A provider's split adjusts the stored candles" section: `recordGroup` in `apps/server/src/db/repos-price-splits.ts`), `docs/agentic_dev/strategies/ib/split-pairs.md` (:40 `Code:` path), `docs/agentic_dev/strategies/ib/splits.md` (:65 and :101 `Code:` paths), `AGENTS.md` (Conventions: the shared tables gain `price_split_pending`)

**Interfaces:**
- Produces:

```ts
// apps/server/src/db/schema.ts (measured generator input)
export const priceSplitPending = mysqlTable('price_split_pending', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  numerator: int('numerator').notNull(),
  denominator: int('denominator').notNull(),
  quiet: boolean('quiet').notNull(),
  firstSeenAt: timestamp('first_seen_at', { mode: 'string' }).notNull().defaultNow(),
  lastTriedAt: timestamp('last_tried_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.ticker, t.effectiveOn] }) }))

// apps/server/src/domain/repo-types-splits.ts (PriceSplitRow, NewPriceSplit move here unchanged)
export type SplitWriteOutcome = 'recorded' | 'replaced-owner' | 'amended' | 'exists'
export interface SplitWrite {
  effectiveOn: ISODate; outcome: SplitWriteOutcome
  /** The ratio the provider's row had before an amendment; null otherwise. */
  amendedFrom: { numerator: number; denominator: number } | null
  /** The `price_history` rows of the ticker dated before the split that the adjustment updated; 0 for `exists`. */
  adjusted: number
}
export interface PriceSplitRepo {
  listForTicker(ticker: string): Promise<PriceSplitRow[]>
  /** The tests' and fixtures' single-row write of a provider's split: no `price_history` row is adjusted (the caller's bars are the refreshed
   *  ones), `exists` for any provider's row of that day; candles adjusted, bars upserted, `lastCloseRef` rewritten, `kept_apart` reset. The recorder uses `recordGroup`. */
  record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: ISODate; price: bigint } | null): Promise<'recorded' | 'replaced-owner' | 'exists'>
  recordGroup(ticker: string, splits: readonly NewPriceSplit[], bars: BarRow[], refs: readonly { tradeDate: ISODate; price: bigint }[]): Promise<SplitWrite[]>
  recordOwner(...); mergeOwner(...); keepApart(...); removeOwner(...)   // unchanged
}
export interface PendingSplitRow { ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; quiet: boolean; firstSeenAtMs: number; lastTriedAtMs: number }
export type NewPendingSplit = Pick<PendingSplitRow, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'quiet'>
export interface PriceSplitPendingRepo {
  /** Ascending effectiveOn; the times as epoch ms read by the database (`unix_timestamp(...) * 1000`). */
  list(ticker: string): Promise<PendingSplitRow[]>
  /** Every ticker with a row. */
  tickers(): Promise<string[]>
  /** Insert; on a duplicate key the ratio and `last_tried_at` (now) are updated, `first_seen_at` and `quiet` kept. */
  put(rows: readonly NewPendingSplit[]): Promise<void>
  /** `last_tried_at` = now for those days. */
  tried(ticker: string, days: readonly ISODate[]): Promise<void>
  remove(ticker: string, days: readonly ISODate[]): Promise<void>
}
// apps/server/src/db/price-bar-adjust.ts
/** `price_history` rows of the ticker dated before the split put into its terms: open, high, low and close, price * d / n half up
 *  (`(col * d * 2 + n) DIV (2 * n)`); a null part stays null. Answers the rows updated. */
export async function adjustHistoryBefore(q: DbOrTx, split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): Promise<number>
// apps/server/src/db/repos-price-splits.ts
/** Old over new as a split to adjust by: { numerator: now.n * old.d, denominator: now.d * old.n } in lowest terms (2-for-1 → 3-for-1:
 *  { 3, 2 }, prices × 2/3); throws when a part exceeds MAX_SPLIT_PART. */
export function amendmentRatio(old: Ratio, now: Ratio): Ratio
export function getPriceSplitRepos(db: Db, opts?: { sleep?: (ms: number) => Promise<void>; random?: () => number }): { priceSplitRepo: PriceSplitRepo; priceSplitPendingRepo: PriceSplitPendingRepo }
// apps/server/test/price-split-fakes.ts
export function makePriceSplitFake(priceHistory, refs, candles?, ibClosing?, ibAnswers?) // as today, plus:
//   → { priceSplits, priceSplitRepo, priceSplitPendingRepo, pendingSplits: PendingSplitRow[] }  (put and tried stamp Date.now())
```

`recordGroup`, the rule the signature does not fix:

```text
ticker = normTicker(ticker); members = splits sorted by effectiveOn
deadlock retry as `record` today (attempt <= 5, deadlockBackoffMs); its comment points at barCoverageRepo.add's fuller one (161.4)
one transaction:
  for each member, oldest first:
    row = SELECT source, numerator, denominator FROM price_splits (ticker, day) FOR UPDATE
    provider row, sameRatio(row, member, 0)  -> { outcome 'exists', adjusted 0 }; nothing else for this member
    provider row, another ratio              -> by = amendmentRatio(row, member); UPDATE ratio; 'amended', amendedFrom = row's ratio
    owner row                                -> by = member; UPDATE ratio, source 'provider', kept_apart false; 'replaced-owner'
    none                                     -> by = member; INSERT; 'recorded'
    adjusted = adjustHistoryBefore(tx, { ticker, effectiveOn, ...by }); adjustBarsBefore(tx, { ticker, effectiveOn, ...by })
  when any member was written: upsert `bars` once, SPLIT_BAR_CHUNK (500) to a statement, and rewrite the `last-close` reference row of
    each written member's day from `refs` (a ref whose tradeDate is that day)
  DELETE price_split_pending WHERE ticker AND effective_on IN (every member's day, `exists` included)
  answer one SplitWrite per member, in member order
```

Measured generator output (`bun run --cwd apps/server db:generate --name price_split_pending`), pinned whole:

```sql
CREATE TABLE `price_split_pending` (
	`ticker` varchar(16) NOT NULL,
	`effective_on` date NOT NULL,
	`numerator` int NOT NULL,
	`denominator` int NOT NULL,
	`quiet` boolean NOT NULL,
	`first_seen_at` timestamp NOT NULL DEFAULT (now()),
	`last_tried_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `price_split_pending_ticker_effective_on_pk` PRIMARY KEY(`ticker`,`effective_on`)
);
```

**Changed assertions:** none (measured: `record` keeps its behaviour; the `kept_apart` reset changes no existing assertion).

- [ ] **Step 1: Failing tests.**

```ts
// migration-sql-price-split-pending.test.ts
test('0040 is the generated CREATE TABLE of price_split_pending, pinned whole', ...)
// files of '0040_*.sql' === ['0040_price_split_pending.sql']; text === the block above (tabs, no trailing newline after ');' as generated);
// not /DROP|RENAME|DELETE|UPDATE|ALTER/i; journal entries[40].tag '0040_price_split_pending', entries[40].when > entries[39].when
// price-split-fakes-group.test.ts and db-price-splits-group.test.ts (DB, each test on a fresh ticker, the split handed in lower case): the same cases
test('a group of two writes both rows, adjusts a stored day the bars leave out and overwrites the ones they carry', ...)
// closes 12-01 300_000n, 12-02 300_000n, 12-14 300_000n; members 12-10 3-for-1 and 12-15 2-for-1 (given newest first);
// bars carry 12-02 (40_000n) and 12-14 (150_000n) only → 12-01 reads 300_000n / 3 / 2 = 50_000n, 12-02 40_000n, 12-14 150_000n;
// answers [{ effectiveOn: '2026-12-10', outcome: 'recorded', amendedFrom: null, adjusted: 2 }, { effectiveOn: '2026-12-15', outcome: 'recorded', amendedFrom: null, adjusted: 3 }]
test('an amendment multiplies prices and candles before the day by old over new and keeps the provider’s values of the days the bars carry', ...)
// a provider's row 2-for-1 on 12-15, closes 12-11 300_000n and 12-14 300_000n, a candle before it at 300_000n; recordGroup([12-15 3-for-1], bars [12-14 100_000n])
// → [{ outcome: 'amended', amendedFrom: { numerator: 2, denominator: 1 }, adjusted: 2 }]; row 3-for-1; 12-11 200_000n (× 2/3), 12-14 100_000n; candle 200_000n
test('a provider’s row replacing an owner’s clears kept_apart', ...)   // recordOwner, keepApart, recordGroup → 'replaced-owner'; listForTicker keptApart false
test('the pending rows of the written days are deleted in the transaction, an exists day’s too', ...)
test('a member that cannot be written rolls back every row, price, candle and pending row of the group', ...)
// second member with denominator 0 → rejects; listForTicker [], closes and candles as before, the pending rows still there
test('a group whose members all exist writes no bar', ...)
test('two recordGroup calls of the same split at once: one recorded, one exists, the closes adjusted once', ...)   // Review Focus 1 (DB only)
test('amendmentRatio reduces old over new and refuses a part over MAX_SPLIT_PART', ...)  // ({2,1},{3,1}) → {3,2}; ({999_983,1},{1,999_979}) throws
// db-price-split-pending.test.ts (DB) and the same cases on the fake in price-split-fakes-group.test.ts
test('put inserts; a second put keeps first_seen_at and quiet and takes the new ratio and last_tried_at', ...)
test('tried sets last_tried_at; remove deletes the days; tickers lists every ticker with a row', ...)
test('the ticker is normalized: put of " aaa " is listed by "AAA"', ...)   // Review Focus 2
```

- [ ] **Step 2:** `bun test apps/server/test/migration-sql-price-split-pending.test.ts apps/server/test/price-split-fakes-group.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the schema, generate the migration (do not edit `0039` or the generated `0040`), the types (re-exported from `apps/server/src/domain/repo-types.ts`), `adjustHistoryBefore`, `amendmentRatio`, the real and fake repositories, the surfaces, and the docs listed under Files. `record` (real and fake) gains only `keptApart: false` on an owner's row it replaces. `wc -l` `apps/server/src/domain/repo-types.ts`, `apps/server/src/db/repos-bars.ts`, `apps/server/src/db/repos-price-splits.ts`, `apps/server/test/day-fakes.ts`.
- [ ] **Step 4:** `bun run typecheck && bun test` and the DB suite; expected PASS. (The DB suite applies `0040` to `st_test`: that is this task's real migration.)
- [ ] **Step 5: Commit.** `git commit -m "feat: migration 0040 price_split_pending; recordGroup writes a group of splits in one transaction, adjusts the stored daily prices and amends a ratio; the split repositories move to repos-price-splits.ts"`

---

### Task 2: `parseSplits` and `ibCloseAt` refuse what they cannot use (161.1, 161.2, 161.10)

**Files:**
- Modify: `packages/market-data/src/provider.ts` (`parseSplits`), `packages/strategies/src/ib/replay.ts` (`ibCloseAt`)
- Test: `packages/market-data/test/splits.test.ts`, `packages/strategies/test/ib-close-at.test.ts`
- Docs: `docs/agentic_dev/shared/splits.md` ("`price_splits`": an event whose `date` is not a safe integer between 1970 and 2100 is left out; the "it has no ratio" wording), `docs/agentic_dev/strategies/ib/engine.md` ("A stored close is read through the recorded splits": a ratio part that is not a whole number of at least 1 throws naming the day)

**Interfaces:** none new. Values: a usable `date` is `Number.isSafeInteger(date) && 0 <= date && date <= 4_102_444_800` (2100-01-01T00:00:00Z); the warning for a missing part is `` `[market-data] ${ticker}: ignoring the split event of ${date}, it has no ratio` `` (either `numerator` or `denominator` not a number), otherwise as today. `ibCloseAt` throws `new Error(`the split of ${s.effectiveOn} has a ratio part that is not a whole number of at least 1`)` before using a split whose `ratioNum` or `ratioDen` fails `Number.isSafeInteger(v) && v >= 1`.

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.**

```ts
// splits.test.ts
it('leaves out an event whose date is 1e20 or 1.5, with the "without a date" warning, and throws nothing', ...)  // splits === [the good one]; warn 2 calls containing 'without a date'
it('words a missing numerator "it has no ratio"', ...)   // { date, denominator: 1 } → warn contains 'it has no ratio' and not 'undefined'
// ib-close-at.test.ts
test('ibCloseAt throws naming the day for a denominator 0 or 1.5', ...)  // toThrow('the split of 2026-12-08')
```

- [ ] **Step 2:** `bun test packages/market-data packages/strategies`; expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: parseSplits leaves out an unusable date and words a missing ratio; ibCloseAt refuses a ratio part below 1"`

---

### Task 3: A time limit on every Telegram send (157.5, 161.9)

**Files:**
- Modify: `apps/server/src/wire/send.ts`
- Test: `apps/server/test/send.test.ts` (or a sibling `apps/server/test/send-timeout.test.ts` if it would pass ~300 lines; it is at 52)
- Docs: `docs/agentic_dev/shared/capture-and-bot.md` (the section whose `Code:` names `makeSend`: the 15-second limit, `SEND_TIMEOUT_MS`), `docs/agentic_dev/shared/notices.md` ("`broadcastNotice`: record first, then send, never throw": a send that runs out is a failed send of that chat; the row is recorded first)

**Interfaces:**
- Produces:

```ts
export const SEND_TIMEOUT_MS = 15_000
export interface MessageApi {
  /** `signal`: grammY types it as the abort-controller shim's AbortSignal; at run time any object with addEventListener is taken. */
  sendMessage(chatId: string, text: string, other?: Record<string, unknown>, signal?: unknown): Promise<unknown>
}
export function makeSend(getApi: () => MessageApi | null, log?: (line: string) => void, timeoutMs?: number): CaptureDeps['send']
// sends api.sendMessage(chatId, text, extra, AbortSignal.timeout(timeoutMs ?? SEND_TIMEOUT_MS))
```

**Changed assertions:** none (the fake in `apps/server/test/send.test.ts` records three arguments).

- [ ] **Step 1: Failing tests.**

```ts
test('a sendMessage that never answers rejects after the limit', ...)
// fake api: returns a promise that rejects when the signal it was given fires 'abort' (signal as AbortSignal);
// await expect(makeSend(() => api, () => {}, 20)('1', 'x')).rejects.toThrow(); elapsed < 1000 ms
test('the keyboard is still forwarded, with a signal as the fourth argument', ...)  // calls[0][2] is the reply markup; calls[0][3] has addEventListener
```

- [ ] **Step 2:** `bun test apps/server/test/send`; expected FAIL.
- [ ] **Step 3: Implement.** The existing test "grammy's bot API satisfies MessageApi" must still compile and pass.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: every Telegram send has a 15-second limit"`

---

### Task 4: The recorder writes a group in one transaction; left-out days; the context handed on (157.1, 157.2, 157.4/161.5, 161.6, 161.61, 161.8 recorder half, #228 `sameRatio`, decision 1's `RecordedContext`)

**Files:**
- Modify: `apps/server/src/market/splits.ts` (`recordWithBars` and the local `sameRatio` go; `RecordedContext`; `SplitRecorderDeps.repos` loses `priceHistoryRepo.listForTicker`), `apps/server/src/wire/ib-split-merge.ts` (`makeIbSplitMerge` reads `ctx.replacedOwner`), `apps/server/src/wire/split-notice.ts` (signature only; returns at once when `!ctx.announce`; `head.replacedOwner` from `ctx`), `apps/server/src/wire/ib-after-split.ts` (signature only), `apps/server/src/main.ts` (nothing but types), `apps/server/test/split-recorder-fixture.ts` (the spy wraps `recordGroup`; `told` keeps `[split, ctx.replacedOwner]`; new `contexts: RecordedContext[]`), the mechanical test calls listed below
- Create: `apps/server/test/recorded-ctx.ts`, `apps/server/test/split-recorder-group.test.ts`
- Docs: `docs/agentic_dev/shared/splits.md` ("The recorder": one `recordGroup` per group, pending counted by day, no stored-row read, the left-out line; "Writing a provider's record": `Code:` drops `recordWithBars`; "What follows a record": `onRecorded(split, ctx)` and `RecordedContext`), `docs/agentic_dev/strategies/ib/split-pairs.md` ("The automatic merge": the step reads `ctx.replacedOwner`)

**Interfaces:**
- Consumes: `PriceSplitRepo.recordGroup`, `SplitWrite` (Task 1); `sameRatio(a, b, ppm)` of `apps/server/src/domain/split-calendar.ts`.
- Produces:

```ts
// apps/server/src/market/splits.ts
export interface RecordedContext {
  replacedOwner: boolean
  /** The record came with a refresh and a stored price is dated before it. */
  refreshed: boolean
  /** False: the merge and after-split steps run, the notice sends nothing. */
  announce: boolean
  /** The quiet members of the group, oldest first, on the one member whose notice carries the summary line; [] elsewhere. */
  older: { effectiveOn: ISODate; numerator: number; denominator: number }[]
  amendedFrom: { numerator: number; denominator: number } | null
}
export interface SplitRecorderDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  repos: { priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }; priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordGroup'> }
  today: () => ISODate
  onRecorded?: (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
}
// apps/server/src/wire/ib-split-merge.ts
export function makeIbSplitMerge(deps: IbSplitMergeDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
// apps/server/src/wire/split-notice.ts
export function makeSplitNotice(deps: SplitNoticeDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
// apps/server/src/wire/ib-after-split.ts
export function makeIbAfterSplit(deps: IbAfterSplitDeps): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }, ctx?: Pick<RecordedContext, 'amendedFrom'>) => Promise<void>
// apps/server/test/recorded-ctx.ts
export const ctxOf = (replacedOwner: boolean, more: Partial<RecordedContext> = {}): RecordedContext =>
  ({ replacedOwner, refreshed: true, announce: true, older: [], amendedFrom: null, ...more })
```

The recorder after this task (Tasks 5 to 7 extend it):

```text
reported empty → { 0, 0 } (until Task 5)
today; due = reported dated <= today and not on a provider's row (any ratio; the per-request warning stays until Task 7)
oldest = oldestDate(ticker); lastFinished = prevTradingDay(today); pendingDays = Set<ISODate>
for head of due, oldest first, skipping a day recorded earlier in this call:
  refreshFrom = oldest !== null && oldest < head.date ? oldest : null; bars = []; group = [head]
  refreshFrom: answer = fetchBars(ticker, refreshFrom, lastFinished)   (throws → pendingDays.add(head.date), log, next head)
     bars = inRange(answer.bars, refreshFrom, lastFinished)
     group = head + the answer's splits dated <= today, not head's day, not on a provider's row, one per day, oldest first
  refs = for each member the bar of prevTradingDay(member day) → { tradeDate: member day, price: its close }
  writes = priceSplitRepo.recordGroup(ticker, group, bars as BarRow, refs)   (throws → every member day to pendingDays, log, next head)
  for each write not 'exists': recorded++
     left = max(0, write.adjusted − bars dated before the member's day); left > 0 → console.warn(`[splits] ${ticker}: the refresh for the split of ${day} left out ${left} stored day(s) dated before it; they were adjusted by the ratio`)
     the chain runs (as today) when refreshFrom !== null or the outcome is 'replaced-owner':
       onRecorded(split, { replacedOwner, refreshed: refreshFrom !== null, announce: true, older: [], amendedFrom: null }); a rejection is logged
pending = pendingDays.size
```

Every log line of `apps/server/src/market/splits.ts` begins `[splits]` (`[splits] reported splits could not be checked:`, `[splits] split not recorded, it is retried:`, `[splits] split recorded, but what follows it failed:`).

**Changed assertions** (intent kept: what a call records, refreshes and counts):
- `apps/server/test/split-recorder.test.ts` 'warns once when the refresh does not cover a stored day before the split, and still records' :44: `toEqual([NEW, OLD, OLD, NEW])` → `toEqual([NEW, NEW, NEW, NEW])` (the left-out 12-03 and 12-08 are adjusted 2-for-1: OLD 200_000n / 2 = NEW); title → '… and adjusts the left-out days by the ratio'; add `expect(done.warned[0]).toContain('adjusted')`.
- `apps/server/test/split-recorder-quiet.test.ts` 'ignores a split already recorded as the provider’s and a future split' :22: `expect(recorded.written).toHaveLength(1) // the one of this test` → `expect(recorded.written).toEqual([])` (the spy sees `recordGroup`; the test's own row goes through `record`).
- Setups only (no assertion changes): `apps/server/test/split-recorder.test.ts` 'a failed write counts as pending' (:69 `recordGroup` throws), 'a split that fails does not stop a later one' (:136 `recordGroup` throws when `splits.some((x) => x.effectiveOn === '2026-12-03')`), 'a split another writer recorded first …' (:163 `recordGroup` first writes each member with `record(x, [], null)`); `apps/server/test/split-recorder-answer.test.ts` 'an older split of the answer that cannot be written …' (:66 and :78, the same on `recordGroup`).
- Replaced (subject removed, 157.4): `apps/server/test/split-recorder.test.ts` 'a failed read of the stored days counts as pending' → 'the recorder never reads the stored rows: a throwing priceHistoryRepo.listForTicker changes nothing' (`{ recorded: 1, pending: 0 }`, logged 0).
- Mechanical (`false` → `ctxOf(false)`, `true` → `ctxOf(true)`, `replacedOwner` → `ctxOf(replacedOwner)`): 16 calls in `apps/server/test/split-notice.test.ts`, 9 in `apps/server/test/split-notice-calendar.test.ts`, 2 in `apps/server/test/split-notice-near-owner.test.ts`, 7 in `apps/server/test/ib-split-merge.test.ts`; `apps/server/test/http-ib-owner-split.test.ts` :199 `told.push(ctx.replacedOwner)`. The `main.ts` wiring pin in `apps/server/test/split-notice.test.ts` (:206 to :212) stays unchanged: keep the three step lines of `main.ts` verbatim.

- [ ] **Step 1: Failing tests** (`apps/server/test/split-recorder-group.test.ts`, on `setup()` of the fixture):

```ts
it('a group is written by one recordGroup call: the reported split and the joined ones, oldest first', ...)  // provider.splits [OLDER 12-03 1-for-4]; written.map(day) ['2026-12-03', '2026-12-15'] from one call (the spy counts calls: 1)
it('a failed group write records none and counts every member pending once', ...)    // { recorded: 0, pending: 2 }; priceSplits []; closes all OLD
it('a day that fails in two refreshes of one call counts once', ...)                  // two reported splits both listing a third that fails each time → pending counts the set of days
it('the context: replacedOwner, refreshed, announce true, older [], amendedFrom null', ...)   // contexts[0] toEqual ctxOf(false)
```

- [ ] **Step 2:** `bun test apps/server/test/split-recorder`; expected FAIL.
- [ ] **Step 3: Implement** the recorder, the signatures, the fixture, the listed test changes and the docs. `wc -l apps/server/src/market/splits.ts`.
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, `e2e OK — 1417 assertions passed`.
- [ ] **Step 5: Commit.** `git commit -m "feat: the split recorder writes a group in one transaction, adjusts the stored days a refresh left out, counts pending by day and hands RecordedContext to what follows"`

---

### Task 5: A split that could not be recorded is remembered and retried (154.4, 157.2; decision 2)

**Files:**
- Modify: `apps/server/src/market/splits.ts`, `apps/server/src/pipeline/close.ts` (`splitsRecorded`: no early return on an empty list), `apps/server/src/market/bars.ts` (`makeCachedBarReader`: the recorder on every answer), `apps/server/src/market/price-bars.ts` (`recorded`: no early return)
- Create: `apps/server/src/market/split-group.ts`, `apps/server/test/split-recorder-pending.test.ts`
- Test: the files of the changed assertions below
- Docs: `docs/agentic_dev/shared/split-pending.md` (new sections "## Written for every split this call could not record", "## Read and retried at most once an hour", "## Removed when recorded or no longer reported", "## While pending"), `docs/agentic_dev/shared/splits.md` ("Every price request hands its splits to the recorder first": also an answer with no split), `docs/agentic_dev/shared/prices-and-closes.md` (the bar cache section: the recorder on every answer), `docs/agentic_dev/shared/candles-collect.md` ("Guard 1" and "Guard 3": the recorder on every answer)

**Interfaces:**
- Consumes: `PriceSplitPendingRepo`, `PendingSplitRow` (Task 1).
- Produces:

```ts
// apps/server/src/market/splits.ts
export interface RecordSplitsOptions { quiet?: boolean; retryAll?: boolean }   // quiet: Task 6; retryAll: the sweep (Task 10)
export type RecordSplits = (ticker: string, reported: readonly SplitEvent[], opts?: RecordSplitsOptions) => Promise<{ recorded: number; pending: number }>
// SplitRecorderDeps gains: repos.priceSplitPendingRepo: PriceSplitPendingRepo; now?: () => Date
// apps/server/src/market/split-group.ts
export const PENDING_RETRY_MS = 3_600_000
export type SplitOrigin = 'reported' | 'joined'
export interface DueSplit { event: SplitEvent; origin: SplitOrigin; quiet: boolean; /** a pending row exists for its day */ stored: boolean }
/** The request's splits and the pending rows that join it, oldest first (the retry rule below). */
export function dueSplits(reported: readonly SplitEvent[], pending: readonly PendingSplitRow[], opts: RecordSplitsOptions, nowMs: number): DueSplit[]
```

The rule (what the signature does not fix):

```text
pend = priceSplitPendingRepo.list(ticker)        (throws → console.error('[splits] pending splits could not be read:', ...), pend = [])
dueSplits: each reported split → { origin 'reported', quiet: opts.quiet === true, stored: false }
  each pending row: its day reported too → that entry keeps the request's ratio, takes the row's quiet, stored true
                    else when opts.retryAll or nowMs − row.lastTriedAtMs >= PENDING_RETRY_MS → joins: { row's ratio, origin 'reported', row's quiet, stored true }
                    else not tried in this call
nothing due → { 0, 0 } (one indexed read)
a stored due day whose provider's row has the same ratio → remove(ticker, those days), dropped
on a refresh answer: every row of `pend` with refreshFrom < day <= lastFinished whose day the answer does not list and the request did not report →
  console.warn(`[splits] ${ticker}: the provider no longer reports the split of ${day}; it is no longer retried`), remove, dropped from this call;
  when it was the head, the group is the answer's other unrecorded splits (none → nothing written)
a joined member of a group takes a due entry's origin and quiet when one has its day (a pending row), else { origin 'joined', quiet true }
a failure (refresh or group write) of members: stored ones → tried(ticker, days); the others → put(rows, quiet = origin 'joined' ? true : member.quiet);
  a failing put or tried → console.error('[splits] the pending split could not be stored; the next request that reports it tries again:', ticker, days, String(e))
success: recordGroup deletes the rows of the group's days
```

Every caller now calls the recorder for every answer: `fetchCloseOutcome` (with a recorder), the bar cache's `upstream` and the collector's `recorded`. A pending answer is handled as today (close missing, `MarketDataError('http')`, `split-pending`).

**Changed assertions** (intent kept: an answer's splits reach the recorder before its prices; an answer with none now reaches it with `[]` to retry pending rows):
- `apps/server/test/price-bars-guards.test.ts` 'an answer with no split goes to no recorder' :52 `toEqual([])` → `toEqual([[]])`; title → '… goes to the recorder with an empty list'.
- same file, 'the daily request reports the split the 5-day answer cannot list …' :88 `['daily', 'record', 'fetch', 'store']` → `['daily', 'record', 'fetch', 'record', 'store']`; :89 `[[{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }]]` → `[[{ date: SPLIT_40_DAYS_AGO, numerator: 2, denominator: 1 }], []]`.
- same file, 'a daily answer with no split goes to no recorder and the run goes on' :123 `['daily', 'fetch', 'store']` → `['daily', 'record', 'fetch', 'record', 'store']`; title → '… goes to the recorder with an empty list and the run goes on'.
- same file, 'a candle of the previous day at 10.0000 that comes back as 5.0000 …' :184 `['fetch']` → `['fetch', 'record']`.
- `apps/server/test/price-bars-hold.test.ts` 'the gap is judged after the splits of the answer …' :191 `expect(t.recorder.calls).toHaveLength(1)` → `expect(t.recorder.calls.filter((c) => c.length > 0)).toHaveLength(1)`.
- `apps/server/test/price-bars-hold-repro.test.ts` 'a split reported after the stored candles left the 60-day window …' :67, `apps/server/test/price-bars-hold-agree.test.ts` 'the split its daily answer reports is recorded …' :261, `apps/server/test/price-bars-calendar-factor.test.ts` 'then the provider reports the split and the calendar no longer lists it …' :166, `apps/server/test/wire-price-bars.test.ts` 'the daily request that guard 3 makes …' :68 (`t.recorded`): `X.calls` → `X.calls.filter((c) => c.length > 0)`, expected value unchanged.
- `apps/server/test/close-splits.test.ts` 'works as before without splits and without a recorder' :86 and :90: `['persistClose']` → `['recordSplits', 'persistClose']`; title → 'an answer with no split still goes to the recorder, then the close is stored; without a recorder as before' (:94 unchanged).
- `apps/server/test/bars-splits.test.ts` 'hands a gap answer’s splits to the recorder before storing its bars' :38 `expect(r.seen.length).toBe(1) // …` → `expect(r.seen.slice(1).every((x) => x.splits.length === 0)).toBe(true) // an answer that reports no split reaches the recorder with []`; 'records splits reported by the uncached tail request too' :66 `expect(r.seen)` → `expect(r.seen.filter((x) => x.splits.length > 0))`, value unchanged.
- `apps/server/test/split-recorder-quiet.test.ts` 'an empty report makes no read at all' :42: add `s.f.repos.priceSplitPendingRepo.list = async () => { reads.push('pending'); return [] }`; `expect(reads).toEqual([])` → `toEqual(['pending'])`; title → 'an empty report with nothing pending reads the pending rows once and answers { 0, 0 }'.

- [ ] **Step 1: Failing tests** (`apps/server/test/split-recorder-pending.test.ts`; the recorder built with `now: () => new Date(NOW)`; rows aged by setting `f.pendingSplits[i].lastTriedAtMs`):

```ts
it('a failed refresh writes a pending row with the call’s quiet and counts the day once', ...)  // pendingSplits [{ ticker 'AAA', effectiveOn SPLIT.date, 2, 1, quiet false }]; out { 0, 1 }
it('a failed group write writes every member pending and records none', ...)
it('a call with no report retries a pending row tried an hour or more ago, records it and removes the row', ...)  // lastTriedAtMs NOW − 3_600_000 → { 1, 0 }; pendingSplits []
it('a pending row tried less than an hour ago does not join: no provider request', ...)  // NOW − 59 * 60_000 → calls [], { 0, 0 }
it('a failed retry sets last_tried_at (tried); a new failure puts', ...)
it('retryAll tries a row tried a minute ago', ...)
it('the request’s own report of a pending day is tried at once and its ratio wins', ...)
it('a pending row the covering refresh no longer lists, and no request reported, is dropped with one warning', ...)
it('a pending split dated today is never dropped by a refresh that ends on the last finished day', ...)  // Review Focus 3
it('a pending row whose day the provider’s row has with the same ratio is removed', ...)
it('a failed read of the pending rows is logged and counts as none', ...)
```

and in `apps/server/test/close-splits.test.ts`, `apps/server/test/bars-splits.test.ts` and the collector's tests: a pending answer to an empty-list call still holds the close (`splitsPending: true`), throws `kind: 'http'`, answers `split-pending`.

- [ ] **Step 2:** `bun test apps/server/test/split-recorder-pending.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: a split that could not be recorded is stored in price_split_pending and retried, at most once an hour, by every price request of its ticker"`

---

### Task 6: Which records are announced; quiet reports (152.1, 152.2; decision 1)

**Files:**
- Modify: `apps/server/src/market/split-group.ts`, `apps/server/src/market/splits.ts`, `apps/server/src/market/bars.ts` (gap pieces `{ quiet: true }`, the tail not), `apps/server/src/market/known-splits.ts` (`recordSplits(ticker, splits, { quiet: true })`), `apps/server/src/main.ts` (`cycleStarts: cycleStartsOf(repos)` before `onRecorded`), `scripts/e2e-price-bars-kit.ts` and `scripts/e2e-ib-kit.ts` (`cycleStarts: cycleStartsOf(repos)`), the 14 test constructions (`cycleStarts: async () => []`): `apps/server/test/ib-premarket-pass-more.test.ts`, `apps/server/test/ib-day-expected-split-gate.test.ts`, `apps/server/test/ib-expected-split-fixture.ts`, `apps/server/test/ib-day-assumed-split.test.ts`, `apps/server/test/ib-log-kind.test.ts`, `apps/server/test/ib-after-split-release.test.ts`, `apps/server/test/split-recorder-quiet.test.ts`, `apps/server/test/http-ib-owner-split.test.ts`, `apps/server/test/split-recorder.test.ts`, `apps/server/test/close-splits.test.ts`, `apps/server/test/ib-day-fixture.ts`, `apps/server/test/known-splits.test.ts`, `apps/server/test/split-recorder-fixture.ts`, `apps/server/test/bars-splits.test.ts`
- Create: `apps/server/src/wire/split-cycles.ts`, `apps/server/test/split-recorder-announce.test.ts`, `apps/server/test/split-cycles.test.ts`
- Docs: `docs/agentic_dev/shared/splits.md` ("What follows a record": the announce rule, quiet records, `older`, the quiet log line, a split recorded alone per member (152.2); "Known splits at start": its splits are quiet), `docs/agentic_dev/shared/prices-and-closes.md` (the bar cache's gap pieces hand their splits as quiet), `docs/agentic_dev/strategies/ib/split-expected.md` ("After a split is recorded") and `docs/agentic_dev/strategies/ib/split-pairs.md` ("The automatic merge"): both steps also run for a quiet record

**Interfaces:**
- Produces:

```ts
// apps/server/src/market/split-group.ts
export const RECENT_TRADING_DAYS = 10
/** A written member with a stored price before it is announced when reported by a call that was not quiet, dated on or after
 *  `recentFrom` (addTradingDays(today, −RECENT_TRADING_DAYS)), or on or after a start in `starts` (null: the starts could not be read,
 *  every member counts as current). The caller announces a replaced owner's row and an amendment whatever this answers. */
export function announced(m: Pick<DueSplit, 'origin' | 'quiet'>, effectiveOn: ISODate, recentFrom: ISODate, starts: readonly ISODate[] | null): boolean
/** Sets `older` on the carrier: the newest announced member whose origin is 'reported', else the newest announced member; none announced: nobody. */
export function addSummary(members: { split: NewPriceSplit; origin: SplitOrigin; ctx: RecordedContext }[]): void
// SplitRecorderDeps gains (required): cycleStarts: (ticker: string) => Promise<ISODate[]>
// apps/server/src/wire/split-cycles.ts
/** The latest cycle's startDate of every active or paused IB run on the ticker (normTicker), from ibRunRepo.list and ibCycleRepo.latest. */
export function cycleStartsOf(repos: { ibRunRepo: Pick<IbRunRepo, 'list'>; ibCycleRepo: Pick<IbCycleRepo, 'latest'> }): (ticker: string) => Promise<ISODate[]>
```

Per written member of a group (`outcome` not `exists`), in the recorder:

```text
storedBefore = oldest !== null && oldest < day           (per member: 152.2)
replaced = outcome 'replaced-owner'; amended = outcome 'amended'
!storedBefore && !replaced && !amended → nothing follows (no chain)
announce = replaced || amended || announced(member, day, recentFrom, starts)
  starts = cycleStarts(ticker), read at most once per call and only when a member needs it; a rejection →
  console.error('[splits] the IB cycles could not be read; every split counts as current:', ticker, String(e)), starts = null
ctx = { replacedOwner: replaced, refreshed: refreshFrom !== null && storedBefore, announce, older: [], amendedFrom: (Task 7) }
after the group: addSummary(the members that run the chain); each quiet member logs
  console.log(`[splits] ${ticker}: recorded the split of ${day} quietly (older than ten trading days and before every IB run's current cycle)`)
then onRecorded(member, ctx) for each, oldest first
```

**Changed assertions:** none (measured: no existing test announces an old joined split or a split on the oldest stored day). The 17 constructions gain `cycleStarts` with no other change.

- [ ] **Step 1: Failing tests.**

```ts
// split-recorder-announce.test.ts (fixture setup(); today 2026-12-16, so the tenth trading day before is 2026-12-02)
it('a joined split on the oldest stored day runs nothing after it (152.2)', ...)             // stored from 12-01, joined 12-01 → told has no 12-01
it('joined splits older than ten trading days are quiet, a recent one is announced', ...)   // stored from 2026-10-01; joined 11-02 and 12-03 → contexts announce false / true
it('a joined split in an IB run’s latest cycle is announced', ...)                          // cycleStarts → ['2026-11-01']; joined 11-02 announce true
it('cycleStarts rejecting announces every member and logs one line', ...)
it('the summary is on the newest reported member only, oldest first', ...)                 // reported 12-15; joined 10-05, 11-02 quiet → that ctx.older [{10-05}, {11-02}], others []
it('quiet: true reports are judged as joined ones', ...)                                    // record('AAA', [old split], { quiet: true }) → announce false
it('a quiet record still runs the merge and after-split steps', ...)                        // onRecorded called with announce false
it('a pending row first reported non-quiet and recorded by a quiet call is announced; one first reported quietly and recorded by a non-quiet call is judged as joined', ...)
// bars-splits.test.ts
test('the gap pieces hand their splits as quiet, the tail not', ...)   // seen opts: gap { quiet: true }, tail undefined
// split-cycles.test.ts
test('cycleStartsOf lists the latest cycle start of the active and paused IB runs on the ticker only', ...)  // a closed run and another ticker left out; ' tqqq ' matched
```

- [ ] **Step 2:** `bun test apps/server/test/split-recorder-announce.test.ts apps/server/test/split-cycles.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, the constructions and the docs. The `main.ts` wiring pin of `apps/server/test/split-notice.test.ts` must still pass (add the `cycleStarts` line before `onRecorded:`, change nothing inside `inOrder`).
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: a recorded split is announced when it matters now; older splits are recorded quietly and summed up on the reported split's notice"`

---

### Task 7: A provider's split reported with another ratio is corrected (155.3, 157.3/161.7/161.62; decision 5, recorder half)

**Files:**
- Modify: `apps/server/src/market/splits.ts`
- Create: `apps/server/test/split-recorder-amend.test.ts`
- Test: `apps/server/test/split-recorder-answer.test.ts`
- Docs: `docs/agentic_dev/shared/splits.md` ("The recorder": a provider's row with another ratio is due as an amendment, reported, pending or joined; the provider's values win on the days the answer carries; "Removed or legacy": the per-request ratio warning is gone), `docs/agentic_dev/shared/split-pending.md` (an amendment that cannot be made is pending, logged once when first written)

**Interfaces:**
- Consumes: `recordGroup`'s `'amended'` and `amendedFrom` (Task 1), `RecordedContext.amendedFrom` (Task 4).
- Produces: no new name. Rules: a due split (reported, pending, or joined from a refresh answer) on a day whose provider's row has another ratio (`!sameRatio(row, event, 0)`) is due like a new one; no `console.warn` is written for it; its write answers `'amended'`; its context is `announce: true`, `amendedFrom: write.amendedFrom`, `refreshed: refreshFrom !== null && storedBefore`; with no stored price before it the chain still runs (head "plain", Task 8).

**Changed assertions:**
- Replaced (subject replaced by D3): `apps/server/test/split-recorder-answer.test.ts` 'a reported split whose recorded ratio differs is left alone, with one warning' → 'a reported split whose recorded ratio differs is amended, with no warning': `out { recorded: 1, pending: 0 }`, `logged 0`, `warned []`, `calls [['AAA', '2026-12-01', '2026-12-15']]`, `priceSplits` `[{ ...AS_RECORDED, numerator: 3, source: 'provider' }]`, `contexts[0].amendedFrom` `{ numerator: 2, denominator: 1 }`, `contexts[0].announce` true, every stored close the provider's (`NEW`).
- 'the same ratio, in lowest terms or not, is not warned about …' stays as it is (passes).

- [ ] **Step 1: Failing tests** (`apps/server/test/split-recorder-amend.test.ts`):

```ts
it('a joined split of the refresh answer with another ratio than its row is amended too (157.3)', ...)
it('an amendment with no stored price before it changes only the row and runs the chain, refreshed false', ...)
it('an amendment that cannot be written stays pending, with one error line and no warning', ...)
it('a quiet call’s amendment is announced', ...)   // record(..., { quiet: true }) → announce true
```

- [ ] **Step 2:** `bun test apps/server/test/split-recorder-amend.test.ts apps/server/test/split-recorder-answer.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: a provider's split later reported with another ratio is amended, its stored prices and candles corrected in one transaction"`

---

### Task 8: The notice says only what happened (152.3/161.16, 152.4, 161.39, 161.8 notice half; the summary and amendment texts)

**Files:**
- Modify: `packages/telegram/src/splits.ts` (`SplitRecordedView`, `renderSplitRecordedHead`, `renderSplitRecorded`), `packages/telegram/src/i18n.ts` (`...SPLITS_CATALOG`), `apps/server/src/wire/split-notice.ts`, `apps/server/test/split-notice-fixture.ts` (`ibCycleRepo` with `cycles?: Record<number, string | 'fail'>` in `Opts`; `Run.createdAt?`)
- Create: `packages/telegram/src/i18n-splits.ts`, `apps/server/test/split-notice-affected.test.ts`, `apps/server/test/split-notice-amend.test.ts`
- Test: `packages/telegram/test/splits.test.ts`
- Docs: `docs/agentic_dev/shared/splits.md` ("The split notice": dropped runs, `split-recorded-none-affected`, the refreshed and plain heads, the amendment heads and `split-amended-ib`, the `split-recorded-older` line, the view built in the `try` and rendered outside it, `[splits] split notice:` lines; `Code:` gains `SPLITS_CATALOG`)

**Interfaces:**
- Produces:

```ts
// packages/telegram/src/splits.ts
export interface SplitRecordedView {
  ...today's fields
  /** Absent: true. False: the heads without "The stored prices were refreshed." */
  refreshed?: boolean
  amendedFrom?: { numerator: number; denominator: number } | null
  older?: { effectiveOn: string; numerator: number; denominator: number }[]
  /** Runs trade the ticker but every one was left out: `split-recorded-none-affected` instead of `split-recorded-none`. */
  noneAffected?: boolean
}
// head key: amendedFrom ? (refreshed !== false ? 'split-amended-head' : 'split-amended-head-plain')
//         : replacedOwner ? (refreshed !== false ? 'split-recorded-head-replaced' : 'split-recorded-head-replaced-plain') : 'split-recorded-head'
//   params { ticker, num, den, date, oldNum, oldDen }
// the ib group line: amendedFrom ? t('split-amended-ib', lang, { num, den, list }) : t('split-recorded-ib', lang, { list })
// the older line, last: t('split-recorded-older', lang, { count, list: older.map((o) => `${o.effectiveOn} ${t('ratio-split', lang, { num, den })}`).join(', ') })
// packages/telegram/src/i18n-splits.ts
export const SPLITS_CATALOG: Record<string, MsgEntry>   // the six new keys of the spec's table, en and ko verbatim
// apps/server/src/wire/split-notice.ts
interface RunLine { id: number; name: string; ticker: string; status: string; createdAt?: string }
// SplitNoticeDeps.repos gains: ibCycleRepo: Pick<IbCycleRepo, 'latest'>
```

Rules: when `!ctx.announce` it returns at once (no row, no send). IB runs: an active or paused run on the ticker whose `ibCycleRepo.latest(run.id)` has `startDate > effectiveOn` is left out; a read that throws keeps the run (`console.error('[splits] split notice: the cycle of an IB run could not be read:', run.id, ticker, effectiveOn, String(e))`). MR and VR runs: left out when `createdAt !== undefined && createdAt.slice(0, 10) > effectiveOn` ("Cannot be built" 3). `noneAffected` = some active or paused run of any strategy is on the ticker and none is left in the view. The view (with `refreshed: ctx.refreshed`, `amendedFrom: ctx.amendedFrom`, `older: ctx.older`) is built inside the `try` (catch: `[splits] split notice: the runs could not be listed:` and the head alone, with `refreshed` and `amendedFrom`); `renderSplitRecorded` is called after it. Every log line of the file begins `[splits] split notice:`.

**Changed assertions** (intent kept: what the notice logs):
- `apps/server/test/split-notice.test.ts` :172 `'split notice: the corrections of an IB run could not be read:'` → `'[splits] split notice: the corrections of an IB run could not be read:'`; :199 `'split notice: the runs could not be listed:'` → `'[splits] split notice: the runs could not be listed:'`.
- `apps/server/test/split-notice-near-owner.test.ts` :58 `'split notice: the recorded splits could not be read:'` → `'[splits] split notice: the recorded splits could not be read:'`.

- [ ] **Step 1: Failing tests.**

```ts
// split-notice-affected.test.ts
test('an IB run whose latest cycle began after the split and an MR run created after it are left out', ...)
test('all runs left out reads split-recorded-none-affected', ...)       // [HEAD, t('split-recorded-none-affected', 'en')].join('\n')
test('refreshed false with replacedOwner uses the plain head', ...)       // t('split-recorded-head-replaced-plain', 'en', { ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08' })
test('announce false sends and records nothing', ...)                     // rows [], sent []
test('a renderer that throws is logged as such, not as could not be listed', ...)  // spyOn on the `@st/telegram/splits` namespace (or mock.module); the step rejects; no logged line contains 'could not be listed'
test('the older line closes the notice, oldest first', ...)
// split-notice-amend.test.ts
test('an amendment’s head and its mismatch group', ...)                  // amendedFrom { 2, 1 }, split 3-for-1; a run answered 2-for-1 is listed '(2-for-1)' under split-recorded-ib-mismatch
test('on an amendment a run with no answer is named by split-amended-ib, not split-recorded-ib; a run whose latest cycle began after the split is not', ...)
test('an amendment with refreshed false uses split-amended-head-plain', ...)
// packages/telegram/test/splits.test.ts: each new key rendered in en and ko; refreshed absent renders as today
```

- [ ] **Step 2:** `bun test apps/server/test/split-notice packages/telegram`; expected FAIL.
- [ ] **Step 3: Implement**, the three changed assertions and the docs. `wc -l apps/server/src/wire/split-notice.ts` (134 today).
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: the split notice leaves out the runs that assume nothing, says whether prices were refreshed, words a corrected ratio and sums up the older splits"`

---

### Task 9: After a corrected ratio, the changed orders are sent again (decision 5, the owner's resend)

**Files:**
- Modify: `apps/server/src/wire/ib-after-split.ts` (the step's body returns the ids of the runs it sent; then `resendAfterAmendment` when `ctx?.amendedFrom`)
- Create: `apps/server/src/wire/ib-after-split-amend.ts`, `apps/server/test/ib-after-split-amend.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/split-expected.md` (new section "## After a corrected ratio": who gets the orders again, onlyReplace, after 16:00 nothing; "After a split is recorded": the step runs for quiet records and amendments), `docs/agentic_dev/shared/splits.md` ("What follows a record": one line linking it)

**Interfaces:**
- Consumes: `sendChangedOrders(run, lang, deps, { onlyReplace: true })` (`apps/server/src/wire/ib-orders.ts`), `splitAnswerOn` (`apps/server/src/domain/ib/splits.ts`), `nyNowOf` (`apps/server/src/domain/ib/order-day.ts`), `IbAfterSplitDeps`.
- Produces:

```ts
// apps/server/src/wire/ib-after-split-amend.ts
/** After an amendment: every active IB run on the ticker (normTicker) not in `skip`, with no answer on the split's day and whose latest
 *  cycle began on or before it, gets its order day's changed orders with the replace line (`sendChangedOrders`, onlyReplace), one run
 *  after the other. A paused run gets nothing. Never rejects; a run that fails is logged
 *  (`console.error('ib orders after a corrected split failed:', { runId }, String(e))`) and the next one is tried. */
export async function resendAfterAmendment(deps: IbAfterSplitDeps, split: Pick<NewPriceSplit, 'ticker' | 'effectiveOn'>, skip: ReadonlySet<number>): Promise<void>
```

It runs last in `makeIbAfterSplit`'s step, after that step's own sends, whatever their outcome (also when the order day is not today: `sendChangedOrders` then finds nothing sent for it and sends nothing). It holds no run lock itself (`resendIfChanged` takes each run's).

**Changed assertions:** none.

- [ ] **Step 1: Failing tests** (`apps/server/test/ib-after-split-amend.test.ts`, on the fixture of `apps/server/test/ib-after-split.test.ts`; orders sent at 04:30 on the 2-for-1 basis, the provider's row then 3-for-1):

```ts
test('an active run assuming the split, with orders sent today that change, gets exactly one replacing message', ...)  // one sent text containing t('ib-orders-replace', 'en'); one new 'resend' log row
test('orders that come out equal send nothing', ...)
test('a paused run gets nothing', ...)
test('a run that answered the day gets nothing; one answered none is not sent either', ...)   // Review Focus 4
test('a run whose latest cycle began after the split gets nothing', ...)
test('after 16:00 New York nothing is sent', ...)
test('with amendedFrom null no replacing message goes to a run that was not waiting', ...)
test('a run the step already sent is not sent twice', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-after-split-amend.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: after a corrected split ratio, the active IB runs that assumed it get their changed orders again with the replace line"`

---

### Task 10: The daily split sweep (157.7, 160.5; decision 3)

**Files:**
- Modify: `apps/server/src/pipeline/day.ts` (`DayDeps.splitSweep?`), `apps/server/src/pipeline/wire.ts` (the cron), `apps/server/src/main.ts` (`splitSweep: { fetchBars: fetchDailyBarsAndSplits }` in `dayDeps`)
- Create: `apps/server/src/pipeline/split-sweep.ts`, `apps/server/test/split-sweep.test.ts`
- Docs: `docs/agentic_dev/shared/split-pending.md` (new section "## The daily sweep"), `docs/agentic_dev/shared/jobs.md` (a row "10:45 every day | `45 10 * * *` | Split sweep | `sweepSplits`, `apps/server/src/pipeline/split-sweep.ts` | `docs/agentic_dev/shared/split-pending.md`" and the spacing sentence: the sweep at :45 of 10:00)

**Interfaces:**
- Consumes: `tickerList` (`apps/server/src/pipeline/price-bars.ts`), `simBarTickers` (`apps/server/src/domain/bar-tickers.ts`), `nyNow` (`apps/server/src/pipeline/evening-closes.ts`), `RecordSplits` with `{ retryAll: true }`, `deps.repos.priceSplitPendingRepo.tickers()`.
- Produces:

```ts
export const SWEEP_DAYS = 92
export interface SplitSweepDeps { fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }> }
export type SplitSweepResult = 'off' | 'busy' | { tickers: number; recorded: number; pending: number; failed: number }
/** 'off' without deps.splitSweep or deps.recordSplits; 'busy' while one runs (a module flag, cleared in finally). The tickers: tickerList
 *  (owner and sim lists from deps.priceBars when given, else none) then every pending ticker not in it (a failing tickers() is logged, none).
 *  Each: fetchBars(ticker, addDays(today, −SWEEP_DAYS), prevTradingDay(today)), recordSplits(ticker, answer.splits, { retryAll: true });
 *  the bars are not stored; a throw is logged (`[splits] sweep: TICKER failed:`) and counted failed. Ends with
 *  console.log(`[splits] sweep: ${tickers} tickers, ${recorded} recorded, ${pending} pending, ${failed} failed`). Never throws. */
export async function sweepSplits(deps: DayDeps): Promise<SplitSweepResult>
// apps/server/src/pipeline/day.ts
splitSweep?: SplitSweepDeps   // optional: absent, sweepSplits answers 'off'
// apps/server/src/pipeline/wire.ts: new Cron('45 10 * * *', { timezone: 'America/New_York' }, …) logging
//   typeof res === 'string' ? `split sweep: ${res}` : `split sweep: ${res.tickers} tickers, ${res.recorded} recorded, ${res.pending} pending, ${res.failed} failed`
```

**Changed assertions:** none (`apps/server/test/pipeline-jobs.test.ts` checks `toContain` and `others.size > 8`; measured unchanged by adding a job).

- [ ] **Step 1: Failing tests** (`apps/server/test/split-sweep.test.ts`):

```ts
test('the tickers: the live, owner and sim lists then the pending tickers, each once', ...)
test('the window is today − 92 days through the last finished day; Sunday 2026-12-06 asks 2026-09-05 to 2026-12-04', ...)  // Review Focus 5
test('the answer’s splits go to the recorder with retryAll, not quiet', ...)
test('one failing ticker does not stop the others', ...)            // failed 1, the next asked
test('a second start while one runs answers busy', ...)
test('the end line and the counts', ...)                            // recorded and pending summed over the recorder's answers
test('off without splitSweep or recordSplits', ...)
test('startJobs schedules 45 10 * * * in New York', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/split-sweep.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** and the docs. `wc -l apps/server/src/main.ts` (195 today).
- [ ] **Step 4:** `bun run typecheck && bun test`, then the smoke; expected PASS, 1417.
- [ ] **Step 5: Commit.** `git commit -m "feat: a daily 10:45 sweep hands three months of each ticker's splits, and every pending split, to the recorder"`

---

### Task 11: `recordOwner` without `INSERT IGNORE` (161.3)

**Files:**
- Modify: `apps/server/src/db/repos-bars.ts` (`isDuplicateKey` beside `isDeadlock`), `apps/server/src/db/repos-price-splits.ts` (`recordOwner`, both branches)
- Test: `apps/server/test/db-price-splits-owner.test.ts`, `apps/server/test/db-bar-coverage-lock.test.ts` (or a new `apps/server/test/db-errors.test.ts` for `isDuplicateKey`)
- Docs: `docs/agentic_dev/shared/splits.md` ("The owner's rows at the repository level": a plain insert, a duplicate key answers `recorded: false`; `Code:` gains `isDuplicateKey`)

**Interfaces:**
- Produces: `export function isDuplicateKey(e: unknown): boolean` (errno 1062 or code `ER_DUP_ENTRY`, raw or on `.cause`). `recordOwner` inserts plainly; without an answer a duplicate key answers `{ recorded: false, correctionId: null }`; with one, the transaction's duplicate key rolls back and answers the same; any other error rethrows.

**Changed assertions:** none (measured on the DB suite).

- [ ] **Step 1: Failing tests.** `isDuplicateKey` on `{ errno: 1062 }`, `{ cause: { code: 'ER_DUP_ENTRY' } }` true, `{ errno: 1213 }` false; DB: 'recordOwner on an existing row answers recorded false without INSERT IGNORE, with and without an answer' (spy the driver's query text or check that a second call raises no warning row: `SHOW WARNINGS` empty after it).
- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test` and the DB suite; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: recordOwner inserts plainly and reads a duplicate key as recorded false"`

---

### Task 12: The smoke

**Files:**
- Create: `scripts/e2e-split-recorder.ts` (`checkSplitRecorder(s: Story)`), `scripts/e2e-ib-split-amend.ts` (`checkIbSplitAmend`)
- Modify: `scripts/e2e-split-calendar.ts` (calls `checkSplitRecorder(s)` after `checkSplitCalendarMore(w)`, before `checkBarUse(s)`), `scripts/e2e-price-bars-kit.ts` (`BASE` gains `SRA: 140`, `SRB: 170`), `scripts/e2e-ib-stories.ts` (calls `checkIbSplitAmend` last), `scripts/e2e-ib-split-morning.ts` (exports `M`), `scripts/e2e-price-bars-more.ts` (step 4's expected view adds `refreshed: true, older: []`, and an assertion that `price_split_pending` has no CNDB row after)
- Docs: `docs/agentic_dev/testing/e2e-candles.md` (the chain list gains the recorder story between the split calendar and candles for simulations; a new section "## The split recorder"), `docs/agentic_dev/testing/e2e-ib.md` ("nine" → "ten" in the scope, the heading and its list; the new step), `docs/agentic_dev/testing/e2e-ib-more.md` (new section "## IBSA: a corrected split ratio"), `docs/agentic_dev/testing/README.md` (rows 13 and 14, the e2e-ib.md row and every link to the renamed anchor: `grep -rn "the-nine-infinite" docs AGENTS.md`)

**Interfaces:**
- Consumes: `Story`, `Kit` (`scripts/e2e-price-bars-kit.ts`: `k.provider.splits`, `k.provider.fetch`, `k.at`, `s.setTickers`), `makeSplitRecorder`, `cycleStartsOf`, `makeSplitNotice`, `fetchCloseOutcome`, `sweepSplits`, `makeIbKit` (`splits` is the story's own object, so a ratio can be changed between passes; `afterSplit: true`), `t`, `renderSplitRecorded`.

The recorder story (its own recorder over the kit's provider, with a `failing: Set<string>` around its daily fetch, `now` the kit's clock, `cycleStartsOf(s.repos)`, `onRecorded: inOrder('[splits] what follows a recorded split failed:', [makeSplitNotice({ repos, allowedChatIds, send, lang: 'en', now })])`; it saves the provider's clock and the owner's ticker list first and restores both at its end, so the later steps see what they saw before):
1. SRA: daily rows stored directly (`priceHistoryRepo.upsertBars`) on the old basis for `tradingDay(60)` to `tradingDay(99)`; the provider knows 2-for-1 on `tradingDay(70)` and 3-for-1 on `tradingDay(80)` (both older than ten trading days on `tradingDay(100)`), then 2-for-1 on `tradingDay(98)`. A close request on `tradingDay(100)` reporting `tradingDay(98)` → exactly one notice, equal to `renderSplitRecorded({ ticker: 'SRA', effectiveOn: tradingDay(98), numerator: 2, denominator: 1, replacedOwner: false, refreshed: true, ib: [], ibAnswered: [], ibMismatch: [], other: [], nearOwnerSplit: null, older: [{ 70 }, { 80 }] }, 'en')` (plus the calendar line only if the story's notice is given the calendar repositories: it is not); three provider rows; no pending row; every stored close the provider's answer.
2. SRB: stored rows; a recent split whose refresh fails (`failing.add('SRB')`) → `splitsPending: true`, one `price_split_pending` row (`quiet` false); then `failing` cleared and a close request whose answer reports nothing → recorded, the row gone, one notice.
3. The provider adds a 2-for-1 on SRA forty trading days before the story's day (a split no request reported); the owner's list holds SRA; `sweepSplits` → `{ tickers ≥ 1, recorded: 1, pending: 0, failed: 0 }` for it, one notice.
4. The provider now reports `tradingDay(80)` as 4-for-1; a second sweep → one notice equal to `renderSplitRecorded({ …, effectiveOn: tradingDay(80), numerator: 4, denominator: 1, amendedFrom: { numerator: 3, denominator: 1 }, refreshed: true, … }, 'en')`; the row 4-for-1; a stored close before it equals the provider's new answer.

The IB story (IBSA, `makeIbKit` with its own closes, pre-market prices and `splits` object, days `A(1..3)` from `nextTradingDay(M(3))`, the clock as `scripts/e2e-ib-split-morning.ts` sets it): day 1 the run is created and 100 shares typed at 10.00; day 2 the provider reports 2-for-1 dated that morning: the 04:30 pass records it (one `split-recorded-ib` notice naming the run) and sends orders on 200 shares; at 10:00 New York the `splits` object reports 3-for-1 for that day and a close request runs → exactly one notice starting `t('split-amended-head', 'en', { ticker: 'IBSA', num: 3, den: 1, date: A(2), oldNum: 2, oldDen: 1 })` with the line `t('split-amended-ib', 'en', { num: 3, den: 1, list: '#<id> <name>' })`, then exactly one orders message containing `t('ib-orders-replace', 'en')` on 300 shares, and one more `resend` log row for `A(2)`; day 3 nothing more is sent by the amendment.

**Changed assertions:** none existing (measured). Added: the CNDB pending check.

- [ ] **Step 1:** Write the stories; run the smoke; expected `e2e OK — N assertions passed` (N > 1417); record N for Task 14.
- [ ] **Step 2:** `bun run typecheck && bun test`; expected PASS (the docs checker included).
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke's split recorder story (older splits summed up, a pending split retried, the sweep, a corrected ratio) and an IB run whose assumed split's ratio is corrected"`

---

### Task 13: The demo seed

**Files:** none changed (measured: 195 of 195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g3'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g3 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g3'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g3'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 14's followups.

---

### Task 14: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/shared/design-record.md` (one line: "Split recorder and notices (G3): `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md`, `docs/superpowers/plans/2026-12-06-ib-split-recorder.md`, `docs/superpowers/followups/2026-12-06-ib-split-recorder-followups.md`"), `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` (the "Old markers" query replaced by the working form; "G3" lines say what G3 built)
- Create: `docs/superpowers/followups/2026-12-06-ib-split-recorder-followups.md`

- [ ] **Step 1: The followups file.**
  - **Deploy notes** (the spec's, verbatim): before the deploy the owner runs the two queries and reports the rows: D4 `SELECT c.id, c.run_id, r.ticker, c.effective_on, c.ratio_num, c.ratio_den FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id LEFT JOIN price_splits p ON p.ticker = UPPER(TRIM(r.ticker)) AND p.effective_on = c.effective_on WHERE c.kind = 'split' AND p.ticker IS NULL;` (zero rows: Task 15 is built; any row: it is dropped and the rows are looked at by hand) and D5 `SELECT COUNT(*), MAX(trade_date) FROM ib_reference_prices WHERE source = 'last-close';` (zero: Task 16 is built; otherwise dropped); G2's old-markers query, corrected: `SELECT c.id, c.run_id, c.effective_on FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id JOIN price_splits s ON s.ticker = r.ticker AND s.effective_on = c.effective_on WHERE c.kind = 'none';`; migration `0040` creates `price_split_pending` at start-up (pinned whole in `apps/server/test/migration-sql-price-split-pending.test.ts`; its journal `when` is the generator's); the first sweep at 10:45 New York (watch `[splits] sweep:` and `[splits]` pending lines that day; a refresh it sets off may record older splits quietly with one summary line); server only, no web change, no `IB_ENGINE_VERSION` change.
  - **Where the build departs from the design:** "Where the spec cannot be built as written" 1 to 10 of this plan, one line each, and the builder's calls that an operator could notice (`refreshed` optional; `cycleStarts` required; the new topic file).
  - **Known limits:** the spec's "Left open" list, and: `record` stays as the tests' single-row write (no stored-price adjustment); an amendment whose reduced parts exceed `MAX_SPLIT_PART` stays pending; the sweep retries a pending row of a ticker whose daily request keeps failing only when the request answers; `last_tried_at` is the database's clock.
  - **Measured:** this plan's blast-radius tables, the smoke's count (Task 12), the demo seed's 195/195 (Task 13).
  - **The PR's closing list, with evidence:** closes **#152** (152.1 Task 6 `split-recorder-announce.test.ts`; 152.2 Task 6 'a joined split on the oldest stored day …'; 152.3/161.16 Task 8 `split-notice-affected.test.ts`; 152.4 Task 8 'refreshed false with replacedOwner uses the plain head'), **#155** (155.3 Task 7 `split-recorder-amend.test.ts`, Task 1 the amendment DB test, Task 9 `ib-after-split-amend.test.ts`; its last open item), **#157** (157.1 Task 4 and the left-out DB test; 157.2 Tasks 4 and 5 and the rollback DB test; 157.3 Task 7 the joined amendment; 157.4 Task 4 'the recorder never reads the stored rows'; 157.5 Task 3 `send.test.ts`; 157.6 closed as by design (D6, `docs/agentic_dev/shared/prices-and-closes.md` explains the order); 157.7 Task 10 `split-sweep.test.ts` and the smoke's sweep step); **#160 only if Task 15 is built** (then 161.32 and 161.55 are obsolete). Stay open: **#154** (154.4 built, Task 5; 154.3 is G4's), **#161** (built: 161.1, 161.2, 161.10 (Task 2), 161.3 (Task 11), 161.4 (Task 1), 161.5 (Task 4), 161.6, 161.61 (Tasks 4, 5), 161.7, 161.62 (Task 7), 161.8 (Tasks 4, 8, 10), 161.9 (Task 3), 161.16, 161.39 (Task 8), and with Task 15 161.32 and 161.55; every other bullet left), **#228** (built: the third `sameRatio` copy (Task 4), `kept_apart` on a replacing provider's row (Task 1), the old-markers query (this task); the rest left), **#224** (add G3's six Telegram keys to the Korean review).
- [ ] **Step 2:** `bun run typecheck && bun test` (the docs checker); expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the split recorder and notices (G3); G2's old-markers query fixed"`

---

### Task 15 (conditional on the owner's production query D4: skip if it does not answer zero rows): Remove the start-up step `known-splits.ts` (decision 10)

Independent of Task 16.

**Files:**
- Delete: `apps/server/src/market/known-splits.ts`, `apps/server/test/known-splits.test.ts` (subject removed: the spec removes the step)
- Modify: `apps/server/src/main.ts` (the `recordKnownSplits` import and its `void recordKnownSplits(...)` line)
- Docs: `docs/agentic_dev/shared/splits.md` ("Known splits at start" goes; one line under "Removed or legacy": `recordKnownSplits` in `apps/server/src/market/known-splits.ts`, removed by G3 after the production query answered zero rows; the header's "Main code:" and "Scope:"), `docs/agentic_dev/shared/jobs.md` ("What runs at start-up": the `recordKnownSplits` clause and its link go), `docs/superpowers/followups/2026-12-06-ib-split-recorder-followups.md` (#160 closes; 161.32 and 161.55 obsolete)

**Changed assertions:** the 241-line `apps/server/test/known-splits.test.ts` is deleted with its subject; nothing else (grep `recordKnownSplits` and `known-splits` across `apps`, `scripts`, `docs`, `AGENTS.md` after: only the "Removed or legacy" line).

- [ ] **Step 1:** Remove; `grep -rn "recordKnownSplits\|known-splits" apps scripts docs AGENTS.md`; expected only the legacy line and the followups.
- [ ] **Step 2:** `bun run typecheck && bun test`, then the smoke; expected PASS with the Task 12 count.
- [ ] **Step 3: Commit.** `git commit -m "refactor: remove the start-up step for old split corrections (production holds none)"`

---

### Task 16 (conditional on the owner's production query D5: skip if the count is not zero): Remove the `last-close` rewrite (decision 11)

Independent of Task 15.

**Files:**
- Modify: `apps/server/src/domain/repo-types-splits.ts` (`recordGroup(ticker, splits, bars)`; `record(split, bars)`), `apps/server/src/db/repos-price-splits.ts`, `apps/server/test/price-split-fakes.ts` (and its `refs` parameter with its callers if nothing else reads it), `apps/server/src/market/splits.ts` (no `refs`; no close-before lookup), every `record(…, null)` call (`sed` `, [], null)` → `, [])`, measured 139 calls in 58 files; the few with a ref by hand), `apps/server/test/split-recorder-fixture.ts` (`written` loses `ref`)
- Docs: `docs/agentic_dev/shared/splits.md` ("Writing a provider's record"; "Removed or legacy": the recorder no longer rewrites a `last-close` reference row)

**Changed assertions** (subject removed by D5; measure by `grep -rn "last-close" apps/server/test` before starting and list each in the commit body): the rewrite tests `apps/server/test/db-price-splits.test.ts` 'records a split with its bars and rewrites the last-close reference price' (its rewrite assertions go, the rest stays) and 'leaves a premarket reference price alone'; `apps/server/test/price-split-fakes.test.ts` the same two; `apps/server/test/split-recorder.test.ts` 'rewrites the last-close reference price of the split day …' (deleted); `apps/server/test/split-recorder-quiet.test.ts` 'a record without a fetch leaves a stored last-close reference price …' (kept: the row stays as it is); every `written` entry's `ref` field.

- [ ] **Step 1:** Implement; `bun run typecheck && bun test` and the DB suite; expected PASS with only the listed changes.
- [ ] **Step 2:** The smoke; expected the Task 12 count.
- [ ] **Step 3: Commit.** `git commit -m "refactor: the split recorder no longer rewrites last-close reference rows (production holds none)"`

---

## Self-review

- **Spec coverage:** decision 1 (Tasks 4 context, 6 rule, 8 texts), 2 (1 storage, 5 rules), 3 (10), 4 (1 repository, 4 recorder), 5 (1 repository, 7 recorder, 8 texts, 9 resend), 6 (8), 7 (3), 8 (no change; Task 14 closes 157.6), 9 (2: 161.1, 161.2, 161.10; 11: 161.3; 1: 161.4, `kept_apart`, the files; 4 and 8 and 10: 161.8; 4: `sameRatio`; 14: the query), 10 (15), 11 (16), 12 (1); the texts (8); the tests list (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11); the smoke (12); the docs (each task, 14); the deploy notes and closing list (14).
- **Type consistency:** `SplitWrite`, `SplitWriteOutcome`, `PendingSplitRow`, `NewPendingSplit`, `PriceSplitPendingRepo`, `recordGroup(ticker, splits, bars, refs)`, `amendmentRatio`, `adjustHistoryBefore`, `getPriceSplitRepos` (1, 4, 5, 7, 11, 16); `RecordedContext`, `ctxOf` (4, 6, 7, 8, 9); `RecordSplitsOptions { quiet, retryAll }`, `DueSplit`, `SplitOrigin`, `dueSplits`, `PENDING_RETRY_MS` (5, 6, 10); `announced`, `addSummary`, `RECENT_TRADING_DAYS`, `cycleStartsOf`, `cycleStarts` (6, 12); `SplitRecordedView.refreshed/amendedFrom/older/noneAffected`, `SPLITS_CATALOG` (8, 12); `resendAfterAmendment` (9); `sweepSplits`, `SWEEP_DAYS`, `SplitSweepDeps`, `DayDeps.splitSweep` (10, 12); `SEND_TIMEOUT_MS`, `MessageApi` (3); `isDuplicateKey` (11).
- **Proportion:** bodies appear only for `recordGroup`, the recorder's group loop, the pending retry rule and the announce rule; every other step is a signature, a rule and its tests with the spec's values.
