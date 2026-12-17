# IB queue cleanup: one pass over the open Infinite Buying items — design

Date: 2026-12-17. Branch `feat/ib-queue-cleanup`, from `main` at `801c8de0` (#296 merged). Owner: the app's single user. Every item's disposition: `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`.

## Intent

The open IB queue held about 195 items in 27 issues, most of them written before #296 ("Confirm checked") replaced IB's per-row Pending tables, "Confirm all as expected" and the per-day assumed tables with one two-sided review. The owner started ruling on them one by one and stopped:

> "I can't go through every detail. Considering the massive changes since these were filed, see the holistic view and 1. ignore issues irrelevant or doesn't make sense anymore 2. come up with simple fixes that can solve many of the problems together 3. lean toward user's manual intervention if logic is getting complicated. While doing this, already established specs can be simplified or modified."

The idea behind the whole pass is that since #296 nothing is booked without the owner's tick, and he sees every waiting screenshot row beside every booked fill of its day before he presses. Many old items guarded against the app booking the wrong thing on its own; now the app can stop being clever in rare cases, show what it sees, and leave the act to him. Assumed fills are placeholders until he settles the day from his broker anyway.

## Goals

- Close the IB queue down to a short list of real work: six fix clusters, a handful of small items done as they are, four written principles in place of about 60 "decide later" items, and seven owner checks.
- Fix the possible-duplicate marks and labels of IB screenshot rows so that they follow what the owner can see (#174, #260's copies), including one quiet loss found during the pass.
- Leave one way to book IB fills on the web: the review and its press.
- Record every item's fate in one committed file, and close or tick the GitHub items against it.

## Non-goals

- VR and MR items (they have their own issues); #295's wording review beyond adding the new Korean strings to it.
- New mechanisms for rare cases: delivery tracking, send claims, cross-write transactions, split debouncing, a reopen of a closed run. These become written principles (Cluster 6) or manual actions.
- Tests or smoke stories for code that does not change; a test comes with the next behaviour change to that code.

## Anti-goals

- Anything that books, deletes or clears a fill without the owner's tick.
- A new question on Telegram.
- A migration, unless a cluster cannot be built without one (none is expected).

## Approaches considered

1. **Rule on each item** (the earlier path: a 45-call accept batch, five questions, four SIMPLE waves, ten design topics). Thorough, but the owner cannot read every item, and many items describe screens #296 removed.
2. **Build the design topics T1 to T10 of the 2026-12-14 reassessment** (write atomicity and send claims, delivery records and retries, a pending-splits view, VR-style IB marks, one rule set per write path, and so on). Each is a project with new state; most guard rare cases the owner can see and fix by hand.
3. **One holistic pass (chosen):** drop what #296 or time made moot, fix root causes in a few small clusters, write four principles that cover the rare cases, and hand the rest to the owner's visible manual action. It removes logic rather than adding it, which is what the owner asked for.

## The owner's decisions

1. #174.2: a midday take-profit must not mark the day's other sells. It is one of the day's sent orders.
2. #174.3: a fill booked from another waiting row does not mark a waiting row (the intake already judged two rows that both wait to be two fills).
3. #174.4: a row with no order price takes the free order of its side and shares before it reads "already booked".
4. Remove the web "Filled as assumed (N days)" button; Telegram's button stays.
5. An early sale that stops counting after Telegram's settle, "Filled as assumed" or a correction is written; the day shows its `misfit` flag with "Edit and book", and no new ask is built.
6. Stop going item by item; the three rules quoted in Intent govern the rest.

## Calls made here (the owner heard them and did not object)

- **C-a** #174.3's rule covers every fill booked from a screenshot, so #174.1 and #174.5 close with it.
- **C-b** Items that are only about tests, smoke stories, code layout or naming are dropped.
- **C-c** The "first live day" and "first look in a browser" checks are closed as covered by daily use; the owner files an issue when something looks wrong.
- **C-d** An agent drafts one README update (the six stale spots plus #296's Pending tab); the owner reviews it.
- **C-e** A split the recorder can never record (#236.1) is accepted until it happens once, then fixed with the real case at hand.
- **C-f** The Korean of `ib.splitAssumed.named` goes to #295's native read.
- **C-g** (found during the pass and while planning; the owner chose "Keep them apart" on 2026-12-17) A look-alike row is never cleared against a fill it may not be: see Cluster 1, rule 4.
- **C-h** The four wave-1 questions settle as the 2026-12-14 defaults: #143.11 keeps "store the reference, then check the block"; #247.1 keeps `goneBefore` active-only; #251.7 joins principle P3; #161.46 keeps the existing not-checkable note.
- **C-i** (from the builder check) #185.5 is one shared rule, not an IB check: the Vision review's `discard` (`apps/server/src/db/repos-vision.ts`) refuses while any strategy still has a waiting row of that screenshot, the same image rule `sweepOrphans` already applies. MR and VR get the refusal too.
- **C-j** #142.1 clamps the fill dialog's default date to the latest cycle's start, unless that start is after today (`apps/server/src/domain/ib/view.ts`; as built, ruled during part C: the first cycle's start, as this call first read, would let the default fall before the cycle `landing` refuses an earlier date for); a take-profit typed before that day's close keeps needing its date set by hand (a fill is not typed before its close, by design).
- **C-k** #260.10: an emptied fee in "Edit and book" stays empty while the owner edits, and on save an empty fee means the automatic fee, as everywhere else in the app (`IbPendingRowDialog`); a fee of zero is typed as 0.
- **C-l** #142.3 is dropped because #296's decision 17 already stops a third decimal as it is typed in the cash dialog (`limitDecimals` in `IbCashDialog`); a space after the sign is harmless.

## Cluster 1. IB screenshot marks and labels follow what you can see

Files: `apps/server/src/domain/ib/pending-dups.ts`, `apps/server/src/domain/ib/pending-labels.ts`, the IB view (`apps/server/src/domain/ib/pending-view.ts`) for rule 4.

1. **A fill booked from a screenshot marks nothing later.** `currentMarks` and `looseMarks` leave out booked fills whose `source` is `capture` (`IbBookedFill` gains `source`). Labels still count those fills: `answerOrders` still sets their orders aside, so a real re-read still reads "already booked". The intake's stored mark (`dup_price`, from `matchIbFills`) is unchanged, so a re-uploaded screenshot is still caught when it comes in. Typed and assumed fills still mark. Decision 14's explained mark (confirm-checked spec) holds as before, narrowed in IB by rule 4: only a fill the owner typed (source `manual`, no order price, no settle record, so not an "Edit and book" fill) explains a mark, and never a fill that looks like the row. Closes #174.1, #174.3, #174.5, #260.1, #260.3, #260.5.
2. **Booked fills are tied to the sent orders before the close.** When a day has sent orders but no stored close (`IbDayExpected.checked` false, `rows` null), `looseMarks` builds the matched orders from `day.orders` with no outcome, as `labelUnchecked` already does, and runs `answerOrders`; only the fills it cannot tie are loose. "Every booked fill is loose" stays only for a day with no sent orders. Closes #174.2, #260.2.
3. **A row with no order price takes a free order first.** In `labelDay`, after the existing passes and before the "already booked" pass, a row with no order price that is still unlabelled takes an unanswered, unused order of its side and shares whatever its outcome, as `differs`, and books with that order's kind (the existing take-profit pass is the first case of this rule). It reads `already-booked` only when no such order is left. Closes #174.4, #260.4.
4. **Look-alikes stay apart unless the app can tell** (owner, 2026-12-17: "Keep them apart"). In the IB view a waiting row and a booked fill that look alike (the same side, shares and price, and the same fee where the row read one) while an order price is missing on either side are never paired, in any step of the pairing, unless the fill is one the owner typed with no order price (decision 14's typed fill), which still pairs `same` and is cleared. Today such a pair is `same` (`identical`, `packages/core/src/pending-pairing.ts`) and the next press of the day clears the row without booking it, which loses a real fill quietly in two cases found while planning: two equal rows booked in two presses (the second pairs with the fill booked from the first), and a row whose look-alike sibling the intake dropped against an assumed or "Edit and book" fill (the main and the average LOC buy filled at the same close, read from a 기간체결 screenshot). With the rule the row is `new`: beside a fill booked from a screenshot it is unmarked (rule 1) and New books it; beside an assumed or "Edit and book" fill the mark that fill gives makes it hand only, and the owner ticks it to book a second fill or rejects it. Pairs with equal known order prices, and pairs that only resemble each other (another price or shares), pair as today; the pairing core's rules for MR and VR are unchanged. A market order counts as a known order price (owner, 2026-12-17: "Market matches market"): when both the row and the fill are market orders (an order price of exactly 0, such as a MOC sell and its assumed fill), they pair as equal known order prices (`same` when identical, and cleared); a row or fill with no order price at all still stays apart. How the IB view keeps the pair apart is the builder's choice.

Docs: `docs/agentic_dev/strategies/ib/capture.md` (the possible-duplicate mark, loose booked fills, how a checked day's rows take its orders, and the Known limits lines these remove), `docs/agentic_dev/strategies/ib/confirm-checked.md`. Size S to M. Risk: low; the worst case is a waiting row no longer held back, and it still shows beside the fill it resembles.

## Cluster 2. One way to book IB fills on the web

- Remove the IB single-confirm route `POST /api/ib/runs/:id/pending/:pid/confirm` with `confirmIbPending`, `parseSeen` and `IbSeen` (`apps/server/src/domain/ib/pending.ts`, `apps/server/src/http/routes/ib-pending.ts`), the web client's `confirmPending` (`apps/web/src/api.ib.ts`), and the list's `settledByHand` field (`apps/server/src/domain/ib/pending-list.ts`). No web component and no Telegram path calls them.
- Remove the web "Filled as assumed (N days)" button from `apps/web/src/components/ib/IbPendingPanel.tsx` (owner decision 4) and its count. Telegram's button and `settleAsAssumed` stay. If the HTTP route behind the web button has no other caller once the scripts move, remove it too.
- Move the e2e, smoke and demo scripts that use these onto the press (`scripts/e2e-ib-capture.ts`, `scripts/e2e-ib-capture-keep.ts`, `scripts/e2e-ib-candles-more.ts`, `scripts/demo-seed-capture.ts` and any other the builder finds).
- An early sale that stops counting after a Telegram settle, "Filled as assumed" or a correction is written and flagged `misfit` (owner decision 5); no `rebookLater` or `alsoFills` on those paths.

Spec change: calls 1 and 5 of `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D-IB8, D28) no longer hold for IB on the web; VR's single-confirm route is not touched. Docs: `docs/agentic_dev/strategies/ib/pending.md`, `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md`. Closes #260.11; #244.2, #260.6, #242.5 and #242.6 close as manual. Size M, mostly moving scripts.

## Cluster 3. The Fills tab shows what was recorded

Add two columns to `apps/web/src/components/ib/IbFillsPanel.tsx`: the place in the day (`IbFillDto.dayPart`: before, at or after the close) and the order price (`IbFillDto.orderPrice`), as `VrFillsPanel` shows it. A wrong place is fixed with the existing Edit and its "Filled after the close" box. New en/ko keys are added to #295. Closes #260.7, #200.10, #260.15; #202.5 becomes manual. Size S.

## Cluster 4. Messages say what happened

Each text is chosen from the facts at hand instead of the common case: `ib-market-closed` when some runs were served (#251.12); `ib-orders-early-booked` after a complete take-profit (#242.10); the split-gone message's "waited for" and its double line (#238.5); the Korean `{ownerOn}로` to `{ownerOn}자로` (#238.8); the "older splits" line when runs cannot be listed (#236.3, `apps/server/src/wire/split-notice.ts`); `'?'` placeholders, raw kind codes and `chunk` on a line over 4000 characters (#143.14); a sell-out that needs buys not counted yet (#244.3, `ibErr.ib-negative-shares`). Files in `packages/telegram/src/` and one web key. Every new or changed Korean string goes to #295. Size S to M.

## Cluster 5. Split checks stop asking and fetching for nothing

- A run whose latest cycle ended with no funds no longer makes every split pair on its ticker ask (#228.13): compare the end before and after the merge in `split-merge-run.ts`.
- `dueSplits` (`apps/server/src/market/split-group.ts`) applies the hourly retry to reported pending days too (#236.2).
- A hold release forces the orders message when the owner was told to cancel his orders (#228.10).
- `MARKET_CLOSE = '16:00'` in `apps/server/src/pipeline/split-hold-jobs.ts` becomes `sessionCloseOf` (#251.11).

Size S.

## Cluster 6. Four principles, written once (docs only)

Each goes into the "Known limits" of the topic file that owns its area, links the followups files that list the cases, and the items close on GitHub against it:

- **P1 Assumed fills are placeholders** (`docs/agentic_dev/strategies/ib/assumed.md`): the app assumes from stored closes, highs and candles only until the owner settles the day from his broker; where the data leaves a case open the day shows uncertain or flagged and he books it.
- **P2 Telegram is best effort** (`docs/agentic_dev/strategies/ib/telegram.md`): the Orders tab shows each day's delivery and has Resend; no further delivery tracking is built.
- **P3 One server, one owner** (`docs/agentic_dev/shared/runs-and-locks.md`): a crash between two writes, or a race measured in seconds, is fixed by hand (resume the run, answer again, Resend); `makeInTransaction` is the tool when such code is touched anyway.
- **P4 Rare split oddities are the owner's to answer** (`docs/agentic_dev/strategies/ib/splits.md`).

The README draft (call C-d) goes in the same PR. Size S.

## Small items done as they are

- With Cluster 1 and 2: #247.3 (a row dated after a closed run's close is greyed `run-closed`), #185.5 (call C-i).
- With Cluster 3 (web): #260.10 (call C-k), #260.12 (the not-counted-yet line once), #260.13 ("Open Pending" scrolls to the tab), #260.14 (focus on each dialog step), #260.17 (the dashboard's IB link opens the run's Pending tab), #142.4 (the fill dialog cannot be dismissed while a save runs), and #297's "—" date of `ib-rebook-ends-next-cycle`.
- With Clusters 4 and 5 (server): #240.7 and #228.19 (a fixed clock in the `/status` tests), #221.7b (check a closed run before `readLocked` in the take-back, verified first), #161.27 (`assumedSplits` filtered by the row's day in `log-check.ts`), #142.1 (call C-j), #142.11 (the IB run create stores the ticker through `normTicker`, `apps/server/src/domain/ib/runs.ts`).

## Order of work

0. **Bookkeeping** (no code): tick or close on GitHub every item the decisions file marks Drop, Accept, Manual or moot, with one comment per issue pointing to the decisions file; add the new Korean strings and `ib.splitAssumed.named` to #295.
1. **PR A, IB pending (server):** Cluster 1, Cluster 2, #247.3, #185.5. Money-relevant: an Opus review.
2. **PR B, web:** Cluster 3 and the web items above. A short UX look.
3. **PR C, messages, splits and small server fixes:** Clusters 4 and 5 and the server items above.
4. **PR D, docs:** Cluster 6 and the README draft.

B, C and D do not depend on A and may run in parallel in their own worktrees. After them, what is left in IB is the seven owner checks (five read-only production queries in one sitting, the first live pre-market split jump, ticking #190 and #194) and #295's Korean read.

## Left to the builder

- How Cluster 1's rule 4 keeps the pair apart; which tests pin rules 1 to 4 (the existing label and mark tests change where they pinned the old marks).
- Whether the HTTP route behind the web "Filled as assumed" has another caller.
- The wording of the new texts (Korean reviewed in #295).
- Splitting any file that would pass its size cap.
