# Leftovers cleanup: one pass over the remaining leftovers issues — design

Date: 2026-12-19. Branch `chore/leftovers-cleanup`, from `main` at `0a470661`. Owner: the app's single user. Every item's disposition: `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

## Intent

After the IB queue cleanup of 2026-12-17 (`docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`) and the owner checks of 2026-12-19, 24 issues are open. Sixteen of them hold the leftovers of past features (about 186 open items: review minors, test and smoke gaps, known limits, dead code). The owner asked for the same kind of pass as the IB cleanup, under his standing rules for issue work:

> "1. ignore issues irrelevant or doesn't make sense anymore 2. come up with simple fixes that can solve many of the problems together 3. lean toward user's manual intervention if logic is getting complicated."

Each item was read against the code at `0a470661`. Most are only about tests, smoke stories, layout or naming, or are already fixed; a few say too little to the owner; a few are near-free. The owner chose to build the owner-visible fixes and the near-free items, and to type the Telegram catalog keys (approach C below).

## Goals

- Close all sixteen issues against one decisions file: #301, #297, #292, #291, #266, #258, #257, #255, #254, #252, #230, #197, #192, #148, #136, #107.
- Build six small clusters: messages that say what happened (W), near-free extras (X), typed Telegram keys (K), dead code (D), the smoke's flake (S, best effort), and one README draft (R).

## Non-goals

- The other open issues: #281 (the owner's VR questions), #272 (MR run view), #295 (the Korean read; only the new or changed Korean strings are added to it), #199 (its Korean box), #104 (samples the owner captures), #98 and #182 (later directions), #40 (parked).
- Tests or smoke stories for code that does not change, and code layout refactors (the press files' copied helpers, the three copies of `usd` and `MIN_DATE`, `ibPendingRepo.confirm` and its seven test callers).
- Splitting docs the checker does not force (`scripts/agentic-docs-check.ts` fails a file over its cap; that is the trigger).
- Typing the web catalogs (`apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`): #266 is about the Telegram catalog.

## Anti-goals

- Anything that books, deletes or clears a fill without the owner's tick; a migration; a new question on Telegram.
- A changed text other than the ones this design names (W's strings, and a missing key K finds, call L-h). Otherwise cluster K changes no text and no runtime behaviour.

## Approaches considered

1. **One pass and one small PR (A):** the decisions file, the sixteen issues closed, and one PR with clusters W, D, S, R and a source-scan test for #266.
2. **Bookkeeping only (B):** the decisions file and the issues closed, no code; W and the test moved to one new issue. Cheapest, but the confusing texts stay.
3. **A plus the near-free extras (C, chosen by the owner on 2026-12-19):** A, plus cluster X, and typed Telegram keys (cluster K) in place of the source-scan test. Typed keys also catch a new enum value behind a template-built key, which a scan cannot (the issue's own example, `renderIbSkipped`).

## The owner's decisions (2026-12-19)

1. Approach C.
2. #297.24 (an iPhone zooms in when a field under 16 px gets focus): left as it is; he rarely uses the web app on an iPhone.
3. He heard and did not object to: the smoke flake is fixed (cluster S) rather than dropped; #252 is accepted under P2 (what he still gets is in the decisions file).

## Calls made here

- **L-a** Items only about tests, smoke stories, code layout, naming or design records are dropped (the precedent's C-b). Exception: cluster S, because the flake costs a rerun of the smoke on every PR's verification.
- **L-b** Docs near their caps need no action; the checker forces the split when one goes over.
- **L-c** The Korean of every new or changed string goes to #295 for the owner's read; the builder writes a first version.
- **L-d** The README items go into one draft on this branch, in its own commit; the owner reads it before merge (the precedent's C-d).
- **L-e** One branch and one PR; cluster K sits in its own commits so it can be read on its own.
- **L-f** The principles P1 to P4 of the precedent (Cluster 6 of its design) cover the accepted items named with them.
- **L-g** Cluster S is best effort and never holds up the rest of the PR: if its cause cannot be shown, the smoke is left as it is and #258 and #255.3 close as Drop (C-b, as first triaged), with what was learned in #258's closing comment.
- **L-h** A catalog key that cluster K finds missing (a template-built key with no entry) is a live bug: the builder adds the entry in English (matching its neighbours), its Korean goes to #295, and the PR names it.
- **L-i** GitHub writes (the PR, the issue comments and closes, the #295 additions) are the controlling session's, not the builders'. The PR opens once the branch's final review has passed; the comments and the #295 additions follow the merge, on the owner's word.

## Cluster W. Messages say what happened

1. **#301.5 The press's cycle-end refusal names its days.** Today a press refused because the cycle would end shows `ibErr.ib-cycle-end-blocked`, which ends "Settle them first:" with nothing after it: `DayRefused` in `apps/server/src/domain/ib/confirm-checked.ts` and `apps/server/src/domain/ib/confirm-checked-assumed.ts` carries the code only. The refused key carries the blocked days with their reasons (the `days` the cycle-end check already works out), and `ibPressErrorText` (`apps/web/src/components/ib/ibReviewAdapter.tsx`) adds one line per day with the reason words the cycle-end dialog already has (`WHY_KEY` in `apps/web/src/components/ib/cycleEndText.ts`). No new reason words; the press's other refusals do not change.
2. **#301.6 No "1 shares" on Telegram.** Every English Telegram catalog string that writes a share count followed by "shares" is reworded so it reads right for one share, for example with the orders' own `sh` ("{shares} sh"). Known ones: the take-profit lines (`packages/telegram/src/i18n-ib-take-profit.ts`); `ib-orders-early-*`, `ib-assumed-split`, `ib-assumed-split-owner`, `ib-assumed-split-emptied` and `ib-assumed-split-owner-emptied` (`packages/telegram/src/i18n-ib.ts`; the emptied lines are mostly read with one share); `sell-attributed-why-shares` (`packages/telegram/src/i18n-mr.ts`). The builder greps the catalogs for any other share-count placeholder followed by "shares" and lists them in the plan. The Korean (`주`) does not change; the web catalogs are not part of this.
3. **#297.5 Undo warns about deleted fills.** The Undo confirm (`apps/web/src/components/ib/IbSettleUndo.tsx`, `ib.undo.body`) gains one sentence for a settle whose `how` is `manual`. That covers "Edit and book" and the press's settle of an assumed day (`settleByHandLocked`), and no settle records whether it deleted fills, so the sentence is conditional: any fills this settle deleted do not come back with the Undo; book them again if they belong. Nothing deleted is stored.

## Cluster X. Near-free extras

1. **#297.16 The VR mark shows its order price again.** The VR mark text lost its "(order price …)" part: `markText` in `apps/web/src/components/vr/vrReviewAdapter.tsx` passes the order price only for an `impossible` mark, and the view's `MarkTag` (`apps/server/src/domain/pending-view.ts`) carries none. The VR mark carries the cited fill's order price and the text shows it as it did before the review page.
2. **#254.8 A newer refusal question starts clean.** `SplitCalendarRefusal` in `apps/web/src/pages/Settings.tsx` gets `key={board.data.refusal.token}`, so the "applied at the next read" line of an older question cannot survive onto a newer one.
3. **#292.1 The shutdown waits for the longest read in flight.** `shutdown` in `apps/server/src/main.ts` passes `drainReads` the longest of the current vision limit (read through `limitWithin`, which only bounds that settings read to 1 s) and the limits the reads in flight started with (`captureInflight.maxLimitMs()`). `drainReads` keeps its cap (`SHUTDOWN_WAIT_CAP_MS`, 8 s, in `apps/server/src/wire/capture-inflight.ts`). `apps/server/test/main-boot-order.test.ts` pins the shutdown code as text and changes with it.

## Cluster K. Typed Telegram keys (#266)

Today `t(code: string, …)` in `packages/telegram/src/i18n.ts` takes any string; an unknown key is sent as itself, so a renamed or removed key reaches the owner as a raw key in a Telegram message.

- Each area catalog (`packages/telegram/src/i18n-*.ts`) and `CATALOG` keep their object literals but are declared with `satisfies Record<string, MsgEntry>` instead of the `Record<string, MsgEntry>` annotation, so the keys stay literal types; `export type MsgKey = keyof typeof CATALOG`.
- `t(code: MsgKey, lang, params?)`. A key built from a template type-checks when the value it interpolates is a union of literal types. Where such a value is a plain `string` today, its source is typed as the union (preferred), or it is mapped through an explicit table. No `as MsgKey` or `as any` casts, with one exception: a code read back from storage or passed in as data (the digest's `n.code` in `packages/telegram/src/digest.ts`, and any other such boundary the builder finds) goes through one runtime guard, `isMsgKey(code)`, and keeps today's fallback (the code is shown as it is).
- Every text and every runtime behaviour stays the same, except a key found missing (call L-h); `bun run typecheck` becomes the check. A unit test pins `isMsgKey` and the fallback.
- Tests that index `CATALOG` with a computed or removed key (absence checks such as `CATALOG['split-recorded-other']`, loops over `Object.entries(...)` in `packages/telegram/test/i18n-*.test.ts`) stop compiling; they are rewritten without casts (a widening assignment to a `Record<string, MsgEntry>` variable, or `Object.hasOwn`, is fine).
- The doc home is "The Telegram catalog and the digest language" in `docs/agentic_dev/shared/web-shell.md`.

## Cluster D. Dead code

- #301.1: `FillOrigin.store`, its `if (origin.store !== undefined) throw e` branch and the one test that sets it (`apps/server/src/domain/ib/booking.ts`, `apps/server/test/ib-pending-confirm.test.ts`). The batch path's own `store` (the same file, used by the press) stays.
- #301.2: `bookIbFillLocked`'s `read` parameter, which no caller passes.
- #297.26: `PendingReview`'s `today` prop (`apps/web/src/components/pending/PendingReview.tsx`), which nothing reads, and its callers' argument.

## Cluster S. The smoke's flake (#258, #255.3), best effort

`scripts/e2e.ts` has failed three times in `checkPriceBars` on a first run (a check labelled "run at 08:03") and passed on the rerun; twice it came right after the full DB suite. The label is in four assertions (`scripts/e2e-price-bars-more.ts` step 6b, `scripts/e2e-price-bars-end.ts` step 9b, `scripts/e2e-price-bars-holds.ts` steps 12c and 13b), and the failing one was not recorded. The triage's guess, a hold and a split stored in the same second (`adjustedHoldSplit` in `apps/server/src/domain/hold-adjusted.ts` needs the split recorded strictly after the hold), is unlikely for CNDC: its `held_at` is stamped in step 5 and its split recorded in step 13, many runs later.

The builder, time-boxed: run the smoke right after the full DB suite a few times (or under load) and capture which assertion fails and why. If a cause is shown and the fix lies in the smoke (a controlled clock, a wait for a condition, a sorted read), fix it there and run the smoke several times again. If no cause is shown, or the fix would change production code, nothing changes (call L-g). Production keeps the recorded known limit C7, which the owner clears with "Start again".

## Cluster R. README draft (the owner's document)

- #257.3: `README.md` still says MR and VR books are not adjusted for a split (around lines 822 to 823 and 1029 to 1030). They are held at a split and read through the owner's answer; the draft corrects those lines and adds a short section on the split hold, its question, the run page's banner and `splitHoldFrom`, written from the agent docs of the MR and VR split pause.
- #148.12: the README says Telegram and the web word a failed read the same way (around line 593); the time-out lines differ after the dash (`capture-vision-timeout` against `upload.visionTimeout`). The draft says what each shows.

## Bookkeeping

- The decisions file is committed with this design. The PR body closes the sixteen issues (#258 too when S falls back, call L-g); after the merge each gets one comment pointing to the decisions file (and to the PR for its built items). Who writes to GitHub, and when: call L-i.
- The new and changed Korean strings are added to #295 after the merge.

## Order of work

One branch, one PR (L-e), commits in this order: the design and the decisions file; cluster D; cluster W; cluster X; cluster K; cluster R; cluster S last, since it is best effort. Each behaviour change updates its topic file in the same commit (`AGENTS.md`), and the design record gets one line for this design and its decisions file. Implementation by subagents; a final review over the whole branch.

## Testing

- W: the refusal lists each blocked day with its reason (web adapter test and the server's refused key); the reworded strings (catalog tests); the Undo text for a `manual` settle and not for others.
- X: the VR mark text with an order price; the refusal component remounts on a new token; the drain gets the longest limit.
- K: typecheck; the unit test of `isMsgKey` and the fallback.
- S: the failing assertion and its cause shown before any fix; then the smoke run several times, at least once right after the full DB suite.
- The whole branch: `bun test`, `bun run typecheck`, the DB suite with `TEST_DATABASE_URL`, and the e2e smoke.

## Left to the builder

- The exact English wording of W's strings, in the catalogs' style, and a first Korean version for #295.
- How the refused days travel to the web (field names), as long as the press's other refusals stay as they are.
- The smoke's way of separating the two writes.
- The README draft's wording and where its section sits, as long as it follows the agent docs.
