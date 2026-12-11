# Move fills to another bucket, and choose the bucket of a manual fill (#103) — Design

Owner's decisions, 2026-12-11. `main` is at f7d97c1 (MR wave 2a: a booked fill stores its order type, #102).

## Intent and why

The tracker puts every fill in one bucket, and sometimes it puts a fill in the wrong one (a sell attributed to the wrong held bucket, a buy
merged where it should not be). Today the only fix is to delete fills newest first and enter them again. The owner wants a direct, simple
correction of the books: pick the fills of one bucket, pick the bucket they belong to, move them. Orders are not touched: the owner adjusts
orders by hand (manual cancel, manual fills) when needed, as today. Separately, a manual fill can be put in a bucket only when it is a sell;
the owner wants to choose the bucket for any manual fill, with Automatic as the default.

## Goals

- A "Move fills" popup on the run page: it lists the fills of one bucket (A) with a tick box each; the owner ticks the fills to move, picks
  the target bucket (B), and moves them in one step.
- The add-fill popup has a bucket choice for a buy and for a sell, defaulting to Automatic.

## Non-goals

- Any change to orders by a move: open, filled, stale and cancelled orders stay exactly as they are, whatever the broker holds (owner's
  decision). No Telegram notice from a move.
- Moving fills of Value Rebalancing or Infinite Buying runs; a Telegram action.
- Moving fills after a morning planned orders on the old books (owner's decision 2a, below).

## Anti-goals

- A move must never change cash by itself or leave the books unbalanced: a move the history replay refuses writes nothing.

## Constraints

- One write under the run lock (`withRunLock`), in the style of the fill edit and delete (`apps/server/src/domain/recompute.ts`): change the
  ticked fills' `bucket_idx`, replay the history (`rebuildState`, through the run's split answers; ages as of today), save. A replay that
  refuses writes nothing and answers 422 with the replay's code.
- The split gate (`mrSplitGate`) applies to every ticked fill's date, as for an edit.
- Money in bigint myriadths; every user-facing text through the en/ko catalogs, with G12's Korean terms.
- Agent docs: `docs/agentic_dev/strategies/mr/edits.md` owns the move; the booking topic owns the manual bucket choice.

## Approaches considered

1. **Move the ticked fills, books only (chosen).** Re-point the fills' bucket, replay, save. Orders untouched; the owner fixes orders by hand.
   Small and predictable.
2. **Move one sell and swap the order states of both buckets.** Earlier draft: it tried to make the tracker's orders match the broker, but
   the tracker cannot know which orders the owner already pulled after its notices, nor link an order to the fill that closed it without a
   migration. The owner chose the simpler books-only move.
3. **Delete and re-enter from the web.** Two requests, two locks, newest-first only, and the attribution runs again. Rejected.

## The decided parts

### Move fills

- **Popup.** Opened from the Fills tab: each fill row gets a "Move…" action that opens the popup with that fill's bucket as A and that fill
  ticked; a "Move fills" button above the table opens it with no bucket chosen (the owner picks A first). The popup shows:
  - the source bucket A (a select of the run's buckets that have fills);
  - A's fills, oldest first: date, side, shares, price, fee, with a tick box each;
  - the target bucket B: a select of every other bucket with its state and shares (for example "Bucket 3 · empty", "Bucket 2 · 40 sh");
  - Move (enabled when at least one fill is ticked and B is chosen) and Cancel.
- **The rule.** All ticked fills must belong to A; B differs from A. The history is replayed with the ticked fills on B; the replay decides
  whether the result is valid (B must hold the shares a moved sell sells, a moved buy into B must fit the bucket's rules, A must stay
  consistent without the moved fills). Any refusal answers 422 with the replay's code and writes nothing.
- **Orders after the fills (owner's decision 2a).** A move is refused (422 `move-planned-since`) when either bucket A or B has an order of any
  kind or status dated after the earliest ticked fill's trade date: a morning has planned on the old books since, so the owner deletes and
  re-enters instead. Orders dated the fill's own trade date do not refuse.
- **Cash.** A move does not change what was bought or sold. If the replay's cash differs from the stored cash (a seeded or older run whose
  stored cash differs from its history), the difference is booked as one `adjust` ledger row with reason `fill-move`, as an edit or delete books
  its own (`fill-edit`, `fill-delete`); the result reports it as `deltaCents`.
- **Orders untouched.** No order changes status, no leg is retired, nothing is announced. "Orders are never reopened" stays true.
- **Route.** `POST /api/runs/:id/fills/move` with `{ fillIds: number[], toBucket: number }`: 400 `invalid-body` for a bad body; 404 `no-run`;
  422 `no-fill` (an id not of this run), `mixed-buckets` (ticked fills in more than one bucket), `same-bucket`, `invalid-bucket` (B out of
  range), `move-planned-since`, or the replay's code; 409 `split-held` / `split-answered`. Success answers
  `{ ok: true, moved: number, deltaCents: number }`.
- **Result line.** "Moved {n} fills from bucket {from} to bucket {to}. Orders were not changed: cancel or add orders by hand if they no longer
  fit." (en and ko); with a non-zero `deltaCents`, the existing "cash was off by" wording of an edit follows. The run page reloads.

### The bucket of a manual fill

- The add-fill popup shows a bucket select for both sides, defaulting to Automatic:
  - **Sell:** as today (each held bucket, with its buy price and date and the day's target and stop).
  - **Buy:** Automatic, then each held bucket that can take more ("add to bucket N"), then each empty bucket ("start bucket N").
- Automatic keeps today's rule for each side (a buy merges into the same-day bucket or starts the next free one; a sell is attributed).
- Server: the booking takes a buy's chosen bucket as today for a held bucket (merge; `bucket-not-mergeable` when it cannot take more) and,
  new, starts the chosen bucket when it is empty (`applyBuyFill` into that index; `bucket-not-empty`-style refusal if it is neither empty nor
  mergeable). The manual fill route accepts `bucketIdx` for a buy as it does for a sell.

## Left to the builder

- Where the move lives (a new `apps/server/src/domain/move-fills.ts` is suggested; `recompute.ts` is near its size).
- The catalog keys, the popup layout following the Fills tab's existing dialogs, and the exact refusal key for a buy into a bucket that can
  take neither path.
- Tests: moving a sell, a buy, several fills; each refusal (including `move-planned-since` and a replay refusal); the split gate; cash and the
  `fill-move` adjust row on a seeded run; orders unchanged after a move; a manual buy into a chosen held bucket and into a chosen empty bucket;
  DB-gated repository tests where the write touches the database; one operator-smoke step for a move.
