# Wave 4 (closed runs are records, Start bucket N, useAsync, the 401, the dashboard, the upload popup, notices; #263, #135): followups

Built on `integrate/wave4`. No spec or plan: the work was small fixes and leftovers of waves 1 to 3 (the MR leftovers are #263, the dashboard's #135).
Agent docs: [A closed run is a record](../../agentic_dev/strategies/mr/edits.md#a-closed-run-is-a-record), [The Fills tab](../../agentic_dev/strategies/mr/web-fills.md#the-fills-tab-and-the-fill-dialog), [The upload popup](../../agentic_dev/shared/capture-and-bot.md#known-limits), [The page error boundary](../../agentic_dev/shared/web-shell.md#known-limits), [The dashboard](../../agentic_dev/shared/dashboard.md).

## Known limits

- Done: refused, #263. A closed mean-reversion run also refuses a manual fill, a pending confirm (Reject stays), a recalculation, the pool edit, an order cancel and a screenshot pinned to it (409 `run-closed`, nothing written, a pinned upload refused before the vision call); the gaps and cut-loss edit stays allowed on purpose (the route's comment records the operator ruling). [A closed run is a record](../../agentic_dev/strategies/mr/edits.md#a-closed-run-is-a-record).
- Done: the close cancels open orders (owner ruling c), #263. Closing a mean-reversion run, through `PATCH /api/runs/:id` or `POST /api/runs/bulk-status`, cancels every open order of the run on any date with the reason `strategy-change`, and sends one summary notice per run ([Cancelling an order](../../agentic_dev/strategies/mr/engine-morning.md#cancelling-an-order)).
- A close cancels the run's open orders before it writes the status, and sends its one summary notice after. When the status write fails in between, the orders stay cancelled and no notice is sent, and the retried close cancels 0 orders and sends nothing, so the owner is not told to cancel them at the broker. Accepted: the failure is rare and the run stays active; a notice from the retry would need the cancel count stored ([Cancelling an order](../../agentic_dev/strategies/mr/engine-morning.md#cancelling-an-order)).
- The upload result's run link does not switch tabs on the address the page already has: the hash does not change, so after the operator clicked to another tab, the link to `#/mr/<id>?tab=pending` does nothing; VR and IB behave the same ([capture-and-bot.md](../../agentic_dev/shared/capture-and-bot.md#known-limits)).
- A buy confirmed with "Start bucket N" after bucket N became a held bucket is merged into it with no refusal: the average price changes and the bucket keeps its old date and age ([booking.md](../../agentic_dev/strategies/mr/booking.md#known-limits); `confirmPendingFill`, `bookUnlocked` in `apps/server/src/domain/booking.ts`). Found in the wave 6 review; for the owner to decide. Likely fix: the client sends its intent (start or add) and the server refuses a "start" whose bucket is no longer empty (`bucket-not-empty`). Done (#276): `bucketIntent` `start`/`add`, refused 409 `bucket-changed` both ways.
- Clicking the menu item of the page that crashed does not clear the error card: the address does not change, so `PageErrorBoundary` gets no new route object to reset on ([web-shell.md](../../agentic_dev/shared/web-shell.md#known-limits)).
- A database failure inside one run's books read shows that run as unreadable (`books-unreadable`) on the dashboard, not as a failed page; the cause is only in the server log ([dashboard.md](../../agentic_dev/shared/dashboard.md)).

## Deferred

- `docs/agentic_dev/shared/capture-and-bot.md` is at 25,551 of 25,600 bytes and `docs/agentic_dev/testing/README.md` at 8,188 of 8,192: the next change to either must split or trim first.
- No test of a refused capture's `Original error:` in the middle of a line. Done (wave 6).
- The move dialog's double-press test does not isolate the ready guard from the busy state. Done (wave 6).
- `PendingTableBucket` has no test of a stale empty bucket. Done (wave 6).
- The upload popup's Close button is enabled while a Retry runs. Done (wave 6): the popup is locked while a Retry runs.
- An upload popup unmounted mid-batch makes the host reload on a page that is unmounting: one wasted GET. Done (wave 6): the hosts skip the reload once unmounted (`useMounted`).
- Test files over the ~300-line convention: `apps/web/src/uploadlines.test.ts`, `apps/web/src/components/forms/FillDialogBucket.test.tsx`, `apps/web/src/components/SystemNotices.test.tsx`, `apps/server/test/booking-notifier.test.ts`.
- `apps/server/src/http/routes/runs.ts` is at about 301 lines; the next route added needs a split first.
- `buildCreateRun` has no direct unit tests; the create form's tests cover it through the form. Done (wave 6).
- `docs/agentic_dev/strategies/ib/glossary.md` and `docs/agentic_dev/strategies/ib/web-index.md` have sections without a `- Code:` line.
