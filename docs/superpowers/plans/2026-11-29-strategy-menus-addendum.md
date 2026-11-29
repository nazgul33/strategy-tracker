# Strategy Menus Addendum Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Carry out the four amendments the owner made after the whole-branch review: one configurable time limit for every vision read, a reply to screenshots sent as files, the Dashboard for every address that is not a page, and "group chats are not supported" in the docs.

**Architecture:** The time limit becomes a setting read on every capture by the shared routing core, so the web upload and the bot get it without passing anything. The bot gains one handler for image documents. The web router stops mapping old addresses and settles every non-page address on the Dashboard.

**Tech Stack:** Bun, TypeScript, Hono, grammY, React + Vite, happy-dom tests.

**Spec:** `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`, section "Amendments — 2026-11-29, after the whole-branch review" (A1 to A4). The amendments replace the earlier text where they differ.

## Global Constraints

- Work only in the worktree `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/strategy-menus`, branch `feat/strategy-menus`. Run commands from the worktree root.
- **Database for this branch:** every DB-gated command uses `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus` (it exists). Never run anything against `st_test`.
- **Never touch these containers:** `mariadb_st_prod`, `stratagy_tracker_prod`, `mariadb_st_staging`, `strategy_tracker_staging`.
- No schema change: the limit is one more key in the existing `settings` table.
- No source or test file over ~300 lines. `scripts/e2e.ts` is at 297 lines and must not grow.
- All user-facing copy goes through the catalogs: `packages/telegram/src/i18n.ts` (en and ko, same placeholders) and `apps/web/src/i18n/{en,ko}.json` (same keys, `localeCompare`-sorted, same placeholders, no Hanzi in ko). The plan fixes the English text; write the Korean in the register of the neighbouring entries.
- English only in code, comments and commit messages; no Hanzi or Cyrillic. Korean only in the ko catalogs.
- `fetch` stays injectable. No scratch files outside the worktree, `/tmp` included.
- Commit style: `feat|fix|docs|test|refactor|chore:`.
- After every task: `bun run typecheck && bun test` is clean, 0 fail, with no warnings in the output.

## Review Focus

1. **A stored limit that is not usable** (empty, `abc`, `0`, `3`, `9999`, `12.5`). Expected: the default of 60 seconds is used; the Settings page shows 60; nothing throws. Pinned in Task A.
2. **The limit changed while the server runs.** Expected: the next capture, on the web and on the bot, uses the new value with no restart. Pinned in Task A.
3. **A read that runs out of time on the bot with photos queued behind it.** Expected: the time-out line, and the next queued photo is still asked about. Pinned in Task A.
4. **An image sent as a file while a question is open.** Expected: the blocking reply, not the "send it as a photo" line. Pinned in Task B.
5. **An old or mistyped address followed while the app is open, then Back.** Expected: the Dashboard, `#/dashboard` in the address bar, and Back returns to the page before, with no bounce. Pinned in Task B.

---

### Task A: One time limit for every vision read

**Files:**
- Modify: `apps/server/src/wire/capture-route.ts`, `apps/server/src/wire/deps.ts`, `apps/server/src/wire/capture-bad-extract-message.ts`, `apps/server/src/http/routes/captures.ts`, `apps/server/src/http/routes/settings.ts`, `apps/server/src/main.ts`, `packages/telegram/src/i18n.ts`, `apps/web/src/api.types.ts`, `apps/web/src/api.ts`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/i18n/{en,ko}.json`
- Test: `apps/server/test/capture-route.test.ts`, `apps/server/test/http-captures.test.ts`, `apps/server/test/http-settings.test.ts`, `apps/server/test/main-boot-order.test.ts`, `apps/server/test/capture-bad-extract-message.test.ts`, a queue test under `apps/server/test/wire-capture-queue*.test.ts`, a new `apps/server/test/vision-timeout.test.ts`, `apps/web/src/api.test.ts` (or the file that covers `saveSettings`), a new `apps/web/src/pages/Settings.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // apps/server/src/wire/deps.ts
  export const DEFAULT_VISION_TIMEOUT_SEC = 60
  export const MIN_VISION_TIMEOUT_SEC = 5
  export const MAX_VISION_TIMEOUT_SEC = 240
  /** Whole seconds within the range, or null. Accepts a number or a string of digits. */
  export function parseVisionTimeoutSec(value: unknown): number | null
  /** The limit in milliseconds for a stored setting; the default when it is missing or not usable. */
  export function resolveVisionTimeoutMs(saved: string | undefined): number
  // apps/server/src/wire/capture-route.ts
  CaptureRouteDeps.getVisionTimeoutMs?: () => Promise<number>   // absent: DEFAULT_VISION_TIMEOUT_SEC * 1000
  // RouteCaptureRequest no longer has `visionTimeoutMs`
  ```
- Settings key: `visionTimeoutSec` (a string of digits in the `settings` table).
- `GET /api/settings` adds `visionTimeoutSec: number` (the stored value when usable, else 60). `PUT /api/settings` accepts `visionTimeoutSec` as a number or a string of digits; a value `parseVisionTimeoutSec` refuses answers 400 `{ error: 'invalid visionTimeoutSec' }` and nothing in that request is saved.
- Web: `SettingsDto.visionTimeoutSec: number`; `api.saveSettings` accepts and sends `visionTimeoutSec`.
- Copy:
  - Telegram `capture-vision-timeout`: "Vision took too long to answer — nothing was taken in. Send the screenshot again."
  - Web `settingsVisionTimeout`: "Vision read time limit (seconds)"
  - Web `settingsVisionTimeoutHint`: "5 to 240. Applies to the next screenshot, on the web and on Telegram."
  - Web error text for the 400 (through the page's existing error wording): "Enter a whole number of seconds from 5 to 240."
- `Bun.serve` uses `idleTimeout: 255`.

- [ ] **Step 1: Write the failing server tests**

```ts
// vision-timeout.test.ts
test('parseVisionTimeoutSec takes whole seconds from 5 to 240, as a number or digits', ...)
// 5, 60, 240, '5', '240' -> the number; 4, 241, 0, -1, 12.5, '12.5', '', ' 60', 'abc', null, undefined, true -> null
test('resolveVisionTimeoutMs: a usable setting in ms, else 60000', ...)   // Review Focus 1
// '90' -> 90000; undefined, '', 'abc', '0', '3', '9999', '12.5' -> 60000
// capture-route.test.ts (replace the cases that passed visionTimeoutMs in the request)
test('a read is stopped at the limit the deps give, for a pinned and for a strategy request', ...)
// getVisionTimeoutMs: async () => 20, a fetch that never answers -> [{ type: 'bad-extract', reason: 'http', detail: 'vision timed out', vision: ... }], nothing taken in, the fetch was aborted
test('the limit is asked for on every capture', ...)   // Review Focus 2: first 20 ms then 5000 ms; the second capture is not stopped at 20 ms
test('without getVisionTimeoutMs the default 60 seconds applies', ...)   // assert through a fake timer or by the timer argument, not by waiting
// http-captures.test.ts
test('the route passes no time limit of its own', ...)   // calls[0] has no visionTimeoutMs; CAPTURE_VISION_TIMEOUT_MS is gone
// http-settings.test.ts
test('GET returns visionTimeoutSec 60 by default, the stored value when usable, 60 when the stored value is not', ...)
test('PUT stores a usable visionTimeoutSec given as a number or as digits', ...)
test('PUT answers 400 invalid visionTimeoutSec for 4, 241, 12.5, "abc" and "", and saves nothing from that request', ...)
// capture-bad-extract-message.test.ts
test('a read that timed out is one line, without the setup advice', ...)
// en: 'Vision took too long to answer — nothing was taken in. Send the screenshot again.'
// a wire-capture-queue test
test('a read that times out after an answer: the time-out line, and the next queued photo is asked about', ...)   // Review Focus 3
// main-boot-order.test.ts
test('the HTTP server allows 255 idle seconds, and the capture deps read the time limit from settings on every capture', ...)
// /Bun\.serve\(\{\s*port: env\.port,\s*idleTimeout: 255,/ and src contains 'getVisionTimeoutMs: async () => resolveVisionTimeoutMs((await repos.settingsRepo.getAll()).visionTimeoutSec)'
```

- [ ] **Step 2: Run** — `bun test apps/server/test/vision-timeout.test.ts apps/server/test/capture-route.test.ts apps/server/test/http-captures.test.ts apps/server/test/http-settings.test.ts apps/server/test/capture-bad-extract-message.test.ts apps/server/test/main-boot-order.test.ts` → FAIL.
- [ ] **Step 3: Implement the server side** — the two helpers in `wire/deps.ts`; the routing core reads the limit from its deps on every capture and always applies it; the HTTP route drops its constant; the settings route reads and validates the key; `badExtractMessage` answers the time-out line for `reason: 'http'` with `detail === VISION_TIMEOUT_DETAIL`; `main.ts` wires `getVisionTimeoutMs` into the shared capture deps and sets `idleTimeout: 255` with a comment that says why.
- [ ] **Step 4: Run** the Step 2 command plus `bun test apps/server/test/wire-capture*.test.ts` → PASS.

- [ ] **Step 5: Write the failing web tests**

```ts
// Settings.test.tsx (new; harness as in pages/VrRuns.test.tsx)
it('shows the stored time limit and saves a changed one', ...)
// GET answers visionTimeoutSec 60 -> the field shows '60'; type '90', save -> PUT body has visionTimeoutSec 90 (a number)
it('a refused value shows the range message and keeps what was typed', ...)
// PUT answers 400 { error: 'invalid visionTimeoutSec' } -> 'Enter a whole number of seconds from 5 to 240.'
// the api test that covers saveSettings
test('saveSettings sends visionTimeoutSec when given', ...)
```

- [ ] **Step 6: Run** — FAIL.
- [ ] **Step 7: Implement the web side** — the DTO field, `saveSettings`, a number field on the Settings page (`data-testid="visionTimeoutSec"`, `min` 5, `max` 240, `step` 1) with its hint under it, and the 400's wording.
- [ ] **Step 8: Run** — `bun run typecheck && bun test`, then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun scripts/e2e.ts` → all clean.
- [ ] **Step 9: Commit** — `feat: one configurable time limit for every vision read, on the web and on Telegram`

### Task B: Files, addresses, and the docs

**Files:**
- Modify: `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n.ts`, `apps/web/src/routes.ts`, `apps/web/src/components/hooks.tsx`, `apps/web/src/App.tsx`, `apps/web/src/i18n/{en,ko}.json`, `README.md`, `AGENTS.md`, `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`
- Test: `packages/telegram/test/bot-blocking.test.ts` (or a new `bot-document.test.ts`), `apps/web/src/routes.test.ts`, `apps/web/src/App.test.tsx`, `apps/web/src/AppMenu.test.tsx`, `apps/web/src/AppVr.test.tsx`, `apps/web/src/AppIb.test.tsx`

**Interfaces:**
- Consumes: Task A's setting and copy, for the docs only.
- Produces:
  - Telegram catalog `photo-as-file`: "Send the screenshot as a photo, not as a file."
  - `apps/web/src/routes.ts`: `redirectFor` is deleted. `parseHash` is unchanged in what it accepts and still answers `{ page: 'notFound', hash }` for everything else.
  - `useHashRoute` never returns the not-found route: it replaces the history entry with `#/dashboard` and returns the Dashboard route, on mount and on `hashchange`.
  - `App.tsx` has no not-found page; the catalog entry `routeNotFound` is deleted from both catalogs.

- [ ] **Step 1: Write the failing bot tests**

```ts
test('an image sent as a file is answered with the photo-as-file line; onPhoto is not called', ...)
// a document update with mime_type 'image/png' -> one sendMessage with 'Send the screenshot as a photo, not as a file.'
test('a file that is not an image gets no reply', ...)            // 'application/pdf', and a document with no mime_type
test('blocked: an image file gets no photo-as-file line', ...)    // Review Focus 4: blocked answers true -> no sendMessage from the bot package
test('an image file in a chat that is not allowed reaches nothing', ...)
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — one `message:document` handler, registered after the photo handler and before the catch-all: the allowed-chat gate, then `blocked`, then the reply for an `image/*` document. Run → PASS.

- [ ] **Step 4: Write the failing web tests**

```ts
// routes.test.ts: delete the redirectFor cases; keep every parseHash case
// App.test.tsx (replace the two old-address redirect tests)
it.each(['#/runs/1?tab=notifications&notice=2', '#/pending', '#/sim/7', '#/nope', '#/mr/abc', '#/vr/pending/x'])(
  '%s opens the Dashboard, shows #/dashboard and adds no history entry', ...)
it('an address that is not a page, followed while the app is open, opens the Dashboard without a new history entry', ...)   // Review Focus 5
// from '#/mr/1': set the hash to '#/runs/2', dispatch hashchange -> '#/dashboard', the Dashboard is shown, history.length unchanged by the redirect
it('signed out, an old address goes to the sign-in page', ...)
// AppMenu.test.tsx / AppVr.test.tsx / AppIb.test.tsx: every test that expected "Page not found." now expects the Dashboard with its top item highlighted and no second row
```

- [ ] **Step 5: Run** — FAIL.
- [ ] **Step 6: Implement**; `grep -rn "routeNotFound\|redirectFor\|Page not found" apps/web/src` → nothing. Run `bun run typecheck && bun test` → PASS.
- [ ] **Step 7: Commit** — `feat: files are asked for as photos; any address that is not a page opens the Dashboard`

- [ ] **Step 8: Update the docs**
  - `README.md`: the vision time limit (default 60 seconds, 5 to 240, set on the Settings page, applies without a restart, used by web uploads and the bot; a read that runs out of time says so and asks for the screenshot again); the bot is for a private chat with the owner and group chats are not supported; an image sent as a file is asked for as a photo; any address that is not a page opens the Dashboard (remove the sentence about old addresses redirecting to `#/mr/...`).
  - `AGENTS.md`: the same four facts where the file states them (the project overview's sentence on old addresses, the conventions on screenshots and settings), the `idleTimeout` of 255, and the repo map for any test file this plan added.
  - `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`: remove the items these amendments settled (the missing time limit on the bot's vision read, screenshots sent as files, the old address opened while signed out, group chats, `redirectFor` rewriting too much) and re-number; re-wrap the over-long line in the item about the VR hold message.
- [ ] **Step 9: Run everything**

```bash
bun run typecheck
bun test
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun test
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test_menus bun scripts/e2e.ts
```
Expected: all clean, 0 fail, the e2e exits 0.

- [ ] **Step 10: Commit** — `docs: vision time limit, files, addresses and group chats in README, AGENTS.md and the follow-ups`
