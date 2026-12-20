# Leftovers cleanup PR 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build PR 2 of the leftovers design: what the owner sees (messages and information, small fixes), the agent docs and the README draft, under the owner's seven rules.

**Architecture:** Four lanes that own disjoint files, each in its own worktree from `chore/leftovers-pr2`, at most four at once (owner decision 6), merged back by the controller. Lanes A (Telegram and capture) and D (docs and README) were planned by Opus; lanes B (the pending review) and C (pages and settings), the web-facing lanes, by Fable 5.2 (the owner's choice, 2026-12-20). PR 3 is planned after this PR merges.

**Tech Stack:** Bun + TypeScript monorepo; Hono server over MariaDB with Drizzle; React, Vite and Tailwind web app; grammY Telegram bot; bun:test with in-memory fakes and the DB-gated suites.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (section "PR 2"), with every item's disposition in `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`. The wave's first index plan is `docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`.

## Parts

| Lane | Items | Plan | Branch and worktree |
| --- | --- | --- | --- |
| A: Telegram and capture | W2, W9, W10, X7 | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2-a-telegram.md` | `chore/leftovers-pr2-a` |
| B: the pending review | W1, W4, W5, W6, W7, X1, X2, X4, U3, D3's `today` props, U7's shared VR Pending test set-up, the docs item #301.4 | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2-b-pending.md` | `chore/leftovers-pr2-b` |
| C: pages and settings | W3, W8, X3, X6, U7's time-limit hint and `SplitHoldBanner`, D3's `useHashRoute` and `stripTrailingPunctuation` | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2-c-pages.md` | `chore/leftovers-pr2-c` |
| D: docs and the README draft | Docs (#230.4 to #230.6, #230.8 to #230.14, #230.16, #301.16), R (#257.3, #148.12, the #107.8 masking sentence, the X4 twin-rows paragraph) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2-d-docs.md` | `chore/leftovers-pr2-d` |
| Finish | merge, the design-record line, the full checks, the final review | Task 1 below | `chore/leftovers-pr2` |

The worktrees sit under `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/chore/`. X4 and #301.4 sit in lane B, not with the owner's list for Opus, because they share `apps/server/src/domain/ib/pending-view.ts` and the Known limits of `docs/agentic_dev/strategies/ib/confirm-checked.md` with W6 and W1.

## Global Constraints

- Every rule of `AGENTS.md` holds: money in `@st/core/money` bigint myriadths, never floats; all user-facing copy through the en/ko catalogs; no source file over about 300 lines; `packages/*` never import `apps/*`; `fetch` injectable; stored timestamps UTC; commit style `feat|fix|docs|test|refactor|chore:`.
- A commit that changes behaviour or names a new, renamed or removed symbol or file updates its agent-doc topic file in the same commit, and `bun test scripts/agentic-docs.test.ts` passes after every commit (caps: topic 25600 bytes, index 8192 bytes, `AGENTS.md` 32768 bytes). A doc a change pushes over its cap is split in the same commit (call L-b). Near their caps: `docs/agentic_dev/strategies/ib/confirm-checked.md` (25,025), `docs/agentic_dev/shared/capture-and-bot.md` (24,026) and `docs/agentic_dev/shared/README.md` (8,178 of 8,192: a new shared topic file needs its row made room for in the same commit).
- No Chinese (Hanzi) or Russian (Cyrillic) character anywhere, comments included.
- New English strings follow their catalog's style; the builder writes a first Korean version, and every new or changed Korean string is listed in the lane's report for #295 (call L-c). W2 changes no Korean string.
- Catalog edits (`apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `packages/telegram/src/i18n-*.ts`) add a key next to its siblings, never at the end of the file, so the lanes' catalog hunks merge.
- Implementers write only inside their own worktree (not even `/tmp`), stage explicit paths (never `git add -A`), run no browser, and touch only `st_t_*`, `st_e2e_*` or their own scratch databases on `127.0.0.1:3307`; never the production or staging database, never the production bot.
- The owner's untracked `.env.staging` and `docker-compose.staging.yml` and the `prod_helpers/` files are left alone.
- No migration (a task that finds it needs one stops and reports).
- Nothing books, deletes or clears a fill without the owner's tick; no new Telegram question; a row the app cannot place is ticked by hand with a reason (call L-j).
- A refactor keeps the assertions of the tests that cover the moved code (only imports and set-up change), unless the lane plan says otherwise.
- A lane that needs a file another lane owns does not edit it: it reports. Shared only by section: the agent-doc topic files (each lane edits the sections of the code it changes; lane D the sentences its items name) and the two web catalogs.
- Each lane's last task runs `bun test`, `bun run typecheck`, the docs checker, the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) and the e2e smoke (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`, from the repo root).

## Review Focus

The cross-lane failure modes most likely to bite the owner; each lane plan pins its share with tests.

1. A screenshot read with no Telegram message id (a web upload, a row stored before W10) sends every reply and notice exactly as today; a read whose photo was deleted still gets its reply (`allow_sending_without_reply`) (lane A).
2. A row the app cannot place (a marked twin, a linked row whose fill is on another line or not in the day, a crossed MR correction) is shown hand-only with its reason and is never cleared, booked or ticked for the owner (lane B).
3. A second press that fails after a first one succeeded keeps the first press's days on screen with the failure under them; the dismiss clears both; focus never falls to the page body (lane B).
4. One VR run whose view fails to load shows its error and Retry while the other runs draw, and keeps its Rejected and Set aside lists (lane B).
5. An album of several image files sent as files gets one "send it as a photo" line, a second album its own line, and the remembered albums stay bounded (lane A).

---

### Task 1: Finish PR 2 (the controller)

**Files:**
- Modify: `docs/agentic_dev/shared/design-record.md` (the leftovers cleanup line gains the PR 2 plans)

- [ ] **Step 1: Merge the lanes.** On `chore/leftovers-pr2`, merge `chore/leftovers-pr2-a`, `-b`, `-c` and `-d` in that order (`git merge --no-ff`). Catalog and doc conflicts are merges of different keys or sections (expected: the "Known limits" of `docs/agentic_dev/strategies/ib/web-pending.md`, where lanes B and C edit neighbouring bullets: keep both edits); a conflict in code means a lane crossed its boundary: stop and look.
- [ ] **Step 2: README follow-through.** Lane D drafted the README from the plans; with the lanes merged, check its twin-rows paragraph against lane B's X4 as built, and grep `README.md` for what lanes B and C changed on screen (the refused days of the press, the Undo confirm of a `manual` settle, the hand-only reasons of W5 and W7, the "No close stored yet" head, the press result's dismiss, the VR Pending page's per-run error, the MR and VR run heads, "Open Pending", the Settings page). Fix what is now wrong in one commit, `docs: README draft follows the PR 2 screens`, part of the draft the owner reads.
- [ ] **Step 3: The design-record line.** In `docs/agentic_dev/shared/design-record.md`, the "Leftovers cleanup" line names this plan and its four lane plans after the PR 1 lane plans. Run `bun test scripts/agentic-docs.test.ts` (PASS). Commit `docs: design-record line names the leftovers PR 2 plans`.
- [ ] **Step 4: Run the full checks** from the worktree root: `bun install`, `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: all pass (the smoke may need one rerun for the known flake #258; record it).
- [ ] **Step 5: Final review.** A fresh reviewer on the most capable model reads the whole PR 2 diff against the design's PR 2 section, the threading (W10) and the hand-only rows (W7, X4) first. Fix what it finds in one fix wave and rerun Step 4.
- [ ] **Step 6: Hand over.** Tell the owner what PR 2 changes on screen and on Telegram, the checks run, the README draft to read before merge (call L-d), and every new or changed Korean string for #295. On his word: push, `gh pr create` (title `chore: leftovers cleanup PR 2, what the owner sees, docs and README draft`; the body names the built items and says "Part of" each issue: #301, #297, #291, #257, #254, #230, #197, #148, #107), squash-merge with `--delete-branch` (run from the main checkout; it removes this worktree), `git pull --ff-only` on `main`, and remove the four lane worktrees and branches.

## After PR 2

- Write the PR 3 plan against `main` (K, D4, U4, U8), in lanes by file, at most four at once.
- After PR 3 merged: the issue comments and closes and the #295 additions (call L-i).
