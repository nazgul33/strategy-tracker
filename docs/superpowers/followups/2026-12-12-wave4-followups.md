# Wave 4 (closed runs are records, Start bucket N, useAsync, the 401, the dashboard, the upload popup, notices; #263, #135): followups

Built on `integrate/wave4`. No spec or plan: the work was small fixes and leftovers of waves 1 to 3 (the MR leftovers are #263, the dashboard's #135).
Agent docs: [A closed run is a record](../../agentic_dev/strategies/mr/edits.md#a-closed-run-is-a-record), [The Fills tab](../../agentic_dev/strategies/mr/web-fills.md#the-fills-tab-and-the-fill-dialog), [The upload popup](../../agentic_dev/shared/capture-and-bot.md#known-limits), [The page error boundary](../../agentic_dev/shared/web-shell.md#known-limits), [The dashboard](../../agentic_dev/shared/dashboard.md).

## Known limits

- A closed mean-reversion run refuses an edit, a delete, a move and the apply of a correction (`run-closed`), but still takes these writes; whether a closed run should refuse them is an open owner decision ([A closed run is a record](../../agentic_dev/strategies/mr/edits.md#known-limits)):
  - a manual fill (`manualFill`) and a pending confirm (`confirmPendingFill`): neither reads the run's status;
  - a recalculation, Recalc and Update (`recalcRunState`);
  - the pool edit (`setRunPool` in `apps/server/src/domain/pool-edit.ts`), which moves the stored cash and books an `adjust` row;
  - the gaps and cut-loss edit (`POST /api/runs/:id/gaps`), kept on purpose as a price-config edit in any status (the route's comment records the operator ruling);
  - an order cancel (`cancelOrder`);
  - a screenshot pinned to a closed run, which reaches the run whatever its status (`pinnedCandidate` in `apps/server/src/wire/capture-route.ts`) and creates pending rows.
- The upload result's run link does not switch tabs on the address the page already has: the hash does not change, so after the operator clicked to another tab, the link to `#/mr/<id>?tab=pending` does nothing; VR and IB behave the same ([capture-and-bot.md](../../agentic_dev/shared/capture-and-bot.md#known-limits)).
- Clicking the menu item of the page that crashed does not clear the error card: the address does not change, so `PageErrorBoundary` gets no new route object to reset on ([web-shell.md](../../agentic_dev/shared/web-shell.md#known-limits)).
- A database failure inside one run's books read shows that run as unreadable (`books-unreadable`) on the dashboard, not as a failed page; the cause is only in the server log ([dashboard.md](../../agentic_dev/shared/dashboard.md)).

## Deferred

- No test of a refused capture's `Original error:` in the middle of a line.
- The move dialog's double-press test does not isolate the ready guard from the busy state.
- `PendingTableBucket` has no test of a stale empty bucket.
- The upload popup's Close button is enabled while a Retry runs.
- An upload popup unmounted mid-batch makes the host reload on a page that is unmounting: one wasted GET.
- Test files over the ~300-line convention: `apps/web/src/uploadlines.test.ts`, `apps/web/src/components/forms/FillDialogBucket.test.tsx`, `apps/web/src/components/SystemNotices.test.tsx`, `apps/server/test/booking-notifier.test.ts`.
- `apps/server/src/http/routes/runs.ts` is at about 301 lines; the next route added needs a split first.
- `buildCreateRun` has no direct unit tests; the create form's tests cover it through the form.
- `docs/agentic_dev/strategies/ib/glossary.md` and `docs/agentic_dev/strategies/ib/web-index.md` have sections without a `- Code:` line.
