# Leftovers cleanup, PR 3 lane B: the VR single confirm and the VR list go — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build D4 for Value Rebalancing (#297.6, owner decision 5, call L-l). `POST /api/vr/runs/:id/pending/:pid/confirm` and `GET /api/vr/runs/:id/pending` are removed, with their domain functions, their repository methods, the fake's copies and the web client's two calls. Every test, script and demo that booked through the confirm books through the press (`confirmCheckedVr`, `POST /api/vr/runs/:id/pending/confirm-checked`) or `writeDay`, and every one that read the list reads the view (`vrViewGroups`, `GET /api/vr/runs/:id/pending/view`), the repository or the run's `pendingCount`.

**Architecture:** Tests and scripts move first, onto four small helpers that tick rows in the view and read the view's left sides back as list-like rows. The removal comes next, in one commit with its docs and the two 404 tests. A last commit drops the fields the removal leaves with no reader (controller ruling 2). No new state, no migration, and no new view field. Rules the press shares with the old confirm (fee, identity, format and books checks, image drop) keep their tests, now driven through the press. Rules that only the confirm had (the `seen` guard, its id refusals, its 201 answer) lose their tests.

**Tech Stack:** Bun + TypeScript, Hono, bun:test with the VR fakes (`apps/server/test/vr-fakes.ts`) and the press fixture (`apps/server/test/vr-confirm-checked-fixture.ts`), the operator smoke (`scripts/e2e.ts`) and the pending demo (`scripts/demo-pending.ts`).

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 3: D4, call L-l), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md` (row 297.6).

**Parent plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3.md` (lane B).

**Branch and worktree:** `chore/leftovers-pr3-b`, in its own worktree from `chore/leftovers-pr3`; merged back by the controller.

## Pre-flight

| Item | Spec says | Code today | Plan does |
| --- | --- | --- | --- |
| The single confirm | Remove the route and `confirmVrPending` | The route is in `apps/server/src/http/routes/vr-pending.ts` (`/runs/:id/pending/:pid/confirm`, with `wantsKeep` shared with reject). The domain has `confirmVrPending`, `confirmReplacing` and `sameCapture` in `apps/server/src/domain/vr/pending.ts`. The repository has `confirm` and `confirmReplacing`, with `VrConfirmReplacing`. The fake has copies of both plus a `confirming` set. The web has `vrApi.confirmPending`. | Task 6 removes all of it. `wantsKeep` stays for reject. |
| The VR list | Remove `GET /api/vr/runs/:id/pending` | The route calls `listVrPending`; the web has `vrApi.listPending`. No web page or component calls either: the Pending tab reads the view. | Task 6 removes them. `pendingViews` and `VrPendingView` (`apps/server/src/domain/vr/pending-support.ts`) stay, because `vrViewGroups` builds on them. |
| Who booked through the confirm | Move to the press or `writeDay` | 10 domain test files, 3 HTTP test files, 7 repository-level test files, `scripts/e2e-vr-capture.ts`, `scripts/demo-pending-vr.ts`, and the refusal table in `scripts/e2e-vr-closed.ts` | Tasks 1 to 5 |
| The closed run's confirm in the smoke (controller ruling 1) | Move it to the press | The press route checks the body (`readPressBody`, so a malformed body is 422 first), then refuses a closed run with 409 `run-closed` before the first day (`requireOpenVrRun` in `apps/server/src/http/routes/vr-pending.ts`). The view still answers on a closed run, with each left side greyed `run-closed`. The refusal table already has a press with `{ groups: [] }`. | The confirm row becomes a press that ticks the waiting row, with the body built from the closed run's view. It expects 409 `run-closed`; the table's snapshot check shows nothing was booked (Task 5 Step 3). |
| Who read the list | Move to the view or the repository | The same test files plus `scripts/e2e-vr-capture.ts`, `scripts/e2e-vr-closed.ts`, `scripts/e2e-confirm-checked-vr.ts`, `scripts/demo-pending-vr.ts`, and `scripts/e2e-ib-capture-more.ts` (one VR read at line 209, in a file the index plan gives to no lane by name) | View-backed helpers; the run's `pendingCount` for the IB script |
| A test that pins the confirm | — | `apps/server/test/http-vr-confirm-checked.test.ts` has "the single confirm route still answers 201" | That test flips to "gone: 404, nothing booked", as the IB one did (`apps/server/test/http-ib-confirm-checked.test.ts`) |
| An updating row | — | The single confirm deleted the fill that an updating row replaces with no tick. The press deletes it only when its `R` key is in `delete`. | The helpers tick that delete for every `update` line, so the books come out the same. Two probed cases differ; they are listed in Task 2. |
| What a removed route answers | 404 | Hono's default 404 is `404 Not Found` in plain text, not the JSON `{ error: 'not found' }` | The new tests assert `status === 404` only, as the IB test does |
| Web types | — | `VrPendingDto` (`apps/web/src/api.vr.types.ts`) still types the view fixtures (`apps/web/src/testing/vrPending.ts`, `apps/web/src/testing/vr.ts`) and three VR components | It stays. Only its import in `apps/web/src/api.vr.ts` goes. |
| Fields the removal leaves unread (controller ruling 2) | Remove a field only where nothing reads it after the removal | See the four rows below | Task 7 removes all four, with their docs |
| `VrPendingView.dateAfterToday` (`apps/server/src/domain/vr/pending-support.ts`) | Remove | Only `pendingViews` sets it. The view builder works the greying out itself: `v.filledOn > today` in `apps/server/src/domain/vr/pending-view.ts`. The view's wire has no such field. The list was its only way out. | Removed |
| `VrPendingView.dupPrice` | Remove | It is not declared on its own: `VrPendingView` takes it from `VrPendingRow` through its `Omit`, and `pendingViews` sets it. The view builder reads `dupOf` only, so the `mark` tag's `price` comes from `dupOf.price`. | Removed: `'dupPrice'` joins the `Omit` list, the assignment goes, and the three doc comments that name it are reworded. The stored column `vr_pending_fills.dup_price` and `VrPendingRow.dupPrice` stay. |
| `checkNewVrFill`'s `replacesFillId` (`apps/server/src/domain/vr/booking.ts`) | Remove | Its only other caller, `addVrFill`, passes three arguments. The parameter only filters a fill out of the books check. | Removed, with the filter and the doc comment's clause |
| The web's `VrPendingDto.dateAfterToday` (`apps/web/src/api.vr.types.ts`) | Remove | No page or component reads it. Two fixtures use it: `VR_PENDING` and `VR_PENDING_FINE` in `apps/web/src/testing/vr.ts` set it (true only for row 34, dated 2026-12-10), and `vrGroupsOf` in `apps/web/src/testing/vrPending.ts` reads it to grey a row `after-today`. The view never sends it, so no web code reads it off the wire. | Removed. `vrGroupsOf` greys `r.filledOn > today`, the server's own rule, with `today` taken from `VrViewOptions` (default `'2026-12-09'`, the same default `vrViewOf` uses). That gives the same greying for every fixture row. `apps/web/src/testing/uploadlines.ts` and the IB and upload types that keep their own `dateAfterToday` are not touched. |
| Docs | Same commit | `docs/agentic_dev/strategies/vr/capture-rows.md` has sections on the list, on confirming and on "A single confirm of an updating row", plus a Known limits line that keeps the confirm on purpose. More confirm or list mentions are in `api.md`, `states.md`, `capture-records.md`, `capture-marks.md` and `web-pending.md`, and in the testing topics `e2e-mr-vr.md` and `demo-pending.md`. | Task 5 (testing sections) and Task 6 (VR topics) |

## Needs from other lanes

- **Lane C, `scripts/e2e-ib-capture-kit.ts`:** the controller has ruled (ruling 3). Lane C keeps the export `pendingOf(k): Promise<any[]>` unchanged and does not touch `scripts/e2e-ib-capture-more.ts`. That file is lane B's, and lane B changes only the VR half of its line 209 (Task 5 Step 6).
- **Lane C, the IB routes:** none of lane B's tests or scripts read `GET /api/ib/runs/:id/pending`.
- **Lane D:** `apps/server/test/vr-confirm-checked-fixture.ts`, the new `apps/server/test/vr-http-press.ts` and every test file in this plan's **Files** are lane B's. Lane D leaves them alone; the controller's sweep (index plan Task 1 Step 2) handles copied helpers in them after the merge.

## Global Constraints

The index plan's, plus:

- Commands run from the lane's worktree root.
- Files this lane owns:
  - the ones the index plan gives lane B;
  - `apps/server/test/vr-confirm-checked-fixture.ts`;
  - the new `apps/server/test/vr-http-press.ts` and `scripts/e2e-vr-press.ts`;
  - `scripts/e2e-ib-capture-more.ts` (the VR half of line 209 only; controller ruling 3);
  - from controller ruling 2: `apps/server/src/domain/vr/pending-support.ts`, `apps/server/src/domain/vr/booking.ts` (`checkNewVrFill` only), `apps/web/src/api.vr.types.ts` (`VrPendingDto` only), `apps/web/src/testing/vr.ts` and `apps/web/src/testing/vrPending.ts`;
  - the doc sections named below:
    - in `docs/agentic_dev/testing/`, the VR sections of `e2e-mr-vr.md` ("VR screenshots" and the VRCR paragraph) and of `demo-pending.md` ("The VR stories");
    - in `docs/agentic_dev/shared/run-split-holds-books.md`, the clause that names `checkNewVrFill`.
- Every booking moves to `confirmCheckedVr`, `POST .../pending/confirm-checked` or `writeDay`. No new shortcut, no new export from `apps/server/src/`, no new view or wire field.
- A moved test keeps its assertions. A changed or dropped assertion is allowed only where this plan names it, and each one goes into the report. If a moved test fails in a way this plan did not foresee, stop and report; do not weaken the test.
- No user-facing text changes, so there are no new or changed Korean strings.
- Sizes:
  - `docs/agentic_dev/strategies/vr/capture.md` is at 24,764 of 25,600 bytes, and this lane does not add to it.
  - `docs/agentic_dev/strategies/vr/web-pending.md` (20,158), `docs/agentic_dev/testing/e2e-mr-vr.md` (22,242) and `docs/agentic_dev/testing/demo-pending.md` (20,306) only shrink or stay level.
  - `scripts/e2e-vr-capture.ts` (259 lines) stays under 300.

## Review Focus

1. **Same books** (lane B's share of the index plan's Review Focus 3, together with item 2). Every test and script that booked through the removed confirm ends with the same fills, statuses, decisions and kept screenshots through the press. Each moved booking asserts on the books it asserted on before (Tasks 1 to 5).
2. **The smoke's VR stories.** The VR books end the same through the press, and every other assertion stays as it is. The three confirm-only assertions are kept in press form; none is dropped (Task 5):
   - **swapped:** the confirm's 201 with a `fillId` becomes a `done` day that booked 1;
   - **swapped:** the 409 `vr-not-pending` on a second confirm becomes a `stale` day that books nothing;
   - **moved:** the closed run's confirm becomes a press that ticks the waiting row and is refused 409 `run-closed`, with nothing booked.
3. **A removed route answers 404.** Both routes do, and nothing is booked (Task 6). No client, script, demo, test label or agent doc names either route, or `confirmVrPending`, `listVrPending`, `confirmReplacing`, `VrConfirmReplacing`, `confirmPending` or `listPending` (VR), except in a `## Removed or legacy` list (Task 6 Step 7's grep).
4. **The press's rule coverage.** Tests driven through the press keep the format and books refusals (`invalid-price`, `invalid-shares`, `invalid-fee`, `vr-too-large`, `vr-negative-shares`), the computed and read fee, the identity copy, the image drop with the last decision, and the image step that fails after the commit (Task 1).
5. **Reject keeps `keepImage`.** Only `keepImage: true` keeps the screenshot on a reject; this test was moved off the confirm (Task 4).
6. **The removed fields have no reader left.** No `VrPendingView`, no wire and no web code reads `dateAfterToday`, and no view reads `dupPrice`. The web fixtures grey exactly the rows they greyed before (Task 7).

---

### Task 1: The press helpers, and the domain tests of booking and of marks

**Files:**
- Modify: `apps/server/test/vr-confirm-checked-fixture.ts` (`book`, `shownRows`, `ShownRow`)
- Test: `apps/server/test/vr-pending.test.ts`, `apps/server/test/vr-pending-decisions.test.ts`, `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/vr-mark-kinds.test.ts`, `apps/server/test/vr-set-aside.test.ts`

**Interfaces:**
```ts
// apps/server/test/vr-confirm-checked-fixture.ts, both returned by pressTools(s) beside press, pressAll, groups, ...
/** One waiting row as the old list showed it, read from the view's left sides; sorted by filledOn, then id. */
export interface ShownRow {
  id: number; captureId: number | null; side: 'buy' | 'sell'; shares: number; price: bigint | null; fee: number | null; filledOn: string; orderPrice: bigint | null
  dateRead: boolean          // no `undated` tag
  dupPrice: bigint | null    // the `mark` tag's price
  dupOf: { price: bigint; kind: string | null; on: string | null; shares: number | null; orderPrice: bigint | null } | null  // the mark tag, orderPrice ?? null
  hasImage: boolean; imageKept: boolean; edited: boolean
  updatesFill: { id: number; shares: number } | null  // the right side of an `update` line
}
book(ids: readonly number[], keep: readonly number[] = []): Promise<PressResult>
shownRows(): Promise<ShownRow[]>
```
`book` reads the view and, for each group that shows a ticked row, sends one group:
- `take`: `L<id>` of each ticked row;
- `delete`: the right key of each ticked row on an `update` line;
- `keep`: `L<id>` of each ticked row that is also in `keep`;
- `settle: null`, and `accept: null` on the body.

Groups with no ticked row are not sent. It throws `Error('book: row <id> is not in the view')` for a missing row, and `Error('book: ' + JSON.stringify(res.days))` unless every day is `done`. A `decision-down` press still rejects with `PressAborted`, so `toThrow('decision-down')` holds.

- [ ] **Step 1: Write the helpers.** The file stays under 120 lines.

- [ ] **Step 2: Move `apps/server/test/vr-pending.test.ts`.** Build `p = pressTools({ run: t.run, runId: t.id, repos: t.s.f.repos, deps: t.deps })` from `setup()`.
  - **These move to the press, assertions unchanged:**
    - "books a capture fill with the computed fee…": `await p.book([pid])`, then `t.s.f.vr.fills[0]` matches the same object less `id: fillId`. Rename it "the press books a capture fill with the computed fee and confirms the row".
    - "keeps its identity", "a fee that was read is used as it is" and "the image goes only when the last waiting row…": `p.book([...])` one row at a time.
    - "a sell beyond the holding" (`vr-negative-shares`), "would overflow the books" (`vr-too-large`), "a computed fee beyond the INT range" (`invalid-fee`), "price 0" (`invalid-price`) and "0 shares" (`invalid-shares`) use `const res = await p.press({ [`${row.filledOn}:${row.side}`]: { take: [`L${pid}`] } })`, then:
      ```ts
      expect(res.days).toMatchObject([{ status: 'refused', refused: [{ key: `L${pid}`, error: '<code>' }] }])
      ```
      The status, image and fills assertions stay as they are.
    - "a failing image step still answers with the fill id…" becomes "a failing image step leaves the row booked": `await p.book([pid])`, then `t.s.f.vr.fills` has length 1 and the status is `confirmed`.
  - **These change:**
    - "the format codes come before the date and books codes" becomes "the format code comes before the books code". Seed a buy of 10 dated 2026-11-01 with `seedFill`, and a row `{ side: 'sell', shares: 11, price: 0n }`; the press refuses `L<pid>` with `invalid-price`. A row dated after today is greyed in the view, which `apps/server/test/vr-pending-view.test.ts` covers.
    - "the same for reject" keeps its body, in a describe renamed "a failure after the commit".
  - **These go:**
    - "an unknown id, another run id and a decided row are refused" and "a row dated after today is refused…" (the confirm's own id and date refusals);
    - the describe "confirmVrPending: the single-confirm guard".
  - In "a run closed after the route read it" and "a closed run", drop only the `confirmVrPending` lines and drop "and confirm" from the names.
  - In "restoreVrPending and listVrRejected":
    - test 1 confirms the restored row with `p.book([id])`;
    - test 2 makes its confirmed row with `p.book([...])`.
  - Remove the `confirmVrPending` import (and `VrNotFoundError` and `code` if now unused).

- [ ] **Step 3: Move `apps/server/test/vr-pending-decisions.test.ts`.**
  - In "a VR confirm writes the decision of its read", each `confirmVrPending(run, id, deps, seen?, keep)` becomes `book([id], keep ? [id] : [])`, with the same assertions. Rename the describe "a VR booking writes the decision of its read".
  - "a confirm whose decision cannot be written" keeps `toThrow('decision-down')` and its "row waiting, no fill" assertions.
  - "the waiting list" becomes "the waiting rows the view shows" and reads `shownRows()`; its `imageKept` and `edited` assertions are unchanged.

- [ ] **Step 4: Move `apps/server/test/vr-pending-dups.test.ts`, `apps/server/test/vr-mark-kinds.test.ts` and `apps/server/test/vr-set-aside.test.ts`.**
  - Every `listVrPending` read becomes `shownRows()` with the same field reads (`dupOf`, `dupPrice`, `hasImage`, `id`). Example, `vr-set-aside.test.ts`:
    ```ts
    expect((await shownRows()).map((r) => [r.id, r.dupOf?.kind, r.hasImage])).toEqual([[pendingId, 'booked', true]])
    ```
  - Every `confirmVrPending` becomes `book([id])`.
  - Rename the describe "the marks the list shows" to "the marks the view shows".

- [ ] **Step 5: Run** `bun test apps/server/test/vr-pending.test.ts apps/server/test/vr-pending-decisions.test.ts apps/server/test/vr-pending-dups.test.ts apps/server/test/vr-mark-kinds.test.ts apps/server/test/vr-set-aside.test.ts` → 0 fail. Then run `bun test` (0 fail) and `bun run typecheck` (exit 0).

- [ ] **Step 6: Commit** `test: VR booking and mark tests go through the press and the view`.

### Task 2: Updating rows, captures, the press test, the edit test and the records DB test

**Files:**
- Test: `apps/server/test/vr-pending-updates.test.ts`, `apps/server/test/vr-capture.test.ts`, `apps/server/test/vr-confirm-checked.test.ts`, `apps/server/test/vr-pending-edit.test.ts`, `apps/server/test/db-vr-records.test.ts`

**Interfaces:** Task 1's `book`, `shownRows` and `press`.

- [ ] **Step 1: `apps/server/test/vr-pending-updates.test.ts`** (each case was probed against today's code). Rename the describe "a row that updates a booked fill".
  - "a single confirm of an updating row leaves one fill with the new values" moves to `book([row])` and is renamed "booking an updating row leaves one fill with the new values". So does "when the updated fill is gone the row books as a new fill".
  - These read `(await shownRows()).find((r) => r.id === x)!.updatesFill` in place of the list, with unchanged assertions:
    - "a row whose date was not read…"
    - "a market order…"
    - "the list says which fill the row updates" (renamed "the view says…")
    - "a record of an edited fill…"
    - "the books check sees the set without the updated fill"
  - In "a row of another identity, capture, day or side does not take the fill", drop the other capture's row from the `null` assertion; the other three stay. The view pairs the other capture's row as an `update` by the same order, and the single confirm did not. This is an assertion change to report.
  - "a refusal on the final set of fills leaves the old fill and the row as they were" presses the update line (take `L<row>`, delete `R<fill>`) and expects `{ status: 'refused', refused: [{ key: 'L<row>', error: 'vr-negative-shares' }] }`. The row and fill assertions are unchanged.
  - **These go:**
    - "two captures that update one fill: the list and the single confirm agree for both rows". The second row's line is `linked-elsewhere`, which `apps/server/test/vr-pending-view.test.ts` covers. The press leaves the old fill where the confirm deleted it, so there is nothing to keep.
    - "the seen guard still refuses a changed mark" (the confirm's own guard).

- [ ] **Step 2: `apps/server/test/vr-capture.test.ts`.**
  - `decideThree` presses group `2026-11-09:buy` with take `L<a>` and `L<b>`, then rejects `c` (the undated sell shown on `2026-11-09:sell`) with `rejectVrPending`, as before.
  - The confirms at the two other call sites become `book([...])`, or `pressAll()` where the old code confirmed every waiting row.
  - The books assertions are unchanged.

- [ ] **Step 3: `apps/server/test/vr-confirm-checked.test.ts`:** the one `confirmVrPending(...)` becomes `await book([first.id])`. The fill it booked is the one dated `DAY`, as before.

- [ ] **Step 4: `apps/server/test/vr-pending-edit.test.ts`:** the describe `listVrPending` goes (the list's own test), along with its import.

- [ ] **Step 5: `apps/server/test/db-vr-records.test.ts`.** Build `pressTools({ run: s.run, runId: s.runId, repos, deps: s.deps })` from its own setup.
  - "a confirm with keepImage writes its decision…": `book([a.id], [a.id])`, then `shownRows()` maps to `[[b.id, true, false]]`, as before. Rename it "a booking with keep…".
  - "a row that updates a booked fill records its decision in the replace transaction": `book([row])`. Rename "replace" to "press".
  - "bring back…": its list read becomes `shownRows()`.
  - "a replace whose records do not match its rows is refused…" goes, because it tests `confirmReplacing` itself. `writeDay`'s own record check is pinned in `apps/server/test/db-vr-confirm-checked.test.ts`; check that it is, and if not, move this test onto `writeDay` with the same expectation.

- [ ] **Step 6: Run** the four non-DB files with `bun test`, then `bun test` (0 fail) and `bun run typecheck` (exit 0). `db-vr-records.test.ts` runs in Task 3 Step 5.

- [ ] **Step 7: Commit** `test: VR update, capture and records tests go through the press and the view`.

### Task 3: Repository-level tests book through `writeDay`

**Files:**
- Test: `apps/server/test/vr-fakes.test.ts`, `apps/server/test/vr-fakes-guards.test.ts`, `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/db-vr-pending.test.ts`, `apps/server/test/db-vr-identity.test.ts`, `apps/server/test/db-vision-janitor.test.ts`

**Interfaces:** `VrPendingRepo.writeDay(input: VrDayWrite): Promise<number[]>`. One booked row is:
```ts
await repos.vrPendingRepo.writeDay({ runId, confirm: [{ rowId, fill, record: NO_RECORD }], deleteFillIds: [], clear: [], stamp: [] })  // → [fillId]
```

- [ ] **Step 1: `apps/server/test/vr-fakes.test.ts`.**
  - The describe "fake vrPendingRepo.confirm behaves like the real one" goes; it tests the fake's `confirm` and its `confirming` set, which Task 6 removes.
  - In "fake hasAnyForCapture", the confirm becomes `writeDay`.
  - In "fake ids are never handed out again", the `confirmReplacing` becomes `writeDay` with `deleteFillIds: [last]`; the expected ids are unchanged.
  - In "rows and fills keep the identity…; confirm copies what the fill carries", the confirm becomes `writeDay`. The name says "a booking copies…".
  - The describe "fake vrPendingRepo.confirmReplacing checks its records like the real one" goes, unless the fake `writeDay` has no record-check test anywhere. In that case, move it onto `writeDay`.

- [ ] **Step 2: `apps/server/test/vr-fakes-guards.test.ts`.** The describe "fake confirmReplacing refuses duplicate ids as the database does" moves onto `writeDay`, renamed "fake writeDay refuses duplicate ids as the database does". The fake has the same guard (`apps/server/test/vr-fakes-write-day.ts`).
  - Row twice: `confirm: [{ rowId: a, fill: fillFor(7), record: NO_RECORD }, { rowId: a, fill: fillFor(7), record: NO_RECORD }]`.
  - Fill twice: `deleteFillIds: [typed, typed]`.
  - Distinct ids: two confirms.
  - Each keeps its `rejects.toBeInstanceOf(VrPendingChangedError)` and its unchanged-state assertions.

- [ ] **Step 3: `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/db-vr-identity.test.ts`, `apps/server/test/db-vision-janitor.test.ts`:** each repository `confirm(...)` becomes the `writeDay` form above. The assertions are unchanged; where the old code used the returned id, take `[fillId]` from the array.

- [ ] **Step 4: `apps/server/test/db-vr-pending.test.ts`.**
  - The three setup confirms (in "restore is a guarded update…", "hasAnyForCapture…" and "reject only moves a pending row…") become `writeDay`.
  - "confirm marks the row and inserts the fill together", "confirm refuses a fill for another run and writes nothing" and the describe `confirmReplacing` go, because they test the removed methods.
  - Before deleting them, check that `apps/server/test/db-vr-confirm-checked.test.ts` pins `writeDay`'s one transaction, its `VrPendingChangedError` on a row not pending or a fill gone, and its refusal of another run's fill id. Any of these not pinned there moves onto `writeDay` in `db-vr-pending.test.ts` with the same expectation; report which.

- [ ] **Step 5: Run** `bun test` (0 fail), `bun run typecheck` (exit 0), and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-vr-pending.test.ts apps/server/test/db-vr-identity.test.ts apps/server/test/db-vision-janitor.test.ts apps/server/test/db-vr-records.test.ts` (0 fail).

- [ ] **Step 6: Commit** `test: VR repository tests book through writeDay`.

### Task 4: HTTP tests book through the press route and read the view

**Files:**
- Create: `apps/server/test/vr-http-press.ts`
- Test: `apps/server/test/http-vr-pending.test.ts`, `apps/server/test/http-vr-set-aside.test.ts`, `apps/server/test/http-vr-split-gate.test.ts`

**Interfaces:**
```ts
// apps/server/test/vr-http-press.ts
export type VrReq = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>
/** GET .../pending/view, then POST .../pending/confirm-checked with the groups `book` would send; answers the press response. Throws for a row the view does not show. */
export function httpBook(req: VrReq, runId: number, ids: readonly number[], keep?: readonly number[]): Promise<{ status: number; body: any }>
/** The view's left sides as list-like rows in their wire form (prices and order prices as strings), the ShownRow fields less updatesFill; sorted by filledOn, then id. */
export function httpShown(req: VrReq, runId: number): Promise<Record<string, any>[]>
```

- [ ] **Step 1: Write `apps/server/test/vr-http-press.ts`** (about 40 lines; probed).

- [ ] **Step 2: `apps/server/test/http-vr-pending.test.ts`.**
  - **These go:**
    - the describe `GET /api/vr/runs/:id/pending` (the list's own wire tests; the view's mark tags are pinned in `apps/server/test/http-vr-confirm-checked.test.ts` and the view tests);
    - the describe `POST /api/vr/runs/:id/pending/:pid/confirm`;
    - "a confirm that sends a stale seen is 409 vr-pending-changed…".
  - **These change:**
    - In "the list is the rejected rows…; a restore makes the row waiting again", the list read becomes `expect((await httpShown(s.req, s.id)).map((r) => r.id)).toContain(keep)`.
    - In "an MR run, a malformed id and an unknown run answer 404 on every route", "another run's pending id answers 404 on PUT, confirm and reject" (renamed "…on PUT and reject") and "no token answers 401 on every route", drop the `GET base` and `/confirm` entries.
    - In "the detail and the list carry the number of waiting rows", the confirm becomes `httpBook(s.req, s.id, [second])` with `days[0].status === 'done'`; the `pendingCount` assertions are unchanged.
    - In "a closed run answers 409 run-closed on edit, confirm and confirm-checked; reject answers 204", drop the confirm line and rename it to "…on edit and confirm-checked…".
    - "an edit takes an order price…" reads `(await httpShown(s.req, s.id))[0].orderPrice` and expects `'443900'`, unchanged.
  - Remove the now-unused constants (`NOT_PENDING`, and `feeCents` and `NO_RECORD` if unused).

- [ ] **Step 3: `apps/server/test/http-vr-set-aside.test.ts`** (all probed).
  - Each `GET s.base` becomes `httpShown(s.req, s.id)`, with the same field assertions (`pendingId`, `shares`, `price`, `dupPrice`, `dupOf.kind`, `hasImage`, `edited`, `imageKept`).
  - "a confirm with keepImage true keeps the screenshot…" becomes `httpBook(s.req, s.id, [row.id], [row.id])` (keep `[true]`, one `confirmed` decision) and `httpBook(plain.req, plain.id, [other.id])` (no image, one decision). Rename it "a booking that keeps the screenshot keeps it; without it the screenshot goes with the last row".
  - "any keepImage but true keeps nothing" becomes a reject: `POST .../${row.id}/reject` with `{ keepImage: 'yes' }` → 204, and `captureImages.map((i) => i.keep)` equals `[false]`. Rename it "any keepImage but true keeps nothing on a reject".
  - "the list says edited after an edit and imageKept after a keep" becomes "the view says…" through `httpShown`, with unchanged assertions.

- [ ] **Step 4: `apps/server/test/http-vr-split-gate.test.ts`.**
  - "POST pending confirm on a held run: 409 split-held…" goes; the press test after it covers `split-held`.
  - "POST pending confirm after an answer…" becomes "POST pending confirm-checked after an answer: the pre-split day is refused split-answered, a later day books". Build every group from the view as the held-run test does, then:
    ```ts
    expect(res.body.days.map((d: { day: string; status: string; error?: string }) => [d.day, d.status, d.error])).toEqual([['2026-12-04', 'refused', 'split-answered'], ['2026-12-09', 'done', undefined]])
    expect([(await s.f.repos.vrPendingRepo.get(s.runId, old))!.status, (await s.f.repos.vrPendingRepo.get(s.runId, post))!.status]).toEqual(['pending', 'confirmed'])
    ```
    (probed)
  - The `GET s.base` reads in "C9" are the run detail and stay.

- [ ] **Step 5: Run** the three files, then `bun test` (0 fail) and `bun run typecheck` (exit 0).

- [ ] **Step 6: Commit** `test: VR HTTP tests book through confirm-checked and read the view`.

### Task 5: The scripts and the demo book through the press and read the view

**Files:**
- Create: `scripts/e2e-vr-press.ts`
- Modify: `scripts/e2e-vr-capture.ts`, `scripts/e2e-vr-closed.ts`, `scripts/e2e-confirm-checked-vr.ts`, `scripts/demo-pending-vr.ts`, `scripts/e2e-ib-capture-more.ts` (line 209, VR half)
- Docs: `docs/agentic_dev/testing/e2e-mr-vr.md` ("VR screenshots" and the VRCR paragraph), `docs/agentic_dev/testing/demo-pending.md` ("The VR stories")

**Interfaces:**
```ts
// scripts/e2e-vr-press.ts; paths are relative to /api, as the scripts' call and d.req take them
export type VrCall = (method: string, path: string, body?: unknown) => Promise<Response>
/** The view's left sides as the old list's rows: id, captureId, side, shares, price, fee, filledOn, orderPrice, dateRead, dupPrice, dupOf, hasImage, imageKept, edited (wire strings); filledOn then id. */
export function shownOf(call: VrCall, runId: number): Promise<any[]>
/** Ticks the rows in the view (an update line also deletes its fill) and posts confirm-checked; throws for a row the view does not show. */
export function pressVrRows(call: VrCall, runId: number, ids: readonly number[], keep?: readonly number[]): Promise<Response>
```

- [ ] **Step 1: Write `scripts/e2e-vr-press.ts`** with the mapping of `apps/server/test/vr-http-press.ts`. It does not import from `apps/`.

- [ ] **Step 2: `scripts/e2e-vr-capture.ts`.**
  - `pendingOf` becomes `(id) => shownOf(call, id)`; every caller and its assertion stays.
  - Labels that name `GET /api/vr/runs/:id/pending` say "the view" instead.
  - Step 3 of the story:
    ```ts
    const confirm1 = await pressVrRows(call, a, [row('rung').id])
    const days1 = ((await jsonOf(confirm1)) as { days: { status: string; booked: number }[] }).days
    c.ok(confirm1.status === 200 && days1.length === 1 && days1[0]!.status === 'done' && days1[0]!.booked === 1, `Confirm checked books the rung fill -> 200, booked 1 (got ${confirm1.status})`)
    ```
    The `newest` check stays, minus `newest?.id === fillId`.
  - `reConfirm` sends a body for group `today:buy` with the view's current version and take `L<rung row id>`. Assert status 200 with `days[0].status === 'stale'` and the fill count unchanged: "pressing the booked row again finds the day stale and books nothing".
  - `confirm3` becomes `pressVrRows(call, a, [edited[0].id])` with status 200 and `days[0].status === 'done'`; the fee 74 and books checks are unchanged.

- [ ] **Step 3: `scripts/e2e-vr-closed.ts`.**
  - `pendingOf` becomes `shownOf(call, id)`.
  - The closed run's confirm moves to the press (controller ruling 1). After the `PATCH` that closes the run, and before the snapshot, read the closed run's view and build a body that ticks the waiting row:
    ```ts
    const closedGroup = ((await jsonOf(await call('GET', `/vr/runs/${id}/pending/view`))) as { groups: { day: string; side: string; version: string }[] }).groups.find((g) => g.day === today && g.side === 'buy')!
    const tickRow = { groups: [{ day: closedGroup.day, side: closedGroup.side, version: closedGroup.version, take: [{ key: `L${row.id}` }], delete: [], keep: [] }] }
    ```
  - The table row `['a confirm of the waiting row', 'POST', `/vr/runs/${id}/pending/${row.id}/confirm`, {}]` becomes `['a Confirm checked that ticks the waiting row', 'POST', `/vr/runs/${id}/pending/confirm-checked`, tickRow]`.
    - The loop's assertion is unchanged: 409 `run-closed`.
    - The snapshot check after the loop still shows the detail, the fills and the cash unchanged and the row still waiting, so nothing was booked.
    - The row `['a Confirm checked', …, { groups: [] }]` stays.
  - The header comment's "an edit, a confirm and a Confirm checked" becomes "an edit, a Confirm checked that ticks the waiting row and an empty one".

- [ ] **Step 4: `scripts/e2e-confirm-checked-vr.ts`:** `pendingOf` becomes `shownOf(call, runId)`; the counts (30, 0, 0) are unchanged.

- [ ] **Step 5: `scripts/demo-pending-vr.ts`.**
  - `waiting` becomes `shownOf(d.req, id)`.
  - `confirmOne` becomes `pressVrRows(d.req, id, [row.id])`, checked as `status 200` and `days[0].status === 'done'` with the label `book <label>`.
  - The comment "confirmed through the single confirm route, as before Confirm checked" becomes "booked one by one through Confirm checked". The header comment says the same.
  - No `same` line can be cleared by these presses: each runs while its group holds only its first screenshot's rows.

- [ ] **Step 6: `scripts/e2e-ib-capture-more.ts` line 209:** replace `(await k.get(`/vr/runs/${vr.id}/pending`)).length === 0` with `(await k.get(`/vr/runs/${vr.id}`)).pendingCount === 0`. `pendingOf(k)` on the same line is not touched.

- [ ] **Step 7: Docs.**
  - In "VR screenshots" of `docs/agentic_dev/testing/e2e-mr-vr.md`, say the rows are confirmed through Confirm checked, the rows are read from the view, and a second press of the booked row finds the day stale.
  - In the VRCR paragraph, the refusal list's "a confirm" becomes "a Confirm checked that ticks the waiting row".
  - In "The VR stories" of `docs/agentic_dev/testing/demo-pending.md`, replace "confirmed through the single confirm route" with "booked one by one through Confirm checked".

- [ ] **Step 8: Run:**
  - `bun run typecheck` → exit 0.
  - `bun test` → 0 fail.
  - `bun test scripts/agentic-docs.test.ts` → PASS.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → `e2e OK`.
  - The pending demo on a scratch database, as `docs/agentic_dev/testing/demo-pending.md` gives it. Run `bun --no-env-file scripts/demo-pending.ts st_demo_pending_b`; every check passes and the DEMOV look string is unchanged. Then drop `st_demo_pending_b` (for example `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE st_demo_pending_b'`).

- [ ] **Step 9: Commit** `test: VR scripts and the pending demo book through Confirm checked and read the view`.

### Task 6: Remove the single confirm and the list

**Files:**
- Modify: `apps/server/src/http/routes/vr-pending.ts`, `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/repo-types.ts`, `apps/server/src/db/repos-vr-pending.ts`, `apps/server/test/vr-fakes.ts`, `apps/web/src/api.vr.ts`
- Test: `apps/server/test/http-vr-confirm-checked.test.ts`, `apps/server/test/http-vr-pending.test.ts`, `apps/web/src/api.vr.test.ts`
- Docs: `docs/agentic_dev/strategies/vr/capture-rows.md`, `docs/agentic_dev/strategies/vr/api.md`, `docs/agentic_dev/strategies/vr/states.md`, `docs/agentic_dev/strategies/vr/capture-records.md`, `docs/agentic_dev/strategies/vr/capture-marks.md`, `docs/agentic_dev/strategies/vr/web-pending.md`

**Interfaces (removed):**
- `confirmVrPending`, `listVrPending`, `confirmReplacing`, `sameCapture` (`apps/server/src/domain/vr/pending.ts`);
- `VrPendingRepo.confirm`, `VrPendingRepo.confirmReplacing` and `VrConfirmReplacing` (`apps/server/src/domain/vr/repo-types.ts`), with their implementations in `apps/server/src/db/repos-vr-pending.ts` and `apps/server/test/vr-fakes.ts` (and the fake's `confirming` set);
- `VrApi.listPending`, `VrApi.confirmPending`.

`VrPendingChangedError`'s doc comment changes to "`writeDay` found a row no longer pending or a fill gone: nothing was written."

- [ ] **Step 1: Write the failing tests.**
  - In `apps/server/test/http-vr-confirm-checked.test.ts`, "the single confirm route still answers 201" becomes:
    ```ts
    test('the single confirm route is gone: 404, and nothing is booked', async () => {
      const s = await withRun()
      const row = await s.seed()
      expect((await s.req('POST', `${s.base}/${row}/confirm`, {})).status).toBe(404)
      expect((await s.f.repos.vrPendingRepo.get(s.id, row))!.status).toBe('pending')
      expect(await s.f.repos.vrFillRepo.listForRun(s.id)).toHaveLength(0)
    })
    ```
  - In `apps/server/test/http-vr-pending.test.ts`, add:
    ```ts
    describe('GET /api/vr/runs/:id/pending', () => {
      test('is gone: 404 (the waiting rows are read through the view)', async () => {
        const s = await withRun()
        await s.seed()
        expect((await s.req('GET', s.base)).status).toBe(404)
      })
    })
    ```
  - `s.req` parses JSON, but the default 404 is plain text. Have these two tests use `s.app.request(path, { method, headers: { ...json, ...s.auth } })` and read `.status`.
  - Run both files → the two new tests FAIL (200 and 201).

- [ ] **Step 2: Remove the server code** listed above. In the route, the GET and POST registrations go, along with the comment on the confirm body. Drop the imports that are now unused in `pending.ts`: `checkNewVrFill`, `loadShownMarks`, `loadUpdatedFills`, `rowPatch`, `VrPendingChangedError`, `DecisionRecord`, and `pendingViews` if unused. `rejectVrPending`, `editVrPending` and their re-exports stay. Run the two files → PASS.

- [ ] **Step 3: Remove the web calls.**
  - In `apps/web/src/api.vr.ts`, remove `listPending` and `confirmPending` from `VrApi` and from the client, and `VrPendingDto` from the import list.
  - In `apps/web/src/api.vr.test.ts`, remove:
    - the table rows `listPending`, `confirmPending`, "confirmPending asked to keep the screenshot" and "confirmPending with keepImage false sends none";
    - "confirmPending sends what the owner saw only when given";
    - the describe "VrApi pending results";
    - "a 409 vr-not-pending on confirmPending becomes an ApiError with its code".
  - The failures describe keeps its `restorePending` case.

- [ ] **Step 4: The VR docs.**
  - `capture-rows.md`:
    - "Waiting rows" says the waiting rows are read through the view ([the route answers the view](confirm-checked.md#the-route-answers-the-view)) and the run's `pendingCount`. Its `Code:` line keeps `pending-support.ts` (`pendingViews`, `VrPendingView`) and drops `listVrPending`.
    - "Confirming a row" becomes one rule: a waiting row is booked only by Confirm checked, linking [confirm-checked.md](confirm-checked.md). Its `Code:` line drops `confirmVrPending`.
    - "A single confirm of an updating row" is renamed "An updating row" and states the update detection the view's `update` line uses (`updatedFillsOf`, `loadUpdatedFills`).
    - The Known limits line about the kept route goes.
  - `api.md`: the two table rows and the `Code:` symbols `listVrPending` and `confirmVrPending` go. `## Removed or legacy` gains one line: `GET /api/vr/runs/:id/pending` (`listVrPending`) and `POST /api/vr/runs/:id/pending/:pid/confirm` (`confirmVrPending`, body `{ seen, keepImage }`) are gone and answer 404; the waiting rows are read and booked through the view and Confirm checked.
  - `states.md`:
    - line 66 drops `confirmVrPending`;
    - the `pending → confirmed` row says Confirm checked only;
    - the flags paragraph drops "it guards the single confirm" and the `fill-date-in-future` confirm refusal (a row dated after today is greyed in the view).
  - `capture-records.md`: "`keepImage` on a confirm or a reject" becomes "on a reject".
  - `capture-marks.md`: "in the list and in the view" becomes "in the view".
  - `web-pending.md` `## Removed or legacy`: `vrApi.confirmPending` and `vrApi.listPending` are gone with their routes.
  - Fix every link to `capture-rows.md#confirming-a-row` or `#a-single-confirm-of-an-updating-row`: `grep -rn "confirming-a-row\|a-single-confirm-of-an-updating-row" docs/agentic_dev`.
  - Run `bun test scripts/agentic-docs.test.ts` → PASS.

- [ ] **Step 5: Run** `bun test` (0 fail) and `bun run typecheck` (exit 0).

- [ ] **Step 6: Commit** `refactor: remove the VR single confirm and the VR pending list (D4, #297.6)`.

- [ ] **Step 7: Check no name is left behind.**
  ```bash
  grep -rnE "confirmVrPending|listVrPending|confirmReplacing|VrConfirmReplacing|pending/:pid/confirm|vr/runs/:id/pending\`" apps packages scripts docs/agentic_dev --include=*.ts --include=*.tsx --include=*.md
  grep -rnE "(confirmPending|listPending)" apps/web/src --include=*.ts --include=*.tsx | grep -v -i ib
  grep -rnE "vr/runs/\\\$\{[a-zA-Z.]+\}/pending[\`'/]" apps/server/test scripts | grep -vE "pending/(view|confirm-checked|rejected|set-aside|[0-9$])"
  ```
  The only hits allowed are lines in a `## Removed or legacy` list, and REST paths that keep a sub-route (`/pending/<pid>/reject`, `/restore`, a PUT). Anything else gets fixed and amended into the Task 6 commit.

### Task 7: Remove the fields the list leaves unread (controller ruling 2)

**Files:**
- Modify: `apps/server/src/domain/vr/pending-support.ts`, `apps/server/src/domain/vr/booking.ts`, `apps/web/src/api.vr.types.ts`, `apps/web/src/testing/vr.ts`, `apps/web/src/testing/vrPending.ts`
- Test (run only): `apps/server/test/vr-pending-view.test.ts`, the VR web tests that mount the fixtures (`apps/web/src/components/vr/*.test.tsx`, `apps/web/src/pages/VrPending*.test.tsx`)
- Docs: `docs/agentic_dev/strategies/vr/states.md` (the flags paragraph), `docs/agentic_dev/strategies/vr/capture-rows.md` (any field list that still names `dateAfterToday` or `dupPrice` as a view field), `docs/agentic_dev/shared/run-split-holds-books.md` (the `checkNewVrFill` clause)

**Interfaces (changed):**
```ts
// apps/server/src/domain/vr/pending-support.ts
export interface VrPendingView extends Omit<VrPendingRow, 'runId' | 'status' | 'orderType' | 'orderedShares' | 'orderTime' | 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'> {
  hasImage: boolean; imageKept: boolean; edited: boolean; dupOf: VrShownMark | null; updatesFill: VrUpdatedFill | null
}
// apps/server/src/domain/vr/booking.ts
export async function checkNewVrFill(run: VrRunRow, patch: VrFillPatch, deps: VrCheckDeps): Promise<void>
// apps/web/src/api.vr.types.ts: VrPendingDto without dateAfterToday (dupPrice and every other field stay)
// apps/web/src/testing/vrPending.ts
export function vrGroupsOf(rows: readonly VrPendingDto[], runId = 5, { closed = false, today = '2026-12-09' }: VrViewOptions = {}): ...
```

- [ ] **Step 1: Confirm that nothing reads the fields.**
  ```bash
  grep -rn "dateAfterToday" apps/server/src/domain/vr apps/web/src --include=*.ts --include=*.tsx | grep -v -i "ib\|upload\|capture"
  grep -rnw "dupPrice" apps/server/src/domain/vr --include=*.ts
  grep -rn "replacesFillId\|checkNewVrFill(" apps/server/src
  ```
  The expected hits are only the definitions, the assignments in `pendingViews`, the fixture lines and the one `addVrFill` call. A hit that reads the field anywhere else means stop and report: that field stays.

- [ ] **Step 2: The server fields.**
  - In `pendingViews`, drop `dateAfterToday` and `dupPrice` from the object and add `'dupPrice'` to the `Omit`.
  - Reword three doc comments:
    - `dupOf`'s "(its `price` is `dupPrice`)" becomes "its `price` is the shown mark's price";
    - `updatesFill`'s "a single Confirm replaces it" becomes "the view pairs them as an `update` line";
    - `pendingViews`' "`dupPrice` and `dupOf` are the mark shown now" becomes "`dupOf` is the mark shown now".
  - In `checkNewVrFill`, drop the `replacesFillId` parameter, its `.filter`, and the doc clause "`replacesFillId` is a booked fill the new one takes the place of".
  - Run `bun test apps/server/test/vr-pending-view.test.ts apps/server/test/vr-confirm-checked.test.ts apps/server/test/http-vr-confirm-checked.test.ts` → 0 fail, and `bun run typecheck` → exit 0.

- [ ] **Step 3: The web field.**
  - Remove `dateAfterToday` from `VrPendingDto`, and from the five fixture rows in `apps/web/src/testing/vr.ts` (`VR_PENDING` rows 31 to 34 and `VR_PENDING_FINE`).
  - In `vrGroupsOf`, destructure `today = '2026-12-09'` from the options and change `disabled` to `closed ? 'run-closed' : r.filledOn > today ? 'after-today' : null`.
  - `vrViewOf` already passes its options through to `vrGroupsOf`, and its own `today` default is the same date, so the view's `today` and the greying always agree. Other callers of `vrGroupsOf` (for example `apps/web/src/testing/vrPendingPage.ts`) pass their options the same way. Check this with `grep -rn "vrGroupsOf(" apps/web/src`.
  - Row 34 (2026-12-10) is the only fixture row after 2026-12-09, as it was the only one with `dateAfterToday: true`.
  - Find every web test that builds a VR row with a later `filledOn` or passes its own `today`: `grep -rn "filledOn: '2026-12-1\|today:" apps/web/src --include=*.test.tsx | grep -i vr`. Check that each one greys what it greyed before. If one does not, stop and report.
  - Run `bun test apps/web` → 0 fail, and `bun run typecheck` → exit 0.

- [ ] **Step 4: Docs.**
  - `states.md`: the flags paragraph no longer names `dateAfterToday`. It says a row dated after today is greyed `after-today` in the view and cannot be ticked until its date is edited.
  - `capture-rows.md`: no field list names `dateAfterToday` or `dupPrice` as a view field. The stored `dup_price` column may still be named.
  - `docs/agentic_dev/shared/run-split-holds-books.md`: "`checkNewVrFill` passes the fill's date (a typed fill and a pending confirm: …)" becomes "(a typed fill: …)".
  - Run `grep -rn "replacesFillId\|dateAfterToday" docs/agentic_dev/strategies/vr docs/agentic_dev/shared` → no VR hit. Then `bun test scripts/agentic-docs.test.ts` → PASS.

- [ ] **Step 5: Run** `bun test` (0 fail) and `bun run typecheck` (exit 0).

- [ ] **Step 6: Commit** `refactor: drop the VR pending fields the list removal left unread`.

### Task 8: Lane checks and report

- [ ] **Step 1:** `bun test` → 0 fail (the DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS. Record the sizes of `docs/agentic_dev/strategies/vr/capture-rows.md`, `api.md`, `states.md` and `web-pending.md`.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → `e2e OK — <n> assertions passed` (one rerun allowed for the known flake #258, recorded).
- [ ] **Step 6:** Run the pending demo once more on `st_demo_pending_b` (Task 5 Step 8), then drop the database.
- [ ] **Step 7:** `git log --oneline chore/leftovers-pr3..HEAD` → the seven commits. Write the report:
  - the commits and the check results;
  - Korean strings: none new or changed;
  - files of other lanes wanted: none. `scripts/e2e-ib-capture-more.ts` is lane B's by controller ruling 3, and lane C keeps `pendingOf` unchanged.
  - the full list of files the lane touched:
    - **Source:**
      - `apps/server/src/http/routes/vr-pending.ts`
      - `apps/server/src/domain/vr/pending.ts`
      - `apps/server/src/domain/vr/repo-types.ts`
      - `apps/server/src/db/repos-vr-pending.ts`
      - `apps/server/src/domain/vr/pending-support.ts`
      - `apps/server/src/domain/vr/booking.ts`
      - `apps/web/src/api.vr.ts`
      - `apps/web/src/api.vr.types.ts`
    - **Test helpers and fixtures:**
      - `apps/server/test/vr-fakes.ts`
      - `apps/server/test/vr-confirm-checked-fixture.ts`
      - `apps/server/test/vr-http-press.ts` (new)
      - `apps/web/src/testing/vr.ts`
      - `apps/web/src/testing/vrPending.ts`
    - **Server tests:** the 20 files of Tasks 1 to 4 and 6
    - **Web test:** `apps/web/src/api.vr.test.ts`
    - **Scripts:**
      - `scripts/e2e-vr-press.ts` (new)
      - `scripts/e2e-vr-capture.ts`, `scripts/e2e-vr-closed.ts`, `scripts/e2e-confirm-checked-vr.ts`, `scripts/demo-pending-vr.ts`
      - `scripts/e2e-ib-capture-more.ts`
    - **Docs:**
      - the six VR topics of Task 6;
      - `docs/agentic_dev/testing/e2e-mr-vr.md` and `docs/agentic_dev/testing/demo-pending.md` (sections);
      - `docs/agentic_dev/shared/run-split-holds-books.md` (one clause);
  - every test whose assertions changed, with the reason. Each change from Tasks 1 to 7 goes in, at least:
    - the other-capture row in `vr-pending-updates.test.ts`;
    - the refusals that now read as a refused press day;
    - the dropped confirm-only tests (`seen` guard, id refusals, date refusal, the fake `confirm` race, the `confirmReplacing` repository tests);
    - the three smoke assertions of Task 5. Two are swapped for their press versions (`done` day with booked 1; `stale` day), one is moved (the closed run's press is refused 409 `run-closed`, with nothing booked), and none is dropped;
    - the reject `keepImage: 'yes'` move;
    - any repository guard Task 3 had to move onto `writeDay`;
    - the web fixtures greying `after-today` by date rather than by flag (Task 7), with the check that the greyed rows are the same.
