# Leftovers cleanup: one pass over the remaining leftovers issues — design

Date: 2026-12-19, revised 2026-12-20. Branch `chore/leftovers-cleanup`, from `main` at `0a470661`. Owner: the app's single user. Every item's disposition: `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

## Intent

After the IB queue cleanup of 2026-12-17 (`docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`) and the owner checks of 2026-12-19, 24 issues are open. Sixteen of them hold the leftovers of past features (about 187 items: review minors, known limits, dead and copied code, doc slips, test and smoke gaps). The owner asked for one pass over them under his seven rules (2026-12-20):

> 1. Do remove dead code.
> 2. Do remove duplicated code.
> 3. Do not skip simple fixes that enhance user experience.
> 4. Do check current code status and ignore irrelevant or invalid issues.
> 5. Do choose simpler fixes that can solve many of the problems together.
> 6. Do not make logic too complex and do lean toward user's manual intervention, giving user enough information.
> 7. Do update documentation.

Every item was read against the code at `0a470661`, twice (once under the 2026-12-17 policy, once under these rules).

## Goals

- Close all sixteen issues against one decisions file: #301, #297, #292, #291, #266, #258, #257, #255, #254, #252, #230, #197, #192, #148, #136, #107.
- Remove the dead code and the copied code the items name, fix the simple things the owner sees, make the screens and messages say enough for him to act by hand, and correct the docs.

## Non-goals

- The other open issues: #281 (the owner's VR questions), #272 (MR run view), #295 (the Korean read; only new or changed Korean strings are added to it), #199 (its Korean box), #104 (samples), #98 and #182 (later directions), #40 (parked).
- Test-coverage gaps, test names, smoke wording and design records (old specs, plans, followups): they are neither dead nor copied code, and a record is history.
- Typing the web catalogs; splitting docs no change pushes over their cap.

## Anti-goals

- Anything that books, deletes or clears a fill without the owner's tick; a migration; a new question on Telegram.
- Logic with new edge cases where the owner's hand and a clear message would do (rule 6).
- A changed text other than the ones this design names (and a missing key cluster K finds, call L-h).

## Approaches considered

1. **The 2026-12-17 policy, narrowly (A), or bookkeeping only (B):** close almost everything as Drop or Accept and build a handful of messages. Rejected by the owner's rules 1 to 3: dead and copied code and simple UX fixes are to be done, not dropped.
2. **A plus near-free extras and typed keys (C):** the owner's first pick (2026-12-19), before his rules.
3. **One pass under the seven rules (chosen, 2026-12-20):** C widened by rules 1, 2, 3 and 7, and kept simple by rules 5 and 6; shipped as three PRs by risk.

## The owner's decisions

1. (2026-12-19) #297.24, the iPhone zoom on focus: left as it is; he rarely uses the web app on an iPhone.
2. (2026-12-19) He heard and did not object to #252 being accepted under P2 (what he still gets is in the decisions file).
3. (2026-12-20) The seven rules above.
4. (2026-12-20) The copied test helpers are swept in full, not only the ones the items name (U8, PR 3).
5. (2026-12-20) The two read-only pending lists are removed too, with the tests and scripts that read rows through them (D4, U4, PR 3).
6. (2026-12-20) Tasks run in parallel where safe, at most four at once.

## Calls made here

- **L-a** Test-coverage gaps, test names, smoke wording and design records stay dropped. Copied test helpers are dead weight of another kind and are swept in full (decision 4).
- **L-b** A doc a change pushes over its cap is split in the same commit (`docs/agentic_dev/shared/capture-and-bot.md`, at 25,403 of 25,600 bytes, will be); docs near their caps otherwise need no action.
- **L-c** The Korean of every new or changed string goes to #295; the builder writes a first version.
- **L-d** The owner's `README.md` changes go into one draft commit in PR 2; he reads it before merge.
- **L-e** Three PRs by risk, in order: PR 1 server dead and copied code (booking and press paths: Opus review); PR 2 what the owner sees, with the docs and the README draft (pairing: Opus review); PR 3 the wide mechanical changes. Each PR's branch starts from `main` after the one before it merged.
- **L-f** The principles P1 to P4 of the 2026-12-17 design (its Cluster 6) cover the accepted items named with them.
- **L-g** The smoke flake (#258, #255.3) is dropped: its cause is not shown. #258's closing comment records the two candidates (a hold and a split, or a calendar row and a backfill, compared strictly at one-second resolution) for whoever sees it again.
- **L-h** A catalog key that cluster K finds missing is a live bug: the builder adds the entry in English, its Korean goes to #295, and the PR names it.
- **L-i** GitHub writes (the PRs, the issue comments and closes, the #295 additions) are the controlling session's, not the builders'. A PR opens once its final review has passed and lands on the owner's word; its body says "Part of" each issue it touches. The issue comments and closes and the #295 additions follow the last merge.
- **L-j** #301.c1 and #297.30 follow the owner's 2026-12-17 ruling "Keep them apart" (call C-g of that design): a row the app cannot place is ticked by hand with a reason, never cleared or ticked by New.
- **L-k** Lifting the fill-field checks (U1) gives IB fills the price cap and the earliest date the other parsers already have; no real input is affected. The PR says so.
- **L-l** Dead code is removed in full, with its tests and scripts moved to the real paths, including the read-only pending lists no screen calls (decision 5). A check that read a row through a removed list moves to the view where the view shows that fact, or to the stored row (the repo) where it is stored; a computed fact that neither shows nor stores had no user, and its check goes with it. The view gains no field only for a test.
- **L-m** Cluster K falls back to a source-scan test if typed keys run past about a day or need casts.

## PR 1. Server: dead and copied code

- **D1 IB booking (#301.1, #301.2, #297.32).** In `apps/server/src/domain/ib/booking.ts`: remove `FillOrigin.store` with its `if (origin.store !== undefined) throw e` branch and its one test, `FillOrigin.judged` (never set), `bookIbFillLocked`'s `read` (never passed), `bookIbFillsLocked`'s `given` (never passed) and `checkIbFillsLocked` (no caller). `checkedFills` and `dayThen` (`apps/server/src/domain/ib/confirm-checked-names.ts`) stay apart: they differ in the fills' source (`addIbFillWithOthers` books `manual`), in the operation shape and in the empty-day answer, and `confirm-checked-names.ts` already imports `booking.ts`, so joining them would change the booking path for no gain (rule 6). The batch path's own `store`, used by `addIbFillWithOthers` (`apps/server/src/domain/ib/booking-also.ts`), stays.
- **D2 `ibPendingRepo.confirm` (#301.3).** No caller in `src`: remove it from `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/domain/ib/repo-types-pending.ts` and the fake in `apps/server/test/ib-pending-fakes.ts`. The tests that seed confirmed rows with it use one helper over `writeDay`; the fake's own rollback cases of `confirm` go.
- **D5 Other dead code (#107.1, #230.17, #254.18).** The Telegram confirm passes no overrides, so `bucket-not-held`, `bucket-not-found`, `bucket-not-mergeable`, `invalid-side` and `invalid-fee` cannot reach `CONFIRM_ERROR_KEYS` (`apps/server/src/wire/capture-confirm.ts`): their mappings, their `confirm-err-*` entries (`packages/telegram/src/i18n-capture.ts`) and the mocked-throw test go, after a grep confirms each; a code that still arrives reads `confirm-err-unknown` with the code. `scripts/agentic-docs-coverage.ts` and its test go, with their mentions (`AGENTS.md`, `docs/agentic_dev/testing/design-record.md`, `docs/agentic_dev/testing/unit-and-db.md`). The unused `_sent` parameter of `checkCandleHealth` (`scripts/e2e-candle-health.ts`) goes.
- **U1 Fill fields (#297.27).** `usd` (three copies; IB's in `apps/server/src/domain/ib/entry.ts` also serves `apps/server/src/domain/ib/corrections.ts`), `MIN_DATE` (two; VR's `parseCashFields` uses it too) and the side, shares, price and date checks of `parsePendingEdit` (`apps/server/src/domain/pending-edit.ts`), `parseVrFillBody` (`apps/server/src/domain/vr/booking.ts`) and `parseIbFill` (`apps/server/src/domain/ib/booking.ts`) move into a new `apps/server/src/domain/fill-fields.ts`. The fee stays in each parser, because the rules differ: the pending edit reads a missing, null or `''` fee as none; VR fills a missing or null fee in at the run's rate and refuses `''`; IB leaves a missing or null fee null and refuses `''`. Each parser keeps its extras (IB's future date and order kind, VR's order price). `parseIbFill`'s other callers (`editIbPending` in `apps/server/src/domain/ib/pending.ts`, `settleByHand` in `apps/server/src/domain/ib/settle.ts`) gain the same price cap and earliest date. Call L-k.
- **U2 Press helpers and reads (#297.28, #297.29).** `idOf` (four copies), the VR and MR `tickedOf`, `sideRank` (three copies with three signatures; one form over the side, which MR calls with `row.side`), the image-drop loop after a day (three; `dropImagesAfterDay`) and VR's run-closed refusal `refuseAll` (MR writes the same refusal inline and calls it instead) move into `apps/server/src/domain/pending-press.ts`; IB's own `tickedOf(group)` stays. `mrRunGroups` takes the page's read when given one (`apps/server/src/domain/mr-pending-view.ts`), and `ibViewGroups` hands back the placed rows it read so the IB press does not read `listIbPendingPlaced` again (`apps/server/src/domain/ib/confirm-checked.ts`).
- **U6 Shared limits and reads (#292.1, #107.15, #255.4).** `captureInflight.maxLimitMs(currentMs)` answers the longest of the current vision limit and the limits the reads in flight started with; `drainReads` (`apps/server/src/wire/capture-inflight.ts`) waits with it under `SHUTDOWN_WAIT_CAP_MS`, and `waitForReads` (`apps/server/src/pipeline/vr-day-wait.ts`) uses the same helper. `shutdown` in `apps/server/src/main.ts`, `limitWithin` and the text pins of `apps/server/test/main-boot-order.test.ts` do not change. The upload image types, the 8 MiB limit and the `'vision timed out'` marker move into a new `packages/core/src/capture-limits.ts` (exported like `packages/core/src/vision-timeout.ts`), used by `apps/web/src/uploadpick.ts`, `apps/web/src/uploadlines.ts`, `apps/server/src/domain/capture-image.ts` and `apps/server/src/wire/capture-route-record.ts`. `serveTicker` (`apps/server/src/pipeline/price-bars.ts`) reads `newestStart(ticker, '30m')` once for both steps.
- **U5 Named test-helper copies (#301.28, #107.21, #254.16, #136.2).** `MORNING`, `seedIb` and their siblings of the `/status` tests go into one fixture (`apps/server/test/wire-ib-status-fixture.ts`); the three `ADVICE_EN` literals read the catalog; `apps/server/test/split-notice-hint.test.ts` imports the fixture's hints; `deferred` and `tick` live in one test helper used by `apps/server/test/pool-edit-fixture.ts` and `apps/server/test/run-lock-writers.test.ts`.
- **X5 Test sessions (#255.11).** `startSession` in `scripts/test-db-session.ts` logs a failed drop of a stale `st_t_*` database and goes on, instead of aborting every DB session.

## PR 2. What the owner sees, the docs and the README draft

Messages and information (rule 6):

- **W1 (#301.5)** The press's cycle-end refusal names its days. `cycleEndBlockedText` (`apps/web/src/components/ib/cycleEndText.ts`) splits into a pure `cycleEndBlockedLines(t, days)` that the dialogs, the banners and `ibPressErrorText` (`apps/web/src/components/ib/ibReviewAdapter.tsx`) all use; the refused key (`RefusedKey` in `apps/server/src/domain/pending-press.ts`, `RefusedKeyWire` on the web) carries `days`, set from the error at its two throw sites (`apps/server/src/domain/ib/confirm-checked.ts`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`), shown once per refused day. No new reason words.
- **W2 (#301.6)** No "1 shares" on Telegram: the nine English strings that write a share count followed by "shares" (`ib-take-profit-assumed`, `ib-take-profit-assumed-high`; `ib-orders-early-booked-part`, `ib-orders-early-booked-all`, `ib-assumed-split`, `ib-assumed-split-owner`, `ib-assumed-split-emptied`, `ib-assumed-split-owner-emptied`; `sell-attributed-why-shares`) say "{n} sh", as `ib-order-line` does. The Korean does not change.
- **W3 (#297.5)** The Undo confirm (`apps/web/src/components/ib/IbSettleUndo.tsx`) of a settle whose `how` is `manual` ("Edit and book", or the press's settle of an assumed day) adds a conditional sentence: any fills this settle deleted do not come back with the Undo; book them again if they belong.
- **W4 (#297.16)** The VR mark shows its order price again: `MarkTag` (`apps/server/src/domain/pending-view.ts`) gains an optional `orderPrice`, the VR view passes the cited fill's, and `markText` (`apps/web/src/components/vr/vrReviewAdapter.tsx`) shows it.
- **W5 (#297.8)** A crossed MR correction gets its own hand-only reason: "this correction would cross another line: dismiss it and take the screenshot again" (`apps/web/src/components/pending/pendingReviewText.ts`).
- **W6 (#297.19)** An IB day with rows and no stored close says so on its head: "No close stored yet: booking a row settles this day now, and its other orders count as not filled" (`apps/server/src/domain/ib/pending-view.ts`, `dayHead`).
- **W7 (#297.30)** A linked row whose fill is on another line or not in the day (VR updating rows) is ticked by hand only, with that reason (`pairGroup` in `packages/core/src/pending-pairing.ts` lists them; `HandOnly` in `apps/server/src/domain/pending-view.ts`). Call L-j.
- **W8 (#301.7)** The web's Korean merge banner says `자로`, as Telegram does.
- **W9 (#291.1)** The Telegram line `vr-cycle-held-queued` ends like its siblings: "Run morning pipeline" in the web app continues today once nothing waits.
- **W10 (#148.14)** A screenshot read's replies are threaded to its photo. The two `read` calls in `apps/server/src/wire/capture-queue.ts` hand the row's `messageId` to `read` and `carryOut` (`makeReader` in `apps/server/src/wire/capture-queue-read.ts`). `carryOut` builds one send extra, `reply_parameters` with that id and `allow_sending_without_reply`, and passes it to `reply` (`apps/server/src/wire/capture.ts`, which gains an optional third argument and passes it to every `deps.send` in it, `sendOutcome` included) and to its own two `safeSend` calls. The failure notice (`tellBadExtract`) carries it through the object form of `NoticeText` (`extra` goes with its last part; the notice goes to the asking chat only). With no id the sends stay as today.

Small fixes:

- **X1 Press result (#297.12, #297.13, #297.14)** A failed second press keeps the first press's days and adds its failure under them (`mergeAnswers` in `apps/web/src/components/pending/pendingPress.ts`); the result has a dismiss button (`clear()` in `useConfirmChecked`); focus falls back to the result box when "Confirm checked" is disabled or gone.
- **X2 VR Pending (#297.15)** The page reads the runs' views with `Promise.allSettled` (`apps/web/src/pages/VrPending.tsx`): a failed run shows its error and Retry, the others draw; the run tab keeps its Rejected and Set aside lists when its view fails.
- **X3 IB run page (#297.17, #301.21)** The Pending tab gets a refresh key like MR's (`apps/web/src/pages/IbRun.tsx`, `apps/web/src/components/ib/IbPendingPanel.tsx`) in place of the `expected` flag; "Open Pending" scrolls the tab under the sticky header.
- **X4 Twin rows (#301.c1)** In `apartOf` (`apps/server/src/domain/ib/pending-view.ts`) a marked row stays apart from a fill booked from a screenshot: the second twin shows as new, ticked by hand only, with its mark. When the owner books only the marked twin and leaves the other unticked, he has judged the two one fill, so the other pairing `same` and clearing is right; no rule for that order. Call L-j.
- **X6 Settings (#254.8, #197.4, #148.4)** `SplitCalendarRefusal` is keyed by the question's token; while the board's last read failed, only the error shows (no old board with live buttons); Save and key removal await the re-read (`apps/web/src/pages/Settings.tsx`).
- **X7 Albums (#148.13)** An album of image files gets one "send it as a photo" line, not one per file (`packages/telegram/src/bot.ts`, a bounded set of `media_group_id`s).
- **U3 MR and VR run heads (#297.21, #297.22)** The VR head shows the run's shares and pool from the summary the page already reads; `mrPendingView` adds each run's holdings and `costPpm`, the MR head shows them, and `MrPendingReview` drops its `GET /api/runs`.
- **U7 Web copies (#148.3, #148.11, #257.2)** The vision time-limit hint and error take `{min}` and `{max}` from `packages/core/src/vision-timeout.ts`; the two VR Pending tests share one set-up (`apps/web/src/testing/`); `SplitHoldBanner` stops reloading after `onChanged()` remounts it.
- **D3 Web dead code (#297.26, #148.7, #107.8)** `PendingReview`'s and `VrPendingReview`'s `today` props and `Shown.today`; the unreachable not-found branch of `useHashRoute` (`apps/web/src/components/hooks.tsx`), which parses the hash once; `stripTrailingPunctuation` (`packages/ingest/src/chat-call.ts`), so the service's text keeps its punctuation.

Docs (rule 7):

- **Docs (#230.4 to #230.6, #230.8 to #230.14, #230.16, #301.4, #301.16)** As listed in the decisions file: the checker's rules written once in `AGENTS.md` ("The checker"), with its glob and fenced-block behaviour, and linked from `docs/agentic_dev/README.md`; bare file names given paths or links; the imprecise or wrong sentences fixed (`docs/agentic_dev/strategies/ib/README.md`, `docs/agentic_dev/shared/splits.md`, `docs/agentic_dev/shared/prices-and-closes.md`, `docs/agentic_dev/shared/settings.md`, `docs/agentic_dev/shared/candles-ui.md`, `docs/agentic_dev/shared/candles-store.md`, `docs/agentic_dev/strategies/ib/states-plan.md`, `docs/agentic_dev/strategies/ib/states.md`, `docs/agentic_dev/testing/e2e-ib.md`); the one repeated rule of the capture docs kept in its owner and linked; the missing followups links of `docs/agentic_dev/strategies/ib/confirm-checked.md`. Every built item updates its own topic file in its commit.
- **R README draft (#257.3, #148.12)** MR and VR books are held at a split and read through the owner's answer (the README says they are not adjusted), with a short section on the split hold, its question, the banner and `splitHoldFrom`; how the time-out line reads on the web and on Telegram; the masking sentence #107.8 makes wrong; the twin-rows paragraph X4 changes.

## PR 3. Wide mechanical changes

- **K Typed Telegram keys (#266).** Each area catalog (`packages/telegram/src/i18n-*.ts`) and `CATALOG` are declared with `satisfies Record<string, MsgEntry>` so their keys stay literal; `export type MsgKey = keyof typeof CATALOG`; `t(code: MsgKey, lang, params?)`. A key built from a template type-checks when its value is a literal union; a plain-`string` source is typed as the union or mapped through a table (`STRATEGY_LABEL_KEYS`, `CONFIRM_ERROR_KEYS` as `Record<string, MsgKey>`, the `'reason-' + order.cancelReason` concatenation in `apps/server/src/http/routes/order-cancel.ts`, and the `t(key` style sites). No casts, except one runtime guard `isMsgKey` where a code arrives as data (`n.code` in `packages/telegram/src/digest.ts`, `word()` in `packages/telegram/src/ib-words.ts`), keeping today's fallback. Tests that index `CATALOG` with computed or removed keys are rewritten without casts. The dead key `sell-capped` (`packages/telegram/src/i18n-digest.ts`) goes; the web's `digest.sell-capped` stays for stored simulations. Calls L-h and L-m. The doc home is "The Telegram catalog and the digest language" in `docs/agentic_dev/shared/web-shell.md`.
- **D4 The VR single confirm (#297.6).** No screen and no Telegram path calls `POST /api/vr/runs/:id/pending/:pid/confirm`. Remove the route (`apps/server/src/http/routes/vr-pending.ts`), `confirmVrPending` and `confirmReplacing` (`apps/server/src/domain/vr/pending.ts`), the repo's `confirm` and `confirmReplacing` with their fakes, `VrConfirmReplacing`, and the web client's `confirmPending` and `listPending` (`apps/web/src/api.vr.ts`; no screen calls either). Its delete without a tick goes with it. `scripts/demo-pending-vr.ts`, `scripts/e2e-vr-capture.ts` and `scripts/e2e-vr-closed.ts` book through the press instead; the tests of the confirm's own behaviour go, and tests that used it to book move to the press or `writeDay`. `GET /api/vr/runs/:id/pending` and `listVrPending` go too (decision 5, call L-l): `scripts/e2e-confirm-checked-vr.ts` (`pendingOf`), `scripts/e2e-ib-capture-more.ts` and the server tests that read rows through them (the mark, duplicate and update tests among them) move to the view or the repo. The VR docs (`docs/agentic_dev/strategies/vr/`) follow.
- **U4 The IB tab's one request (#297.18).** The view's tags carry the matched order and the saved kind; `IbPendingReview.tsx` drops `listPending` with its `editOff` and `pendingView.ib.listFailed` path, and the web client's `listPending` (`apps/web/src/api.ib.ts`) goes. `GET /api/ib/runs/:id/pending`, `listIbPending` and `listIbPendingDays` (`apps/server/src/domain/ib/pending-list.ts`) go too (decision 5, call L-l), with the route in `apps/server/src/http/routes/ib-pending.ts`. The e2e kit (`pendingOf` in `scripts/e2e-ib-capture-kit.ts`, used by `scripts/e2e-ib-capture.ts`, its `-keep`, `-total` and `-more` siblings, `scripts/e2e-ib-fills-rows.ts` and `scripts/e2e-ib-candles-more.ts`), `scripts/demo-seed-verify.ts`, `scripts/demo-seed-capture.ts`, `scripts/demo-pending-ib-kit.ts`, `scripts/demo-pending-mask.test.ts` and about fifteen server tests move to the view or the repo.
- **U8 Copied test helpers (decision 4).** Every copied small test helper becomes one import: the web tests' `flush()` variants (about 76 files) go into `apps/web/src/testing/`, one helper per distinct behaviour; the server tests' `deferred`-style gates (about 23 files) into the helper U5 creates. A variant that behaves differently stays as its own named helper; no test changes what it checks.

## Owner questions (answered 2026-12-20)

- **Q1** Copied test helpers beyond the named ones: about 76 web test files define their own `flush()` (several variants) and about 23 server test files their own `deferred`-style gate. Lifting them all is a mechanical sweep of medium size with no effect on the app. Answer: a full sweep in PR 3 (decision 4, U8).
- **Q2** The two read-only pending lists (call L-l): no screen calls them, but the e2e smoke, the demo scripts and about twenty server test files read rows through them. Answer: remove them in PR 3 (decision 5, D4 and U4).

## Testing

- Each behaviour change gets its test: W1 (adapter and refused key), W2 (catalog strings), W3 (Undo text for `manual` only), W4 (mark text), W5, W6, W7 (pairing core and view), W9, W10 (threaded sends, unchanged without an id), X1 to X7, U3, U6 (the drain and the wait use the longest limit), D5's `confirm-err-unknown` fallback.
- Refactors (D1, D2, U1, U2, D4, U4): the existing suites stay green; IB's new price cap and earliest date get a case, and the three parsers' fee answers (missing, null, `''`) are pinned before U1 moves anything.
- K: `bun run typecheck`, plus a unit test of `isMsgKey` and the fallback.
- Every PR: `bun test`, `bun run typecheck`, the DB suite with `TEST_DATABASE_URL`, and the e2e smoke; the docs checker passes.

## Left to the builder

- Wording of new English strings in the catalogs' style, and a first Korean version for #295.
- Field names (the refused days, the view's holdings and order tags), test file names and where shared helpers sit, within the modules named here.
- The README draft's wording and where its section sits, following the agent docs.
- The split of `docs/agentic_dev/shared/capture-and-bot.md` when a change pushes it over its cap.
