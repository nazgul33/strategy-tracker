# Split pause (piece 1a): the last hand, Tasks 14 and 15

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions and "Shared interfaces" are part of both tasks. Both start when Tasks 1 to 13 are merged into `feat/split-pause`; 15 follows 14. No file is frozen any more.

---

### Task 14: Wiring, deletions, second migration, tests across strategies

**Waits for:** 6 to 13. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/main.ts`, `apps/server/src/pipeline/wire.ts` if a job's deps change, `apps/server/src/http/app.ts`, `apps/server/src/wire/split-hold-actions.ts`, `apps/server/src/pipeline/split-hold-step.ts`, `apps/server/src/domain/run-split-types.ts`, `run-split-hold.ts` beside it, `apps/server/src/domain/ib/repo-types.ts`, `repo-types-plan.ts` and `runs.ts` beside it (`holdReason`), `apps/server/src/sim/ib-sim-parts.ts` (the same), `apps/server/src/domain/vr/repo-types.ts` and `apps/server/src/db/schema-vr.ts` (`vr-split-held`: a varchar, so the types only), `packages/telegram/src/split-holds.ts` and `packages/telegram/src/i18n-split-holds.ts` (the automatic line and the question without a ratio), and in `apps/server/src/db/`: `schema-ib.ts`, `repos-ib.ts`, `repos-ib-plan.ts`, `schema-run-splits.ts`, `repos-run-splits.ts`, `repos-split-events.ts`; `apps/server/db/migrations/` (generated); the fakes that carried what goes; the imports in `scripts/` that name something deleted: `scripts/e2e-split-holds.ts` (`makeAfterSplitAnswer`, now the hooks) and `scripts/e2e-split-holds-vr.ts` (`makeSplitHoldStart`, now `makeSplitPauseStart`), only so far that they compile
- Create: `apps/server/src/wire/split-hooks.ts` (what `main.ts` would need more than one line for)
- Delete: `apps/server/src/pipeline/split-hold-jobs.ts`, `apps/server/src/wire/split-hold-ask.ts`, `apps/server/src/domain/run-split-badge.ts`, and the tests of what they held (`split-hold-jobs.test.ts`, `split-hold-step.test.ts`, `split-hold-ask.test.ts`, `split-hold-auto-unbooked.test.ts`; move a case that still says something true to the file that now owns it; the rule about an unbooked fill goes to `split-events.test.ts` and calls `openSplitEvents`)
- Repair, in `apps/server/test/` unless a path is given:
  - `db-run-splits.test.ts` (the case of `asked` and `markAsked` goes), `run-split-fakes.ts`
  - `run-split-hold.test.ts` (`splitHoldOf`, `applyingSplits`, `loadSplitHold`: what `split-open.test.ts` says too goes, the rest moves there), `run-split-hold-unread.test.ts`, `run-split-answer.test.ts`, `run-split-takeback.test.ts`, `http-mr-split-replay.test.ts` (`loadSplitHold` becomes `openSplitFor`)
  - `split-hold-unread-telegram.test.ts` (the cases of `askSplitHold` go: `split-tell.test.ts` has them), `split-hold-actions.test.ts`, `split-notice.test.ts`, `http-run-splits.test.ts` and `live-lang-wire.test.ts` (`lateAfterSplitAnswer`, `makeSplitHoldStart`, `afterSplitAnswer`)
  - `db-vr.test.ts` (`vr-split-held`), `packages/telegram/test/split-holds.test.ts` (the two renderers that go here)
  - `holdReason`: the fixtures `ib-fakes.ts`, `ib-fakes-plan.ts`, `ib-corrections-fixture.ts`, `ib-owner-split-fixture.ts`, `ib-assumed-http-fixture.ts`, `ib-day-plan-repo-cases.ts`, `db-ib.test.ts`, `ib-sim-cycle.test.ts`, and the other tests that still name it. Some 40 do today and typecheck does not find all of them (an object compared with `toMatchObject`): `grep -rlw holdReason apps scripts`
- Test: `apps/server/test/split-pause-all.test.ts`, `split-pause-all-fixture.ts`, `split-pause-removed-all.test.ts`, `main-boot-order.test.ts`, `migration-sql.test.ts`, `db-fresh-migrations.test.ts`
- Docs, each that still names something deleted here (a dead symbol on a `Code:` line turns the docs checker red): in `shared/` `README.md` (`split-hold-jobs.ts`), `run-split-holds.md`, `run-split-holds-answer.md`, `run-split-holds-books.md`, `run-split-holds-jobs.md`, `run-split-holds-web.md`, `split-calendar.md`, `split-notice.md`, `splits.md`, `prices-and-closes.md`, `dashboard.md`, `jobs.md`, `split-pause.md`, `migrations.md`; in `strategies/ib/` `states.md`, `split-holds.md`, `telegram-days.md`, `api.md`, `writes.md`, `web.md` (`holdReason`) and `telegram.md` (`httpPriceEnv`); `strategies/mr/api.md`, `engine-morning.md` and `states.md` beside it; `strategies/vr/method.md`, `states.md` and `telegram.md` beside it; `testing/e2e-ib-mornings.md`, `e2e-mr-vr.md` beside it

**Interfaces:**
- Consumes: everything of Tasks 1 to 13.
- Produces:

```ts
// apps/server/src/wire/split-hooks.ts
/** look: lookForJumps for the ticker. sendToday: the dispatcher of pipeline/send-today.ts. */
export function splitHooksOf(deps: DayDeps): SplitHooks
/** The onRecorded chain, in this order: IB merge, makeSplitPauseStart, the notice, makeIbAfterSplit, makeWaitingAfterSplit. */
export function afterRecord(deps: () => DayDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
```

- [ ] **Step 1: Write the tests across strategies** in `split-pause-all.test.ts`. The fixture has an MR, a VR and an IB run on TQQQ, the real recorder, `afterRecord`, `runMorningPipeline`, `runIbMorning`, the hooks, the button handler, one clock and one list of sent texts:

```ts
it('the jump is found by the 04:30 pass: one finding, one message per run', ...)                     // 3 events, 3 messages; the 07:30 job and the passes to 15:00 add none but the three daily lines
it('no price before 07:30: found at 07:30, the same', ...)
it('the 07:30 job and the 07:30 pass at once: no second message, no second line, both end', ...)      // Promise.all
it('no hang: the next pass records the pending split he answered, IB and MR', ...)                    // row 18: both orders go out, the pass resolves
it('N7: a ticker with only an MR run, and one with only a VR run: the real look, one real message each', ...)
it('the trigger of the 07:30 job pressed twice: one line for each paused run', ...)
it('a VR run that answered a pending split gets its ladder once when the record comes', ...)             // through afterRecord; orders_wait is cleared; a second record of the same split sends none
it('N6: for each row 1 to 26, what the message asks for resumes the run', ...)                        // a table over the rows: read the buttons or the sentence, do it, expect 'active'; rows 1 to 16 also with fills on the split's day
it('N1: recorded, dropped, recorded again by the real recorder: paused until he answers', ...)
it('one pause of three fails: the other two are told, the third plans nothing and is paused by the next pass', ...)
it('a split recorded in the evening: paused at once, no orders, the daily line next morning', ...)
```

and in `split-pause-removed-all.test.ts` the paragraph "A removed split" of the design's "Testing", through the real route: X gets its new list and is not paused; Y, MR and VR are paused, told once, sent nothing; Resume on each; take-back on MR and VR, and refused; entered again with another ratio before and after; a split from before the migration (`ensureSplitPause` first); the MR run that had not answered gets `gone`.
- [ ] **Step 2: Run them.** Expected: FAIL (`splitHooksOf` is missing).
- [ ] **Step 3: Wire.** `main.ts`: `await ensureSplitPause(repos, todayEt(), new Date())` after `ensureSplitHoldFrom`, before the bot and the jobs, not in a `try`; `lateSplitHooks()` in place of `lateAfterSplitAnswer()`, ready once `dayDeps` exists, handed to `makeSplitHoldActions` and `createApp`. `main-boot-order.test.ts` pins that `ensureSplitPause` runs before `startJobs` and the bot. Keep `main.ts` under 300 lines.
- [ ] **Step 4: Delete** everything "What goes" gives to Task 14, one name after the other, `bun run typecheck` between. `SplitHoldActionDeps.afterSplitAnswer` and `HttpDeps.afterSplitAnswer` go with their fallbacks. Then search for what the deletions left without a caller, as the constraints ask, and delete it too; only the two renderers that the e2e scripts use wait for Task 15.
- [ ] **Step 5: Generate the second migration** and read it: it drops `ib_runs.hold_reason` and `run_split_asks` and nothing else. `db-split-events-migration.test.ts` gets one case more: a database at `0061` with an asked question and a held IB run goes through both migrations and `ensureSplitPause`; the MR run is paused once by the first `openSplitEvents`, the IB run keeps its hold, and "no split" resumes it; an MR or VR run with an unanswered split from before is paused once; an IB run with an old split is not.
- [ ] **Step 6: Run everything**, DB suite included. Update the topic files, **commit** `feat: wire the split pause and remove what it replaces`.

---

### Task 15: e2e stories, `AGENTS.md`, indexes, sweep

**Waits for:** 14. **Effort:** `#high`.

**Files:**
- Modify: `scripts/e2e.ts`, `scripts/e2e-split-holds.ts`, `e2e-split-holds-mr.ts`, `e2e-split-holds-vr.ts`, `e2e-split-holds-mr-ratio.ts`, `e2e-ib-split-morning.ts`, `e2e-ib-split-amend.ts`, `e2e-ib-splits.ts`, `e2e-ib-kit.ts`, `e2e-split-recorder.ts`, `e2e-split-calendar*.ts`, `e2e-price-bars-kit.ts`, `demo-seed-splits.ts` beside it where they name what changed; `packages/telegram/src/split-holds.ts`, `packages/telegram/src/i18n-split-holds.ts` and `packages/telegram/test/split-holds.test.ts`
- Create: `scripts/e2e-split-pause.ts`
- Modify: `AGENTS.md`, `docs/agentic_dev/shared/README.md`, `docs/agentic_dev/testing/README.md`, `docs/agentic_dev/strategies/ib/README.md` and the `README.md` of `mr/` and `vr/`, `docs/agentic_dev/testing/e2e-mr-vr.md`, `e2e-ib*.md` and `e2e-calendar-and-sim.md` beside it, `docs/agentic_dev/shared/design-record.md`

- [ ] **Step 1: Repair the stories.** Each keeps its tickers and days. What changes: a recorded split pauses the run, and the story presses Resume or answers before it expects orders. Run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` and go from the first red step to the last. `e2e-split-holds-mr.ts` and `e2e-split-holds-vr.ts` are the last users of `renderSplitHoldQuestion` and `renderSplitHoldDigestLine`: they read the texts of `split-pause.ts` from now on, and the two renderers go with `SplitHoldQuestionView`, their keys and the `split-hold-source-*` keys ("What goes").
- [ ] **Step 2: Write the new story** `e2e-split-pause.ts`, called by `scripts/e2e.ts` after the split hold stories: an MR, a VR and an IB run on a ticker of its own (`SPAL`), days in December 2027 that no other story uses. It asserts: the 04:30 IB list; a 2 for 1 split recorded at 10:45 through the real recorder; three runs paused, three messages; `PATCH active` of the MR run is 409 `split-unanswered`; the MR answer on Telegram, the VR answer on the web, the IB Resume by button; three lists, IB's with "They replace the list of"; the 11:00 pass sends nothing; the next 07:30 job sends no pause line; the log check of the IB day has no fault.
- [ ] **Step 3: Update `AGENTS.md`:** in the overview, "never in a second version" gets its exception, "but for a new list after a split that he has checked", and one sentence says that a split pauses every run on its ticker until the owner answers or resumes; in the shared table list `run_split_asks` becomes `run_split_events`, and `ib_reference_prices` is named as shared although it has the prefix. Stay under 32,768 bytes.
- [ ] **Step 4: Update the indexes** (the stories, the topic `split-pause.md`) and add the design, this plan's index file and its line to `docs/agentic_dev/shared/design-record.md`.
- [ ] **Step 5: Run the list "Before the pull request"** of the index file, fix what it finds, put its output in the report.
- [ ] **Step 6: Run** `bun test`, `bun run typecheck`, the DB suite and the e2e. Expected: all PASS. **Commit** `test: the split pause end to end, and its documentation`.
