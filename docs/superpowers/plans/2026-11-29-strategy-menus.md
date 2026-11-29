# Strategy Menus and Strategy-Scoped Screenshots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web menu becomes Dashboard / MR / VR / IB / Settings with a Runs / Pending / Vision review / Sim row under each strategy, and every screenshot, on the web and on Telegram, is handed in for one run or one strategy.

**Architecture:** The web hash router puts the strategy first (`#/mr/...`, `#/vr/...`, `#/ib/...`) and redirects the old addresses. The shared routing core (`wire/capture-route.ts`) learns a `strategy` scope, which the HTTP upload route and the web popup pass through. Telegram parks every un-pinned photo unread in `capture_choices`, asks for the strategy first, queues further photos, and blocks everything else the chat sends until the queue is empty. The un-scoped routing and its `choose` event are deleted last, once nothing calls them.

**Tech Stack:** Bun, TypeScript, Hono, drizzle-orm (mysql2), drizzle-kit, MariaDB 11, grammY, React + Vite + Tailwind, happy-dom tests.

**Spec:** `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`

## Global Constraints

- Work only in the worktree `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/strategy-menus`, branch `feat/strategy-menus`. Run commands from the worktree root.
- **Database for this branch:** every DB-gated command uses `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus` (Task 7 creates it). Never run anything against `st_test`.
- **Never touch these containers:** `mariadb_st_prod`, `stratagy_tracker_prod`, `mariadb_st_staging`, `strategy_tracker_staging`.
- Server API paths do not change (`/api/runs`, `/api/pending`, `/api/sim`, ...). Only web addresses change.
- Nothing changes after a screenshot reaches a run: matching, pending rows, confirm / reject, corrections, retention. Messages the bot sends on its own are never held.
- A screenshot handed in for one strategy never writes to a run of another. IB runs are never candidates.
- No source file over ~300 lines. `wire/capture.ts` (268), `scripts/e2e.ts` (299), `pages/RunDetail.tsx` (286) and `App.test.tsx` (233) are at or near it: new code goes in new modules, and a helper that grows `scripts/e2e.ts` moves out of it.
- All user-facing copy goes through the catalogs: `packages/telegram/src/i18n.ts` (en and ko, same placeholders) and `apps/web/src/i18n/{en,ko}.json` (same keys, `localeCompare`-sorted, same placeholders, no Hanzi in ko). The plan fixes the English text; write the Korean in the register of the neighbouring entries.
- English only in code, comments and commit messages; no Hanzi or Cyrillic. Korean only in the ko catalogs.
- `fetch` stays injectable. No scratch files outside the worktree.
- Commit style: `feat|fix|docs|test|refactor|chore:`.
- After every task: `bun run typecheck && bun test` is clean, 0 fail.

## Review Focus

1. **Several photos sent back to back (an album).** Expected: exactly one question is open at a time, they are asked in arrival order, none is lost, each later one is acknowledged as queued. Pinned in Task 7.
2. **A button pressed twice, or two presses racing.** Expected: the answer is carried out once; the second press gets "already answered"; the queue advances once. Pinned in Task 7.
3. **The vision read fails after the owner answered.** Expected: the usual failure message, "send it again", and the next queued photo is still asked about. Pinned in Task 7.
4. **The database fails while the bot checks whether a chat is blocked.** Expected: the message is handled normally (the bot is not bricked) and the failure is logged. Pinned in Task 8.
5. **An old bookmark with a query (`#/runs/3?tab=notifications&notice=2`), then Back.** Expected: the run page opens on the right tab, the address bar shows the new address, and Back leaves the app's previous page instead of bouncing. Pinned in Task 3.

## File Structure

Web (`apps/web/src/`):
- Create `routes.ts`: `Route`, `parseHash`, `redirectFor`. `components/hooks.tsx` keeps `useHashRoute` / `requireAuth` and re-exports `Route` and `parseHash`.
- Create `pages/NotAvailable.tsx`, `pages/VrPending.tsx`.
- Modify `App.tsx`, `components/Layout.tsx`, `pages/Pending.tsx`, `pages/RunDetail.tsx`, `pages/VrRun.tsx`, `components/forms/UploadDialog.tsx`, `uploadlines.ts`, `api.ts`, `api.captures.types.ts`, `testing/upload.ts`, the link sites listed in Task 3, `i18n/{en,ko}.json`.

Server (`apps/server/`):
- Modify `src/wire/capture-route.ts`, `src/http/routes/captures.ts`.
- Create `src/wire/capture-queue.ts` (parking, asking, answering, the queue, blocking, expiry reports); delete `src/wire/capture-choice.ts`.
- Modify `src/wire/capture.ts`, `src/wire/boot-sweeps.ts`, `src/main.ts`, `src/domain/capture-choice.ts`, `src/db/schema.ts`, `src/db/repos-capture-choice.ts`, `src/domain/repo-types.ts`, `src/pipeline/vr-day.ts`.
- Create `db/migrations/0020_capture_choices_trim.sql`, `0021_capture_choices_queue.sql` (+ `meta/`).

Telegram (`packages/telegram/src/`): modify `bot.ts`, `i18n.ts`.

Scripts: create `scripts/e2e-photo.ts`; modify `e2e.ts`, `e2e-ctx.ts`, `e2e-web-upload.ts`, `e2e-vr-capture.ts`.

---

### Task 1: Routing core takes a strategy

**Files:**
- Modify: `apps/server/src/wire/capture-route.ts`
- Test: `apps/server/test/capture-route-strategy.test.ts` (new; copy the `routing()` harness from `capture-route-vr.test.ts`, with `run(pinnedRunId, extra?)`)

**Interfaces:**
- Produces:
  ```ts
  export type CaptureStrategy = 'mr' | 'vr'
  export interface RouteCaptureRequest {
    image: { base64: string; mime: string }
    pinnedRunId: number | null
    /** un-pinned only: match each ticker against this strategy's active runs alone */
    strategy?: CaptureStrategy
    /** the day the screenshot arrived, when that is not today; used wherever `deps.today()` is used */
    receivedOn?: string
    visionTimeoutMs?: number
  }
  // events: `no-run` and `ambiguous` gain `strategy?: CaptureStrategy`
  ```
- Un-pinned requests without `strategy` behave exactly as today (removed in Task 10).

- [ ] **Step 1: Write the failing tests**

```ts
test('mr: a ticker with one MR run and one VR run goes to the MR run only', ...)
// expect(r.events).toEqual([{ type: 'outcome', runId: 1, ticker: 'TQQQ', outcome: expect.anything() }]); expect(r.vr.pending).toEqual([])
test('vr: the same ticker goes to the VR run only', ...)
// expect(r.events).toEqual([{ type: 'vr-outcome', runId: 100001, ticker: 'TQQQ', outcome: WAIT1 }]); expect(r.pending).toEqual([])
test('mr: only a VR run trades the ticker -> no-run naming the strategy, nothing taken in', ...)
// expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'mr' }]); r.nothingTakenIn()
test('vr: two VR runs (and one MR run) -> ambiguous naming the strategy', ...)
// expect(r.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: 'vr' }])
test('mr: two MR runs -> ambiguous mr; a paused run of the strategy is not a candidate', ...)
test('a scoped request never emits choose', ...)
test('an IB run on the ticker is no candidate for either strategy', ...)
test('receivedOn dates a fill the screenshot gives no date for', ...)
// run(null, { strategy: 'mr', receivedOn: '2026-11-07' }) with a dateless fill -> r.pending[0]!.filledOn === '2026-11-07'
test('a pinned request ignores strategy', ...)
// run(1, { strategy: 'vr' }) -> an `outcome` on run 1
```

- [ ] **Step 2: Run** — `bun test apps/server/test/capture-route-strategy.test.ts` → FAIL (un-scoped events).
- [ ] **Step 3: Implement** the scope in `makeCaptureRouting`: with `strategy`, the per-ticker candidates are that strategy's active runs only (1 → take in, 0 → `no-run` with `strategy`, 2+ → `ambiguous` with `strategy`); `receivedOn ?? deps.today()` replaces every `deps.today()` in the function.
- [ ] **Step 4: Run** — the new file passes; `bun test apps/server/test/capture-route*.test.ts apps/server/test/wire-capture*.test.ts` unchanged and green.
- [ ] **Step 5: Commit** — `feat: screenshot routing can be scoped to one strategy`

### Task 2: `POST /api/captures` takes `strategy`

**Files:**
- Modify: `apps/server/src/http/routes/captures.ts`
- Test: `apps/server/test/http-captures.test.ts`

**Interfaces:**
- Consumes: `CaptureStrategy`, `RouteCaptureRequest.strategy` (Task 1).
- Produces: form field `strategy` (`mr` | `vr`), passed to `deps.routeCapture` as `strategy`.

- [ ] **Step 1: Write the failing tests**

```ts
test('strategy reaches the routing core un-pinned', ...)
// form([['image', png()], ['strategy', 'vr']]) -> calls[0] toMatchObject({ pinnedRunId: null, strategy: 'vr' })
test('400 invalid-body for an unknown strategy and for strategy together with runId', ...)
// strategy in ['ib', 'MR', '', 'both'] -> 400 { error: 'invalid-body' }, calls empty
// [['runId', '7'], ['strategy', 'mr']] -> 400 { error: 'invalid-body' }, calls empty
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** in `parseUpload` (returns `{ file, pinnedRunId, strategy }`). A request with neither field still routes un-scoped until Task 10.
- [ ] **Step 4: Run** — `bun test apps/server/test/http-captures.test.ts` → PASS.
- [ ] **Step 5: Commit** — `feat: web upload route accepts a strategy`

### Task 3: Strategy-first addresses and redirects (web)

**Files:**
- Create: `apps/web/src/routes.ts`, `apps/web/src/routes.test.ts`
- Modify: `apps/web/src/components/hooks.tsx` (drop the parser, re-export `Route` and `parseHash` from `../routes`, apply `redirectFor` in `useHashRoute`), `apps/web/src/App.tsx` (header comment), `apps/web/src/components/Layout.tsx` (the four MR `href`s only; the menu itself is Task 4)
- Modify link sites: `pages/RunsList.tsx:222`, `pages/Dashboard.tsx:41`, `pages/Sim.tsx:39,105`, `pages/SimRun.tsx:21`, `components/forms/SimConfigPanel.tsx:85`, `components/forms/CreateRunForm.tsx:139`, `components/VisionReviewEntry.tsx:151`, `components/SystemNotices.tsx:105`, `uploadlines.ts:78`
- Test: `components/hooks.test.tsx`, `App.test.tsx`, `AppVr.test.tsx`, `AppIb.test.tsx`, and every test that pins an old address (`grep -rn "#/runs\|#/pending\|#/sim\|#/vision-review" apps/web/src`)

**Interfaces:**
- Produces:
  ```ts
  export type Route =
    | { page: 'dashboard' }
    | { page: 'runs' }                                                   // #/mr
    | { page: 'run'; id: number; tab?: 'notifications'; notice?: number } // #/mr/:id
    | { page: 'pending' }                                                // #/mr/pending
    | { page: 'visionReview' }                                           // #/mr/vision-review
    | { page: 'sim' } | { page: 'simRun'; id: number }                   // #/mr/sim, #/mr/sim/:id
    | { page: 'vrRuns' } | { page: 'vrRun'; id: number; tab?: 'pending' }
    | { page: 'vrPending' }                                              // #/vr/pending
    | { page: 'ibRuns' } | { page: 'ibRun'; id: number }
    | { page: 'unavailable'; strategy: 'vr' | 'ib'; section: 'pending' | 'visionReview' | 'sim' }
    | { page: 'settings' } | { page: 'login' } | { page: 'notFound'; hash: string }
  export function parseHash(hash: string): Route
  /** The new address for an old one, query kept; null when the hash is not an old address. */
  export function redirectFor(hash: string): string | null
  ```
- In this task `App.tsx` renders `vrPending` and `unavailable` as the not-found node; Tasks 4 and 5 give them pages.

- [ ] **Step 1: Write the failing tests** in `routes.test.ts`

```ts
test('mr addresses', () => {
  expect(parseHash('#/mr')).toStrictEqual({ page: 'runs' })
  expect(parseHash('#/mr/4')).toStrictEqual({ page: 'run', id: 4 })
  expect(parseHash('#/mr/3?tab=notifications&notice=12')).toStrictEqual({ page: 'run', id: 3, tab: 'notifications', notice: 12 })
  expect(parseHash('#/mr/pending')).toStrictEqual({ page: 'pending' })
  expect(parseHash('#/mr/vision-review')).toStrictEqual({ page: 'visionReview' })
  expect(parseHash('#/mr/sim')).toStrictEqual({ page: 'sim' })
  expect(parseHash('#/mr/sim/7')).toStrictEqual({ page: 'simRun', id: 7 })
  for (const h of ['#/mr/abc', '#/mr/0', '#/mr/pending/x', '#/mr/sim/7/x', '#/mr/sim/abc']) expect(parseHash(h).page).toBe('notFound')
})
test('vr and ib sections', () => {
  expect(parseHash('#/vr/pending')).toStrictEqual({ page: 'vrPending' })
  expect(parseHash('#/vr/vision-review')).toStrictEqual({ page: 'unavailable', strategy: 'vr', section: 'visionReview' })
  expect(parseHash('#/vr/sim')).toStrictEqual({ page: 'unavailable', strategy: 'vr', section: 'sim' })
  for (const s of ['pending', 'visionReview', 'sim'] as const) { /* '#/ib/pending' | '#/ib/vision-review' | '#/ib/sim' -> { page: 'unavailable', strategy: 'ib', section: s } */ }
  expect(parseHash('#/vr/7?tab=pending')).toStrictEqual({ page: 'vrRun', id: 7, tab: 'pending' })
  for (const h of ['#/vr/sim/3', '#/ib/pending/x']) expect(parseHash(h).page).toBe('notFound')
})
test('old first segments are not pages any more', () => {
  for (const h of ['#/runs', '#/runs/4', '#/pending', '#/vision-review', '#/sim', '#/sim/7']) expect(parseHash(h).page).toBe('notFound')
})
test('redirectFor', () => {
  expect(redirectFor('#/runs')).toBe('#/mr')
  expect(redirectFor('#/runs/4')).toBe('#/mr/4')
  expect(redirectFor('#/runs/3?tab=notifications&notice=12')).toBe('#/mr/3?tab=notifications&notice=12')
  expect(redirectFor('#/pending')).toBe('#/mr/pending')
  expect(redirectFor('#/vision-review')).toBe('#/mr/vision-review')
  expect(redirectFor('#/sim')).toBe('#/mr/sim')
  expect(redirectFor('#/sim/7')).toBe('#/mr/sim/7')
  for (const h of ['', '#/dashboard', '#/mr', '#/vr/5', '#/ib', '#/settings', '#/login', '#/nope']) expect(redirectFor(h)).toBeNull()
})
```

and in `App.test.tsx` (Review Focus 5):

```ts
it('an old run address opens the run on its tab, shows the new address and adds no history entry', async () => {
  const before = window.history.length
  await open('#/runs/1?tab=notifications&notice=2')
  expect(window.location.hash).toBe('#/mr/1?tab=notifications&notice=2')
  expect(window.history.length).toBe(before + 1) // the one entry `open` itself made
  // and the same page assertions the existing '#/runs/1?tab=notifications&notice=2' test makes
})
```

If happy-dom does not track `history.length`, pin "no new entry" with a spy on the replace call the hook uses instead; the address-bar assertion stays.

- [ ] **Step 2: Run** — `bun test apps/web/src/routes.test.ts apps/web/src/App.test.tsx` → FAIL.
- [ ] **Step 3: Implement** `routes.ts`; `useHashRoute` replaces the history entry when `redirectFor` answers (on mount and on `hashchange`) and returns the parsed new address.
- [ ] **Step 4: Change every link site** to the new addresses (`#/mr/${id}`, `#/mr/pending`, `#/mr/sim`, `#/mr/sim/${id}`, `#/mr/${id}?tab=notifications&notice=${n}`), the four `href`s in `Layout.tsx`, and the tests that pin them.
- [ ] **Step 5: Run** — `bun run typecheck && bun test apps/web` → PASS; `grep -rn "#/runs\|'#/pending'\|#/vision-review\|\"#/sim\|'#/sim\|\`#/sim" apps/web/src --include=*.ts --include=*.tsx` shows only `routes.ts`, `routes.test.ts` and the redirect test.
- [ ] **Step 6: Commit** — `feat: strategy-first web addresses, old ones redirect`

### Task 4: Two-row menu and the "not available yet" page

**Files:**
- Create: `apps/web/src/pages/NotAvailable.tsx`, `apps/web/src/AppMenu.test.tsx` (harness copied from `AppVr.test.tsx`)
- Modify: `apps/web/src/components/Layout.tsx`, `apps/web/src/App.tsx`, `apps/web/src/i18n/{en,ko}.json`
- Test: `AppVr.test.tsx`, `AppIb.test.tsx`, `App.test.tsx` (their menu assertions)

**Interfaces:**
- Produces:
  ```ts
  export type NavStrategy = 'mr' | 'vr' | 'ib'
  export type NavSection = 'runs' | 'pending' | 'visionReview' | 'sim'
  export function Layout(props: { active: 'dashboard' | NavStrategy | 'settings'; section?: NavSection; children: ReactNode })
  export function NotAvailablePage(props: { strategy: 'vr' | 'ib'; section: 'pending' | 'visionReview' | 'sim' })
  ```
- Markup the tests rely on: top row `nav[data-testid="topnav"]`, second row `nav[data-testid="subnav"]` (rendered only when `active` is a strategy), `aria-current="page"` on the active link of each row (the top row keeps its `bg-muted` class), the page root `data-testid="notAvailable"`.
- Catalog: new `navMr` = "MR"; `runsTitle` becomes "MR runs"; new `unavailable.body` = "{screen} is not available for {strategy} yet." (`screen` = the section's nav label, `strategy` = `navVr` / `navIb`).

- [ ] **Step 1: Write the failing tests** in `AppMenu.test.tsx`

```ts
it('the top row is Dashboard, MR, VR, IB, Settings and Dashboard has no second row', ...)
// hrefs ['#/dashboard', '#/mr', '#/vr', '#/ib', '#/settings']; labels ['Dashboard', 'MR', 'VR', 'IB', 'Settings']; no [data-testid="subnav"]
it('a strategy shows Runs, Pending, Vision review, Sim under it', ...)
// '#/mr' -> subnav hrefs ['#/mr', '#/mr/pending', '#/mr/vision-review', '#/mr/sim'], labels ['Runs', 'Pending', 'Vision review', 'Sim']; same shape for '#/vr' and '#/ib'
it('highlights: a run page -> Runs, a simulation -> Sim, a section -> itself', ...)
// '#/mr/1' -> top MR, sub Runs; '#/mr/sim/3' -> Sim; '#/mr/pending' -> Pending; '#/vr/1?tab=pending' -> top VR, sub Runs; '#/ib/1' -> top IB, sub Runs
it('a missing screen says so under the right menu item', ...)
// '#/ib/sim' -> notAvailable h1 'Sim', text 'Sim is not available for IB yet.', top IB, sub Sim
// '#/vr/vision-review' -> 'Vision review is not available for VR yet.'
it('Settings and Page not found have no second row', ...)
it('the MR runs list is titled MR runs', ...)
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `Layout`, `NotAvailablePage` (neutral text styling, no error tone, no upload button) and `pageFor` returning `{ node, nav, section? }`. `vrPending` keeps the not-found node until Task 5 but reports `nav: 'vr', section: 'pending'`.
- [ ] **Step 4: Update** the menu assertions in `AppVr.test.tsx`, `AppIb.test.tsx`, `App.test.tsx` (item order, `#/mr`, `nav a` selectors now scoped to `topnav`).
- [ ] **Step 5: Run** — `bun run typecheck && bun test apps/web` → PASS.
- [ ] **Step 6: Commit** — `feat: strategy menu with a second row, not-available pages`

### Task 5: VR Pending page

**Files:**
- Create: `apps/web/src/pages/VrPending.tsx`, `apps/web/src/pages/VrPending.test.tsx`
- Modify: `apps/web/src/App.tsx`, `apps/web/src/components/vr/VrPendingPanel.tsx` (props type narrowed to `Pick<VrPanelProps, 'runId' | 'costPpm' | 'onChanged'>`; the run list has no `today`)

**Interfaces:**
- Consumes: `vrApi.listRuns(): Promise<VrRunSummaryDto[]>` (`pendingCount`, `costPpm`), `VrPendingPanel`.
- Produces: `export function VrPendingPage()`; one `section[data-testid="vrPendingRun-<id>"]` per shown run; a `reload` it can call after an upload (Task 6 adds the button).
- Rule: a run is shown once any read of the list during this page visit reported `pendingCount > 0` for it, whatever its status, and stays shown until the page unmounts. Order follows the run list.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows one section per run with waiting fills: name linked to the run, ticker, the run\'s panel', ...)
// runs 5 (pendingCount 2) and 6 (0): vrPendingRun-5 has a[href="#/vr/5"] with the run name and the ticker; no vrPendingRun-6; GET /api/vr/runs/5/pending was made, /api/vr/runs/6/pending was not
it('a closed or paused run with waiting fills is shown too', ...)
it('no run has waiting fills: the empty note', ...)
// text 'No screenshot fills are waiting.'
it('a section stays after its last fill is decided', ...)
// confirm the only row (the list now answers pendingCount 0): vrPendingRun-5 is still in the page
it('a failed list read shows the error with Retry', ...)
it('#/vr/pending opens it with VR and Pending highlighted', ...)   // in AppMenu.test.tsx
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the page (title = the existing `navPending` label; empty note = existing `vr.pendingEmpty`) and map `vrPending` to it in `App.tsx`.
- [ ] **Step 4: Run** — `bun run typecheck && bun test apps/web` → PASS.
- [ ] **Step 5: Commit** — `feat: VR Pending page, waiting fills grouped by run`

### Task 6: The upload popup names a run or a strategy (web)

**Files:**
- Modify: `apps/web/src/api.captures.types.ts`, `apps/web/src/api.ts`, `apps/web/src/components/forms/UploadDialog.tsx`, `apps/web/src/uploadlines.ts`, `apps/web/src/pages/Pending.tsx`, `apps/web/src/pages/VrPending.tsx`, `apps/web/src/pages/RunDetail.tsx`, `apps/web/src/pages/VrRun.tsx`, `apps/web/src/testing/upload.ts`, `apps/web/src/i18n/{en,ko}.json`
- Test: `api.captures.test.ts`, `uploadlines.test.ts`, `uploadlines.vr.test.ts`, `uploadlines.ko.test.ts`, `pages/PendingUpload.test.tsx`, `pages/VrPending.test.tsx`, `pages/RunDetailUpload.test.tsx`, `pages/VrRunUpload.test.tsx`, `components/forms/UploadDialog*.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // api.captures.types.ts
  export type CaptureStrategyDto = 'mr' | 'vr'
  export type UploadTarget = { runId: number } | { strategy: CaptureStrategyDto }
  // CaptureEventDto: `no-run` and `ambiguous` carry `strategy: CaptureStrategyDto`
  // api.ts
  uploadCapture(file: File, target: UploadTarget): Promise<CaptureEventDto[]>   // sends `runId` or `strategy`, never both, never neither
  // UploadDialog
  UploadDialog(props: { target: UploadTarget; onClose: (outcome: UploadCloseOutcome) => void })
  // uploadlines.ts
  wantsPending(items: Pick<UploadItem, 'events'>[], target: UploadTarget): boolean
  // testing/upload.ts: each `sent` entry gains `strategy: string | null`
  ```
- Catalog (same keys, new text): `upload.noRun` = "{ticker}: no active {strategy} run."; `upload.ambiguous` = "{ticker}: several active {strategy} runs — open the run you mean and upload from its page." (`strategy` = `navMr` / `navVr`).
- `wantsPending` for a `vr-outcome`: true when it left fills waiting and the target is `{ strategy: 'vr' }` or `{ runId }` of that run.

- [ ] **Step 1: Write the failing tests**

```ts
// api.captures.test.ts
test('a strategy target sends strategy and no runId; a run target sends runId and no strategy', ...)
// uploadlines.test.ts
test('no-run and ambiguous name the strategy', ...)
// { type: 'no-run', ticker: 'TSLA', strategy: 'mr' } -> 'TSLA: no active MR run.'
// { type: 'ambiguous', ticker: 'TQQQ', strategy: 'vr' } -> 'TQQQ: several active VR runs — open the run you mean and upload from its page.'
test('wantsPending: VR fills waiting count for the VR target and for that run, not for the MR target or another run', ...)
// pages/PendingUpload.test.tsx
it('the MR Pending upload sends strategy mr', ...)        // sent[0] toEqual({ name: ..., runId: null, strategy: 'mr' })
// pages/VrPending.test.tsx
it('the VR Pending upload sends strategy vr, and Go to pending shows the run that now has waiting fills', ...)
// answer: vr-outcome on run 6 with waiting 2; the list then answers pendingCount 2 for run 6 -> vrPendingRun-6 appears; the popup is closed
// pages/RunDetailUpload.test.tsx, pages/VrRunUpload.test.tsx
it('the run page upload still sends its runId and no strategy', ...)
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the types, the API call, the popup prop and the four pages (`Pending` → `{ strategy: 'mr' }`, `VrPending` gets the `uploadScreenshot` button with `{ strategy: 'vr' }` and re-reads its list when the popup closes after an upload, the two run pages → `{ runId: id }`).
- [ ] **Step 4: Run** — `bun run typecheck && bun test apps/web` → PASS.
- [ ] **Step 5: Commit** — `feat: web uploads name a run or a strategy`

### Task 7: Telegram asks first

The un-pinned photo flow changes from "read, then maybe ask" to "park, ask, then read". Pinned photos are untouched in this task.

**Files:**
- Modify: `apps/server/src/db/schema.ts`, `apps/server/src/db/repos-capture-choice.ts`, `apps/server/src/domain/capture-choice.ts`, `apps/server/src/domain/repo-types.ts:158`, `apps/server/src/pipeline/vr-day.ts:88`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/boot-sweeps.ts` (the new return type of `deleteOlderThan`, log line only), `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n.ts`, `scripts/e2e.ts`, `scripts/e2e-ctx.ts`
- Create: `apps/server/src/wire/capture-queue.ts`, `apps/server/db/migrations/0020_capture_choices_trim.sql`, `0021_capture_choices_queue.sql` (+ snapshots, journal), `scripts/e2e-photo.ts`, `apps/server/test/wire-capture-queue.test.ts`
- Delete: `apps/server/src/wire/capture-choice.ts`, `apps/server/test/wire-capture-choice.test.ts`, `apps/server/test/wire-capture-question.test.ts`, `apps/server/test/wire-capture-question-failures.test.ts` (their still-valid cases move to `wire-capture-queue.test.ts`)
- Test: `apps/server/test/capture-choice-fakes.ts`, `vr-fakes.test.ts`, `db-vr-pending.test.ts`, `repo-surface-types.test.ts`, `migration-sql.test.ts`, `vr-day-hold.test.ts`, `boot-sweeps.test.ts` and `db-sim-list.test.ts:98` (their `deleteOlderThan` stubs and calls), `wire-capture-fakes.ts`, `wire-capture-question-fixture.ts`, `wire-capture-photo.test.ts`, `wire-capture-routing.test.ts`, `wire-capture-confirm.test.ts`, `capture-replies.test.ts`, `packages/telegram/test/bot.test.ts`

**Interfaces:**
- Consumes: `RouteCaptureRequest.strategy` / `.receivedOn` (Task 1).
- Produces:
  ```ts
  // domain/capture-choice.ts
  export type ChoiceAnswer = 'mr' | 'vr' | 'cancel' | 'pinned'      // 'pinned' is written by Task 8
  export interface CaptureChoiceRow {
    id: number; chatId: string
    messageId: number | null          // the photo's Telegram message id
    pinnedRunId: number | null        // Task 8; null for a photo that needs the question
    image: { base64: string; mime: string }   // '' once answered
    receivedOn: ISODate; createdAt: string; askedAt: string | null; answer: ChoiceAnswer | null
  }
  export type NewCaptureChoice = Pick<CaptureChoiceRow, 'chatId' | 'messageId' | 'pinnedRunId' | 'image' | 'receivedOn'>
  export type ChoiceFront = Pick<CaptureChoiceRow, 'id' | 'messageId' | 'pinnedRunId' | 'askedAt'>
  export interface CaptureChoiceRepo {
    park(c: NewCaptureChoice): Promise<number>
    get(id: number): Promise<CaptureChoiceRow | null>
    /** The chat's oldest unanswered row created at or after the cutoff, without its image. */
    front(chatId: string, cutoff: Date): Promise<ChoiceFront | null>
    markAsked(id: number): Promise<void>
    /** True only for the call that moved the row from open to answered; the same step empties the image. */
    answer(id: number, answer: ChoiceAnswer): Promise<boolean>
    /** Deletes rows created before the cutoff. Returns, per chat, how many of them were unanswered (chats with none are left out). */
    deleteOlderThan(cutoff: Date): Promise<{ chatId: string; unanswered: number }[]>
    /** Unanswered rows created at or after the cutoff, in any chat. */
    countOpen(cutoff: Date): Promise<number>
  }
  // packages/telegram/src/bot.ts
  BotDeps.onPhoto(chatId: string, image: { base64: string; mime: string }, caption?: string, messageId?: number)
  export function buildChoiceKeyboard(id: string, labels: { mr: string; vr: string; cancel: string })   // callback data cs:<id>:m | cs:<id>:v | cs:<id>:x
  // wire/capture-queue.ts
  export function makeQueueHandlers(deps: QueueDeps): { onPhoto: BotDeps['onPhoto']; onChoice(chatId: string, cbData: string): Promise<void> }
  // QueueDeps: repos, lang, today(), now(), send, route: RouteCapture, reply(chatId, event: CaptureEvent): Promise<void>
  ```
- `makeCaptureHandlers` keeps its return shape; `onPhoto` and `onChoice` now come from the queue module, and `reply` is the existing event-to-message switch.
- DB column names: `message_id`, `pinned_run_id`, `asked_at`; the existing `read_on` column carries `receivedOn`.
- Telegram catalog (English):
  - `capture-choice-question`: "Which strategy is this screenshot for?"
  - `capture-choice-cancel`: "Cancel"; `capture-choice-cancelled`: "Screenshot discarded."
  - `capture-queued`: "Screenshot queued. It will be asked about after the one before it."
  - `capture-no-run`: "No active {strategy} run for {ticker} — use /capture <runId> to pick one."
  - `capture-ambiguous`: "Multiple active {strategy} runs for {ticker} — use /capture <runId>."
  - `capture-choice-park-failed`: "Could not save this screenshot. Send it from the web app instead."
  - `capture-choice-failed`: "Could not take in this screenshot for {strategy}. Send the screenshot again."
  - `capture-choice-reply-failed`: "The screenshot was taken in for {strategy}, but the reply could not be sent. Check the pending fills in the web app."
  - `vr-cycle-held-question`: "{name}  {ticker} — VR: a screenshot sent on Telegram is still waiting for its strategy, so this morning's cycle step is held; orders already placed still stand. Choose a strategy there (a screenshot expires 24 hours after it was sent); a later morning run continues once none is waiting."
  - `capture-choice-expired`, `capture-choice-answered`, `capture-choice-read-failed`: unchanged. Delete `capture-choice-both`.

- [ ] **Step 1: Create the branch database**

```bash
docker exec st-mariadb-test mariadb -uroot -ptest -e "CREATE DATABASE IF NOT EXISTS st_test_menus"
```

- [ ] **Step 2: Write the failing repo and migration tests**

```ts
// db-vr-pending.test.ts (the capture_choices block, rewritten) and vr-fakes.test.ts (same cases against the fake)
test('park and get round-trip chat, message id, pinned run id, image and the day received; askedAt and answer start null', ...)
test('front is the chat\'s oldest unanswered unexpired row, without the image, and never another chat\'s', ...)
test('markAsked stamps askedAt', ...)
test('answer claims once, empties the image, and two racing answers yield exactly one true', ...)
test('countOpen counts unanswered unexpired rows in every chat', ...)
test('deleteOlderThan reports unanswered rows per chat and leaves chats with none out', ...)
// two old unanswered in chat a, one old answered in chat a, one old answered in chat b, one fresh in chat b
// -> [{ chatId: 'a', unanswered: 2 }]; only the fresh row is left
// migration-sql.test.ts
test('0020 empties capture_choices before it drops the question columns', ...)
// files toEqual(['0020_capture_choices_trim.sql']); the first statement is 'DELETE FROM `capture_choices`;'
// the rest only ALTERs `capture_choices`: DROP COLUMN ticker, mr_run_id, vr_run_id, fills_json; MODIFY answer to enum('mr','vr','cancel','pinned')
test('0021 adds message_id, pinned_run_id and asked_at to capture_choices and nothing else', ...)
// journal tags at entries[20] and [21], `when` strictly increasing
```

- [ ] **Step 3: Run** — `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test apps/server/test/db-vr-pending.test.ts apps/server/test/vr-fakes.test.ts apps/server/test/migration-sql.test.ts` → FAIL.

- [ ] **Step 4: Reshape the table in two generated migrations**

Two steps, so drizzle-kit never has both dropped and added columns to ask about:
1. In `schema.ts` remove `ticker`, `mrRunId`, `vrRunId`, `fillsJson` and set the `answer` enum to `['mr', 'vr', 'cancel', 'pinned']`. Run `bun run --cwd apps/server db:generate --name capture_choices_trim`. Prepend to the generated file, by hand:
   ```sql
   DELETE FROM `capture_choices`;--> statement-breakpoint
   ```
2. Add `messageId: int('message_id')`, `pinnedRunId: int('pinned_run_id')`, `askedAt: timestamp('asked_at', { mode: 'string' })` (all nullable). Run `bun run --cwd apps/server db:generate --name capture_choices_queue`.

- [ ] **Step 5: Implement** the repo, the domain types and the fake (`makeChoiceFakes` keeps its `choices` array and its clock). `repo-types.ts:158` becomes `Pick<CaptureChoiceRepo, 'countOpen'>`.
- [ ] **Step 6: Run** the Step 3 command → PASS.

- [ ] **Step 7: Write the failing VR hold tests** in `vr-day-hold.test.ts` (the `question` helper parks the new shape)

```ts
test('a parked photo holds the cycle step of every active VR run', ...)   // two VR runs, one parked photo, both get the held message
// the held messages are sent to the chat that parked the photo: this also pins "the bot's own messages are never held"
test('answered or cancelled, the next run opens the cycle', ...)
test('a photo parked 25 hours ago no longer holds; 23 hours ago still does', ...)
// HELD_QUESTION is the new `vr-cycle-held-question` text above
```

- [ ] **Step 8: Implement** — `vr-day.ts` asks `captureChoiceRepo.countOpen(cutoff)`; reword the catalog entry. Run `bun test apps/server/test/vr-day-hold.test.ts` → PASS.

- [ ] **Step 9: Write the failing Telegram tests** in `wire-capture-queue.test.ts` (fixture: `wire-capture-question-fixture.ts`, whose `photo(messageId?)` and `press(data)` stay; `LABELS_EN = { mr: 'Mean reversion', vr: 'VR', cancel: 'Cancel' }`)

```ts
describe('asking', () => {
  test('an un-pinned photo is parked unread and asked about as a reply to it', ...)
  // a.sent toEqual([{ chatId: '777', text: 'Which strategy is this screenshot for?',
  //   extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN), reply_parameters: { message_id: 42, allow_sending_without_reply: true } } }])
  // a.choices[0] toMatchObject({ chatId: '777', messageId: 42, pinnedRunId: null, receivedOn: '2026-11-10', answer: null }); askedAt set
  // the vision endpoint was not called; a.captures, a.pending, a.vr.pending are empty
  test('without a message id the question has no reply_parameters', ...)
  test('the question and its labels are Korean when lang is ko', ...)
  test('a pinned photo is taken in at once with no question', ...)        // caption '#1'
  test('parking fails: one line, nothing asked', ...)                     // capture-choice-park-failed
})
describe('answering', () => {
  test('Mean reversion routes with strategy mr: the MR run\'s usual messages', ...)
  test('VR routes with strategy vr: the VR waiting message', ...)
  test('a ticker both strategies trade goes to the chosen side only', ...)
  test('no run of the chosen strategy: the reply names the strategy', ...)   // 'No active VR run for TQQQ — use /capture <runId> to pick one.'
  test('a date missing from the screenshot is the day the photo arrived, not the day of the answer', ...)   // setToday('2026-11-11') before the press
  test('Cancel discards: one line, the vision endpoint is never called, the image is emptied', ...)
  test('a second press, and two presses racing, are carried out once', ...)   // Review Focus 2: the other gets capture-choice-answered
  test('an expired question, an unknown id, and an old cs:<id>:b press get the expired reply', ...)
  test('a failed vision read is reported as today and the photo must be sent again', ...)   // Review Focus 3
  test('a take-in that throws: capture-choice-failed; a reply that cannot be sent: capture-choice-reply-failed', ...)
  test('the question read failing: capture-choice-read-failed, nothing claimed', ...)
})
describe('the queue', () => {
  test('three photos in a row: one question, two "queued" lines; each answer brings the next question, in arrival order', ...)   // Review Focus 1
  // after photo x3: texts ['Which strategy...', 'Screenshot queued. ...', 'Screenshot queued. ...']
  // press cs:1:m -> ..., then a question whose keyboard is for id 2; press cs:2:x -> 'Screenshot discarded.', then the question for id 3; after cs:3:v nothing more is asked
  test('the next question is sent after the previous answer\'s replies', ...)
  test('the next photo is still asked about when the answer before it failed', ...)   // Review Focus 3
  test('a question that could not be sent stays un-asked and is sent when the next photo arrives', ...)
  test('another chat\'s photo is asked about at once', ...)
})
```

and in `packages/telegram/test/bot.test.ts`:

```ts
test('buildChoiceKeyboard makes one row: Mean reversion, VR, Cancel', ...)
// [{ text: 'A', callback_data: 'cs:42:m' }, { text: 'B', callback_data: 'cs:42:v' }, { text: 'C', callback_data: 'cs:42:x' }]
test('a photo reaches onPhoto with its caption and its message id', ...)
```

- [ ] **Step 10: Run** — FAIL.

- [ ] **Step 11: Implement `capture-queue.ts`, the bot changes and the wiring**

`onPhoto`: a pinned caption (the existing regex) routes at once as today. Otherwise: sweep expired rows, park, then `advance`; if the parked row was not the one just asked about, send `capture-queued`.

`advance(chatId)`: read `front`; if there is none or it has `askedAt`, stop; otherwise send the question and `markAsked` (a failed send is logged and leaves it un-asked). It returns whether it sent a question.

`onChoice`: accept `cs:<id>:[mvxb]`; sweep; `get`; missing or `b` → expired; `answer` not claimed → answered; `x` → cancelled line; `m` / `v` → `route({ image, pinnedRunId: null, strategy, receivedOn })` with each event sent through `reply`. A reply that fails to send is remembered and reported once with `capture-choice-reply-failed`; any other throw is reported with `capture-choice-failed`. Always finish with `advance`.

`reply` in `capture.ts`: `no-run` and `ambiguous` are worded with the event's strategy (`capture-choice-mr` / `capture-choice-vr` as the label). Telegram no longer sends an un-scoped request, so an event without a strategy, and the `choose` event, cannot arrive: throw on the first and leave a bare `return` for the second until Task 10 removes both from the types.

- [ ] **Step 12: Move the existing un-pinned photo tests behind the question**

Add to `wire-capture-fakes.ts`:
```ts
/** Sends an un-pinned photo and answers its question; the question message is removed from `h.sent`. */
export async function photoAs(h: { handlers: ..., sent: ... }, strategy: 'mr' | 'vr', image?: { base64: string; mime: string }, chatId?: string): Promise<void>
```
and use it for every un-pinned `handlers.onPhoto(...)` in `wire-capture-photo.test.ts`, `wire-capture-routing.test.ts`, `wire-capture-confirm.test.ts`, `capture-replies.test.ts`. Their assertions on messages and rows stay as they are, except `capture-no-run` / `capture-ambiguous` texts, which now name the strategy. Do the same for the e2e: move `photo` into `scripts/e2e-photo.ts` as `makePhoto(capture, captureMsgs, setFills)`, with `E2eCtx.photo(fills, image, strategy = 'mr')` answering the question, and route the three direct `capture.onPhoto` calls in `scripts/e2e.ts` through it.

- [ ] **Step 13: Run** — `bun run typecheck && bun test`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun scripts/e2e.ts` → all clean.
- [ ] **Step 14: Commit** — `feat: Telegram asks which strategy before reading a screenshot`

### Task 8: Blocking, and pinned photos in the queue

**Files:**
- Modify: `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n.ts`, `apps/server/src/wire/capture-queue.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/main.ts`
- Test: `packages/telegram/test/bot.test.ts`, `apps/server/test/wire-capture-queue.test.ts` (or a second file, `wire-capture-blocking.test.ts`, if it nears 300 lines), `apps/server/test/send.test.ts` (its `createBot` call)

**Interfaces:**
- Consumes: `front`, `get`, `answer(id, 'pinned')`, `advance` (Task 7).
- Produces:
  ```ts
  // BotDeps
  /** True when the chat has a parked screenshot: the handler has already replied and the update must have no other effect. */
  blocked(chatId: string): Promise<boolean> | boolean
  // makeQueueHandlers(...) and makeCaptureHandlers(...) also return
  blocked(chatId: string): Promise<boolean>
  ```
- Catalog: `capture-choice-first` = "Choose a strategy for the screenshot first."
- The bot calls `blocked` before: `/start`, `/status`, `/orders`, `/help`, every other message that is not a photo (plain text, unknown commands, stickers, files: a catch-all registered after the photo handler), and every button press whose data does not start with `cs:`. Photos and `cs:` presses never call it. Not blocked: today's behaviour, including silence for messages the bot ignores.

- [ ] **Step 1: Write the failing tests**

```ts
// bot.test.ts
test.each(['/start', '/status', '/orders', '/help', '/nope', 'hello'])('%s asks blocked first and does nothing when it answers true', ...)
test('a sticker and a file ask blocked too', ...)
test('a yes: press asks blocked first; blocked -> onConfirm is not called, the callback is still answered', ...)
test('a photo and a cs: press never ask blocked', ...)
test('not blocked: /status reaches onStatus, plain text reaches nothing', ...)
test('a chat that is not allowed never reaches blocked', ...)
// wire-capture-queue.test.ts
test('nothing parked: blocked is false and sends nothing', ...)
test('a question is open: blocked is true and repeats it', ...)
// sent toEqual([{ chatId: '777', text: 'Choose a strategy for the screenshot first.',
//   extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN), reply_parameters: { message_id: 42, allow_sending_without_reply: true } } }])
test('a question that could not be sent is sent by the next blocked message, with no second reminder', ...)
test('answered or cancelled with nothing queued: blocked is false again', ...)
test('blocking is per chat', ...)
test('the database fails: blocked is false, the failure is logged, nothing is sent', ...)   // Review Focus 4
test('a pinned photo with nothing parked is taken in at once', ...)
test('a pinned photo behind an open question is queued and acknowledged, then taken in without a question at its turn', ...)
// photo(); photo('#1') -> 'Screenshot queued. ...'; press cs:1:x -> 'Screenshot discarded.', then run 1's usual messages; choices[1].answer === 'pinned'; nothing left parked
test('two pinned photos and one un-pinned behind them: both are taken in, then the question', ...)
test('a queued pinned photo for an unknown run gets the usual "No run with id" line and the queue moves on', ...)
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**

`blocked`: inside one try/catch that logs and returns false: sweep, `advance`, read `front`; none → false; if `advance` did not just send the question, send `capture-choice-first` with the front's keyboard and reply parameters; return true.

`onPhoto` with a pinned caption: `front` exists → park with `pinnedRunId` and send `capture-queued`; otherwise route at once.

`advance`: while the front is pinned, `get` it, claim it with `answer(id, 'pinned')`, route `{ image, pinnedRunId, receivedOn }` through `reply` (failures reported as in `onChoice`), and look again; then ask as before.

`main.ts`: pass `blocked: handlers.blocked` to `createBot`.

- [ ] **Step 4: Run** — `bun run typecheck && bun test` → PASS.
- [ ] **Step 5: Commit** — `feat: an open screenshot question blocks the chat; pinned photos wait their turn`

### Task 9: Expiry is reported and the queue moves on

**Files:**
- Modify: `apps/server/src/wire/capture-queue.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/boot-sweeps.ts`, `apps/server/src/main.ts`, `packages/telegram/src/i18n.ts`
- Test: `apps/server/test/wire-capture-queue.test.ts` (or `wire-capture-expiry.test.ts`), `apps/server/test/boot-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`, `apps/server/test/db-sim-list.test.ts:98` (its `runBootSweeps` call)

**Interfaces:**
- Consumes: `deleteOlderThan(): Promise<{ chatId; unanswered }[]>` (Task 7).
- Produces:
  ```ts
  // boot-sweeps.ts
  export async function runBootSweeps(repos: BootSweepRepos, now: Date): Promise<{ expiredChoices: { chatId: string; unanswered: number }[] }>
  // makeQueueHandlers(...) and makeCaptureHandlers(...) also return
  reportExpired(expired: { chatId: string; unanswered: number }[]): Promise<void>
  ```
- Catalog: `capture-expired` = "Screenshots that expired before a strategy was chosen: {n} (they are kept for 24 hours). Send them again."
- Every sweep in the queue module (`onPhoto`, `onChoice`, `blocked`) reports what it deleted. A report that cannot be sent is logged and never stops the handler.

- [ ] **Step 1: Write the failing tests**

```ts
test('a message 25 hours after an unanswered question: one expiry line, the message is handled normally', ...)
// hours(25); blocked('777') -> false; sent toEqual([{ chatId: '777', text: 'Screenshots that expired before a strategy was chosen: 1 (they are kept for 24 hours). Send them again.', extra: undefined }])
test('three unanswered photos expire together: one line saying 3', ...)
test('answered, cancelled and taken-in photos are not counted', ...)
test('the front expired but a later photo did not: the line, then the later photo is asked about and the chat stays blocked', ...)
test('a queued pinned photo behind an expired question is taken in by the next message', ...)
test('a new photo after an expiry: the line, then its own question', ...)
test('each chat is told its own count', ...)
test('a report that cannot be sent is logged and the handler still finishes', ...)
// boot-sweeps.test.ts
test('the boot sweep returns the expired counts; a failing sweep returns none and the boot continues', ...)
// main-boot-order.test.ts
test('main reports the boot sweep\'s expired screenshots after the bot exists', ...)
// src.indexOf('reportExpired(') > src.indexOf('createBot('); the existing order test still passes
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; in `main.ts` keep `await runBootSweeps(` ahead of the bot, and call `handlers.reportExpired(swept.expiredChoices)` once `bot` is assigned (also when Telegram is disabled, where `send` only logs).
- [ ] **Step 4: Run** — `bun run typecheck && bun test` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test` → PASS.
- [ ] **Step 5: Commit** — `feat: expired screenshot questions are reported and the queue moves on`

### Task 10: Remove un-scoped routing

Nothing sends a screenshot without a run or a strategy any more.

**Files:**
- Modify: `apps/server/src/wire/capture-route.ts`, `apps/server/src/http/routes/captures.ts`, `apps/server/src/wire/capture.ts` (the `choose` case), `scripts/e2e-web-upload.ts`, `scripts/e2e-vr-capture.ts`
- Test: `apps/server/test/capture-route.test.ts`, `capture-route-vr.test.ts`, `capture-route-ib.test.ts`, `capture-route-strategy.test.ts`, `http-captures.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type RouteCaptureRequest = { image: { base64: string; mime: string }; receivedOn?: string; visionTimeoutMs?: number }
    & ({ pinnedRunId: number; strategy?: undefined } | { pinnedRunId: null; strategy: CaptureStrategy })
  // CaptureEvent: no `choose`; `no-run` and `ambiguous` carry a required `strategy`
  ```
- HTTP: a request with neither `runId` nor `strategy` → 400 `invalid-body`.

- [ ] **Step 1: Write the failing tests**

```ts
// http-captures.test.ts
test('400 invalid-body when neither runId nor strategy is sent', ...)   // form([['image', png()]]) -> 400, calls empty
// delete the two tests about a `choose` event; every other upload in the file sends a runId or a strategy
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — delete the un-scoped branch and the `choose` event from the core, its mapping in the HTTP route and its case in `capture.ts`; tighten the request type.
- [ ] **Step 4: Rewrite the un-pinned routing tests as scoped** — in the three `capture-route*.test.ts` files `run(null)` becomes `run(null, 'mr' | 'vr')` with the expectation that follows from the scope; the `choose` cases and the cross-strategy "ambiguous" cases go (Task 1's file covers the scoped rules). Pinned cases are untouched.
- [ ] **Step 5: Update the e2e** — `e2e-web-upload.ts`: `formOf(image, { runId } | { strategy })`, the auto-routed uploads send `strategy: 'mr'`, plus a check that an upload naming neither is `400 invalid-body`. `e2e-vr-capture.ts` (ticker `VRCM`, one MR run and one VR run): `strategy: 'mr'` → an `outcome` on the MR run; `strategy: 'vr'` → a `vr-outcome` on the VR run; update the step's header comment.
- [ ] **Step 6: Run** — `bun run typecheck && bun test`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun scripts/e2e.ts` → clean; `grep -rn "'choose'\|capture-choice-both" apps packages scripts` → nothing.
- [ ] **Step 7: Commit** — `refactor: every screenshot names a run or a strategy; un-scoped routing removed`

### Task 11: Docs and the final pass

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Update `AGENTS.md`**
  - Project overview: Telegram asks for the strategy before reading an un-pinned photo; link the spec.
  - Repo map: `wire/capture-queue.ts` replaces `wire/capture-choice.ts`; web `routes.ts`, `pages/{NotAvailable,VrPending}.tsx`; migrations up to `0021`; `scripts/e2e-photo.ts`; the renamed and new test files.
  - Commands: `0020_capture_choices_trim.sql` carries a hand-written `DELETE`, pinned in `migration-sql.test.ts`; `0021` is plain generate output.
  - Conventions: replace the `capture_choices` line with: one row per photo parked on Telegram (asked, queued or pinned-and-queued); a chat with a parked photo is blocked; any unexpired parked photo holds the next cycle step of every active VR run; every screenshot names a run or a strategy, and a strategy's upload only sees that strategy's active runs.
- [ ] **Step 2: Run everything**

```bash
bun run typecheck
bun test
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun scripts/e2e.ts
```
Expected: all clean, 0 fail, the e2e exits 0.

- [ ] **Step 3: Check file sizes** — `wc -l` on every file this plan created or modified; none over ~300 lines.
- [ ] **Step 4: Commit** — `docs: strategy menus and ask-first screenshots in AGENTS.md`
