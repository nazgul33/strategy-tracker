# Shared: The pending review's layouts and accessibility
Scope: how the web draws a group and a line of the review view MR, VR and IB share: the wide layout of three columns, the narrow layout of one card per line, the width where one turns into the other, what a narrow screen changes besides, and how every box, button and link is named for a screen reader and reached by the keyboard.
Read with: [pending-review-web.md](pending-review-web.md) (the view, its ticks, buttons, footer and press), [pending-web.md](pending-web.md) (the row links), [web-shell.md](web-shell.md).
Main code: `apps/web/src/components/pending/PendingReviewGroup.tsx`, `apps/web/src/components/pending/PendingReviewLine.tsx`, `apps/web/src/components/pending/PendingReviewSide.tsx`, `apps/web/src/components/pending/PendingReviewAssumed.tsx`, `apps/web/src/components/pending/useNarrow.ts`

The spec (D numbers below) is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. Every file named here by its bare name is in `apps/web/src/components/pending/`. A strategy's own columns, notes and links come from its adapter ([one adapter per page](pending-review-web.md#one-adapter-per-page-gives-a-strategys-cells-words-and-press)); what each strategy puts there is in its own web topic.

## A group and its lines
`PendingReviewGroup` draws the head (side badge or "IB day", ticker, weekday and date, the screenshot rows by shot, the counts by kind, the sort note, the group's own buttons, the adapter's `groupHead`), the band, the column heads, the lines, the why notes (keyed by their left row) and IB's rows (`ReviewNothing`, `ReviewReplaced`). A line holds the waiting row, IB's assumed order or MR's correction (left), the booked fill (right) and between them the kind badge, the note of what differs (for an assumed order, what the close says of it) and the outcome. A ticked left side turns green with a bar on its left edge, a ticked right side red with its figures struck through; the figures that differ on an `update` or `differs` line are highlighted; a `same` line is dimmed. A click or tap anywhere on a side toggles its box while the box is enabled, except on a control and inside the adapter's cells and links (`isOwnClick`).
- Code: `apps/web/src/components/pending/PendingReviewGroup.tsx` (`PendingReviewGroup`), `apps/web/src/components/pending/PendingReviewLine.tsx` (`PendingReviewLine`), `apps/web/src/components/pending/PendingReviewSide.tsx` (`ReviewSide`, `ReviewHeads`, `isOwnClick`, `sideTint`), `apps/web/src/components/pending/pendingReviewText.ts` (`differingFigures`, `whyText`)
- Tests: `apps/web/src/components/pending/PendingReviewGroup.test.tsx`, `apps/web/src/components/pending/PendingReviewLine.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D29, D32)

## The view is narrow under 960 px
`useNarrow` answers true while the window is under 960 px wide (`(max-width: 959px)`), and follows it as it is resized or turned. The spec's 768 px (D32, D33) is not used: the three columns need 880 px, and the page (its margins and the card around the view) has them from a 960 px window on; between 768 and 960 px the right column, with the delete boxes, would be off the screen. From 960 px the wide lines do not scroll sideways in the app; their least width of 880 px with a sideways scroll only guards a host narrower than the page. `NARROW_LINK` spells the same width in class names for the links, and the toolbar and footer use `min-[960px]:` classes, so one width decides everything below.
- Code: `apps/web/src/components/pending/useNarrow.ts` (`useNarrow`, `NARROW_LINK`), `apps/web/src/components/pending/PendingReview.tsx` (`PendingReview`)
- Tests: `apps/web/src/components/pending/PendingReviewNarrow.test.tsx`, `apps/web/src/components/vr/VrReviewNarrow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D32, D33)

## Wide: three columns
A line is a grid of three columns (`LINE_GRID`): the left side tinted with its box at the left edge, the middle 160 px, the right side plain with its box at the right edge. The band and the column heads sit on the same grid: left "Shot, Order, Filled / ordered, Fill, Fee" (IB: "Source, Order, Shares, Fill, Fee"), right "Order, Shares, Fill, Fee, From" (MR: "Bucket"). A line with one side keeps an empty cell on the other ("not booked", "not in any screenshot"), so the columns stay in line. Under a side's figures: why its box is greyed or hand only, then the adapter's cells and links.
- Code: `apps/web/src/components/pending/PendingReviewLine.tsx` (`LINE_GRID`, `MIDDLE`), `apps/web/src/components/pending/PendingReviewSide.tsx` (`sideGrid`, `ReviewVoid`)
- Tests: `apps/web/src/components/pending/PendingReviewLine.test.tsx`, `apps/web/src/components/pending/PendingReviewGroup.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D32)

## Narrow: a card per line
A line is a card (`CARD`): the middle as a strip on top (`{p}Strip-`: kind, note, outcome), then the left row above the right row. Both rows use one set of columns (box, where it comes from, order, shares, fill, fee) under one row of column heads, so what differs on an `update` or `differs` line reads straight down; VR and MR show "filled / ordered" in the left row's shares cell as wide. Each row has its box at the left edge and, over where it comes from, a small verb: "TAKE" (left) or "DELETE" (right) (`ReviewVerb`, `{p}Verb-`). A missing side takes no space. A `same` line is folded to its strip, a button that names the fill and opens and closes the card (`aria-expanded`). The band is two small tinted labels. The adapter's cells and links wrap under the left row's figures.
- Code: `apps/web/src/components/pending/PendingReviewLine.tsx` (`PendingReviewLine`, `CARD`, `STRIP`), `apps/web/src/components/pending/PendingReviewSide.tsx` (`ReviewSide`, `ReviewVerb`, `sideGrid`)
- Tests: `apps/web/src/components/pending/PendingReviewNarrow.test.tsx`, `apps/web/src/components/vr/VrReviewNarrow.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/mr/PendingReviewNarrow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D33)

## IB's rows in both layouts
"Nothing filled" (`ReviewNothing`) is the last row of an assumed day. Wide, it stands in the left column with its outcome in the middle. Narrow, it is a card like the others: its strip (`{p}Strip-<group key>#N`), which stays, empty, while an order is ticked and the row has nothing to say, over its row with the verb "TAKE". The orders the screenshot rows replaced (`ReviewReplaced`) are greyed rows with no box: wide on the line grid with "assumed filled, replaced" (or "assumed not filled, replaced") in the middle, narrow with those words under the order. Above them, a warning line names the orders assumed filled that no row shows (`ib.pendingRows.unmatched`; [which rows](../strategies/ib/confirm-checked.md#rows-replace-the-assumed-orders-of-their-day)).
- Code: `apps/web/src/components/pending/PendingReviewAssumed.tsx` (`ReviewNothing`, `ReviewReplaced`), `apps/web/src/components/pending/pendingTicks.ts` (`assumedOrderTicked`)
- Tests: `apps/web/src/components/pending/PendingReviewNarrow.test.tsx`, `apps/web/src/components/pending/PendingReviewGroup.test.tsx`, `apps/web/src/components/pending/PendingReviewLine.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D7, D8, D33)

## What else a narrow screen changes
Under 960 px, by class names alone:
- the toolbar does not wrap: it scrolls sideways, no button shrinks, and the toggles keep their counts and states;
- the footer is one column (the groups, then the totals and "Confirm checked", then the rest) and its list of groups scrolls inside a fifth of the screen's height (30% from 960 px), so it stays at the bottom of the view without covering it;
- a group's own buttons, the row links (Edit, Reject, MR's Dismiss) and IB's "Edit and book" are larger (`NARROW_LINK`), and MR's bucket picker is taller, for a finger.
- Code: `apps/web/src/components/pending/PendingReviewToolbar.tsx` (`PendingReviewToolbar`, `ReviewToggle`), `apps/web/src/components/pending/PendingReviewFooter.tsx` (`PendingReviewFooter`), `apps/web/src/components/pending/PendingRowActions.tsx` (`PendingRowActions`), `apps/web/src/components/pending/useNarrow.ts` (`NARROW_LINK`), `apps/web/src/components/mr/BucketSelect.tsx` (`MrBucketSelect`)
- Tests: `apps/web/src/components/vr/VrReviewNarrow.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/mr/PendingReviewNarrow.test.tsx`, `apps/web/src/components/pending/PendingRowActions.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D33)

## Every box is named and described
Each box has its own label naming the action and the fill: "Take: Buy 3 @ $44.39 on 2026-12-08 (shot 2)" (`pendingView.aria.take`; a correction says "(correction)", a broker row "(broker)"), "Delete booked fill: Buy 3 @ $44.39 on 2026-12-08 (typed)" (`pendingView.aria.delete`; the source is "screenshot", "typed", "assumed" or "broker", or MR's "Bucket 3"), "Book as filled: Buy 4 MOC on 2026-12-14" (`pendingView.aria.assumed`), "Nothing filled on 2026-12-14" (`pendingView.aria.nothingFilled`). A label holds no run or row id, so two boxes with the same action, figures, day and source read the same. A box is described (`aria-describedby`) by its line's outcome (the "Nothing filled" box has none while an order is ticked) and, when greyed or hand only, by the reason shown under it; a `same` line's "already booked" is the box's tooltip, as the middle says it.
- Code: `apps/web/src/components/pending/pendingReviewText.ts` (`boxLabel`, `sideReason`, `sourceWord`, `fillWords`), `apps/web/src/components/pending/PendingReviewSide.tsx` (`ReviewSide`), `apps/web/src/components/pending/pendingTicks.ts` (`isCorrectionKey`, `isAssumedKey`)
- Tests: `apps/web/src/components/pending/PendingReviewA11y.test.tsx`, `apps/web/src/components/vr/VrReviewNarrow.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/mr/PendingReviewNarrow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D34)

## Regions, buttons and the order of the Tab key
- A group is a `section` labelled by its head; a line is a `role="group"` labelled by its kind ("Nothing filled" by its own words).
- The toggles carry `aria-pressed` (`true`, `false`, `mixed`) and the word "mixed". A group's own buttons are one `role="group"` named with the group: "This group: Buy TQQQ · Tue 2026-12-08" (`aria-labelledby` the words `pendingView.group.links` and the head).
- The adapter's cells and links sit in a `fieldset` that rests them while the view is busy; it has `role="presentation"`, so it is no group of its own: every control in it names its row itself (the row links with `pendingRowAction`, MR's bucket picker "Bucket: Buy 36 @ $27.38"). IB's "Edit and book", in a day's head, names its day ("Edit and book: 2026-12-07"). No note is a tooltip only: a phone has none.
- No element of a group has a `tabindex`: the Tab key walks the document order, line by line, the left box, the adapter's controls of that row (a bucket picker, then Edit and Reject), then the right box. Choosing in a picker, or a click on its label, ticks nothing.
- The toolbar's line and the footer's totals are `aria-live="polite"`; a refused line's reason and a run's failure are `role="alert"`; the reason that keeps "Confirm checked" disabled describes the button.
- Code: `apps/web/src/components/pending/PendingReviewGroup.tsx` (`PendingReviewGroup`), `apps/web/src/components/pending/PendingReviewLine.tsx` (`PendingReviewLine`), `apps/web/src/components/pending/PendingReviewToolbar.tsx` (`ReviewToggle`), `apps/web/src/components/pending/PendingReviewFooter.tsx` (`PendingReviewFooter`)
- Tests: `apps/web/src/components/pending/PendingReviewA11y.test.tsx`, `apps/web/src/components/mr/PendingReviewNarrow.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/vr/VrReviewNarrow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D34)

## Known limits
- The narrow layout is tested in happy-dom by its structure and class names, not drawn in a browser: [the followups file](../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
- The separators between the parts of a line of words (", ", " · ", " / ") are written in the components, the same for both languages, not in the catalogs: [the followups file](../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
