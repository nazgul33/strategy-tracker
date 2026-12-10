# Shared: Run split holds, the web
Scope: what the web shows of the split hold of a mean reversion (MR) or Value Rebalancing (VR) run: the client of the split routes, the banner on the two run pages, the "Split hold" badge on the two run lists and the `splitHold` field the list rows carry.
Read with: [Run split holds](run-split-holds.md), [Run split holds: Telegram and the jobs](run-split-holds-jobs.md), [MR web pages](../strategies/mr/web.md), [VR web pages](../strategies/vr/web.md).
Main code: `apps/web/src/api.runsplits.ts`, `apps/web/src/api.runsplits.types.ts`, `apps/web/src/components/SplitHoldBanner.tsx`, `apps/web/src/components/RunStatusCell.tsx`, `apps/server/src/domain/run-split-badge.ts`

## The client
`runSplitsApi` (made by `createRunSplitsApi(http, { getToken })`) has `get(runId)` (`GET /api/runs/:id/split`, the `RunSplitViewDto` `{ hold, prefill, answers }`; a 200 that is not that shape rejects as `http-200`), `answer(runId, body)` (`POST /api/runs/:id/split-answers` with the `SplitAnswerBody`, the stored `RunSplitAnswerDto`; a 201 without an `answer` rejects as `http-201`) and `takeBack(runId, answerId)` (`DELETE /api/runs/:id/split-answers/:answerId`, 204). The six split codes are in `ApiErrorCode`. The answer dates are ISO days, the money integer cents.
- Code: `apps/web/src/api.runsplits.ts` (`runSplitsApi`, `createRunSplitsApi`), `apps/web/src/api.runsplits.types.ts` (`RunSplitViewDto`, `SplitAnswerBody`, `RunSplitAnswerDto`, `SplitHoldDto`, `SplitPrefillDto`, `SplitHoldBadgeDto`), `apps/web/src/api.call.ts` (`ApiErrorCode`)
- Tests: `apps/web/src/api.runsplits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 7)

## The banner
`SplitHoldBanner({ runId, onChanged })` sits on `RunDetailPage` and `VrRunPage` between the header's error note and the stats, keyed on the page's `panelKey`; it reads `GET /api/runs/:id/split` itself and shows nothing while it loads. A failed read is an error note (`errorText`), no buttons. Three states:
- **Held** (`hold` and `prefill` set): the title "Held for a stock split"; the split's text by its source (`splitHold.text.calendar`, `.owner`, `.provider`: the ratio as "{n}-for-{d}", the day, and that no orders are planned until the owner answers); the pre-fill line (shares after, from how many, cash in lieu in dollars, "estimated from the last close"); then Confirm, Edit figures and No split. Every answer sends `sharesBefore` from the pre-fill. Confirm posts `kind: 'confirmed'` and No split `kind: 'none'`. Edit figures (offered only when `sharesBefore` is above 0) opens two fields, shares after and cash in lieu in dollars, filled from the pre-fill; Save figures posts `kind: 'edited'` with whole `sharesAfter` of 1 or more and `cashInLieuCents` (the dollars, half up, 0 or more; "12.40" is 1240), else `splitHold.invalid` and nothing is sent. A hold wins over an earlier answer.
- **Answered** (no hold; the newest answer, by day then id, stored within the last 30 days): one line with the stored figures (`splitHold.answered.confirmed`, `.edited`, `.none`, `.auto`) and Take back, which sends the DELETE.
- **Nothing**: no hold and no answer inside 30 days renders nothing.
A request that works calls `onChanged` (the page reads the run again) and then reads the banner again. A failure is worded by `splitErr.<code>` (`split-held`, `split-answered`, `split-fills-after`, `split-stale`, `split-answer-used`, `split-not-held`; any other code gets the generic line); a 409 reads the view again, so a `split-stale` shows the new pre-fill under its text. The `data-testid` values are `splitHoldBanner`, `splitHoldText`, `splitHoldPrefill`, `splitHoldConfirm`, `splitHoldEdit`, `splitHoldEditShares`, `splitHoldEditCash`, `splitHoldEditSave`, `splitHoldNone`, `splitHoldAnswered` and `splitHoldTakeBack`.
- Code: `apps/web/src/components/SplitHoldBanner.tsx` (`SplitHoldBanner`), `apps/web/src/pages/RunDetail.tsx` (`RunDetailPage`), `apps/web/src/pages/VrRun.tsx` (`VrRunPage`), `apps/web/src/errortext.ts` (`errorText`), `apps/web/src/format.ts` (`usdTextToCents`, `centsToUsdText`)
- Tests: `apps/web/src/components/SplitHoldBanner.test.tsx`, `apps/web/src/pages/RunDetailSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 7, call C6)

## The list badge
A row of `GET /api/runs` (MR) and of `GET /api/vr/runs` (`loadVrSummaries`) carries `splitHold`: `{ effectiveOn, numerator, denominator }` of the split the run is held for, or null (`withSplitHold` reads each run's hold afresh with `loadSplitHold`; a closed run is null). `RunStatusCell` is the status cell of both lists: the status badge and, for a row with a `splitHold`, a warning badge "Split hold" (`splitHold.badge`) whose title reads "Held for the {ratio} split of {date}" (`splitHold.badgeTitle`); its `data-testid` is `splitHoldBadge-<run id>`.
- Code: `apps/server/src/domain/run-split-badge.ts` (`withSplitHold`, `splitHoldBadge`, `SplitHoldBadge`), `apps/server/src/http/routes/runs.ts` (`runsRouter`), `apps/server/src/domain/vr/runs.ts` (`loadVrSummaries`), `apps/web/src/components/RunStatusCell.tsx` (`RunStatusCell`), `apps/web/src/pages/RunsList.tsx` (`RunsListPage`), `apps/web/src/pages/VrRuns.tsx` (`VrRunsPage`)
- Tests: `apps/server/test/http-run-split-badge.test.ts`, `apps/web/src/pages/RunsListSplitHold.test.tsx`, `apps/web/src/pages/VrRunsSplitHold.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 7)

## Known limits
- The fill, cash and screenshot dialogs of the two run pages word a 409 `split-held` or `split-answered` with the generic request line and its code; only the banner has `splitErr.*` texts.
