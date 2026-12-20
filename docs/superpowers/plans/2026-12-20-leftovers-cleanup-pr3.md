# Leftovers cleanup PR 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build PR 3 of the leftovers design, the wide mechanical changes: typed Telegram keys (K), the VR single confirm and the two read-only pending lists removed (D4, U4), and the copied test helpers swept (U8), under the owner's seven rules.

**Architecture:** Four lanes, each in its own worktree from `chore/leftovers-pr3`, at most four at once (owner decision 6), merged back by the controller. Lanes A, B and C own disjoint source files. Lane D's sweep touches test files across the repo, so it leaves alone every file the plans of lanes A, B and C list under **Files**; those files take the shared helpers in Task 1 Step 2, after the merge. All four lanes are planned by Opus (the work is mechanical, not UX). Lanes A, B and C are planned first, and lane D after them, from their file lists.

**Tech Stack:** Bun + TypeScript monorepo; Hono server over MariaDB with Drizzle; React, Vite and Tailwind web app; grammY Telegram bot; bun:test with in-memory fakes and the DB-gated suites; the e2e smoke and demo scripts under `scripts/`.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (section "PR 3", with the calls L-h, L-l and L-m and the owner's decisions 4 and 5), every item's disposition in `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`. The earlier index plans of the wave: `docs/superpowers/plans/2026-12-20-leftovers-cleanup.md` (PR 1) and `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md` (PR 2).

## Parts

| Lane | Items | Plan | Branch and worktree |
| --- | --- | --- | --- |
| A: typed Telegram keys | K (#266.1, the dead `sell-capped`) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3-a-keys.md` | `chore/leftovers-pr3-a` |
| B: the VR single confirm and the VR list | D4 (#297.6; decision 5 for `GET /api/vr/runs/:id/pending`) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3-b-vr.md` | `chore/leftovers-pr3-b` |
| C: the IB tab's one request and the IB list | U4 (#297.18; decision 5 for `GET /api/ib/runs/:id/pending`) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3-c-ib.md` | `chore/leftovers-pr3-c` |
| D: the copied test helpers | U8 (decision 4) | `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3-d-helpers.md` | `chore/leftovers-pr3-d` |
| Finish | merge, the sweep of the lanes' own test files, the design-record line, the full checks, the final review | Task 1 below | `chore/leftovers-pr3` |

The worktrees sit under `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/chore/`.

### Who owns what

- **Lane A:**
  - the Telegram package (`packages/telegram/src/`, `packages/telegram/test/`);
  - every `t(` call site in `apps/server/src/` that passes a computed or plain-`string` key, with the tests that index `CATALOG` by a computed or removed key;
  - the section "The Telegram catalog and the digest language" of `docs/agentic_dev/shared/web-shell.md`.
- **Lane B, the VR side of the pending rows:**
  - `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/repo-types.ts`, `apps/server/src/db/repos-vr-pending.ts`, `apps/server/src/http/routes/vr-pending.ts`, `apps/server/test/vr-fakes.ts`;
  - the server tests that call the VR confirm or the VR list;
  - `apps/web/src/api.vr.ts`, with the web tests that stub its removed calls;
  - the VR scripts: `scripts/demo-pending-vr*.ts`, `scripts/e2e-vr-*.ts`, `scripts/e2e-confirm-checked-vr.ts`;
  - `docs/agentic_dev/strategies/vr/`.
- **Lane C, the IB side:**
  - `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/pending.ts`, the view's tags in `apps/server/src/domain/ib/pending-view.ts`, `apps/server/src/http/routes/ib-pending.ts`;
  - the IB server tests that read rows through the list;
  - `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/api.ib.ts`, the IB tags in `apps/web/src/components/pending/pendingViewTypes.ts`, with their web tests;
  - the IB scripts named in the spec (the e2e kit `scripts/e2e-ib-capture-kit.ts` and its users, `scripts/e2e-ib-fills-rows.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/demo-seed-verify.ts`, `scripts/demo-seed-capture.ts`, `scripts/demo-pending-ib-kit.ts`, `scripts/demo-pending-mask.test.ts`);
  - `docs/agentic_dev/strategies/ib/`.
- **Lane D:**
  - the new shared helpers in `apps/web/src/testing/` and in `apps/server/test/deferred.ts`;
  - every other web and server test file that copies a small helper;
  - the fixtures-and-fakes topic under `docs/agentic_dev/testing/`.
- **Files settled by the controller after the lane plans were drafted:**
  - `scripts/e2e-ib-capture-more.ts` is lane B's. It reads the VR list. Lane C keeps the kit's `pendingOf(k): Promise<any[]>` as it is, so the IB reads in that file need no edit.
  - `apps/server/src/domain/pending-view.ts` is lane C's, which adds two members to `ViewTag`.
  - `apps/web/src/components/pending/PendingRowActions.tsx` is lane C's (`editOff`, whose only user is IB).
  - `apps/web/src/testing/ib.ts` is lane C's, for its dead `/pending` stub.
  - The VR files that keep fields the list removal leaves unused are lane B's: `apps/server/src/domain/vr/pending-support.ts`, `apps/server/src/domain/vr/booking.ts`, `apps/web/src/api.vr.types.ts`, `apps/web/src/testing/vr.ts` and `apps/web/src/testing/vrPending.ts`.
  - Lane A types `OrderWire`'s `kind`, `type` and `remarks` as unions. New code in lane C's scripts that builds an `OrderWire` uses the union, and a typecheck failure there after the merge is fixed with a typed value, never a cast.
- **A file two lanes need** belongs to the first of them in the order A, B, C, D. The other lane reports it and does not edit it. Shared by section only: the agent-doc topic files (each lane edits the sections of the code it changes), `docs/agentic_dev/testing/` (lanes B and C the e2e stories they move, lane D the helpers) and the two web catalogs.

## Global Constraints

- **`AGENTS.md`:** every rule holds:
  - money in `@st/core/money` bigint myriadths, never floats;
  - all user-facing copy through the en/ko catalogs;
  - no source file over about 300 lines;
  - `packages/*` never import `apps/*`;
  - `fetch` injectable;
  - stored timestamps UTC;
  - commit style `feat|fix|docs|test|refactor|chore:`.
- **Docs in the same commit.**
  - A commit that changes behaviour, or names a new, renamed or removed symbol or file, updates its agent-doc topic file in the same commit.
  - `bun test scripts/agentic-docs.test.ts` passes after every commit. The caps are 25600 bytes for a topic, 8192 for an index and 32768 for `AGENTS.md`.
  - A doc that a change pushes over its cap is split in the same commit (call L-b).
  - A removed route or symbol an agent might search for goes into the topic's `## Removed or legacy` list.
- **No Chinese (Hanzi) or Russian (Cyrillic) character** anywhere, comments included.
- **No changed text** other than the ones the spec names. A catalog key that cluster K finds missing is added in English; its Korean goes to the lane's report for #295 (call L-h). Removed keys (`sell-capped`, `pendingView.ib.listFailed` if U4 removes its only reader) are removed from en and ko together.
- **Catalog edits** remove or add a key next to its siblings, never at the end of the file.
- **Where implementers work.** Implementers write only inside their own worktree (not even `/tmp`) and stage explicit paths (never `git add -A`). They run no browser. They touch only `st_t_*`, `st_e2e_*` or their own scratch databases on `127.0.0.1:3307`; never the production or staging database, never the production bot.
- **The owner's files.** The owner's untracked `.env.staging` and `docker-compose.staging.yml` and the `prod_helpers/` files are left alone.
- **No migration.** A task that finds it needs one stops and reports.
- **Nothing books, deletes or clears a fill without the owner's tick.** A script or test that booked through the removed VR confirm books through the press (`POST /api/vr/runs/:id/pending/confirm-checked`) or `writeDay`, never through a new shortcut.
- **Moving a check off a removed list (call L-l).** A check that read a row through a removed list moves to the view where the view shows that fact, or to the stored row (the repo) where it is stored. A computed fact that is neither shown nor stored had no user, and its check goes with it. The view gains no field only for a test; U4's tags (the matched order and the saved kind) are shown by the IB edit dialog.
- **No casts in K** (`as`, `as unknown as`, `!` on a key) except the one runtime guard `isMsgKey` where a code arrives as data. If typed keys run past about a day of work or need casts, lane A stops and reports, and the fallback is the source-scan test of call L-m.
- **Refactors keep their assertions.** A refactor keeps the assertions of the tests that cover the moved code; only imports, set-up and the read path change. A removed function's own tests go with it. A test that only used it to book or to read moves to the press, `writeDay`, the view or the repo, and keeps what it checks.
- **U8 changes no check.** No test changes what it checks: a helper variant that behaves differently stays as its own named helper.
- **Last task of each lane** runs, from the repo root:
  - `bun test`
  - `bun run typecheck`
  - the docs checker
  - the DB suite: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`
  - the e2e smoke: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`
  - every script the lane moved, run once, where it can run offline. The demo scripts need a `st_demo_*` database: create it, run, drop it.

## Review Focus

These are the cross-lane failure modes most likely to bite the owner. Each lane plan pins its share with tests.

1. **A Telegram code that arrives as data** (a stored notice's `n.code` in the digest, an IB word) and is not a catalog key still reads as today's fallback, never a crash or a blank line (lane A).
2. **The IB edit dialog's saved kind and matched order** still show for every row, now from the view's tags: a row on an assumed day, a row with no matched order, a row whose saved kind differs from its match, and a row shown under another day's group. When the view cannot be read, the tab shows its one error, with no second "list failed" path (lane C).
3. **The moved VR scripts and tests book what they booked before.** Every VR script and test that booked through the removed confirm ends with the same books through the press. The smoke's VR stories pass unchanged in what they assert (lane B).
4. **Copied `flush` helpers keep their own waits.** A web test whose copied `flush` waited differently (several macrotasks, an `act` wrapper, a timer) keeps that wait under its own named helper. No test passes only because its wait got shorter (lane D).
5. **A removed route answers 404.** No web client, script, demo or agent doc still names `POST /api/vr/runs/:id/pending/:pid/confirm`, `GET /api/vr/runs/:id/pending` or `GET /api/ib/runs/:id/pending`, except in a `## Removed or legacy` list (lanes B and C).

---

### Task 1: Finish PR 3 (the controller)

**Files:**
- Modify: `docs/agentic_dev/shared/design-record.md` (the "Leftovers cleanup" line gains the PR 3 plans)
- Modify: the test files of lanes A, B and C that still copy a helper (Step 2)

- [ ] **Step 1: Merge the lanes.** On `chore/leftovers-pr3`, merge `chore/leftovers-pr3-a`, `-b`, `-c` and `-d`, in that order (`git merge --no-ff`).
  - A conflict in a catalog or a doc is a merge of different keys or sections: keep both.
  - A conflict in a test file's imports is resolved by keeping both lanes' intent.
  - A conflict in source code means a lane crossed its files: stop and look.
  - After each merge, run `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 2: Sweep the lanes' own test files.** One subagent, reviewed. In the test files lane D left alone (lane D's report lists them), replace each copied helper with lane D's shared helper of the same behaviour. Same rule as lane D: no test changes what it checks. `bun test` stays at 0 fail. Commit `test: the lanes' test files take the shared helpers`.
- [ ] **Step 3: The design-record line.** In `docs/agentic_dev/shared/design-record.md`, the "Leftovers cleanup" line names this plan and its four lane plans after the PR 2 plans. Run `bun test scripts/agentic-docs.test.ts` (PASS). Commit `docs: design-record line names the leftovers PR 3 plans`.
- [ ] **Step 4: Run the full checks** from the worktree root: `bun install`, `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: all pass. The smoke may need one rerun for the known flake #258; record it.
- [ ] **Step 5: Final review.** A fresh reviewer on the most capable model reads the whole PR 3 diff against the design's PR 3 section. It looks first at the K casts and the `isMsgKey` fallback, at what the moved VR and IB tests still check (call L-l), and at the `flush` variants. The reviewer is given every lane's deferred minors and rulings. Fix what it finds in one fix wave, re-review it once, and rerun Step 4.
- [ ] **Step 6: Hand over.** Tell the owner:
  - what PR 3 changes: the IB tab makes one request, three routes are gone, Telegram keys are typed, the helpers are shared;
  - the checks run;
  - every new or changed Korean string for #295;
  - every ruling made, with what it costs if wrong.

  On his word:
  - push;
  - `gh pr create` with the title `chore: leftovers cleanup PR 3, typed Telegram keys, the read-only pending lists and the copied test helpers`; the body names the built items and says "Part of" each issue it touches (at least #266 and #297);
  - squash-merge with `--delete-branch`, run from the main checkout (it removes this worktree);
  - `git pull --ff-only` on `main`;
  - remove the four lane worktrees and branches.

## After PR 3

- **The issues (call L-i):**
  - comment on and close the sixteen issues against the decisions file (#301, #297, #292, #291, #266, #258, #257, #255, #254, #252, #230, #197, #192, #148, #136, #107), each as its "Close after the wave" line says;
  - #258's closing comment records the two flake candidates (call L-g);
  - add every new or changed Korean string of the three PRs to #295.
- **Temp files:** remove the wave's temporary files from `/private/var/folders/yq/gll5h8h137z_8nzs1tq3gr1r0000gn/T/opencode/`.
