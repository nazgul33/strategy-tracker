# MR run page tabs: followups

Plan: `docs/superpowers/plans/2026-12-29-mr-run-tabs.md`. Left after the final review of the branch. Each line: what, where, why it was left.

## Code and tests
- `apps/web/src/components/mr/RunPanels.tsx` holds only `MrFillsPanel`: rename the file to match. A rename would have blurred the fix commit.
- A run address with a notice is written by hand: `apps/web/src/components/SystemNotices.tsx`; give `mrRunHash` an optional notice. It parses as it should, so left.
- `?? 0` would hide a bad price as a value of $0.00: `apps/web/src/components/mr/fillDays.ts`, `fillValueCents`. The server sends no such price.
- The row menu's listener test keys on the event's name, not on the handler and the capture flag: `apps/web/src/components/RowMenu.test.tsx`. Left as a test-only gap.
- No test changes the address while files are uploading: `apps/web/src/pages/MrRunUpload.test.tsx`. It needs a typed address or Forward during an upload.
- An outside change to the plain `#/mr/<id>` scrolls to the tab bar without the added room and can stop short: `apps/web/src/components/mr/useRunTabs.ts`. Cosmetic, and no link does it.
- A fill edited onto a folded day drops out of sight: `apps/web/src/components/mr/RunPanels.tsx`. Accepted: folds do not change on a write.
- The day line says "not filled" where the status badge says "Stale": `apps/web/src/components/mr/OrderTable.tsx`. Accepted as worded.
- Focus is lost when "Show more" disappears after its last page: `apps/web/src/components/mr/DayGroups.tsx`, `apps/web/src/components/mr/RunHistory.tsx`. Accepted.
- The History pager nearly copies `MrDaysPager`: `apps/web/src/components/mr/RunHistory.tsx`. Share one when either next changes.

## Layout and browser points
- An account run's Broker panel or a split hold banner that loads after the opening scroll pushes the tab bar down where the browser does not anchor the scroll: `apps/web/src/pages/MrRun.tsx`. Not seen in Chrome.
- On a phone (390 wide) the wrapped top bar (194px) and the tab bar keep about a third of an 844px screen fixed: `apps/web/src/components/Layout.tsx`, `apps/web/src/pages/MrRun.tsx`. A layout choice.
- On a phone the Fills and Orders tables scroll sideways, so the row menu button or the start of the day line is out of view: `apps/web/src/components/mr/FillTable.tsx`, `apps/web/src/components/mr/OrderTable.tsx`. Cards for a phone are #339.
- At 375 wide and below the tab bar wraps to two rows (84px), more than the 4rem left for it, so a button focused with Shift+Tab is mostly under it: `apps/web/src/pages/MrRun.tsx`, `mrTabPanel`. 6rem cleared it in headless Chrome; 4rem was the ruled figure.
