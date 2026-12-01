# Infinite Buying: keep a screenshot, and the IB Vision review page — Design

Date: 2026-12-01
Status: draft for the owner's approval
Size: a small change (it mirrors what mean reversion has)

## Intent and why

When the vision model misreads a broker screenshot, the owner corrects the fill or rejects it.
For mean reversion the app then offers to keep the screenshot, and the Vision review page lists
the kept ones with what was read next to what was booked, so that a pattern of misreads can be
noticed. Infinite Buying has neither: an IB screenshot is deleted when its last waiting fill is
decided, an edited waiting fill forgets what was read, and `#/ib/vision-review` says "not
available yet". This gives IB the same two things.

## Goals

1. A waiting IB fill remembers what the vision model read, whatever the owner edits afterwards.
2. When the owner confirms a waiting IB fill whose values differ from what was read, or rejects
   one, a prompt offers to keep the screenshot or discard it (the prompt mean reversion shows).
3. A kept screenshot is not deleted when its last waiting fill is decided.
4. `#/ib/vision-review` lists the kept IB screenshots, newest first, each with every fill that came
   off it: read against booked, the outcome, and a delete action.

## Non-goals

- Value Rebalancing. Its Vision review stays "not available yet" (see Approaches).
- A keep prompt on Telegram: IB fills are not confirmed or rejected there.
- A keep prompt on "Confirm all as expected": it never keeps. A screenshot some other press kept
  stays kept.
- The order price and the label in the review: the page compares side, shares, price, fee and
  date, as mean reversion's does.
- Keeping screenshots that produced no waiting fill (a duplicate, an unreadable picture).

## Anti-goals

- A kept screenshot deleted by a later decision, by "Confirm all" or by the start-up sweep.
- Database growth nobody asked for: nothing is kept without a Keep press, and everything not
  kept is deleted as today.
- The mean-reversion page listing or deleting an IB screenshot, or the reverse.
- A confirm that books differently because of the keep choice: keeping never changes what is
  booked or refused.

## Approaches

1. **Mirror mean reversion with IB's own tables** (chosen). Read values frozen on
   `ib_pending_fills`; one frozen record per decided fill in a new `ib_vision_reviews`; the keep
   flag on the shared `capture_images`, which already has it; IB routes; the existing page
   components. It follows the rule that strategy tables carry a prefix and touches nothing of MR.
2. **One shared review table with a strategy column.** Rewrites `mr_vision_reviews` and its
   repository, tests and boot repair for no gain to the owner, and breaks the prefix rule.
3. **All three strategies at once.** VR lacks the same two things, and its pending panel is a
   near copy of IB's (#178). It doubles the work and was not asked for; with approach 1 in place
   VR becomes a repeat of this change.

## How it works

**What was read.** `ib_pending_fills` gains `detected_side`, `detected_shares`, `detected_price`,
`detected_fee`, `detected_filled_on` and `detected_at`, written once by the intake with the values
the row starts with. For a row whose date was not read, `detected_filled_on` is the day the
intake gave it; `date_read` already says that it was not on the screenshot. An edit never touches
these columns. Rows from before this change have `detected_at` null and never count as edited.
Migration `0026`.

**Edited** means: the owner changed something. A waiting row is edited when it has `detected_at`
and its side, shares, price or date differ from the values it started with, or its fee does (a
fee typed or cleared; both empty is no difference). A row that arrived without a date and was
confirmed on the day the intake gave it is not edited. The list of waiting rows carries `edited`
for each row.

**The prompt.** On the web, Confirm on an edited row and Reject on any row first show the keep
prompt (`KeepImagePrompt`, with mean reversion's texts). Closing it cancels the action. Confirm on
a row that is not edited asks nothing. A row whose screenshot is already gone (`hasImage` false)
asks nothing.

**The requests.** `POST …/pending/:pid/confirm` and `POST …/pending/:pid/reject` take
`keepImage: true` in their body; anything else is "do not keep". `seen` on a confirm is unchanged.

**The frozen record.** Each decided row gets one row of `ib_vision_reviews`: run, capture, the
waiting row's id (unique), ticker, outcome (`confirmed` or `rejected`), the five read values, the
five final values (the booked fill's, with the fee as booked; null for a reject), `edited` and
`fee_overridden` (the row's fee differed from the read one when it was confirmed: the page
highlights a fee, or calls it automatic, from this flag). The read date is recorded as empty when
`date_read` is false. The record is written in the same transaction as the decision, by `confirm`,
`confirmMany` and `reject` of `ibPendingRepo`.

**Keep and delete.** Keeping sets `capture_images.keep` for the row's capture inside the
decision's transaction, so a confirm that is refused (`ib-settle-first`, `ib-pending-changed`)
keeps nothing; the flag is only ever raised. When the last waiting row of a capture is decided
(`dropImageIfDone`): a kept capture keeps its image and its frozen records; any other has its
image and its frozen records deleted. `dropImageIfDone` only logs a failure and leaves the rest
to the start-up sweep, so the sweep also removes the IB records of an image it deletes.

**The page.** `GET /api/ib/vision-reviews` answers the kept captures that have IB records, newest
first, capped at 1000, in the shape of `GET /api/vision-reviews`. `DELETE
/api/ib/vision-reviews/:captureId` discards a kept IB capture (image and records); a capture that
is not kept or has no IB record is 404. The image comes from the existing
`GET /api/captures/:id/image`. `#/ib/vision-review` renders the existing Vision review page
components against those routes; the run link goes to `#/ib/<id>`.

**Mean reversion's routes** change so that the two pages stay apart: `GET /api/vision-reviews`
caps at 1000 kept captures that have MR records (today it caps over every kept capture and
filters afterwards), and `DELETE /api/vision-reviews/:captureId` answers 404 for a kept capture
that has no MR record (`captureImageRepo.discard` deletes MR records only).

## Issues fixed on the way

They touch the same files and are small:

- #173: the reply to a screenshot counts the possible duplicates the list would show (the marks
  for booked fills the app cannot tie to one order), in the Telegram reply and the upload dialog.
- #177, three wordings: "1 that differs from the order"; the "may have been booked" line no longer
  claims the list was read; the "already confirmed or rejected" text no longer says to reload.
- #179, one item: the demo seed uploads real pictures (a sample from `resources/trade_images/`),
  so a kept screenshot can be looked at; run G gains one kept screenshot with an edited fill.
- #181, one item: the sent orders of a day are read without the two large log columns.

## Left to the builder

- Whether `ib_vision_reviews` sits in `schema-ib.ts` and its repository in
  `repos-ib-pending.ts` or a file of its own (the ~300-line limit decides).
- How much of `pages/VisionReview.tsx` is shared by a prop and how much is a thin IB page.
- The operator smoke's step: an edit, a confirm with keep, the page's entry (read against booked,
  `edited` true), a sibling rejected without keep staying listed, the delete; and a screenshot
  decided without keep leaving no record.
- `AGENTS.md`, `README.md` and the followups file.
