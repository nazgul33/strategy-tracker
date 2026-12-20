# Leftovers cleanup, PR 1 lane C: dead Telegram copy, scripts and test helpers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build D5 (#107.1, #230.17, #254.18), X5 (#255.11) and U5's #254.16 and #136.2.

**Architecture:** Removals and moves, plus one test-tooling change: the stale-database sweep of `scripts/test-db-session.ts` moves into its own module so a unit test can hand it a fake connection. The server changes only in that five unreachable codes, should one arrive, read `confirm-err-unknown` with the code.

**Tech Stack:** Bun + TypeScript, bun:test with the capture fakes, the agent docs checker.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 1: D5, X5, U5's #254.16 and #136.2), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Branch and worktree:** `chore/leftovers-pr1-c`, in its own worktree from `chore/leftovers-cleanup`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`).
- Commands run from the lane's worktree root, `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/leftovers-pr1-c`.
- No Korean string is added or changed (five `ko` texts go with their keys): nothing for #295.
- Tasks 2, 4 and 5 edit three sections of `docs/agentic_dev/testing/unit-and-db.md`; in "Server fakes and fixtures" (lane B may touch it) add a bullet, never edit its `- Code:` line.

## Review Focus

1. A removed code that still arrives, as a `DomainError` (`kind`) or a plain `Error` (`message`), answers `confirm-err-unknown` with the code in en and ko and books nothing, while a mapped code keeps its line — Task 1's new test and Step 5.
2. A stale `st_t_*` database that refuses its drop does not stop the sweep; one exactly 24 hours old, younger, or of another name is never dropped — Task 4's tests.
3. Without the "Dropped tokens" carve-out such a section is checked; "Removed or legacy" keeps its exception — Task 2's test.
4. Smoke step 17 still runs without `_sent` (its caller is `scripts/e2e-last-steps.ts`) — Task 6.

---

### Task 1: The Telegram confirm drops the lines no Yes can reach (#107.1)

**Files:**
- Modify: `apps/server/src/wire/capture-confirm.ts` (`CONFIRM_ERROR_KEYS`)
- Modify: `packages/telegram/src/i18n-capture.ts` (`confirm-err-invalid-side`, `-invalid-fee`, `-bucket-not-held`, `-bucket-not-found`, `-bucket-not-mergeable`)
- Test: `apps/server/test/wire-capture-confirm.test.ts`
- Docs: `docs/agentic_dev/strategies/mr/telegram.md` ("Yes and No")

**Interfaces:**
- Consumes: `confirmPendingFill(id, null, deps)`, the only confirm `onConfirm` makes.
- Produces: `CONFIRM_ERROR_KEYS` with its twelve other entries; `confirmErrorText` unchanged.

- [ ] **Step 1: Confirm each code.** `rg -n "'(bucket-not-held|bucket-not-found|bucket-not-mergeable|invalid-side|invalid-fee)'" apps/server/src packages/core/src`. Expected: the map's own five lines; `invalid-*` only under `overrides?.` in `confirmPendingFill` and in the web parsers (`pending-edit.ts`, `vr/booking.ts`, `ib/booking.ts` under `apps/server/src/domain/`); the bucket codes in `packages/core/src/fills.ts` and `bookUnlocked`, unreachable with `bucketIdx: null` (a buy takes `sameDayBuyBucketIndex`, held and mergeable, or `nextBuyBucketIndex`, empty; a sell takes `attributeSell`'s pick, a bucket holding at least its shares). Any other site: stop and report.

- [ ] **Step 2: Write the failing test.** Add `DomainError` to the test's `@st/core` import; delete the two tests that mock `runRepo.get` to throw `bucket-not-held` and `bucket-not-found`; add in their place:

```ts
  test('a code only an override can raise reads the unknown line with its code, en and ko', async () => {
    const codes = ['bucket-not-held', 'bucket-not-found', 'bucket-not-mergeable', 'invalid-side', 'invalid-fee'];
    for (const lang of ['en', 'ko'] as const) {
      for (const code of codes) {
        const { h, p } = await capturedPending(lang);
        h.repos.runRepo.get = async () => {
          throw code.startsWith('invalid-') ? new Error(code) : new DomainError(code);
        };
        await h.handlers.onConfirm('777', `yes:${p.id}`, true);
        expect(h.sent.at(-1)).toEqual({ chatId: '777', text: t('confirm-err-unknown', lang, { code }), extra: undefined });
        expect(p.status).toBe('pending');
        expect(h.fills.length).toBe(0);
      }
    }
    expect(t('confirm-err-unknown', 'en', { code: 'bucket-not-held' })).toBe('Could not confirm this fill (bucket-not-held).');
  });
```

- [ ] **Step 3: Run** `bun test apps/server/test/wire-capture-confirm.test.ts`. Expected: FAIL, the first case answers "The matched bucket is not currently held — check the side and the share count."
- [ ] **Step 4: Implement.** Delete the five entries from `CONFIRM_ERROR_KEYS` and the five keys from `CAPTURE_CATALOG`. The refusal list in `confirmPendingFill`'s comment stays (the web confirm still raises them).
- [ ] **Step 5: Run** `bun test packages/telegram/test/` plus `wire-capture-confirm`, `wire-capture-choice`, `wire-capture-split-hold`, `capture-route-closed` and `http-pending-confirm` (`apps/server/test/<name>.test.ts`), and `bun run typecheck`. Expected: PASS; `rg -n "confirm-err-(invalid-side|invalid-fee|bucket-not)" apps packages scripts docs/agentic_dev` prints nothing.
- [ ] **Step 6: Doc.** In `docs/agentic_dev/strategies/mr/telegram.md`, "Yes and No", after `confirm-err-unknown` "Could not confirm this fill ({code}).", add:

```markdown
The codes only an override raises (`invalid-side`, `invalid-fee`, and a chosen bucket's `bucket-not-found`, `bucket-not-held` and `bucket-not-mergeable`) have no line: a Yes sends no overrides, so one that still arrives reads `confirm-err-unknown`.
```

  Run `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 7: Commit.**

```bash
git add apps/server/src/wire/capture-confirm.ts packages/telegram/src/i18n-capture.ts apps/server/test/wire-capture-confirm.test.ts docs/agentic_dev/strategies/mr/telegram.md
git commit -m "refactor: drop the Telegram confirm lines a Yes without overrides cannot reach"
```

### Task 2: The docs coverage tool goes, with the checker's carve-out for its ledger (#230.17)

**Files:**
- Delete: `scripts/agentic-docs-coverage.ts`, `scripts/agentic-docs-coverage.test.ts`
- Modify: `scripts/agentic-docs-md.ts` (`UNCHECKED_SECTION_RE`, the comment of `nameTokens`)
- Test: `scripts/agentic-docs.test.ts`
- Docs: `AGENTS.md` (repo map), `docs/agentic_dev/testing/design-record.md`, `docs/agentic_dev/testing/README.md`, `docs/agentic_dev/testing/unit-and-db.md`

**Interfaces:**
- Consumes: nothing imports the tool but its own test.
- Produces: `nameTokens(md)` skips only `## Removed or legacy`, as "The checker" in `AGENTS.md` says. "Dropped tokens" was the tool's ledger section in a followups file the checker never reads; no file under `docs/agentic_dev/` has one.

- [ ] **Step 1: Write the failing test.** Replace the test 'a bare file name under "Removed or legacy" or "Dropped tokens" is not checked, up to the next ## section' with:

```ts
  test('a bare file name under "Removed or legacy" is not checked, up to the next ## section', () => {
    const body = '# IB: A\n## Removed or legacy\n- `gone.ts`\n### Detail\n`gone.sql`\n## Dropped tokens\n`dropped.md`\n## Known limits\n`back.json`\n'
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: body })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: unknown file name dropped.md`, `${IB}/a.md: unknown file name back.json`])
  })
```

- [ ] **Step 2: Run** `bun test scripts/agentic-docs.test.ts`. Expected: FAIL (`dropped.md` not reported).
- [ ] **Step 3: Implement.** `git rm scripts/agentic-docs-coverage.ts scripts/agentic-docs-coverage.test.ts`. In `scripts/agentic-docs-md.ts`: `const UNCHECKED_SECTION_RE = /^## +Removed or legacy[ \t]*$/`; the comment of `nameTokens` ends "except inside a `## Removed or legacy` section."
- [ ] **Step 4: Docs.**
  - "checker and coverage tool" becomes "checker" in the repo map of `AGENTS.md` (its "The checker" names only files that stay) and in the design-record row of `docs/agentic_dev/testing/README.md`.
  - `docs/agentic_dev/testing/design-record.md`: Scope ends "with its checker."; "Its two tools: ..." keeps only the checker's part, as "Its tool: the checker ...". Append (bare names, which the checker skips there):

```markdown
## Removed or legacy
- `agentic-docs-coverage.ts` and its test: the one-off coverage tool of the move of `AGENTS.md` into this tree, removed after it; the 2026-12-05 agent docs plan and followups still name it.
```

  - `docs/agentic_dev/testing/unit-and-db.md`, "What `bun test` runs": "and the agent-docs checks (...)" becomes "and the scripts' tests (`scripts/*.test.ts`, the agent-docs checks `scripts/agentic-docs.test.ts` among them)".
- [ ] **Step 5: Run** `bun test scripts/` and `bun run typecheck` (PASS); `rg -n "agentic-docs-coverage|coverage tool|Dropped tokens" AGENTS.md docs/agentic_dev scripts` prints only the legacy line and the test body above.
- [ ] **Step 6: Commit** (Step 3's `git rm` staged the deletions).

```bash
git add scripts/agentic-docs-md.ts scripts/agentic-docs.test.ts AGENTS.md docs/agentic_dev/testing/design-record.md docs/agentic_dev/testing/README.md docs/agentic_dev/testing/unit-and-db.md
git commit -m "chore: remove the agent docs coverage tool and the checker's carve-out for its ledger"
```

### Task 3: The smoke's candle health step loses its unused `_sent` (#254.18)

**Files:**
- Modify: `scripts/e2e-candle-health.ts` (`checkCandleHealth`), `scripts/e2e-last-steps.ts` (`checkLastSteps`)
- Docs: `docs/agentic_dev/testing/e2e-candles-health.md` ("CHLT: a failing ticker and a recovered one")

**Interfaces:**
- Produces: `checkCandleHealth(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void>`. `checkLastSteps` keeps `sent` (`checkIbSafeCandles` uses it).

- [ ] **Step 1: Covering check.** `bun run typecheck` (PASS); the smoke runs in Task 6.
- [ ] **Step 2: Change.** Drop `_sent: readonly { text: string }[]`; its doc comment becomes "The story keeps its own messages (`k.sends`)."; the call becomes `await checkCandleHealth(c, dayDeps, httpDeps, repos, pool)`. Then `bun run typecheck` (PASS) and `rg -n "_sent" scripts` (nothing).
- [ ] **Step 3: Doc.** "(`scripts/e2e.ts` calls `checkCandleHealth` with the pool `db.$client`)" becomes "(`checkLastSteps` in `scripts/e2e-last-steps.ts` calls `checkCandleHealth` with the pool `db.$client` that `scripts/e2e.ts` hands it)". Run `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 4: Commit.**

```bash
git add scripts/e2e-candle-health.ts scripts/e2e-last-steps.ts docs/agentic_dev/testing/e2e-candles-health.md
git commit -m "refactor: drop the unused sent argument of the smoke's candle health step"
```

### Task 4: The DB test session logs a stale database it cannot drop and goes on (#255.11)

**Files:**
- Create: `scripts/test-db-sweep.ts`, `scripts/test-db-sweep.test.ts`
- Modify: `scripts/test-db-session.ts` (`startSession`)
- Docs: `docs/agentic_dev/testing/unit-and-db.md` ("Every DB test session runs in a scratch database")

**Interfaces:**
- Produces (`scripts/test-db-sweep.ts`; `NAME` as `SCRATCH_NAME`, `DAY_MS` and `stampMs` move here from `scripts/test-db-session.ts`, which keeps `stamp`):
  - `export const SCRATCH_NAME = /^st_t_(\d{14})_[a-z0-9]+$/`
  - `export interface SweepConn { query(sql: string): Promise<unknown> }`
  - `export async function dropStaleScratch(admin: SweepConn, nowMs: number, warn: (message: string, error: unknown) => void = console.warn): Promise<string[]>`: today's sweep, each drop in a try/catch calling `warn('could not drop stale scratch database <name>:', e)`; answers the names dropped. A failing `SHOW` still throws.
- A module apart: a test importing the preload would start a session whenever `TEST_DATABASE_URL` is set.

- [ ] **Step 1: Write the failing test** `scripts/test-db-sweep.test.ts`:

```ts
import { describe, expect, test } from 'bun:test'
import { dropStaleScratch } from './test-db-sweep'

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0)
const SHOW = "SHOW DATABASES LIKE 'st\\_t\\_%'"
const drop = (name: string) => `DROP DATABASE IF EXISTS \`${name}\``

function fakeAdmin(names: string[], refused: string[] = []) {
  const queries: string[] = []
  const query = async (sql: string): Promise<unknown> => {
    queries.push(sql)
    if (sql === SHOW) return [names.map((n) => ({ 'Database (st\\_t\\_%)': n })), []]
    if (refused.some((n) => sql === drop(n))) throw new Error('drop refused')
    return [{}, []]
  }
  return { queries, query }
}

describe('the DB session sweep of stale scratch databases', () => {
  test('a stale database that cannot be dropped is logged and the sweep goes on', async () => {
    const admin = fakeAdmin(['st_t_20261201000000_aa', 'st_t_20261202000000_bb'], ['st_t_20261201000000_aa'])
    const warned: string[] = []
    expect(await dropStaleScratch(admin, NOW, (message) => void warned.push(message))).toEqual(['st_t_20261202000000_bb'])
    expect(admin.queries).toEqual([SHOW, drop('st_t_20261201000000_aa'), drop('st_t_20261202000000_bb')])
    expect(warned).toEqual(['could not drop stale scratch database st_t_20261201000000_aa:'])
  })

  test('a database a day old or younger, or of another name, is left alone', async () => {
    const admin = fakeAdmin(['st_t_20261219120001_cc', 'st_t_20261219120000_ee', 'st_t_20261219115959_dd', 'st_t_x', 'st_test'])
    const warn = (message: string) => { throw new Error(`unexpected warning: ${message}`) }
    expect(await dropStaleScratch(admin, NOW, warn)).toEqual(['st_t_20261219115959_dd'])
    expect(admin.queries).toEqual([SHOW, drop('st_t_20261219115959_dd')])
  })
})
```

- [ ] **Step 2: Run** `bun test scripts/test-db-sweep.test.ts`. Expected: FAIL (cannot find module `./test-db-sweep`).
- [ ] **Step 3: Implement** the module (one comment line: what it is, why apart). In `startSession`: check the name with `SCRATCH_NAME`; the first `try` runs `await dropStaleScratch(admin, Date.now())`, then the `CREATE DATABASE`; its `catch` unchanged. If `tsc` refuses the pool as a `SweepConn`, pass `{ query: (sql: string) => admin.query(sql) }`.
- [ ] **Step 4: Run** `bun test scripts/test-db-sweep.test.ts` and `bun run typecheck` (PASS). The session itself is checked by Task 6's DB run (`apps/server/test/db-session-scratch.test.ts`).
- [ ] **Step 5: Doc.** After "(a killed session's leftovers; younger ones may be another worktree's live session)" add "; a drop that fails is logged as a warning and the sweep goes on"; "A failure before the tests start throws" becomes "Any other failure ...". `- Code:` adds `scripts/test-db-sweep.ts` (`dropStaleScratch`, `SCRATCH_NAME`); `- Tests:` adds `scripts/test-db-sweep.test.ts`. Run `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 6: Commit.**

```bash
git add scripts/test-db-sweep.ts scripts/test-db-sweep.test.ts scripts/test-db-session.ts docs/agentic_dev/testing/unit-and-db.md
git commit -m "fix: the DB test session logs a stale scratch database it cannot drop and goes on"
```

### Task 5: Two copied test helpers become imports (#254.16, #136.2)

**Files:**
- Create: `apps/server/test/deferred.ts`
- Modify: `apps/server/test/split-notice-hint.test.ts`, `apps/server/test/pool-edit-fixture.ts`, `apps/server/test/pool-edit-cas.test.ts`, `apps/server/test/run-lock-writers.test.ts`
- Docs: `docs/agentic_dev/testing/unit-and-db.md` ("Server fakes and fixtures")

**Interfaces:**
- Consumes: `HINT`, `HINT_KO`, `RUNS_UNKNOWN` (`apps/server/test/split-notice-fixture.ts`). The copy in `packages/telegram/test/splits.test.ts` stays (a package never imports `apps/`).
- Produces (`apps/server/test/deferred.ts`), for PR 3's sweep of the other server tests' gates too:

```ts
export interface Deferred<T = void> { promise: Promise<T>; release: (value: T) => void }
export function deferred<T = void>(): Deferred<T>
export const tick: (ms?: number) => Promise<void> // a timer wait, 5 ms unless given
```

- Only `apps/server/test/pool-edit-cas.test.ts` imports the two from the fixture; it imports `./deferred` instead, so the fixture re-exports nothing. `apps/server/test/day-run-lock.test.ts` keeps its own gate until PR 3.

- [ ] **Step 1: Covering tests.** `bun test` on `split-notice-hint`, `pool-edit`, `pool-edit-cas` and `run-lock-writers` (`apps/server/test/<name>.test.ts`) (PASS).
- [ ] **Step 2: The hints.** In `split-notice-hint.test.ts` import `HINT`, `HINT_KO`, `RUNS_UNKNOWN` from the fixture, delete the local `HINT_EN` and `HINT_KO`, write `${HINT}` for `${HINT_EN}` and `` `${HEAD}\n${RUNS_UNKNOWN}` `` for the English runs-unknown text (the same text). `HEAD_KO` and the Korean literals stay; no assertion changes.
- [ ] **Step 3: The gate.** Create the helper (`let release!: (value: T) => void; const promise = new Promise<T>((r) => { release = r }); return { promise, release }`; `tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms))`), one comment line each. Delete `tick` and `deferred` from `pool-edit-fixture.ts` and the copies in `run-lock-writers.test.ts`; `pool-edit-cas.test.ts` drops them from its fixture import; it and `run-lock-writers.test.ts` add `import { deferred, tick } from './deferred'`.
- [ ] **Step 4: Run** Step 1's files and `bun run typecheck` (PASS); `rg -n "HINT_EN|function deferred|const tick" apps/server/test/split-notice-hint.test.ts apps/server/test/pool-edit-fixture.ts apps/server/test/run-lock-writers.test.ts` prints nothing.
- [ ] **Step 5: Doc.** Add a bullet before the `type-assert.ts` one: "- `deferred.ts` (`deferred`, `tick`): a promise a test settles by hand (`release`) and a short timer wait (5 ms unless given), the one copy for the tests that hold a step while another runs;". No doc names the hint copies. Run `bun test scripts/agentic-docs.test.ts` (PASS).
- [ ] **Step 6: Commit.**

```bash
git add apps/server/test/deferred.ts apps/server/test/split-notice-hint.test.ts apps/server/test/pool-edit-fixture.ts apps/server/test/pool-edit-cas.test.ts apps/server/test/run-lock-writers.test.ts docs/agentic_dev/testing/unit-and-db.md
git commit -m "test: the copied split hints and lock gates become imports"
```

### Task 6: The lane's checks

- [ ] **Step 1:** `bun test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts`. Expected: 0 fail, no type errors, every doc under its cap.
- [ ] **Step 2:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: 0 fail, `apps/server/test/db-session-scratch.test.ts` included.
- [ ] **Step 3:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the worktree root. Expected: `e2e OK — <n> assertions passed`, steps 17 and 18 included, its `st_e2e_*` database dropped. A failure elsewhere: rerun once for the known flake (#258) and record it.
- [ ] **Step 4:** Report: the commits, the results, no Korean string for #295, any file of another lane the work wanted.
