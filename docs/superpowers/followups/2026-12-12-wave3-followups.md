# Wave 3 (#234: a seeded run's pool, a hold on any detected split, the ratio in Edit figures): followups

Spec: `docs/superpowers/specs/2026-12-12-seed-pool-and-split-ratio-design.md`. Plans: `docs/superpowers/plans/2026-12-12-mr-seed-pool.md`, `docs/superpowers/plans/2026-12-12-split-ratio-entry.md`. Built on `integrate/wave3`.
Agent docs: [Seeding a run](../../agentic_dev/strategies/mr/booking.md#seeding-a-run), [Fix shares and price](../../agentic_dev/strategies/ib/split-fix-shares.md), [The MR adjustment](../../agentic_dev/shared/run-split-holds-books.md#the-mr-adjustment).

## Known limits

- The IB assumed-split close rule: an assumed split with a `split` or `manual` answer of the run dated after it gets no close, so the "Fix shares and price" cash pre-fills 0 and the owner types it ([split-fix-shares.md](../../agentic_dev/strategies/ib/split-fix-shares.md#known-limits)).
- The provider-adjusted pre-split close: a close dated before the split and stored after the provider adjusted its history is read as in the old terms for an expected split, so the pre-filled cash can be off; the field stays editable ([split-fix-shares.md](../../agentic_dev/strategies/ib/split-fix-shares.md#known-limits)).
- A ratio-less `auto` or `none` answer (a hold whose ratio could not be read) leaves the split-day closes in the old terms: `closeThroughAnswers` skips it ([run-split-holds-books.md](../../agentic_dev/shared/run-split-holds-books.md#known-limits)).

## Deferred

- `apps/web/src/components/forms/CreateRunForm.tsx` is about 310 lines, over the ~300-line convention; split it by responsibility (the seed fields and the create request).
- `addBuyFill` and `applySellFill` round inline; the rounding is not one shared helper.
- The create form's `post` has no busy guard inside it: a second press while a request runs is stopped by the button's `disabled` only.
- `MAX_PART` in `apps/web/src/components/SplitRatioFields.tsx` duplicates `MAX_SPLIT_PART` in `packages/market-data/src/provider.ts`; share the one constant.
- The SHRT smoke (`scripts/e2e-split-holds.ts`, `scripts/e2e-split-holds-mr-ratio.ts`) has no positive order control: it checks that no order is planned during a hold, not that one is planned after.
- `docs/agentic_dev/strategies/ib/web.md` is at 25,580 of 25,600 bytes; the next change to it needs a split first.
