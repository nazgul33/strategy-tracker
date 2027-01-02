# IB: The web confirm step
Scope: the one confirm step the split, hold and split-merge banners and the Corrections tab share: the open question, the busy flag, the worded error.
Read with: [Web](web.md), [Web entries](web-entries.md#a-write-that-can-end-a-cycle).
Main code: `apps/web/src/components/ib/useConfirmAction.ts`

## One hook for the confirm step
Five components share `useConfirmAction` (`IbSplitBanner`, `IbHoldBanner`, `IbJumpBanner`, `IbSplitMergeBanner`, `IbCorrectionsPanel`): one open question, a busy flag that lasts until the page has read the run again, and a worded error. `run` sends, then closes the question and awaits the reload; a send answering `false` wrote nothing (the owner declined the cycle-end question): no reload, the question stays. A send that throws words the error, keeps the question open and awaits the reload too: after a refusal or a lost answer the run may not be what the page shows. A second `run` while one is busy does nothing. The take-back on the Corrections tab stays busy until the reload resolves. `IbSettleUndo` keeps its own state.
- Code: `apps/web/src/components/ib/useConfirmAction.ts` (`useConfirmAction`), `apps/web/src/components/ib/IbSplitBanner.tsx` (`IbSplitBanner`), `apps/web/src/components/ib/IbHoldBanner.tsx` (`IbHoldBanner`), `apps/web/src/components/ib/IbJumpBanner.tsx` (`IbJumpBanner`), `apps/web/src/components/ib/IbSplitMergeBanner.tsx` (`IbSplitMergeBanner`), `apps/web/src/components/ib/IbCorrectionsPanel.tsx` (`IbCorrectionsPanel`)
- Tests: `apps/web/src/components/ib/useConfirmAction.test.tsx`, `apps/web/src/components/ib/IbCorrectionsPanel.test.tsx`
