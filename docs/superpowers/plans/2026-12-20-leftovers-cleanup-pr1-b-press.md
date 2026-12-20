# Leftovers cleanup, PR 1 lane B: the IB pending repo, the /status fixture and the press helpers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove `ibPendingRepo.confirm` (no caller in `src`), lift the copied `/status` test declarations into one fixture, move the press files' copied helpers into `apps/server/src/domain/pending-press.ts`, and drop two repeated reads (the MR page's per-run reads, the IB press's second listing of waiting rows).

**Architecture:** No behaviour change. Tests book one IB row through a one-row `writeDay` (`writeOne`) instead of `confirm`. The press helpers become exports of `pending-press.ts`, which already holds `tickedKeys` and `sideRank`. `mrRunGroups` takes an optional page read; `ibViewRead` answers the IB view's groups and the placed rows it read, which the IB press reuses.

**Tech Stack:** Bun + TypeScript, Hono, Drizzle over MariaDB, bun:test with the in-memory fakes.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 1: D2, U2, U5's #301.28), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.
**Branch and worktree:** `chore/leftovers-pr1-b`, in its own worktree from `chore/leftovers-cleanup`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`).
- Refactors only: no route, error code, catalog key, log line or stored row changes; a test changes only where it named `confirm` or counts reads.
- No file of lanes A, C or D is edited (none is needed); lane A's `apps/server/src/domain/ib/booking.ts` and `apps/server/src/domain/vr/booking.ts` are only imported.
- `docs/agentic_dev/strategies/ib/confirm-checked.md` is at 24,895 of 25,600 bytes: Task 6 adds at most 300.
- Lane C may edit `docs/agentic_dev/testing/unit-and-db.md` too: append to its lists, never reflow a line.
- `$DB` is `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`. Commands run from the worktree root; a `bun test` filter is a path substring. Bare test file names are in `apps/server/test/`.

## Review Focus

1. A row no longer waiting, and two writes started together on one row: a one-row `writeDay` answers null and writes nothing, on the fake and the real repository, as `confirm` did. Task 1 keeps those repo cases (`ib-fakes-pending.test.ts`, `db-ib-pending.test.ts`); `writeOne` calls `writeDay` before any `await`.
2. A `@ts-expect-error` pin that still passes once `confirm` is gone, for the wrong reason: Task 2 replaces it and checks that dropping the directive fails `bun run typecheck`.
3. The fake's keep-flag rollback when a day write throws: with the `confirm` leg gone, the `writeDay` leg asserts it (Task 1, `ib-pending-fakes.test.ts`).
4. A closed run's press refuses every ticked key `run-closed` in the same order once `tickedOf` becomes `tickedKeys`, and a pressed day's screenshots still go after it. Task 4 runs `a close since the press began refuses every ticked key run-closed` and the failing image drop tests of `mr-confirm-checked-days.test.ts`, `vr-confirm-checked.test.ts` and `ib-confirm-checked.test.ts`.
5. The IB press's placed rows are every waiting row of the run, not only the day's: a row stored on another day but placed on this one still books here. Task 6 runs `a row with no date read books on the group's day` (`ib-confirm-checked.test.ts`).

---

### Task 1: Tests book one IB row through `writeDay` (`writeOne`)

**Files:**
- Modify: `apps/server/test/ib-review-fixture.ts` (add `writeOne`; the comment on `decide`)
- Test: the table's files but `repo-surface-types.test.ts`
- Docs: `docs/agentic_dev/testing/unit-and-db.md`

**Interfaces:**
- Consumes: `IbPendingRepo['writeDay']` (`apps/server/src/domain/ib/repo-types-pending.ts`).
- Produces, in `apps/server/test/ib-review-fixture.ts` (type-only imports from `../src/domain/ib/repo-types` and `../src/domain/vision-records-types`):
```ts
export async function writeOne(
  repo: Pick<IbPendingRepo, 'writeDay'>, runId: number, id: number, fill: NewIbFill, extra: { record: DecisionRecord; closing?: IbClosing },
): Promise<number | null>
```
Approach: `repo.writeDay(runId, { deleteIds: [], confirm: [{ id, fill, record: extra.record }], clear: [] }, extra.closing)`, called before any `await`; null stays null, else the one id. `<repo>.confirm(a, b, c, d)` becomes `writeOne(<repo>, a, b, c, d)`.

The calls of `confirm` (lines at `chore/leftovers-cleanup`); each becomes `writeOne` unless said:

| File | Lines |
| --- | --- |
| `db-ib-pending-keep.test.ts` | 59, 72, 81, 90, 102, 114, 155; 166 (a decision of another run) is deleted, line 168 being the same one-row `writeDay` |
| `db-vision-janitor.test.ts` | 269, 293 |
| `ib-pending-fakes.test.ts` | 40, 53; 23 to 26 (test 1's `confirm` leg) are deleted (Step 2) |
| `ib-pending-repo-cases.ts` | 72, 94, 98, 100, 101, 110 (twice), 119, 128, 141, 154 |
| `ib-pending.test.ts` | 201 |
| `ib-settle-repo-cases-closing.ts` | 95, 117, 123 |
| `wire-ib-status-waiting.test.ts` | 51 |
| `repo-surface-types.test.ts` | 134, a type pin: Task 2 |

The comment on `decide` becomes "The `extra` of `writeOne` and of `ibPendingRepo.reject`: ...".

- [ ] **Step 1: Run the covering tests.** `bun test ib-fakes-pending ib-pending-fakes ib-fakes-settle ib-pending.test wire-ib-status-waiting`, then `$DB bun test db-ib-pending db-ib-settle db-vision-janitor`. Expected: 0 fail.
- [ ] **Step 2: Change.** Add `writeOne`; make the table's changes. `ib-pending-fakes.test.ts` test 1 keeps its keep check on the `writeDay` leg: that leg's record becomes `decide(runId, id, 7, true).record`, and `expect(images[0]!.keep).toBe(false)` follows its `rejects.toThrow('fill-down')`. Test 2 (`decision-down`) stays through `writeOne`: no other test fails the fake's `writeDay` at the decision. In test names `confirm` becomes `a one-row writeDay` (`two confirms`: `two one-row writeDays`; `confirm and writeDay with a closing write it`: `writeDay with a closing, of one row and of two, writes it`; `a confirm that throws`: `a day write that throws`).
- [ ] **Step 3: Run Step 1's commands and `bun run typecheck`.** Expected: 0 fail; exit 0.
- [ ] **Step 4: Docs.** `docs/agentic_dev/testing/unit-and-db.md`, "Server fakes and fixtures": in the story-fixtures item, before "and the simulator's", add `` `ib-review-fixture.ts` (`decide`; `writeOne`: one waiting row booked through `writeDay`), ``; at the end of the `- Code:` line add `` `apps/server/test/ib-review-fixture.ts` (`decide`, `writeOne`) ``.
- [ ] **Step 5: Commit.**
```bash
git add apps/server/test/{ib-review-fixture.ts,db-ib-pending-keep.test.ts,db-vision-janitor.test.ts,ib-pending-fakes.test.ts,ib-pending-repo-cases.ts,ib-pending.test.ts,ib-settle-repo-cases-closing.ts,wire-ib-status-waiting.test.ts} docs/agentic_dev/testing/unit-and-db.md
git commit -m "test: book one IB waiting row through writeDay (writeOne)"
```

### Task 2: Remove `ibPendingRepo.confirm` (#301.3)

**Files:**
- Modify: `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/domain/ib/repo-types-pending.ts`, `apps/server/test/ib-pending-fakes.ts` (each `confirm`; the fake `writeDay`'s "as in `confirm`" becomes "so a second write started now finds the rows decided")
- Test: `apps/server/test/repo-surface-types.test.ts` (`_ibPendingPins`)
- Docs: `docs/agentic_dev/strategies/ib/writes-ends.md`, `docs/agentic_dev/strategies/ib/vision-review.md`

**Interfaces:** produces `IbPendingRepo` without `confirm`; the rest keeps its callers. The fake's `satisfies IbPendingRepo` lets `bun run typecheck` prove no caller is left.

- [ ] **Step 1: Run the covering tests:** Task 1 Step 1's commands plus `bun test repo-surface-types`. Expected: 0 fail.
- [ ] **Step 2: Change.** Remove the three `confirm`s. In `_ibPendingPins`, `// @ts-expect-error confirm takes the fill to store` over `await r.ibPendingRepo.confirm(1, 2)` becomes `// @ts-expect-error writeDay takes the day's deletes, bookings and clears` over `await r.ibPendingRepo.writeDay(1, { deleteIds: [] })`.
- [ ] **Step 3: Check the pin.** Delete the new directive and run `bun run typecheck`: one error on that call (`confirm` and `clear` missing). Put it back.
- [ ] **Step 4: Run Step 1's commands and `bun run typecheck`.** Expected: 0 fail; exit 0. `grep -rn "ibPendingRepo\.confirm(" apps/server` and `grep -n "\.confirm(" apps/server/test/ib-pending-repo-cases.ts` find nothing.
- [ ] **Step 5: Docs.** `docs/agentic_dev/strategies/ib/writes-ends.md` (the `IbClosing` section): "`ibPendingRepo.confirm` and `writeDay`" → "`ibPendingRepo.writeDay`". `docs/agentic_dev/strategies/ib/vision-review.md`, `## Removed or legacy`, add `` - `ibPendingRepo.confirm` (one row's flip, fill, decision and closing in one transaction) had no caller once the press wrote through `writeDay`; it is removed. ``
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/db/repos-ib-pending.ts apps/server/src/domain/ib/repo-types-pending.ts apps/server/test/ib-pending-fakes.ts apps/server/test/repo-surface-types.test.ts docs/agentic_dev/strategies/ib/writes-ends.md docs/agentic_dev/strategies/ib/vision-review.md
git commit -m "refactor: remove ibPendingRepo.confirm, which has no caller (#301.3)"
```

### Task 3: One fixture for the IB `/status` tests (#301.28)

**Files:**
- Create: `apps/server/test/wire-ib-status-fixture.ts`
- Modify: `apps/server/test/wire-ib-status.test.ts` and its four siblings `wire-ib-status-orders.test.ts`, `-open`, `-paused`, `-waiting`
- Docs: `docs/agentic_dev/testing/unit-and-db.md`

**Interfaces:** produces the table's names as today's declarations with their comments, exported; `Harness` is `ReturnType<typeof makeCapture>` (type import from `./wire-capture-fakes`) and `seedIb(h: Harness, name = 'I', ticker = 'TQQQ'): Promise<number>`. Only exact copies move; each local declaration goes and the name is imported:

| Name | Files |
| --- | --- |
| `MORNING` | all five |
| `seedIb` | `wire-ib-status`, `-orders`, `-waiting`; `-paused`'s copy has the same body with `name` and `ticker` required (its calls pass both) |
| `Harness` | `wire-ib-status`, `-orders`, `-open`, `-waiting` |
| `TODAY` | `-orders`, `-open` |
| `buy`, `sellMarket` | `wire-ib-status`, `-orders` |
| `IB_NO_LOG` | `wire-ib-status`, `-waiting` |

Stay local: each `logRow` (three signatures), `EVENING` (with its "17:00 New York" comment), `TOMORROW`, `takeProfit`, `IB_TODAY`, `unreadSellOut`, `waiting`, `seedVr`. The `defaultIbSettings` import goes from every file but `-open`. The same `buy` in `apps/server/test/ib-day-paused-line.test.ts` (no `/status` test) stays.

- [ ] **Step 1: Run the covering tests.** `bun test wire-ib-status`. Expected: 0 fail; note the count.
- [ ] **Step 2: Change** as the table says.
- [ ] **Step 3: Run Step 1 and `bun run typecheck`.** Expected: 0 fail, the same count; exit 0.
- [ ] **Step 4: Docs.** `docs/agentic_dev/testing/unit-and-db.md`: after Task 1's entry add `` `wire-ib-status-fixture.ts` (the `/status` and `/orders` tests' clock `MORNING` and run `seedIb`), ``; at the end of the `- Code:` line `` `apps/server/test/wire-ib-status-fixture.ts` (`MORNING`, `seedIb`) ``.
- [ ] **Step 5: Commit.**
```bash
git add apps/server/test/wire-ib-status{-fixture.ts,.test.ts,-orders.test.ts,-open.test.ts,-paused.test.ts,-waiting.test.ts} docs/agentic_dev/testing/unit-and-db.md
git commit -m "test: one fixture for the IB /status tests' clock, run and lines (#301.28)"
```

### Task 4: The press files share their helpers (#297.28)

**Files:**
- Modify: `apps/server/src/domain/pending-press.ts`, `apps/server/src/domain/vr/confirm-checked.ts`, `apps/server/src/domain/mr-confirm-checked.ts`, `apps/server/src/domain/ib/confirm-checked.ts`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`
- Docs: `docs/agentic_dev/shared/pending-review.md`

**Interfaces:** produces, in `apps/server/src/domain/pending-press.ts` (about 240 lines after):
```ts
export const idOf = (key: string): number => Number(key.slice(1))                 // the id of an L, R or C key
export function tickedKeys(groups: readonly PressGroup[]): string[]                // today's private function
export const sideRank = (s: PressGroup['side']): number => (s === 'sell' ? 1 : 0)  // today's private const
export const refuseAll = (groups: readonly PressGroup[], code: string): DayRefused // VR's, over tickedKeys
export async function dropImagesAfterDay(day: string, captureIds: readonly number[], drop: (captureId: number) => Promise<void>): Promise<void>
```
`dropImagesAfterDay` is today's loop, its log line unchanged: each capture under its own `try`, a failure logged, never thrown.

Decisions:
- VR's and MR's `tickedOf(groups)` are deleted, not moved: `tickedKeys` gives the same takes then deletes, adding settle keys only for a group with `settle`, which `readPressBody` refuses outside IB. IB's `tickedOf(group)` (settle first, sorted) stays.
- VR's `sideRank` calls are unchanged; MR's sort becomes `sideRank(a.row.side) - sideRank(b.row.side)`.
- MR's `pressDay` refusal becomes `throw refuseAll(groups, 'run-closed')`; `planDay`'s `ticked` is `tickedKeys(groups)`.
- Each day loop passes its own drop: VR `dropVrImageIfDone`, MR today's `dropImageIfDone` closure (after the notices, as now), IB `dropIbImageIfDone`.
- The four `idOf` copies go, and imports left unused (`RefusedKey` in VR).

- [ ] **Step 1: Run the covering tests.** `bun test pending-press confirm-checked ib-pending-confirm ib-cycle-lock`, then `$DB bun test db-mr-confirm-checked db-vr-records db-vr-confirm-checked`. Expected: 0 fail (Review Focus 4's tests among them).
- [ ] **Step 2: Change** as the decisions say.
- [ ] **Step 3: Run Step 1 and `bun run typecheck`.** Expected: 0 fail; exit 0. `grep -n "const idOf\|const tickedOf = (groups\|const sideRank\|const refuseAll" apps/server/src/domain/vr/confirm-checked.ts apps/server/src/domain/mr-confirm-checked.ts apps/server/src/domain/ib/confirm-checked*.ts` finds nothing; `wc -l apps/server/src/domain/pending-press.ts` is under 300.
- [ ] **Step 4: Docs.** `docs/agentic_dev/shared/pending-review.md`, a new section before `## Known limits`:
```markdown
## The three presses share their small helpers
`idOf(key)` reads the id of an `L`, `R` or `C` key; `tickedKeys(groups)` lists a day's ticked keys as `pressDays` does (takes, deletes, then an IB group's settle keys), the order MR and VR refuse and hold in; `sideRank` puts buys before sells; `refuseAll(groups, code)` gives every ticked key and the day `code` (MR and VR: a run closed since the press began; VR's split gate). `dropImagesAfterDay(day, captureIds, drop)` runs after a day's lock: each capture's drop under its own `try`, a failure logged and never refusing the written day.
- Code: `apps/server/src/domain/pending-press.ts` (`idOf`, `tickedKeys`, `sideRank`, `refuseAll`, `dropImagesAfterDay`)
- Tests: `apps/server/test/vr-confirm-checked.test.ts`, `apps/server/test/mr-confirm-checked-days.test.ts`, `apps/server/test/ib-confirm-checked.test.ts`
```
- [ ] **Step 5: Commit.**
```bash
git add apps/server/src/domain/{pending-press.ts,vr/confirm-checked.ts,mr-confirm-checked.ts,ib/confirm-checked.ts,ib/confirm-checked-assumed.ts} docs/agentic_dev/shared/pending-review.md
git commit -m "refactor: the press files share idOf, tickedKeys, sideRank, refuseAll and dropImagesAfterDay (#297.28)"
```

### Task 5: The MR pending page reads its rows and corrections once (#297.29)

**Files:**
- Modify: `apps/server/src/domain/mr-pending-view.ts` (`mrRunGroups`, `mrPendingView`, new `MrPageRead`)
- Test: `apps/server/test/mr-pending-view.test.ts`
- Docs: `docs/agentic_dev/strategies/mr/confirm-checked.md`

**Interfaces:**
- Produces: `export interface MrPageRead { pendings: readonly PendingRow[]; opens: readonly CorrectionRow[] }` and `mrRunGroups(run: RunRow, deps: MrViewDeps, days?: readonly string[], read?: MrPageRead): Promise<ViewGroup[]>`.
- Approach: `mrRunGroups` uses `read`'s rows when given, else reads both as now, and always reads the run's fills; `mrPendingView` hands it the `{ pendings, opens }` it already read. The press (`pressDay`) and the tests' three-argument calls keep their own read.

- [ ] **Step 1: Write the failing test** in `describe('mrPendingView and mrRunGroups')` of `apps/server/test/mr-pending-view.test.ts`:
```ts
test('the page reads the waiting rows and the open corrections once for all its runs', async () => {
  const t = await setup()
  const second = await t.newRun('r2')
  await t.pending()
  await t.pending({}, {}, second)
  const counts = { listPending: 0, listOpen: 0 }
  const listPending = t.f.repos.pendingRepo.listPending.bind(t.f.repos.pendingRepo)
  const listOpen = t.f.repos.correctionRepo.listOpen.bind(t.f.repos.correctionRepo)
  t.f.repos.pendingRepo.listPending = () => { counts.listPending++; return listPending() }
  t.f.repos.correctionRepo.listOpen = () => { counts.listOpen++; return listOpen() }
  const answer = await mrPendingView(t.deps)
  expect(answer.runs.map((r) => [r.runId, r.groups.length])).toEqual([[t.runId, 1], [second, 1]])
  expect(counts).toEqual({ listPending: 1, listOpen: 1 })
})
```
- [ ] **Step 2: Run it.** `bun test apps/server/test/mr-pending-view.test.ts -t "once for all its runs"`. Expected: FAIL with `{ listPending: 3, listOpen: 3 }` (the page once, each run again).
- [ ] **Step 3: Implement** as the Interfaces say.
- [ ] **Step 4: Run** `bun test mr-pending-view mr-confirm-checked`, `$DB bun test db-mr-confirm-checked`, and `bun run typecheck`. Expected: 0 fail; exit 0.
- [ ] **Step 5: Docs.** `docs/agentic_dev/strategies/mr/confirm-checked.md`, the view section: "`mrRunGroups(run, deps, days?)` builds" → "`mrRunGroups(run, deps, days?, read?)` builds"; after "`days` keeps only those days." add "`read` (`MrPageRead`) is the page's one read of every waiting row and open correction, which `mrPendingView` hands each run; without it (the press's one-day rebuild) the function reads them itself." Its `- Code:` line adds `MrPageRead`.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/domain/mr-pending-view.ts apps/server/test/mr-pending-view.test.ts docs/agentic_dev/strategies/mr/confirm-checked.md
git commit -m "refactor: the MR pending page reads its waiting rows and corrections once (#297.29)"
```

### Task 6: The IB press reuses the rows its rebuild read (#297.29)

**Files:**
- Modify: `apps/server/src/domain/ib/pending-view.ts` (new `ibViewRead`; `ibViewGroups` over it), `apps/server/src/domain/ib/confirm-checked.ts` (`ibScreenshotDay`)
- Test: `apps/server/test/ib-confirm-checked.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md`

**Interfaces:**
- Produces: `export async function ibViewRead(run: IbRunRow, deps: IbPendingDeps, parts: IbParts, days?: readonly string[]): Promise<{ groups: ViewGroup[]; placed: Awaited<ReturnType<typeof listIbPendingPlaced>> }>`: today's body of `ibViewGroups`, answering its `listIbPendingPlaced(run, deps, undefined, parts)` rows as `placed` (every waiting row; `days` filters only the groups). `ibViewGroups` keeps its signature over `ibViewRead`, so `ibPendingView`, `ibAssumedDay` and seven test calls stay.
- `ibScreenshotDay` takes `{ groups: rebuilt, placed }` from `ibViewRead(read.run, deps, read.parts, [day])` and drops its `listIbPendingPlaced` call and import; `stored` (`ibPendingRepo.listForRun`, the raw rows `recordOf` needs) is still read. Its D6 comment says the rebuild's read holds every waiting row.

- [ ] **Step 1: Write the failing test** in `describe('the IB press writes a screenshot day whole')` of `apps/server/test/ib-confirm-checked.test.ts`:
```ts
test('a screenshot day lists its waiting rows once, for the rebuilt groups and the bookings', async () => {
  const t = await threeDays()
  const p = pressTools(t)
  const row = await t.pending(BUY_12)
  const body = await p.bodyOf({ [A_DAY]: { take: [L(row)] } })
  // Every listing of the waiting rows (`listIbPendingPlaced`) asks once which screenshots are kept.
  let listings = 0
  const keptIds = t.f.repos.captureImageRepo.keptIds.bind(t.f.repos.captureImageRepo)
  t.f.repos.captureImageRepo.keptIds = (ids) => { listings++; return keptIds(ids) }
  expect(day0(await p.pressBody(body))).toMatchObject({ day: A_DAY, status: 'done', booked: 1 })
  expect(listings).toBe(1)
})
```
- [ ] **Step 2: Run it.** `bun test apps/server/test/ib-confirm-checked.test.ts -t "lists its waiting rows once"`. Expected: FAIL, `listings` is 2 (the rebuild and the press each list the rows).
- [ ] **Step 3: Implement** as the Interfaces say.
- [ ] **Step 4: Run** `bun test ib-confirm-checked ib-pending-view ib-pending-confirm ib-cycle-lock http-ib-pending` and `bun run typecheck`. Expected: 0 fail (Review Focus 5's test among them); exit 0.
- [ ] **Step 5: Docs** (at most +300 bytes; `wc -c` under 25,600). `docs/agentic_dev/strategies/ib/confirm-checked.md`: after the view section's first sentence add "`ibViewRead` is the same build answering `{ groups, placed }`, `placed` being every waiting row it read." and add `ibViewRead` to that section's `- Code:` line; in the press section "every waiting row of the run is read with `listIbPendingPlaced`, so that" → "every waiting row of the run comes from that rebuild's read (`ibViewRead`), so that".
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/domain/ib/pending-view.ts apps/server/src/domain/ib/confirm-checked.ts apps/server/test/ib-confirm-checked.test.ts docs/agentic_dev/strategies/ib/confirm-checked.md
git commit -m "refactor: the IB press reuses the waiting rows its rebuild read (#297.29)"
```

### Task 7: Lane verification

**Files:** none changed.

- [ ] **Step 1:** `bun test`. Expected: 0 fail (DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck`. Expected: exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts`. Expected: pass.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: 0 fail. The DB-gated cover of each press: VR, `db-vr-records.test.ts` (the real press) and `db-vr-confirm-checked.test.ts`; MR, `db-mr-confirm-checked.test.ts` (`confirmCheckedMr` on real repositories); IB, only its `writeDay` (`db-ib-confirm-checked`, `db-ib-pending`, `db-ib-pending-keep`, `db-ib-settle`, `db-vision-janitor`), the IB press itself meeting a real database only in Step 5.
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: every step passes, step 20 (CCVR, CCMR, CCIB: the three presses on a real database) included.
- [ ] **Step 6:** `git log --oneline chore/leftovers-cleanup..` lists the six commits of Tasks 1 to 6; `git status --short` is empty.
