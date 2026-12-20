# Leftovers cleanup, PR 1 lane D: shared capture limits and reads — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build U6 (#292.1, #107.15, #255.4) and U5's #107.21: the shutdown drain and the morning wait share one longest-limit helper; the screenshot image types, the 8 MiB cap and the time-out marker get one home in `@st/core`; the candle job reads a ticker's newest 30-minute candle once; three capture tests read the setup advice from the catalog.

**Architecture:** Local changes, no new state. `CaptureInflight.maxLimitMs` takes a required `currentMs`; `drainReads` and `waitForReads` call it. A new `packages/core/src/capture-limits.ts`, re-exported from `packages/core/src/index.ts` like `packages/core/src/vision-timeout.ts`, replaces the web, server and bot copies. `serveTicker` reads `newestStart` once. A doc move first gives `docs/agentic_dev/shared/capture-and-bot.md` (25,403 of 25,600 bytes) room (call L-b): its in-flight section joins the existing `docs/agentic_dev/shared/capture-lane.md`, since the index has no room for a new row.

**Tech Stack:** Bun + TypeScript, bun:test with the in-memory fakes, React (constants only).

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 1: U6, U5's #107.21; call L-b), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Branch and worktree:** `chore/leftovers-pr1-d`, in its own worktree from `chore/leftovers-cleanup`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup.md`).
- Commands run from the worktree root `/Users/nazgul33/.local/share/opencode/worktree/c34a7d/leftovers-pr1-d`.
- `apps/server/src/main.ts` and `apps/server/test/main-boot-order.test.ts` stay byte for byte; `limitWithin` and the signature of `drainReads` do not change.
- No user-facing text changes, so no Korean string to report.
- `docs/agentic_dev/shared/README.md` is at 8,172 of 8,192 bytes: no new row, its one edit adds 6 bytes.
- Old names are removed, not re-exported: web `UPLOAD_MIMES`, `MAX_UPLOAD_BYTES`; server `ALLOWED_MIMES`; bot `MAX_PHOTO_BYTES`; the local `VISION_TIMEOUT_DETAIL` definitions.

## Review Focus

1. A read started under a longer limit than today's setting: shutdown waits for it, never past 8 s — Task 2's drain test.
2. `maxLimitMs(current)` never answers below `current` (a read with no limit yet, nothing in flight) — Task 2's `maxLimitMs(20_000)` test and the kept drain cases.
3. The morning wait keeps its numbers (250,000 and 70,000 ms) — Task 2 runs `apps/server/test/vr-day-wait.test.ts` unchanged.
4. 8,388,608 bytes passes, one more is refused, `image/heic` and `''` are refused, web and server alike; `accept` stays `image/jpeg,image/png,image/webp,image/gif` — Task 3's core pin and the kept upload tests.
5. The stale and late-entry steps see the same newest candle — Task 4's read count and the kept "no stored 30-minute candle" case.

---

### Task 1: Move the reads-in-flight section to `capture-lane.md` (pure doc move)

**Files:**
- Modify: `docs/agentic_dev/shared/capture-and-bot.md`, `docs/agentic_dev/shared/capture-lane.md`, `docs/agentic_dev/shared/capture-routing.md`, `docs/agentic_dev/shared/README.md`

**Interfaces:** none. The heading `## The morning VR step waits for reads in flight` keeps its text, so its anchor stays `#the-morning-vr-step-waits-for-reads-in-flight`.

- [ ] **Step 1:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 2: Move.** Cut that section (heading, paragraph, `- Code:`, `- Tests:`) from `capture-and-bot.md` and paste it unchanged into `capture-lane.md` just before `## Known limits`. Then:
  - `capture-and-bot.md`: `Main code:` drops `` `apps/server/src/wire/capture-inflight.ts`, ``; in `Read with:`, `[capture-lane.md](capture-lane.md)` gains ` (the reader lane, the reads in flight, the shutdown drain)`.
  - `capture-lane.md`: `Scope:` ends `..., and the count of the reads in flight that the morning VR step and the shutdown wait for.`; in `Read with:`, `[the morning wait](capture-and-bot.md#the-morning-vr-step-waits-for-reads-in-flight)` becomes `[the VR step's wait](../strategies/vr/capture.md#the-morning-step-waits-for-reads-in-flight)`; `Main code:` gains `` , `apps/server/src/wire/capture-inflight.ts` ``; in "What the lane exposes" the same `capture-and-bot.md#...` link becomes `#the-morning-vr-step-waits-for-reads-in-flight`.
  - `capture-routing.md`: `[the wait](capture-and-bot.md#the-morning-vr-step-waits-for-reads-in-flight)` points to `capture-lane.md#the-morning-vr-step-waits-for-reads-in-flight`.
  - `README.md`: the `capture-lane.md` row's Covers cell becomes ``The per-chat reader lane: reads off the Telegram loop, claim then queue, typing, `laneIds`, `settled`, reads in flight``.
- [ ] **Step 3: Check.** `grep -rn "capture-and-bot.md#the-morning-vr-step" docs AGENTS.md` → no output. `wc -c` of the three shared files → about 23,800 (`capture-and-bot.md`), about 8,650 (`capture-lane.md`), at most 8,192 (`README.md`). `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 4: Commit.**
```bash
git add docs/agentic_dev/shared/capture-and-bot.md docs/agentic_dev/shared/capture-lane.md docs/agentic_dev/shared/capture-routing.md docs/agentic_dev/shared/README.md
git commit -m "docs: move the reads in flight section to capture-lane.md"
```

### Task 2: The drain and the wait use the longest limit (#292.1)

**Files:**
- Modify: `apps/server/src/wire/capture-inflight.ts` (`CaptureInflight`, `makeCaptureInflight`, `drainReads`), `apps/server/src/pipeline/vr-day-wait.ts` (`waitForReads`)
- Test: `apps/server/test/capture-inflight.test.ts`; `apps/server/test/wire-capture-queue-vision.test.ts` (call sites only)
- Docs: `docs/agentic_dev/shared/capture-lane.md`, `docs/agentic_dev/strategies/vr/capture.md`

**Interfaces:**
- Produces: `CaptureInflight.maxLimitMs(currentMs: number): number`, required (a parameter, not a second helper, so no caller forgets the current limit).
- Unchanged: `drainReads(inflight: CaptureInflight, visionLimitMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean>`, `limitWithin`, `SHUTDOWN_WAIT_CAP_MS = 8000`, `waitForReads(deps, runs, today)`.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/capture-inflight.test.ts`. In `describe('the longest limit among the reads in flight')`:
```ts
  test('maxLimitMs(current) answers the longer of the current limit and the limits the reads started with', () => {
    const inflight = makeCaptureInflight()
    expect(inflight.maxLimitMs(20_000)).toBe(20_000)
    inflight.begin()
    expect(inflight.maxLimitMs(20_000)).toBe(20_000)
    const a = inflight.begin(30_000)
    expect(inflight.maxLimitMs(20_000)).toBe(30_000)
    expect(inflight.maxLimitMs(45_000)).toBe(45_000)
    a()
    expect(inflight.maxLimitMs(20_000)).toBe(20_000)
  })
```
In `describe('drainReads (shutdown)')`:
```ts
  test('a read that started under a longer limit than the current one is waited for, up to the 8 s cap', async () => {
    const inflight = makeCaptureInflight()
    const end = inflight.begin(6000)
    const releasing = clock((elapsed) => { if (elapsed === 5000) end() })
    expect(await drainReads(inflight, 3000, releasing.sleep)).toBe(true)
    expect(releasing.slept).toEqual([1000, 1000, 1000, 1000, 1000])

    inflight.begin(6000)
    const stuck = clock()
    expect(await drainReads(inflight, 3000, stuck.sleep)).toBe(false)
    expect(stuck.elapsed()).toBe(6000)

    inflight.begin(90_000)
    const capped = clock()
    expect(await drainReads(inflight, 3000, capped.sleep)).toBe(false)
    expect(capped.elapsed()).toBe(SHUTDOWN_WAIT_CAP_MS)
  })
```
- [ ] **Step 2: Run** `bun test apps/server/test/capture-inflight.test.ts` → both new tests FAIL: `maxLimitMs` ignores the argument (0 for `maxLimitMs(20_000)`), and the drain stops after 3,000 ms with the read in flight.
- [ ] **Step 3: Implement.**
  - `apps/server/src/wire/capture-inflight.ts`: the interface member becomes `maxLimitMs(currentMs: number): number` with the doc ``/** The longest of `currentMs` (the current vision time limit, which a read not yet routed will start with) and the limits the reads in flight started with. */``; the body `maxLimitMs: (currentMs) => Math.max(currentMs, ...[...reads].map((r) => r.limitMs ?? 0)),`. `drainReads` returns `inflight.waitIdle(Math.min(inflight.maxLimitMs(visionLimitMs), SHUTDOWN_WAIT_CAP_MS), sleep)`; its doc: "Shutdown: waits for the reads in flight, at most the longest of the vision time limit and the limits they started with, never more than 8 s; true when none is left."
  - `apps/server/src/pipeline/vr-day-wait.ts`: `const capMs = inflight.maxLimitMs(limitMs) + WAIT_EXTRA_MS`.
  - Each existing `maxLimitMs()` call becomes `maxLimitMs(0)`, expected values unchanged: the ten in "the longest limit among the reads in flight" (`capture-inflight.test.ts`) and the two in "the limit a read in flight started with" (`wire-capture-queue-vision.test.ts`).
- [ ] **Step 4: Run** `bun test apps/server/test/capture-inflight.test.ts apps/server/test/vr-day-wait.test.ts apps/server/test/wire-capture-queue-vision.test.ts apps/server/test/main-boot-order.test.ts` → PASS. `git diff --stat apps/server/src/main.ts apps/server/test/main-boot-order.test.ts` → no output. `bun run typecheck` → exit 0.
- [ ] **Step 5: Docs.**
  - `docs/agentic_dev/shared/capture-lane.md`, the moved section: `` `maxLimitMs()` the longest limit among the reads in flight (0 when none has one) `` becomes `` `maxLimitMs(currentMs)` the longest of `currentMs` (the current vision time limit, which a read not yet routed will start with) and the limits the reads in flight started with ``; `` which is `waitIdle(min(vision time limit, 8 s))` (`SHUTDOWN_WAIT_CAP_MS`) `` becomes `` which is `waitIdle(min(maxLimitMs(vision time limit), 8 s))` (`SHUTDOWN_WAIT_CAP_MS`), so a read that started under a longer limit than today's setting is waited for up to the cap ``. `- Code:` gains `maxLimitMs` in the `capture-inflight.ts` list and `` `apps/server/src/pipeline/vr-day-wait.ts` (`waitForReads`) ``; `- Tests:` gains `apps/server/test/vr-day-wait.test.ts`.
  - `docs/agentic_dev/strategies/vr/capture.md`, "The morning step waits for reads in flight": `` `waitIdle(max(visionTimeoutMs, inflight.maxLimitMs()) + 10 000, deps.sleep)` `` becomes `` `waitIdle(inflight.maxLimitMs(visionTimeoutMs) + 10 000, deps.sleep)` ``.
  - `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/wire/capture-inflight.ts apps/server/src/pipeline/vr-day-wait.ts apps/server/test/capture-inflight.test.ts apps/server/test/wire-capture-queue-vision.test.ts docs/agentic_dev/shared/capture-lane.md docs/agentic_dev/strategies/vr/capture.md
git commit -m "fix: the shutdown drain waits for the longest limit a read in flight started with"
```

### Task 3: One home for the image types, the size cap and the time-out marker (#107.15)

**Files:**
- Create: `packages/core/src/capture-limits.ts`, `packages/core/test/capture-limits.test.ts`
- Modify: `packages/core/src/index.ts`; `apps/server/src/domain/capture-image.ts`, `apps/server/src/http/routes/captures.ts`, `apps/server/src/wire/capture-route-record.ts`, `apps/server/src/wire/capture-route-extract.ts`, `apps/server/src/wire/capture-route.ts`, `apps/server/src/wire/capture-bad-extract-message.ts`; `packages/telegram/src/bot.ts`; `apps/web/src/uploadpick.ts`, `apps/web/src/uploadlines.ts`, `apps/web/src/components/forms/UploadPicker.tsx`
- Test (imports only): `apps/server/test/http-captures.test.ts`, `apps/server/test/capture-image.test.ts`, `apps/server/test/capture-bad-extract-message.test.ts`, `apps/web/src/uploadpick.test.ts`, `apps/web/src/components/forms/UploadDialog.test.tsx`
- Docs: `docs/agentic_dev/shared/capture-upload.md`, `docs/agentic_dev/shared/capture-routing.md`, `docs/agentic_dev/shared/capture-and-bot.md`

**Interfaces:**
- Produces (from `@st/core`): `CAPTURE_MIMES: readonly ['image/jpeg', 'image/png', 'image/webp', 'image/gif']`, `isCaptureMime(mime: string): boolean`, `MAX_IMAGE_BYTES` (8,388,608), `VISION_TIMEOUT_DETAIL` (`'vision timed out'`).
- Removed: the names in Global Constraints, the `MAX_IMAGE_BYTES` export of `capture-image.ts` and the `capture-route.ts` re-export (bot `MAX_PHOTO_BYTES` is the same fact: its comment says it mirrors the server cap).
- Left alone: `PROBE_TIMEOUT_DETAIL` (`packages/ingest/src/probe.ts`: display text beside `reason: 'timeout'`, matched by nobody; `@st/ingest` has no `@st/core` dependency) and the decoder map in `apps/server/src/domain/mask-pixels.ts`.

- [ ] **Step 1: Write the failing test** `packages/core/test/capture-limits.test.ts`:
```ts
import { describe, expect, test } from 'bun:test'
import * as core from '@st/core'
import { CAPTURE_MIMES, MAX_IMAGE_BYTES, VISION_TIMEOUT_DETAIL, isCaptureMime } from '../src/capture-limits'

describe('capture limits', () => {
  test('the four image types, the 8 MiB cap and the time-out marker', () => {
    expect([...CAPTURE_MIMES]).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
    expect(MAX_IMAGE_BYTES).toBe(8_388_608)
    expect(VISION_TIMEOUT_DETAIL).toBe('vision timed out')
  })

  test('isCaptureMime takes exactly the four', () => {
    for (const mime of CAPTURE_MIMES) expect(isCaptureMime(mime)).toBe(true)
    for (const mime of ['', 'image/heic', 'application/pdf', 'IMAGE/PNG', 'image/jpg']) expect(isCaptureMime(mime)).toBe(false)
  })

  test('the package root exports them', () => {
    expect(core.MAX_IMAGE_BYTES).toBe(8_388_608)
    expect(core.VISION_TIMEOUT_DETAIL).toBe('vision timed out')
    expect(core.isCaptureMime('image/gif')).toBe(true)
    expect([...core.CAPTURE_MIMES]).toEqual([...CAPTURE_MIMES])
  })
})
```
- [ ] **Step 2: Run** `bun test packages/core/test/capture-limits.test.ts` → FAIL: `../src/capture-limits` does not exist.
- [ ] **Step 3: Implement** `packages/core/src/capture-limits.ts` (style of `vision-timeout.ts`) and append `export * from './capture-limits'` to `packages/core/src/index.ts`:
```ts
/** The screenshot image types the server takes in and the web upload offers (exact, lower case). */
export const CAPTURE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

export function isCaptureMime(mime: string): boolean {
  return (CAPTURE_MIMES as readonly string[]).includes(mime);
}

/** The largest screenshot in bytes (8 MiB): the web upload and its route, a stored image, a Telegram photo download. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** The `bad-extract` detail of a read that ran past the vision time limit: the server records it as `timeout`, the web and Telegram word it. */
export const VISION_TIMEOUT_DETAIL = 'vision timed out';
```
- [ ] **Step 4: Run** `bun test packages/core/test/capture-limits.test.ts` → PASS.
- [ ] **Step 5: Switch the users** to `'@st/core'`:
  - `apps/server/src/domain/capture-image.ts`: no exports of its own; `import { isCaptureMime, MAX_IMAGE_BYTES } from '@st/core'`; `const mime = isCaptureMime(image.mime) ? image.mime : DEFAULT_MIME` (the comment over `DEFAULT_MIME` now says a type outside `CAPTURE_MIMES` is stored as the default).
  - `apps/server/src/http/routes/captures.ts`: same import; `if (!isCaptureMime(file.type)) return c.json({ error: 'unsupported-image' }, 415)`.
  - `apps/server/src/wire/capture-route-record.ts`, `capture-route-extract.ts`, `capture-bad-extract-message.ts`: `import { VISION_TIMEOUT_DETAIL } from '@st/core'` (the record file's constant and comment go). `apps/server/src/wire/capture-route.ts`: drop it from the `./capture-route-record` import and delete `export { VISION_TIMEOUT_DETAIL };`.
  - `packages/telegram/src/bot.ts`: delete `MAX_PHOTO_BYTES` and its comment; its three uses read `MAX_IMAGE_BYTES` from `'@st/core'`.
  - `apps/web/src/uploadpick.ts`: delete both constants and the "Mirrors" comment; `pickRefusal` uses `isCaptureMime(file.type)` and `MAX_IMAGE_BYTES`. `apps/web/src/components/forms/UploadPicker.tsx`: `accept={CAPTURE_MIMES.join(',')}` (`fileSizeText` still from `../../uploadpick`). `apps/web/src/uploadlines.ts`: the local constant goes; `VISION_TIMEOUT_DETAIL` from `'@st/core'`.
  - Tests, imports only: `MAX_IMAGE_BYTES` from `'@st/core'` in `http-captures.test.ts` and `capture-image.test.ts`; `VISION_TIMEOUT_DETAIL` from `'@st/core'` in `capture-bad-extract-message.test.ts`; `CAPTURE_MIMES` and `MAX_IMAGE_BYTES` in place of `UPLOAD_MIMES` and `MAX_UPLOAD_BYTES` in `uploadpick.test.ts` and `UploadDialog.test.tsx`.
- [ ] **Step 6: Run** `bun test packages/core apps/server/test/http-captures apps/server/test/capture-image apps/server/test/capture-bad-extract-message apps/server/test/capture-route packages/telegram/test/bot apps/web/src/uploadpick apps/web/src/uploadlines apps/web/src/components/forms/UploadDialog` → PASS. `grep -rnE "UPLOAD_MIMES|MAX_UPLOAD_BYTES|ALLOWED_MIMES|MAX_PHOTO_BYTES" apps packages scripts` → no output. `grep -rn "= 'vision timed out'" apps packages` → only `packages/core/src/capture-limits.ts` and `packages/ingest/src/probe.ts`. `bun run typecheck` → exit 0 (covers `apps/web`).
- [ ] **Step 7: Docs.**
  - `docs/agentic_dev/shared/capture-upload.md`, `POST /api/captures`: append ``The image types, the 8 MB cap (8,388,608 bytes) and the time-out detail `vision timed out` are constants of `packages/core/src/capture-limits.ts`, shared by this route, the stored image (`storeCaptureImage`), the Telegram photo download and the upload popup.``; in `- Code:`, `` `apps/server/src/domain/capture-image.ts` (`ALLOWED_MIMES`, `MAX_IMAGE_BYTES`) `` becomes `` `packages/core/src/capture-limits.ts` (`CAPTURE_MIMES`, `isCaptureMime`, `MAX_IMAGE_BYTES`, `VISION_TIMEOUT_DETAIL`) ``; `- Tests:` gains `packages/core/test/capture-limits.test.ts`. In "The upload popup", ``mirroring the server`` becomes ``with the server's constants``.
  - `docs/agentic_dev/shared/capture-routing.md`, "The vision read and its time limit", `- Code:`: `` (`VISION_TIMEOUT_DETAIL`, `CaptureRouteDeps`) `` becomes `` (`CaptureRouteDeps`), `packages/core/src/capture-limits.ts` (`VISION_TIMEOUT_DETAIL`) ``.
  - `docs/agentic_dev/shared/capture-and-bot.md`, "An un-pinned photo is parked unread and asked about": `MAX_PHOTO_BYTES` becomes `MAX_IMAGE_BYTES` in the text; `- Code:` drops it from the `bot.ts` list and gains `` `packages/core/src/capture-limits.ts` (`MAX_IMAGE_BYTES`) ``.
  - `docs/agentic_dev/shared/vision-records.md` and `docs/agentic_dev/strategies/vr/capture.md` keep their entries: the named files still use the names.
  - `grep -rnE "UPLOAD_MIMES|MAX_UPLOAD_BYTES|ALLOWED_MIMES|MAX_PHOTO_BYTES" docs/agentic_dev` → no output; `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 8: Commit.**
```bash
git add packages/core/src/capture-limits.ts packages/core/test/capture-limits.test.ts packages/core/src/index.ts apps/server/src/domain/capture-image.ts apps/server/src/http/routes/captures.ts apps/server/src/wire/capture-route-record.ts apps/server/src/wire/capture-route-extract.ts apps/server/src/wire/capture-route.ts apps/server/src/wire/capture-bad-extract-message.ts packages/telegram/src/bot.ts apps/web/src/uploadpick.ts apps/web/src/uploadlines.ts apps/web/src/components/forms/UploadPicker.tsx apps/server/test/http-captures.test.ts apps/server/test/capture-image.test.ts apps/server/test/capture-bad-extract-message.test.ts apps/web/src/uploadpick.test.ts apps/web/src/components/forms/UploadDialog.test.tsx docs/agentic_dev/shared/capture-upload.md docs/agentic_dev/shared/capture-routing.md docs/agentic_dev/shared/capture-and-bot.md
git commit -m "refactor: one home for the capture image types, size cap and time-out marker"
```

### Task 4: The candle job reads the newest 30-minute candle once (#255.4)

**Files:**
- Modify: `apps/server/src/pipeline/price-bars.ts` (`serveTicker`)
- Test: `apps/server/test/price-bars-job-late-entry.test.ts`
- Docs: `docs/agentic_dev/shared/candles-backfill.md`

**Interfaces:** none new; `serveTicker(ticker, source, run)` keeps its signature.

- [ ] **Step 1: Write the failing test** in `describe('runPriceBars, a split the calendar listed late')` (add `DAY` to the `./price-bars-job-fixture` import). `marked([])` seeds AAA marked with a fresh candle and a `calendarFactors` that answers none; the 6-day mark makes the stale step read:
```ts
  test('a stale mark with a fresh candle and the late-entry step read the newest 30-minute candle once', async () => {
    const t = await marked([])
    t.bars.tickerRows.get('AAA')!.backfilled30mAt = NINE_03.getTime() - 6 * DAY
    const newest = t.bars.priceBarRepo.newestStart
    const reads: string[] = []
    t.bars.priceBarRepo.newestStart = async (ticker, size) => { reads.push(`${ticker} ${size}`); return newest(ticker, size) }
    await t.run()
    expect(reads).toEqual(['AAA 30m'])
    expect(t.forTicker('AAA')).toEqual(['30m 5d'])
    expect(await t.markOf('AAA')).toBe(NINE_03.getTime() - 6 * DAY)
  })
```
- [ ] **Step 2: Run** `bun test apps/server/test/price-bars-job-late-entry.test.ts` → FAIL: `reads` is `['AAA 30m', 'AAA 30m']`.
- [ ] **Step 3: Implement** in `serveTicker`, after `let backfilled30m = ...`: `const newest = backfilled30m && state?.backfilled30mAt != null ? await repo.newestStart(ticker, '30m') : null` (comment: one read serves the stale step and the late-entry step); the stale step drops its own read and tests this `newest`; the late-entry condition's `(await repo.newestStart(ticker, '30m')) !== null` becomes `newest !== null`. Production always wires `calendarFactors` (`makePriceBarsDeps`), so a marked ticker was already read on every run; only fixtures without it gain that one read.
- [ ] **Step 4: Run** `bun test apps/server/test/price-bars-job apps/server/test/price-bars-calendar-factor apps/server/test/wire-price-bars` → PASS. `bun run typecheck` → exit 0.
- [ ] **Step 5: Docs.** `docs/agentic_dev/shared/candles-backfill.md`, "A stale mark is cleared before the fetch": append `The newest 30-minute candle is read once per ticker and run, when the ticker is marked and its mark time is known, and [the late-entry step](#a-split-listed-late-gets-one-60d) uses the same read.`; `- Tests:` gains `apps/server/test/price-bars-job-late-entry.test.ts`. `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/pipeline/price-bars.ts apps/server/test/price-bars-job-late-entry.test.ts docs/agentic_dev/shared/candles-backfill.md
git commit -m "refactor: the candle job reads a ticker's newest 30-minute candle once"
```

### Task 5: The capture tests read the setup advice from the catalog (#107.21)

**Files:**
- Test: `apps/server/test/capture-bad-extract-message.test.ts`, `apps/server/test/wire-capture-routing.test.ts`, `apps/server/test/capture-replies.test.ts`

**Interfaces:**
- Consumes: `t(code: string, lang: Lang, params?)` from `'@st/telegram/i18n'` (already imported by the first two files) and the key `capture-vision-setup-advice` (`packages/telegram/src/i18n-capture.ts`, read only).

- [ ] **Step 1:** `bun test apps/server/test/capture-bad-extract-message.test.ts apps/server/test/wire-capture-routing.test.ts apps/server/test/capture-replies.test.ts` → PASS.
- [ ] **Step 2: Change.** In all three, `const ADVICE_EN = t('capture-vision-setup-advice', 'en')`; in `capture-bad-extract-message.test.ts` also `const ADVICE_KO = t('capture-vision-setup-advice', 'ko')`; `capture-replies.test.ts` gains `import { t } from '@st/telegram/i18n'`. `t` answers the key itself for a missing key, so add to `capture-bad-extract-message.test.ts`:
```ts
  test('the setup advice is a catalog line in both languages', () => {
    expect(ADVICE_EN).not.toBe('capture-vision-setup-advice')
    expect(ADVICE_KO).not.toBe(ADVICE_EN)
  })
```
- [ ] **Step 3:** the three files again → PASS. `grep -rn "This is a vision setup problem" apps/server/test` → no output. `bun run typecheck` → exit 0.
- [ ] **Step 4: Commit** (no topic file names these constants).
```bash
git add apps/server/test/capture-bad-extract-message.test.ts apps/server/test/wire-capture-routing.test.ts apps/server/test/capture-replies.test.ts
git commit -m "test: the capture tests read the setup advice from the catalog"
```

### Task 6: Lane checks

- [ ] **Step 1:** `bun test` → 0 fail (the DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** from the worktree root, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → ends `e2e OK — <n> assertions passed` (the candle job changed; one rerun allowed for the known flake #258, recorded).
- [ ] **Step 6:** `git log --oneline chore/leftovers-cleanup..HEAD` → the five commits. Report: the commits, the check results, no Korean string, and that `capture-and-bot.md` and `capture-lane.md` were restructured here (another lane's edit there merges by section).
