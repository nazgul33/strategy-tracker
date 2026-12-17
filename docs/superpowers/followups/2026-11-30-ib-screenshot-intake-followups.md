# Infinite Buying screenshot intake — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-11-30
Branch: `feat/ib-screenshots` (on top of `187d261`, which holds plan 2 as PR #162)
Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 3 ("Screenshot intake for IB") and way 3 of Part 2 ("Settling a day")
Plan: `docs/superpowers/plans/2026-11-30-ib-screenshot-intake.md` (plan 3 of 3; with it the whole spec is built)

## What the branch does

- **A broker screenshot can be handed in for an Infinite Buying run.** On the web: "Upload
  screenshot" on an IB run's page (for that run, whatever its status) and on `#/ib/pending`
  (for the strategy: the active IB run on the ticker). On Telegram: the strategy question has a
  fourth button, IB, and a photo pinned by its caption to an IB run is read for that run.
- **Nothing from a screenshot is booked by itself.** Its fills wait as rows of
  `ib_pending_fills` on the run page's Pending tab until the owner confirms or rejects each.
  Waiting rows hold nothing: no job, no order computation and no cycle step reads them.
- **Each waiting fill is labelled** against the orders the app sent on its day, what the day's
  close implied for them, and the fills already booked for that day: as expected, differs,
  already booked, not expected, no orders, not checked yet. Labels are computed on every read.
- **A waiting fill is checked for duplicates when it arrives and again whenever the list is
  read**: against fills that equal it, and against booked fills the app cannot tie to one sent
  order (a day typed as one total).
- **Confirm** books the fill under every check of a typed fill, with the kind of the order it
  matched. As a typed fill does, it settles its day while it is there, unless it is the
  take-profit fill. **Confirm all as expected** books the fills that need no second look, one
  day at a time, a day whole or not at all. After either, changed orders are sent to Telegram.
- **Counts.** The Pending tab, the run page's banner, the runs list, `#/ib/pending`, the
  dashboard's waiting figure and `/status` count waiting fills next to the days to settle.
- **The buttons of the Telegram strategy question go away once one is pressed.**
- **The operator smoke** runs the story on a third IB run; **a demo seed**
  (`bun scripts/demo-seed.ts`) builds a database for looking at the IB pages in a browser.

## Deploy notes

- **Migration `0025_ib_pending_fills.sql` is applied at start-up.** It creates
  `ib_pending_fills` and adds `ib` to the answers of `capture_choices`. It changes no existing
  row. Take the usual database backup before the first start.
- **No new environment variable and no new setting.** The vision time limit of the Settings
  page applies to IB screenshots as to the others.
- **A strategy question that is open in Telegram when the new version starts** still has its
  old three buttons; they work, and they are taken off on the press.
- **Days typed before this version as one total per side.** The first screenshot that covers
  such a day shows its fills as possible duplicates and "Confirm all" leaves them: reject them.
  The Telegram reply and the upload dialog still count them as "as expected" (see Known
  limits).
- **Nothing here has been looked at in a browser, and the bot was not run against Telegram.**
  The unit suites, the database suites and the operator smoke cover the server; the web is
  covered by component tests on hand-written fixtures. Before relying on it, look at the
  demo seed's run G (the list is in the pull request's test plan), and send one real photo to
  the bot to see the fourth button and the buttons going away.

## Where the build departs from the design

The plan's head lists these with their reasons; this is the list for the owner.

1. **A confirm writes no settled mark.** The design has a mark `capture`. As plan 2 decided
   for typed fills, the confirmed fill settles its day only while it is there; deleting it on
   the Fills tab puts the day back on assumed fills.
2. **A confirm can answer "settle the earlier days first"** (`ib-settle-first`), as a typed
   fill can since plan 2.
3. **After a confirm or "Confirm all", changed orders are sent to Telegram** (the design: a
   note and the resend button), as plan 2 does after every settle on the web.
4. **"Confirm all" books by day, oldest first; within a day the fills of limit orders first,
   then buys, then sells** (the design: buys before sells, oldest first).
5. **A sixth label, "already booked", and labels that read the day's booked fills** (the
   design: five labels that do not depend on whether the day is settled). Without it, fills
   that waited while their day was booked with "Filled as assumed" stayed "as expected" and
   "Confirm all" booked them on top.
6. **The Pending tab shows a day's screenshot fills in their own table under the day's
   orders**, each naming the order it matches, instead of one merged table.
7. **The possible-duplicate mark is worked out again whenever the waiting fills are listed**
   (the design: once, at intake). A fill typed by hand after the screenshot arrived marks the
   waiting fill that equals it; a booked fill the app cannot tie to one sent order (no order
   kind, no order of its kind left for it, or another share count than its order) marks every
   waiting fill of its day and side. "Confirm all" leaves marked fills.
8. **"Confirm all" books a day whole or not at all**, each day under one hold of the run lock
   with the day read again there (the design: fill by fill). A refusal lists every fill of
   that day and leaves the day on its assumption.
9. **A single confirm is refused when the fill changed since the page showed it** (409
   `ib-pending-changed`): the web sends the label, the matched order's kind and the mark it
   showed, and the server compares them under the lock. The design has no such refusal.
10. **A fill of a day that is not checked yet names its order** (the design: none), so that a
    take-profit fill confirmed before the close is booked as one and the rest of its day stays
    assumed. A sell with no order price whose shares equal the take-profit order's is matched
    to it ("differs" when the day's high did not reach it).
11. **The buttons of the strategy question are taken off once pressed** (the owner's addition
    during planning). Only those: the buttons under an IB orders message and mean reversion's
    Yes / No stay.

Decided by the controller during the build, for the owner to overrule:

- **After "Edit and book" left an order out as not filled, a later screenshot fill for that
  order is still booked by "Confirm all"** when the day's close says it filled. The screenshot
  is taken as the better evidence. The alternative: "Confirm all" leaves every fill of a day
  settled with "Edit and book".
- **The line "Confirming a screenshot fill replaces this day's assumption" is shown only where
  it is true**: not when every waiting fill of the day matches the take-profit order, and not
  on a day the app could not assume.
- **A fill that "Confirm all" will leave says so on its own row** ("Not booked by "Confirm all
  as expected"; decide it yourself."). The design has only the summary after the press.

## Known limits

- **The reply to a screenshot does not count the day-total marks.** For a day already booked
  as a total, the Telegram reply and the upload dialog say "2 as expected" and no possible
  duplicates, while the Pending tab marks both and "Confirm all" leaves them. The count is
  made in `domain/ib/capture.ts`, where the day's orders and booked fills are already loaded.
- **A confirm by hand can mark the rest of its side.** After a "not expected" fill or a
  partial fill (7 of an order of 12) is confirmed by hand, the app cannot tie that booked fill
  to one order, so every other waiting fill of that day and side is shown as a possible
  duplicate and "Confirm all" books none of them. Press "Confirm all" first, then decide the
  rest by hand. The same holds for one typed fill with no order kind on a ladder day.
- **A whole-day refusal names every fill of the day with one fill's code.** A fill read with a
  price of 0 is "as expected" (labels ignore prices); "Confirm all" then refuses it and the
  good fills of its day with "invalid price". The owner finds the bad one by eye.
- **Marks before the close come and go.** On a day whose close is not stored yet, every booked
  fill marks the waiting fills of its side. A take-profit fill booked at midday so marks that
  day's other sells until the close is stored. (changed by the IB queue cleanup, rule 2: booked fills are tied to the sent orders before the close, so a midday take-profit no longer marks the day's other sells; `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`)
- **A confirm sent without what the page showed books as before.** Only the web sends `seen`;
  a script calling the route without it is not protected against a stale view.
- **Two equal fills with no order price, confirmed one at a time:** the second shows as a
  possible duplicate and needs a deliberate confirm. "Confirm all" in one press books both.
- **A fill with no order price meant for an unfilled order of the same side and shares** reads
  "already booked" once the filled order of that side and shares is booked.
- **A "differs" fill can take the kind of an order that was never placed** (an order outside
  the acceptance range): the kind is still the right one for the settled rule.
- **After the owner edits a fill's date onto another fill's with the same order price**, one of
  the two is shown as a possible duplicate.
- **A fill dated after today is never "as expected"** (no close is stored for a future day), so
  "Confirm all" leaves it; its Confirm button is disabled until the date is corrected.
- **An error that is not a refusal during "Confirm all"** (a database failure) answers 500 and
  sends no orders, although earlier days may be booked. The page says some may have been
  booked and reads again; the Orders tab's "differs from the orders sent" note offers the
  resend.
- **A store that fails after a cycle was reopened** for a fill dated in the previous cycle
  leaves the empty latest cycle row removed; the next read opens it again (as for a typed
  fill).
- **When the reply to an unreadable press cannot read the queue either**, it says "press the
  button again" without buttons; the next message to the bot brings the question back.
- **Screenshot dates are read as New York dates**, as for VR. A broker that dates fills in
  Korean time shows a fill a day late for part of the session; the row can be edited.
- **Korean wording copied from VR's texts** keeps VR's terms: the shared Confirm button says
  "확인" next to "확정" in the new texts; "거부됨" for rejected next to "반려"; "반영" for booked
  next to "기록". The English "1 that differ from the order" is not singular.
- **`maybeBooked` says "The list was read again" before the read**, and `ib-not-pending` says
  "Reload the page" although the page has read again.
- **On `#/ib/pending` "Go to pending" stays on the list**; the result line links to the run.
- **The "Filled as assumed" question does not mention waiting screenshot fills** of those
  days; they turn "already booked" afterwards and are rejected one by one.
- **An uncertain order shown outside a listed assumed day** always reads "not reached in the
  regular session", also when no high is stored for that day.
- **The demo seed's screenshots are not images** (the uploaded bytes are a file name), so the
  screenshot link of run G shows a broken picture.

## Deferred follow-ups

Code:

- Count the day-total marks in the intake's answer (`possibleDuplicates` and the label counts
  of `ingestIbCapture`), so the reply agrees with the page.
- `ibDayLogRepo.latestForDate` reads the two MEDIUMTEXT columns for every day on every list
  and confirm; only `orders_json` is needed (`listSent` already selects columns).
- A whole-day refusal could name the fill the check failed on.
- `dropImageIfDone` repeats VR's helper line for line; VR's and IB's pending panels, dialogs
  and confirm-all summaries on the web are near copies. Share them, and port IB's guards (the
  ref guards, the busy state shared with the settle buttons, the 409 path) to VR.
- VR's "Confirm all" has the day-total hole this branch closed for IB (the matcher needs equal
  shares).
- Give a waiting fill an editable order kind, so that a fill the labels cannot match (a
  take-profit fill with other shares and no order price) need not be rejected and typed.
- Sections for days outside the assumed days come after all assumed days, not in date order;
  the assumed days' empty note shows above the rows while the list loads.
- Row buttons (Edit, Confirm, Reject) have the same accessible name on every row, and focus
  falls to the page when a decided row disappears (both as VR).

Tests:

- One contract suite run against both the fake and the real `ibPendingRepo`, instead of two
  copies that can drift; the fake's tests lack a few assertions the database tests have.
- `insertMany` on the real repository has no rollback test.
- The kind a confirm books is taken from labelling all waiting rows of the day; no test tells
  that apart from labelling the row alone.
- The dashboard's waiting figure for an IB run with no cycle row is not pinned.
- Two HTTP capture tests each leave one store unchecked (`http-captures.test.ts`), and
  `capture-route-ib.test.ts` hard-codes the fakes' ids.
- The smoke does not run: a stored possible-duplicate mark (it is 0 everywhere), "not checked",
  IB's changed matcher cell on a ladder day, the resend after "Confirm all", a duplicate after
  its rows were decided, a confirm that ends a cycle. Each is unit-tested.
- Fixtures repeated across test files (`ZEROS`, `books()`, the all-zero label counts, the
  foreign-run row); `db-ib-pending.test.ts` never deletes its rows from `st_test`.
- Files at the size limit: `http-ib-runs.test.ts` (339), `apps/web/src/pages/Dashboard.test.tsx`
  (344), `http-captures.test.ts` (300), `scripts/e2e.ts` (300),
  `apps/web/src/pages/IbRun.test.tsx` (300), `http-fakes.ts` (294).
- No test ties a list built by the server to the web's types; the web fixtures are written by
  hand. The smoke does not drive the web.

Documents:

- The task bodies of the plan are as first written; its head and Global Constraints are
  current (the head says so).
