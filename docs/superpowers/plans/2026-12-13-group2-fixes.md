# Stale tabs, stored closes and IB cycle ends (group 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix #134, #140 and #139: Add funds and run edits that a stale tab cannot reverse, the IB reverse-mode gap warning, honest dashboard values on a split hold, and IB cycle ends that are right after a split to zero, an out-of-order correction or a same-day buy.

**Architecture:** Eight tasks in three waves, one worktree each, branching from `fix/group2`. No migration.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, grammY, React.

**Spec:** `docs/superpowers/decisions/2026-12-13-group2-fixes.md` (owner rulings 1–13, R1–R3).

## Global Constraints

- English only in code, comments and docs. Korean goes only in the ko catalogs, and every new user-facing string needs both en and ko. No Hanzi or Cyrillic.
- Money is bigint myriadths or integer cents, never floats. No source file over about 300 lines.
- A behavior change updates its `docs/agentic_dev/...` topic file in the same commit, and a `Code:` symbol moves with its code. `bun test` (including `scripts/agentic-docs.test.ts`) must pass on every commit.
- `fetch` is always injectable in tests. Writes to a run's books take its run lock.
- Commit style: `feat|fix|docs|test|refactor: ...`.

## Review Focus

1. **Two tabs, Add funds** (pool $10,000; tab A adds $5,000; stale tab B adds $2,000): B is refused with `pool-changed`, nothing is written, and after the re-read B's save lands on $15,000 → $17,000 (A1 test).
2. **A split to zero** (bought 10 at $100, sold 1 at $110, a 1-for-20 split): the cycle ends on the split morning, realized is −$890, and the next cycle opens with the cash (E1 test).
3. **`rebookLater`** leaves fills in k and k+1 exactly as their dates say, k+1's pool is right, and a failure half-way changes nothing (E3 test).

## Waves

| Wave | Tasks (parallel) |
| --- | --- |
| 1 | A1 MR stale tabs · A2 settings forms send changes · C1 IB gap warning · D1 dashboard split hold · E1 IB split to zero · E3 IB rebookLater |
| 2 | E2 IB cycle view, settings and no-funds (after A2, E1) · E4 IB cycle-end dialog adds the day's fills (after E3) |
| 3 | Z1 docs and followups, then the whole-branch review |

---

### Task A1: MR stale tabs (rulings 1–4; R1)

**Files:** `apps/server/src/domain/pool-edit.ts` (`setRunPool`), `apps/server/src/http/routes/runs.ts` (pool route; 409 mapping, maybe via `apps/server/src/http/split-conflict.ts`), `apps/server/src/db/repos-mr-runs.ts` (`saveStateWithPool` writes the audit and ledger rows in its transaction; optionally `AND pool_cents = from`), `apps/server/src/pipeline/day.ts` / `apps/server/src/pipeline/day-plan.ts` (re-read the run inside the lock), `apps/web/src/api.ts` (`setPool`), `apps/web/src/components/forms/EditRunModal.tsx` (`fromPoolCents`, the `poolChanged` message, `poolSaved` on retry, skip unchanged gaps), `apps/web/src/pages/RunDetail.tsx` (focus refresh via the existing hook in `apps/web/src/components/hooks.tsx`), en/ko. Every caller of the pool route in tests and scripts gains `fromPoolCents` (`apps/server/test/http-closed-writes.test.ts`, `apps/server/test/http-strict-ids.test.ts`, `apps/server/test/run-split-takeback.test.ts`, `apps/server/test/http-run-splits.test.ts`, `apps/server/test/http-runs.test.ts`, `scripts/e2e-closed-run.ts`). Docs: `docs/agentic_dev/strategies/mr/engine.md`, `api.md`, `web.md`, `engine-morning.md`.

**Tests:** the rewritten "two edits started together" (second refused, nothing written); a matching `fromPoolCents` works; `run-closed` wins on a closed run; 400 on missing/non-integer; the 409 body carries `poolCents`; the audit rows are not stored when the transaction fails (DB test in `apps/server/test/db-pool-edit.test.ts`); the morning sizes from a pool edited while it waited for the lock; web: the body carries `fromPoolCents`, the 409 is worded and re-reads, a retry after a failed gaps step sends only `/gaps`, a top-up-only save sends no `/gaps`, focus re-reads the run.

Commit: `fix: Add funds and Edit run can no longer reverse another tab's change (#134)`.

### Task A2: The IB and VR settings forms send only changed fields (ruling 5)

**Files:** `apps/web/src/components/ib/IbSettingsModal.tsx`, `apps/web/src/components/ib/ibSettingsBody.ts` (`settingsBody`), `apps/web/src/components/vr/VrSettingsModal.tsx` and its body builder; the server parse/update (`parseIbSettings`, `updateIbSettings` in `apps/server/src/domain/ib/runs.ts`; `updateVrSettings` under `apps/server/src/domain/vr/`) must keep the stored value of every field a body leaves out — verify, and make it so where it is not (an empty body is a 400 or a no-op: say which). Docs: the IB and VR web and api topics.

**Tests:** a form that changed one field sends only that field; the server keeps the others (two-tab scenario: A raises the pool, stale B changes only volatility, the pool stays); the IB cost field is sent only when changed.

Commit: `fix: the IB and VR settings forms send only the fields the owner changed (#134)`.

### Task C1: IB reverse-mode gap warning (ruling 6)

**Files:** `packages/strategies/src/ib/types.ts` (`IbWarning` gains `gap-closes`; `IbMorning` a flag), `packages/strategies/src/ib/replay.ts`, `packages/strategies/src/ib/orders.ts` (`reverseDay` warns), `packages/telegram/src/i18n-ib.ts` (`ib-warn-gap-closes`), `apps/web/src/api.ib.types.ts`, `apps/web/src/components/ib/ibText.ts`, en/ko. Docs: `docs/agentic_dev/strategies/ib/engine.md`, `telegram.md`, `docs/agentic_dev/shared/prices-and-closes.md` (remove the 140.7 limit).

**Tests:** `packages/strategies/test/ib-replay-closes.test.ts` (a hole, a weekend-dated row, no gap, a gap with fewer than five); `packages/strategies/test/ib-orders-reverse.test.ts` (warns on a reverse day only); the Telegram warnings list; `ibText` and the orders panel.

Commit: `feat: IB reverse mode warns when its five closes skip a trading day (#140)`.

### Task D1: Dashboard on a split hold (ruling 7)

**Files:** `apps/server/src/domain/dashboard.ts` (reuse `loadSplitHold` / `withSplitHold` from `apps/server/src/domain/run-split-badge.ts`), `apps/web/src/api.dashboard.ts`, `apps/web/src/pages/Dashboard.tsx`, en/ko `dash.*`. Docs: `docs/agentic_dev/shared/dashboard.md`, `docs/agentic_dev/shared/run-split-holds-web.md`.

**Tests:** a held MR row and a held VR row in `apps/server/test/dashboard.test.ts` (value null, `splitHold`, group incomplete); the row in `apps/web/src/pages/Dashboard.test.tsx`; an answered hold values as today.

Commit: `fix: the dashboard shows a split-held run as held, not at a mixed value (#140)`.

### Task E1: IB split to zero ends the cycle (ruling 8; R2)

**Files:** `packages/strategies/src/ib/books.ts` (`apply`, the `split` branch: `sells++` and the cost write-off when a position with shares goes to 0), `packages/strategies/src/ib/types.ts` (`IB_ENGINE_VERSION` bump; grep its consumers), tests in `packages/strategies/test/ib-books*.test.ts`, `apps/server/test/ib-cycles-end-morning.test.ts` (flip the pinned "+$10" to −$890; add the no-sale case: plan waits, 409 asks, the cycle ends on M, cycle 2 opens with $1,100). Docs: `docs/agentic_dev/strategies/ib/engine.md`, `writes.md`, `splits.md`.

Commit: `fix: an IB split that leaves no shares ends the cycle and writes off its cost (#139)`.

### Task E3: IB rebookLater (ruling 11; R3)

**Files:** `apps/server/src/domain/ib/entry.ts` (`checkBooked`: the error carries `later: [fillId…]`), `apps/server/src/domain/ib/write-errors.ts`, `apps/server/src/domain/ib/booking.ts`, `apps/server/src/domain/ib/cycle-end.ts`, `apps/server/src/http/routes/ib-entries.ts` (`rebookLater: true`), `apps/web/src/components/ib/IbFillDialog.tsx`, en/ko. Docs: `docs/agentic_dev/strategies/ib/writes.md`, `writes-ends.md`, `api.md`, `web-entries.md`.

**Tests:** the issue's scenario (buys D1, D2, sell D3, buy D4; edit D2 to 5 with `rebookLater`): D4 ends in k+1, k+1's pool is right; a failing re-insert rolls everything back; without `rebookLater` the refusal lists `later`; the web dialog offers the step.

Commit: `feat: IB moves the later fills into the next cycle when a correction ends a cycle earlier (#139)`.

### Task E2: IB cycle view, settings and no-funds (rulings 9, 10, 13; after A2 and E1)

**Files:** `apps/server/src/domain/ib/view-cycles.ts` (`cycleViewOf`: `ended` and the end date from the replay), `apps/web/src/components/ib/IbRunCyclesPanel.tsx`, `apps/server/src/db/repos-ib.ts` (`updateSettings` skips an ended cycle), `apps/server/src/domain/ib/runs.ts`, the `no-funds` send (grep `ib-skipped-no-funds`, `servedToday`), docs `cycle-view.md`, `states.md` (the two thresholds), `writes-ends.md` (the accepted-end workaround).

**Tests:** a no-funds cycle shows ended with its end date; a closed run's sold-out last cycle shows ended; a settings save after an end leaves the ended cycle's `costPpm`; lowering N after a no-funds end does not open a cycle by itself (or state the rule); `no-funds` sent once across two trading days.

Commit: `fix: the IB Cycles tab, settings and no-funds notice respect an ended cycle (#139)`.

### Task E4: IB cycle-end dialog adds the day's other fills (ruling 12; after E3)

**Files:** `apps/web/src/components/ib/IbCycleEndDialog.tsx`, `apps/server/src/domain/ib/booking.ts` (`bookIbFillsLocked`), the fills route, en/ko, `docs/agentic_dev/strategies/ib/writes-ends.md`, `web-entries.md`.

**Tests:** a sell-out and a same-day buy booked together in one request: the buy lands in the right cycle by its place in the day; the dialog offers it; without it the existing same-day line stays.

Commit: `feat: the IB cycle-end dialog books the day's other fills with the sale (#139)`.

### Task Z1: Docs and followups

`docs/superpowers/followups/2026-12-13-group2-fixes-followups.md` (built, deploy notes incl. R2's production check, deferred items, Korean texts), design-record lines (MR, shared, IB history), amendments in the decisions file.

Commit: `docs: group 2 design record and followups`.
