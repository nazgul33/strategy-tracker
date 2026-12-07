# Messages and resends (G6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every IB orders message records whether it reached a Telegram chat; the run page and the web answers say so; the passes send an undelivered message again until the cutoff; a start-up sends the orders that changed while the server was down; one run's messages go out in row order; the owner's answers on a skipped morning send at once; the waiting, `/orders` and "build on this" texts say what is true.

**Architecture:** Migration 0041 adds `ib_day_logs.delivery` (`pending`, `telegram`, `web`, `none`; null for rows before it and for `skipped`/`paused` rows). A new `apps/server/src/domain/send-turns.ts` hands out a send turn inside the run lock right after a row is written; every orders message and the skipped-day message wait for their turn after the lock. `sendIbOrders` waits for the turn, broadcasts, writes the row's delivery and answers it; `sendChangedOrders` answers the delivery. `servedToday` and `planRun` send an undelivered `morning`/`resend` row again (`resendIfChanged` with `undelivered`). A new `apps/server/src/pipeline/ib-startup-resend.ts` runs after the start-up pass. The owner's split answers call `sendWaitingOrders`. `waitingClose` names a wait for a close. `/orders` reads the order day and adds the take-profit line.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, croner, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-07-ib-messages-design.md` (head 363aa39; the owner's decisions D1, D2 and the controller's calls are binding; this plan never reopens them).

## How the blast radius was measured

Baseline on this branch (`main` dca38ed plus the spec only), measured first in a throw-away worktree: `bun run typecheck` clean; `bun test` **8176 pass / 416 skip / 0 fail** (8592 tests, 833 files); DB suite **8540 pass / 0 fail**; smoke **`e2e OK — 1472 assertions passed`**; demo seed **195 checks passed** (`bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_g6 --at 2026-11-30T10:00:00-05:00`; `st_demo_ib_g6` checked absent first and dropped after).

A throw-away prototype (`git worktree add -b ib-g6-proto /tmp/opencode/ib-g6-proto` from 363aa39; removed with `git worktree remove --force` and its branch deleted, nothing committed; its diff kept outside the repo at `/tmp/opencode/g6-proto.diff`) applied the rules stage by stage, running `bun test` after each stage so that every failure is charged to one task: the column and repository (migration 0041 generated with `bun run --cwd apps/server db:generate --name ib_day_log_delivery`: one statement, `ALTER TABLE \`ib_day_logs\` ADD \`delivery\` enum('pending','telegram','web','none');`), the boot sweep, the send turns, `NoticeResult.delivered`, delivery written by `sendIbOrders`, `sendChangedOrders` answering the delivery, the after-candles and reference steps without `ibMorningIdle`, `delivered` in the route answers, the replace head rule, the undelivered retry in the passes and the run detail's `undelivered`, the start-up check, the owner's answers, `waitingClose`, the Telegram and web texts, the web answers, `/orders`. **Migration 0041 was applied only to scratch databases**: the smoke's own `st_e2e_*` (created and dropped by `scripts/e2e.ts`) and, for the DB suite, `st_proto_<random>` created for it and dropped after; `st_test` was never migrated by the prototype.

| Run | Result under the prototype |
| --- | --- |
| typecheck | clean after the mechanical changes listed in Tasks 1, 3, 10 |
| `bun test` | 8088 pass / 416 skip / 88 fail before the listed test edits (48 with `delivered` left out of the route answers, the other 40 are exactly the route-body assertions of Task 4) |
| DB suite (`st_proto_<random>`) | 8452 pass / 88 fail: the same failures, **no DB-only failure** (the three DB `toEqual`s of Task 1 were already edited) |
| smoke | first failure `scripts/e2e-ib-capture.ts` :130 (`delivered` in the confirm-all body); after the Task 4 edits, `scripts/e2e-split-calendar-ib.ts` :186 (IBSY: the owner's split now sends); after the Task 7 edit **`e2e OK — 1470 assertions passed`** |
| demo seed (`st_demo_ib_g6proto`, dropped after) | **195 checks passed**, no change |

A first prototype with one module-level chain of send turns hung 40 tests for 5 s each (a turn taken by a test that never sends, then a send of the same run id in a later test): see "Cannot be built" 1.

The failing existing tests by cause (bun stops a test at its first failing `expect`; the line is that one; each is listed again in its task with old → new and intent; the implementer updates the rest of each listed test to the same intent and lists every changed line in the commit body):

| Cause (task) | Tests |
| --- | --- |
| The delivery column in the row types (Task 1) | 3 assertions: `apps/server/test/db-ib-sent.test.ts` :39 (seven rows), :70; `apps/server/test/db-ib.test.ts` :292; 1 unit: `apps/server/test/ib-sent-rows.test.ts` :13. Mechanical (typecheck): `delivery: null` in the hand-made rows of `apps/server/src/sim/ib-sim-day.ts` :60, `apps/server/test/ib-fakes.ts` :57 (`sentOrdersOfOrders`), `apps/server/test/ib-day-judgement.test.ts` :14, `apps/server/test/ib-day-sent-at.test.ts` :26, `apps/server/test/ib-sent-rows.test.ts` :7, `apps/server/test/ib-sim-cycle.test.ts` :53, `apps/server/test/ib-log-check-early.test.ts` :27, `apps/server/test/ib-log-check.test.ts` :164; `ibDayLogRepo: { sweepPendingDelivery: async () => 0 }` in the boot-sweep repos of `apps/server/test/boot-sweeps.test.ts` (the `repos` object :25 and the call :74), `apps/server/test/db-sim-list.test.ts` :98, `apps/server/test/wire-capture-queue-answering.test.ts` :215 |
| Delivery in the senders, the turns, no wait for a pass (Task 3) | `apps/server/test/broadcast.test.ts` 9 assertions (:186, :202, :206, :210, :214, :218, :222, :226, :230); `apps/server/test/ib-day-split-blocks.test.ts` :186; `apps/server/test/ib-after-candles-pass.test.ts` its 4 tests (their subject, the wait, is removed; replaced); `apps/server/test/ib-premarket-candles.test.ts` :94 (same). Cascade only: `apps/server/test/ib-early-close.test.ts` :93 fails while the hung pass of the old after-candles test leaks; it passes once that file is rewritten. Mechanical: `turn.done()` after a direct `logIbPlan` that sends nothing in `apps/server/test/ib-log-kind.test.ts` (`resend` helper :24), `apps/server/test/ib-premarket-pass-more.test.ts` :26, :37, `apps/server/test/wire-ib-actions-fills-orders.test.ts` (`sendPlan` :62), `apps/server/test/ib-after-candles-fixture.ts` (`sendMorning` :44) |
| `delivered` in the route answers (Task 4) | 40 tests in 11 files: `apps/server/test/http-ib-settle.test.ts` :8 (`NOTHING`), :53, :98, :114 (5 tests); `apps/server/test/http-ib-settle-undo.test.ts` :16, :28; `apps/server/test/http-ib-settle-by-hand.test.ts` :34, :49, :174; `apps/server/test/http-ib-settings-reverse.test.ts` :57, :70, :102, :123; `apps/server/test/http-ib-reference.test.ts` :37, :53, :63, :73, :83, :92, :101, :109, :135; `apps/server/test/http-ib-reference-others.test.ts` :33, :47, :57; `apps/server/test/http-ib-reference-jump.test.ts` :45, :58, :67, :75, :86, :119; `apps/server/test/http-ib-pending-keep.test.ts` :25; `apps/server/test/http-ib-pending-confirm.test.ts` :32; `apps/server/test/http-ib-pending-confirm-all.test.ts` :8 (`ZEROS`, used at :34), :53; `apps/server/test/http-ib-log.test.ts` :178, :198, :216, :230. Smoke: 17 assertions (Task 4) |
| The owner's answers send at once and their texts (Task 7) | `apps/server/test/ib-day-expected-split.test.ts` :6 `TEXT` (4 tests: :25, :44, :81, :94); `packages/telegram/test/ib-skipped.test.ts` :37; `packages/telegram/test/ib-split-texts.test.ts` :43, :52; `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` :41 `TEXT` (:97), :111 (2 tests). Smoke: IBSY, 2 changed, 2 replaced |
| "These orders build on this" (Task 9) | 22 tests: `apps/server/test/ib-day-assumed-fills.test.ts` :11 `HOW`, :65, :108, :119 (7 tests); `apps/server/test/http-ib-log-assumed.test.ts` :80; `packages/telegram/test/ib-assumed-days.test.ts` :34 to :36 (`HOW`, `HOW_KO`, `HOW_NO_BUTTON`), :166, :176, :193 (10 tests); `packages/telegram/test/ib-assumed-chunks.test.ts` :25; `packages/telegram/test/ib-assumed-cap.test.ts` :29, :88, :93, :94 (3 tests) |
| The web answers (Task 10) | 10 tests: `apps/web/src/pages/IbRunActions.test.tsx` :230; `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx` :126; `apps/web/src/components/ib/IbPendingRowsCycleEnd.test.tsx` :125; `apps/web/src/components/ib/IbPendingRowsActions.test.tsx` :117; `apps/web/src/components/ib/IbPendingPanelUndo.test.tsx` :107; `apps/web/src/components/ib/IbPendingPanelResent.test.tsx` :79, :92; `apps/web/src/components/ib/IbOrdersPanel.test.tsx` :208, :261. Mechanical (typecheck): see Task 10 |
| `/orders` reads provisional rows (Task 11) | 1: `apps/server/test/wire-ib-status.test.ts` :218 |
| Catalog order (Tasks 7, 8, 10) | `apps/web/src/catalog.test.ts` :36 fails when a key is appended out of `localeCompare` order: insert each new web key in order (not a changed assertion) |

The smoke and the demo seed:

| Script | Assertions |
| --- | --- |
| `scripts/e2e-ib-capture.ts` :130; `scripts/e2e-ib-capture-total.ts` :55; `scripts/e2e-ib-capture-more.ts` :59, :117, :235; `scripts/e2e-ib-fills.ts` :77, :87, :101; `scripts/e2e-ib-fills-rows.ts` :45, :56, :64, :70, :79, :125; `scripts/e2e-ib-fills-end.ts` :136; `scripts/e2e-ib-candles-end.ts` :178, :184 | 17 changed in Task 4: each whole-body comparison gains `delivered` (`true` beside `resent: true`, `false` beside `resent: false`) |
| `scripts/e2e-split-calendar-ib.ts` (IBSY, :183 to :199) | Task 7: 2 changed (the page reads `sent: 'same'`; the split sends the orders at once), 2 replaced (the "Resend" step after the split); 1472 → 1470 |
| a new `scripts/e2e-ib-delivery.ts` (IBDL) | Task 12: added |
| `scripts/demo-seed*.ts` | none (195/195 under the prototype) |

## Where the spec cannot be built as written, and how this plan resolves it

1. **`takeSendTurn(runId)` as one chain per run id.** A turn that is taken and never used (a caller that logs and does not send: many tests call `logIbPlan` or `resendIfChanged` directly) holds every later send of that run id 2 minutes, across independent repository sets (measured: 40 tests timed out). **Resolution:** `takeSendTurn(scope: object, runId: number, timer?: TurnTimer)`: the chains are kept per repositories object (`WeakMap<object, Map<number, Promise<void>>>`, as `noticeOnce` keeps its keys; production has one); every caller passes its `repos`. A test that logs without sending and then sends the same run in the same fakes calls `turn.done()` (four mechanical sites, Task 3).
2. **`sendChangedOrders` answers "null when nothing was logged or recorded, else the delivery".** The delivery alone does not say whether a notice row was recorded, and "Resend" keeps `sent` = recorded. **Resolution:** `sendIbOrders` answers `{ delivery: IbDelivery; recorded: number }`; `sendChangedOrders` answers `recorded > 0 ? delivery : null`; the Resend route answers `sent: recorded > 0`.
3. **"The run counts `sent` when the new row's delivery is `telegram` or `web`, else `failed`"** is said of the retry only. **Resolution:** the retry counts by delivery; the first `morning` send counts `sent` whatever its delivery, as today (the day is a sent day; measured: no pass count changes).
4. **`IbPlanView.waitingClose` on an `unsettled` plan:** `planView` has no parts or cycle to compute it from. **Resolution:** `ensureCycle` answers `waitingClose: ISODate | null` beside `waiting` (`waitingClose(parts, cycle, morning.date)` when `waiting`, else null); `planView` takes an optional input `waitingClose` and sets it on an `unsettled` plan (null otherwise); `orderDayPlan`, `planRun`, `skippedDay` and `buildIbDetail` pass it.
5. **The Telegram split answer "as the dismissal does".** `answerSplit` answers only the reply. **Resolution:** it answers `Reply & { answered?: IbRunRow }`; `onIbAction` sends the reply first, then, when `answered` is set, awaits `sendWaitingOrders(deps, answered.ticker, [], 'a split answer')` (`IbActionDeps` satisfies `IbWaitingSendDeps`; no `fetchPreMarketPrice`).
6. **`/orders` "lists the order day":** `ibOrdersBlocks(repos, lang, today)` has no order day. **Resolution:** `ibOrdersBlocks(repos: IbRepos & IbLoadRepos, lang, today, orderDate)`; its one caller (`apps/server/src/wire/capture.ts`) passes `orderDay(nyNowOf(deps))`.
7. **Smoke IBSY "the assertion moves from the pass to the route".** The story checks the split's route, then "Resend". **Resolution:** the two assertions after `POST /splits` change (the page reads `sent: 'same'`; one orders message to the web's chat, rows `['resend', 'skipped']`, the hold gone) and the two "Resend" assertions after them are removed, their subject now being the route's send (1472 → 1470).
8. **"`ibMorningIdle` stays for the reference press and the collect route" while the turns order the sends.** Nothing to resolve; the plan keeps both waits and removes only the two in `resendAfterCandles` and `referenceAfterCandles`.
9. **`apps/server/test/ib-fakes.ts` is at 301 lines.** The two fake methods go in as one line each (303); no split (it is the shared fake; "~300").

## Builder's calls

- **Files.** New: `apps/server/src/domain/send-turns.ts`, `apps/server/src/domain/ib/delivery.ts` (`deliveryOf`, `dayDelivery`), `apps/server/src/pipeline/ib-startup-resend.ts`, `apps/server/db/migrations/0041_ib_day_log_delivery.sql` (generated), `scripts/e2e-ib-delivery.ts`; tests named in each task.
- `IbDelivery` lives in `apps/server/src/domain/ib/repo-types.ts`; `MESSAGE_KINDS` beside `SENT_KINDS` in `apps/server/src/domain/ib/sent-orders.ts` (as the spec says).
- `NewIbDayLog.delivery` is optional (`delivery?: IbDelivery | null`, absent = null), so every hand-made insert stays valid; `logRow` sets `'pending'` for `morning`, `resend` and `provisional`.
- The turn's wait log line: `console.log('send turn: the previous message of the run is still going after 2 minutes; sending anyway:', { runId })`.
- `sendIbOrders` writes the delivery after the turn is done; a failing `setDelivery` is logged (`ib orders delivery write failed:`) and the answer stands.
- The web shows one text per answer through `resentText(t, { resent, delivered })` in `apps/web/src/components/ib/ibText.ts`.
- Labels: the waiting messages use the label `ib-waiting` (`skippedDay` for `unsettled`, `tellWaiting`).
- `/status and /orders` moves from `docs/agentic_dev/strategies/ib/telegram.md` to `docs/agentic_dev/strategies/ib/telegram-days.md` in the task that pushes `telegram.md` past 25,600 bytes (`wc -c` after each edit); links to the moved anchor follow.

## Global Constraints

- One migration, 0041, generated by `bun run --cwd apps/server db:generate --name ib_day_log_delivery` from `apps/server/src/db/schema-ib.ts`, nothing edited by hand, pinned whole in `apps/server/test/migration-sql-ib-delivery.test.ts`, noted in `docs/agentic_dev/shared/migrations.md`. Never apply it to `st_test` by hand. `IB_ENGINE_VERSION` does not change.
- "The plan is read and its row written under the run lock, the message is sent after the lock is let go; nothing that holds a run lock calls a sender. `withRunLock` stays non-reentrant." A turn is taken inside the lock right after the row is written; it is waited for outside the lock.
- Every new or changed user-facing string in English and Korean, copied verbatim from the task text (the spec's tables); log lines English only. No Chinese or Russian characters anywhere. New web keys go into `apps/web/src/i18n/en.json` and `ko.json` in `localeCompare` order (`apps/web/src/catalog.test.ts`).
- No source or test file over ~300 lines (`wc -l` every file you grow; new tests go in new sibling files). `packages/*` never import `apps/*`. Money in bigint myriadths.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new, intent). A test is replaced only where the spec removes its subject (named with its replacement). An existing assertion that fails and is not listed in your task: stop and ask.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 1, 3, 5 and 11 also run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (Task 1 is the first to migrate `st_test`, through the suite, as every migration does). Tasks 3, 4, 5, 6, 7, 8, 9, 11 and 12 also run the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root. A task that changes a shared type or contract fixes every caller and test in the same task.
- **The smoke never goes red at a commit:** Task 4 is the first task whose rules change what the smoke asserts; it edits its 17 assertions in the same commit (green: 1472). Task 7 edits IBSY in its commit (green: 1470). Task 12 adds the IBDL story (green: more than 1470). Every other task leaves the count where it found it; a change there is a stop-and-ask.
- Agent docs (AGENTS.md "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192 (`docs/agentic_dev/strategies/ib/README.md` is at 8,149: no new IB topic file); facts once, linked elsewhere; present tense.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A Telegram call that never returns.** Expected: the run's next message waits `SEND_TURN_WAIT_MS` (120,000 ms) and no longer, logs one line and goes out; other runs never wait. Test in Task 2 (injected timer).
2. **Two allowed chats, the second chunk of one fails.** Expected: that chat is not counted, the other is, the row reads `telegram`, the page shows nothing; with every chat failing a part, `none`. Test in Task 3.
3. **A restart between the row and the send.** Expected: the `pending` row reads `none` after the boot sweep; the next pass (05:00 or a retry slot) sends a `resend` row with no replace head (the message may arrive twice). Test in Task 5.
4. **An undelivered 04:30 message, then a settle at 10:00 whose changed orders reach the chat.** Expected: the settle's message has no replace head (nothing earlier reached the owner), the page's `undelivered` turns false, the 10:30 pass sends nothing. Test in Task 5.
5. **A deploy at 10:00 while a cron pass is running.** Expected: the start-up check never doubles the pass's message (it reads `same` or nothing sent) and the rows' messages go out in row order. Test in Task 6.

---

### Task 1: Migration 0041, the delivery of a row, the boot sweep (decision 2's storage; decision 10)

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ibDayLogs` gains `delivery: mysqlEnum('delivery', ['pending', 'telegram', 'web', 'none'])`, nullable, after `createdAt`), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/db/repos-ib.ts` (`ibDayLogRepo`; `sentRows` selects `delivery`), `apps/server/src/domain/ib/day-log.ts` (`logRow`), `apps/server/src/domain/ib/sent-orders.ts` (`MESSAGE_KINDS`, `IbSentDayRow.delivery`, `sentOrdersOf`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps` fifth step), `apps/server/test/ib-fakes.ts` (fake `setDelivery`, `sweepPendingDelivery`, rows stored with `delivery: row.delivery ?? null`, `sentRows` maps `delivery`), the mechanical sites and changed tests below
- Generate: `apps/server/db/migrations/0041_ib_day_log_delivery.sql` and its `meta/` snapshot and journal entry (`bun run --cwd apps/server db:generate --name ib_day_log_delivery`)
- Create: `apps/server/test/migration-sql-ib-delivery.test.ts`, `apps/server/test/db-ib-day-delivery.test.ts` (DB), `apps/server/test/ib-day-delivery-fake.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-log.md` ("## Row kinds and `SENT_KINDS`": the `delivery` column, `pending` at insert for `morning`, `resend`, `provisional`, null for `skipped`, `paused` and every row before 0041 (read as delivered, never retried); `MESSAGE_KINDS` beside `SENT_KINDS` and that it is read only for the delivery state, the retry and `/orders`; `Code:` gains `MESSAGE_KINDS`, `setDelivery`, `sweepPendingDelivery`), `docs/agentic_dev/shared/migrations.md` (new "## 0041: the delivery of an IB orders message": one generated `ALTER TABLE`, nothing by hand, pinned by `apps/server/test/migration-sql-ib-delivery.test.ts`), `docs/agentic_dev/shared/capture-and-bot.md` ("## The start-up sweeps": a fifth step sets every `pending` row to `none`; `Code:` gains `sweepPendingDelivery`)

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/ib/repo-types.ts
export type IbDelivery = 'pending' | 'telegram' | 'web' | 'none'
export interface IbDayLogRow { /* as today */ delivery: IbDelivery | null }
export type NewIbDayLog = Omit<IbDayLogRow, 'id' | 'createdAt' | 'delivery'> & { at?: number; delivery?: IbDelivery | null }
export interface IbSentRow { id: number; tradeDate: ISODate; ordersJson: string; cycleSeq: number | null; sentAt: number; delivery: IbDelivery | null }
export interface IbDayLogRepo {
  /* as today, plus: */
  /** Writes the row's delivery, by id. */
  setDelivery(id: number, delivery: IbDelivery): Promise<void>
  /** Every row whose delivery is 'pending' becomes 'none'; the count. */
  sweepPendingDelivery(): Promise<number>
}
// apps/server/src/domain/ib/sent-orders.ts
export const MESSAGE_KINDS = ['morning', 'resend', 'provisional'] as const
export interface IbSentDayRow { id: number; sentAt: number; cycleSeq: number | null; orders: IbOrder[] | null; delivery: IbDelivery | null }
// apps/server/src/domain/ib/day-log.ts — logRow adds delivery: 'pending' for kind 'morning' | 'resend' | 'provisional', nothing for the others
// apps/server/src/wire/boot-sweeps.ts — BootSweepRepos gains ibDayLogRepo: { sweepPendingDelivery(): Promise<number> }; fifth step, last, own try/catch:
//   log `[main] marked ${n} unfinished IB orders message(s) undelivered` when n > 0; on throw `[main] IB delivery sweep failed (continuing):`
```

- DB: `setDelivery` is `UPDATE ib_day_logs SET delivery = ? WHERE id = ?`; `sweepPendingDelivery` `UPDATE … SET delivery = 'none' WHERE delivery = 'pending'` answering `affectedRows`. `listSent`, `sentForDates`, `latestForDate`, `get`, `listForDate` carry the column.

**Changed assertions** (old → new; intent: the read rows carry their delivery):
- `apps/server/test/db-ib-sent.test.ts` 'listSent …' :39 to :47: each expected row `{ id, tradeDate, ordersJson, cycleSeq, sentAt }` → the same with `delivery: null` (the helper inserts with no delivery); 'sentForDates …' :70, :71: the same.
- `apps/server/test/db-ib.test.ts` :292: `{ id: m3, …, sentAt: rows[0]!.sentAt }` → with `delivery: null`.
- `apps/server/test/ib-sent-rows.test.ts` 'a day keeps the orders of its newest row …' :13 to :18: every `rows` entry gains `delivery: null` (the `row` helper :7 gives `delivery: null`).
- Mechanical (type only, no expectation): the `delivery: null` and boot-sweep stub sites of the blast-radius table's Task 1 row.

- [ ] **Step 1: Failing tests.**

```ts
// migration-sql-ib-delivery.test.ts (as migration-sql-ib-notices.test.ts pins 0033)
test('0041 adds the nullable delivery column to ib_day_logs, and nothing else', ...)
// files of '0041_*.sql' === ['0041_ib_day_log_delivery.sql']; statements === ["ALTER TABLE `ib_day_logs` ADD `delivery` enum('pending','telegram','web','none');"]
// no DROP|RENAME; journal entries[41].tag === '0041_ib_day_log_delivery' and entries[41].when > entries[40].when
// db-ib-day-delivery.test.ts (DB, skips without TEST_DATABASE_URL)
test('a morning row from logRow is pending; a skipped row is null; setDelivery writes by id', ...)
// insert(logRow('morning', …)) → get().delivery === 'pending'; insert(logRow('skipped', …)) → null; setDelivery(id, 'telegram') → get().delivery === 'telegram'
test('sweepPendingDelivery turns every pending row none and answers the count', ...)   // rows pending, pending, telegram, null → 2; then pending none left
test('listSent, sentForDates and latestForDate carry the delivery', ...)   // listSent(...)[0].delivery === 'none' after setDelivery(id, 'none'); latestForDate(..., MESSAGE_KINDS) answers a provisional row newer than a resend
// ib-day-delivery-fake.test.ts — the same three cases on makeFakes() (the fake and the DB agree)
// boot-sweeps.test.ts (new tests)
test('the fifth step marks pending rows undelivered and logs the count', ...)   // sweepPendingDelivery returns 2 → log line '[main] marked 2 unfinished IB orders message(s) undelivered'
test('a failing delivery sweep is logged and the boot goes on', ...)   // throws → resolves { expiredChoices: [...] } as without it
```

- [ ] **Step 2:** `bun test apps/server/test/migration-sql-ib-delivery.test.ts apps/server/test/ib-day-delivery-fake.test.ts apps/server/test/boot-sweeps.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the schema edit, `db:generate`, the interfaces, the fakes, the mechanical sites, the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, then the DB suite; expected PASS (8176 + new).
- [ ] **Step 5: Commit.** `git commit -m "feat: migration 0041: the delivery of an IB orders message, and its boot sweep"`

---

### Task 2: Send turns (decision 4's module)

**Files:**
- Create: `apps/server/src/domain/send-turns.ts`, `apps/server/test/send-turns.test.ts`
- Docs: `docs/agentic_dev/shared/runs-and-locks.md` (new "## Send turns: one run's messages in row order" after the `withRunLocks` section: taken inside the run lock right after a row is written, waited for outside it, kept per repositories object, the 2-minute bound and its log line, `done()` idempotent; `Code:` `apps/server/src/domain/send-turns.ts` (`takeSendTurn`, `SEND_TURN_WAIT_MS`); `Tests:` the new file)

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/send-turns.ts
export const SEND_TURN_WAIT_MS = 120_000
export interface SendTurn { wait(): Promise<void>; done(): void }
export interface TurnTimer { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
/** Call inside the run lock right after the row is written. `scope`: the repositories object (production has one). */
export function takeSendTurn(scope: object, runId: number, timer?: TurnTimer): SendTurn
```

- The chain (not fixed by the signature):

```text
tails = WeakMap<scope, Map<runId, Promise<void>>>
take: prev = tails[scope][runId] ?? resolved; mine = new deferred; tails[scope][runId] = mine; when mine settles and is still the tail, delete it
wait(): race(prev, timer.set(SEND_TURN_WAIT_MS) → log the line, resolve); clear the timer when it settles
done(): resolve mine (a second call does nothing)
```

**Changed assertions:** none.

- [ ] **Step 1: Failing tests** (`send-turns.test.ts`, a fake `TurnTimer` that records its callbacks and fires them on demand):

```ts
test('two turns of one run send in turn order even when the first send is slower', ...)
// a = take(S, 1); b = take(S, 1); b.wait() not settled until a.done(); order of sends ['a', 'b'] when a's send resolves after b's wait began
test('turns of two runs do not wait for each other', ...)   // take(S, 1) never done; take(S, 2).wait() resolves at once
test('turns of two repositories objects do not wait for each other', ...)   // take(S1, 1) never done; take(S2, 1).wait() resolves at once
test('a turn never done holds the next one SEND_TURN_WAIT_MS and no longer, with one log line', ...)
// fake timer: the set call has ms === 120_000; before firing, b.wait() unsettled; after firing, settled; one console.log starting 'send turn:'
test('done() twice is harmless; a turn taken after a done one waits for nothing', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/send-turns.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** and the doc.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: send turns keep one run's messages in row order"`

---

### Task 3: Every orders message records its delivery and waits for its turn; the steps after candles no longer wait for a pass (decisions 2, 4; 201.5, 201.6, N4)

**Files:**
- Create: `apps/server/src/domain/ib/delivery.ts`, `apps/server/test/ib-orders-delivery.test.ts`, `apps/server/test/ib-send-order.test.ts`
- Modify: `apps/server/src/wire/broadcast.ts` (`NoticeResult.delivered`, `broadcastNotice`), `apps/server/src/wire/ib-orders.ts` (`sendIbOrders`, `sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`logPlan`, `logIbPlan`, `resendIfChanged` answer a turn), `apps/server/src/pipeline/ib-day.ts` (`planRun`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay` takes and waits for a turn), `apps/server/src/http/routes/ib-log.ts` (`sent: recorded > 0`, no other change in this task), every `sendChangedOrders` caller (`apps/server/src/http/routes/ib-entries.ts` `resendAfter` users, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/http/routes/ib-settings.ts`, `apps/server/src/http/routes/ib-reference.ts`: `resent` = answer `!== null`, the bodies unchanged in this task; `apps/server/src/wire/ib-premarket.ts`, `apps/server/src/wire/ib-waiting-send.ts`, `apps/server/src/wire/ib-after-candles.ts`, `apps/server/src/wire/ib-actions.ts`, `apps/server/src/wire/ib-after-split-amend.ts`), `apps/server/src/wire/ib-after-candles.ts` (`resendAfterCandles`: the `ibMorningBusy`/`ibMorningIdle` wait and its log line go), `apps/server/src/wire/ib-premarket.ts` (`referenceAfterCandles`: the same), the changed tests below
- Docs: `docs/agentic_dev/shared/notices.md` ("## `broadcastNotice`…": `delivered` counts allowed chats that got every part; none allowed: 0), `docs/agentic_dev/strategies/ib/telegram.md` ("## How an IB message goes out": an orders message's delivery `telegram`/`none`/`web`/`pending`, written by `sendIbOrders`; the turns; "## Orders sent again after a past day gains candles": no wait for a pass, the order held by the turns; 201.4 by design: the resend carries any other waiting change (a typed fill), the replace head names no cause), `docs/agentic_dev/strategies/ib/morning.md` ("## Sending changed orders: sendChangedOrders and resendIfChanged": answers the delivery or null; every sender takes a turn), `docs/agentic_dev/strategies/ib/reference.md` (the step after candles no longer awaits `ibMorningIdle`; the press still does), `docs/agentic_dev/shared/candles-job.md` ("## After the tickers: messages and three Infinite Buying steps": the after-candles and reference steps no longer await `ibMorningIdle`), `docs/agentic_dev/strategies/ib/telegram-days.md` (the skipped-day message waits for its turn)

**Interfaces:**
- Consumes: Task 1 (`IbDelivery`, `setDelivery`), Task 2 (`takeSendTurn`, `SendTurn`).
- Produces:

```ts
// apps/server/src/wire/broadcast.ts
export interface NoticeResult { failed: number; recorded: number; /** allowed chats that got every part (each chunk, the buttons with the last) */ delivered: number }
// apps/server/src/domain/ib/delivery.ts
/** 'web' with no allowed chat; else 'telegram' when delivered > 0, 'none' otherwise. */
export function deliveryOf(allowedChats: number, res: Pick<NoticeResult, 'delivered'>): IbDelivery
// apps/server/src/wire/ib-orders.ts
export interface IbLoggedOrders { logId: number; chunks: string[]; turn: SendTurn }
/** Waits for the turn, broadcasts (kind 'ib-orders'), marks the turn done (finally), writes the row's delivery; a throw before the end writes 'none'. Never rejects. */
export function sendIbOrders(
  deps: BroadcastDeps<number>, dayLogs: Pick<IbDayLogRepo, 'setDelivery'>, runId: number, logged: IbLoggedOrders,
  plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>, lang: Lang,
): Promise<{ delivery: IbDelivery; recorded: number }>
/** null when nothing was logged or no notice row was recorded; else the delivery. Never throws. */
export function sendChangedOrders(run: IbRunRow, lang: Lang, deps: IbSendDeps & { notify: BroadcastDeps<number> }, opts?: IbResendOpts): Promise<IbDelivery | null>
// apps/server/src/domain/ib/resend.ts — logPlan's turn: takeSendTurn(deps.repos, run.id) right after the insert (and the hold lift)
export function logIbPlan(run, lang, deps): Promise<'blocked' | { logId: number; chunks: string[]; turn: SendTurn; date: string; assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[] }>
export function resendIfChanged(run, lang, deps, opts?): Promise<{ logId: number; chunks: string[]; turn: SendTurn; plan: IbPlanView } | null>
```

- `planRun`: the `morning` insert's id and `takeSendTurn(repos, run.id)` go into the step (`logged: IbLoggedOrders`); after the lock `sendIbOrders(notify, repos.ibDayLogRepo, run.id, step.logged, step.plan, lang)`; the outcome stays `'sent'` ("Cannot be built" 3). `skippedDay`: `takeSendTurn(repos, id)` after the `skipped` insert; after the lock `await turn.wait()`, `notifyDay(...)`, `turn.done()` in a `finally`.

**Changed assertions** (intent: the result says how many chats got the whole message; the steps after candles do not wait for a pass, the turns keep the order):
- `apps/server/test/broadcast.test.ts`: the nine results gain `delivered`: :186 `{ failed: 1, recorded: 1 }` → `{ failed: 1, recorded: 1, delivered: 0 }`; :202 → `delivered: 2`; :206 → `1`; :210 → `1`; :214 → `0`; :218 → `1`; :222 → `0`; :226 → `2`; :230 → `0`.
- `apps/server/test/ib-day-split-blocks.test.ts` :186 `sendChangedOrders(...)).toBe(false)` → `.toBeNull()`.
- `apps/server/test/ib-after-candles-pass.test.ts`: its four tests ('the step sends nothing until the pass's message is out…', 'a pass that throws still lets the step go on', 'a pass that is hung when the step is called holds it until it returns…', 'with no pass running the step does not wait') test the removed wait (:40 asserts its log line). Replaced by: 'while a pass holds its morning message the step logs its replacement at once and sends it after the morning message' (before `release()`: rows `['morning', 'resend']`, `t.out` is `[]`, `step` not settled; after it: `await step` is 1, `t.out[0]` has no `REPLACES`, `t.out[1]` has it), 'the step never logs a wait line' (no console.log call starting `[ib-after-candles] a pass`), 'a pass that throws does not hold the step' (kept as is, without `ibMorningIdle`), 'with no pass running the step sends at once'.
- `apps/server/test/ib-premarket-candles.test.ts` 'waits for a running pass: nothing is stored until the pass has returned' :94 → 'does not wait for a running pass: the price is stored at once, the replacement goes out after the pass's message': `s.f.ib.refs` equals `[REF]` before `release()`, `s.sent` has length 0 before it; after `await pass` and `await step`: `step` is 1, `s.sent` has length 2 and the replacement is the second.
- Mechanical: `turn.done()` after the direct `logIbPlan` in `apps/server/test/ib-log-kind.test.ts` (`resend` helper), `apps/server/test/ib-premarket-pass-more.test.ts` :26 and :37, `apps/server/test/wire-ib-actions-fills-orders.test.ts` (`sendPlan`), `apps/server/test/ib-after-candles-fixture.ts` (`sendMorning`).

- [ ] **Step 1: Failing tests.**

```ts
// broadcast.test.ts (new)
test('delivered counts chats that got every part; a chat whose second part threw is not delivered', ...)   // ['a','b'], send fails 'a:p2' with PARTS → delivered 1
test('no allowed chat answers delivered 0', ...)
// ib-orders-delivery.test.ts (ibDaySetup; a row inserted with logRow('resend', …) and a turn from takeSendTurn(s.f.repos, runId))
test('sendIbOrders writes telegram when a chat got it', ...)      // answer { delivery: 'telegram', recorded: 1 }; the row's delivery 'telegram'
test('every chat throws: none', ...)                               // deps.send throws → 'none'; row 'none'
test('no allowed chat: web', ...)                                  // allowedChatIds [] → 'web'; row 'web'
test('a send that throws before it ends writes none', ...)         // plan whose buttons builder throws (assumedSplits not an array, `as never`) → 'none'
test('the row is pending between the insert and the send', ...)    // send gated: the row reads 'pending' while the gate is shut
test('sendChangedOrders answers the delivery, and null when nothing is logged', ...)   // a changed final plan → 'telegram'; same orders → null
// ib-send-order.test.ts
test('a skip message and the orders a dismissal sends right after it arrive skip first', ...)
// the skip's send gated; the dismissal's sendWaitingOrders started meanwhile; after the gate opens the chat's texts are [skip, orders]
test('a pass\'s morning message and a settle\'s replacement arrive in row order (201.5)', ...)
// the pass's send gated after its row; a settle through the route resends; texts [morning, replacement]; rows ['morning', 'resend']
```

- [ ] **Step 2:** `bun test apps/server/test/broadcast.test.ts apps/server/test/ib-orders-delivery.test.ts apps/server/test/ib-send-order.test.ts`; expected FAIL.
- [ ] **Step 3: Implement** the interfaces, the callers, the listed test changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke; expected PASS, smoke `e2e OK — 1472 assertions passed` (measured).
- [ ] **Step 5: Commit.** `git commit -m "feat: IB orders messages record their delivery and go out in row order; the candle steps no longer wait for a pass"`

---

### Task 4: The web answers say whether the orders reached Telegram (decision 2's routes; 168.1, N1)

**Files:**
- Modify: `apps/server/src/http/routes/ib-entries.ts` (`POST /runs/:id/assumed`, `PUT /runs/:id/assumed/:date`, `DELETE /runs/:id/settles/:settleId`), `apps/server/src/http/routes/ib-pending.ts` (confirm, confirm-all), `apps/server/src/http/routes/ib-settings.ts` (`reverseFrom: 'now'`), `apps/server/src/http/routes/ib-reference.ts` (every answer, `too-early` included), `apps/server/src/http/routes/ib-log.ts` (`POST /runs/:id/resend`), the changed tests and smoke scripts below
- Test: `apps/server/test/http-ib-delivered.test.ts` (new)
- Docs: `docs/agentic_dev/strategies/ib/api.md` ("## Runs" for resend and reference, "## Settings and the reverse threshold", "## Settles": each answer's `delivered`), `docs/agentic_dev/strategies/ib/api-more.md` ("## Waiting screenshot rows": confirm and confirm-all), `docs/agentic_dev/strategies/ib/morning.md` ("## \"Resend\"": answers `{ logId, sent, delivered }`), `docs/agentic_dev/testing/e2e-ib.md` and `docs/agentic_dev/testing/e2e-ib-more.md` (the bodies the IBCP, IBFV and IBCN steps compare now carry `delivered`)

**Interfaces:**
- Consumes: Task 3 (`sendChangedOrders` → `IbDelivery | null`, `sendIbOrders` → `{ delivery, recorded }`).
- Produces (wire): every answer that has `resent` gains `delivered: boolean` = the delivery is `'telegram'` (`resent` keeps `!== null`); `POST /runs/:id/resend` answers `{ logId, sent: recorded > 0, delivered: delivery === 'telegram' }`; `POST /runs/:id/reference` `too-early` answers `{ outcome: 'too-early', resent: false, delivered: false }`.

**Changed assertions** (intent: the whole-body comparisons carry `delivered`, `true` beside `resent: true` where the harness's allowed chat received the message, `false` beside every `resent: false`; `Object.keys(res.body).sort()` lists gain `'delivered'` in order):
- `apps/server/test/http-ib-settle.test.ts` :8 `NOTHING` body gains `delivered: false` (used by :127, :136), :53, :98, :114: `resent: false` → `resent: false, delivered: false`.
- `apps/server/test/http-ib-settle-undo.test.ts` :16 `resent: false` → `+ delivered: false`; :28 `resent: true` → `+ delivered: true`.
- `apps/server/test/http-ib-settle-by-hand.test.ts` :34, :49, :174: `+ delivered: false`.
- `apps/server/test/http-ib-settings-reverse.test.ts` :57 `{ resent: true }` → `{ resent: true, delivered: true }`; :70, :102, :123 (`now` branch) `{ resent: false }` → `{ resent: false, delivered: false }`.
- `apps/server/test/http-ib-reference.test.ts` :37, :53 `resent: true` → `+ delivered: true`; :63, :73, :83, :92, :101, :109, :135 `resent: false` → `+ delivered: false`.
- `apps/server/test/http-ib-reference-others.test.ts` :33, :47 `+ delivered: true`; :57 `+ delivered: false`.
- `apps/server/test/http-ib-reference-jump.test.ts` :45, :58, :67, :75, :86, :119: `+ delivered: false`.
- `apps/server/test/http-ib-pending-keep.test.ts` :25 and `apps/server/test/http-ib-pending-confirm.test.ts` :32: `['fillId', 'resent']` → `['delivered', 'fillId', 'resent']`.
- `apps/server/test/http-ib-pending-confirm-all.test.ts` :8 `ZEROS` gains `delivered: false`; :53 the key list gains `'delivered'` in order.
- `apps/server/test/http-ib-log.test.ts` :178, :198, :216 `{ logId, sent: true }` → `{ logId, sent: true, delivered: true }`; :230 `sent: false` → `sent: false, delivered: false` (no notice recorded: nothing reached a chat).
- Smoke (whole-body `same(...)`/`JSON.stringify` comparisons; `resent: true` → `resent: true, delivered: true`, `resent: false` → `resent: false, delivered: false`): `scripts/e2e-ib-capture.ts` :130; `scripts/e2e-ib-capture-total.ts` :55; `scripts/e2e-ib-capture-more.ts` :59, :117, :235; `scripts/e2e-ib-fills.ts` :77, :87, :101; `scripts/e2e-ib-fills-rows.ts` :45, :56, :64, :70, :79, :125; `scripts/e2e-ib-fills-end.ts` :136; `scripts/e2e-ib-candles-end.ts` :178, :184.

- [ ] **Step 1: Failing tests** (`http-ib-delivered.test.ts`):

```ts
test('a settle whose changed orders reach no chat answers resent true, delivered false', ...)   // every deps.send throws → body.resent true, body.delivered false; the resend row reads 'none'
test('a Resend with every chat failing answers sent true, delivered false; with no allowed chat sent true, delivered false (web)', ...)
test('a settings save "now" and a reference press answer delivered true when the chat got the orders', ...)
test('confirm and confirm-all answer delivered beside resent', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/http-ib-delivered.test.ts`; expected FAIL.
- [ ] **Step 3: Implement**, the listed changes (tests and smoke) and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke; expected PASS, `e2e OK — 1472 assertions passed`.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB web answers carry delivered beside resent"`

---

### Task 5: The undelivered day: the run page, the retry in the passes, the replace head (decisions 2 and 3; 165.4, 201.2)

**Files:**
- Modify: `apps/server/src/domain/ib/delivery.ts` (`dayDelivery`), `apps/server/src/domain/ib/resend.ts` (`IbResendOpts.undelivered`, `reachedOwner`, `logPlan`'s `replacesSent` and `replacesProvisional`), `apps/server/src/pipeline/ib-day-skip.ts` (`servedToday`), `apps/server/src/pipeline/ib-day.ts` (`planRun`), `apps/server/src/domain/ib/runs.ts` (`loadIbDetail` reads the day's newest `MESSAGE_KINDS` row), `apps/server/src/domain/ib/view.ts` (`IbRunDetail.undelivered`, `buildIbDetail` input `undelivered?: boolean`)
- Create: `apps/server/test/ib-day-undelivered.test.ts`, `apps/server/test/ib-day-undelivered-provisional.test.ts`, `apps/server/test/http-ib-runs-undelivered.test.ts`; Modify: `apps/server/test/ib-resend-changed.test.ts` (new tests only; split to `apps/server/test/ib-resend-changed-head.test.ts` if it passes ~300 lines)
- Docs: `docs/agentic_dev/strategies/ib/morning.md` ("## What a pass does before it plans any run" and "## How a pass serves one run": the undelivered exception of `servedToday` and the retry, `early` passes too, counts; "## Sending changed orders…": `undelivered`, the replace head rule; `Code:` gains `dayDelivery`, `reachedOwner`), `docs/agentic_dev/strategies/ib/day-log.md` ("## Row kinds and `SENT_KINDS`": what makes a day undelivered and what clears it; a provisional row is never retried, the 04:30 `morning` row supersedes it), `docs/agentic_dev/strategies/ib/telegram.md` ("## The provisional line and the replacement lines": the replace head counts only rows that are `telegram`, `web`, `pending` or null), `docs/agentic_dev/strategies/ib/web.md` ("## The run page": the detail's `undelivered`; the line itself is Task 10)

**Interfaces:**
- Consumes: Tasks 1, 3.
- Produces:

```ts
// apps/server/src/domain/ib/delivery.ts
/** The day's newest MESSAGE_KINDS row: `undelivered` when its delivery is 'none'; `retry` when also its kind is 'morning' or 'resend'. */
export function dayDelivery(repo: Pick<IbDayLogRepo, 'latestForDate'>, runId: number, day: ISODate): Promise<{ undelivered: boolean; retry: boolean }>
// apps/server/src/domain/ib/resend.ts
export interface IbResendOpts { onlyReplace?: boolean; sendProvisional?: boolean; afterProvisional?: boolean
  /** Under the lock: null unless the plan day's newest MESSAGE_KINDS row is 'morning' or 'resend' with delivery 'none'; then the plan is logged
   *  as a `resend` row and sent whether or not it is the same, provisional included; a blocked plan answers null. The other options are not read. */
  undelivered?: boolean }
/** Some sent row of the day has delivery 'telegram', 'web', 'pending' or null. */
export function reachedOwner(parts: IbParts, day: ISODate): boolean
// apps/server/src/domain/ib/view.ts
export interface IbRunDetail { /* as today */ undelivered: boolean }
```

- Rules: `logPlan`'s `replacesSent` (from `logIbPlan` and `resendIfChanged`) = `sentAgainst(...) === 'differs' && reachedOwner(parts, plan.date)`; `replacesProvisional` follows it as today. `servedToday`: for an active run with a `SENT_KINDS` row today, served unless `dayDelivery(...).retry`. `planRun`, where it answers `nothing` for a sent row today:

```text
if the run is active and dayDelivery(repos.ibDayLogRepo, id, today).retry:
  fresh = resendIfChanged(listed, lang, { repos, now: nyNowOf(deps) }, { undelivered: true })
  null → 'nothing'
  else { delivery } = sendIbOrders(notify, repos.ibDayLogRepo, id, fresh, fresh.plan, lang); 'none' → 'failed', else 'sent'
else 'nothing'
```

- `loadIbDetail`: `undelivered = (await latestForDate(run.id, read.target, MESSAGE_KINDS))?.delivery === 'none'` (any kind, provisional included).

**Changed assertions:** none (measured). An existing failure here: stop and ask.

- [ ] **Step 1: Failing tests.**

```ts
// ib-day-undelivered.test.ts (ibDaySetup, a deps.send that throws while `failing`)
test('a 04:30 message whose sends all throw leaves the run unserved; the 05:00 pass sends a resend row with no replace head', ...)
// 04:30 { sent: 1 }, row 'morning' delivery 'none'; servedToday false; 05:00 (failing off) { sent: 1, paused: 0, skipped: 0, failed: 0 },
// rows ['morning', 'resend'], the new row 'telegram', its text has no 'These replace the orders sent earlier today.'
test('a second failure counts failed; the pass after it sends', ...)   // 05:00 failing → { failed: 1 }; 06:00 → { sent: 1 }
test('a web row is never retried', ...)                                 // allowedChatIds [] → 'web'; 05:00 and a retry slot send nothing, servedToday true
test('a blocked plan sends nothing', ...)                               // none row, then a calendar entry blocks: the retry answers nothing and writes no row
test('a later delivered Resend clears the day', ...)                    // loadIbDetail undelivered true → after logIbPlan + sendIbOrders 'telegram' → false
test('a pending row swept to none at boot is sent again by the next pass', ...)   // Review Focus 3: row 'pending', sweepPendingDelivery, 05:00 sends a resend row
test('an undelivered 04:30 message and a delivered settle at 10:00: no replace head, undelivered false, the 10:30 pass idle', ...)   // Review Focus 4
test('an evening undelivered resend row for tomorrow makes the 04:30 pass send a resend row; a delivered one leaves the run alone', ...)
// ib-day-undelivered-provisional.test.ts
test('an evening Resend at 20:00 of a provisional plan whose sends all throw writes a provisional row with delivery none', ...)
// at 21:00 and 04:00 loadIbDetail.undelivered true and ibOrdersBlocks is not asked here (Task 11); runIbStartupPass/passes before 04:30 send nothing;
// the 04:30 pass: servedToday false, a morning row with its own delivery; after it undelivered false when that row is telegram
test('a provisional row never makes servedToday true and never lifts a day hold', ...)
// ib-resend-changed.test.ts (new tests)
test('the replace head is set when an earlier row of the day is telegram, web, pending or null', ...)   // four cases, each a changed plan → first line ib-orders-replace
test('no replace head when every earlier row of the day is none', ...)
test('undelivered sends the same orders again only after a morning or resend row with none', ...)   // same orders → a resend row; a telegram row → null
test('undelivered answers null for a provisional row with none', ...)
// http-ib-runs-undelivered.test.ts
test('undelivered reads the newest MESSAGE_KINDS row: a provisional none after a delivered resend makes it true', ...)
test('a skipped row after a none row does not clear it', ...)
```

- [ ] **Step 2:** run the new files; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke (1472); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: an undelivered IB orders message is shown, sent again by the passes until the cutoff, and no replacement names orders the owner never got"`

---

### Task 6: The start-up check (decision 1; 201.1, 201.3)

**Files:**
- Create: `apps/server/src/pipeline/ib-startup-resend.ts`, `apps/server/test/ib-startup-resend.test.ts`
- Modify: `apps/server/src/main.ts` (`void runIbStartupPass(dayDeps, log).then(() => runIbStartupResend(dayDeps, log))`), `apps/server/test/main-boot-order.test.ts` (one new test)
- Docs: `docs/agentic_dev/shared/jobs.md` ("## What runs at start-up": the check after the pass, its window, not behind the busy flag, its log line; `Code:` gains `apps/server/src/pipeline/ib-startup-resend.ts (runIbStartupResend)`), `docs/agentic_dev/strategies/ib/morning.md` ("## The passes": the start-up check), `docs/agentic_dev/strategies/ib/settles.md` ("## Known limits" or the typed-fill line: a typed fill's change can go out with the start-up check)

**Interfaces:**
- Consumes: Task 3 (`sendChangedOrders` → `IbDelivery | null`).
- Produces:

```ts
export type IbStartupResendResult = 'outside' | { sent: number }
/** On a trading day, New York time from MORNING_PASS_AT ('04:30') to before sessionCloseOf(today), and orderDay(now) === today: for each active
 *  IB run, one after the other, sendChangedOrders(run, deps.digestLang, { repos, now, notify }, { onlyReplace: true }); a non-null answer counts.
 *  A run that throws is logged ('ib orders (start-up check) run failed:') and the others go on. Logs `ib orders (start-up check): ${sent} sent again`.
 *  Never rejects; takes no lock itself and never awaits ibMorningIdle. */
export function runIbStartupResend(deps: DayDeps, log?: (msg: string) => void): Promise<IbStartupResendResult>
```

**Changed assertions:** none.

- [ ] **Step 1: Failing tests.**

```ts
// ib-startup-resend.test.ts (ibDaySetup)
test('outside before 04:30, at or after the close (16:00, 13:00 on 2026-12-24), and on a closed day', ...)   // 04:29, 16:00, '2026-12-24' 13:00, a Saturday → 'outside', no row
test('a run sent today whose final plan now differs is sent once with the replace head', ...)   // morning row, then a fill changes the plan → { sent: 1 }, one resend row, first line ib-orders-replace
test('same, nothing sent today, provisional or blocked: nothing', ...)   // four runs → { sent: 0 }, no row
test('runs at 15:30, after the cutoff', ...)
test('a typed fill\'s change rides along', ...)
test('after the start-up pass and while a cron pass is busy, no message is doubled and the order holds', ...)   // Review Focus 5
// main-boot-order.test.ts
test('main runs the IB start-up check after the start-up pass, in its promise chain', ...)
// src contains 'void runIbStartupPass(dayDeps, ' and '.then(() => runIbStartupResend(' after it; no 'await runIbStartupResend('
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1472); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: a start-up check sends the IB orders that changed while the server was down"`

---

### Task 7: The owner's answers on a skipped morning send at once (decision 5; #238, G4's N5)

**Files:**
- Modify: `apps/server/src/http/routes/ib-entries.ts` (`ibRouteHelpers` gains `sendWaiting(run, label)`; `POST /runs/:id/splits`, `POST /runs/:id/corrections`, `POST /runs/:id/splits/:ownerOn/merge` await it after the write; answers unchanged), `apps/server/src/wire/ib-actions.ts` (`answerSplit` answers `answered`; `onIbAction` sends after the reply), `packages/telegram/src/i18n-ib.ts` (three changed keys), `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (`ib.expected.text`), `scripts/e2e-split-calendar-ib.ts` (IBSY), the changed tests below
- Create: `apps/server/test/http-ib-owner-answers-send.test.ts`, `apps/server/test/wire-ib-actions-split-send.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/split-expected.md` ("## The waiting orders' sender": its callers gain the three routes and the Telegram answer; "## Orders after a web answer on a morning with no stored price": the answer sends at once), `docs/agentic_dev/strategies/ib/split-pairs.md` ("## The owner decides a pair": the decision sends the waiting orders), `docs/agentic_dev/strategies/ib/telegram-days.md` (the split texts say "at once"), `docs/agentic_dev/strategies/ib/web.md` ("## The expected-split banner": the text), `docs/agentic_dev/testing/e2e-calendar-and-sim.md` ("## The split calendar, Infinite Buying half": IBSY's split sends at once; the "Resend" step is gone)

**Interfaces:**
- Consumes: `sendWaitingOrders(deps, ticker, also, label)` and `IbWaitingSendDeps` (`apps/server/src/wire/ib-waiting-send.ts`, unchanged).
- Produces: `ibRouteHelpers(deps)` answers `{ readDeps, readBody, route, resendAfter, sendWaiting }` with `sendWaiting(run: IbRunRow, label: string): Promise<Set<number>>` = `sendWaitingOrders({ repos, allowedChatIds, send, lang: digestLang, today, now, fetchPreMarketPrice }, run.ticker, [], label)`; labels `"the owner's split"`, `"the owner's answer"`, `'a pair decided'`, `'a split answer'`. `answerSplit(...)`: `Promise<Reply & { answered?: IbRunRow }>`.
- Texts (verbatim):
  - `ib-skipped-split-expected` en: `{name} ({ticker}): the split calendar lists {ratio} for {date} and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there.` ko: `{name} ({ticker}): 분할 일정에 {date}에 {ratio} 분할이 올라 있지만 가격 제공처가 아직 보고하지 않아 주문을 아직 보내지 않았습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나가고, 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다.`
  - `ib-skipped-split-merge`: the head unchanged; en tail `Decide on the run's page; the orders go out within half an hour after you do.` → `Decide on the run's page; the orders go out as soon as you do.`; ko tail `런 페이지에서 정하세요. 정하면 30분 안에 주문이 나갑니다.` → `런 페이지에서 정하세요. 정하면 주문이 바로 나갑니다.`
  - `ib-skipped-split-books`: en tail `…fix shares and price, or no split; the orders go out within half an hour after you do.` → `…fix shares and price, or no split; the orders go out as soon as you do.`; ko tail `답하면 30분 안에 주문이 나갑니다.` → `답하면 주문이 바로 나갑니다.`
  - web `ib.expected.text` en: `The split calendar lists {ratio} for {date} and the price provider has not reported it. No orders are sent until this is answered. They go out by themselves once the provider reports the split, and at once when you dismiss the entry, enter the split or fix shares and price (until the close).` ko: `분할 일정에 {date}자 {ratio} 항목이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 답하기 전까지 주문을 보내지 않습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나가고, 이 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다(장 마감 전까지).`

**Changed assertions** (intent: the texts promise the send at once):
- `apps/server/test/ib-day-expected-split.test.ts` :6 `TEXT` → the new `ib-skipped-split-expected` en text (tests :25, :44, :81, :94).
- `packages/telegram/test/ib-skipped.test.ts` 'an expected split has its own line…' :37 to :41: en and ko → the new texts.
- `packages/telegram/test/ib-split-texts.test.ts` 'split-merge names both days and the ratio' :43 to :47, 'split-books names the split' :52 to :56: en and ko → the new tails.
- `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx` :41 `TEXT` (test :97) and :111 (Korean, test :110) → the new `ib.expected.text`.
- Smoke `scripts/e2e-split-calendar-ib.ts` IBSY: the comment :182 → "the owner enters the split: the run is unblocked, and its orders go out at once"; :186 `open.sent === 'none'` → `open.sent === 'same'` ('…and not sent' → '…and sent'); :188 'the split entered by hand sends nothing by itself and writes no row' → one orders message in `k.httpSent` for IBSY whose text includes `head(name, 'IBSY', d3)`, `k.texts()` unchanged, rows of d3 `['resend', 'skipped']`, no hold; the two "Resend" assertions :195, :196 are removed (their subject, the send after the owner's split, is the route's now) → `e2e OK — 1470 assertions passed`.

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-owner-answers-send.test.ts (a run skipped split-expected at 04:30 by the pass, as ib-waiting-send.test.ts sets it up)
test('the owner\'s split on a skipped morning sends the run once, at once; the answer is unchanged', ...)   // 201 body as before; one orders message; rows ['skipped', 'resend']
test('"fix shares and price" and "no split" answers send it once', ...)
test('a pair decided sends it once', ...)                       // POST /splits/:ownerOn/merge → 204; one message
test('after the close nothing is sent; a run not skipped is sent nothing', ...)   // 16:00 → no row; a run with a morning row → no row
// wire-ib-actions-split-send.test.ts
test('the Telegram split answer on a skipped morning sends after the reply', ...)   // sent texts [ib-split-confirmed reply, orders]; no fetchPreMarketPrice
test('a refused answer sends nothing', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the texts (web keys stay in `localeCompare` order), the listed changes and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke; expected PASS, `e2e OK — 1470 assertions passed`.
- [ ] **Step 5: Commit.** `git commit -m "feat: the owner's split answers on a skipped IB morning send the orders at once"`

---

### Task 8: A wait for a close is told as one; the waiting messages' label (decisions 6 and 8; 167.2, 168.3, 200.12)

**Files:**
- Modify: `apps/server/src/domain/ib/cycles.ts` (`waitingClose`; `ensureCycle` answers `waitingClose`), `apps/server/src/domain/ib/view.ts` (`IbPlanView.waitingClose`, `planView` input, `buildIbDetail` input), `apps/server/src/domain/ib/resend.ts` (`orderDayPlan` passes it), `apps/server/src/pipeline/ib-day.ts` and `apps/server/src/pipeline/ib-day-skip.ts` (pass it; `waitingNotice` passes `closeDay`; `notifyDay` label `ib-waiting` for `unsettled`), `apps/server/src/wire/ib-after-candles.ts` (`tellWaiting` label `ib-waiting`), `packages/telegram/src/ib.ts` (`IbSkippedView.closeDay`, `renderIbWaiting`), `packages/telegram/src/i18n-ib.ts` (new key), `apps/web/src/api.ib.types.ts` (`IbPlanDto.waitingClose: string | null`), `apps/web/src/testing/ib.ts` (`IB_PLAN.waitingClose: null`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (the blocked text), `apps/web/src/i18n/en.json`, `ko.json`
- Create: `apps/server/test/ib-cycles-waiting-close.test.ts`, `apps/server/test/ib-day-waiting-close.test.ts`, `packages/telegram/test/ib-skipped-close.test.ts`; Modify: `apps/web/src/components/ib/IbOrdersPanel.test.tsx` (a new test; if it passes ~300 lines, a new `apps/web/src/components/ib/IbOrdersPanelBlocked.test.tsx`)
- Docs: `docs/agentic_dev/strategies/ib/states.md` ("## Plan blocked": `unsettled` with `waitingClose`, no day hold), `docs/agentic_dev/strategies/ib/telegram-days.md` (`ib-skipped-unsettled-close`), `docs/agentic_dev/strategies/ib/telegram.md` ("## How an IB message goes out": the kind list gains `ib-waiting`), `docs/agentic_dev/strategies/ib/web.md` ("## The Orders panel": `ib.blocked.unsettledClose`)

**Interfaces:**
- Produces:

```ts
// apps/server/src/domain/ib/cycles.ts
/** The not-counted-yet day when it is before `morning` and every cause of endsOnAssumption is that day (an early take-profit that counts is
 *  dated on it or not before `morning`), with no unanswered split (before `morning`, or on it while shares were held) and no open assumed day
 *  before `morning`; else null. */
export function waitingClose(parts: IbParts, cycle: IbCycleRow, morning: ISODate): ISODate | null
export function ensureCycle(run, repos, target): Promise<{ parts; cycle; morning; waiting: boolean; waitingClose: ISODate | null }>
// apps/server/src/domain/ib/view.ts
export interface IbPlanView { /* as today */ waitingClose: ISODate | null }   // set on an `unsettled` plan only
// planView input gains `waitingClose?: ISODate | null`; buildIbDetail input gains the same
// packages/telegram/src/ib.ts — IbSkippedView gains `closeDay?: string`: reason 'unsettled' with closeDay → t('ib-skipped-unsettled-close', { name, ticker, date, day })
export function renderIbWaiting(v: IbWaitingView & { until?: string; closeDay?: string }, lang: Lang): string[]
```

- Texts (verbatim): `ib-skipped-unsettled-close` en `{name}  {ticker} — No orders yet today ({date}): the cycle looks finished, but the close of {day} is not stored yet, so that day cannot be settled now. Once its close is stored, settle it on the run page to start the next cycle; its orders then go out.` ko `{name}  {ticker} — 오늘({date}) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않아 그날은 지금 확정할 수 없습니다. 종가가 저장되면 런 페이지에서 확정하세요. 그러면 다음 사이클이 시작되고 그 주문이 나갑니다.`; web `ib.blocked.unsettledClose` en `The cycle looks finished, but the close of {day} is not stored yet, so that day cannot be settled now. Once its close is stored, settle it to start the next cycle.` ko `사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않아 그날은 지금 확정할 수 없습니다. 종가가 저장되면 확정하세요. 그러면 다음 사이클이 시작됩니다.` The skip message keeps `ib-skipped-retry` and the waiting body after the head.

**Changed assertions:** none (measured). Mechanical: `apps/web/src/testing/ib.ts` `IB_PLAN` gains `waitingClose: null`.

- [ ] **Step 1: Failing tests.**

```ts
// ib-cycles-waiting-close.test.ts (as ib-cycles-early.test.ts builds parts)
test('the not-counted-yet day alone: that day', ...)
test('an early take-profit dated on that day: that day', ...)
test('an unanswered split before the end morning, or an open assumed day: null, also mixed with the close', ...)
test('a cycle not waiting: ensureCycle answers waitingClose null', ...)
// ib-day-waiting-close.test.ts
test('a plan waiting only for a close writes the unsettled skip with ib-skipped-unsettled-close and no hold', ...)   // message starts with the new head, has the retry line; ibHoldRepo empty
test('a plan waiting on an open day keeps ib-skipped-unsettled', ...)
// ib-skipped-close.test.ts
test('renderIbWaiting with closeDay uses ib-skipped-unsettled-close in both languages', ...)
// IbOrdersPanel (web)
test('an unsettled plan with waitingClose shows ib.blocked.unsettledClose with the day; without it ib.blocked.unsettled', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** `bun run typecheck && bun test`, the smoke (1470); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB wait for a close says so; the waiting messages are labelled ib-waiting"`

---

### Task 9: "These orders build on this" (decision 8; 171.11)

**Files:**
- Modify: `packages/telegram/src/i18n-ib-assumed.ts` (`ib-assumed-days-how`, `ib-assumed-days-how-nobutton`), the changed tests below
- Docs: `docs/agentic_dev/strategies/ib/telegram.md` ("## The orders message": the closing line's wording, one for today's and tomorrow's orders)

**Texts (verbatim):** `ib-assumed-days-how` en `These orders build on this. Settle it with the button, on the run page, or by booking the fills.` ko `이 주문은 이것을 바탕으로 계산했습니다. 버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.`; `ib-assumed-days-how-nobutton` en `These orders build on this. Settle it on the run page, or by booking the fills.` ko `이 주문은 이것을 바탕으로 계산했습니다. 런 페이지에서, 또는 체결을 기록해서 확정하세요.`

**Changed assertions** (old `Today's orders build on this.` / `오늘 주문은` → new `These orders build on this.` / `이 주문은`; intent: one wording for every orders message):
- `apps/server/test/ib-day-assumed-fills.test.ts` :11 `HOW`, :65 (ko), :108, :119 (`not.toContain` → the new words).
- `apps/server/test/http-ib-log-assumed.test.ts` :80.
- `packages/telegram/test/ib-assumed-days.test.ts` :34 `HOW`, :35 `HOW_KO`, :36 `HOW_NO_BUTTON`, :166 (ko), :176 (`startsWith('Today\'s or…')`), :193.
- `packages/telegram/test/ib-assumed-chunks.test.ts` :25 `HOW`.
- `packages/telegram/test/ib-assumed-cap.test.ts` :29 `HOW`, :88, :93, :94.

- [ ] **Step 1:** Change the two keys; run `bun test packages/telegram apps/server/test/ib-day-assumed-fills.test.ts apps/server/test/http-ib-log-assumed.test.ts`; expected the 22 listed tests FAIL and nothing else.
- [ ] **Step 2:** Apply the listed changes and the doc.
- [ ] **Step 3:** `bun run typecheck && bun test`, the smoke (1470; no smoke assertion names the line); expected PASS.
- [ ] **Step 4: Commit.** `git commit -m "fix: the IB assumed-days line says these orders, not today's"`

---

### Task 10: The web says "logged but not delivered" and shows an undelivered day (decision 2's web; 168.1, N1)

**Files:**
- Modify: `apps/web/src/api.ib.ts` (the answers' types; `saveSettings` maps `{ resent, delivered: res.delivered === true }`), `apps/web/src/api.ib.assumed.types.ts` (`IbSettleResultDto.delivered`, `IbSettleByHandDto.delivered`), `apps/web/src/api.ib.pending.types.ts` (`IbConfirmAllResult.delivered`), `apps/web/src/api.ib.types.ts` (`IbRunDetailDto.undelivered`), `apps/web/src/components/ib/ibText.ts` (`resentText`, `IbResent`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (Resend note, fetch note, the undelivered line), `apps/web/src/components/ib/IbSettingsModal.tsx`, `apps/web/src/components/ib/IbConfirmAllSummary.tsx`, `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/components/ib/IbPendingRows.tsx`, `apps/web/src/components/ib/useIbPendingActions.ts`, `apps/web/src/components/ib/IbAssumedDialog.tsx`, `apps/web/src/components/ib/IbSettleUndo.tsx`, `apps/web/src/i18n/en.json`, `ko.json`, the mechanical sites and changed tests below
- Create: `apps/web/src/components/ib/IbOrdersPanelDelivery.test.tsx`, `apps/web/src/components/ib/IbPendingPanelLogged.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web.md` ("## The Orders panel": the undelivered line, in the unblocked branch only; the Resend and fetch notes; "## The IB Pending page" and the settle/Undo texts: the logged text; "## The run page": settings saved)

**Interfaces:**
- Consumes: Task 4 (`delivered` in every answer), Task 5 (`undelivered` in the run detail).
- Produces:

```ts
// apps/web/src/components/ib/ibText.ts
export type IbResent = { resent: boolean; delivered: boolean }
/** null when nothing was resent; ib.assumed.resultResent when delivered; ib.assumed.resultLogged otherwise. */
export const resentText = (t: Translate, r: IbResent): string | null
// IbAssumedDialog onSaved: (outcome: IbResent) => void; IbSettleUndo onDone: (r: { days: string[]; fills: number } & IbResent) => void
// useIbPendingActions: resent: IbResent | null; IbPendingPanel: handResent: IbResent | null, undone: IbResent | null
```

- Where each text shows: `ib.assumed.resultLogged` wherever `ib.assumed.resultResent` shows today (confirm, confirm-all, settle, "Edit and book", Undo) when `resent && !delivered`; `ib.fetchRef.storedLogged` instead of `ib.fetchRef.storedSent` when `resent && !delivered`; `ib.settingsSavedLogged` instead of `ib.settingsSavedResent`; Resend: `ib.resendSent` when `sent && delivered`, `ib.resendLogged` when `sent && !delivered` (tone warning), `ib.resendNoSend` when `!sent`. `ib.ordersUndelivered` (`data-testid="ibOrdersUndelivered"`, `role="status"`, `text-warning`) in the unblocked branch when `detail.undelivered`.
- Texts (verbatim, en / ko):
  - `ib.ordersUndelivered`: `The last orders message for this day did not reach Telegram; press "Resend to Telegram". Until one hour before the close the app also sends it again every half hour.` / `이 날의 마지막 주문 메시지가 텔레그램에 전달되지 않았습니다. "텔레그램으로 다시 보내기"를 누르세요. 장 마감 1시간 전까지는 앱도 30분마다 다시 보냅니다.`
  - `ib.assumed.resultLogged`: `The orders changed; the new ones were logged but not delivered to Telegram.` / `주문이 바뀌었습니다. 새 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.`
  - `ib.fetchRef.storedLogged`: `A pre-market price was stored: the orders are final. They were logged but not delivered to Telegram.` / `프리마켓 가격을 저장했습니다. 주문이 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.`
  - `ib.settingsSavedLogged`: `Settings saved. The changed orders were logged but not delivered to Telegram.` / `설정을 저장했습니다. 바뀐 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.`
  - `ib.resendLogged`: `Logged but not delivered to Telegram (entry #{id}).` / `기록했지만 텔레그램으로 전달하지 못했습니다 (#{id}).`

**Changed assertions** (intent: a fixture that stands for an answer whose orders reached Telegram says so with `delivered: true`, and the "sent" text it asserts stays; `resent: false` fixtures gain `delivered: false`):
- Failing today, fixture gains `delivered: true`: `apps/web/src/pages/IbRunActions.test.tsx` `resend` :43 and :75 (assert :230); `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx` `save.json` :112 (assert :126); `apps/web/src/components/ib/IbPendingRowsCycleEnd.test.tsx` `confirm.json` :118 and `DONE` :50 (asserts :124/:125, :184); `apps/web/src/components/ib/IbPendingRowsActions.test.tsx` `confirm.json` :115, :121 (assert :117); `apps/web/src/components/ib/IbPendingPanelUndo.test.tsx` `del.json` :104 (assert :107/:109); `apps/web/src/components/ib/IbPendingPanelResent.test.tsx` `post.json` :76, `put.json` :87 (asserts :79, :92); `apps/web/src/components/ib/IbOrdersPanel.test.tsx` `resend` :41, :67, :313 (assert :208), `reference.json` :275 gains `delivered: outcome === 'storedSent'` (assert :261).
- Mechanical (typecheck): `apps/web/src/testing/ib.ts` `IB_DETAIL.undelivered: false`; `apps/web/src/testing/ibAssumed.ts` `IB_SETTLE_RESULT.delivered: false`; `apps/web/src/components/ib/IbPendingConfirmAll.test.tsx` `RESULT` :38 `delivered: true`; `apps/web/src/components/ib/IbPendingRowsCycleEnd.test.tsx` `STOPPED` :40 `delivered: false`; `apps/web/src/components/ib/IbPendingRowsKind.test.tsx` :141 `delivered: false`; `apps/web/src/components/ib/ibAssumedText.test.ts` :99, :103, :107 `delivered: false`; `apps/web/src/api.ib.pending.test.ts` :60, :61, :62, :80 (`delivered` beside `resent`, the same value); `apps/web/src/api.ib.test.ts` :104, :108, :109, :140 (`saveSettings` answer `{ resent: true, delivered: true }`), :260, :265, :266.
- Strengthened (not failing): `apps/web/src/components/ib/IbAssumedDialogCycleEnd.test.tsx` `put.json` :75 `+ delivered: true`, :81 `[{ resent: true }]` → `[{ resent: true, delivered: true }]`; `apps/web/src/components/ib/IbSettleUndo.test.tsx` :33, :65 `+ delivered: true`.

- [ ] **Step 1: Failing tests.**

```tsx
// IbOrdersPanelDelivery.test.tsx
it('shows the undelivered line in the unblocked branch only', ...)   // detail.undelivered true → ibOrdersUndelivered text; blocked plan → absent
it('Resend answered sent and not delivered shows ib.resendLogged; not sent shows ib.resendNoSend', ...)
it('a price fetch stored and resent but not delivered shows ib.fetchRef.storedLogged', ...)
// IbPendingPanelLogged.test.tsx
it('a settle, an Edit and book, an Undo, a confirm and a confirm-all answered resent and not delivered show ib.assumed.resultLogged', ...)
it('the settings modal shows ib.settingsSavedLogged when resent and not delivered', ...)
it('the Korean of every new key', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the keys in `localeCompare` order, the listed changes and the doc.
- [ ] **Step 4:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB web says when orders were logged but not delivered, and shows an undelivered day"`

---

### Task 11: `/orders` lists the order day and says what the take-profit is (decision 7; 200.4, N3, N5)

**Files:**
- Modify: `apps/server/src/wire/ib-status.ts` (`ibOrdersBlocks`), `apps/server/src/wire/capture.ts` (its call), `apps/server/src/domain/ib/day-log.ts` (`earlyOf` exported, `Pick<IbPlanView, 'early' | 'date'>`), `packages/telegram/src/ib.ts` (`renderIbOrdersBlock` takes `early?: IbOrdersEarly`), the changed test below
- Create: `apps/server/test/wire-ib-status-orders.test.ts`, `packages/telegram/test/ib-orders-block-early.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram.md` ("## /status and /orders": the order day's newest `MESSAGE_KINDS` row, else today's; a provisional row listed like any other; the early line; delivery ignored, N5) — moved to `docs/agentic_dev/strategies/ib/telegram-days.md` if `telegram.md` would pass 25,600 bytes (see Builder's calls)

**Interfaces:**

```ts
export function ibOrdersBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, orderDate: ISODate): Promise<string[]>
// row = latestForDate(run, orderDate, MESSAGE_KINDS) ?? latestForDate(run, today, MESSAGE_KINDS); when row.tradeDate === today the parts are
// loaded unlocked (loadIbParts(run, repos, orderDate)) and early = earlyOf({ date: today, early: assumedForPlan(assumption(parts, cycle), today).early })
export function earlyOf(plan: Pick<IbPlanView, 'early' | 'date'>): IbOrdersEarly | undefined
export function renderIbOrdersBlock(v: { runId: number; ticker: string; date: string; orders: IbOrderLine[]; early?: IbOrdersEarly }, lang: Lang): string   // the early line last
```

**Changed assertions:**
- `apps/server/test/wire-ib-status.test.ts` 'a run without a row today, with a row of another kind or with no orders adds nothing' :218: run B's row `'provisional'` → `'skipped'` (a provisional row is listed now; the test keeps its intent, "a row of another kind"; the provisional case is a new test).

- [ ] **Step 1: Failing tests.**

```ts
// wire-ib-status-orders.test.ts (makeCapture as wire-ib-status.test.ts)
test('after 16:00 /orders lists tomorrow\'s evening resend row', ...)        // block names tomorrow's date and its orders
test('after 16:00 /orders lists tomorrow\'s evening provisional row', ...)
test('before 16:00 it lists today\'s row', ...)
test('today\'s take-profit assumed adds ib-orders-early-assumed; booked adds ib-orders-early-booked; none otherwise', ...)
test('an undelivered row is listed as any other', ...)                       // delivery 'none' → listed
// ib-orders-block-early.test.ts
test('renderIbOrdersBlock ends with the early line when given, in both languages', ...)
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the listed change and the doc.
- [ ] **Step 4:** `bun run typecheck && bun test`, the DB suite, the smoke (1470); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB /orders lists the order day and says what today's take-profit is"`

---

### Task 12: The smoke's undelivered story (IBDL)

**Files:**
- Create: `scripts/e2e-ib-delivery.ts` (`checkIbDelivery(c, dayDeps, httpDeps, sent)`)
- Modify: `scripts/e2e-ib-stories.ts` (step 11, after `checkIbSplitAmend`), `scripts/e2e-ib-kit.ts` (`failSends(on: boolean)`: while on, the kit's `sendOf` and the installed `http.send` throw `new Error('telegram-down')`)
- Docs: `docs/agentic_dev/testing/e2e-ib.md` ("## The ten Infinite Buying steps run in order" → eleven, the row `| 11 | \`scripts/e2e-ib-delivery.ts\` | IBDL | …` linking a new section "## IBDL: an undelivered orders message" in `docs/agentic_dev/testing/e2e-ib-more.md` (21,113 bytes; if it would pass 25,600, the section goes in `e2e-ib.md`), "## The IB kit": `failSends`)

The IBDL story (`makeIbKit(c, dayDeps, http, sent, { ticker: 'IBDL', name: 'E2E IBDL', closes, pre })`, `k.install()`, run created on D1):
1. `k.failSends(true)`; the 04:30 job of D1 → `{ sent: 1 }`; the run page `undelivered === true`; the day's rows `['morning']`, its delivery `none`.
2. At 04:40 `POST /ib/runs/:id/resend` → 200 `{ logId, sent: true, delivered: false }`; still `undelivered`.
3. `k.failSends(false)`; the 05:00 pass → `{ sent: 1 }`; exactly one new message, with the orders head and without `t('ib-orders-replace', 'en')`; the newest row is a `resend` row with delivery `telegram`; the run page `undelivered === false`.
4. The 06:00 pass → `{ sent: 0, paused: 0, skipped: 0, failed: 0 }`, no message.
5. The run is closed.

**Changed assertions:** none existing. Added: the IBDL story.

- [ ] **Step 1:** Write the story; run the smoke; expected `e2e OK — N assertions passed`, N > 1470; record N for Task 14.
- [ ] **Step 2:** `bun run typecheck && bun test`; expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke's IBDL story: an undelivered IB orders message is shown and sent again"`

---

### Task 13: The demo seed

**Files:** none changed (measured 195/195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g6'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g6 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g6'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g6'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 14's followups.

---

### Task 14: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G6: messages and resends (closes 201.1–201.6, 165.4, 167.2, 168.1, 168.3, 200.4, 200.12, 171.11)" | `docs/superpowers/specs/2026-12-07-ib-messages-design.md` | `docs/superpowers/plans/2026-12-07-ib-messages.md` | `docs/superpowers/followups/2026-12-07-ib-messages-followups.md` (read before a deploy on a trading day: the start-up check may resend) | the delivery of an orders message, the undelivered retry, the start-up check, the send turns, the owner's answers sent at once), `docs/superpowers/followups/2026-12-06-ib-split-mornings-followups.md` and `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` (one line each under their known limits: the owner's answers, the resends, the unbounded wait and Telegram failures "changed by G6", linking the new followups file)
- Create: `docs/superpowers/followups/2026-12-07-ib-messages-followups.md`

- [ ] **Step 1: The followups file.**
  - **Deploy notes** (the spec's): migration 0041 (one nullable column on `ib_day_logs`); server, web and bot change; no `IB_ENGINE_VERSION` change; a deploy on a trading day between 04:30 and the close runs the start-up check (a run whose final orders differ from today's sent ones gets them again with "These replace the orders sent earlier today."; watch `[jobs] ib orders (start-up check)`); rows before the deploy read as delivered, no earlier day is retried; the owner's answers on a skipped morning send at once; a Telegram outage shows on the run page and the passes resend every half hour until the cutoff; a message cut off by a restart may arrive twice.
  - **Where the build departs from the design:** "Where the spec cannot be built as written" 1 to 9, one line each; the two an operator could notice: the turns are kept per repositories object (one in production); the first 04:30 send counts `sent` whatever its delivery.
  - **Known limits:** the spec's "Left open" list from "The Notices feed lists…" to "The Korean…", one line each.
  - **Measured:** this plan's blast-radius tables, the smoke's count (Task 12), the demo seed's 195/195 (Task 13).
  - **The PR's closing list, with evidence** (no issue closes with G6 alone): **#201** 201.1, 201.3 (Task 6 `ib-startup-resend.test.ts`), 201.2 (Tasks 3, 5 `ib-orders-delivery.test.ts`, `ib-day-undelivered.test.ts`), 201.4 by design (doc line in `telegram.md`), 201.5 (Tasks 2, 3 `send-turns.test.ts`, `ib-send-order.test.ts`), 201.6 (Task 3 `ib-after-candles-pass.test.ts`), 201.16 by design; open 201.10 to 201.15 (G11). **#165** 165.4 (Task 5); open 165.1 to 165.3 (G7). **#167** 167.1, 167.3 fixed by G4 (`ib-day-first-block.test.ts` "unsettled and no-funds get the skip and one message, no hold", "settled at 10:00 without a send is sent by the 10:30 pass"), 167.2 (Task 8 `ib-day-waiting-close.test.ts`); open 167.4 to 167.7 (G7). **#168** 168.1 (Tasks 4, 10), 168.3 (Task 8); open 168.2, 168.4 to 168.10 (G12). **#161** 161.21 fixed by G4 (`ib-day-skip-race.test.ts` "a press queued behind the plan settles first: the skip replans and sends the next cycle's orders"). **#200** 200.4 (Task 11 `wire-ib-status-orders.test.ts`), 200.12 (Task 8, the label); open 200.1 to 200.3, 200.5 to 200.7, 200.9, 200.10, 200.14 to 200.17. **#171** 171.11 (Task 9); open 171.1 to 171.9, 171.12. **#238** ticks "Message order" (Task 3) and "Owner answers on a skipped morning wait up to 30 minutes" (Task 7); the rest stays. **#224**: the new and changed keys (`ib-skipped-unsettled-close`, `ib-skipped-split-expected`, `-merge`, `-books`, `ib-assumed-days-how`, `-nobutton`, `ib.ordersUndelivered`, `ib.assumed.resultLogged`, `ib.fetchRef.storedLogged`, `ib.settingsSavedLogged`, `ib.resendLogged`, `ib.blocked.unsettledClose`, `ib.expected.text`) go to the Korean review.
- [ ] **Step 2:** `bun run typecheck && bun test` (the docs checker); expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the IB messages and resends (G6)"`

---

## Self-review

- **Spec coverage:** decision 1 (Task 6), 2 (1 storage and sweep, 3 senders, 4 routes, 5 page and retry, 10 web), 3 (5), 4 (2 module, 3 adoption, candle steps), 5 (7), 6 (8), 7 (11), 8 (8 label, 9 wording), 9 (14, docs of 3 and 6), 10 (1); the texts (7, 8, 9, 10); the tests list (1 to 11); the smoke (4 bodies, 7 IBSY, 12 IBDL); the agent docs (each task, 14); deploy notes and closing list (14).
- **Type consistency:** `IbDelivery`, `setDelivery`, `sweepPendingDelivery`, `MESSAGE_KINDS` (1, 3, 5, 11); `takeSendTurn(scope, runId, timer?)`, `SendTurn`, `SEND_TURN_WAIT_MS` (2, 3); `NoticeResult.delivered`, `deliveryOf`, `IbLoggedOrders`, `sendIbOrders(...) → { delivery, recorded }`, `sendChangedOrders → IbDelivery | null` (3, 4, 5, 6, 7); `dayDelivery`, `reachedOwner`, `IbResendOpts.undelivered`, `IbRunDetail.undelivered` (5, 10); `runIbStartupResend`, `IbStartupResendResult` (6); `sendWaiting`, `answered` (7); `waitingClose`, `IbPlanView.waitingClose`, `closeDay` (8); `resentText`, `IbResent` (10); `ibOrdersBlocks(repos, lang, today, orderDate)`, `earlyOf`, `renderIbOrdersBlock(... early?)` (11); `failSends` (12).
- **Proportion:** bodies only for the turn chain and `planRun`'s retry; every other step is a signature, a rule, its tests and the spec's texts.
