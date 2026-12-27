# Test Suite Trim Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close four gaps in the tests, then delete the tests an audit of all 13,046 found Unnecessary or Obsolete, and remove two tools the owner no longer uses.

**Architecture:** The gap tests come first. A syntax-tree script deletes the marked tests, then one agent per area finishes what the script could not and checks that every deleted duplicate is still covered. The tools, the migration rule and the agent docs follow.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, React.

**Spec:** the owner's rulings of 2026-12-27, listed here. (1) Production has run every migration up to 0055. (2) The `AGENTS.md` rule that a hand-edited migration needs a pin may change: a pin stays until its migration has run in production. (3) Nothing outside this repository calls the old addresses (`/api/runs`, `/api/pending`, `/api/corrections`, `/api/sim`). (4) The database tests always run before a release. (5) The staging split rehearsal and the pending demo are no longer used and go, with their tests.

## Global Constraints

- `AGENTS.md` holds: English only (Korean only in `ko` catalog strings and the tests of them), no source file over about 300 lines, `packages/*` never import `apps/*`, commit style `test:`, `chore:`, `docs:`.
- No behaviour of the app changes. The only product code that may go is code whose one caller was a deleted test or a removed tool.
- Only tests of class 5 and 6 are deleted. Tests of class 1 to 4 stay, whatever they look like; merging them is later work.
- A deleted test whose assertion no remaining test makes is not lost: the assertion moves into a remaining test, or the test comes back.
- `docs/superpowers/specs`, `plans` and `followups` of earlier work are history and are not edited.
- `bun run typecheck`, `bun test` and the DB suite pass at the end of every task.

## Review Focus

- A duplicate was deleted and the test it named does not assert the same thing.
- A pin of a migration after 0055 was deleted although production may not have run it.
- Removing the fake market changes how the server requests Yahoo or Nasdaq prices when `MARKET_FAKE_URL` is unset.
- Staging itself (`docker-compose.staging.yml`, `prod_helpers/run_staging_container.sh`) is not the rehearsal and stays.

---

### Task 1: Tests for the four gaps

**Files:** `packages/telegram/test/bot.test.ts` (or a new `bot-gate.test.ts`), `packages/calendar/test/calendar.test.ts`, `packages/brokers/test/meritz-no-post.test.ts`, `apps/web/src/pages/MrRuns.test.tsx` and `apps/web/src/pages/MrRunsBulkClose.test.tsx`.

- [ ] Telegram: `/start`, `/status`, `/orders` and `/help` from a chat that is not allowed call no handler, never ask `blocked`, and send nothing. One table test. Proof: removing `!gate(chatId) ||` from any one of the four commands in `packages/telegram/src/bot.ts` fails it.
- [ ] Calendar: `calendarCrossCheck` answers `{ agree: false, remoteOpen: false }` when the outside calendar says closed on a day our table calls open, and `{ agree: false, remoteOpen: true }` the other way round, for both reply shapes (`tradingDay`, `is_trading_day`). Proof: `agree: ... || !remoteOpen` fails it.
- [ ] Broker: the adapter's behaviour, not its text. Drive every read the Meritz adapter offers, with a recording `fetch`, and assert that each request is a GET but the token request, which is a POST to the token address only. Keep a source check beside it that covers every file under `packages/brokers/src` and `apps/server/src` broker folders, any quoting, and POST, PUT, PATCH and DELETE. Proof: a PUT added to the client, and a `method` built from a variable in a read, each fail one of them.
- [ ] Web: on the mean-reversion runs page, selecting some of several runs and pressing Pause, Resume or Close (then Confirm) posts exactly those ids and that status, and Close posts nothing before Confirm. Proof: sending every run's id, or another status, fails it.
- [ ] Each proof is run: break the code, see the test fail, restore the code. Commit `test: ...`.

### Task 2: Delete the marked tests

The audit's classes are in the plan workspace: `final.json` (`[batch, file, id, line, name, class, reason]`), and the auditors' notes in `notes/`.

- [ ] The controller runs the script. It deletes each test whose every run is class 5 or 6, then empty `describe` blocks, empty files, and imports and helpers that became unused. It writes what it could not decide to `leftovers.json`.
- [ ] Per area, one agent finishes the leftovers, checks each deleted `dup` against the test it names, makes the moves the notes ask for, and deletes product code that only deleted tests called.
- [ ] `apps/server/test/repo-surface-types.test.ts`: its type assertions move to a file that is no test and that `tsc -b` checks.
- [ ] `apps/server/test/http-mr-addresses.test.ts`: ids 63 and 64 stay.
- [ ] Pins of migrations after 0055 stay unless another remaining test runs that migration's hand-edited statement or the migration has no hand edit.

### Task 3: Remove the staging rehearsal and the pending demo

- [ ] Delete `scripts/staging-*`, `scripts/demo-pending*`, `staging-rehearsal.compose.yml`, `apps/server/src/wire/market-fake.ts` and its test, the `MARKET_FAKE_URL` variable and its wiring, the `.gitignore` line, the README section "Rehearsing a split in staging" and its table row, and the agent docs `staging-rehearsal.md` and `demo-pending.md` with every link to them.
- [ ] Code that other scripts or tests share with them (`scripts/demo-seed*`, the vision sample checks) stays and still works.
- [ ] Test that with the variable gone, the server requests go out unchanged: `bun test` and `bun scripts/e2e.ts` pass.

### Task 4: The migration rule and the agent docs

- [ ] `AGENTS.md`, Commands, migrations step 4: a hand-edited statement is pinned until production has run the migration; the pin is then deleted. The same in the migration docs. No other rule changes.
- [ ] Every `Tests:` line, topic and list under `docs/agentic_dev` that names a deleted file or symbol is corrected. The test matrix and repo map in `AGENTS.md` match what is left.
- [ ] `bun test scripts/agentic-docs.test.ts` passes.

### Task 5: Proof

- [ ] Coverage before and after, and the 66 planted bugs of the audit run again on the final suite: no bug the full suite caught is missed.
- [ ] `bun run typecheck`, `bun test`, the DB suite and `bun scripts/e2e.ts` pass.
