# Leftovers cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved leftovers design under the owner's seven rules: remove the dead and copied code, fix the simple things the owner sees, give him the information to act by hand, and correct the docs, in three PRs.

**Architecture:** Three PRs in order (call L-e). PR 1 (server dead and copied code) is built in four lanes that touch disjoint files, each in its own worktree from `chore/leftovers-cleanup`, at most four at once (owner decision 6), and merged back by the controller. PR 2 and PR 3 each start from `main` after the PR before them has merged; their part plans are written then, against the code they start from.

**Tech Stack:** Bun + TypeScript monorepo; Hono server over MariaDB with Drizzle; React, Vite and Tailwind web app; grammY Telegram bot; bun:test with in-memory fakes and the DB-gated suites.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md`, with every item's disposition in `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

## Parts

| Part | Plan | Branch and worktree | Starts |
| --- | --- | --- | --- |
| PR 1 lane A: IB booking dead code (D1) and fill fields (U1) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr1-a-booking.md` | `chore/leftovers-pr1-a`, worktree `leftovers-pr1-a` beside this one | at once |
| PR 1 lane B: the IB pending repo (D2), the `/status` fixture (U5's #301.28), the press helpers and reads (U2) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr1-b-press.md` | `chore/leftovers-pr1-b`, worktree `leftovers-pr1-b` | at once |
| PR 1 lane C: dead Telegram copy, scripts and test helpers (D5, X5, U5's #254.16 and #136.2) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr1-c-tests.md` | `chore/leftovers-pr1-c`, worktree `leftovers-pr1-c` | at once |
| PR 1 lane D: shared capture limits and reads (U6, U5's #107.21) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr1-d-capture.md` | `chore/leftovers-pr1-d`, worktree `leftovers-pr1-d` | at once |
| PR 1 finish: merge the lanes, the design-record line, the full checks, the final review | Task 1 below | `chore/leftovers-cleanup` (this branch; it carries the spec, the decisions file and these plans) | after the four lanes |
| PR 2: what the owner sees, the docs and the README draft | written after PR 1 merged | a new worktree from `main` | after PR 1 merged |
| PR 3: typed Telegram keys (K), the VR confirm and both pending lists (D4, U4), the test-helper sweep (U8) | written after PR 2 merged | a new worktree from `main` | after PR 2 merged |

The worktrees sit beside this one, under `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/`. Each lane reads its plan from its own checkout (the plans are committed on `chore/leftovers-cleanup` before the lanes branch).

## Global Constraints

- Every rule of `AGENTS.md` holds: money in `@st/core/money` bigint myriadths, never floats; all user-facing copy through the en/ko catalogs; no source file over about 300 lines; `packages/*` never import `apps/*`; `fetch` injectable; stored timestamps UTC; commit style `feat|fix|docs|test|refactor|chore:`.
- A commit that changes behaviour or names a new, renamed or removed symbol or file updates its agent-doc topic file in the same commit, and `bun test scripts/agentic-docs.test.ts` passes after every commit (caps: topic 25600 bytes, index 8192 bytes, `AGENTS.md` 32768 bytes).
- No Chinese (Hanzi) or Russian (Cyrillic) character anywhere, comments included.
- Implementers write only inside their own worktree (not even `/tmp`), stage explicit paths (never `git add -A`), run no browser, and touch only `st_t_*`, `st_e2e_*` or their own scratch databases on `127.0.0.1:3307`; never the production or staging database, never the production bot.
- The owner's untracked `.env.staging` and `docker-compose.staging.yml` and the `prod_helpers/` files are left alone.
- No migration (a task that finds it needs one stops and reports).
- Nothing books, deletes or clears a fill without the owner's tick; no new Telegram question.
- A refactor keeps the assertions of the tests that cover the moved code (only imports and set-up change), unless the part plan says otherwise.
- A lane that needs a file another lane owns does not edit it: it reports.
- Every new or changed Korean string is listed in the lane's report, for #295's native read.
- Each lane's last task runs `bun test`, `bun run typecheck`, the docs checker and the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`), plus the e2e smoke (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`, from the repo root) where its plan says so.

## Review Focus

The cross-lane failure modes most likely to bite the owner; each part plan pins its share with tests.

1. A fill typed on the web with a missing, null or empty fee, or a price at the cap, gets the same answer as before in the MR pending edit and in VR; only IB fills gain the price cap and the earliest date (lane A).
2. A press over a closed run still refuses every ticked key with `run-closed`, and a pressed day's screenshots still go after the day, in MR, VR and IB (lane B).
3. A server stop while a screenshot read started under a longer limit than today's setting waits for the longer one, never past the 8 s cap (lane D).
4. An image one byte over the limit, or of a type not allowed, is refused on the web and on the server exactly as before (lane D).
5. A Telegram confirm that meets a code it does not map still answers in words (`confirm-err-unknown` with the code), never a raw key (lane C).

---

### Task 1: Finish PR 1 (the controller)

**Files:**
- Modify: `docs/agentic_dev/shared/design-record.md` (one line for the wave: the spec, this plan and its part plans, the decisions file)

- [ ] **Step 1: Merge the lanes.** On `chore/leftovers-cleanup`, merge `chore/leftovers-pr1-a`, `-b`, `-c` and `-d` in that order (`git merge --no-ff`). Doc conflicts are line merges of different sections; a conflict in code means a lane crossed its boundary: stop and look.
- [ ] **Step 2: Add the design-record line** in `docs/agentic_dev/shared/design-record.md`, in that file's style: the leftovers cleanup (dead and copied code, messages, small fixes, docs; three PRs), spec `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md`, plan `docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`, decisions `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`. Commit `docs: design-record line for the leftovers cleanup`.
- [ ] **Step 3: Run the full checks** from the worktree root: `bun install`, `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: all pass (the smoke may need one rerun for the known flake #258; record it).
- [ ] **Step 4: Final review.** A fresh reviewer on the most capable model reads the whole PR 1 diff against the design's PR 1 section, with the booking and press paths (lanes A and B) first. Fix what it finds in follow-up commits and rerun Step 3.
- [ ] **Step 5: Hand over.** Tell the owner what PR 1 does, the checks run and any Korean string for #295. On his word: push, `gh pr create` (title `chore: leftovers cleanup PR 1, server dead and copied code`; the body names the built items and says "Part of" each issue they belong to: #301, #297, #292, #291, #255, #254, #230, #136, #107), squash-merge with `--delete-branch`, `git pull --ff-only` on `main`, and remove the four lane worktrees and branches.

## After PR 1

- Write the PR 2 part plan against `main` (W1 to W10, X1 to X4, X6, X7, U3, U7, D3, the docs and the README draft), in lanes by file, at most four at once.
- After PR 2 merged, write the PR 3 part plan (K, D4, U4, U8).
- After the last merge, the issue comments and closes and the #295 additions (call L-i).
