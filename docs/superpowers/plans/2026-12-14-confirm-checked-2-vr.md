# Confirm checked — Wave 2: Value Rebalancing

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** VR's view and press on the server, the VR Pending tab and page on the shared view, Confirm all removed, and the demo kit with VR's stories and the serve script.

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1–D6, D-VR1–D-VR4, D23, D24, D27, D30, D31, D36, D37 VR, D43, D44, D46). Global Constraints, Review Focus, plan calls and the coverage matrix: [the index](2026-12-14-confirm-checked.md). Wave 1's interfaces: [wave 1](2026-12-14-confirm-checked-1-core.md).

Tasks: V1 first; V2 ∥ V3 after V1; V5 after V2 (∥ V3); V4 after V2 and V3. Wave gate at the end.

---

### Task V1: The VR view (D1–D6, D-VR3)

Implementer: `anthropic/claude-sonnet-5-5`, high.

**Files:**
- Create: `apps/server/src/domain/vr/pending-view.ts`, `apps/server/test/vr-pending-view.test.ts`
- Modify: `apps/server/src/http/routes/vr-pending.ts` (`GET /runs/:id/pending/view`)
- Docs: create `docs/agentic_dev/strategies/vr/confirm-checked.md` (the view part; V2 adds the press) with a row in `docs/agentic_dev/strategies/vr/README.md`; `docs/agentic_dev/strategies/vr/api.md` (the route)

**Interfaces — Consumes:** C2's `ViewGroup`, `ViewItem`, `linesOf`, `groupVersion`, `undatedDayOf`, `shotOrdinals`, `groupKey`; `pendingViews`, `VrPendingDeps` (`apps/server/src/domain/vr/pending-support.ts`); `entryIdentity`, `vrEntryOf` (`apps/server/src/domain/vr/capture-identity.ts`); `loadUpdatedFills` (`apps/server/src/domain/vr/pending-updates.ts`).

**Interfaces — Produces:**

```ts
export interface VrViewDeps extends VrPendingDeps { repos: VrPendingDeps['repos'] & Pick<VrRepos, 'vrCycleRepo'> }
/** The groups of the run's waiting rows, oldest day first, buys before sells; `days` keeps only those days (the press rebuilds one day). */
export function vrViewGroups(run: VrRunRow, deps: VrViewDeps, days?: readonly string[]): Promise<ViewGroup[]>
export function vrPendingView(run: VrRunRow, deps: VrViewDeps): Promise<ViewAnswer>
```

Building, pinned:
- Left: every waiting row, key `L<id>`; `orderKey` = `entryIdentity(vrEntryOf('waiting')(row))` (null for a row with no date read); `link` = `R<fillId>` from `loadUpdatedFills`; tags `mark` (from `dupOf`), `edited`, and `undated` for `!dateRead`; `handOnly: 'undated'` for `!dateRead`; `disabled`: `after-today` (`filledOn > today`), `run-closed` for a closed run.
- The group day of an undated row: `undatedDayOf` over every waiting row of the run (dated = `dateRead`), else its stored `filledOn` (D6).
- Right: every fill of the run with the group's day and side, key `R<id>`, `orderKey` = `entryIdentity(vrEntryOf('booked')(fill))`, `source` `typed` for `manual`, `screenshot` for `capture`; `disabled: 'run-closed'` for a closed run.
- `shots` by capture id (`shotOrdinals`); `beforeCycle` when the day is before the latest cycle's `startDate` (D-VR3); `version` = `groupVersion(g, 'vr')`.
- The route answers through `jsonBig` (`{ today, groups }`).

- [ ] **Step 1: Write the failing tests** in `apps/server/test/vr-pending-view.test.ts` (fixture: `setup()` of `apps/server/test/vr-pending-fixture.ts`, fills through `vrFillRepo.insert`):
  - `groups by day and side, oldest first, buys before sells; a (day, side) with no waiting row has no group`.
  - `the right side holds every fill of the run on the group's day and side, typed or from a screenshot, and no other` (a fill of the day before and a sell of the same day are absent from the buy group).
  - `a row that updates a fill pairs with it by the ruling-14 link` → kind `update`, `right.key === 'R<that fill>'`.
  - `a row equal to a typed fill with no order price is same, both boxes greyed` → `disabled: 'same'` on both.
  - `a marked row on a new line is hand only; on an update line it is not`.
  - `an undated row sits on its screenshot's day with the undated tag and is hand only` → tag `{ t: 'undated', day, shot }`, `handOnly: 'undated'`.
  - `an undated row of a screenshot whose dated rows span two days stays on its stored day` (Review Focus 3).
  - `rows of three screenshots of one day are one group with shots 1, 2, 3 by capture id`.
  - `a row dated after today is greyed after-today; a closed run greys every left row and right fill run-closed`.
  - `a day before the current cycle's start is shown with beforeCycle`.
  - `GET /api/vr/runs/:id/pending/view answers { today, groups } with prices as strings; 404 for an unknown id or an IB run` (through the app of `apps/server/test/vr-http-fixture.ts`).
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/vr-pending-view.test.ts`.
- [ ] **Step 3: Implement** `apps/server/src/domain/vr/pending-view.ts` and the route.
- [ ] **Step 4: Run** the file, `bun test apps/server/test/http-vr-pending.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: VR pending view pairs each day's rows with its booked fills`.

---

### Task V2: The VR press (D-VR1, D-VR2, D22–D26)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: **Opus** (booking and deletes).

**Files:**
- Create: `apps/server/src/domain/vr/confirm-checked.ts`, `apps/server/src/db/repos-vr-pending.ts` (the `vrPendingRepo` moved out of `apps/server/src/db/repos-vr.ts`, which is at 272 lines, with `writeDay` added; `getVrRepos` spreads it), `apps/server/test/vr-fakes-write-day.ts` (the fake `writeDay`, wired into `apps/server/test/vr-fakes.ts`, which is at 307 lines)
- Modify: `apps/server/src/domain/vr/repo-types.ts` (`VrDayWrite`, `VrPendingRepo.writeDay`), `apps/server/src/domain/vr/booking.ts` (export `vrFillSetSplits` — today's `gate` — and `checkVrFillTotals` — `checkTotal` + `checkBooks`; `checkVrFillSet` calls the two), `apps/server/src/http/routes/vr-pending.ts` (`POST /runs/:id/pending/confirm-checked`)
- Tests: `apps/server/test/vr-confirm-checked.test.ts`, `apps/server/test/http-vr-confirm-checked.test.ts`, `apps/server/test/db-vr-confirm-checked.test.ts`
- Docs: `docs/agentic_dev/strategies/vr/confirm-checked.md` (the press), `docs/agentic_dev/strategies/vr/api.md`, `docs/agentic_dev/shared/vision-records.md` (a cleared row's decision; the press writes decisions in the day's transaction)

**Interfaces — Consumes:** V1's `vrViewGroups`, `VrViewDeps`; C2's `PressBody`, `PressResult`, `readPressBody`, `checkTicks`, `namedByPrefix`, `heldBy`, `pressDays`, `DayRefused`, `DayStale`, `PressAborted`; `rowPatch`, `dropVrImageIfDone`; `vrRecordOf`, `vrDecisionOf`.

**Interfaces — Produces:**

```ts
// repo-types.ts
export interface VrDayWrite {
  runId: number
  confirm: { rowId: number; fill: NewVrFill; record: DecisionRecord }[]    // buys first
  deleteFillIds: number[]
  clear: { rowId: number; record: DecisionRecord }[]                        // same rows
  stamp: { fillId: number; orderPrice: bigint | null; orderType: string | null; orderedShares: number | null; orderTime: string | null }[]
}
// VrPendingRepo
/** One transaction: flip `confirm` rows and insert their fills, delete `deleteFillIds`, flip `clear` rows, write `stamp`, write every record. VrPendingChangedError (nothing written) when a row is not pending or a fill is gone. Answers the new fill ids in `confirm` order. */
writeDay(input: VrDayWrite): Promise<number[]>
// confirm-checked.ts
export function confirmCheckedVr(run: VrRunRow, body: PressBody, deps: VrViewDeps): Promise<PressResult>
```

One day, under `withRunLock(run.id)`, pinned:
1. `requireOpenVrRunNow` — a run closed since the press began: `DayRefused` with every ticked key `run-closed`.
2. `vrViewGroups(fresh, deps, [day])`; `checkTicks`.
3. Bookings: ticked `L` rows, buys before sells, then row id; each `rowPatch(row, costPpm)` with `filledOn` = the group's day (an undated row books on its group's day, `dateRead` stays false on the row); per-row parse: `rowPatch`'s own refusal and `fill-date-in-future`. Deletes: ticked `R` fills, ascending id.
4. The split gate once for the day: `vrFillSetSplits(fresh, [day], deps, { held: bookings.length > 0 })` — a refusal there gives every ticked key its code.
5. The shares and size checks by `namedByPrefix` over `[...deletes, ...bookings]` with `check(prefix)` = `checkVrFillTotals` on the run's fills less the prefix's deletes plus its bookings (`vr-negative-shares`, `vr-too-large`).
6. Clears: the `same` lines of every sent group; each row's record is `vrRecordOf(read, row, 'confirmed', <its own values>, false)`; a stamp when `entryIdentity(vrEntryOf('booked')(fill)) === null` and the row has an order type, ordered shares and order time (D23, call 9).
7. Records of bookings: `vrRecordOf(read, row, 'confirmed', patch, keep)`, `keep` when the row's key is in the group's `keep`.
8. `writeDay`; `VrPendingChangedError` → `DayStale`. After the lock: `dropVrImageIfDone` for every capture whose rows the day decided (D24).
The route: `readPressBody(raw, 'vr')` (422), the run's `strategyKey` (404 otherwise), `requireOpenVrRun` before the first day (409 `run-closed`), `pressDays(..., { stopAfterFailure: false })`; `PressAborted` → rethrow its cause (500).

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/vr-confirm-checked.test.ts` (fakes; a helper `press(groups, ticks)` reads the view, builds the body with the view's versions and presses):
  - `take books the ticked rows with their order identity and a confirmed decision each`.
  - `delete deletes the ticked fills; a fill before the cycle's start can be deleted`.
  - `a ticked update deletes the fill and books the row in one write`.
  - `a same row is cleared with a confirmed decision of its own values; its typed fill with no identity gets the row's order price, type, ordered shares and time; shares, price and fee unchanged` (calls 3 and 9).
  - `a same row whose fill already has an identity copies nothing`.
  - `two screenshots of one day both booked, no fill lost`.
  - `a 30-rung buy day read over three screenshots books every rung and loses no fill` → ingest rows 1–14, 10–24, 20–30 through `ingestVrCapture` with the fakes; the view shows 30 left lines in one group; pressing New books 30 fills, no row waits, every earlier fill still exists.
  - `a ticked undated row is booked on the group's day; date_read stays false` (call 4).
  - `the share check names its line by prefix and holds the others` → a sell that would make shares negative is `vr-negative-shares`, the other keys `pending-day-held` with `by`.
  - `fill-date-in-future names its row`.
  - `a held split refuses a day with bookings split-held; an answered split refuses a delete-only day split-answered`.
  - `a stale version writes nothing and the day is stale`.
  - `a fill deleted between the read and the press makes the day stale` (Review Focus 2).
  - `a refused day, then a later day done`.
  - `a buy group and a sell group of one day: the buy is written first and the sell's shares hold` (Review Focus 4).
  - `unticked rows stay waiting`.
  - `a keep tick raises the keep flag in the day's write`.
  - `after a clear, the capture's other rows are not marked against the cleared row's fill` (D-VR4: `withoutConfirmed` leaves it out, as after a confirm).
  - `a screenshot whose rows are all decided loses its image after the day` (D24).
  - `a close landing mid-press refuses the remaining days run-closed`.
  `apps/server/test/http-vr-confirm-checked.test.ts`: `404 for an unknown run, an IB run or a malformed id`; `422 invalid-body`; `409 run-closed for a closed run`; `200 with days, ask null`; `500 after a day was written when a later day's write throws a plain error`; `the single confirm route still answers 201` (call 5).
  `apps/server/test/db-vr-confirm-checked.test.ts` (DB-gated like the other `db-*` files): `writeDay writes flips, fills, deletes, clears, stamps and decisions in one transaction`; `writeDay rolls back on a row no longer waiting`; `writeDay rolls back on a fill gone`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/vr-confirm-checked.test.ts apps/server/test/http-vr-confirm-checked.test.ts`; `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-vr-confirm-checked.test.ts`.
- [ ] **Step 3: Implement** the repo move and `writeDay` (and its fake), the booking exports, `confirmCheckedVr`, the route.
- [ ] **Step 4: Run** the three files (the DB one with `TEST_DATABASE_URL`), `bun test apps/server/test/vr-*.test.ts apps/server/test/http-vr-*.test.ts`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-vr-pending.test.ts apps/server/test/db-vr-records.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: VR Confirm checked writes each day whole, all screenshots together`.

---

### Task V3: The VR web (D28, D30, D31)

Implementer: `anthropic/claude-fable-5-2`. After V1; may run beside V2 (fetch stubs).

**Files:**
- Create: `apps/web/src/components/vr/vrReviewAdapter.tsx`, `apps/web/src/components/vr/VrReview.test.tsx`
- Modify: `apps/web/src/components/vr/VrPendingPanel.tsx` (the view for the run; Rejected and Set aside lists stay under it), `apps/web/src/pages/VrPending.tsx` (one `PendingReview` over every VR run with waiting rows, a run head each), `apps/web/src/api.vr.ts` (+ `pendingView(id)`, `confirmChecked(id, body)`; − `previewConfirmAll`, `confirmAllPending`), `apps/web/src/api.vr.types.ts`, `apps/web/src/components/vr/useVrPendingActions.ts` (− Confirm all), `apps/web/src/api.vr.test.ts`, `apps/web/src/testing/vrPending.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (− `vr.confirmAll*`)
- Delete: `apps/web/src/components/vr/VrPendingRowTable.tsx`, `apps/web/src/components/vr/VrConfirmAllDialog.tsx`, `apps/web/src/components/vr/VrConfirmAllSummary.tsx`, `apps/web/src/components/vr/VrPendingConfirmAll.test.tsx`, `apps/web/src/components/vr/VrPendingConfirmAllPreview.test.tsx`; move the still-valid assertions of `VrPendingRowUpdates.test.tsx`, `VrPendingPanel*.test.tsx`, `VrPendingKeep.test.tsx` onto the view (delete what tested only the removed table)
- Docs: `docs/agentic_dev/strategies/vr/web-pending.md`, `docs/agentic_dev/shared/pending-web.md` (the row buttons lose Confirm for VR)

**Interfaces — Consumes:** C4's `ReviewAdapter`; C5's `PendingReview`, `usePendingView`; `VrPendingDialog`, `useKeepAsk`, `PendingRowActions` (Edit and Reject only). **Produces:** `vrReviewAdapter(runId: number, opts: { closed: boolean; onEdit(row): void; onReject(row): void }): ReviewAdapter` (`testIdPrefix: 'vrReview'`).

- [ ] **Step 1: Write the failing tests.**
  `VrReview.test.tsx`: `the VR Pending tab shows the view with Edit and Reject row links and no Confirm all or per-row Confirm`; `Edit opens VrPendingDialog and after Save the view is read again`; `Reject asks the keep question for an edited row with a stored screenshot`; `Confirm checked posts the body of the ticked groups and the same-line groups and shows the result per day`; `the VR Pending page shows a run head per run and presses each run in run order`; `a closed run: boxes greyed run-closed, only Reject stays`; `the Rejected and Set aside lists stay under the view`; `a VR error code is worded with its vrErr key on its line`.
  `apps/web/src/api.vr.test.ts`: `pendingView GETs /api/vr/runs/5/pending/view`; `confirmChecked POSTs the body to /api/vr/runs/5/pending/confirm-checked`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/vr/VrReview.test.tsx apps/web/src/api.vr.test.ts`.
- [ ] **Step 3: Implement**, delete the replaced pieces, update the moved tests.
- [ ] **Step 4: Run** `bun test apps/web/src/components/vr apps/web/src/pages/VrPending.test.tsx apps/web/src/pages/VrRunPending.test.tsx apps/web/src/api.vr.test.ts apps/web/src/catalog.test.ts`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: VR Pending tab and page on the two-sided view`.

---

### Task V4: VR removals, docs and e2e moves (D27 VR, D39 VR, D46)

Implementer: `anthropic/claude-sonnet-5-5`, medium. After V2 and V3.

**Files:**
- Delete: `apps/server/src/domain/vr/pending-all.ts` (`previewVrConfirmAll`, `confirmAllVrPending`, `loadPlan`, `shownFromOf`), `apps/server/src/domain/vr/pending-plan.ts` (`planVrConfirmAll`, `copiesAmong`), `apps/server/src/wire/vr-shown-from.ts` (`ensureVrShownFrom`); tests `apps/server/test/vr-pending-all.test.ts`, `apps/server/test/vr-pending-all-identity.test.ts`, `apps/server/test/vr-pending-all-legacy.test.ts`, `apps/server/test/vr-pending-all-shown.test.ts`, `apps/server/test/vr-shown-from.test.ts`
- Modify: `apps/server/src/domain/vr/pending-dups.ts` (− `withoutShownRows`, `leavesWaiting`), `apps/server/src/domain/vr/pending.ts` (− the confirm-all re-exports), `apps/server/src/domain/vr/repo-types.ts` (− `VR_SHOWN_FROM` when nothing reads it; the stored settings row stays), `apps/server/src/http/routes/vr-pending.ts` (− `GET`/`POST .../pending/confirm-all`, `readSeen`), `apps/server/src/main.ts` (− the `ensureVrShownFrom` call), `apps/server/test/http-vr-pending.test.ts` and other tests that called the removed routes; `scripts/e2e-vr-capture.ts`, `scripts/e2e-vr-closed.ts` (view and press in place of Confirm all; the closed-run story keeps its 409 `run-closed`)
- Docs: delete `docs/agentic_dev/strategies/vr/confirm-all.md` (its README row goes); update `docs/agentic_dev/strategies/vr/README.md`, `capture.md`, `capture-rows.md`, `capture-marks.md`, `books.md` (the replace paragraph of "Late and edited entries"), `states.md`, `api.md` (Removed or legacy: the two routes), `docs/agentic_dev/shared/settings.md` (`vrShownFrom` under Removed or legacy), `docs/agentic_dev/shared/run-split-holds-books.md`, `docs/agentic_dev/shared/capture-and-bot.md`, `docs/agentic_dev/testing/e2e-mr-vr.md`, `docs/agentic_dev/testing/e2e-order.md` — every mention of a removed symbol or route

- [ ] **Step 1: Find every caller** — `rg -n "confirmAllVrPending|previewVrConfirmAll|planVrConfirmAll|copiesAmong|withoutShownRows|leavesWaiting|ensureVrShownFrom|shownFromOf|loadPlan|confirm-all" apps scripts docs/agentic_dev` lists only VR's pieces and IB's `confirm-all` (left for I6).
- [ ] **Step 2: Remove** them, move the two e2e scripts, update the docs.
- [ ] **Step 3: Run** `bun test apps/server/test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → PASS; the step-1 search finds no VR hit outside `## Removed or legacy` sections.
- [ ] **Step 4: Commit** `refactor: remove VR Confirm all and the shown-from setting's reader`.

---

### Task V5: The demo kit, the fake vision endpoint, the serve script and VR's stories (D36, D37 VR)

Implementer: `anthropic/claude-sonnet-5-5`, high. After V2; may run beside V3.

**Files:**
- Create: `scripts/demo-pending.ts` (args, database, the in-process app with `routeCapture`, the stories, the checks, the summary), `scripts/demo-pending-kit.ts` (the shared context, `upload`, `view`, `viewKinds`, `check`), `scripts/demo-pending-vision.ts` (story images, the fake endpoint, sample answers), `scripts/demo-pending-vr.ts` (VR stories), `scripts/demo-pending-serve.ts`, tests `scripts/demo-pending-vision.test.ts`, `scripts/demo-pending-serve.test.ts`
- Docs: create `docs/agentic_dev/testing/demo-pending.md` (the seed, the stories, the serve script, the env rule) with a row in `docs/agentic_dev/testing/README.md`; one line in `docs/agentic_dev/testing/tools.md` linking it

**Interfaces — Produces:**

```ts
// demo-pending-vision.ts
export interface VisionAnswer { fills: VisionFill[]; accountShown: boolean }        // VisionFill of scripts/e2e-ctx.ts
export interface StoryImage { name: string; bytes: Uint8Array; answer: VisionAnswer }
export function renderStoryImage(title: string, lines: readonly string[]): Promise<Uint8Array>   // sharp: an SVG of the title and one text line per fill, to PNG
export const imageHash: (bytes: Uint8Array) => Promise<string>                                   // sha256 hex
export function sampleAnswers(expected: Record<string, { fills: VisionFill[]; account?: boolean }>, to: { ticker: string; days: readonly string[] }): Map<string /* sample path */, VisionAnswer>  // a sample's distinct dates, newest first, onto `days` newest first
export function startFakeVision(answerOf: (hash: string) => VisionAnswer | undefined): { url: string; calls: () => number; stop: () => void }
// the endpoint hashes the bytes of the first `image_url` data URL of the request; an unknown hash answers { fills: [] }
// demo-pending.ts
export function parseArgs(args: string[]): { dbName: string; at: Date | null }   // default st_demo_pending; a name outside ^st_demo_[a-z0-9_]+$ refused before anything is touched
// demo-pending-serve.ts
export function parseServeArgs(args: string[]): { dbName: string; port: number }   // defaults st_demo_pending, 8090
export function serveEnv(o: { dbName: string; port: number; password: string; secret: string; path: string; home: string }): Record<string, string>
// only DATABASE_URL (mysql://root:test@127.0.0.1:3307/<db>), APP_PASSWORD, SESSION_SECRET, PORT, PATH, HOME
export const SERVER_ARGV: readonly string[]   // ['bun', '--no-env-file', 'apps/server/src/main.ts']
```

Rules, pinned:
- Days (plan call P5): `orderDay` of the instant (`--at` or now); `P(n)` the n-th trading day before it. The seed prints until when the data stay right.
- The seed drops and creates the database on `mysql://root:test@127.0.0.1:3307/`, applies migrations, sets `digestLang` `en`, builds stories through the in-process app and `makeCaptureRouting` with the fake endpoint, then checks each story through `GET .../pending/view` and prints the check count. Story images are `renderStoryImage` PNGs (distinct per upload), never files from `resources/trade_images/` (those are kept for browser uploads).
- The serve script: refuses a missing database; runs `bun run --cwd apps/web build`; starts the fake endpoint on 127.0.0.1; writes its URL as the demo database's `visionBaseUrl` setting (and `visionModel`, `visionApiKey` demo values); copies every sample of `resources/trade_images/expected.json` into `apps/web/dist/demo-uploads/` (plan call P6); spawns `SERVER_ARGV` with `serveEnv(...)` (not `process.env`); prints the URL `http://<LAN address>:<port>/`, the password, each upload file's URL and the story it feeds; stops the endpoint when the server exits. Sample answers map each sample's dates onto the VR story's days and set the ticker to `DEMOV` (I7 and M7 add their tickers).
- VR stories (`DEMOV`, cost and ladder as the run's settings give; rung `i` = buy limit at `20.00 − 0.10·(i−1)`, 2 shares, ordered 2, its own order time):
  - before the uploads: shot 0 confirmed through the single confirm route — rung 22 with 1 of 2 shares, rung 25 with fee 0.39; typed fills: rungs 3, 4, 5 equal in shares and price with no order price; 18.77 × 2 beside rung 13; 19.65 × 1 between rungs 4 and 5 (every pairing of it crosses: `booked only`); a typed fill on the day before at the price and shares of an extra row (the near-day mark);
  - uploads to day `P(2)`: shot 1 rungs 1–14, shot 2 rungs 10–24 (rung 22 now 2 shares), shot 3 rungs 20–30 (rung 25 with fee 0.41), the near-day row and one row with no date read;
  - a sell day `P(1)` of five rows, one at another fill price than its booked fill (booked by an earlier confirmed screenshot);
  - `DEMOW`: one waiting row.
  - Checks: the buy group of `P(2)` has `same 3, update 2, differs 1, booked-only 1` and its other lines `new`, 3 shots; the near-day and undated rows are hand only; the sell group has `update 1`; `DEMOW` has one group. If the fixture yields other kinds, fix the fixture, not the check.

- [ ] **Step 1: Write the failing tests.**
  `scripts/demo-pending-vision.test.ts`: `answers a story image by its hash`; `answers no fills for an unknown image`; `answers a sample with its dates moved onto the story's days and its ticker set`; `renders distinct PNGs for distinct stories and the same PNG for the same input`.
  `scripts/demo-pending-serve.test.ts`: `serveEnv carries only the six keys and no TELEGRAM_ or VISION_ key` (Review Focus 1: call it with a `process.env` holding `TELEGRAM_BOT_TOKEN` and `VISION_API_KEY` set and assert neither appears); `the server is spawned with --no-env-file`; `parseServeArgs defaults to st_demo_pending and 8090 and refuses a port that is not a whole number`; `parseArgs refuses a database name outside st_demo_ before anything is touched`.
- [ ] **Step 2: Run them to see them fail** — `bun test scripts/demo-pending-vision.test.ts scripts/demo-pending-serve.test.ts`.
- [ ] **Step 3: Implement** the scripts and VR's stories.
- [ ] **Step 4: Run** the two test files, `bun run typecheck`, `bun --no-env-file scripts/demo-pending.ts st_demo_pending` (prints the VR checks and a count, exits 0), `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: pending demo seed with VR stories, a fake vision endpoint and a serve script`.

The controller may now offer the owner a first look at VR (`bun --no-env-file scripts/demo-pending-serve.ts st_demo_pending --port 8090`); the full try is wave 5's last task.

---

## Wave 2 gate

- [ ] `bun test` · `bun run typecheck` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — all PASS.
- [ ] Whole-wave review (Opus): no VR path left that deletes a fill without its tick; the 30-rung test books every rung.
