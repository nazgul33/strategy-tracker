# MR run page, shorter tabs: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Orders, Fills and History tabs of a mean-reversion run page open on the newest day, group by day, mark orders that are placed again, and the page keeps its tab in the address and its tab bar in reach.

**Architecture:** Web only. Two pure modules turn the lists the server already returns into day groups; the tables render those groups, with the open, fold and paging state held in each panel so a re-read keeps the place. The tab becomes part of the route (the address is the source of truth), and the page is keyed by run id only.

**Tech Stack:** React, TypeScript, Tailwind, `bun test` with happy-dom (tests sit next to their files and build elements with `React.createElement`, see `apps/web/src/components/mr/OrderTable.test.tsx`).

**Spec:** `docs/superpowers/specs/2026-12-29-mr-run-tabs-design.md`

## Global Constraints

- No server, API or database change. `GET /api/mr/runs/:id/orders` keeps its `date` parameter (the fill dialog uses it).
- Money and prices in integer arithmetic (`BigInt` on myriadths strings, cents as integers); never a float.
- Every new string in both `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`. The English copy is fixed below; the Korean follows the style of the catalog.
- No source file over about 300 lines.
- A fill action is offered exactly where it is today: Edit on every fill, Move… only when the run has two or more buckets and a fill, Delete only on a bucket's newest fill (highest id of the bucket in the server's id order), none on a closed run.
- A tab click reads no more from the server than today: the run is read again; Pending, Fills and Alerts read again.
- Each task updates its agent doc in the same commit; `bun test` (which runs the docs checker) and `bun run typecheck` pass at every commit.
- English only in code, comments and docs; Korean only in `ko.json`.
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A run with one order day, or none.** No pager, no "Open all" for an empty list; the empty note shows; one day is open. Test in Task 2.
2. **A fill dated earlier than a fill with a lower id** (production has one: a fill dated 2026-12-21 entered after one dated 2026-12-22). Days sort by date; the deletable set still comes from id order, not from the order on screen. Test in Task 4.
3. **A write that empties a day or shrinks a line of pieces to one fill.** The day disappears or the line becomes a plain row; the other open days stay open; nothing throws on a stale open key. Test in Task 4.
4. **`localStorage` missing or holding junk under `st-mr-fold`.** Both cards open, no throw. Test in Task 7.
5. **The actions menu is open when the list is read again and its row is gone.** The menu closes; no action runs on a removed fill. Test in Task 4.

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/web/src/components/mr/orderDays.ts` (new) | orders to day groups, the "placed again" chains, the day counts |
| `apps/web/src/components/mr/fillDays.ts` (new) | fills to day groups, lines of pieces, totals, the average price |
| `apps/web/src/components/mr/DayGroups.tsx` (new) | the fold and paging state (`useDayFold`), the day line row, the "Show 10 more days" row |
| `apps/web/src/components/mr/OrderTable.tsx` | the Orders table, in day groups |
| `apps/web/src/components/mr/OrdersPanel.tsx` (new) | `MrOrdersPanel`, moved out of `RunPanels.tsx`: one read, the date filter in the browser, cancel |
| `apps/web/src/components/RowMenu.tsx` (new) | a small actions menu, shared |
| `apps/web/src/components/mr/FillTable.tsx` | the Fills table, in day groups, with lines of pieces and the menu |
| `apps/web/src/components/mr/RunPanels.tsx` | `MrFillsPanel` only |
| `apps/web/src/components/mr/RunHistory.tsx` | newest first, 20 at a time |
| `apps/web/src/routes.ts`, `apps/web/src/components/hooks.tsx`, `apps/web/src/App.tsx` | the tab in the route, `replaceHash`, the page keyed by id |
| `apps/web/src/components/mr/FoldCard.tsx` (new) | a card whose title folds it, remembered in the browser |
| `apps/web/src/components/Layout.tsx` | publishes the top bar's height as `--topbar-h` |
| `apps/web/src/pages/MrRun.tsx` | the tab from the route, the sticky tab bar, the scroll rules, the fold cards |

---

### Task 1: The day rules (pure)

**Files:**
- Create: `apps/web/src/components/mr/orderDays.ts`, `apps/web/src/components/mr/fillDays.ts`
- Modify: `apps/web/src/viewmodels.ts`
- Test: `apps/web/src/components/mr/orderDays.test.ts`, `apps/web/src/components/mr/fillDays.test.ts`, `apps/web/src/viewmodels.test.ts`

**Interfaces:**
- Produces:

```ts
// orderDays.ts
export type ChainMark = { role: 'last'; since: string; days: number } | { role: 'earlier'; next: string };
export interface OrderRow { order: OrderDto; chain: ChainMark | null }
export interface OrderDayCounts { open: number; filled: number; cancelled: number; notFilled: number; placedAgain: number }
export interface OrderDay { date: string; rows: OrderRow[]; counts: OrderDayCounts }
/** Newest date first; inside a day by id ascending. `date` is `tradeDate.slice(0, 10)`. */
export function orderDays(orders: readonly OrderDto[]): OrderDay[];

// fillDays.ts
export interface FillLine {
  id: number;              // the oldest (lowest id) fill of the line
  bucketIdx: number; side: 'buy' | 'sell';
  fills: FillDto[];        // id ascending; length 1 is a plain row
  shares: number; valueCents: number; feeCents: number;
  avgPrice: string;        // myriadths, rounded half-up to a whole cent
  source: FillDto['source'] | 'mixed';
}
export interface FillDay {
  date: string; lines: FillLine[]; fillCount: number;
  boughtShares: number; boughtCents: number; soldShares: number; soldCents: number; feeCents: number;
}
export function fillValueCents(f: Pick<FillDto, 'price' | 'shares'>): number; // price x shares, half-up to the cent
/** Newest date first; lines by `id` ascending. `date` is `filledOn.slice(0, 10)`. */
export function fillDays(fills: readonly FillDto[]): FillDay[];

// viewmodels.ts
/** '—' for a market sell (it has no price), else `priceUsd(limitPrice)`. */
export function orderPriceText(o: { kind: string; limitPrice: string }): string;
```

The chain rule, with `key(o) = bucketIdx|kind|shares|limitPrice` and `D[0..]` the run's distinct order dates ascending:
- B on `D[i]` repeats when some order on `D[i-1]` has B's key and is not `filled`.
- An order on `D[i]` is carried on when it is not `filled` and some order on `D[i+1]` has its key.
- Walk back while "repeats" and forward while "carried on" to get the chain's first date `D[s]` and last date `D[e]`; `days = e - s + 1`.
- `days < 2`: `chain` is `null`. Otherwise the order on `D[e]` gets `{ role: 'last', since: D[s], days }` and an order on an earlier day gets `{ role: 'earlier', next: D[i+1] }`.
- Counts: `open`, `filled`, `cancelled` by status; a `stale` order with `role: 'earlier'` counts as `placedAgain`, any other `stale` order as `notFilled`.

- [ ] **Step 1: Write the failing tests for `orderDays`**

One helper `o(id, date, kind, bucketIdx, shares, limitPrice, status)` builds an `OrderDto`. Cases, each asserting `date`, row ids, `chain` and `counts`:
- `sorts newest day first and ids ascending inside a day`: ids 3 (12-22), 1 and 2 (12-21) given in the order 2, 3, 1 give dates `['2026-12-22', '2026-12-21']` and row ids `[[3], [1, 2]]`.
- `a sell placed three days running is one chain`: the same `sell_loc` bucket 1, 78 shares, `'589000'`, `stale` on 12-14 and 12-15, `open` on 12-16. 12-16 has `{ role: 'last', since: '2026-12-14', days: 3 }`; 12-15 and 12-14 have `{ role: 'earlier', next: '2026-12-16' }` and `{ role: 'earlier', next: '2026-12-15' }`; counts of 12-15 are `{ open: 0, filled: 0, cancelled: 0, notFilled: 0, placedAgain: 1 }`.
- `a gap day with no orders does not break a chain`: orders on 12-18 and 12-21 only (no order on the days between) chain with `days: 2`.
- `a day on which the run has other orders but not this one breaks the chain`: the sell on 12-14 and 12-16, a different order on 12-15: both `chain: null`, and the 12-14 one counts as `notFilled`.
- `a filled order ends a chain and starts none`: `filled` on 12-14, the same key on 12-15: both `chain: null`.
- `a changed price is a new order`: `'589000'` then `'590000'`: both `null`.
- `a cancelled earlier order keeps its count`: `cancelled` on 12-14, same key `stale` on 12-15: 12-15 is `last` with `days: 2`; 12-14 is `earlier` and its counts are `{ ..., cancelled: 1, placedAgain: 0 }`.
- `twins on one day`: two `market_sell` bucket 2, 88 shares, `'0'`, both `stale` on 12-21, one on 12-22: the 12-22 order is `last` with `days: 2`; both twins are `earlier`; 12-21 counts `placedAgain: 2`.
- `no orders`: `orderDays([])` is `[]`.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test apps/web/src/components/mr/orderDays.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `orderDays` in `apps/web/src/components/mr/orderDays.ts`**

- [ ] **Step 4: Run the tests; all pass**

- [ ] **Step 5: Write the failing tests for `fillDays` and `orderPriceText`**

- `one fill is a plain line`: buy, bucket 6, 132 shares at `'376100'`, fee 347, `capture`, 2026-12-28: one day, one line with `fills.length 1`, `shares 132`, `valueCents 496452`, `feeCents 347`, `avgPrice '376100'`, `source 'capture'`; the day has `fillCount 1`, `boughtShares 132`, `boughtCents 496452`, `soldShares 0`, `soldCents 0`, `feeCents 347`.
- `pieces of one day, bucket and side are one line`: buys in bucket 4 on 2026-12-21, 11 at `'439200'` (id 83, fee 34) and 23 at `'431200'` (id 85, fee 69): one line, `id 83`, `shares 34`, `valueCents 147488` (48312 + 99176), `feeCents 103`, `avgPrice '433800'` (14748800 / 34 = 433788.2 myriadths, half-up to the cent).
- `a buy and a sell of one bucket on one day are two lines`.
- `sources that differ read mixed`: `capture` and `manual` in one line give `'mixed'`.
- `days sort by date, not by id`: id 81 dated 2026-12-22 and id 83 dated 2026-12-21 give dates `['2026-12-22', '2026-12-21']`.
- `lines sort by their oldest fill's id`.
- `a sell adds to sold, not bought`.
- `orderPriceText`: `{ kind: 'market_sell', limitPrice: '0' }` gives `'—'`; `{ kind: 'sell_loc', limitPrice: '379700' }` gives `'$37.97'`.

- [ ] **Step 6: Run them and see them fail; implement `fillDays`, `fillValueCents`, `orderPriceText`; run again, all pass**

`fillValueCents` gives what the Fills table shows today (`notionalCents(myriadthsToUsdText(price), shares)`): a line's and a day's value is the sum of its fills' cents, so the totals equal the rows.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/mr/orderDays.ts apps/web/src/components/mr/orderDays.test.ts apps/web/src/components/mr/fillDays.ts apps/web/src/components/mr/fillDays.test.ts apps/web/src/viewmodels.ts apps/web/src/viewmodels.test.ts
git commit -m "feat: day groups and repeat chains for MR orders and fills (rules)"
```

### Task 2: The Orders tab in day groups

**Files:**
- Create: `apps/web/src/components/mr/DayGroups.tsx`, `apps/web/src/components/mr/OrdersPanel.tsx`
- Modify: `apps/web/src/components/mr/OrderTable.tsx`, `apps/web/src/components/mr/RunPanels.tsx` (loses `MrOrdersPanel`), `apps/web/src/pages/MrRun.tsx` (import), `apps/web/src/components/mr/sim/SimReplay.tsx` (the two price cells use `orderPriceText`), both catalogs, `docs/agentic_dev/strategies/mr/web.md`
- Test: `apps/web/src/components/mr/DayGroups.test.tsx`, `apps/web/src/components/mr/OrderTable.test.tsx`, `apps/web/src/components/mr/OrdersPanel.test.tsx`

**Interfaces:**
- Consumes: `orderDays`, `OrderDay`, `orderPriceText` (Task 1).
- Produces:

```ts
// DayGroups.tsx
export const DAYS_PER_PAGE = 10;
export interface DayFold {
  isOpen(date: string): boolean;
  toggle(date: string): void;
  shown: number;                 // how many days are shown, starts at DAYS_PER_PAGE
  showMore(): void;              // +DAYS_PER_PAGE
  setAll(dates: readonly string[], open: boolean): void;
}
/** `dates` newest first, `[]` while loading. The newest date is opened when the first dates arrive; later, a date newer than every date seen so far is opened too. Nothing else changes when `dates` change. */
export function useDayFold(dates: readonly string[]): DayFold;
/** One table row: a `th` over `colSpan` columns holding a button (`aria-expanded`, `data-testid={`mrDay-${date}`}`) with the date and `summary`. */
export function MrDayHeaderRow(p: { date: string; open: boolean; onToggle: () => void; colSpan: number; summary: ReactNode }): JSX.Element;
/** "Open all" / "Fold all" (`data-testid="mrDaysAll"`); "Fold all" when every shown day is open. */
export function MrDaysAllButton(p: { fold: DayFold; shownDates: readonly string[] }): JSX.Element;
/** "Show 10 more days" (`data-testid="mrDaysMore"`) and "{shown} of {all} days"; renders nothing when `shown >= all`. */
export function MrDaysPager(p: { fold: DayFold; all: number }): JSX.Element | null;

// OrderTable.tsx
export function MrOrderTable(p: { days: readonly OrderDay[]; isOpen: (date: string) => boolean; onToggle: (date: string) => void; onCancel?: (orderId: number) => void }): JSX.Element;
```

The table: one `<table>`, one `<thead>` (Bucket, Order, Qty, Limit, Status, Note, and Actions when `onCancel` is set), one `<tbody>` per day whose first row is `MrDayHeaderRow`; the day's rows follow only while it is open. The Placed column is gone. The Limit cell is `orderPriceText(o)`. The Note is the reason text (`orderReasonText`), then for `role: 'last'` the "same order since" text, joined by " · "; a `stale` order with `role: 'earlier'` has a muted row (`text-muted-foreground`) and the "placed again on" note. The day summary is the order count, then each count that is not zero in the order open, filled, cancelled, not filled, placed again, joined by " · ".

English copy (new keys): `mrDays.openAll` "Open all", `mrDays.foldAll` "Fold all", `mrDays.more` "Show {n} more days", `mrDays.shown` "{shown} of {all} days", `mrOrders.count` "{n} orders", `mrOrders.countOne` "1 order", `mrOrders.nOpen` "{n} open", `mrOrders.nFilled` "{n} filled", `mrOrders.nCancelled` "{n} cancelled", `mrOrders.nNotFilled` "{n} not filled", `mrOrders.nPlacedAgain` "{n} placed again", `mrOrders.sameSince` "same order since {date}, {n} days", `mrOrders.placedAgainOn` "placed again on {date}", `orderColNote` "Note". `orderColPlaced` is deleted from both catalogs if nothing else uses it.

`MrOrdersPanel` (same props as today): reads `api.listOrders(runId)` with no date, once per mount and again (silently, `reload`) after a cancel or a Retry; holds `useDayFold` and the date; with a date chosen it shows that one day, open, and no pager or "Open all"; with none it shows `days.slice(0, fold.shown)`, `MrDaysAllButton` in the filter row and `MrDaysPager` under the table. The spinner replaces the table only on the first load.

- [ ] **Step 1: Write the failing tests**

`DayGroups.test.tsx` (a small host component that renders `useDayFold`'s answers):
- `opens the newest day on arrival`: `[]` then `['2026-12-28', '2026-12-24']`: only 12-28 is open.
- `keeps what is open when the dates are read again`: open 12-24, rerender with the same dates: both open.
- `opens a day newer than any seen before`: rerender with `'2026-12-29'` added in front: it is open and the others unchanged.
- `does not open an older day that appears`.
- `showMore adds ten`; `setAll(dates, true)` opens all, `setAll(dates, false)` folds all.

`OrderTable.test.tsx` (replace the old cases, keep their fixtures where they fit):
- `shows a day line with its counts and only the open day's rows`: text contains "2026-12-28 · 2 orders · 1 filled · 1 cancelled" style line; a folded day's order is not in the DOM.
- `a market sell shows a dash, not $0.00`.
- `the last order of a chain says since when`: Note contains "same order since 2026-12-14, 3 days".
- `an earlier stale order is muted and says when it was placed again`.
- `Cancel is offered on an open order only, and not at all without onCancel`.
- `one order reads "1 order"`.

`OrdersPanel.test.tsx` (fetch stubbed as in `apps/web/src/components/mr/RunPanels.test.tsx`):
- `reads the whole list once and never asks with a date`: after choosing a date the only orders request is still `/api/mr/runs/7/orders`.
- `a chosen date shows that day open with its chain note and no pager`.
- `a date with no orders shows "No orders."`.
- `twelve days show ten, then twelve after "Show 10 more days"`, with "10 of 12 days" before.
- `a cancel keeps the opened days open` (Review Focus: the place through a write).
- `one day: it is open and there is no pager` and `no orders: the empty note and no "Open all"` (Review Focus 1).

- [ ] **Step 2: Run them and see them fail**

Run: `bun test apps/web/src/components/mr/DayGroups.test.tsx apps/web/src/components/mr/OrderTable.test.tsx apps/web/src/components/mr/OrdersPanel.test.tsx`

- [ ] **Step 3: Implement `DayGroups.tsx`, the new `MrOrderTable`, `OrdersPanel.tsx`; move the import in `MrRun.tsx`; use `orderPriceText` in `SimReplay.tsx`; add the strings to both catalogs**

- [ ] **Step 4: Run the three test files, then the whole web suite**

Run: `bun test apps/web/src`
Expected: PASS. Tests elsewhere that looked for an order row by its date column are updated to the day line.

- [ ] **Step 5: Update `docs/agentic_dev/strategies/mr/web.md`**

The Orders tab section states the rules above in present tense (day groups, the chain rule, paging, the filter in the browser, the dash); its `Code:` and `Tests:` lines name the new files and symbols.

- [ ] **Step 6: `bun test` and `bun run typecheck` from the repo root, then commit**

```bash
git commit -am "feat: MR Orders tab in day groups, newest first, repeats marked" # after git add of the new files
```

### Task 3: The row menu

**Files:**
- Create: `apps/web/src/components/RowMenu.tsx`
- Test: `apps/web/src/components/RowMenu.test.tsx`

**Interfaces:**
- Produces:

```ts
export interface RowMenuItem { id: string; label: string; onSelect: () => void; disabled?: boolean; hint?: string }
/** A "..." button (`id`, `aria-label={label}`, `aria-haspopup="menu"`, `aria-expanded`) and, while open, a `role="menu"` list of `role="menuitem"` buttons carrying each item's `id`. */
export function RowMenu(p: { id: string; label: string; items: readonly RowMenuItem[] }): JSX.Element;
```

Rules: opens on click, Enter or Space with focus on the first enabled item; ArrowDown and ArrowUp move over enabled items and wrap; Escape closes and puts focus back on the button; a click outside closes; choosing an item closes, then calls `onSelect`. A disabled item has `aria-disabled="true"`, shows its `hint` under its label, and does nothing when chosen. The list is placed with `position: fixed` from the button's rectangle, so a scrolling ancestor does not cut it; it closes when the page scrolls or the window is resized. Unmounting while open leaves no listener behind.

- [ ] **Step 1: Write the failing tests**: `opens and closes on click`, `Escape closes and returns focus`, `arrows skip a disabled item and wrap`, `choosing an item closes the menu and calls onSelect once`, `a disabled item shows its hint and does not call onSelect`, `a click outside closes`, `the list is position: fixed`.
- [ ] **Step 2: Run** `bun test apps/web/src/components/RowMenu.test.tsx` **and see them fail**
- [ ] **Step 3: Implement `RowMenu`**
- [ ] **Step 4: Run the tests; all pass**
- [ ] **Step 5: Commit** `feat: a small row actions menu`

### Task 4: The Fills tab in day groups, with the menu

**Files:**
- Modify: `apps/web/src/components/mr/FillTable.tsx`, `apps/web/src/components/mr/RunPanels.tsx`, `apps/web/src/pages/MrRun.tsx`, `apps/web/src/testing/mrFillsStub.ts`, both catalogs, `docs/agentic_dev/strategies/mr/web-fills.md`
- Test: `apps/web/src/components/mr/FillTable.test.tsx`, `apps/web/src/components/mr/RunPanels.test.tsx`, `apps/web/src/components/mr/RunPanelsMove.test.tsx`, `apps/web/src/pages/MrRunClosedWrites.test.tsx`

**Interfaces:**
- Consumes: `fillDays`, `FillDay`, `FillLine` (Task 1); `useDayFold`, `MrDayHeaderRow`, `MrDaysAllButton`, `MrDaysPager` (Task 2); `RowMenu` (Task 3).
- Produces:

```ts
// FillTable.tsx
export const fillLineKey = (date: string, l: Pick<FillLine, 'bucketIdx' | 'side'>): string; // `${date}:${bucketIdx}:${side}`
export function MrFillTable(p: {
  days: readonly FillDay[];
  isOpen: (date: string) => boolean; onToggle: (date: string) => void;
  isLineOpen: (key: string) => boolean; onToggleLine: (key: string) => void;
  onEdit?: (fill: FillDto) => void; onMove?: (fill: FillDto) => void; onDelete?: (fill: FillDto) => void;
  deletableIds?: Set<number>;
}): JSX.Element;

// RunPanels.tsx: MrFillsPanel gains one prop
refreshKey?: number; // a change re-reads the list silently, keeping what is open and shown
```

The table: columns Bucket, Side, Qty, Price, Value, Fee, Source, and the actions column when any of `onEdit`, `onMove`, `onDelete` is set; the Filled column is gone. One `<tbody>` per day. The day summary: the fill count, then "bought …", "sold …", "fees …", each left out when zero, joined by " · ". A line of one fill is a plain row. A line of several is a summary row (total shares, `avg` price, total value, total fee, the shared source or "mixed") ending in a button "{n} fills" (`data-testid={`fillLine-${key}`}`, `aria-expanded`) in the actions cell; its pieces follow, indented, only while the line is open. Each plain row and each piece ends in `RowMenu` with `id={`fillMenu-${f.id}`}`, label `mrFills.menu`, and the items Edit (`fillEdit-${f.id}`), Move… (`fillMove-${f.id}`, only when `onMove` is set) and Delete (`fillDelete-${f.id}`, always listed when `onDelete` is set; disabled with the hint `fillErr.not-last` unless `deletableIds` has the id). The three item ids are today's button ids.

English copy (new keys): `mrFills.count` "{n} fills", `mrFills.countOne` "1 fill", `mrFills.bought` "bought {shares} sh {value}", `mrFills.sold` "sold {shares} sh {value}", `mrFills.fees` "fees {fee}", `mrFills.avg` "avg {price}", `mrFills.menu` "Actions for this fill", `fillSourceMixed` "mixed". `fillColFilled` is deleted from both catalogs if nothing else uses it.

`MrFillsPanel`: holds `useDayFold` over the fill dates and the set of open line keys; `deletableIds` is still computed from the raw list in the server's id order; its own writes re-read with `reload()` (silent) as today; a change of `refreshKey` re-reads silently. The spinner replaces the table only on the first load. Open line keys and open dates that no longer exist are ignored.

`MrRun.tsx`: the Fills panel is keyed `f${tabKey}` (a tab click still remounts it), not `f${panelKey}`, and gets `refreshKey={fillsKey}`; `fillsKey` is bumped where a write outside the panel changes the fills while it may be mounted: the split banner's `onChanged`, the Add fill dialog's `onSaved`, and the upload dialog's close with an upload. The panel's `onMutated` still bumps `panelKey` and reads the run.

- [ ] **Step 1: Give the test kit a menu helper and day opener**

`apps/web/src/testing/mrFillsStub.ts`: `fillsStubKit(act)` also returns `openAllDays()` (clicks `mrDaysAll` when it reads "Open all") and `menu(fillId)` (clicks `fillMenu-<id>`). Existing tests that click `fillEdit-<id>`, `fillMove-<id>` or `fillDelete-<id>` call `openAllDays()` once after render and `menu(id)` before the click.

- [ ] **Step 2: Write the failing tests**

`FillTable.test.tsx` (replace the old cases):
- `a day line shows its count and totals and leaves out a zero part`: a day of buys only reads "2026-12-28 · 1 fill · bought 132 sh $4,964.52 · fees $3.47" and has no "sold".
- `only the open day's rows are in the DOM`.
- `several fills of one bucket and side are one line that opens to its pieces`: "34", "avg $43.38", "$1,474.88", "2 fills"; the pieces appear after a click on `fillLine-2026-12-21:4:buy`.
- `sources that differ read "mixed"`.
- `every fill's menu lists Delete; it is off with the reason unless the fill is deletable`: the hint is "Only the last fill of a bucket can be deleted."
- `no Move… item without onMove`; `no actions column on a closed run (no handlers)`.

`RunPanels.test.tsx` and `RunPanelsMove.test.tsx`: the existing cases, through the menu. New cases:
- `an edit keeps the opened days, the opened pieces and the days shown` (the place through a write).
- `a change of refreshKey re-reads without folding anything`.
- `a fill dated earlier than a lower id sits in its own day, and Delete follows id order` (Review Focus 2): with ids 81 (bucket 0, 2026-12-22) and 83 (bucket 0, 2026-12-21), Delete is enabled on 83 and off on 81.
- `deleting the only fill of a day removes the day and keeps the others open` and `deleting one of two pieces leaves a plain row` (Review Focus 3).
- `a menu left open closes when the list is read again without its fill` (Review Focus 5).

- [ ] **Step 3: Run them and see them fail**

Run: `bun test apps/web/src/components/mr apps/web/src/pages`

- [ ] **Step 4: Implement the table, the panel changes and the `MrRun.tsx` keys; add the strings**

- [ ] **Step 5: Run the web suite; all pass**

Run: `bun test apps/web/src`

- [ ] **Step 6: Update `docs/agentic_dev/strategies/mr/web-fills.md`** (the Fills tab: day groups, totals, lines of pieces, the menu and its Delete rule, the kept place; `Code:` and `Tests:` lines) and the Fills sentence of `docs/agentic_dev/strategies/mr/web.md` if it names the old key

- [ ] **Step 7: `bun test` and `bun run typecheck` from the repo root, then commit** `feat: MR Fills tab in day groups with day totals and a row menu`

### Task 5: History, newest first

**Files:**
- Modify: `apps/web/src/components/mr/RunHistory.tsx`, both catalogs, `docs/agentic_dev/strategies/mr/web.md`
- Test: `apps/web/src/components/mr/RunHistory.test.tsx`

**Interfaces:**
- Produces: `export const HISTORY_PER_PAGE = 20;` `MrRunHistory` keeps its props.

Rows sort by `closedOn` descending; among equal dates the later stored row comes first. The first 20 show; "Show 20 more" (`data-testid="historyMore"`) adds 20, with "{shown} of {all}" beside it; neither shows when all rows are shown. The Update button's busy state follows the row, not its position. English copy: `mrHistory.more` "Show {n} more", `mrHistory.shown` "{shown} of {all}".

- [ ] **Step 1: Write the failing tests**: `newest close first`, `equal close dates keep the later stored row first`, `25 rows show 20, then 25 after "Show 20 more", with "20 of 25" before`, `20 rows show no pager`, `Update marks the pressed row busy after the order changed`.
- [ ] **Step 2: Run** `bun test apps/web/src/components/mr/RunHistory.test.tsx` **and see them fail**
- [ ] **Step 3: Implement; add the strings**
- [ ] **Step 4: Run the tests; update the History sentence in `docs/agentic_dev/strategies/mr/web.md`; `bun test` and `bun run typecheck` from the root**
- [ ] **Step 5: Commit** `feat: MR History tab newest first, 20 at a time`

### Task 6: The tab in the address

**Files:**
- Modify: `apps/web/src/routes.ts`, `apps/web/src/components/hooks.tsx`, `apps/web/src/App.tsx`, `apps/web/src/pages/MrRun.tsx`, `apps/web/src/components/mr/RunTabs.tsx`, `docs/agentic_dev/strategies/mr/web.md`, `docs/agentic_dev/shared/web-shell.md`
- Test: `apps/web/src/routes.test.ts`, `apps/web/src/App.test.tsx`, `apps/web/src/pages/MrRun.test.tsx`

**Interfaces:**
- Produces:

```ts
// routes.ts
export const MR_RUN_TABS = ['orders', 'pending', 'fills', 'history', 'notifications'] as const;
export type MrRunTab = (typeof MR_RUN_TABS)[number];
// Route: { page: 'mrRun'; id: number; tab?: MrRunTab; notice?: number }   (notice only with tab 'notifications')
/** `#/mr/<id>` without a tab, else `#/mr/<id>?tab=<tab>`. */
export function mrRunHash(id: number, tab?: MrRunTab): string;

// hooks.tsx
/** Replaces the address without a history entry and tells `useHashRoute` (it dispatches `hashchange`). */
export function replaceHash(hash: string): void;

// MrRun.tsx
export function MrRunPage(p: { id: number; tab?: MrRunTab; highlightNoticeId?: number }): JSX.Element;
```

- `parseHash`: each of the five values is kept as `tab`; any other value, or none, gives no `tab`. `notice` is read only with `tab=notifications`, as today.
- `App.tsx`: the page is keyed by `route.id` only and gets `tab={route.tab}` and `highlightNoticeId={route.notice}`.
- `MrRunPage`: the shown tab is `tab ?? 'orders'`; it keeps no tab state of its own. A click on a tab calls `replaceHash(mrRunHash(id, next))`, for Orders too. Whenever the `tab` or `highlightNoticeId` props change after the first render, and when the tab already shown is clicked, the page does what `selectTab` does today: `panelKey` and `tabKey` are bumped and the run is read again. The upload dialog's "go to Pending" goes the same way. `RunTab` in `RunTabs.tsx` becomes `MrRunTab`.

- [ ] **Step 1: Write the failing tests**

`routes.test.ts`: `#/mr/3?tab=orders`, `?tab=fills`, `?tab=history` parse to their `tab`; `?tab=bogus` and `?tab=Fills` to no tab; `?tab=fills&notice=5` drops the notice; `mrRunHash(3)` is `'#/mr/3'`, `mrRunHash(3, 'orders')` is `'#/mr/3?tab=orders'`.

`App.test.tsx`: the case "going from #/mr/1 to #/mr/1?tab=pending remounts the run on its Pending tab" is renamed "…switches the run to its Pending tab" and keeps its assertions. New cases:
- `a click on Fills writes #/mr/1?tab=fills and adds no history entry` (`history.length` unchanged).
- `a tab click does not remount the page`: the count of `GET /api/mr/runs/1/price-history` requests stays 1 while `GET /api/mr/runs/1` grows by 1.
- `a click on Orders writes #/mr/1?tab=orders`.
- `after a click on Fills, an outside change back to #/mr/1?tab=pending shows Pending`.
- `leaving the Alerts tab of #/mr/1?tab=notifications&notice=2 drops notice from the address and the highlight`.
- `#/mr/1?tab=notifications&notice=2 then notice=1 highlights notice 1` (the existing case still passes).

- [ ] **Step 2: Run** `bun test apps/web/src/routes.test.ts apps/web/src/App.test.tsx apps/web/src/pages` **and see them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the web suite; all pass**
- [ ] **Step 5: Update the Addresses sections of `docs/agentic_dev/strategies/mr/web.md` and `docs/agentic_dev/shared/web-shell.md`** (the five `tab` values, the page keyed by id, a tab click replaces the address)
- [ ] **Step 6: `bun test` and `bun run typecheck` from the root, then commit** `feat: the MR run page keeps its tab in the address`

### Task 7: The tab bar in reach, the cards that fold

**Files:**
- Create: `apps/web/src/components/mr/FoldCard.tsx`
- Modify: `apps/web/src/components/Layout.tsx`, `apps/web/src/pages/MrRun.tsx`, `docs/agentic_dev/strategies/mr/web.md`, `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/strategies/mr/design-record.md`
- Test: `apps/web/src/components/mr/FoldCard.test.tsx`, `apps/web/src/components/Layout.test.tsx` (add to it, or create it beside `Layout.tsx` if there is none), `apps/web/src/pages/MrRun.test.tsx`

**Interfaces:**
- Consumes: `MrRunPage`'s `tab` prop and tab click (Task 6).
- Produces:

```ts
// FoldCard.tsx
export const MR_FOLD_KEY = 'st-mr-fold'; // localStorage: JSON { chart?: boolean; buckets?: boolean }, true = folded
/** A Card whose title is a button (`aria-expanded`, `data-testid={`mrFold-${id}`}`). Folded, its children stay mounted and are `hidden`. */
export function MrFoldCard(p: { id: 'chart' | 'buckets'; title: string; children: ReactNode }): JSX.Element;
```

- `Layout.tsx`: the header's height is written to `--topbar-h` on `document.documentElement` (in px) when it mounts and whenever it changes size (`ResizeObserver` when the browser has one).
- `MrRun.tsx`: the tab bar sits in a wrapper (`data-testid="mrTabBar"`) with `position: sticky`, `top: var(--topbar-h, 0px)`, the page background and a `z-index` under the top bar's 40. The Price history and Buckets cards are `MrFoldCard`s (`chart`, `buckets`).
- Scrolling, where "to the bar" means the wrapper's natural place is brought to just under the top bar:
  - the page opens with a `tab` in its address: scroll to the bar once the run is first shown;
  - the address is changed from outside to another tab: scroll to the bar;
  - a tab is clicked while the bar is stuck (its top is at the top bar's bottom edge): scroll to the bar, so the new panel starts under it;
  - a tab is clicked while the bar is not stuck, or the page opens with no tab: nothing scrolls.

- [ ] **Step 1: Write the failing tests**

`FoldCard.test.tsx`: `starts open with nothing stored`, `a click folds it, hides the children, keeps them mounted and stores { chart: true }`, `the two cards keep separate choices in one stored object`, `a stored fold is read on mount`, `junk in storage or a throwing localStorage gives an open card and no throw` (Review Focus 4).

`Layout.test.tsx`: `writes the header's height to --topbar-h`, `works without ResizeObserver`.

`MrRun.test.tsx` (stub `scrollIntoView` or `window.scrollTo` with `apps/web/src/testing/scrollShim.ts`):
- `a folded chart still hands the latest close to the Edit run dialog`.
- `opening with tab=fills scrolls to the tab bar; opening with no tab does not`.
- `a tab click while the bar is not stuck does not scroll; while it is stuck it does`.

- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Implement**; keep `MrRun.tsx` under about 300 lines by moving the tab and scroll logic into a hook file beside it in `apps/web/src/components/mr/`
- [ ] **Step 4: Run the web suite; all pass**
- [ ] **Step 5: Docs**: the page section of `docs/agentic_dev/strategies/mr/web.md` (sticky bar, the scroll rules, the fold cards and `st-mr-fold`), the top bar's `--topbar-h` in `docs/agentic_dev/shared/web-shell.md`, and one line in `docs/agentic_dev/strategies/mr/design-record.md` naming the spec and this plan
- [ ] **Step 6: `bun test` and `bun run typecheck` from the root, then commit** `feat: the MR run page's tab bar sticks, its chart and buckets fold`

---

## After the last task

- `bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` and `bun run typecheck`, all clean.
- `bun run --cwd apps/web build`. The directing session then looks at the build in a headless browser against production data (desktop 1280 and phone 390 wide; Orders, Fills and History of "28 SOXL"), pressing nothing that writes, and compares with the screenshots taken before.
- The pull request says "Closes #272".
