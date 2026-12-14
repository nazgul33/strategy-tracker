# Confirm checked Implementation Plan (index)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One two-sided review of waiting screenshot rows against the fills booked for their day, the same in MR, VR and IB, with checkbox buttons and one "Confirm checked" press that writes day by day, all or nothing per day; then a local test server with demo data for the owner.

**Architecture:** A pure `pairGroup` in `packages/core` pairs a group's left (waiting rows) and right (booked fills) by side; each strategy builds its groups on the server (`GET .../pending/view`), hashes each group into a version, and runs the press (`POST .../pending/confirm-checked`) through one shared day loop (`apps/server/src/domain/pending-press.ts`) that rebuilds the day under the run lock, checks the version and the ticks, and writes the day in one transaction. The web renders lines with shared components and strategy adapters and keeps the ticks in pure functions (`pendingTicks.ts`, `pendingOutcome.ts`).

**Tech Stack:** Bun 1.4, TypeScript, Hono, Drizzle over MariaDB, React + Tailwind, happy-dom tests, sharp (demo images).

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (approved, final; read it with your wave file — decision numbers 1–13, D-sections and "Calls" are cited by number).

## Wave files

| Wave | File | Tasks |
| --- | --- | --- |
| 1 Shared core | [2026-12-14-confirm-checked-1-core.md](2026-12-14-confirm-checked-1-core.md) | C1 pairing · C2 server view and press core · C3 web pure ticks and outcomes, all catalog keys · C4 web lines, groups, toolbar · C5 web shell, footer, confirm step, result |
| 2 VR | [2026-12-14-confirm-checked-2-vr.md](2026-12-14-confirm-checked-2-vr.md) | V1 view · V2 press · V3 web · V4 removals, docs, e2e moves · V5 demo kit, vision fake, serve script, VR stories |
| 3 IB | [2026-12-14-confirm-checked-3-ib.md](2026-12-14-confirm-checked-3-ib.md) | I1 view · I2 `settleByHandLocked` · I3 press: screenshot days and asks · I4 press: assumed days, route, resend · I5 web · I6 removals, docs, e2e moves · I7 IB stories |
| 4 MR | [2026-12-14-confirm-checked-4-mr.md](2026-12-14-confirm-checked-4-mr.md) | M1 `inTransaction` and its DB proof · M2 edit route · M3 Unlocked splits and replace in place · M4 view · M5 press · M6 web · M7 MR stories |
| 5 Finish | [2026-12-14-confirm-checked-5-finish.md](2026-12-14-confirm-checked-5-finish.md) | F1 e2e story · F2 demo uploads, AGENTS.md, testing docs · F3 narrow and accessibility pass · F4 docs sweep and design record · F5 the owner's test server and walkthrough |

29 tasks. The final task writes `docs/superpowers/plans/2026-12-14-confirm-checked-walkthrough.md`.

## Global Constraints

- English only in code, comments and docs; Korean only in `apps/web/src/i18n/ko.json`; no Hanzi or Cyrillic anywhere. Every user-facing string in both `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json` (`apps/web/src/catalog.test.ts` keeps them equal). New keys live under `pendingView.` (spec D35).
- Money: prices bigint myriadths (`@st/core/money`), fees integer cents, never floats; an MR price passed to a rebook is `formatUsd(...)` (four myriadth digits kept), never the fill route's `priceCents`.
- No source file over about 300 lines; split by responsibility. `packages/*` never import `apps/*`.
- No migration: no schema change in this feature (spec Non-goals). If a task seems to need one, stop and ask.
- Every write of a run takes `withRunLock` (not re-entrant): code under a held lock calls the `...Unlocked`/`...Locked` variants only. IB writes go through `beginWrite`, `landing`, `checkWrite`, `guardWrite`, `endWrite`.
- A press day is one hold of the run lock and one database transaction; nothing of a refused or stale day is written (spec Anti-goals, D22).
- No booked fill is deleted without a tick on its own box; a button tick is visible before Confirm (spec Anti-goals).
- Telegram: no new button, no new text (spec Non-goals). Intake matchers (`matchCapturedFills`, `matchVrCapture`, IB's) do not change.
- Agent docs: a behaviour change updates its topic file under `docs/agentic_dev/` in the same commit; a symbol named in a `Code:` line moves with the code; index `README.md` at most 8192 bytes (`docs/agentic_dev/shared/README.md` is at 8145 bytes now: adding a row means tightening other rows' "Covers" cells), topic file at most 25600 bytes. `bun test scripts/agentic-docs.test.ts` passes on every commit.
- `fetch` injectable in tests; demo and e2e databases are scratch databases only (`st_demo_*`, `st_e2e_*`, `st_t_*`).
- The demo server: no `.env` and no production setting is read or written. Scripts run with `bun --no-env-file` and spawn the server with `--no-env-file` and an explicit env (the main checkout's `.env` points at `.env.test`, which holds a Telegram token). No `git push`, no `gh pr create` anywhere in this plan.
- Commit style `feat|fix|docs|test|refactor|chore:`; each task ends with one commit unless it says otherwise.

## Review Focus

1. **The demo server picks up a Telegram token or vision key from a `.env` or the shell.** Expected: it starts with only `DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`, `PORT`, `PATH`, `HOME`, under `--no-env-file`, and the vision URL comes from the demo database's `visionBaseUrl` setting. Test: `scripts/demo-pending-serve.test.ts` `serveEnv carries only the six keys and no TELEGRAM_ or VISION_ key` and `the server is spawned with --no-env-file` (Task V5).
2. **A booked fill edited or deleted elsewhere (Fills tab, another browser tab, Telegram) between the read and the press.** Expected: the day is `stale`, nothing of it is written, its ticks stay for a re-read. Tests: `vr-confirm-checked.test.ts` `a fill deleted between the read and the press makes the day stale` (V2), `ib-confirm-checked.test.ts` `another write between the read and the press makes the day stale and stops the later days` (I3), `mr-confirm-checked.test.ts` `a row edited between the read and the press makes the day stale` (M5).
3. **An undated row whose screenshot's dated rows span two days.** Expected: it stays on its stored day (D6 "otherwise"), hand only, with no "put on" note. Tests: `pending-view.test.ts` `undatedDayOf answers null when the dated rows of the screenshot carry two days` (C2), `vr-pending-view.test.ts` `an undated row of a screenshot whose dated rows span two days stays on its stored day` (V1).
4. **A buy and a sell of the same day in one press** (the sell needs the buy's shares or bucket). Expected: the buy is written first and the sell holds. Tests: `vr-confirm-checked.test.ts` `a buy group and a sell group of one day: the buy is written first and the sell's shares hold` (V2), `mr-confirm-checked.test.ts` `a same-day buy and sell: the buy books first and the sell finds its bucket` (M5).
5. **A Pending page with several runs where one run's press is refused as a whole** (a run closed in another tab: 409 `run-closed`). Expected: that run's head shows the refusal, the other runs are still pressed in run order. Tests: `PendingReview.test.tsx` `a 409 of one run is shown on its head and the next run is still pressed` (C5), `MrReview.test.tsx` `a closed run's 409 does not stop the next run's press` (M6).

## Order, dependencies and parallel work

Waves run in order; each wave ends with the full gate below and a whole-wave review before the next starts. Inside a wave:

| Wave | May run in parallel worktrees | Must be sequential, and why |
| --- | --- | --- |
| 1 | C1 ∥ C3 | C2 after C1 (it calls `pairGroup`). C4 after C3 (fixtures and catalog keys). C5 after C4 (shell composes Group, Line, Toolbar). C2 ∥ C4 is allowed. |
| 2 | V2 ∥ V3 (after V1); V5 ∥ V3 (after V2) | V1 first (V2, V3 consume its groups). V4 after V2 and V3 (removes what they replace). |
| 3 | I1 ∥ I2; I5 ∥ I3/I4 (after I1); I7 ∥ I6 (after I4) | I3 after I1 and I2; I4 after I3 (same files: `apps/server/src/domain/ib/confirm-checked.ts`); I6 after I4 and I5. |
| 4 | M2 ∥ M3 (after M1); M4 ∥ M3 (after M2); M6 ∥ M5 (after M4) | M1 first (spec: the DB proof opens the MR wave). M5 after M3 and M4. M7 after M5. |
| 5 | F1 ∥ F2 ∥ F3 | F4 after F1–F3 (it sweeps docs); F5 last, alone. |

Hard rules for parallel work:
- Only one task at a time edits `apps/web/src/i18n/en.json` / `apps/web/src/i18n/ko.json` (C3, C4, C5, V3, I5, M6, F3 do): never run two of these at once.
- Only one task at a time edits `apps/web/src/components/pending/*` (C4, C5, F3; V3, I5, M6 only through their adapters — if one must change a shared component, it runs alone).
- Only one task at a time edits `docs/agentic_dev/shared/README.md` (C2, C5, F4).
- `scripts/demo-pending*.ts` are edited by V5, I7, M7, F2 one at a time.

## Commands

Per task, as each task lists: `bun test <files>`; `bun run typecheck` where types change; `bun test scripts/agentic-docs.test.ts` where docs change; DB files with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test <db files>`.

Wave gate (all must pass before the wave review):

```bash
bun test
bun run typecheck
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts
```

The test database container: `docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11` (start it if it is not running; never point a test at any other database).

## Plan calls (pinned here where the spec leaves a reading open)

- **P1. An undated MR row.** MR waiting rows store no `date_read` (no schema change allowed). An MR row is undated when its read has no date (`capture_reads.filled_on` null) and its stored `filledOn` is still the intake day (the New York date of the row's `createdAt`); an edit (D-MR4) to another date makes it dated. MR's `missing` (D5) covers ticker, side, shares and price only; the date follows D6.
- **P2. A bucket pick sent with an MR replace or apply key** (D19) can only be judged against the rebuilt lines, so it is a refusal of that day named on the left key with code `invalid-body`, not a 422 of the request.
- **P3. IB assumed orders** go only through `settle.filled` (book indexes); an `A<i>` key in `take` is 422 `invalid-body`. A refused-key entry may carry `on` (the earlier day of `ib-settle-oldest-first`) and `closedOn` (`ib-run-closed-after`), as `IbRefusedRow` carries `closedOn` today.
- **P4. An IB press that stops on an ask** marks the asking day and every later day `not-run`; the web reads the view again, asks, and presses again with `accept` naming that day and the ticks carried over (D14).
- **P5. The demo days** are counted back from the IB order day of the instant (`orderDay` in `apps/server/src/domain/ib/order-day.ts`), so the seed builds at any hour; the serve script prints until when the data stay right (that order day's 16:00 New York).
- **P6. Demo upload files reach a browser on another machine** through the served web build: the serve script copies them into `apps/web/dist/demo-uploads/` (git-ignored) and prints their URLs.

## Spec contradiction found

- **D-MR2 step 4 against D23 and call 9.** D-MR2 step 4 says a cleared MR `same` row's identity "is written onto fills that have none (D23)"; D23 and call 9 say MR copies nothing onto the fill of a cleared row. The plan follows D23 and call 9 (D23 owns the rule and gives MR-specific reasons: `flippedOrderOf`). Task M5 pins it with `same cleared: confirmed with its decision, the fill unchanged`. If the owner meant the copy for MR, only M5's step 4 and that test change.

## Decision coverage matrix

One row per owner decision (1–13), per call (1–10) and per known limit (KL1–KL3). "Story" names the demo story (wave 5's walkthrough lists where to click). Test file paths are under `apps/server/test/` unless they start with `packages/`, `apps/web/` or `scripts/`.

| Row | What | Tests (file: test names) | Task | Story |
| --- | --- | --- | --- | --- |
| Dec 1 | One view in all three; groups by day and side (MR by run first); only groups with a waiting row, plus IB assumed days; web Confirm all gone | `vr-pending-view.test.ts`: groups by day and side, oldest first, buys before sells; a (day, side) with no waiting row has no group · `mr-pending-view.test.ts`: groups by run, then day and side; a run with only an open correction appears · `ib-pending-view.test.ts`: one group per day; an assumed day with no rows is a group; a settled day is not · `apps/web/src/components/pending/PendingReview.test.tsx`: one section per group under a head per run · `VrReview.test.tsx` / `IbReview.test.tsx`: no Confirm all and no per-row Confirm | V1, M4, I1, C5, V3, I5 | VR DEMOV+DEMOW; MR DEMOM+DEMON |
| Dec 2 | Two sides; the right side is that day and side only; price order; middle column; "books it twice" | `vr-pending-view.test.ts`: the right side holds every fill of the run on the day and side, typed or from a screenshot, and no other · `packages/core/test/pending-pairing.test.ts`: buys high to low, sells low to high · `apps/web/src/components/pending/pendingOutcome.test.ts`: every cell of the outcome table · `PendingReviewLine.test.tsx`: ticking only the left of an update says books it twice in amber | V1, C1, C3, C4 | VR rung 22 |
| Dec 3 | Pairing: same side only; identical, same order, nearest; no crossing; no distance limit | `pending-pairing.test.ts`: the owner's example with order prices; the owner's example without order prices; the nearest pair crosses and the row stays new with its why note; identical before same order before nearest; a nearer price loses to a same-order pair; no distance limit · `ib-pending-view.test.ts`: a buy row never pairs with a sell fill | C1, I1 | VR booked-only 19.65; IB DEMOK screenshot day |
| Dec 4 | Kinds `same`, `update`, `differs`, `new`, `booked only` | `pending-pairing.test.ts`: the owner's example (all five kinds) · `vr-pending-view.test.ts`: a row equal to a typed fill with no order price is same, both boxes greyed; a row that updates a fill pairs by the ruling-14 link | C1, V1 | VR buy day head counts |
| Dec 5 | Buttons and counts; mixed; Match screenshots; Clear; opens with New and Updates; hand-only boxes left out | `pendingTicks.test.ts`: opens with New and Updates on; each toggle is on, off and mixed with its count; Match screenshots turns all four on and leaves hand-only boxes; Clear unticks every box, hand ticks included; greyed and hand-only boxes are never ticked by a button nor counted · `mr-pending-view.test.ts`: a booked-only fill that is not the newest of its bucket is greyed not-last with its bucket · `PendingReviewA11y.test.tsx`: toggles carry aria-pressed true, false, mixed | C3, M4, C4 | VR near-day row; MR bucket 3 |
| Dec 6 | Plan tags are notes; no button reads them | `ib-pending-view.test.ts`: labels become tags (as expected, differs with the plan's shares, not expected) and books-as · `pendingTicks.test.ts`: tags do not change a line's category · `mr-pending-view.test.ts`: matches-the-order and merge-hint are tags | I1, C3, M4 | IB DEMOK |
| Dec 7 | IB assumed days: one box per order; ticked book at the assumed fill, unticked not filled; settles whole; cycle-end prompt, flags, oldest first; screenshot days list assumed orders greyed | `ib-pending-view.test.ts`: an assumed day lists every order of its book with badge assumed and the close's note; a flagged day shows its flag, its boxes hand only; a day with screenshot rows lists its assumed orders under replaced · `ib-confirm-checked-assumed.test.ts`: an assumed day settles with the ticked orders at their assumed fill; oldest first refuses a later day with on = the earlier day; the cycle-end prompt on an assumed day's settle · `IbReview.test.tsx`: Edit and book stays a link on an assumed group | I1, I4, I5 | IB DEMOK assumed days, flagged day |
| Dec 8 | MR: bucket picker per left row; a correction is an update line, both ticks apply it; Corrections list absorbed | `mr-pending-view.test.ts`: an open correction is an update line linking its fill · `mr-confirm-checked.test.ts`: a correction applied rebooks the fill and writes confirmed for each citing read · `MrReview.test.tsx`: each left row has its bucket picker; a correction line's boxes are linked; no Corrections list | M4, M5, M6 | MR DEMOM corrections |
| Dec 9 | IB deletes run a hand delete's checks and asks | `ib-confirm-checked.test.ts`: the cycle-end ask; the early-loss ask; rebookLater on a day whose whole write is one delete · `IbReview.test.tsx`: the cycle-end, early-loss and rebook asks press again with accept | I3, I5 | IB DEMOL asks |
| Dec 10 | Confirm checked (n); one confirm step; day by day oldest first; all or nothing; refused day names its line and keeps its ticks; IB stops later days; unticked stay; same rows cleared | `pending-press.test.ts`: days run oldest first; a refused day names its line and holds the others; with stopAfterFailure later days are not-run · `vr-confirm-checked.test.ts`: a refused day, then a later day done; unticked rows stay waiting; a stale version writes nothing · `PendingReview.test.tsx`: a refused day keeps its ticks and shows its reason; a stale day is read again · `ConfirmCheckedDialog.test.tsx`: lists per group what it books, deletes, replaces, applies, settles, clears | C2, V2, C5 | VR buy day (owner presses) |
| Dec 11 | The owner's test environment before the PR | `scripts/demo-pending-vision.test.ts`: answers a story image by its hash; answers a sample with dates moved and ticker set; answers no fills for an unknown image · `scripts/demo-pending-serve.test.ts`: serveEnv carries only the six keys; spawned with --no-env-file; a database name outside st_demo_ is refused | V5, F2, F5 | all; the walkthrough |
| Dec 12 | IB "Nothing filled": exclusive; New ticks it on an unflagged day whose close says none filled; neither stays assumed; body `settle: { filled: [] }` | `pendingTicks.test.ts`: Nothing filled is exclusive with the order boxes; New ticks Nothing filled only on an unflagged day whose close says nothing filled; pressBodies sends settle filled [] and leaves out a day with neither · `ib-confirm-checked-assumed.test.ts`: Nothing filled settles the day with no fills | C3, I4 | IB DEMOK nothing-filled day |
| Dec 13 | MR Edit: dialog with screenshot and Save; pairs again after Save; no inline fields, no auto-fee prompt; empty fee is automatic | `mr-pending-edit.test.ts`: stores side, shares, price, fee and date; an absent, null or empty fee is stored null; a confirm after an edit books the stored values · `MrReview.test.tsx`: Edit opens the dialog with the screenshot beside the fields; Save PUTs and the view is read again; no inline value fields and no auto fee prompt | M2, M6 | MR row with a field not read |
| Call 1 | "Filled as assumed" stays above the IB view | `IbReview.test.tsx`: Filled as assumed stays above the view and settles through the newest unflagged day | I5 | IB DEMOK |
| Call 2 | `rebookLater` only on a single-delete day | `ib-confirm-checked.test.ts`: rebookLater on a day whose whole write is one delete; a day that also books, refused ib-fill-after-cycle-end, is a plain refusal named on its line with no ask | I3 | IB DEMOL |
| Call 3 | A cleared `same` row flips `confirmed` with a `confirmed` decision | `vr-confirm-checked.test.ts`, `ib-confirm-checked.test.ts`, `mr-confirm-checked.test.ts`: a same row is cleared with a confirmed decision of its own values | V2, I3, M5 | VR rungs 3–5; MR typed fill |
| Call 4 | Undated rows on their screenshot's day, hand only; booked on the group's day | `pending-view.test.ts`: undatedDayOf puts an undated row on the one day of its screenshot's dated rows · `vr-pending-view.test.ts`: an undated row sits on its screenshot's day, hand only · `vr-confirm-checked.test.ts`: a ticked undated row is booked on the group's day; date_read stays false · `mr-confirm-checked.test.ts`: an undated row ticked is booked on the group's day | C2, V1, V2, M5 | VR undated row |
| Call 5 | VR and IB single-confirm routes stay | `http-vr-confirm-checked.test.ts`: the single confirm route still answers 201 · `http-ib-confirm-checked.test.ts`: the single confirm route still answers 201 | V2, I4 | — |
| Call 6 | MR correction on a not-newest fill applies; delete only greyed `not-last` | `mr-pending-view.test.ts`: a correction on a fill that is not the newest of its bucket has its right box notAlone not-last · `mr-confirm-checked.test.ts`: a correction on a fill that is not the newest of its bucket is applied; not-last refuses a delete only while a replace or a correction on that fill still works | M4, M5 | MR DEMOM second correction |
| Call 7 | MR replace in place keeps id and bucket; four-decimal price exact | `mr-replace.test.ts`: replaceInPlace keeps the fill's id, bucket and date and writes the row's identity; a price of 12.3456 is kept exact · `mr-confirm-checked.test.ts`: a replace in place keeps the fill's id and bucket | M3, M5 | MR DEMOM replaced line |
| Call 8 | MR version hashes pairing and figures only | `pending-view.test.ts`: an MR group's version ignores bucket choices, needsBucket and matches-the-order · `mr-confirm-checked.test.ts`: an earlier day's booking that changes a later day's bucket choices does not make the later day stale | C2, M5 | MR DEMON two days |
| Call 9 | VR copies a cleared row's identity onto a fill with none; MR and IB copy nothing | `vr-confirm-checked.test.ts`: a same row's typed fill with no identity gets the row's identity; a fill that has one gets nothing · `ib-confirm-checked.test.ts`: a cleared same row leaves its fill unchanged · `mr-confirm-checked.test.ts`: same cleared with its fill unchanged · `scripts/e2e-confirm-checked.ts`: the next screenshot of the VR day leaves no waiting or marked row for the cleared rungs | V2, I3, M5, F1 | VR rungs 3–5 then the browser upload |
| Call 10 | Identical needs the same fee when the row read one | `pending-pairing.test.ts`: a read fee that differs makes the 29.90 line update on the same order and differs at 0.00 apart without one; a row with no fee is identical whatever the fill's fee | C1 | VR rung 25 |
| KL1 | An MR sell whose bucket only an earlier buy of the same press creates takes two presses | `mr-confirm-checked.test.ts`: a sell on a later day whose bucket only an earlier buy of the same press creates is refused choose-bucket; a second press books it · `MrReview.test.tsx`: the picker offers only the buckets of the read | M5, M6 | MR DEMON |
| KL2 | `rebookLater` not offered on a day that also books or deletes | `ib-confirm-checked.test.ts`: a day that also books, refused ib-fill-after-cycle-end, is a plain refusal named on its line with no ask | I3 | — |
| KL3 | A replace keeps the fill's bucket | `mr-confirm-checked.test.ts`: a bucket pick sent with a replace's left key is refused invalid-body on that line · `MrReview.test.tsx`: a replace fixes the picker to "Bucket N, as booked" | M5, M6 | MR DEMOM replaced line |

26 rows, every one with at least one automated test.

Owner's edge cases, where they are pinned: the owner's example with and without order prices (Dec 3, C1); crossing (Dec 3, C1); a 30-rung VR day over three screenshots (`vr-confirm-checked.test.ts` `a 30-rung buy day read over three screenshots books every rung and loses no fill`, V2; `scripts/e2e-confirm-checked.ts`, F1); a stale page and a refused day keeping its ticks (Dec 10); IB oldest first and "Nothing filled" (Dec 7, Dec 12); the IB cycle-end and early-loss asks (Dec 9); MR `not-last` on delete only while a replace or correction works (Call 6); a four-decimal price (Call 7); the fee rule for `same` (Call 10); undated rows on their screenshot's day (Call 4).

## Self-review notes

- Spec coverage: D1–D46 and decisions 1–13 each map to a task (D27/D31 removals: V3, V4, I5, I6, M6; D38–D40 docs: in the task of their behaviour, swept in F4; D36–D37: V5, I7, M7, F2, F5).
- Every type named in a later task is produced in an earlier task's Interfaces block (core: C1, C2, C3, C4, C5; strategy deps: V1, I1, I2, M1, M3, M4).
- File-size pressure already known: `apps/server/src/db/repos-vr.ts` (272 lines) and `apps/server/test/vr-fakes.ts` (307 lines) are split in V2; `docs/agentic_dev/shared/README.md` (8145 of 8192 bytes) is tightened in C2 and C5.
