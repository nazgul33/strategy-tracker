# Split pause (piece 1a): hand E, Task 13

Read `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause.md` first: its constraints, test conventions, "Shared interfaces" and "The wire" are part of this task.

---

### Task 13: Web and Dashboard

**Waits for:** 4, 5. Runs beside 6 to 10. It builds against "The wire" with fixtures; the routes themselves come from Tasks 7 to 12. **Effort:** `#high`.

**Files:**
- Modify: `apps/server/src/domain/dashboard.ts`
- Modify in `apps/web/src/`: `api.ib.types.ts`, `api.ib.log.types.ts`, `api.run.types.ts`, `api.vr.types.ts`, `api.runsplits.types.ts`, `api.dashboard.ts`, `api.call.ts`, the client files that send the status, the split answers and the IB corrections, `errortext.ts`, `components/SplitHoldBanner.tsx`, `components/SplitFiguresForm.tsx`, `components/SplitRatioFields.tsx`, `components/RunStatusCell.tsx`, `components/ib/IbHoldBanner.tsx`, `components/ib/IbExpectedSplitBanner.tsx`, `components/ib/IbCorrectionsPanel.tsx`, the component of an opened IB cycle day, `pages/MrRun.tsx`, `pages/VrRun.tsx`, `pages/IbRun.tsx`, `pages/MrRunsTable.tsx`, `pages/VrRuns.tsx`, `pages/IbRuns.tsx`, `pages/Dashboard.tsx`, `testing/ib.ts`, `testing/splitHoldBanner.ts`, `i18n/en.json`, `i18n/ko.json`
- Create in `apps/web/src/`: `api.splitpause.types.ts`, `components/SplitPauseLine.tsx`, `components/TodayAnswerNote.tsx`, `testing/splitPause.ts`
- Repair, in `apps/web/src/`: `pages/IbRunActions.test.tsx` (the code `ib-split-hold`), `pages/IbRuns.test.tsx`, `components/ib/IbHoldBanner.test.tsx`, `components/ib/IbHoldBannerTrigger.test.tsx`, `components/ib/IbBannersBusy.test.tsx`, `components/ib/IbBannersCycleEnd.test.tsx`, `components/ib/IbManualDialogRatio.test.tsx` (`holdReason`), `pages/Dashboard.test.tsx`
- Test: beside each file; `apps/server/test/dashboard-split-hold.test.ts`, `dashboard-ib.test.ts`
- Docs: `docs/agentic_dev/shared/dashboard.md`, `run-split-holds-web.md` beside it, and the `web*.md` files of `docs/agentic_dev/strategies/mr/`, `vr/` and `ib/` that name what changes

**Interfaces:**
- Consumes: `openSplitDto`, `liveRuns` (server, for the Dashboard); "The wire".
- Produces: `OpenSplitDto`, `TodayAnswerDto` in `api.splitpause.types.ts` (bigints as strings); `SplitPauseLine({ split, pauseCause })`, the one text "Paused: split 2 for 1, not answered" for lists, run pages and Dashboard; `TodayAnswerNote({ answer, ticker })`, the one reply after an answer or a Resume.

**Texts** (`splitPause.*`, both languages). `line.*`: as `splitPauseLine` of Task 5. `today.*`: the texts of the table `today-*` in Task 7's file `docs/superpowers/plans/2027-01-01-platforms-pr4-p1a-split-pause-a.md`, word for word, so that web and Telegram say the same. Also:

| Key | Text |
| --- | --- |
| `found.recorded`, `.pending`, `.due` | `The provider records a split of {ticker}, {ratio}, on {day}.`, `The provider reports a split of {ticker}, {ratio}, on {day}. Its prices are not corrected yet.`, `The split calendar lists a split of {ticker}, {ratio}, on {day}.` |
| `found.jump` | `{ticker} went from {before} ({beforeOn}) to {after} ({afterOn}). That fits a split of {ratio}. It can also be a real fall. Look at your share count at the broker.` |
| `found.missing` | `The last closes of {ticker} are missing. That happens around a split.` |
| `found.removed` | `The split of {day} was removed on another run. This run counted it. Check the count, then resume.` |
| `fillsAfter` | `{count} fills are dated on or after the split: {days}. If it was a split: delete them, answer, then book them again. "No split" works at once.` |
| `afterNone` | `The provider now records this split. Your "no split" still stands: the run counts {shares} shares.` |
| `btn.resume`, `.count`, `.sure` | `Resume`, `Count the split`, `No split, I am sure` |
| `err.unanswered` | `{ticker} split on {day} is not answered. Answer it on this page first.` |
| `bulkRefused` | `{count} runs stay paused, because their split is not answered: {names}` |
| `voidedList` | `Cancelled list of {time}` |

- [ ] **Step 1: Write the Dashboard tests** (server): `an MR or VR run with an open event has splitHold and no value`, for a pending split and a jump too; `a run he paused himself shows its open question`; `an IB run has splitHold and its value`; `pauseCause is there for every run`.
- [ ] **Step 2: Write the web tests:**

```tsx
it('the banner of the jump shows both prices and asks for ratio and count', ...)        // no Confirm button; Edit and No split
it('a run with no shares asks for the ratio only and sends sharesAfter 0', ...)          // today Edit is hidden at 0 shares
it('the banner names the fills and how to go on, and "No split" stays enabled', ...)
it('after the answer the note says what happened to today\'s orders', ...)               // each `why`, the `fill` answer with "BUY LOC 14 @ 61.20, now 28 @ 30.60"
it('an order with no new figures is listed as it was sent', ...)                          // then: null
it('removed after an answer: Resume, and the take-back, which shows the count', ...)
it('a take-back that is refused says that the answer stays', ...)
it('IB, recorded: the count and Resume; pending, due, jump: enter or "no split"', ...)
it('IB, recorded after "no split": the two buttons; a refused count shows the way by hand', ...)
it('a refused Resume shows the question, on the three run pages', ...)
it('a bulk Resume names the runs that stay paused', ...)
it('the lists and the Dashboard show the open question, also for a run he paused', ...)   // one component, five places
it('an opened IB day shows its cancelled lists, newest first', ...)
it('the pages no longer read holdReason', ...)                                            // typecheck, and the fixtures without it
```

- [ ] **Step 3: Run them** with `bun test apps/web apps/server/test/dashboard-split-hold.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** `dashboard.ts` takes `openSplitDto` in place of `loadSplitHold` and of the badge type. Delete the texts, types and the error code that only `holdReason` and `ib-split-hold` needed. `IbHoldBanner` and `SplitHoldBanner` keep their forms and share `SplitPauseLine` and `TodayAnswerNote`. Keep `pages/IbRun.tsx` under 300 lines.
- [ ] **Step 5: Look at it.** `bun scripts/demo-seed.ts` and the web app, in both languages, phone width too: banner, lists, Dashboard. Say in the report which states the seed could not show.
- [ ] **Step 6: Run everything**, update the topic files, **commit** `feat: the web shows the open split question and what becomes of today's orders`.
