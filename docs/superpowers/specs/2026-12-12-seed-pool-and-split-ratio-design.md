# A seeded run's pool, holds on any detected split, and the ratio in "Edit figures" (#234) — Design

Owner's decisions, 2026-12-12. `main` is at c91378d (MR wave 2b, #267).

## Intent and why

1. **A seeded run's pool.** A mean-reversion run created with a seed (the opening cash and the held buckets typed in) stores the typed
   cash, while every later rebuild derives cash as the pool minus the history. The two differ, and the first edit, delete, move, correction
   or Update silently books the whole difference under its own reason. The owner's fix: since the seed gives the cash and every holding's
   shares and price, the pool is known; set it at Create, after a confirm, so the derived cash equals the typed cash and there is no
   difference to book, ever.
2. **Hold on any detected split.** Infinite Buying already waits on a listed split whose ratio cannot be read; mean reversion and Value
   Rebalancing skip such an entry and keep trading until the price provider records the split. The owner wants every strategy to hold on any
   detected split until he answers.
3. **The ratio in "Edit figures".** Answering a split by hand means typing the figures after it. The owner wants the ratio as two numbers,
   pre-filled when a split was detected and always editable, and the figures computed from it.

## Goals, non-goals, anti-goals

- Goals: the three items above, in every strategy where they apply (item 1: mean reversion only, the only strategy with a seed).
- Non-goals: repairing runs already seeded (pressing Update once books their old difference under `recalc`, the honest reason); changing
  Infinite Buying's "Enter split ratio" dialog or what an IB `manual` correction stores; a Telegram way to edit figures.
- Anti-goals: a run created with a pool its typed cash and holdings contradict; a hold released or a split answered with a ratio nobody
  saw.

## The ratio notation (owner's decision)

A ratio is two whole numbers, entered and shown as **After : Before**, as the app's "n-for-d" texts already read: 2 : 1 doubles the shares,
7 : 10 turns 50 shares into 35. `numerator` = after, `denominator` = before, as stored today. Fields are labelled "After" and "Before".

The figures from a ratio, for `shares` held before and a price in the old terms `p`:
- shares after = floor(shares × after ÷ before) (a fraction is truncated);
- cash in lieu = the dropped fraction × the price in the new terms (`p` × before ÷ after), in whole cents, half up;
- Infinite Buying's average price after = the old average × before ÷ after (the cost basis is kept).
One pure function computes the shares and the cash for the server and the web alike (today's `splitPrefill`, moved to a package both
import); the price `p` is the close the pre-fill uses today (the last stored close in the old terms, converted as `splitPrefill` does).

## Approaches considered

1. **(chosen)** Server-computed pool with a client preview from the same `@st/core` booking arithmetic; a nullable ratio on split answers
   and holds; one shared figures function for the dialogs.
2. Keep the seed's typed cash and model it as an opening cash entry in every rebuild. Rejected: it changes the cash model for every rebuild
   of seeded runs; the owner chose to fix the pool instead.
3. A ratio entered as one number (2, 0.7). Rejected by the owner: a ratio is a pair (100 : 115).

## The decided parts

### A. A seeded run's pool (mean reversion)

- The create form computes, when a seed is present, pool = typed cash + Σ over the seeded buckets of the cash a booking at that price takes
  (`applyBuyFill`'s cost with a fee of 0, the seed's own rule), using `@st/core`; on Create it shows a confirm: "Pool will be set to {pool}
  = cash {cash} + holdings at cost {cost} (you entered {entered}). Create the run?" with Create and Cancel (Cancel returns to the form).
  With the entered pool already equal, no confirm is shown.
- The server computes the same figure and creates the run with it, ignoring the body's pool when a seed is present; the body's pool is still
  validated as today. The seed then books as today, and the stored cash equals the derived cash: the run carries no difference.
- The answer of `POST /api/runs` adds `poolCents` (the pool the run was created with).
- Docs: `docs/agentic_dev/strategies/mr/booking.md` (seeding) and `edits.md` (Recalc): a run seeded after this change has no difference;
  older seeded runs keep theirs until an Update.

### B. Mean-reversion and Value Rebalancing runs hold on any detected split

- `applyingSplits` (`apps/server/src/domain/run-split-hold.ts`) no longer skips an open calendar entry whose ratio cannot be read; such a
  hold carries no ratio (`numerator` and `denominator` null on `HeldSplit`).
- With no ratio there is no pre-fill and no Confirm: the web banner offers "Edit figures" (the ratio entered by hand, then the figures) and
  "No split"; the Telegram question has a no-ratio text ("A split of {ticker} is listed for {date}, ratio unknown. Answer it on the run's
  page, or say there was no split.", en and ko) with only the "No split" button. A Confirm press or an answer without a ratio for such a
  hold is refused (422 `split-ratio-needed`).
- An `edited` answer stores the ratio entered; a `none` or an `auto` answer of a hold with no ratio stores no ratio: migration makes
  `run_split_answers.numerator` and `denominator` nullable (null only for `none` and `auto`). Every reader of an answer's ratio skips a null
  (a `none` or `auto` answer applies no ratio by definition).
- The calendar's advance notice and the split notice name such runs as held, as for a readable entry.
- Infinite Buying is unchanged (it already holds).

### C. The ratio in "Edit figures" (every strategy)

- **Mean reversion and Value Rebalancing, "Edit figures"** (`apps/web/src/components/SplitHoldBanner.tsx`): two ratio fields, After and
  Before, above the shares and the cash. Pre-filled with the hold's ratio when one was detected (the calendar, the price provider, the
  owner's entry); empty otherwise. When either ratio field loses focus with both holding whole numbers of at least 1, the shares after and
  the cash in lieu are re-computed and re-filled from it (overwriting what is there); they stay editable. The ratio is required on save; the
  answer stores it. So that the web can compute for any ratio, the pre-fill payload (sent also for a hold with no ratio) carries
  `sharesBefore` and `close: { price, terms } | null` (the stored close in myriadths as a string, in its own terms: 'old' when dated before the
  split and not recorded by the provider, else 'new'; null when no close is stored); the web computes with `splitFigures` for 'old' and
  `splitFiguresAtNewPrice` for 'new', the same choice `splitPrefill` makes. With no close stored the cash pre-fills as 0.
- **Infinite Buying, "Fix shares and price"** (`apps/web/src/components/ib/IbManualDialog.tsx`): the same two ratio fields at the top,
  pre-filled when a split is known for the hold (a recorded or an expected split, or the hold's `suggested` band); empty otherwise. On losing
  focus with a valid ratio they fill the shares (floored), the average price (old average × before ÷ after) and the cash in lieu from the
  run's books before the split and the close; everything stays editable. The ratio is optional and not stored: the `manual` correction stores
  shares, price and cash as today. A ratio that converts closes still goes through "Enter split ratio".
- en and ko labels: "After" / "Before" (ko: "분할 후" / "분할 전"), a one-line hint ("7 : 10 turns 50 shares into 35").

## Left to the builder

- Where the shared figures function lives (`packages/core` is suggested, next to the money helpers) and its exact name.
- The migration's generated SQL, its pin test, and `docs/agentic_dev/shared/migrations.md`.
- The exact DTO field names for the close (`close: { price, terms }` is decided) and the IB books-before values the dialog needs, read from what the run
  detail already sends where possible.
- Tests: the pool formula (with a fraction of a cent), the confirm, the created pool, no difference after a later edit; a hold on an
  unreadable entry for MR and VR, its banner without Confirm, its Telegram text, `split-ratio-needed`, a `none` answer storing null; the
  ratio fields' pre-fill, the recompute on blur, the 7 : 10 example (50 → 35) and a fraction (51 → 35 with cash), in all three dialogs.
