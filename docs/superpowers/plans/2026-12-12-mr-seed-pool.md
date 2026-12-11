# A seeded run's pool — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mean-reversion run created with a seed gets pool = typed cash + holdings at cost, after a confirm, so its stored cash never differs from the cash its history derives.

**Architecture:** One pure function in `@st/core` computes the seeded pool with the seed's own booking arithmetic; the create route uses it and ignores the body's pool when a seed is present; the create form previews the same figure and asks to confirm.

**Tech Stack:** Bun, TypeScript, Hono, React; `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-12-seed-pool-and-split-ratio-design.md` (part A)

## Global Constraints

- Mean reversion only. Money in integer cents and bigint myriadths, never float.
- The seeded pool = typed `cashCents` + Σ over the seed's buckets of the cash `applyBuyFill` takes for `shares` at `buyPrice` with a fee of 0 (the seed's own rule in `seedUnlocked`, `apps/server/src/domain/booking.ts`).
- Confirm text (en): "Pool will be set to {pool} = cash {cash} + holdings at cost {cost} (you entered {entered}). Create the run?"; buttons Create and Cancel; ko with the same figures. No confirm when the entered pool already equals the seeded pool.
- `POST /api/runs` answer gains `poolCents` (the pool the run was created with).
- Docs in the same task (fact format; the checker `scripts/agentic-docs.test.ts` passes); en/ko catalogs; files ~300 lines max.

## Review Focus

- A price with four decimals whose cost has a fraction of a cent: the web preview and the server pool are the same number (both use the one function). Test in Task 1.
- A seed with cash only and no buckets: pool = cash. Test in Task 1.
- A later edit or Update on a run created this way books no `adjust` row (difference 0). Test in Task 2.
- Cancel in the confirm keeps every typed value in the form and creates nothing. Test in Task 3.
- An entered pool equal to the seeded pool creates at once, with no confirm. Test in Task 3.

---

### Task 1: `seededPoolCents` in `@st/core`

**Files:** Create `packages/core/src/seed-pool.ts` (export it from the core index); Test `packages/core/test/seed-pool.test.ts`.

**Interfaces:**
- Produces: `seededPoolCents(seed: { cashCents: number; buckets: ReadonlyArray<{ shares: number; buyPrice: string }> }): { poolCents: number; costCents: number }`; `costCents` is Σ of the cash each bucket's booking takes, computed exactly as `applyBuyFill` computes a buy's cash with fee 0 (read it in `packages/core/src/fills.ts`; reuse its cost helper, do not copy the rounding).

- [ ] **Step 1: Write the failing tests**: cash 100000 and one bucket 10 sh @ "12.3456" → cost equals what `applyBuyFill` deducts for that buy from an empty state with cash 1_000_000 and fee 0, pool = 100000 + cost; cash only, no buckets → pool = cash, cost 0; two buckets → cost is the sum.
- [ ] **Step 2: Run** `bun test packages/core/test/seed-pool.test.ts` — FAIL.
- [ ] **Step 3: Implement** `seededPoolCents`.
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: the seeded pool of a mean-reversion run, in @st/core (#234)`.

### Task 2: The create route uses the seeded pool

**Files:** Modify `apps/server/src/http/routes/runs.ts` (`POST /runs`), `docs/agentic_dev/strategies/mr/booking.md` (seeding), `docs/agentic_dev/strategies/mr/edits.md` (Recalculating a run), `docs/agentic_dev/strategies/mr/api.md` (the create row); Test `apps/server/test/http-runs-seed-pool.test.ts`.

**Interfaces:** Consumes `seededPoolCents` (Task 1). Produces: `POST /api/runs` with a valid `seed` creates the run with `poolCents = seededPoolCents(seed).poolCents` (the body's `poolCents` still validated as today) and answers `{ id, poolCents }`; without a seed it answers `{ id, poolCents }` with the body's pool.

- [ ] **Step 1: Write the failing tests**: a seeded create stores the computed pool (read the run back) and answers it; the stored state's cash equals the typed cash; `POST /api/runs/:id/recalc` then answers `deltaCents: 0` and books no ledger row; an edit of a seeded fill books no `adjust` for the seed (only its own effect); an unseeded create answers the body's pool.
- [ ] **Step 2: Run** `bun test apps/server/test/http-runs-seed-pool.test.ts` — FAIL.
- [ ] **Step 3: Implement**: compute before `runRepo.create`; `state.cashCents` = the pool as today (the seed then overwrites it with the typed cash, which now equals the derived cash). Docs: a run seeded after this change carries no difference; older seeded runs keep theirs until an Update (`recalc`).
- [ ] **Step 4: Run** the test, `bun test apps/server/test/http*.test.ts`, `bun test scripts/` — PASS. **Step 5: Commit** `feat: a seeded run is created with pool = cash + holdings at cost (#234)`.

### Task 3: The create form's confirm

**Files:** Modify `apps/web/src/components/forms/CreateRunForm.tsx` (287 lines: put the confirm in a new `apps/web/src/components/forms/SeedPoolConfirm.tsx`), `apps/web/src/api.ts` / `api.types.ts` (the create answer's `poolCents`), en/ko catalogs, `docs/agentic_dev/strategies/mr/web.md` (the create form); Test `apps/web/src/components/forms/SeedPoolConfirm.test.tsx` and the create form's tests.

**Interfaces:** Consumes `seededPoolCents` (Task 1), the route (Task 2).

- [ ] **Step 1: Write the failing tests**: a seeded create whose entered pool differs shows the confirm with the exact figures (pool, cash, cost, entered); Create posts once; Cancel posts nothing and keeps every field; an entered pool equal to the seeded pool posts at once with no confirm; an unseeded create is unchanged.
- [ ] **Step 2: Run** the tests — FAIL.
- [ ] **Step 3: Implement** with the shared `Modal`; ko text with the same figures.
- [ ] **Step 4: Run** `bun test apps/web`, `bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (the smoke seeds a run; update its expected pool if it asserts one) — PASS.
- [ ] **Step 5: Commit** `feat: the create form confirms a seeded run's pool (#234)`.
