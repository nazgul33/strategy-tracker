# The code cleanups, part B (G14b): followups

Spec: `docs/superpowers/specs/2026-12-11-code-cleanups-design.md`. Plan: `docs/superpowers/plans/2026-12-11-code-cleanups-g14b.md`. Branch `g14b-structural` from `main` c91378d1; commits `1e62a243..` to the record commit. Format and ids as in [G14a's followups](2026-12-11-code-cleanups-g14a-followups.md).
Behaviour changed in these places only, all named: a still-blocked run with its skipped row is counted `waiting`, not `failed`, in the morning line (B2); the `last-close` reference type and `ref-fallback` warning are gone (B1); the take-back stays busy until the reload resolves (K3); the Corrections tab's cash and split dialogs also stay busy until the reload resolves (`done` through the hook); the merge banner's `onChanged` throw after `ib-split-no-pair` now reaches the error line. Nothing else (no message, screen, refusal or stored value) moved.

## Items done: commit and proof

| Item | Commit | What changed | Proof |
| --- | --- | --- | --- |
| B1 remove `last-close` and `ref-fallback` (#225's cleanup bullet) | `1e62a243` | migration `0046_ib_ref_source.sql` narrows `ib_reference_prices.source` to `premarket`; type, engine line, Telegram keys (`ib-ref-last-close`, `ib-warn-ref-fallback`) removed; `loggedRef` still reads a logged `last-close` as a stored price; the simulator's own `last-close` untouched | `migration-sql-ib-ref-source.test.ts`, `db-migration-0046.test.ts` (scratch `st_mig46_*`: the migration is refused with a `last-close` row and applies once it is gone), `ib-log-old-last-close.test.ts` |
| B2 one builder for the plan's input; `waiting` count (#238, 161.21 untouched, 161.23) | `90cb8163`, `13e72366` | `planFor(parts, cycle, morning, site)` and `IbPlanSite` in `apps/server/src/domain/ib/view.ts`, `readDay` in `plan-input.ts`; `IbOutcome` and `Counts` gain `waiting`; the morning line prints it. Seven sites use `planFor`; the simulator keeps its direct `planView`. The first version's import cycle `plan-input.ts` and `view.ts` was broken in the fix round | `ib-plan-input.test.ts`, `ib-day-waiting-count.test.ts`; about 30 test literals gained `waiting: 0` |
| B3 `assumption()` once per read (171.2) | `87a12d56` | a `WeakMap` memo by parts and cycle identity in `assumed.ts`; no in-place change of a parts object found, a would-be write's copy reads its own | `ib-assumption-once.test.ts` (5 engine judgements to 1 per run detail) |
| 171.3 `sliceOf` | `87a12d56` | `assumption(parts, cycle, corrections, booked?)`: one `bookedSliceOf` per read | same file (2 calls to 1) |
| 171.4 / 161.31 dashboard reads | `87a12d56` | `loadDashboard` reads each ticker's closes and recorded splits once and answers the IB parts load from them (`readOnce`) | same file (3 reads to 1) |
| 244-a `GET /pending` | `87a12d56` | `listIbPending` and `listIbPendingDays` take the opened parts | same file (2 loads to 1) |
| 181-a `latestForDate` | `87a12d56` | selects the head columns only (`IbDayLogHead`, no MEDIUMTEXT); callers that read a text reload the row with `withTexts` (a `get` by id) | same file (the selected keys) |
| B4 one confirm step on the web (161.40, K3) | `db82eb11`, `914256b7`, `dd4bdfec` | `useConfirmAction` (`done`, `run`, a ref guard) in `IbSplitBanner`, `IbHoldBanner`, `IbSplitMergeBanner`, `IbCorrectionsPanel`; K3: the take-back stays busy until the reload resolves; docs in the new `web-confirm.md` | `useConfirmAction.test.tsx`, `IbCorrectionsPanel.test.tsx` (a second confirm while reloading posts nothing) |
| Deferred test minors | `8ff3ea85` | titles in `db-price-splits.test.ts` and `price-split-fakes.test.ts`; `forced-minimum` added to the two warning-order tests (`ib-orders.test.ts`, `ib-explain.test.ts`); the read-after-write memo test drives `beginWrite`, `wouldBeFills` and `checkWrite` | itself (all pass on current code) |

## Rulings

- **Memo, not pass-down** (B3): about 15 signatures and `view.ts` (300 lines) would change; the memo is keyed by identity, a would-be copy is never stale.
- **181-a**: the text callers (`ibStatusBlocks`, `ibOrdersBlocks`, `logPlan`, the replaced-provisional check in `resend.ts`, `servedToday`'s `no-funds` check) pay one extra primary-key `get`; they are rare paths. Kept.
- **202-a kept by design**: a day settled by a typed fill keeps its candles because `settledTold` and `withdrawalsLocked` (`apps/server/src/wire/ib-take-profit-notice.ts`) read them; their tests pin "no extra read".
- **`IbSettleUndo` keeps its own state** (four consumers, its `send` catches its own errors); the hook is for the four components that fit.
- **The circular import** between `plan-input.ts` and `view.ts` is fixed (`planFor` lives in `view.ts`).
- **The IB index trim** restored three facts (IB Pending page, settings, fix shares and price): `README.md` 8190 B.
- **`waiting` rule**: only `skippedDay`'s "the run already has its skipped row and is still blocked" counts waiting; a throw, an undelivered resend and an unblocked-after-retry plan stay `failed`.

## K5 findings

- The only writer of `ib_reference_prices` was `reference-price.ts` with `premarket`; no stored plan reaches a Telegram renderer with a `last-close` source.
- Old rows with `ref.source: 'last-close'` (engine 5) stay log-checkable; only the log check's returned now-plan differs (shows `premarket`, no `ref-fallback`).
- MariaDB 11 refuses `MODIFY ... enum('premarket')` while a `last-close` row exists: see the deploy note below (the row is refused and kept).
- No production code changes a parts object or an assumption result in place; the simulator's pushes are on its own state and `partsOf` builds a new object per use.
- All eight plan-input sites were as the brief described.

## Deploy note (owner)

0046 narrows `ib_reference_prices.source` to `enum('premarket')`. No code has written `last-close` since G1 and the owner's query at G3 found none. Before deploying, run `SELECT COUNT(*) FROM ib_reference_prices WHERE source = 'last-close';` — expected **0** — and check `SELECT @@GLOBAL.sql_mode;` includes `STRICT_TRANS_TABLES` (the image default). If the count is not 0, stop: what to do with those rows is the owner's decision, and this change deletes nothing. If 0046 meets such a row anyway, MariaDB refuses it and nothing is changed or recorded. The server logs `[main] fatal:`, exits 1, and the container restarts into the same refusal: no jobs, no bot, no 04:30 orders. Redeploying the previous image runs on the unchanged schema. Deploy outside 04:15–16:00 New York.

## Issue edits to make at merge

Replace `<sha>` with the merge's squash commit. Exact bodies read with `gh issue view`.

**#225** (not closed)
- [x] `The type value \`last-close\`, the engine's \`ref-fallback\` warning and the split recorder's rewrite of a \`last-close\` row are now reachable only through rows written before the deploy (G3, G14).` (B1; the recorder part was G3)
- Left open: the `logPlan` and `loggedRef` bullets (see the minors below). Comment: "G14b (`<sha>`) removed the type and the warning; migration 0046 refuses (and keeps) any `last-close` row, so check `SELECT COUNT(*) … = 0` before deploying."

**#236** (not closed)
- Not ticked: `Tests: a DB-level group case that a \`last-close\` reference row is left unchanged; ...` Comment: "first half moot (0046 refuses such a row; pinned in `db-migration-0046.test.ts`); the amendment-step case stays open."

**#238** (not closed)
- [x] `\`planRun\` and \`skippedDay\` build the day's plan in two near-copies; share one helper.` (B2)
- [x] `Retry passes count a still-waiting run (e.g. \`unsettled\`) as \`failed\` in \`[jobs] ib morning\` lines all day; a separate \`waiting\` count would read better.` (B2)

**#161** (not closed). Tick 23, 31, 40:
- 23 `A run that already has a skipped row for the day is counted as failed on a later pass while its split is pending. Only the count in the log line is affected.`
- 31 `\`dashboard.ts\` reads the recorded splits once per IB run, though it reads closes once per ticker.`
- 40 `The confirm step (busy flag, error line, question dialog) exists nearly word for word in three IB components.`
- Left open: 21 (`The 07:00 pass decides a skipped day under one lock and writes it under another ...`: B2 did not change the lock structure), 41 (#260). Comment: "G14b (`<sha>`): 23, 31, 40 done; 21 untouched."

**#171** (not closed)
- [x] `\`assumption()\` is computed several times per read ...` (171.2; the memo)
- [x] `\`sliceOf\` builds \`bookedSliceOf\` twice when a day has fills (\`domain/ib/slice.ts\`).` (171.3)
- Not ticked: `The dashboard's repository type extends the IB load repos ...` (171.4). Comment: "the closes and recorded splits are read once per ticker now (`<sha>`); the repository type still carries the IB write surface and the holds, settled days and sent rows are still loaded."

**#244** (not closed)
- Not ticked: `\`GET /pending\` loads the parts twice; \`/orders\`' early line can be one cycle later than its row.` Comment: "the parts load is once now (`<sha>`); the `/orders` early line is untouched."

**#181** (not closed)
- [x] `\`ibDayLogRepo.latestForDate\` ... reads the two MEDIUMTEXT columns for every day on every list of waiting rows and every confirm ...` (181-a; `latestForDate` selects no text column; text callers reload with a `get`)

**#202** (not closed)
- Not ticked: `\`loadIbParts\` reads candles also for days settled by a booked fill (no mark); ...` Comment: "kept by design (`<sha>`): the take-profit notices read those candles and their tests pin 'no extra read'."

## Anything a task stopped on

No task stopped. Reviews found two things, both fixed: the plan-blocked doc rows (Task 2) and the import cycle; `IbSettleUndo`'s revert and the doc split (Task 4). Task 5's memo test passed on current code.

## Deferred minors still open

From G14a, not taken: `apps/web/src/pages/RunDetail.tsx` (307 lines); `docs/agentic_dev/strategies/ib/web.md` is 25,598 B (2 B under its cap); the split React test pairs repeat the describe preamble; `packages/core/test/fills.test.ts` (387) and `packages/strategies/test/mean-reversion.test.ts` (336) over 300 lines; the `closes-gave-up` keys' comment in `close-catchup.ts`; the K1, K2, K4 items.
G14b's own:
- `logPlan` (`apps/server/src/wire/ib-orders.ts`'s path) reads the text row only when `replacesSent && !plan.provisional` (`apps/server/src/domain/ib/resend.ts` short-circuit); only the head read is wasted when `replacesSent` is false (#225's `logPlan` bullet stays open).
- `IbExpectedSplitBanner` has a similar confirm pattern; it was not in the four components and was not moved to the hook.
- `view.ts` is exactly 300 lines: the next change there must split it.
- Docs near their caps: `web-entries.md` 25,106 B, `states.md` 25,246 B, `morning.md` 25,145 B, `assumed.md` 25,585 B, `web.md` 25,598 B, `ib/README.md` 8,190 B (cap 8,192).
- `writeSliceOf` still builds `bookedSliceOf(then)` after `assumption(then)` (kept to hold the refusal's check order).
- In the merge banner a throw of `onChanged` after `ib-split-no-pair` now reaches the error line (was an unhandled rejection).
- 161.21 (two locks in the 07:00 pass) and 161.41 (#260) stay open.

## Verification

From the repo root on the record commit:

- `bun test`: 9535 pass, 479 skip, 0 fail (10014 tests, 1088 files); includes `scripts/agentic-docs.test.ts`.
- `bun run typecheck`: clean.
- `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: 9944 pass, 0 fail.
- `TEST_DATABASE_URL=... bun scripts/e2e.ts`: `e2e OK — 1715 assertions passed` (first run; the price-bars flake #258 did not show).
