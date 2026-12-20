# Leftovers cleanup, PR 3 lane C: the IB tab's one request and the IB list go — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build U4 (#297.18), with owner decision 5 and call L-l.
- The pending view's left sides gain two tags: the matched order (`ib-order`) and the saved kind (`saved-kind`).
- The IB Pending tab reads only `GET /api/ib/runs/:id/pending/view`. Its edit dialog and row notes read the two tags.
- The read-only list goes: `GET /api/ib/runs/:id/pending`, `listIbPending`, `listIbPendingDays`, the web `listPending`, the `editOff` path and `pendingView.ib.listFailed`.
- Every test and script that read rows through the list moves to the view, or to the repo where the fact is stored.

**Architecture:** No new state and no migration.
- `leftItem` pushes two new `ViewTag` variants, built from facts `listIbPendingPlaced` already computes. They are hashed into `groupVersion` like every other tag.
- A test fixture, `apps/server/test/ib-view-rows.ts` (`shownRows`, `viewRows`), reads the view's left sides back into list-like rows. Moved tests and scripts then change only how they read.
- Order: server tags (T1), web (T2), tests (T3), scripts (T4), removal (T5), checks (T6). Every task leaves `bun test` and `bun run typecheck` green.

**Tech Stack:**
- Bun + TypeScript and Hono.
- React + happy-dom, with the IB tab fixtures (`apps/web/src/testing/ibPending.ts`, `apps/web/src/testing/ibReviewTab.ts`).
- bun:test, with the IB fakes (`apps/server/test/ib-pending-confirm-fixture.ts`, `apps/server/test/ib-assumed-http-fixture.ts`).
- `scripts/e2e.ts`, `scripts/demo-seed.ts`, `scripts/demo-pending.ts`.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 3: U4; decision 5; call L-l), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md` (row 297.18).

**Parent plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3.md` (lane C).

**Branch and worktree:** `chore/leftovers-pr3-c`, in its own worktree from `chore/leftovers-pr3`. The controller merges it back.

## Pre-flight

| Item | Spec says | Code today | Plan does |
| --- | --- | --- | --- |
| View tags | The tags carry the matched order and the saved kind | `leftItem` pushes `ib-label`, `books-as`, `grown`, `mark`, `edited`, `undated`. `IbPendingView` has `order` and `orderKind`, but no tag carries them. `ViewTag` lives in `apps/server/src/domain/pending-view.ts`. | T1 adds `ib-order` and `saved-kind`. Each is pushed only when it has a value. |
| `IbPendingReview.tsx` | Drops `listPending`, `editOff` and the `listFailed` path | The same path also includes the adapter option `matchedOrder`, a `useId` note id, and the stale-row branch `settle(t('ibErr.ib-not-pending'))` | T2 removes all of them. A stale Edit ends in the dialog's 409, already pinned in `apps/web/src/components/ib/IbPendingPanelRows.test.tsx`. |
| `editOff` | Part of `IbPendingReview` | It is a prop of the shared `apps/web/src/components/pending/PendingRowActions.tsx`, and IB is its only user | T2 removes it there too. Its narrow-class assertion moves into another test. |
| Web types | `listPending` goes | It returns `IbPendingDto`, which also types the dialog row, `IbReviewRow`, `pendingFillText`, the fixtures and `IbReviewNarrow.test.tsx` | T2 removes `IbPendingDto`. The fixtures get `IbPendingFixture`. `IbPendingOrderDto`, `IbPendingLabel` and `IbPendingInput` stay. |
| Catalog key | Goes if its only reader goes | Its only reader is `IbPendingReview.tsx` | T2 removes it from en and ko. The Korean string goes in the report. |
| Route and functions | The route, `listIbPending` and `listIbPendingDays` go | `listIbPendingPlaced` stays: the view and the press use it. Its `dates` parameter has one user, `listIbPendingDays`. The re-export in `apps/server/src/domain/ib/pending.ts` names both list functions. | T5 removes the route, both functions and `dates`. `listIbPendingPlaced(run, deps, parts?)` remains. The re-export becomes type-only. |
| Server tests | "about fifteen" | 12 domain files plus `shownOf` call the list. 5 files GET the route: `http-ib-pending`, `http-ib-pending-place`, `http-ib-settle-place`, `ib-assumption-once`, and the HTTP half of `ib-pending-kind`. | T3 moves them. The route's own wire tests go with the route (T5). |
| Facts the view shows otherwise | — | `cycleClosed` and `dateAfterToday` reach the view only as `disabled`, in the order `after-today`, `run-closed`, `cycle-closed`. A placed undated row is judged by its group's day. `createdAt` is stored but not shown. | Moved checks become booleans on `disabled`, with the same expected values. The `createdAt` check reads the repo. |
| Scripts | The kit and its users, `scripts/demo-seed-verify.ts`, `scripts/demo-seed-capture.ts`, `scripts/demo-pending-ib-kit.ts`, `scripts/demo-pending-mask.test.ts` | Only `scripts/e2e-ib-capture.ts:110` reads a field the decoded rows lack (`dateAfterToday`). `stateOf` reads `r.status`, which the list never had (always `null` in its JSON). `scripts/e2e-ib-capture-more.ts` is lane B's. No lane C change builds an `OrderWire`. | T4 keeps `pendingOf` and `waitingRows` as they are, and changes only what they read. It fixes line 110 and drops `r.status`. |
| Web stubs | — | `{ url: '/pending', json: [] }` appears in four page tests and in `IB_APP_ROUTES` (`apps/web/src/testing/ib.ts`). `IbRunUpload.test.tsx` pins two tab GETs. Callers of `IB_APP_ROUTES`: `AppIb.test.tsx` requests no `/pending` path. In `AppMenu.test.tsx`, `VR_APP_ROUTES` (lane B's, listed first) already answers `/pending/view` and `/pending`. | T2 removes all five stubs and pins one GET. |
| A removed route's answer | 404 | Hono's default 404 is plain text. `main.ts` sends every `/api` path to the app, with no SPA fallback. | The T5 test asserts `status === 404` only. |
| Doc caps | `confirm-checked.md` must not grow | It is at 25,556 of 25,600 bytes | T1 and T5 only shorten it. |
| Test size | — | `apps/server/test/ib-pending-view.test.ts` is 546 lines | The new tag tests go in a new file. |

## Needs from other lanes

- **Ownership:** the index plan's "Who owns what" gives lane C `apps/server/src/domain/pending-view.ts` (only `ViewTag`), `apps/web/src/components/pending/PendingRowActions.tsx` and `apps/web/src/testing/ib.ts` (only the `/pending` stub).
- **Lane B:** keeps `scripts/e2e-ib-capture-more.ts`. Lane C keeps `export const pendingOf = (k: IbKit): Promise<any[]>` with the same name, signature and array of plain rows, and does not edit that file.
  - Its rows gain `day`, `disabled`, `handOnly` and `planShares`.
  - They lose `createdAt`, `cycleClosed` and `dateAfterToday`. That file reads none of the three.
  - `AppMenu.test.tsx`'s `#/ib/1?tab=pending` case gets its view from `VR_APP_ROUTES`' `/pending/view` stub (`apps/web/src/testing/vr.ts`). If lane B drops that stub, that case needs an IB `/pending/view` stub instead. Lane B should report it.
- **Lane A:** types `OrderWire`'s `kind`, `type` and `remarks` as unions. Lane C builds no `OrderWire`. `newestSent` and `readFill` in `scripts/e2e-ib-capture-kit.ts` take one, unchanged. A typecheck failure there after the merge is fixed with a typed value, never a cast.
- **Lane D:** leaves these alone. The controller's sweep handles copied helpers in them after the merge.
  - `apps/web/src/testing/ibPending.ts`, `apps/web/src/testing/ibReviewTab.ts` and `apps/web/src/testing/ib.ts`.
  - The new `apps/server/test/ib-view-rows.ts`.
  - Every test file in this plan's Files lists.
- **Shared by section:**
  - `docs/agentic_dev/shared/pending-web.md`: "The row links" and `## Removed or legacy`.
  - `docs/agentic_dev/testing/e2e-ib.md`: the day-13 bullet.
  - Each catalog: the one removed key.

## Global Constraints

The index plan's, plus:

- **Files:** only the files in each task's Files list, plus the doc sections above.
- **The view gains no field.** The two tags exist because the IB edit dialog and the row notes show them (call L-l).
- **A moved test keeps its assertions.** Only its read path, its imports, and the field mappings this plan names may change. If a moved test fails in a way this plan did not foresee, stop and report. Never weaken it.
- **Sizes:**
  - `docs/agentic_dev/strategies/ib/confirm-checked.md` must end below 25,556 bytes.
  - `docs/agentic_dev/strategies/ib/web-pending.md` (23,042) and `pending.md` (16,200) must stay under 25,600.
  - `apps/web/src/components/ib/ibReviewAdapter.tsx` (287 lines) must stay at 300 or fewer. Otherwise move `ibReviewRow`, `matchedOrderOf` and `IbReviewRow` into a new `apps/web/src/components/ib/ibReviewRow.ts`, re-export them from the adapter, and report it.
- **Korean strings:** `pendingView.ib.listFailed` is removed. None is added or changed.

## Review Focus

1. **The tags are the facts the list carried.**
   - `ib-order` equals `IbPendingView.order`, with prices as bigints on the server and strings on the wire.
   - `saved-kind` equals the saved kind.
   - Neither tag is present when its fact is null.
   - Pinned by `apps/server/test/ib-pending-view-tags.test.ts` (T1).
2. **The edit dialog's saved kind and matched order still show, from the tags.** This holds for:
   - a row on an assumed day;
   - a row with no matched order;
   - a row whose saved kind differs from its match;
   - a row shown under another day's group, which opens dated that day and saves the kind.

   When the view cannot be read, the tab shows its one error and no "list failed" note. The tab reads `/api/ib/runs/:id/pending…` once per read. Pinned by `apps/web/src/components/ib/IbReviewEdit.test.tsx` and the new test in `apps/web/src/components/ib/IbReviewRead.test.tsx` (T2).
3. **Moved tests check what they checked.** Every change is one this plan names, and each is in the report (T3, T4).
4. **Page and press versions stay consistent.** The tags are hashed on both sides. `ibViewGroups(…, [day])` equals the full groups filtered by day (T3, "a day read alone").
5. **The removed route answers 404**, pinned in `apps/server/test/http-ib-pending.test.ts` (T5).
   - No client, script, demo, stub or agent doc names it, or names `listIbPending`, `listIbPendingDays`, IB's `listPending`, `IbPendingDto`, `editOff` or `pendingView.ib.listFailed`.
   - The only exception is a `## Removed or legacy` list (T5 Step 5's grep).

---

### Task 1: The view's `ib-order` and `saved-kind` tags, and the decoder fixture

**Files:**
- Create: `apps/server/test/ib-view-rows.ts`, `apps/server/test/ib-pending-view-tags.test.ts`
- Modify: `apps/server/src/domain/pending-view.ts` (`ViewTag`), `apps/server/src/domain/ib/pending-view.ts` (`leftItem`)
- Docs: `docs/agentic_dev/strategies/ib/pending.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md` (line 13), and the links to `pending.md#the-list` in `docs/agentic_dev/strategies/ib/web-pending.md` and `docs/agentic_dev/strategies/ib/api-more.md`

**Interfaces:**
```ts
// apps/server/src/domain/pending-view.ts: two new ViewTag members, after `undated`
| { t: 'ib-order'; side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | null; fillPrice: bigint | null }
| { t: 'saved-kind'; kind: string }

// apps/server/test/ib-view-rows.ts
export interface ShownRow {
  id: number; day: string /* the group's day */; side: 'buy' | 'sell'; shares: number; price: bigint | null; fee: number | null
  filledOn: string /* stored */; orderPrice: bigint | null; captureId: number | null; hasImage: boolean; imageKept: boolean; edited: boolean
  dateRead: boolean /* no `undated` tag */; label: string | null; planShares: number | null /* `ib-label` */; bookKind: string | null /* `books-as` */
  orderKind: string | null /* `saved-kind` */; order: IbPendingView['order'] /* `ib-order` without `t` */; dupPrice: bigint | null /* `mark`'s price */
  grownFrom: number | null /* `grown` */; disabled: ViewSide['disabled']; handOnly: ViewSide['handOnly']
}
/** Every left side whose key starts with `L`, decoded, sorted by stored date, then id. A script passes wire groups (prices as strings). */
export function shownRows(groups: readonly ViewGroup[]): ShownRow[]
/** `ibPendingView` over the parts loaded for the order day (`loadIbParts(run, deps.repos, orderDay(deps.now))`, which opens no cycle) unless given. */
export function viewRows(t: { run: IbRunRow; deps: IbPendingDeps }, parts?: IbParts): Promise<ShownRow[]>
```

- [ ] **Step 1: Write the failing tests** in `apps/server/test/ib-pending-view-tags.test.ts`.
  - Helpers:
    - `groups(t)` is `ibViewGroups(t.run, t.deps, await t.partsAt(WED))`.
    - `leftOf(gs, id)` returns `{ group, side }` for the left side `L${id}`, and throws when it is missing.
    - `names(side)` maps `side.tags` to `.t`.
    - `MAIN = { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n }`.
  - Every case starts from `threeDays()` (`apps/server/test/ib-pending-confirm-fixture.ts`). Kinds are saved with `editIbPending(t.run, id, { side, shares, price, filledOn, orderKind }, t.deps)`, using the row's own values.
  - Tests (`describe('the matched order and the saved kind of a waiting row are tags of its left side')`):
    - **"a row on an assumed day carries its matched order; a saved kind adds its own tag and the order stays the matched one"**
      - The row is `t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })`.
      - `group.replaced.length > 0`; this is the assumed day.
      - The tags contain `{ t: 'ib-order', ...MAIN }`, and `names` lacks `'saved-kind'`.
      - After saving `'average'` (`{ side: 'buy', shares: 12, price: '31.02', filledOn: A_DAY }`), the tags contain `{ t: 'saved-kind', kind: 'average' }`, `{ t: 'books-as', kind: 'average' }` and `{ t: 'ib-order', ...MAIN }`.
    - **"a row with no matched order has no ib-order tag, with or without a saved kind"**
      - The row is `t.pending({ side: 'sell', shares: 2, price: 362_000n })`.
      - The tags contain `{ t: 'ib-label', label: 'not-expected', planShares: null }`.
      - `names` lacks `'ib-order'` and `'saved-kind'`.
      - After saving `'quarter'` (`price: '36.20'`), the tags contain `{ t: 'saved-kind', kind: 'quarter' }` and still no `'ib-order'`.
    - **"a row shown under another day's group carries the order it matches on its stored day, and its saved kind"**
      - The rows are `t.pending({ captureId: 7, filledOn: A_DAY })`, then `t.pending({ captureId: 7, filledOn: A_NEXT, dateRead: false, shares: 10, price: 300_000n, orderPrice: 305_500n })`. Save `'ladder'` on the second (`price: '30.00'`, `filledOn: A_NEXT`).
      - `[group.day, side.filledOn]` equals `[A_DAY, A_NEXT]`.
      - The tags contain:
        - `{ t: 'undated', day: A_DAY, shot: 1, placed: true }`;
        - `{ t: 'saved-kind', kind: 'ladder' }`;
        - `{ t: 'ib-order', side: 'buy', type: 'loc', kind: 'average', price: 305_500n, shares: 12, outcome: 'not-filled', fillPrice: null }`.
      - This value follows the pinned "a row that only differs" case in `apps/server/test/ib-pending.test.ts`. If the run gives another value, stop and report; do not edit the expectation.
    - **"viewRows reads a row back from the view: its figures, its tags and its greying"**
      - The row is `t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })`.
      - `await viewRows(t)` equals `[{ id, day: A_DAY, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, orderPrice: 314_000n, captureId: 7, hasImage: true, imageKept: false, edited: false, dateRead: true, label: 'as-expected', planShares: null, bookKind: 'main', orderKind: null, order: MAIN, dupPrice: null, grownFrom: null, disabled: null, handOnly: null }]`.
- [ ] **Step 2: Write `apps/server/test/ib-view-rows.ts`** to the interface above. Read each tag with a typed `tagOf<T extends ViewTag['t']>(side, name)` (`Extract<ViewTag, { t: T }>`), as `apps/web/src/components/ib/ibReviewAdapter.tsx` does. Run `bun test apps/server/test/ib-pending-view-tags.test.ts`. The tag tests should fail, or the build should fail on the unknown tag names.
- [ ] **Step 3: Add the tags.**
  - Add the two members to `ViewTag`.
  - In `leftItem`, after the `undated` push, add `if (v.order !== null) tags.push({ t: 'ib-order', ...v.order })` and `if (v.orderKind !== null) tags.push({ t: 'saved-kind', kind: v.orderKind })`. Putting them last keeps the existing tags in their order.
  - Add one line to `leftItem`'s comment: "`ib-order` and `saved-kind` carry the matched order and the saved kind, which the edit dialog and the row's notes show."
- [ ] **Step 4:** `bun test apps/server/test/ib-pending-view-tags.test.ts apps/server/test/ib-pending-view.test.ts apps/server/test/ib-pending-view-closed.test.ts apps/server/test/pending-view.test.ts` → PASS.
- [ ] **Step 5: Docs.**
  - In `pending.md`, `## The list` becomes `## The waiting rows the view and the press read`. Its body:
    - **Opening:** "`listIbPendingPlaced` reads every waiting row of the run by day, then id (labelled and marked together, see [capture.md](capture.md)). The view uses them for its left sides: `leftItem` puts each fact on the side or in a tag ([the view](confirm-checked.md#a-group-is-one-day-both-sides)). The press uses them for its bookings (`judged`, `market`). For each row:"
    - **Bullets:**
      - `label` is the tag `ib-label`, with `planShares` when it `differs`, and `edited` is the tag `edited`.
      - `orderKind` is the tag `saved-kind` `{ kind }`, present only when there is one. The edit dialog's "Which order" starts at it.
      - `bookKind` is the tag `books-as`.
      - `grownFrom` is the tag `grown`. Its text stays as it is.
      - `cycleClosed` is `disabled` `cycle-closed`. Its text stays, except that "The route opens the next cycle first, under the run lock, and then lists with the parts that open returned (`openedParts`; `listIbPending`'s `parts`: one load)" becomes "The view's route opens the next cycle first, under the run lock, and then reads with the parts that open returned (`openedParts`; `ibPendingView`'s `parts`: one load)".
      - `order` is the tag `ib-order` `{ side, type, kind, price, shares, outcome, fillPrice }`, present only when there is one. It feeds the edit dialog's first "Which order" option and the row's order notes. The rest of the existing `order` text stays.
      - `dupPrice` is the tag `mark`, with no kind, day or shares. `dateRead: false` is the tag `undated`. `dateAfterToday` is `disabled` `after-today`. `orderPrice`, `fee`, `hasImage` and `imageKept` are the side's own fields.
    - **New paragraph**, the IB home of the version rule: "The tags are part of the group's version (`groupVersion`). A stored close or candle that changes a row's matched order or its outcome makes a press from the page read before it stale, as a changed label does."
    - **The deploy line**, in the same paragraph: "A press made from a page loaded before the tags were deployed is refused once as stale; the owner reads the view again."
    - The `imageKept` paragraph keeps its text, but `listIbPendingDays` becomes `listIbPendingPlaced`.
    - **`- Code:`** `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingDays`, `listIbPendingPlaced`, `inEndedCycleOf`, `IbPendingView`), `apps/server/src/domain/ib/pending-view.ts` (`leftItem`), `apps/server/src/domain/pending-view.ts` (`ViewTag`, `groupVersion`), `apps/server/src/domain/ib/pending-grown.ts` (`grownHints`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/db/repos-vision.ts` (`keptIds`). `listIbPendingDays` leaves in T5.
    - The first **`- Tests:`** line gains `apps/server/test/ib-pending-view-tags.test.ts`.
  - `[the list](#the-list)` in `pending.md`'s route table becomes `[the waiting rows](#the-waiting-rows-the-view-and-the-press-read)`. `pending.md#the-list` becomes `pending.md#the-waiting-rows-the-view-and-the-press-read` in `web-pending.md` (the grown-hint bullet) and in `api-more.md` (the list row).
  - In `confirm-checked.md`, line 13, replace ``read through `listIbPendingPlaced` (labels, marks, `edited`, `cycleClosed`). Its tags: `ib-label` (the label, with `planShares` when it `differs` from the plan's shares), `books-as` (`bookKind`), `grown` (`grownFrom`), `mark` (`dupPrice`), `edited`, `undated`.`` with ``read through `listIbPendingPlaced`; its fields and tags are [the waiting rows' facts](pending.md#the-waiting-rows-the-view-and-the-press-read).``. Check that `wc -c` is below 25,556.
- [ ] **Step 6:** `bun test scripts/agentic-docs.test.ts` → PASS. `bun run typecheck` → exit 0. `bun test` → 0 fail.
- [ ] **Step 7: Commit** `feat: the IB pending view tags each waiting row with its matched order and saved kind`.

---

### Task 2: The IB tab reads only the view; the dialog and the notes read the tags

**Files:**
- Create: `apps/web/src/components/ib/IbReviewEdit.test.tsx`
- Modify (source):
  - `apps/web/src/components/pending/pendingViewTypes.ts` (`ViewTagWire`)
  - `apps/web/src/components/ib/ibReviewAdapter.tsx` (`IbReviewRow`, `IbReviewAdapterOptions`, `matchedOrderOf`, `ibReviewRow`, `rowNotes`, `rowLinks`)
  - `apps/web/src/components/ib/IbPendingReview.tsx`
  - `apps/web/src/components/ib/IbPendingRowDialog.tsx`
  - `apps/web/src/components/ib/ibPendingRowText.ts` (`pendingFillText`)
  - `apps/web/src/components/pending/PendingRowActions.tsx`
  - `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.pending.types.ts`
  - `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Modify (fixtures): `apps/web/src/testing/ibPending.ts`, `apps/web/src/testing/ibReviewTab.ts`, `apps/web/src/testing/ib.ts` (the `/pending` stub)
- Test:
  - `apps/web/src/components/ib/IbReviewRead.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`
  - `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/api.ib.pending.test.ts`
  - `apps/web/src/pages/IbRunPending.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`, `apps/web/src/pages/IbRunPlace.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`
  - Run, unchanged: `apps/web/src/AppIb.test.tsx`, `apps/web/src/AppMenu.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/shared/pending-web.md` ("The row links", `## Removed or legacy`)

**Interfaces:**
```ts
// pendingViewTypes.ts: two new ViewTagWire members, after `undated`
| { t: 'ib-order'; side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; /** null for a market-on-close order. */ price: string | null; shares: number; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | null; fillPrice: string | null }
| { t: 'saved-kind'; kind: string }

// ibReviewAdapter.tsx
export interface IbReviewRow extends KeepAskRow {
  runId: number; id: number; side: IbSide; shares: number; price: string; fee: number | null; filledOn: string
  orderKind: IbOrderKind | null // `saved-kind`
  order: IbPendingOrderDto | null // `ib-order`
}
/** The `ib-order` tag without `t`, `kind` narrowed as the file narrows `label` today (`as IbOrderKind`); null without the tag. */
export function matchedOrderOf(side: ViewSideWire): IbPendingOrderDto | null
// ibReviewRow adds fee: side.fee, orderKind (from `saved-kind`) and order: matchedOrderOf(side).
// IbReviewAdapterOptions loses matchedOrder and editOff.

// IbPendingRowDialog.tsx
row: Pick<IbReviewRow, 'id' | 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind' | 'order'>
// ibPendingRowText.ts
export const pendingFillText = (t: Translate, row: { side: IbSide; shares: number; price: string; filledOn: string }): string
// testing/ibPending.ts
export interface IbPendingFixture { /* the fields and comments of today's IbPendingDto */ }
```

- [ ] **Step 1: Fixtures.**
  - **`apps/web/src/testing/ibPending.ts`:**
    - Add `IbPendingFixture`, and use it in place of every `IbPendingDto`.
    - At the end of `rowTags`, push `{ t: 'ib-order', ...r.order }` when `r.order !== null`, and `{ t: 'saved-kind', kind: r.orderKind }` when `r.orderKind !== null`. This is the server's order.
    - Remove `ibTab.list`, its entry in `ibTabRoutes`, `ibTab.list.body = rows` from `setIbTab`, and `ibTab.list.status = 200` from `resetIbTab`.
    - Reword the comments that mention the list.
  - **`apps/web/src/testing/ibReviewTab.ts`:** type `rows` as `IbPendingFixture`. Its header says it answers the view only.
  - **`apps/web/src/components/ib/IbReviewNarrow.test.tsx`:** type `UNPLACED` as `IbPendingFixture`, and delete both `tab.tab.list.body = [MAIN];` lines.
- [ ] **Step 2: Write the failing tests.**
  - **`apps/web/src/components/ib/IbReviewEdit.test.tsx`:**
    - Set-up as in `IbReviewRead.test.tsx` (GlobalRegistrator, `ibReviewTab()`, `start`/`stop`).
    - Helpers: `select()` is `ibPendingKindSelect`. `firstOption()` is its first option's text. `dateValue()` is the value of `ibPendingDateInput`.
    - `describe('the edit dialog of the IB Pending tab takes its row from the view')`:
      - **"a row on an assumed day starts at its matched order, with no saved kind"**
        - `mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN])`, then click `ibPendingEdit-41`.
        - `firstOption()` is `'From the matched order (Main buy)'`, `select().value` is `''`, and `dateValue()` is `'2026-12-07'`.
      - **'a row with no matched order starts at "Not set"'**
        - With `OTHER` (`IB_PENDING_BY_LABEL['not-expected']`), click `ibPendingEdit-44`.
        - `firstOption()` is `'Not set'` and the value is `''`.
      - **"a row whose saved kind differs from its match starts at the saved kind and still names the match"**
        - With `{ ...MAIN, orderKind: 'average', bookKind: 'average' }`.
        - `select().value` is `'average'`, and `firstOption()` is `'From the matched order (Main buy)'`.
      - **"a row shown under another day's group opens dated that day, with its saved kind and matched order, and saves them"**
        - Set `tab.tab.view.body` to `{ today: '2026-12-10', groups: [groupWire('2026-12-07', 5, { shots: [{ ordinal: 1, captureId: 9, rows: 1 }], lines: [lineWire('new', L48, null)] })] }`.
        - `L48` is `sideWire('L48', { side: 'buy', filledOn: '2026-12-09', orderPrice: '718000', shares: 3, price: '600000', fee: 9, shot: 1, source: 'screenshot', captureId: 9, hasImage: true, handOnly: 'undated', tags: [...] })`.
        - Its tags: `ib-label` as-expected (`planShares: null`), `books-as` `quarter`, `{ t: 'undated', day: '2026-12-07', shot: 1, placed: true }`, `{ t: 'ib-order', side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' }` and `{ t: 'saved-kind', kind: 'quarter' }`.
        - `mount(ibAssumedDetail([]), null)`, then click `ibPendingEdit-48`.
        - `dateValue()` is `'2026-12-07'`, the value is `'quarter'`, and the first option names Main buy.
        - After `h.submit()`, the PUT in `state.calls` has a `url` containing `/pending/48`, and its body matches `{ filledOn: '2026-12-07', orderKind: 'quarter' }`.
  - **`IbReviewRead.test.tsx`:**
    - Delete "a list of the waiting rows that cannot be read leaves the view up…" and "Edit on a row the list no longer has says why it did not open…".
    - Add **"reads the view alone, once per read; a view that cannot be read shows one error and no second note"**:
      - `const pendingGets = countGets('/api/ib/runs/5/pending')` (from `apps/web/src/testing/upload.ts`).
      - `setIbTab([IB_DAY_FILLED], [MAIN])`, then `mount(…, null)`. `pendingGets()` is 1 and `tab.tab.view.gets` is 1.
      - Set the view to status 500 with body `{ error: 'boom' }`, then `mount(…, null, {}, 1)`.
      - `pendingGets()` is 2, `document.querySelectorAll('[role="alert"]')` has length 1, and `query('ibPendingListFailed')` is null.
  - **`ibReviewAdapter.test.ts`:**
    - The existing `ibReviewRow` `toEqual` gains `fee: null, orderKind: null, order: null`.
    - Add **"carries the fee, the saved kind and the matched order of the tags; a row without the tags has neither"**:
      - Take `order = { side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' }` and `tagged = sideWire('L43', { fee: 9, price: myr('60.00'), tags: [{ t: 'ib-order', ...order }, { t: 'saved-kind', kind: 'average' }] })`.
      - `ibReviewRow(tagged, group)` matches `{ id: 43, fee: 9, orderKind: 'average', order }`.
      - `matchedOrderOf(tagged)` equals `order`, and `matchedOrderOf(dated)` is null.
  - **`IbRunUpload.test.tsx`:** delete the `/pending` stub. `expect(tabGets()).toBe(2)` becomes `toBe(1)`. The comment becomes "the tab it opens reads its view once, and nothing else".
  - **`IbRunPending.test.tsx`, `IbRunPendingTab.test.tsx`, `IbRunPlace.test.tsx`:** delete the `{ url: '/pending', json: [] }` stub.
  - **`apps/web/src/testing/ib.ts`:** delete `{ url: '/pending', json: [] },` from `IB_APP_ROUTES`. Nothing reads it once the tab stops reading the list. `AppIb.test.tsx` requests no `/pending` path, and in `AppMenu.test.tsx` `VR_APP_ROUTES` answers first. Keep the comment above the array as it is.
  - Run `bun test apps/web/src/components/ib apps/web/src/pages/IbRunUpload.test.tsx`. `IbReviewEdit`, the new `IbReviewRead` test, `ibReviewAdapter.test.ts` (the missing export) and `IbRunUpload` should fail.
- [ ] **Step 3: Change the code.**
  - **`pendingViewTypes.ts`:** add the two members.
  - **`ibReviewAdapter.tsx`:**
    - Declare `IbReviewRow` as above, with no `IbPendingDto`, and add `IbSide` to the imports.
    - Delete `matchedOrder` and `editOff` from the options.
    - Add `matchedOrderOf` after `tagOf`.
    - `ibReviewRow` adds `fee`, `orderKind` (`(tagOf(side, 'saved-kind')?.kind ?? null) as IbOrderKind | null`) and `order`. Its comment names the two tags.
    - `rowNotes` reads `matchedOrderOf(side)`.
    - `rowLinks` drops `editOff={…}`.
  - **`IbPendingReview.tsx`:**
    - The header says the tab reads its own view alone, and the row's tags carry the saved kind and the matched order.
    - The read is `usePendingView(() => ibApi.pendingView(runId), [runId], refreshKey)`.
    - `editing` becomes `IbReviewRow | null`.
    - `onEdit` is `if (asking.current || acting.current) return; setEditing(row);`.
    - Delete `useId`/`listNoteId`, `const { rows } = data`, the adapter's `matchedOrder`/`editOff` lines, the `ibPendingListFailed` block and the `IbPendingDto` import.
  - **`IbPendingRowDialog.tsx`:** the `row` type as above (a type import of `IbReviewRow`). The `onStale` comment says "The view must be read again".
  - **`ibPendingRowText.ts`:** `pendingFillText`'s inline type as above.
  - **`PendingRowActions.tsx`:** delete the `editOff` prop, its comment, its destructuring, `aria-describedby` and `disabled`.
  - **`api.ib.ts`:** delete `listPending` from `IbApi` and from the client, and `IbPendingDto` from the import.
  - **`api.ib.pending.types.ts`:** delete `IbPendingDto`. The header's file list becomes `apps/server/src/domain/ib/{pending-list,pending-labels}.ts`.
  - **Catalogs:** delete `"pendingView.ib.listFailed"` from `en.json` and `ko.json`.
  - **`PendingRowActions.test.tsx`:** delete "draws an Edit that cannot open now disabled…", and add `expect(btn(`xPending${kind}-7`).className).toContain('max-[959px]:py-1.5')` to the first test's loop.
  - **`api.ib.pending.test.ts`:** delete the `listPending` row of `ROWS`, and the `rows` recorder with its assertion. The test becomes "the view and the press resolve to what the server answers".
- [ ] **Step 4: Run.**
  - `bun test apps/web` → 0 fail, `AppIb.test.tsx` and `AppMenu.test.tsx` included. `bun run typecheck` → exit 0.
  - Then `grep -rnE "listPending|IbPendingDto|editOff|listFailed|ibPendingListFailed|matchedOrder\b|url: '/pending'," apps/web/src`. It should find only VR's own (lane B's) and nothing of IB's.
- [ ] **Step 5: Docs.**
  - **`web-pending.md`:**
    - The phrase "and, with it, the list of the waiting rows (`listPending`: the edit dialog needs the order kind saved on a row, and a row's notes the order it matches, which the view does not carry), once" becomes "alone, one request per read (the tags `ib-order` and `saved-kind` carry the order a row matches and the kind saved on it: [the waiting rows](pending.md#the-waiting-rows-the-view-and-the-press-read)), once".
    - Delete the sentence that starts "A list that fails does not fail the view:" and ends "and the boxes, Reject and the press work.".
    - The `- Code:` symbol list `(`pendingView`, `listPending`)` becomes `(`pendingView`)`.
    - "the adapter draws the view's tags, and what the list says of the row's order, as small notes" becomes "the adapter draws the view's tags as small notes".
    - "(`matchedOrder`, the list's `order`)" becomes "(`matchedOrderOf`, its `ib-order` tag)".
    - "on the row as the list has it (`ibReviewRow` gives its id; a row with no date read opens dated the group's day, where a tick books it; for a row the list no longer has the panel says `ibErr.ib-not-pending` and the view is read again instead)" becomes "on the row as the view shows it (`ibReviewRow`: its figures, its fee, the kind of its `saved-kind` tag and the order of its `ib-order` tag; a row with no date read opens dated the group's day, where a tick books it)".
    - That section's `- Code:` line gains `matchedOrderOf`, and its `- Tests:` line gains `apps/web/src/components/ib/IbReviewEdit.test.tsx`.
    - Delete the Known limits bullet "The tab reads the list of waiting rows beside the view…".
    - Under `## Removed or legacy`, add: "- The tab's second request, the list of the waiting rows (`ibApi.listPending`, `IbPendingDto`), is gone, with the note drawn when it failed (`ibPendingListFailed`, `pendingView.ib.listFailed`), the adapter's `matchedOrder` and `editOff`, and the panel's `ibErr.ib-not-pending` for a row the list no longer had (a stale Edit ends in the dialog's 409)."
  - **`shared/pending-web.md`:**
    - In "The row links", delete the sentence "`editOff` draws Edit disabled and described by the element of that id, which says why it cannot open now (IB, while the list of its waiting rows could not be read)."
    - Under `## Removed or legacy`, add: "- `PendingRowActions`' `editOff` (IB's Edit drawn disabled while its list could not be read) is gone with that list."
  - `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit** `feat: the IB Pending tab reads only its view; the edit dialog takes the saved kind and the matched order from the tags`.

---

### Task 3: Server tests read rows through the view

**Files:**
- Modify (fixture): `apps/server/test/ib-pending-confirm-fixture.ts` (`shownOf`)
- Modify (domain tests): `apps/server/test/ib-capture.test.ts`, `apps/server/test/ib-cycle-lock.test.ts`, `apps/server/test/ib-pending-confirm-booked.test.ts`, `apps/server/test/ib-pending-confirm-day.test.ts`, `apps/server/test/ib-pending-confirm-marks.test.ts`, `apps/server/test/ib-pending-grown.test.ts`, `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending-loose.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`, `apps/server/test/ib-pending-unchecked.test.ts`, `apps/server/test/ib-pending.test.ts`
- Modify (HTTP tests): `apps/server/test/http-ib-pending.test.ts` (outside the list's own describe), `apps/server/test/http-ib-pending-place.test.ts`, `apps/server/test/http-ib-settle-place.test.ts`, `apps/server/test/ib-assumption-once.test.ts`
- Docs: none. Every file stays named in the same `Tests:` lines.

**Rules** (every other assertion stays as it is):

| Today | After |
| --- | --- |
| `listIbPending(X.run, X.deps)`, `listIbPendingDays(X.run, X.deps)` | `viewRows(X)`, imported from `./ib-view-rows`. Other imports stay. |
| A GET of `/api/ib/runs/${…}/pending`, then `.body` used as rows | `shownRows((await s.req('GET', `…/pending/view`)).body.groups)` |
| `r.cycleClosed` | `r.disabled === 'cycle-closed'` |
| `r.dateAfterToday` | `r.disabled === 'after-today'` |
| `createdAt` in a row check | read from `ibPendingRepo.get` (`t.stored(id)` in `ib-pending.test.ts`) |

`viewRows` opens no cycle, as the list did when called without `parts`. A GET of `/pending/view` opens the next cycle as the list route did. So the `t.f.ib.cycles` assertions keep their values.

- [ ] **Step 1: Mechanical moves.**
  - `shownOf` returns `{ label: r.label as IbPendingLabel, kind: r.bookKind, marked: r.dupPrice !== null }`, taking `r` from `viewRows(t)`. Its import becomes `import type { IbPendingDeps }`.
  - `ib-pending-confirm-booked`, `-confirm-marks`, `-grown`, `-loose`, `-settled-by-hand`, `-unchecked` (line 33: `viewRows(confirmed)`), and the domain half of `ib-pending-kind`: apply rule 1.
  - `ib-capture.test.ts`: `const list = () => viewRows({ run, deps: { repos, now: nyNow(TODAY, '10:00') } })`.
- [ ] **Step 2: Greying.**
  - In `ib-cycle-lock` (four tests) and `ib-pending-list-open` (two tests), `[r.id, r.cycleClosed]` becomes `[r.id, r.disabled === 'cycle-closed']`, with the same expected arrays.
  - Renames:
    - "is listed cycleClosed: true, …" becomes "is greyed cycle-closed in the view, …".
    - "lists a row dated in it cycleClosed" becomes "greys a row dated in it cycle-closed".
    - "is not cycleClosed" becomes "is not greyed cycle-closed".
    - "not cycleClosed, and its press answers ib-before-start" becomes "not greyed cycle-closed, and its press answers ib-before-start".
- [ ] **Step 3: `ib-pending.test.ts`.**
  - `describe('listIbPending')` becomes `describe('the waiting rows as the view shows them')`.
  - The first test's full row is `{ id: exact, day: A_DAY, captureId: 7, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: 314_000n, hasImage: true, imageKept: false, label: 'as-expected', planShares: null, edited: false, disabled: null, handOnly: null, orderKind: null, bookKind: 'main', grownFrom: null, order: { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n } }`. Add `expect((await t.stored(exact))!.createdAt).toEqual(expect.any(String))`.
  - "a row dated after today is flagged" uses rule 4.
  - A row taken from `viewRows` reads only fields `ShownRow` has.
- [ ] **Step 4: `ib-pending-confirm-day.test.ts`.**
  - The describe becomes "a day read alone is the day as the full view shows it". Its set-up stays.
  - `full = await viewRows(t)`, and its `id` and `dupPrice` assertions stay as they are.
  - Then, with `parts = await t.partsAt(WED)` and `all = await ibViewGroups(t.run, t.deps, parts)`:
    - for each `day` of `[A_DAY, A_NEXT]`, `ibViewGroups(t.run, t.deps, parts, [day])` equals `all.filter((g) => g.day === day)`;
    - `ibViewGroups(…, [])` equals `[]`.
- [ ] **Step 5: HTTP reads.**
  - `http-ib-pending-place.test.ts:28` and `http-ib-settle-place.test.ts:91`: apply rule 2. Their `toMatchObject` objects stay.
  - `ib-pending-kind.test.ts`: add `rowsOf(s: AssumedHttp)`, which is rule 2 for `s.runId`. Lines 40, 43, 67 and 70 read `(await rowsOf(s))[0]`; the PUT paths stay.
  - `ib-assumption-once.test.ts`:
    - "GET /pending loads the parts once" becomes "GET /pending/view loads the parts once".
    - It requests `/pending/view` and expects `shownRows(res.body.groups)` to have length 1.
    - `toHaveBeenCalledTimes(1)` stays. If it fails, stop and report.
  - `http-ib-pending.test.ts`:
    - The reject test's `{ status: 200, body: [] }` check becomes `expect(shownRows((await s.req('GET', `${s.base}/view`)).body.groups)).toEqual([])`.
    - The scoping test GETs `${base}/view` and `${vrBase}/view`, still `NOT_FOUND`.
    - The 401 test's GET path becomes `${s.base}/view`.
- [ ] **Step 6: Run.**
  - `bun test apps/server` → 0 fail. `bun run typecheck` → exit 0.
  - `grep -rnE "listIbPending\b|listIbPendingDays|\.cycleClosed|\.dateAfterToday" apps/server/test` → the only hits are inside `http-ib-pending.test.ts`'s own list describe.
- [ ] **Step 7: Commit** `test: IB server tests read the waiting rows through the view`.

---

### Task 4: The IB scripts and demos read rows through the view

**Files:**
- Modify: `scripts/e2e-ib-capture-kit.ts` (`pendingOf`), `scripts/e2e-ib-capture.ts` (line 110), `scripts/demo-seed-verify.ts`, `scripts/demo-seed-capture.ts` (`storyG`, `verifyScreenshots`), `scripts/demo-pending-ib-kit.ts` (`waitingRows`, `stateOf`), `scripts/demo-pending-mask.test.ts`
- Unchanged, but reading through `pendingOf`: `scripts/e2e-ib-capture-keep.ts`, `scripts/e2e-ib-capture-total.ts`, `scripts/e2e-ib-fills-rows.ts`, `scripts/e2e-ib-candles-more.ts`. `scripts/e2e-ib-capture-more.ts` reads the same way, but it is lane B's.
- Docs: `docs/agentic_dev/testing/e2e-ib.md` (the day-13 bullet)

Every change imports `shownRows` from `../apps/server/test/ib-view-rows`. No change builds an `OrderWire`.

- [ ] **Step 1:** `export const pendingOf = async (k: IbKit): Promise<any[]> => shownRows(await viewOf(k))`. Its comment: "The run's waiting rows as its view shows them, read back by `shownRows`: by stored date, then id." The name, the signature and the array answer stay (lane B).
- [ ] **Step 2:** In `scripts/e2e-ib-capture.ts:110`, `r.dateAfterToday === false` becomes `r.disabled !== 'after-today'`.
- [ ] **Step 3:** These three reads become `shownRows((await …get(`/ib/runs/${id}/pending/view`)).groups)`:
  - `scripts/demo-seed-capture.ts`, line 86 (`st.k.get`);
  - `scripts/demo-seed-capture.ts`, line 115 (`get`);
  - `scripts/demo-seed-verify.ts`, line 135 (`get`, in the `for`).
- [ ] **Step 4:** `scripts/demo-pending-ib-kit.ts`:
  - `waitingRows(d, runId)` keeps its signature. It reads `/ib/runs/${runId}/pending/view` (`const view: any = await (…).json()`) and returns `shownRows(view.groups)`.
  - `stateOf` maps `[r.id, r.shares, r.price]`; the always-null `r.status` goes. Its comment becomes "the run's fills, which rows still wait (with their shares and prices) and the settle marks".
- [ ] **Step 5:** `scripts/demo-pending-mask.test.ts:61` reads `/api/ib/runs/${id}/pending/view` and takes `rows = shownRows(view.groups)`.
- [ ] **Step 6:** In `e2e-ib.md`, "and the list shows `imageKept: true`" becomes "and the view shows `imageKept: true`".
- [ ] **Step 7: Run.**
  - `bun run typecheck`, `bun test` and `bun test scripts/agentic-docs.test.ts` → green.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → `e2e OK`. One rerun is allowed for #258; record it if used.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test scripts/demo-pending-mask.test.ts` → PASS.
  - `bun scripts/demo-seed.ts st_demo_ib_c` → `250 checks passed`. Then `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE st_demo_ib_c'`.
  - `bun --no-env-file scripts/demo-pending.ts st_demo_pending_c` → all checks pass. Then drop `st_demo_pending_c` the same way.
  - If a script needs a field the decoded rows lack, stop and report it. Do not add it to the view.
- [ ] **Step 8: Commit** `test: IB scripts and demos read the waiting rows through the view`.

---

### Task 5: Remove the IB list route, `listIbPending` and `listIbPendingDays`

**Files:**
- Modify: `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/domain/ib/pending-view.ts` (the `ibViewRead` call)
- Test: `apps/server/test/http-ib-pending.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/pending.md`, `docs/agentic_dev/strategies/ib/api-more.md`, `docs/agentic_dev/strategies/ib/capture.md`, `docs/agentic_dev/strategies/ib/states.md`, `docs/agentic_dev/strategies/ib/split-owner.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md` (line 36), `docs/agentic_dev/strategies/ib/vision-review.md` (line 15)

**Interfaces:**
```ts
export async function listIbPendingPlaced(run: IbRunRow, deps: IbPendingDeps, parts?: IbParts): Promise<{ view: IbPendingView; judged: IbDayPlace | null; market: boolean }[]>
export type { IbPendingDeps, IbPendingView } from './pending-list' // apps/server/src/domain/ib/pending.ts
```

- [ ] **Step 1: The failing 404 test.** The two tests of `describe('GET /api/ib/runs/:id/pending')` become one: **"is gone: the address answers 404 while a row waits, and the view still answers"**.
  - Set-up: `withRun()`, `s.sent('2026-12-07', DAY_ORDERS)`, `s.pending({ orderPrice: 314_000n })`.
  - `(await s.app.request(s.base, { headers: s.auth })).status` is 404.
  - `s.req('GET', `${s.base}/view`)` has status 200, and `shownRows(view.body.groups)` has length 1.
  - Run it → FAIL (200).
- [ ] **Step 2: Remove.**
  - **Route file:** delete the list GET and its comment, and drop `listIbPending` from the import. The router comment becomes "The waiting rows of a screenshot: view, edit, press, reject."
  - **`pending-list.ts`:**
    - Delete `listIbPendingDays` and `listIbPending`.
    - `listIbPendingPlaced` takes the new signature. It reads `listForRun(run.id, 'pending')` with no `wanted` filter.
    - Its comment absorbs the per-day labelling and `dupPrice` sentences of the deleted `listIbPendingDays` comment. "computed on every list" becomes "computed on every read". Its `parts` sentence becomes "`openedParts`, or a write's `beginWrite`, which has opened the next cycle".
    - `labelWaiting`'s comment: "as the list and the intake count them" becomes "as the view and the intake count them".
  - **`ibViewRead`:** `listIbPendingPlaced(run, deps, parts)`.
  - **`pending.ts`:** the re-export becomes type-only, as above.
  - `apps/server/test/ib-pending-confirm-place.test.ts` already calls `listIbPendingPlaced(run, deps)` and is unchanged.
  - Run: `bun test apps/server` → 0 fail. `bun run typecheck` → exit 0.
- [ ] **Step 3: Docs.**
  - **`pending.md`:**
    - The Scope's "(list, view, edit, press, reject)" becomes "(view, edit, press, reject)".
    - Delete the route-table row.
    - Drop `listIbPendingDays` from the waiting rows' `- Code:` line.
    - Under `## Removed or legacy`, add: "- `GET /api/ib/runs/:id/pending` (`listIbPending`, `listIbPendingDays`, and the `dates` of `listIbPendingPlaced`) is gone (owner decision 5 of `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md`). The view's `ib-order` and `saved-kind` tags carry what the tab read it for, and that address answers 404. The web client's `listPending` went with it ([web-pending.md](web-pending.md#removed-or-legacy))."
  - **`api-more.md`:** delete the list row, and drop `listIbPending` from the `- Code:` line.
  - **`capture.md`:**
    - "that the list will show marked" becomes "that the view will show marked".
    - "`listIbPendingDays` calls the same function, so the reply and the list agree." becomes "`listIbPendingPlaced` calls the same function, so the reply and the view agree."
    - "Every list (`GET /api/ib/runs/:id/pending`) works the marks out again" becomes "Every read of the waiting rows (`listIbPendingPlaced`, for the view and the press) works the marks out again".
    - "The list shows, per row," becomes "The view shows, per row,".
    - "The view's `dupPrice` is that price, null for none." becomes "A row's `dupPrice` (`IbPendingView`) is that price, null for none; the view shows it as the `mark` tag."
    - `listIbPendingDays` becomes `listIbPendingPlaced` in the marks `- Code:` line and in the loose-fills paragraph.
  - **`states.md` line 70:**
    - "The pending list's closed-cycle check reads" becomes "The closed-cycle check of the waiting rows (`inEndedCycleOf`) reads".
    - In the readers' list, "`GET /api/ib/runs/:id/pending`" becomes "`GET /api/ib/runs/:id/pending/view`".
  - **`split-owner.md` line 49:** "the one reader the pending list and the settle share" becomes "the one reader the waiting rows' closed-cycle check and the settle share".
  - **`confirm-checked.md` line 36:** "(`openedParts`, which may open the next cycle, as the list does)" becomes "(`openedParts`, which may open the next cycle)". It must be smaller than after T1.
  - **`vision-review.md` line 15:** "(`isIbEdited`; the list's `edited`)" becomes "(`isIbEdited`; the view's `edited` tag)".
- [ ] **Step 4:** `bun test scripts/agentic-docs.test.ts` → PASS. `bun test` → 0 fail. `bun run typecheck` → exit 0.
- [ ] **Step 5: Grep.**

  ```
  grep -rnE "ib/runs/[^/ ]+/pending([\`'\") |]|$)|listIbPending\b|listIbPendingDays|IbPendingDto|editOff|listFailed|ibPendingListFailed" apps packages scripts docs/agentic_dev README.md
  ```

  Allowed hits:
  - base paths that other routes extend (`withRun`'s `base`, `ib-pending-kind`'s `url`, the kit's PUT and reject paths);
  - the new 404 test;
  - lines inside a `## Removed or legacy` list.

  Fix any other hit here.
- [ ] **Step 6: Commit** `refactor: remove the read-only IB pending list route and listIbPending`.

---

### Task 6: Lane checks and report

**Every file the lane touches:**
- **Server source:**
  - `apps/server/src/domain/pending-view.ts`
  - `apps/server/src/domain/ib/pending-view.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/pending.ts`
  - `apps/server/src/http/routes/ib-pending.ts`
- **Server tests:**
  - New: `apps/server/test/ib-view-rows.ts`, `apps/server/test/ib-pending-view-tags.test.ts`
  - Fixture: `apps/server/test/ib-pending-confirm-fixture.ts`
  - Domain: `apps/server/test/ib-capture.test.ts`, `apps/server/test/ib-cycle-lock.test.ts`, `apps/server/test/ib-pending-confirm-booked.test.ts`, `apps/server/test/ib-pending-confirm-day.test.ts`, `apps/server/test/ib-pending-confirm-marks.test.ts`, `apps/server/test/ib-pending-grown.test.ts`, `apps/server/test/ib-pending-kind.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`, `apps/server/test/ib-pending-loose.test.ts`, `apps/server/test/ib-pending-settled-by-hand.test.ts`, `apps/server/test/ib-pending-unchecked.test.ts`, `apps/server/test/ib-pending.test.ts`
  - HTTP: `apps/server/test/http-ib-pending.test.ts`, `apps/server/test/http-ib-pending-place.test.ts`, `apps/server/test/http-ib-settle-place.test.ts`, `apps/server/test/ib-assumption-once.test.ts`
- **Web source:**
  - `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/components/pending/PendingRowActions.tsx`
  - `apps/web/src/components/ib/ibReviewAdapter.tsx` (plus `apps/web/src/components/ib/ibReviewRow.ts` only under the size rule), `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/components/ib/IbPendingRowDialog.tsx`, `apps/web/src/components/ib/ibPendingRowText.ts`
  - `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.pending.types.ts`
  - `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
  - `apps/web/src/testing/ibPending.ts`, `apps/web/src/testing/ibReviewTab.ts`, `apps/web/src/testing/ib.ts`
- **Web tests:**
  - New: `apps/web/src/components/ib/IbReviewEdit.test.tsx`
  - Changed: `apps/web/src/components/ib/IbReviewRead.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`, `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/api.ib.pending.test.ts`, `apps/web/src/pages/IbRunPending.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`, `apps/web/src/pages/IbRunPlace.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`
- **Scripts:** `scripts/e2e-ib-capture-kit.ts`, `scripts/e2e-ib-capture.ts`, `scripts/demo-seed-verify.ts`, `scripts/demo-seed-capture.ts`, `scripts/demo-pending-ib-kit.ts`, `scripts/demo-pending-mask.test.ts`
- **Docs:**
  - IB topics: `docs/agentic_dev/strategies/ib/pending.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md`, `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/strategies/ib/api-more.md`, `docs/agentic_dev/strategies/ib/capture.md`, `docs/agentic_dev/strategies/ib/states.md`, `docs/agentic_dev/strategies/ib/split-owner.md`, `docs/agentic_dev/strategies/ib/vision-review.md`
  - By section: `docs/agentic_dev/shared/pending-web.md` (two sections), `docs/agentic_dev/testing/e2e-ib.md` (one bullet)

Steps:
- [ ] **Step 1:** `bun test` → 0 fail.
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS. Record:
  - the byte sizes of `confirm-checked.md` (below 25,556), `web-pending.md`, `pending.md`, `capture.md` and `shared/pending-web.md`;
  - the line count of `apps/web/src/components/ib/ibReviewAdapter.tsx` (300 or fewer).
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → `e2e OK — <n> assertions passed`. One rerun is allowed for #258; record it if used.
- [ ] **Step 6:** Each moved script once more:
  - `bun scripts/demo-seed.ts st_demo_ib_c`, then drop `st_demo_ib_c`.
  - `bun --no-env-file scripts/demo-pending.ts st_demo_pending_c`, then drop `st_demo_pending_c`.
  - `scripts/demo-pending-mask.test.ts` ran in Step 4, and the kit's users in Step 5.
- [ ] **Step 7:** `git log --oneline chore/leftovers-pr3..HEAD` → five commits. Report:
  - **Commits and checks:** every commit and check result, reruns included.
  - **Korean strings:** one removed, none added or changed. `pendingView.ib.listFailed` was "대기 중인 행의 세부 내용을 읽지 못했습니다. 읽을 때까지 수정은 쓸 수 없고, 주문 안내와 경고(예: \"이 주문은 내지 않았습니다\")도 표시되지 않습니다."
  - **Other lanes' files:**
    - none edited;
    - `scripts/e2e-ib-capture-more.ts` was left untouched, with `pendingOf` kept;
    - `AppMenu.test.tsx` relies on `VR_APP_ROUTES`' `/pending/view` for the IB tab case.
  - **Assertion changes, with reasons:**
    - `cycleClosed` checks read `disabled === 'cycle-closed'` (`ib-cycle-lock`, `ib-pending-list-open`), with the same expected values.
    - `ib-pending.test.ts`:
      - the full row gains `day`, `planShares`, `disabled` and `handOnly`;
      - it loses `createdAt`, which moves to the repo, plus `dateAfterToday` and `cycleClosed`;
      - the after-today check reads `disabled`.
    - "a day read alone" compares `ibViewGroups(…, [day])`, because `dates` is gone.
    - `IbReviewRead`: the list-failed and row-gone tests are removed (the 409 path stays pinned in `IbPendingPanelRows.test.tsx`), and one test pins one request and one error.
    - `PendingRowActions`: the `editOff` test is removed, and its narrow-class assertion moves into the first test.
    - `IbRunUpload`: two tab GETs become one.
    - `api.ib.pending.test.ts`: the `listPending` row and its assertion are removed.
    - `ibReviewAdapter.test.ts`: the row gains `fee`, `orderKind` and `order`.
    - `http-ib-pending`: the list's wire-shape and empty-list tests become the 404 test, and the scoping and 401 tests GET `/view`.
    - `ib-assumption-once`: the test reads `/pending/view`.
    - `scripts/e2e-ib-capture.ts:110`: `dateAfterToday === false` becomes `disabled !== 'after-today'`.
    - `stateOf`: the always-null `status` goes.
    - The `/pending` stubs are removed from four page tests and from `IB_APP_ROUTES`.

---

## Self-review

- **Spec coverage:**
  - the tags: T1;
  - the tab's one request, `editOff`, `listFailed`, the web `listPending` and the dead stubs: T2;
  - the server tests: T3;
  - the named scripts: T4;
  - the route and both functions: T5.
- **Index Review Focus:** items 2 and 5 are pinned by the named tests in T2 and T5.
- **Green after every task:**
  - T1 only adds.
  - T2 drops the web's only caller.
  - T3 and T4 stop every other caller while the route stands.
  - T5 removes it.
- **Names used across tasks:**
  - `shownRows`, `viewRows`, `ShownRow` (T1; used in T3, T4 and T5);
  - `matchedOrderOf`, `IbReviewRow`, `IbPendingFixture` (T2);
  - `listIbPendingPlaced(run, deps, parts?)` (T5; called only by `ibViewRead` and `apps/server/test/ib-pending-confirm-place.test.ts`);
  - the anchor `#the-waiting-rows-the-view-and-the-press-read` (T1; used in T2).
