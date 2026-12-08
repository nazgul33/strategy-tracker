# Cycle boundaries and #223's G5 leftovers (G8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A cycle-end Confirm books exactly what its warning showed (a token); a typed sell-out that needs still-assumed buys asks once and books them with it; every IB read opens the cycle a write would open; a stored write never answers 500 for the next cycle; the fraction's cash and the cost written off belong to the cycle the last shares ended; a log row belongs to the cycle it was written for; an owner's split is dated no earlier than the first fill; the Undo predicts its refusals; the early-loss check covers the single confirm and "Edit and book"; #223's minors m1 to m9.

**Architecture:** `cycle-end.ts` gains `endToken`, `acceptsEnd`, `cycleEndsError`, `ends.leaves`, `settleFirstEnd` and `guardWrite` (the one-step end of the fill paths); `readAccept` reads `acceptCycleEnd` only as a 12-hex string, Telegram's Confirm data and the web's `withAccept` carry the 409's token. Reads go through `withRunLock` + `ensureCycle` (or the pure `nextCycleAt` view where a lock is held). `endWrite` logs instead of throwing. `bookedSliceOf`/`endBooks`/`cycleOfCorrection` give a `split`/`manual` correction dated an end morning M to the ended cycle while it held shares before M, and `refuseEndMorning` refuses a new one. `listLight` projects `cycleSeq` and `cycleOfLog` reads it. `enterIbSplit` refuses a date before `earliestSplitDay`.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, grammY, React (web), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` (head 7e0ccb7; the owner's decisions D1 to D5 and the controller's calls are binding; this plan never reopens them).

## How the blast radius was measured

Baseline on this branch (`main` d58d2b2 plus the spec; measured first in a throw-away worktree): `bun run typecheck` clean; `bun test` **8426 pass / 426 skip / 0 fail** (8852 tests, 880 files); DB suite **8798 pass / 0 fail**; smoke **`e2e OK — 1500 assertions passed`**; demo seed **195 checks passed** (`bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_g8 --at 2026-11-30T10:00:00-05:00`; `st_demo_ib_g8` checked absent first and dropped after).

A throw-away prototype (`git worktree add -b ib-g8-proto /tmp/opencode/ib-g8-proto` from 7e0ccb7; its diff kept outside the repo at `/tmp/opencode/g8-proto.diff`; removed with `git worktree remove --force`, branch deleted, nothing committed) applied the rule changes of decisions 1, 2, 3, 4 (server), 5, 6, 7, 9, 10 and 11 minimally, with the Telegram token and lines and the web token, with the existing tests untouched (only the web fixture `apps/web/src/testing/ibCycleEnd.ts` gained `token` and `leaves` so that the web compiles). Every failing test file was run again with a soft `expect` (a shim that logs a failed matcher and goes on) twice: with the strict token, and with a lenient variant that still accepted a bare `true` over HTTP and a tokenless Telegram Confirm, so that the token's cascades and the other causes are counted apart. No migration was needed. m1 to m9 and the order-day take-profit warning were not prototyped (refactors and an optional new prop; any assertion they change is a stop-and-ask).

| Run | Result under the prototype |
| --- | --- |
| typecheck | 36 errors, all in test files and one web fixture (mechanical; listed per task) |
| `bun test` | 8286 pass / 140 fail (46 files); **355 failing assertions** with the soft `expect` (plus 21 tests that throw after a refused accepted write), of which 265 are cascades of a bare `true` or a tokenless Confirm |
| DB suite | 8656 pass / 142 fail: the same as `bun test` plus `apps/server/test/db-ib-log-light.test.ts` (the shared cases of `apps/server/test/ib-log-light-cases.ts`, 2) |
| smoke | with the token echoed and the 409 bodies compared with `token` and `leaves`: **`e2e OK`, no other smoke assertion changed** |
| demo seed (`st_demo_ib_g8proto`, dropped after) | **195 checks passed**, no change |

The failing assertions by cause (line numbers are those of `main`; each is listed again in its task with old → new and intent):

| Cause (task) | Assertions |
| --- | --- |
| A bare `true` over HTTP no longer accepts (Task 1) | 265 cascades counted (256 distinct lines): 242 lines in 28 HTTP test files (`ib-booking-cycles` 27, `http-ib-cycle-end` 32, `ib-cycle-lock` 22, `ib-booking-cycle-end` 21, `http-ib-settle-resend` 19, `http-ib-settle-cycle-end` 17, `http-ib-split-cycle-end` 11, `http-ib-owner-split-ends` 10, `http-ib-corrections-hold-cover` 9, and 19 more files with 1 to 7), fixed at their call sites (the listed `acceptCycleEnd` lines) in Task 1; 14 lines in the two Telegram files, fixed in Task 2 |
| The 409 body and `cycleEnds` gain `token` and `leaves`; `ends` gains `leaves` (Task 1) | 20: `http-ib-cycle-end` :43 :104 :105 :133 :144 :165 :188 :242; `ib-booking-cycle-end` :99; `ib-booking-cycles` :53; `ib-cycle-end` :137; `ib-pending-confirm-ends` :102; `http-ib-owner-split-ends` :19 :60; `http-ib-owner-split-replace` :97; `http-ib-split-merge` :78; `http-ib-settle-cycle-end` :49; `http-ib-settle-ends` :26 :76; `http-ib-corrections-manual-cash` :48 |
| Telegram Confirm data carries the token (Task 2) | 4 plus the press cascades: `wire-ib-actions-ends` :31 :80 (keyboard), :36–:45 and :85–:91 (presses); `wire-ib-actions-fills-orders` :74 :111 (`sellOutWarning`), :77–:84 and :114–:115 (presses) |
| The web sends the token (Task 3) | 54 in 12 web files: `api.ib.accept.test.ts` 12, `useCycleEndAccept.test.tsx` 10, `IbBannersCycleEnd.test.tsx` 9 (one assertion in a loop), `IbFillDialogCycleEnd.test.tsx` 8, `IbPendingRowsCycleEnd.test.tsx` 4, `api.ib.test.ts` 2, `IbAssumedDialogCycleEnd.test.tsx` 2, `IbFillDialogEarlyLoss.test.tsx` 2, `cycleEndText.test.ts` 1, `IbPendingPanelCycleEnd.test.tsx` 1, `IbSplitDialogReplace.test.tsx` 1, `IbSplitMergeBanner.test.tsx` 1 |
| Every read opens the cycle (Task 4) | none |
| `endWrite`'s log line (Task 5) | 2: `http-ib-settle-late-failure` :44 :61 |
| The one-step end (Task 6) | none |
| The ended cycle owns the end-morning correction (Task 7) | 1: `http-ib-corrections-manual-cash` :56–:58 |
| The owner's split bound (Task 8) | 2: `http-ib-owner-split` :101 :102 |
| The Undo's `blockedBy` (Task 9) | 1: `http-ib-settle-undo` :163; mechanical (typecheck) `ib-settle-undo.test.ts` :70 :105 :109 |
| Early loss on the confirm and "Edit and book" (Task 10) | none |
| `listLight` projects `cycleSeq` (Task 11) | 2 (+2 DB): `apps/server/test/ib-log-light-cases.ts` :20 :39 |
| The same-day and leaves lines (Task 12) | 4: `packages/telegram/test/ib-cycle-end.test.ts` :14 :21 :31; `wire-ib-actions-ends` :81 |
| Catalog order | `apps/web/src/catalog.test.ts` fails when a web key is added out of `localeCompare` order: insert each new key in order (not a changed assertion) |

No Korean twin failed except `packages/telegram/test/ib-cycle-end.test.ts` :21 (listed). No call-count assertion failed.

## Where the spec cannot be built as written, and how this plan resolves it

1. **m3** ("the duplicate replacement test in `apps/server/test/http-ib-split-cycle-end.test.ts` goes"): that file holds no replacement test at d58d2b2 nor at G5's 3e05891 (four take-back tests only); the two tests that refuse replacing an answer an ended cycle stands on (`http-ib-owner-split-replace.test.ts` :50 and `http-ib-split-merge.test.ts` :167) reach it by different paths. **Resolution:** no test is removed; the followups record m3 as already gone.
2. **`refuseEndMorning` "run right after `landing`"**: in `addIbCorrection` it would turn a repeated split answer on M (`ib-split-answered`, pinned by `wire-ib-actions-ends.test.ts` "a second Confirm finds the split answered already" :91) into `ib-end-morning-closed`; in `enterIbSplit` it would turn a `replaceAnswer` of the answer the end rests on (`ib-cycle-closed`, pinned by `http-ib-split-merge.test.ts` :184) into it too. **Resolution:** the guard runs in `addIbCorrection` after the `ib-no-recorded-split` and `ib-split-answered` checks, and in `enterIbSplit` after `IbAnswerExistsError` and `replaceableAnswer`; still before anything is checked against the books or written.
3. **`settleFirstEnd(now, then, cycle, day, target, horizon, saleDay)`** with the waiting rows passed by the caller: **Resolution:** a last parameter `waitingDays: readonly ISODate[]`; the callers read `ibPendingRepo.listForRun(run.id, 'pending')` under the lock only when `checkWrite` threw `ib-settle-first` (no extra read on every write).
4. **"The `IbReadDeps` repos of the four paths gain `ibPendingRepo`"**: **Resolution:** a new `IbBookDeps` (`IbReadDeps` with `Pick<IbRepos, 'ibPendingRepo'>`) for `bookIbFillLocked`, `bookIbFillsLocked`, `addIbFill`, `editIbFill` and `settleByHand`; measured: every caller already passes repos that have it (typecheck clean).
5. **`true` "kept for in-process callers in tests only"** and "Confirm all": **Resolution:** an in-process `true` accepts any end, and in `confirmAllIbPending` a `true` with no `acceptCycleEndOn` accepts the first end (today's in-process behaviour), so `ib-cycles.test.ts`, `ib-sim-real.ts`, `ib-day-retry.test.ts`, `ib-day-skip-race.test.ts`, `ib-day-first-block.test.ts`, `ib-cycles-assumed.test.ts` and `ib-pending-confirm*.test.ts` keep passing `true` (typed `true as const` where TypeScript widens it). A string is accepted only on `acceptCycleEndOn`.
6. **The web's second stop of "Confirm all"**: the spec says another 409 after an accepted call opens the warning again, and also "a later day that ends the next cycle stops it again, as today" (pinned by `IbPendingRowsCycleEnd.test.tsx` "an accepted Confirm all that stops at a second cycle end shows the stop line … and opens no dialog"). **Resolution:** after an accepted press, a `cycleEnds.date` after the accepted `acceptCycleEndOn` is the next cycle's end (the stop line, as today); a stop on or before it is a changed end (the warning again, headed by the changed line).
7. **`correctionDto.cycleSeq` through `cycleOfCorrection(parts, c)`**: `correctionDto` takes `cycles` today. **Resolution:** `correctionDto(c, parts, states, endedStands)` (its one caller is `GET /corrections`).
8. **`cycleOfLog(cycles, row)`** for whole rows: `cycleDayDetail`, `checkLog` and `logStanding` read whole `IbDayLogRow`s. **Resolution:** `loggedSeq(stateJson)` (in `apps/server/src/domain/ib/log-light.ts`) reads their `cycleSeq`; the light rows carry the repository's projection.
9. **Decision 11's `liveParts` "already read there"**: it is read after the books check today. **Resolution:** `enterIbSplit` reads `liveParts(others, …)` once, right after `landing`, and hands the same parts to `brokenBy`.
10. **The smoke's ruling-B case "drops its two-open-days workaround"** and **`scripts/e2e-ib-splits.ts` "one assertion … one refusal"**: the IBFV story's eight days and their messages are built on the netting days, and IBTQ's cycles hold no position a reverse split floors to none (`scripts/e2e-ib-splits.ts` is 225 lines). **Resolution:** IBFV keeps its numbers (they still exercise days that net to nothing; the doc's reason for them goes); two new stories carry the new cases: IBOS (the one-step end) and IBFE (the fraction's cash in cycle 1, the end-morning refusal, the split bound).
11. **`writes.md` "if it passes 25 KB, 'Fix shares and price on the web and in Telegram' moves to `splits.md`"**: estimated at about 25.5 KB after that move alone. **Resolution:** Task 6 moves that section to `splits.md`, and Task 7 moves "## No cycle opens on an assumption" to `states.md` (it is the Cycle machine's rule, next to decision 5's "every read opens the cycle"); every link to the moved anchors is updated (`grep -rn "no-cycle-opens-on-an-assumption\|fix-shares-and-price-on-the-web-and-in-telegram" docs/`).

## Builder's calls

- **Files.** New: `apps/server/test/ib-accept-end.ts` (the test helper), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `scripts/e2e-ib-oneshot.ts`, `scripts/e2e-ib-fraction-end.ts`; tests named in each task (new test files beside the old ones keep every file under ~300 lines; `apps/server/test/ib-fakes.ts` is at 300: Task 11 adds no line to it, `loggedSeq` joins the existing `log-light` import).
- **A read whose open fails** (Review Focus 3): `openedParts` logs `ib read could not open the next cycle:` with `{ runId }` and answers the parts as loaded (`loadIbParts`), so a page, `/status` or the dashboard never fails because `ibCycleRepo.open` did; the next read tries again.
- **Telegram's end-morning refusal** (`ib:s:` on M once k+1 opened): no new Telegram key (the spec's Texts have none); the reply is `ib-action-failed` and the `ib action failed:` log line names the code, as for any unworded refusal.
- `IbBookDeps` lives in `booking.ts`; `guardWrite` (in `cycle-end.ts`) is the one place the fill paths run `checkWrite` and the cycle-end step.
- The pre-day fills' would-be ids in `settleFirstEnd` are `PRE_BOOK_ID_BASE + n` with `PRE_BOOK_ID_BASE = ASSUMED_FILL_ID_BASE - 1_000_000` (after every stored id, below every write's would-be id).

## Global Constraints

- No migration (the next would be 0042). `IB_ENGINE_VERSION` does not change; `packages/strategies` is not changed.
- The run lock is not re-entrant: a reader that already holds it uses the pure `nextCycleAt` view, never `withRunLock` again.
- Every new or changed user-facing string in English and Korean, copied verbatim from the task text (the spec's Texts tables); log lines English only. No Chinese or Russian characters anywhere. No particle that depends on the last syllable follows a placeholder. New web keys go into `apps/web/src/i18n/en.json` and `ko.json` in `localeCompare` order.
- No source or test file over ~300 lines (`wc -l` every file you grow; new tests go in new sibling files). `packages/*` never import `apps/*`. Money in bigint myriadths.
- No test is skipped, loosened or weakened. Every changed assertion is listed by its task (file, test, old → new, intent). An existing assertion that fails and is not listed in your task: stop and ask. A test whose meaning would change silently counts as changed.
- Every task ends with `export PATH=$HOME/.bun/bin:$PATH; bun run typecheck` clean and `bun test` passing (it runs the agent docs checker `scripts/agentic-docs.test.ts`). Tasks 1, 4, 6, 7, 8 and 11 also run the DB suite `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Tasks 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12 and 14 also run the smoke `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` from the repo root. A task that changes a shared type or contract fixes every caller and test in the same task.
- **The smoke never goes red:** Task 1 is the first task that would break it (a bare `true` no longer accepts, the 409 gains `token` and `leaves`) and it updates the scripts in the same commit (count stays 1500); Task 2 (Telegram Confirm data) and Task 12 (the warning's same-day line) update IBAQ in theirs (1500); Task 14 adds the two stories (more than 1500). Any other change of the count is a stop-and-ask.
- Agent docs (`AGENTS.md` "Agent docs"): a behaviour change updates its topic file in the same commit; a new, renamed or removed symbol or file named in a `Code:` line is updated with it; paths repo-root relative in backticks; topic files ≤ 25,600 bytes, indexes ≤ 8,192 (`docs/agentic_dev/strategies/ib/README.md` is at 8,167: no new IB topic file and no longer README row). `wc -c` every doc you grow; sizes at the start: `writes.md` 23,699, `web-entries.md` 22,919, `pending.md` 21,784, `states.md` 21,331, `api.md` 20,491, `settles.md` 19,126, `telegram-days.md` 18,998, `day-log.md` 18,828, `splits.md` 18,327, `cycle-view.md` 17,312, `telegram-buttons.md` 11,958, `testing/e2e-ib.md` 15,716, `testing/e2e-ib-more.md` 24,367 (add nothing there but the IBFV sentence change).
- Commit style `feat|fix|docs|test|refactor|chore:`.

## Review Focus

1. **A Telegram Confirm pressed after the run changed** (a fill typed between the warning and the press). Expected: nothing booked; the warning again, headed by `ib-cycle-ends-changed`, with a keyboard carrying the new token. Test in Task 2.
2. **The clock passes 16:00 between the 409 and the Accept** (the order day moves, so the horizon and the book can change). Expected: an equal token books; a different end answers 409 again with the new book and token and writes nothing. Test in Task 1.
3. **A read whose open fails** (`ibCycleRepo.open` throws on the dashboard, `/status`, the Cycles tab). Expected: the read answers from the unopened parts and logs; the next read opens the cycle. Test in Task 4.
4. **A typed sell-out that needs the assumed buys of the day not counted yet** (its close not stored). Expected: 422 `ib-cycle-end-blocked` with that day `wait-close`, not `ib-settle-first` and not a 409. Test in Task 6.
5. **"Split as assumed" (`ib:s:`) on the end morning once the next cycle opened.** Expected: nothing written, the reply `ib-action-failed`, the log line names `ib-end-morning-closed`. Test in Task 7.

---

### Task 1: The end token, `leaves` and the acceptance contract on the server (decisions 2 and 9's data; 223.2, N3, 167.5)

**Files:**
- Modify: `apps/server/src/domain/ib/write-errors.ts` (`IbCycleEndsError`, `IbWriteAccept`, `readAccept`), `apps/server/src/domain/ib/cycle-end.ts` (`IbCycleEnd`, `endsCycleAfter`, `guardCycleEnd`, new `endToken`, `acceptsEnd`, `cycleEndsError`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`), `apps/server/src/domain/ib/booking.ts` (`FillOrigin.acceptCycleEnd`, `bookIbFillsLocked`'s origin), `apps/server/src/domain/ib/pending-all.ts` (`IbConfirmAllResult.cycleEnds`, `confirmDay`, `confirmAllIbPending`), `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`'s accept type), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/http/routes/ib-pending.ts` (comments), the changed tests below, `apps/server/test/ib-assumed-http-fixture.ts` (`settle`, `settleByHand` accept type `{ acceptCycleEnd?: string }`)
- Modify (smoke): `scripts/e2e-ib-kit.ts` (`book`'s `accept?: { acceptCycleEnd: string }`; new `acceptEnd`), `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-reverse-more.ts`, `scripts/e2e-ib-assumed-end.ts`, `scripts/e2e-ib-fills-end.ts`
- Create: `apps/server/test/ib-accept-end.ts`, `apps/server/test/ib-cycle-end-token.test.ts`, `apps/server/test/http-ib-cycle-end-token.test.ts`, `apps/server/test/ib-pending-confirm-all-token.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("## A write that ends the cycle": the token (first 12 hex characters of the SHA-256 of `JSON.stringify([endsOn, seq, book])`, `book` as `bookDays` gives it with prices as decimal strings), `readAccept` reads `acceptCycleEnd` only as a string of 12 lowercase hex characters (a bare `true` over HTTP reads as not accepted), an unequal token answers the 409 again and writes nothing, `leaves`; Code line adds `endToken`, `acceptsEnd`, `cycleEndsError`), `docs/agentic_dev/strategies/ib/settles.md` ("## A settle that ends the cycle": the token), `docs/agentic_dev/strategies/ib/pending.md` ("## A day that would end the cycle": `acceptCycleEndOn` and the token; `cycleEnds` carries `token` and `leaves`), `docs/agentic_dev/strategies/ib/api.md` ("## Common rules": the 409 body `{ error, endsOn, seq, book, token, leaves }`, `acceptCycleEnd` a token string, `acceptCycleEndOn` on "Confirm all"), `docs/agentic_dev/testing/e2e-ib.md` ("## The IB kit": `acceptEnd`)

**Interfaces:**
- Produces:

```ts
// write-errors.ts
export class IbCycleEndsError extends DomainError {
  constructor(readonly endsOn: ISODate, readonly seq: number, readonly book: IbCycleEndBookDay[], readonly token: string, readonly leaves: ISODate[]) // kind 'ib-cycle-ends'
}
/** `acceptCycleEnd`: a token (HTTP, Telegram, web) or `true` (in-process tests only: accepts any end). `acceptCycleEndOn`: "Confirm all"'s day. */
export interface IbWriteAccept { acceptCycleEnd?: true | string; acceptEarlyLoss?: boolean; acceptCycleEndOn?: ISODate }
export function readAccept(body: unknown): IbWriteAccept // acceptCycleEnd only when /^[0-9a-f]{12}$/; acceptCycleEndOn only when isIsoDate-shaped; acceptEarlyLoss only === true

// cycle-end.ts
export type IbEnds = { endsOn: ISODate; seq: number; book: IbAssumedDay[]; leaves: ISODate[] }
export type IbCycleEnd = { blocked: { endsOn: ISODate; seq: number; days: IbCycleEndBlockedDay[] } } | { ends: IbEnds }
export function endToken(endsOn: ISODate, seq: number, book: readonly IbCycleEndBookDay[]): string
export function acceptsEnd(accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined, end: IbEnds): boolean // true accepts; a string equal to endToken(end.endsOn, end.seq, bookDays(end.book)) accepts
export function cycleEndsError(end: IbEnds): IbCycleEndsError // book = bookDays(end.book), token = endToken(...), leaves = end.leaves

// booking.ts
export interface FillOrigin { /* … */ acceptCycleEnd?: true | string /* … */ }
// bookIbFillsLocked(run, fills, origin: { source; acceptCycleEnd?: true | string; store }, deps)

// pending-all.ts
export interface IbConfirmAllResult { /* … */ cycleEnds: { date: ISODate; endsOn: ISODate; seq: number; book: IbCycleEndBookDay[]; token: string; leaves: ISODate[] } | null }
export function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptCycleEndOn'>): Promise<IbConfirmAllResult>

// apps/server/test/ib-accept-end.ts
/** Sends `send({})`; on 409 ib-cycle-ends sends `send({ acceptCycleEnd: body.token })` and answers that; otherwise answers the first answer. */
export async function acceptEnd<R extends { status: number; body: any }>(send: (accept: { acceptCycleEnd?: string }) => Promise<R>): Promise<R>
/** The 409 body a test compares whole: `{ error: 'ib-cycle-ends', endsOn, seq, book, token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves }`. */
export const endsBody: (endsOn: string, seq: number, book: unknown[], leaves?: string[]) => Record<string, unknown>

// scripts/e2e-ib-kit.ts (on the kit)
acceptEnd: (method: string, path: string, body: Record<string, unknown>) => Promise<{ asked: any; res: Response }> // sends, reads the 409's token, sends again with it
```

- `endsCycleAfter`'s `ends.leaves`: the trade dates of `then.sent` dated on or after `endsOn`, unique, ascending; not part of the token.
- `guardCycleEnd`, `settleAsAssumed` and `settleByHand` decide with `acceptsEnd` and throw `cycleEndsError(...)` (for `settleAsAssumed` the `IbEnds` whose `book` is `settled.filter((d) => d.date < endsOn)`).
- `confirmAllIbPending`: per day, the accept passed to `confirmDay` is `accept.acceptCycleEnd` when it is `true` with no `acceptCycleEndOn`, or when `acceptCycleEndOn === day`; otherwise none. Once a day booked an end, no later day is accepted (as today). `confirmDay(run, day, result, deps, accepting: true | string | undefined)`.
- `ibFail`: the 409 answers `{ error, endsOn, seq, book, token, leaves }`.

**Changed assertions** (intent: the acceptance carries the token; the 409 names it and the orders sent past the end):
- The call sites that sent `acceptCycleEnd: true` (or a constant holding it) over HTTP now go through `acceptEnd` (or send the 409's `token`); every assertion after them that failed in the cascade passes again. Sites (file: lines): `ib-booking-cycles.test.ts` :11 (`accepted`), `http-ib-cycle-end.test.ts` :13 (`ACCEPT`) and its uses :49 :65 :73 :108 :113 :135 :147 :166 :181 :189 :200 :224 :234 :244, `ib-cycle-lock.test.ts` :30 :132, `ib-booking-cycle-end.test.ts` :9 (`accept`) and its uses :44 :79 :101 :138 :154, `http-ib-settle-resend.test.ts` :41 :83 :126 :139, `http-ib-corrections-hold-cover.test.ts` :68, `http-ib-split-cycle-end.test.ts` :33, `http-ib-settle-undo.test.ts` :94 :103 :120, `http-ib-settle-cycle-end.test.ts` :5 and its uses :32 :57 :75, `http-ib-split-merge.test.ts` :75 :81 :174, `http-ib-settle-ends.test.ts` :5 and its uses :35 :88 (:53 stays a 422 with any accept), `http-ib-settle-by-hand.test.ts` :116 :198, `http-ib-settle-by-hand-pending.test.ts` :91 :106, `http-ib-owner-split-replace.test.ts` :57 :99, `http-ib-owner-split-ends.test.ts` :6 and its uses :11 :23 :63 :85 :108, `http-ib-expected-split.test.ts` :109 :125, `http-ib-corrections-rules.test.ts` :77 :106, `ib-split-merge-nofunds.test.ts` :10 and its uses :24 :36 :46 :52, `http-ib-settle.test.ts` :168, `http-ib-settle-unrecorded.test.ts` :19, `http-ib-fills.test.ts` :147, `http-ib-fills-assumed-cycle.test.ts` :102, `http-ib-early-lost.test.ts` :68 :70, `http-ib-corrections.test.ts` :232, `http-ib-corrections-manual-cash.test.ts` :50, `http-ib-corrections-locked.test.ts` :48. A site that tests "with the flag" against a 422 keeps its 422 (any accept).
- Whole 409 bodies gain `token` and `leaves: []` (through `endsBody`): `http-ib-cycle-end.test.ts` :43 :104 :105 :133 :144 :165 :188 :242 (the `ends(...)` helper), `ib-booking-cycle-end.test.ts` :99, `ib-booking-cycles.test.ts` :53, `http-ib-owner-split-ends.test.ts` :19 :60, `http-ib-owner-split-replace.test.ts` :97, `http-ib-split-merge.test.ts` :78, `http-ib-settle-cycle-end.test.ts` :49, `http-ib-settle-ends.test.ts` :26 :76, `http-ib-corrections-manual-cash.test.ts` :48.
- `ib-cycle-end.test.ts` "blocked: a take-profit sell-out before its day's close …" :137: `{ ends: { endsOn: A_NEXT, seq: 1, book: [] } }` → `{ ends: { endsOn: A_NEXT, seq: 1, book: [], leaves: [] } }`.
- `ib-pending-confirm-ends.test.ts` "stops before the day that would end the cycle: cycleEnds { date, endsOn, seq, book } …" :102: `cycleEnds` gains `token: expect.stringMatching(/^[0-9a-f]{12}$/)` and `leaves: []`. Mechanical (typecheck): :12 `ACCEPT = { acceptCycleEnd: true as const }` (fixes :52 :68 :69 :132 :138 :152 :158).
- Smoke (count stays 1500): `scripts/e2e-ib-end.ts` :56 (the JSON equality compares `{ ...expected, token: askedBody.token, leaves: [] }` and checks the token's shape) and :59 (`{ acceptCycleEnd: askedBody.token }`); `scripts/e2e-ib-reverse-more.ts` :47 and :50; `scripts/e2e-ib-assumed-end.ts` :203–:205 and :207; `scripts/e2e-ib-fills-end.ts` :60 and :65 (the first sell-out), :139 and :141 (the second); :130 (`flagged422`) sends `acceptCycleEnd: '000000000000'` (a well-formed token: still 422, the "with or without" meaning kept).

- [ ] **Step 1: Failing tests.**

```ts
// ib-cycle-end-token.test.ts
test('endToken is 12 lowercase hex, the same for the same end, and differs by endsOn, seq, a day, a fill', ...)
// const b = [{ date: '2026-12-08', fills: [{ side: 'buy', kind: 'main', shares: 3, price: 600_000n }] }]
// expect(endToken('2026-12-10', 2, b)).toMatch(/^[0-9a-f]{12}$/); toBe(endToken('2026-12-10', 2, structuredClone(b)))
// not.toBe for endsOn '2026-12-11', seq 3, date '2026-12-09', shares 4, price 600_001n
test('acceptsEnd: true accepts; an equal token accepts; another string, undefined and {} do not', ...)
test('readAccept: a 12-hex string is read; true, an upper-case or 11-character string, a number are not; acceptCycleEndOn only as a date', ...)
// readAccept({ acceptCycleEnd: true }) toEqual {}; readAccept({ acceptCycleEnd: 'abcdef012345' }) toEqual { acceptCycleEnd: 'abcdef012345' }
// readAccept({ acceptCycleEnd: 'ABCDEF012345' }) toEqual {}; readAccept({ acceptCycleEndOn: '2026-12-08' }) toEqual { acceptCycleEndOn: '2026-12-08' }; readAccept({ acceptCycleEndOn: 'x' }) toEqual {}
test('ends.leaves lists the sent trade dates on or after the end morning, ascending, once each', ...)

// http-ib-cycle-end-token.test.ts (the fixture of http-ib-cycle-end.test.ts)
test('the 409 carries a token; the same request again gives the same token', ...)
test('the matching token books: 201, one close record', ...)
test('a stale token: after another fill changed the book, the old token answers 409 with the new book and a new token; nothing written', ...)
test('a bare true over HTTP answers 409 and writes nothing', ...)
test('the clock passes 16:00 between the 409 and the accept: an equal end books; a changed one answers 409 again', ...) // Review Focus 2

// ib-pending-confirm-all-token.test.ts (fixture of ib-pending-confirm-ends.test.ts)
test('a token is accepted only on acceptCycleEndOn: without it the press stops at the end as before', ...)
test('an earlier day that now ends the cycle stops the press with its own cycleEnds, the named day untouched', ...)
test('a changed end on the named day stops with the new cycleEnds and token; nothing of that day is booked', ...)
test('after the accepted end a later day that ends the next cycle stops the press again', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-cycle-end-token.test.ts apps/server/test/http-ib-cycle-end-token.test.ts apps/server/test/ib-pending-confirm-all-token.test.ts`; expected FAIL (`endToken` not exported).
- [ ] **Step 3: Implement** the interfaces, the listed test changes, the smoke changes and the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke; expected PASS, smoke `e2e OK — 1500 assertions passed`.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB cycle-end acceptance carries the warning's token; the 409 names the orders sent past the end"`

---

### Task 2: Telegram's Confirm carries the token; the changed warning (decision 2, Telegram)

**Files:**
- Modify: `apps/server/src/wire/ib-actions.ts` (`SPLIT_CONFIRM`, `FILLS_CONFIRM`, `cycleEndReply`, `answerSplit`, `settleFills`, `onFills`, `onIbAction`), `packages/telegram/src/ib-cycle-end.ts` (`IbCycleEndView.changed`), `packages/telegram/src/i18n-ib-assumed.ts` (`ib-cycle-ends-changed`), `packages/telegram/src/bot.ts` (the doc comment of `buildIbCycleEndKeyboard`: `confirmData` is `ib:fc:<runId>:<date>:<token>` or `ib:sc:…`), `apps/server/test/wire-ib-actions-ends.test.ts`, `apps/server/test/wire-ib-actions-fills-orders.test.ts`, `scripts/e2e-ib-assumed-end.ts`
- Create: `apps/server/test/wire-ib-actions-token.test.ts`, `packages/telegram/test/ib-cycle-end-keyboard.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-buttons.md` ("## A press that would end the cycle (ib:fc:, ib:sc:, ib:x:)": the data `ib:fc:<run>:<day>:<token>` (at most 40 bytes), a tokenless or stale Confirm gets the warning again headed by the changed line with a new keyboard)

**Interfaces:**
- Consumes: Task 1's `IbCycleEndsError.token`, `IbWriteAccept.acceptCycleEnd: true | string`.
- Produces:

```ts
// ib-actions.ts
const SPLIT_CONFIRM = /^ib:sc:(\d+):(\d{4}-\d{2}-\d{2})(?::([0-9a-f]{12}))?$/
const FILLS_CONFIRM = /^ib:fc:(\d+):(\d{4}-\d{2}-\d{2})(?::([0-9a-f]{12}))?$/
// A Confirm passes { acceptCycleEnd: <its token> }; a Confirm with no token passes { acceptCycleEnd: '' } (accepts nothing).
// cycleEndReply(run, e, confirmData, changed: boolean): the keyboard's Confirm data is `${confirmData}:${e.token}`; `changed` is true when the press was a Confirm.
// packages/telegram/src/ib-cycle-end.ts
export interface IbCycleEndView { name; ticker; seq; endsOn; book; /** The press was a Confirm whose end changed: the changed line heads the warning. */ changed?: boolean }
```

- Text (first line of the warning when `changed`): `ib-cycle-ends-changed` en "The run changed since the last warning. This is what ending the cycle books now:" / ko "앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 다음과 같이 기록됩니다:".

**Changed assertions** (intent: the Confirm data carries the token):
- `wire-ib-actions-ends.test.ts` "ib:f: answers the warning …" :31 and "ib:s: whose answer ends the cycle asks …" :80: `withKeyboard(s, \`ib:fc:${s.runId}:${A_DAY}\`)` → the keyboard built with `\`ib:fc:${s.runId}:${A_DAY}:${token}\`` where `token` is read from the sent keyboard's Confirm data and matches `/^[0-9a-f]{12}$/`; the presses of "ib:fc: books with the flag …" (:36–:45) and of :85 and :90 press the data read from the warning's keyboard (a helper `confirmDataOf(message)`), after which :40–:45 and :86–:91 pass as before (:91 still `ib-split-already`: Task 7 keeps that order).
- `wire-ib-actions-fills-orders.test.ts` :74 and :111 (`sellOutWarning(runId, through)` takes the token: `sellOutWarning(runId, through, token)`), and the presses before :77–:84 and :114–:115 press the keyboard's data.
- Smoke `scripts/e2e-ib-assumed-end.ts` :100–:103: `confirmData` is read from the sent keyboard and checked against `^ib:fc:<id>:<A(9)>:[0-9a-f]{12}$` (one more assertion would change the count: fold the check into the existing :101 assertion so the count stays 1500).

- [ ] **Step 1: Failing tests.**

```ts
// wire-ib-actions-token.test.ts
test('the warning\'s Confirm data is ib:fc:<run>:<day>:<12 hex>, at most 40 bytes; pressing it books', ...)
test('a Confirm without a token (sent before the deploy) books nothing and answers the warning again with the changed line and a new keyboard', ...)
// text starts with t('ib-cycle-ends-changed', 'en'); keyboard Confirm data has a token
test('a Confirm pressed after a fill changed the book: nothing booked, the changed warning with the new token', ...) // Review Focus 1
test('ib:sc: carries the token the same way', ...)
// ib-cycle-end-keyboard.test.ts
test('buildIbCycleEndKeyboard puts confirmData as given and ib:x:<run> on Cancel', ...)
test('renderIbCycleEnds with changed: the changed line first, en and ko', ...)
```

- [ ] **Step 2:** run the two new files; expected FAIL.
- [ ] **Step 3: Implement**, update the listed tests, the smoke and the doc.
- [ ] **Step 4:** typecheck, `bun test`, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB Telegram cycle-end Confirm carries the warning's token"`

---

### Task 3: The web sends the token; m4 and m5 (decision 2, web; N3)

**Files:**
- Modify: `apps/web/src/api.ib.settle.types.ts` (`IbAccept`, `IbCycleEndDto`), `apps/web/src/api.ib.ts` (`acceptBody`), `apps/web/src/api.ib.pending.types.ts` (`cycleEnds` type follows `IbCycleEndDto`), `apps/web/src/components/ib/useCycleEndAccept.tsx`, `apps/web/src/components/ib/useFillWrite.tsx`, `apps/web/src/components/ib/useIbPendingActions.ts`, `apps/web/src/components/ib/cycleEndText.ts` (`cycleEndOf`), `apps/web/src/components/ib/IbCycleEndDialog.tsx` (`changed`), every caller of `withAccept` (`IbManualDialog.tsx`, `IbSplitMergeBanner.tsx`, `IbSplitDialog.tsx`, `IbSplitBanner.tsx`, `IbPendingPanel.tsx`, `IbHoldBanner.tsx`, `IbAssumedDialog.tsx`: the value passes through unchanged), `apps/web/src/testing/ibCycleEnd.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, the changed tests below
- Create: `apps/web/src/components/ib/useCycleEndAcceptToken.test.tsx`, `apps/web/src/components/ib/IbPendingRowsConfirmAllToken.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web-entries.md` ("## A write that can end a cycle": `withAccept`'s call takes `acceptCycleEnd: string | undefined`, Accept sends the 409's `token`, a 409 after an accepted call opens the warning again headed by `ib.cycleEnd.changed`, an unmount resolves a pending warning as not accepted; "## Confirm, reject and \"Confirm all\" on the web": the token and `acceptCycleEndOn`, the second stop rule, a failed accepted press keeps the first press's count)

**Interfaces:**
- Consumes: Task 1's 409 body and `cycleEnds` (`token`, `leaves`).
- Produces:

```ts
// api.ib.settle.types.ts
export interface IbAccept { acceptCycleEnd?: string; acceptCycleEndOn?: string; acceptEarlyLoss?: boolean }
export interface IbCycleEndDto { endsOn: string; seq: number; book: IbCycleEndBookDto[]; token: string; leaves: string[] }
// useCycleEndAccept.tsx
withAccept<T>(call: (acceptCycleEnd: string | undefined) => Promise<T>): Promise<T | null> // first call undefined; Accept calls with the 409's token; another 409 re-opens the warning with changed = true; Cancel or unmount resolves null
// IbCycleEndDialog: props { end; onAccept; onCancel; busy?: boolean; changed?: boolean } — `changed` shows t('ib.cycleEnd.changed') first (data-testid "ibCycleEndChanged")
// cycleEndOf(body): IbCycleEndDto — token '' and leaves [] when missing
```

- `acceptBody` puts `acceptCycleEnd` when it is a string, `acceptCycleEndOn` when a string, `acceptEarlyLoss` when true.
- `useFillWrite` remembers `{ key, token }` instead of the key alone (the early-loss retry of the same write re-sends the token).
- `useIbPendingActions.confirmAll`: the accepted call sends `{ acceptCycleEnd: token, acceptCycleEndOn: cycleEnds.date }`; after an accepted call a `cycleEnds.date` later than that date returns the result (the stop line); one on or before it re-asks (changed). m5: the summary of a press whose accepted call fails keeps the first press's `confirmed` beside the error (`panelError` plus `setSummary` of the first result).
- Web keys: `ib.cycleEnd.changed` en "The run changed since the last warning. This is what ending the cycle books now." / ko "앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 아래와 같이 기록됩니다.".

**Changed assertions** (intent: the web echoes the token):
- `apps/web/src/testing/ibCycleEnd.ts`: `CYCLE_ENDS_BODY` gains `token: '0123456789ab', leaves: []`, `CYCLE_END` gains `token: CYCLE_ENDS_BODY.token, leaves: []` (mechanical).
- `apps/web/src/api.ib.accept.test.ts`: `YES = { acceptCycleEnd: true }` → `{ acceptCycleEnd: '0123456789ab' }` (fixes the 12 `WITH_FLAG` rows at :49–:54, incl. "both flags" :33); `WITHOUT_FLAG` :37 :39 :41 :42 :43 `{ acceptCycleEnd: false }` → `{}` (typecheck); add a row `confirmAllPending(5, { acceptCycleEnd: TOKEN, acceptCycleEndOn: '2026-12-08' })` → body `{ acceptCycleEnd: TOKEN, acceptCycleEndOn: '2026-12-08' }`.
- `apps/web/src/api.ib.test.ts` :48 :50 (`enterSplit` and `mergeSplit` with `{ acceptCycleEnd: true }`) → the token string, body equal; (:74 is their check).
- `apps/web/src/components/ib/cycleEndText.test.ts` :54: `toEqual({ endsOn: '', seq: 0, book: [] })` → `toEqual({ endsOn: '', seq: 0, book: [], token: '', leaves: [] })`.
- `apps/web/src/components/ib/useCycleEndAccept.test.tsx` :42 :43 (`call(false)`/`call(true)` typing) and the expectations :76 :81 :89 :97 :108 (four in a loop) :119 :132: the calls' argument `false` → `undefined` and `true` → `CYCLE_ENDS_BODY.token`.
- `IbAssumedDialogCycleEnd.test.tsx` :78 `body(1).acceptCycleEnd).toBe(true)` → `toBe(CYCLE_ENDS_BODY.token)`; :105 `{ fills: [], acceptCycleEnd: true }` → `{ fills: [], acceptCycleEnd: CYCLE_ENDS_BODY.token }`.
- `IbBannersCycleEnd.test.tsx` :204 (in a loop over the banners) `toBe(true)` → `toBe(CYCLE_ENDS_BODY.token)`.
- `IbFillDialogCycleEnd.test.tsx` :109 :151 :163 :204 `toBe(true)` → `toBe(CYCLE_ENDS_BODY.token)`.
- `IbFillDialogEarlyLoss.test.tsx` :174 :181 `flags(n).acceptCycleEnd).toBe(true)` → the token.
- `IbPendingPanelCycleEnd.test.tsx` :78 `{ through: '2026-12-09', acceptCycleEnd: true }` → `acceptCycleEnd: CYCLE_ENDS_BODY.token`.
- `IbPendingRowsCycleEnd.test.tsx` :123 `{ ...SEEN_41, acceptCycleEnd: true }`, :153 `{ ...seen, keepImage: true, acceptCycleEnd: true }` → the token; :183 and :223 `{ acceptCycleEnd: true }` → `{ acceptCycleEnd: <the stop's token>, acceptCycleEndOn: <the stop's date> }`; :224 unchanged (passes with the second-stop rule).
- `IbSplitDialogReplace.test.tsx` :118 and `IbSplitMergeBanner.test.tsx` :138: `acceptCycleEnd: true` → the token.

- [ ] **Step 1: Failing tests.**

```tsx
// useCycleEndAcceptToken.test.tsx
test('Accept calls again with the 409\'s token', ...)
test('a second 409 after Accept re-opens the warning with the changed line; Accept again sends the new token', ...)
test('m4: unmounting with the warning open resolves the write as null; nothing is called again', ...)
// IbPendingRowsConfirmAllToken.test.tsx
test('the accepted Confirm all sends the stop\'s token and date', ...)
test('a stop on the same date after the accepted press re-asks with the changed line', ...)
test('m5: an accepted press that fails keeps the first press\'s booked count in the summary beside the error', ...)
```

- [ ] **Step 2:** `bun test apps/web/src/components/ib/useCycleEndAcceptToken.test.tsx apps/web/src/components/ib/IbPendingRowsConfirmAllToken.test.tsx`; expected FAIL.
- [ ] **Step 3: Implement**, update the listed tests and the doc.
- [ ] **Step 4:** typecheck, `bun test`; expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB web cycle-end acceptance sends the warning's token"`

---

### Task 4: Every read opens the cycle; 223.8; m2 and m7 (decision 5; N1, 139.5, 167.6, 223.8)

**Files:**
- Create: `apps/server/src/domain/ib/read-open.ts`, `apps/server/test/ib-read-open.test.ts`, `apps/server/test/http-ib-cycles-open.test.ts`, `apps/server/test/wire-ib-status-open.test.ts`, `apps/server/test/ib-pending-list-open.test.ts`
- Modify: `apps/server/src/http/routes/ib-cycles.ts` (`partsOf`), `apps/server/src/http/routes/ib-log.ts` (the check route), `apps/server/src/http/routes/ib-pending.ts` (`GET /runs/:id/pending`), `apps/server/src/wire/ib-status.ts` (`ibStatusBlocks`, `earlyToday`, the comment "Reads are unlocked and never open a cycle"), `apps/server/src/domain/dashboard.ts` (`loadDashboard`), `apps/server/src/domain/ib/pending-list.ts` (`inEndedCycleOf`, `listIbPendingPlaced`), `apps/server/src/domain/ib/pending-all.ts` (`confirmDay`, `namedRefusals`), `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`), `apps/server/test/dashboard-ib.test.ts` (one new case)
- Docs: `docs/agentic_dev/strategies/ib/states.md` ("## Cycle": every IB read of a run whose answer the owner sees opens the next cycle first, under the run lock or by the pure `nextCycleAt` view where the lock is held; opening is a deterministic freeze; a failed open is logged and the read answers the unopened parts), `docs/agentic_dev/strategies/ib/cycle-view.md` (the three `GET /cycles*` sections: under the run lock, the cycle opened first; Code adds `openedParts`), `docs/agentic_dev/strategies/ib/day-log.md` ("## The log check": the check route opens the cycle), `docs/agentic_dev/strategies/ib/pending.md` ("## The list": the route opens the cycle under the lock then lists; a row dated on or after the end morning M of a real end with funds is not `cycleClosed`; "Confirm all" opens the cycle before it lists a day), `docs/agentic_dev/strategies/ib/telegram-days.md` ("## /status and /orders": each run read under its own lock, one after the other), `docs/agentic_dev/shared/dashboard.md` (each live IB run read under its own lock), `docs/agentic_dev/shared/runs-and-locks.md` ("## Reads that take no lock": `/status`, `/orders` and the dashboard leave the list; the candle job's pre-checks stay)

**Interfaces:**
- Produces:

```ts
// read-open.ts
/** Under the run's lock (call with no lock held): ensureCycle(run, repos, target).parts; when the open fails, logs `ib read could not open the next cycle:` { runId } and answers loadIbParts(run, repos, target). */
export function openedParts(run: IbRunRow, repos: IbLoadRepos, target: ISODate): Promise<IbParts>
// pending-list.ts
export async function listIbPendingPlaced(run: IbRunRow, deps: IbPendingDeps, dates?: readonly ISODate[], parts?: IbParts): Promise<{ view: IbPendingView; judged: IbDayPlace | null }[]>
```

- `inEndedCycleOf(run, deps, parts?)`: when `latestEnded` is true, the replay of the latest cycle (`ibReplay({ ...sliceOf(parts, latest), target: parts.assumeBefore })`, a `RangeError` read as no end) ending on M with `nextCycleAt(parts, latest, M)` answering `{ waiting: false, next !== null }` makes a row closed only when dated before M; otherwise every row is closed (as today). Pure.
- `GET /cycles*` and the log check route read `openedParts(run, deps.repos, orderDay(nyNowOf(deps)))`; `GET /pending` calls `openedParts` (lock released) then `listIbPending`.
- `ibStatusBlocks` and `earlyToday` read `openedParts(run, repos, assumeBefore | orderDate)`; `loadDashboard` reads the IB runs one after the other with `openedParts(x, r, deps.ibAssumeBefore)` (a `for` loop, not `Promise.all`).
- `confirmDay` calls `ensureCycle(<the run read again>, deps.repos, orderDay(deps.now))` first and lists with its parts (m2: `listIbPendingPlaced(run, deps, [day], parts)`); `confirmIbPending` lists with the parts of a `loadIbParts` it already needs, read once (m2); `namedRefusals(run, read, attempt, dayCode, bodyOf, deps)` takes the day's `beginWrite` read instead of calling it again (m7).

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-cycles-open.test.ts (fixture as http-ib-cycles.test.ts)
test('after a sell-out booked with no read since, GET /cycles lists cycle 2 and /cycles/2/days answers', ...)
test('GET /log/:logId/check reads the opened cycle', ...)
// wire-ib-status-open.test.ts
test('/status after an unread sell-out shows cycle 2\'s books', ...)
test('/orders\' early line reads the opened cycle', ...)
// dashboard-ib.test.ts (new case)
test('the dashboard after an unread sell-out counts cycle 2', ...)
// ib-read-open.test.ts
test('a failing ibCycleRepo.open: the read answers the unopened parts and logs; the next read opens the cycle', ...) // Review Focus 3
// ib-pending-list-open.test.ts
test('a waiting row dated the end morning reads not closed before the cycle is opened; one dated before it reads closed', ...)
test('a record-locked end whose morning the order day has not reached keeps every row closed', ...)
test('"Confirm all" books a row dated the end morning of an unopened end', ...)
test('m2: a single confirm and a Confirm-all day load the run\'s parts once each', ...) // count ibCycleRepo.listForRun calls through a spy on the fake
```

- [ ] **Step 2:** run the new files; expected FAIL.
- [ ] **Step 3: Implement** and the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: every IB read opens the cycle a write would open"`

---

### Task 5: A stored write never answers 500 for the next cycle (decision 6; N2, 167.7)

**Files:**
- Modify: `apps/server/src/domain/ib/entry.ts` (`endWrite`), `apps/server/src/domain/ib/settle.ts` (`openNextCycle`), `apps/server/test/http-ib-settle-late-failure.test.ts`
- Create: `apps/server/test/http-ib-end-write-failure.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("## The lock: beginWrite and landing": `endWrite` runs only after a committed write, logs `ib cycle after a committed write failed:` with the run id and returns; the next read opens the cycle), `docs/agentic_dev/strategies/ib/settles.md` (where `openNextCycle` is named: it is `endWrite`)

**Interfaces:**

```ts
// entry.ts
export async function endWrite(run: IbRunRow, deps: IbReadDeps, target: ISODate): Promise<void> // try ensureCycle; catch → console.error('ib cycle after a committed write failed:', { runId: run.id }, String(e))
// settle.ts
export const openNextCycle = endWrite
```

**Changed assertions** (intent: one log line for every committed write):
- `http-ib-settle-late-failure.test.ts` "\"Filled as assumed\": a failure of the step after the settle …" :44 and "\"Edit and book\": the same" :61: `includes('cycle after a settle')` → `includes('ib cycle after a committed write failed:')`.

- [ ] **Step 1: Failing tests** (`http-ib-end-write-failure.test.ts`; `ibCycleRepo.open` throws once on the fake):

```ts
test('a typed sell-out accepted with its token: 201, the fill stored, the failure logged; the next GET opens cycle 2', ...)
test('a correction that ends the cycle: 201 and logged', ...)
test('an owner\'s split that ends the cycle: 201 and logged', ...)
```

- [ ] **Step 2:** expected FAIL (500).
- [ ] **Step 3: Implement**, the listed change, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: an IB write that is stored never answers 500 because the next cycle could not open"`

---

### Task 6: A sell-out that needs assumed buys asks once (decision 1, D1; 223.1)

**Files:**
- Modify: `apps/server/src/domain/ib/write-errors.ts` (`IbCycleEndWhy` + `'rows-waiting'`), `apps/server/src/domain/ib/cycle-end.ts` (new `settleFirstEnd`, `guardWrite`, `PRE_BOOK_ID_BASE`), `apps/server/src/domain/ib/booking.ts` (`IbBookDeps`, `bookIbFillLocked`, `checkedFills`, `checkIbFillsLocked`, `bookIbFillsLocked`, `addIbFill`, `editIbFill`), `apps/server/src/domain/ib/settle.ts` (`settleByHand`), `packages/telegram/src/ib-cycle-end.ts` (`IbCycleEndBlockedView.days[].why`), `packages/telegram/src/i18n-ib-assumed.ts`, `apps/web/src/api.ib.settle.types.ts` (`IbCycleEndBlockedDto.days[].why`), `apps/web/src/components/ib/cycleEndText.ts` (`WHY_KEY`), `apps/web/src/i18n/en.json`, `ko.json`
- Create: `apps/server/test/ib-booking-one-step-end.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` (new "## A sell-out that needs assumed buys" (≤ 1,100 bytes): the rule, the paths and the non-paths; "## An end that a day blocks": `rows-waiting`; "## Known limits": the `ib-settle-first` sell-out line goes; move "## Fix shares and price on the web and in Telegram" whole to `docs/agentic_dev/strategies/ib/splits.md` and fix every link to its anchor), `docs/agentic_dev/strategies/ib/pending.md` ("## A day that would end the cycle": a one-step end blocked by waiting rows)

**Interfaces:**
- Consumes: Task 1's `IbEnds`, `acceptsEnd`, `cycleEndsError`, `closingOf`.
- Produces:

```ts
// cycle-end.ts
/**
 * Decision 1, pure. Runs only after checkWrite threw exactly 'ib-settle-first'. `pre`: the unflagged assumed days of assumption(then, cycle)
 * dated before `day`. Throws the original DomainError('ib-settle-first') when `pre` is empty, when checkWrite(now, then', …) fails, or when
 * endsCycleAfter(then', …) is null; IbCycleEndBlockedError for a blocked end or for `pre` days in `waitingDays` (why 'rows-waiting', merged
 * with the other blocked days, ascending). Else then' and the end whose book is `pre` then ends.book, ascending.
 */
export function settleFirstEnd(
  now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate, horizon: ISODate, saleDay: ISODate | null, waitingDays: readonly ISODate[],
): { then: IbParts; end: IbEnds }
/** checkWrite, then the cycle-end step (guardCycleEnd); on 'ib-settle-first' the one-step end (settleFirstEnd, acceptsEnd, closingOf). `then` is what the early-loss check reads. */
export function guardWrite(
  run: Pick<IbRunRow, 'id'>, now: IbParts, then: IbParts, cycle: IbCycleRow, day: ISODate, target: ISODate, horizon: ISODate, saleDay: ISODate | null,
  accept: Pick<IbWriteAccept, 'acceptCycleEnd'> | undefined, waitingDays: () => Promise<ISODate[]>,
): Promise<{ then: IbParts; closing: IbClosing | undefined }>
// booking.ts
export interface IbBookDeps extends IbReadDeps { repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> }
```

- `then'`: `then` with `assumedFillsOf(run.id, pre)` as rows (`id: PRE_BOOK_ID_BASE + n`, `createdAt: ''`) and an `assumed` mark per `pre` day (`settleId: null`).
- `bookIbFillLocked`, `bookIbFillsLocked` and `editIbFill` call `guardWrite` in place of `checkWrite` + `guardCycleEnd` (`checkedFills` no longer calls `checkWrite`; `checkIbFillsLocked` calls it itself, so `namedRefusals` reads as before); the early-loss checks read `guardWrite`'s `then`. `settleByHand`: on `ib-settle-first` from `checkWrite`, `settleFirstEnd(parts, then, cycle, day, target, horizonOf(target, [day]), null, <waiting days>)`, its `end` is the press's end, and its store marks `[day manual, ...book assumed]` as today. `waitingDays` is `(await deps.repos.ibPendingRepo.listForRun(run.id, 'pending')).map((r) => r.filledOn)`, read only on that path.
- Not in `settleAsAssumed`, `deleteIbFill`, corrections, owner splits.
- Texts: `ib-cycle-end-why-rows-waiting` en "{date}: screenshot rows of that day are still waiting; confirm or reject them on the run page first" / ko "{date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 런 페이지에서 확인하거나 거절하세요"; `ib.cycleEnd.why.rowsWaiting` en "{date}: screenshot rows of that day are still waiting; confirm or reject them on the Pending tab first" / ko "{date}: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 확인 대기 탭에서 확인하거나 거절하세요".

**Changed assertions:** none (measured).

- [ ] **Step 1: Failing tests.**

```ts
// ib-booking-one-step-end.test.ts (in-process, fakes; a run holding 5 booked shares and two open assumed days of buys, 2 + 3 shares)
test('a typed sell-out of 10 sh answers 409 with both days in book', ...)
test('accepted with the token it books them with the sell-out in one store call: source assumed, assumed marks, one close record', ...)
test('a flagged earlier day answers ib-cycle-end-blocked naming it flagged', ...)
test('a pre day with a waiting screenshot row: ib-cycle-end-blocked rows-waiting; once the row is rejected the same write answers 409 with both days', ...)
test('a sell that needs the buys and ends nothing keeps ib-settle-first', ...)
test('a run that fails the books only for an assumed split keeps ib-split-answer-first', ...)
test('the needed buys are on the day not counted yet: 422 ib-cycle-end-blocked wait-close', ...) // Review Focus 4
// http-ib-fills-one-step.test.ts (the routes)
test('a capture confirm, an edit and "Edit and book" each ask once and book the days with the token', ...)
test('"Confirm all" over a day whose pre day has a waiting row stops with cycleEndBlocked and books nothing of the end', ...)
// packages/telegram: renderIbCycleEndBlocked with why 'rows-waiting' (en, ko); web: cycleEndBlockedText words rowsWaiting
```

- [ ] **Step 2:** run them; expected FAIL.
- [ ] **Step 3: Implement**, the texts, the docs and the section move.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1500); expected PASS; `wc -c docs/agentic_dev/strategies/ib/writes.md docs/agentic_dev/strategies/ib/splits.md` under 25,600.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB sell-out that needs still-assumed buys asks once and books them with it"`

---

### Task 7: The ended cycle owns the correction it ends on; the end-morning refusal (decision 7, D2; 139.3, N5)

**Files:**
- Modify: `apps/server/src/domain/ib/load.ts` (new `heldOnMorning`, `correctionCycleOf`; `bookedSliceOf`), `apps/server/src/domain/ib/cycles.ts` (`booksBefore`, `endBooks`, `heldBefore`, new `refuseEndMorning`), `apps/server/src/domain/ib/entry-views.ts` (`cycleOfCorrection`, `correctionDto`), `apps/server/src/http/routes/ib-entries.ts` (`GET /corrections`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`, `decideIbSplitMerge`, new `movesOntoEndMorning`), `apps/web/src/i18n/en.json`, `ko.json`, `apps/server/test/http-ib-corrections-manual-cash.test.ts`
- Create: `apps/server/test/ib-cycles-end-morning.test.ts`, `apps/server/test/http-ib-corrections-end-morning.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("## The cash of a fraction": a `split`/`manual` correction dated M belongs to k while k held shares before M (end books, the next pool through the reserve, the Corrections tab's `cycleSeq`); a `cash` and a "no split" dated M stay with k+1; "## Known limits": the fraction line goes; move "## No cycle opens on an assumption" whole to `docs/agentic_dev/strategies/ib/states.md` and update its links (`writes.md`, `engine.md`, `states.md`, any other `grep` hit)), `docs/agentic_dev/strategies/ib/splits.md` (new "## A correction dated the end morning": `ib-end-morning-closed`, the three conditions, its paths (`addIbCorrection` split and manual, `enterIbSplit`, the merge: `decideIbSplitMerge` refuses, `autoMergeSplit` asks), what stays allowed)

**Interfaces:**
- Produces:

```ts
// load.ts
/** Whether `cycle` held shares before `morning`: ibBooks of its own fills and its corrections dated from its start to before `morning`, at `morning`. */
export function heldOnMorning(parts: Pick<IbParts, 'cycles' | 'fills' | 'reverseChanges'>, corrections: readonly IbCorrectionRow[], cycle: IbCycleRow, morning: ISODate): boolean
/** The cycle a correction row belongs to: by date, except a `split` or `manual` dated a later cycle's start, which belongs to the cycle before while that one held shares before it. */
export function correctionCycleOf(parts: Pick<IbParts, 'cycles' | 'fills' | 'reverseChanges'>, corrections: readonly IbCorrectionRow[], c: IbCorrectionRow): IbCycleRow
// bookedSliceOf: stored corrections are those dated in [cycle.startDate, next.startDate] whose correctionCycleOf(parts, corrections, c) is `cycle`
// cycles.ts
// booksBefore(parts, cycle, morning) = today's endBooks (corrections dated before morning); heldBefore reads booksBefore;
// endBooks adds the corrections dated `morning` of kind split or manual when heldBefore(parts, cycle, morning)
export function refuseEndMorning(parts: IbParts, kind: IbCorrectionRow['kind'], date: ISODate): void // kind split|manual and cycleEndedBySplit(parts, date) !== null → DomainError('ib-end-morning-closed')
// entry-views.ts
export const cycleOfCorrection: (parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'reverseChanges'>, c: IbCorrectionRow) => IbCycleRow // correctionCycleOf(parts, parts.corrections, c)
export function correctionDto(c: IbCorrectionRow, parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'reverseChanges'>, states: readonly IbSplitState[], endedStands: (day: ISODate) => boolean): IbCorrectionDto
// split-merge-run.ts
/** A live run whose merge moves a split or manual answer onto the provider's day, where its latest cycle starts and the cycle before held shares. */
const movesOntoEndMorning: (p: MergePlan, pair: IbSplitPair) => boolean
```

- Guard placement (see "cannot be built as written" 2): `addIbCorrection` after the `ib-split-answered` check; `enterIbSplit` after `replaceableAnswer`; `decideIbSplitMerge` after the `ib-split-merge-conflict` check (`DomainError('ib-end-morning-closed')`); `autoMergeSplit` adds `touched.some((p) => movesOntoEndMorning(p, pair))` to the unclean cases (`asked`).
- Web key `ibErr.ib-end-morning-closed` en "That day is the morning the cycle before ended on, and its end rests on the shares it held then: a split or a \"Fix shares and price\" dated that day belongs to the ended cycle, which cannot be changed." / ko "그날은 이전 사이클이 끝난 날 아침이며, 그 종료는 그때 보유한 주식에 근거합니다. 그날 날짜의 분할이나 \"수량과 가격 수정\"은 끝난 사이클에 속하고, 끝난 사이클은 바꿀 수 없습니다.".

**Changed assertions** (intent: D2, the ended cycle shows the fraction's cash and the cost written off):
- `http-ib-corrections-manual-cash.test.ts` "a manual to 0 shares with cash ends the cycle …" :52–:58: the comment (cycle 2 books the cash; a known limit) is rewritten to the new rule; `toMatchObject([{ seq: 2, realizedCents: 12_345, ended: false }, { seq: 1, realizedCents: 0, ended: true }])` → `toMatchObject([{ seq: 2, poolCents: 122_345, realizedCents: 0, ended: false }, { seq: 1, realizedCents: -77_655, ended: true }])` (measured: 12,345 less the 90,000 of the 9 shares).

- [ ] **Step 1: Failing tests.**

```ts
// ib-cycles-end-morning.test.ts
test('a manual dated M with cash taking the last shares: cycle 1 ends with 0 shares, the cash and realized cash less the cost; cycle 2\'s pool includes the cash; its books do not count it', ...)
test('the same for a split that floors to none, answered with "fix shares and price" and cash', ...)
test('the Corrections tab reads cycleSeq 1 for it; a cash correction dated M reads 2 and counts in cycle 2', ...)
test('a manual dated M after a sell-out the day before (cycle 1 held nothing before M) belongs to cycle 2', ...)
// http-ib-corrections-end-morning.test.ts
test('after a split dated M took cycle 1\'s last shares and cycle 2 opened, a manual with cash dated M answers 422 ib-end-morning-closed and writes nothing', ...)
test('a split answer dated M through POST /corrections and through ib:s: is refused; ib:s: replies ib-action-failed', ...) // Review Focus 5
test('a cash correction and a dated "no split" on M are accepted and land in cycle 2', ...)
test('a manual on M after a sell-out on the day before is accepted into cycle 2', ...)
test('an owner\'s split dated M is refused; the merge that would move an answer onto M is refused (decide) and asked (auto)', ...)
test('the web words ibErr.ib-end-morning-closed', ...) // in apps/web: errorText of { code: 'ib-end-morning-closed' } is the en text
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed change, the docs and the section move. (The pre-deploy query is for production only: Task 16 writes it into the followups.)
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1500); expected PASS; `wc -c` of `writes.md`, `states.md`, `splits.md` under 25,600.
- [ ] **Step 5: Commit.** `git commit -m "feat: an IB correction that takes the last shares on the end morning belongs to the ended cycle"`

---

### Task 8: An owner's split is dated no earlier than the first fill (decision 11, D5; 223.5)

**Files:**
- Modify: `apps/server/src/domain/ib/write-errors.ts` (new `IbSplitTooEarlyError`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, new `earliestSplitDay`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/web/src/components/ib/IbSplitDialog.tsx` (the error names the date), `apps/web/src/i18n/en.json`, `ko.json`, `apps/server/test/http-ib-owner-split.test.ts`
- Create: `apps/server/test/http-ib-owner-split-bound.test.ts`, `apps/web/src/components/ib/IbSplitDialogBound.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/splits.md` ("## The owner enters a split": the bound, the other runs through `nextCycleAt`, a run with no fill from its start, a closed run and a run ended with no funds not counted; "## Known limits" (new): owner splits stored before the bound stay; 223.4 stays, for G10), `docs/agentic_dev/strategies/ib/api.md` ("## Owner's splits": 422 `ib-split-before-fills` `{ error, earliest }`)

**Interfaces:**

```ts
// write-errors.ts
export class IbSplitTooEarlyError extends DomainError { constructor(readonly earliest: ISODate) } // kind 'ib-split-before-fills'
// owner-split.ts
/** The smallest bound among the runs: a run's bound is the first fill date of its latest cycle's shown books (sliceOf), else that cycle's start;
 *  through the pure view: a latest cycle the replay to the order day finds ended on M counts from M when nextCycleAt answers next ≠ null,
 *  as it is when waiting, and not at all when next is null. Null when no run counts. */
export function earliestSplitDay(runs: readonly IbParts[]): ISODate | null
// ibFail: IbSplitTooEarlyError → 422 { error: 'ib-split-before-fills', earliest }
```

- `enterIbSplit`: after `parseOwnerSplit` and `landing`, `const otherParts = await liveParts(others, deps.repos, target)`; `earliestSplitDay([parts, ...otherParts])`; a date before it throws `IbSplitTooEarlyError`; `brokenBy(otherParts, …)` reads the same parts. Nothing is written for another run.
- Web key `ibErr.ib-split-before-fills` en "A split can be dated no earlier than {date}: the first day a current cycle of a run on this ticker has a fill (a current cycle with no fill yet counts from its start)." / ko "분할 날짜는 {date} 또는 그 이후여야 합니다. 이 종목 런들의 현재 사이클에 처음 체결이 있었던 날입니다(아직 체결이 없는 현재 사이클은 시작일부터)."; `IbSplitDialog` words it with `{ date: isoDate(err.body.earliest) }`.

**Changed assertions** (intent: D5):
- `http-ib-owner-split.test.ts` "refuses a day before the latest cycle" :100–:102: the comment "on the cycle's first day it is taken" and `enter(…, effectiveOn: '2026-12-01')` → 201 become: `effectiveOn: '2026-12-01'` → `toEqual({ status: 422, body: { error: 'ib-split-before-fills', earliest: '2026-12-02' } })`, then `effectiveOn: '2026-12-02'` (the first fill day) → 201 and `s.f.priceSplits` `toMatchObject([{ effectiveOn: '2026-12-02', source: 'owner' }])`; :103 (`shares` 10) unchanged.

- [ ] **Step 1: Failing tests** (`http-ib-owner-split-bound.test.ts`, the spec's eight cases):

```ts
test('a date before the earliest first fill across two live runs is refused with earliest', ...)
test('the first fill day itself is allowed', ...)
test('a run with no fill bounds from its latest cycle\'s start', ...)
test('an assumed buy counts as a fill', ...)
test('a closed run does not count', ...)
test('another run whose latest cycle really ended (funds, not opened) counts from its end morning, and no cycle row is written for it', ...)
test('another run that ended with no funds does not count; its old first fill does not bound the date', ...)
test('another run whose end waits on an assumption counts from its latest cycle\'s first fill', ...)
// IbSplitDialogBound.test.tsx: a 422 ib-split-before-fills shows the text with the date
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed change, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: an owner's IB split is dated no earlier than the first fill of the ticker's current cycles"`

---

### Task 9: The Undo predicts its refusals (decision 3; 223.3)

**Files:**
- Modify: `apps/server/src/domain/ib/settle-undo.ts` (new `undoRefusal`, `IbLastSettleView.blockedBy`, `lastSettleView`, `undoIbSettle`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail` passes `target`), `apps/web/src/api.ib.settle.types.ts` (`IbLastSettleDto.blockedBy`), `apps/web/src/components/ib/IbSettleUndo.tsx` (`BLOCKED_KEY`), `apps/web/src/i18n/en.json`, `ko.json`, `apps/server/test/http-ib-settle-undo.test.ts`, `apps/server/test/ib-settle-undo.test.ts`
- Create: `apps/server/test/ib-settle-undo-predict.test.ts`, `apps/web/src/components/ib/IbSettleUndoBlocked.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/settles.md` ("## What the run detail says about settles" and "## Undo the latest settle": `blockedBy` `ends-cycle` and `books` exactly when the press would answer `ib-undo-ends-cycle` or a books code; "## Known limits": the Undo-prediction line goes)

**Interfaces:**

```ts
/** The part of undoIbSettle after the record checks: `then` without the record's fills and marks; checkBooked (its code, why 'books'), then endsCycleAfter (code 'ib-undo-ends-cycle', why 'ends-cycle'); null when neither refuses. */
export function undoRefusal(parts: IbParts, row: IbSettleRow, cycle: IbCycleRow, target: ISODate): { code: string; why: 'ends-cycle' | 'books' } | null
export interface IbLastSettleView { /* … */ blockedBy: 'ended-cycle' | 'later-entry' | 'ends-cycle' | 'books' | null }
export function lastSettleView(parts: IbParts, row: IbSettleRow | null, target: ISODate): IbLastSettleView | null // ended-cycle, else later-entry, else undoRefusal(parts, row, latest, target)?.why ?? null
```

- Web keys: `ib.undo.blocked.endsCycle` en "It cannot be undone: without its fills, the fills booked so far would sell every share and end the cycle." / ko "되돌릴 수 없습니다. 이 확정의 체결이 없으면 지금까지 기록된 체결만으로 모든 주식이 팔려 사이클이 끝납니다."; `ib.undo.blocked.books` en "It cannot be undone: without its fills, the other booked fills would leave shares or cash below 0." / ko "되돌릴 수 없습니다. 이 확정의 체결이 없으면 나머지 기록된 체결로 주식이나 현금이 0 미만이 됩니다.".

**Changed assertions** (intent: 223.3, the button says it in advance):
- `http-ib-settle-undo.test.ts` "the Undo of a settle whose fills a changed older fill rests on is refused with ib-undo-ends-cycle …" :163: `toMatchObject({ id: settle.id, undoable: true, blockedBy: null })` → `toMatchObject({ id: settle.id, undoable: false, blockedBy: 'ends-cycle' })`.
- Mechanical (typecheck): `ib-settle-undo.test.ts` :70 :105 :109 `lastSettleView(parts, row)` → `lastSettleView(parts, row, parts.assumeBefore)`.

- [ ] **Step 1: Failing tests:** `ib-settle-undo-predict.test.ts`: `blockedBy` is `ends-cycle` exactly when `undoIbSettle` answers `ib-undo-ends-cycle`, `books` exactly when it answers a books code (`ib-negative-shares`, `ib-negative-cash`, `ib-fill-after-cycle-end`), null when it undoes; `IbSettleUndoBlocked.test.tsx`: the two keys' texts.
- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed changes, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB Undo says in advance when it would be refused"`

---

### Task 10: Early loss on the single confirm and "Edit and book"; the order-day take-profit warning (decision 4; 223.7, 200.18)

**Files:**
- Modify: `apps/server/src/domain/ib/pending.ts` (`confirmIbPending`: `refuseEarlyLoss: true`, accept type `Pick<IbWriteAccept, 'acceptCycleEnd' | 'acceptEarlyLoss'>`), `apps/server/src/domain/ib/booking.ts` (`checkEarlyLoss` exported), `apps/server/src/domain/ib/settle.ts` (`settleByHand`: after the cycle-end step, `earlyLostDates(parts, then, cycle)` without `day`, unless `acceptEarlyLoss`), `apps/web/src/components/ib/useIbPendingActions.ts` (the row Confirm), `apps/web/src/components/ib/IbAssumedDialog.tsx`, `apps/web/src/components/ib/ibFillWarning.ts` (`takeProfitOtherWarning`), `apps/web/src/components/ib/IbFillDialog.tsx`, `apps/web/src/components/ib/IbFillsPanel.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/i18n/en.json`, `ko.json`
- Create: `apps/server/test/http-ib-early-lost-confirm.test.ts`, `apps/web/src/components/ib/ibFillWarningOrderDay.test.ts`, `apps/web/src/components/ib/IbPendingRowsEarlyLoss.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/writes.md` ("## The early sale that stops counting": the paths now include the single confirm and "Edit and book" (the settled day left out); "## Known limits": the remaining paths ("Confirm all", "Filled as assumed", the Telegram settles, corrections; #242)), `docs/agentic_dev/strategies/ib/pending.md` ("## A confirm books the row as a typed fill": the early-loss check), `docs/agentic_dev/strategies/ib/settles.md` ("## \"Edit and book\"": the early-loss check), `docs/agentic_dev/strategies/ib/web-entries.md` ("## The fill dialog's warnings": the order-day case; "## Confirm, reject and \"Confirm all\" on the web": the "Save anyway" step of the row Confirm and the dialog, with `IbEarlyLossStep`)

**Interfaces:**

```ts
// ibFillWarning.ts
export function takeProfitOtherWarning(
  t: Translate, days: readonly IbAssumedDayDto[], chosen: { side: string; orderKind: string; filledOn: string; shares: number; price: string },
  orderDays?: readonly { date: string; orders: readonly IbOrderDto[] }[],
): string | null
// IbFillDialogProps.orderDays?: { date: string; orders: IbOrderDto[] }[] — IbRun.tsx builds [{ date: plan.date, orders: plan.orders }, and when plan.closePendingDay: { date: closePendingDay.date, orders: closePendingDay.book ?? closePendingDay.rows }]
```

- The order-day case (no `days` entry for `chosen.filledOn`, an `orderDays` entry for it): warns when a sell order of that day that is not a take-profit has `chosen.shares` and the day's take-profit order has other shares or is absent; text `ib.fill.takeProfitOtherOrderDay` with `{ date, order: orderLineText(t, named), shares }`; `orderDays` absent → today's behaviour.
- Web key `ib.fill.takeProfitOtherOrderDay` en "On {date} the {order} was sent for the same {shares} shares, and the take-profit order is for other shares or was not sent. If this fill answers that order, choose its kind instead: as a take-profit it may be counted next to that order once the day is counted, and the shares counted twice." / ko "{date}에 같은 {shares}주로 {order} 주문을 보냈고, 익절 주문은 주식 수가 다르거나 보내지 않았습니다. 이 체결이 그 주문의 체결이라면 그 종류를 고르세요. 익절로 기록하면 그날이 반영될 때 그 주문과 함께 계산되어 주식이 두 번 계산될 수 있습니다.".
- The row Confirm and `IbAssumedDialog`: a 409 `ib-early-sale-lost` shows `IbEarlyLossStep` (its existing keys); "Save anyway" repeats the same request with `acceptEarlyLoss: true` and the cycle-end token if one was accepted (composes with `withAccept`).

**Changed assertions:** none (measured for the server; the web prop is optional).

- [ ] **Step 1: Failing tests.**

```ts
// http-ib-early-lost-confirm.test.ts
test('a single confirm that loses another day\'s early sale answers 409 ib-early-sale-lost with its dates; with acceptEarlyLoss it books', ...)
test('"Edit and book" that loses another day\'s early sale answers 409; with acceptEarlyLoss it books', ...)
test('"Edit and book" of the early day itself does not ask', ...)
// ibFillWarningOrderDay.test.ts
test('a take-profit sell typed on the order day with a quarter sell of the same shares and a take-profit of other shares warns', ...)
test('the same on the day not counted yet (closePendingDay.book)', ...)
test('no warning when the take-profit order has the typed shares, when no other sell has them, or without orderDays', ...)
// IbPendingRowsEarlyLoss.test.tsx
test('a row Confirm answered ib-early-sale-lost shows the step; Save anyway sends acceptEarlyLoss', ...)
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement** and the docs (`wc -c docs/agentic_dev/strategies/ib/web-entries.md` ≤ 25,600; it has about 2.6 KB of room: keep the additions under 1,400 bytes).
- [ ] **Step 4:** typecheck, `bun test`, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: IB early-loss check on the single confirm and Edit and book; the take-profit warning on the order day"`

---

### Task 11: A log row belongs to the cycle it was written for (decision 10; 161.26)

**Files:**
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbLogLight.cycleSeq`), `apps/server/src/db/repos-ib.ts` (`listLight`), `apps/server/src/domain/ib/log-light.ts` (new `loggedSeq`), `apps/server/test/ib-fakes.ts` (`listLight`; `loggedSeq` joins the existing `log-light` import: the file stays at 300 lines), `apps/server/src/domain/ib/day-log.ts` (`cycleOfLog`, `logStanding`), `apps/server/src/domain/ib/cycle-days.ts` (`lightsOfCycle`), `apps/server/src/domain/ib/cycle-day-detail.ts` (`cycleDayDetail`), `apps/server/src/domain/ib/log-check.ts` (`checkLog`), `apps/server/test/ib-log-light-cases.ts`
- Create: `apps/server/test/ib-cycle-days-seq.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/day-log.md` ("## The reads of the log" and "## The log check": `cycleOfLog` by the row's `cycleSeq`, else the date; Code adds `loggedSeq`), `docs/agentic_dev/strategies/ib/cycle-view.md` ("## A cycle's days and a day's head row": a date can be in two cycles' lists; a day's detail lists only the asked cycle's rows)

**Interfaces:**

```ts
// repo-types.ts
export interface IbLogLight { id; tradeDate; kind; at; /** The state's integer cycleSeq, null when it holds none. */ cycleSeq: number | null; stateKind; reverseDay; t; refPrice; refSource; lastClose }
// log-light.ts
export function loggedSeq(stateJson: string): number | null // JSON.parse(stateJson).cycleSeq when an integer, else null (a parse error is null)
// day-log.ts
export const cycleOfLog: <C extends { startDate: string; seq: number }>(cycles: readonly C[], row: { tradeDate: string; cycleSeq: number | null }) => C | undefined
// the cycle with row.cycleSeq when one exists, else the last started on or before row.tradeDate, else the first
export function logStanding(r: Pick<IbDayLogRow, 'tradeDate' | 'engineVersion' | 'stateJson'>, ctx: IbLogContext): Pick<IbLogDto, 'checkable' | 'laterSplits'>
```

- `listLight` (DB): `cycleSeq: CAST(<stateField('$.cycleSeq', 'INTEGER')> AS SIGNED)`, `Number(...)` or null.
- `cycleDayDetail` keeps the date's rows whose `cycleOfLog(parts.cycles, { tradeDate, cycleSeq: loggedSeq(r.stateJson) })` is the asked cycle; `checkLog` reads the row's cycle the same way.

**Changed assertions** (intent: the light row carries `cycleSeq`):
- `ib-log-light-cases.ts` "listLight reads kind, reverseDay, t, ref and lastClose of the state" :20: the expected row gains `cycleSeq: 1`; "listLight answers nulls for a state that is not JSON …" :39: `NONE` gains `cycleSeq: null` (runs on the fake and, in the DB suite, on MariaDB through `db-ib-log-light.test.ts`).

- [ ] **Step 1: Failing tests** (`ib-cycle-days-seq.test.ts`):

```ts
test('a skipped row of cycle 1 dated M lists under cycle 1 and is not checkable; cycle 2\'s rows of M stay with cycle 2', ...)
test('the day detail of cycle 2 for M lists only cycle 2\'s rows; of cycle 1 only cycle 1\'s', ...)
test('a row with no cycleSeq keeps the date rule', ...)
test('a row whose cycleSeq names no cycle keeps the date rule', ...)
```

- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed changes, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "fix: an IB log row belongs to the cycle it was written for"`

---

### Task 12: The warning's same-day and leaves lines (decisions 8 and 9's texts; D3, 139.7, 167.5)

**Files:**
- Modify: `packages/telegram/src/ib-cycle-end.ts` (`renderIbCycleEnds`, `IbCycleEndView.leaves`), `packages/telegram/src/i18n-ib-assumed.ts`, `apps/server/src/wire/ib-actions.ts` (`cycleEndReply` passes `leaves`), `apps/web/src/components/ib/IbCycleEndDialog.tsx`, `apps/web/src/i18n/en.json`, `ko.json`, `packages/telegram/test/ib-cycle-end.test.ts`, `apps/server/test/wire-ib-actions-ends.test.ts`, `scripts/e2e-ib-assumed-end.ts`
- Create: `apps/web/src/components/ib/IbCycleEndDialogLines.test.tsx`, `packages/telegram/test/ib-cycle-end-lines.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/telegram-buttons.md` ("## A press that would end the cycle …": the same-day and leaves lines), `docs/agentic_dev/strategies/ib/web-entries.md` ("## A write that can end a cycle": the two lines), `docs/agentic_dev/strategies/ib/writes.md` ("## Known limits": the D3 lock-out: a buy dated the sell-out's day typed after the accepted end answers 422 `ib-cycle-closed` once the cycle is record-locked or k+1 opened, and the books differ from the broker by it; the warning line is the only guard)

**Interfaces:**
- `renderIbCycleEnds` lines: [changed], head, [books line, days], [`ib-cycle-ends-leaves` with `{ dates: leaves.join(', '), seq }` when `leaves` is not empty], `ib-cycle-ends-same-day` with `{ date: prevTradingDay(endsOn), seq }`, ask. `IbCycleEndView.leaves?: string[]`.
- `IbCycleEndDialog`: before the buttons, `ib.cycleEnd.leaves` (data-testid `ibCycleEndLeaves`, only when `end.leaves` is not empty; dates through `isoDate`, joined with ", ") then `ib.cycleEnd.sameDay` (data-testid `ibCycleEndSameDay`, `{ date: isoDate(prevTradingDay(end.endsOn)), seq }`; `prevTradingDay` from `@st/calendar`, already a web dependency).
- Texts (verbatim): `ib-cycle-ends-same-day` en "Book every other fill of {date} before you confirm: once cycle {seq} has ended, no fill of {date} or earlier can be added." / ko "확인하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다."; `ib-cycle-ends-leaves` en "Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with \"Edit and book\" on the run page." / ko "{dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 런 페이지의 \"수정 후 기록\"으로 그날 체결된 것을 기록하세요."; `ib.cycleEnd.sameDay` en "Book every other fill of {date} before you accept: once cycle {seq} has ended, no fill of {date} or earlier can be added." / ko "수락하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다."; `ib.cycleEnd.leaves` en "Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with \"Edit and book\" on the Pending tab." / ko "{dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 확인 대기 탭의 \"수정 후 기록\"으로 그날 체결된 것을 기록하세요.".

**Changed assertions** (intent: the warning says to book the day first):
- `packages/telegram/test/ib-cycle-end.test.ts` "head, the books line and one line per day …" :14 (en) and :21 (ko): the expected lines gain `t('ib-cycle-ends-same-day', lang, { date: prevTradingDay(head.endsOn), seq: head.seq })` before the ask; "renderIbCycleEnds with an empty book has no books line" :31: `[head, ask]` → `[head, sameDay, ask]`.
- `wire-ib-actions-ends.test.ts` "ib:s: whose answer ends the cycle asks …" :81: `toHaveLength(2)` → `toHaveLength(3)`.
- Smoke `scripts/e2e-ib-assumed-end.ts` :95–:99: `warning` gains `t('ib-cycle-ends-same-day', 'en', { date: A(9), seq: 1 })` before `ib-cycle-ends-ask` (count stays 1500).

- [ ] **Step 1: Failing tests:** `ib-cycle-end-lines.test.ts`: the same-day line (en, ko; `{date}` is the trading day before `endsOn` across a weekend and a holiday), the leaves line only with leaves (`2026-12-10, 2026-12-11`); `IbCycleEndDialogLines.test.tsx`: the two lines' texts, no leaves line for `leaves: []`.
- [ ] **Step 2:** expected FAIL.
- [ ] **Step 3: Implement**, the listed changes, the smoke, the docs.
- [ ] **Step 4:** typecheck, `bun test`, the smoke (1500); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: the IB cycle-end warning says to book the day first and names orders sent past the end"`

---

### Task 13: #223's remaining minors (m1, m3, m6, m8, m9)

**Files:**
- Create: `apps/server/test/ib-repo-case-rows.ts` (m1: `newRun`, `newCycle` moved here), `apps/server/test/http-ib-owner-split-remove-ended.test.ts` (m9)
- Modify: `apps/server/test/ib-reverse-repo-cases.ts`, `apps/server/test/ib-settle-repo-cases.ts`, `apps/server/test/ib-settle-repo-cases-closing.ts`, `apps/server/test/ib-reverse-repo-cases-price.ts` (import from `./ib-repo-case-rows`), `apps/web/src/components/ib/IbPendingRowsKeepHeld.test.tsx` (m6: the literal `{ label: 'as-expected', kind: 'main', marked: false }` at :35 → the shared constant of `apps/web/src/testing/ibPending.ts` that holds it, or a new exported `SEEN_AS_EXPECTED_MAIN` there), `apps/web/src/components/ib/IbPendingRowTable.tsx` (m8: no `booksNoKindSettles` line on a `cycleClosed` row)
- Create (m8 test): `apps/web/src/components/ib/IbPendingRowTableClosed.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web-entries.md` (m8, one clause in "## A waiting row's cells and its edit dialog"); `docs/agentic_dev/testing/` only if a `Code:` line names `newRun`/`newCycle`'s file (`grep -rn "ib-reverse-repo-cases" docs/agentic_dev`).

**Interfaces:** `export const newRun: (over?: Partial<NewIbRun>) => NewIbRun`, `export const newCycle: (runId: number, seq: number, over?: Partial<NewIbCycle>) => NewIbCycle` (bodies moved unchanged).

**Changed assertions:** none. m3: nothing removed (see "cannot be built as written" 1). m10: fixed by G3.

- [ ] **Step 1: Failing tests:** `http-ib-owner-split-remove-ended.test.ts`: removing an owner's split of a run whose latest cycle has ended (record-locked) answers 422 `ib-cycle-closed` and removes nothing; `IbPendingRowTableClosed.test.tsx`: a `cycleClosed` row with `settledByHand` false and a `booksNoKindSettles` case shows no such line.
- [ ] **Step 2:** expected FAIL (m8); m9 may pass at once (it pins existing behaviour; say so in the commit body).
- [ ] **Step 3: Implement** m1, m6, m8.
- [ ] **Step 4:** typecheck, `bun test`, the DB suite (m1 moves DB-shared cases); expected PASS.
- [ ] **Step 5: Commit.** `git commit -m "refactor: #223's minors: shared repo-case rows, a shared seen constant, no settle line on a closed row, the removal's ended test"`

---

### Task 14: The smoke: the one-step end, the fraction's cash and the split bound

**Files:**
- Create: `scripts/e2e-ib-oneshot.ts` (`checkOneStepEnd(c, dayDeps, http, sent)`, ticker IBOS), `scripts/e2e-ib-fraction-end.ts` (`checkFractionEnd(c, dayDeps, http, sent)`, ticker IBFE)
- Modify: `scripts/e2e-ib-stories.ts` (calls both after `checkIbSplitAmend`), `docs/agentic_dev/testing/e2e-ib.md` (two new sections "## IBOS: a sell-out over assumed buys asks once" and "## IBFE: a fraction's cash ends the cycle that held it", each with `- Files:`, `- Code:`; the step list), `docs/agentic_dev/testing/e2e-ib-more.md` ("## IBFV": the parenthetical "built so because a sell-out that needs the shares of still-assumed buys answers `ib-settle-first`" goes; nothing added)

**Interfaces:** each story on `makeIbKit(c, dayDeps, http, sent, { ticker, name, closes, splits? })` and the kit's `acceptEnd` (Task 1).

- IBOS: day 1 a typed buy; days 2 and 3 the 04:30 job sends the orders and their closes fill the buys as assumed (no settle); day 4 at 10:00 a typed sell of every share held with the assumed buys → 409 `ib-cycle-ends` whose `book` lists days 2 and 3 with the assumed buys and a 12-hex `token`, nothing written; the same with the token → 201; the two days' fills are booked with source `assumed`, both days marked `assumed`, `lastSettle.how === 'close'`; the next order day's job opens cycle 2 on those books.
- IBFE: a run with 9 shares (day 1); the provider's 1-for-10 split dated day 2 (the kit's `splits`); `POST /corrections` `{ kind: 'manual', effectiveOn: day 2, shares: 0, amountCents: 1234 }` → 409, with the token 201; `GET /cycles`: cycle 1 `realizedCents` = 1234 less the 9 shares' cost and `ended`, cycle 2 `poolCents` includes the 1234; `GET /corrections` row `cycleSeq` 1; a second `manual` with cash dated day 2 → 422 `ib-end-morning-closed`; `POST /splits` dated the day before day 1's fill → 422 `{ error: 'ib-split-before-fills', earliest: <day 1> }`.

**Changed assertions:** none existing. Added: the two stories.

- [ ] **Step 1:** write the stories; run the smoke; expected `e2e OK — N assertions passed`, N > 1500; record N for Task 16.
- [ ] **Step 2:** typecheck, `bun test` (docs checker); expected PASS.
- [ ] **Step 3: Commit.** `git commit -m "test: the smoke: a sell-out over assumed buys asks once; a fraction's cash ends the cycle that held it"`

---

### Task 15: The demo seed

**Files:** none changed (measured 195/195 under the prototype).

- [ ] **Step 1:** `docker exec st-mariadb-test mariadb -uroot -ptest -N -e "SHOW DATABASES LIKE 'st_demo_ib_g8'"`; expected empty (otherwise stop and ask).
- [ ] **Step 2:** `bun run --cwd apps/web build`, then from the repo root `bun scripts/demo-seed.ts st_demo_ib_g8 --at 2026-11-30T10:00:00-05:00`; expected `195 checks passed`. A failing check: stop and ask.
- [ ] **Step 3:** `docker exec st-mariadb-test mariadb -uroot -ptest -e 'DROP DATABASE IF EXISTS st_demo_ib_g8'`; expected `SHOW DATABASES LIKE 'st_demo_ib_g8'` empty. No other database is touched.
- [ ] **Step 4:** Nothing to commit; the result goes into Task 16's followups.

---

### Task 16: The design record, the followups and the closing list

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one row: "G8: cycle boundaries (closes #223; 139.3, 139.5, 139.7, 167.5–167.7, 161.26, 200.18)" | `docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` | `docs/superpowers/plans/2026-12-08-ib-cycle-bounds.md` | `docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md` (read before a deploy: the pre-deploy query) | the topic links: the token ([writes](writes.md#a-write-that-ends-the-cycle)), the one-step end, every read opens the cycle ([states](states.md#cycle)), the end-morning correction ([splits](splits.md#a-correction-dated-the-end-morning)), the split bound, the log rows' cycle)
- Create: `docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`

- [ ] **Step 1: The followups file** (sections as G7's):
  - **Deploy notes** (the spec's): no migration; server, web, bot and the Telegram package change; no `IB_ENGINE_VERSION` change; **before the deploy** run on production `SELECT c.run_id, c.id, c.kind, c.effective_on FROM ib_corrections c JOIN ib_cycles y ON y.run_id = c.run_id AND y.seq > 1 AND y.start_date = c.effective_on WHERE c.kind IN ('split', 'manual');` and, for each row, check whether the cycle before held shares before that day: no row (expected), or none that held: deploy; otherwise stop (that cycle's pool lacks the cash) and the owner decides; a web page open across the deploy sends a bare `true` and gets the warning again (reload); a Telegram Confirm sent before the deploy gets the warning again with a new button; the dashboard and `/status` take each IB run's lock in turn; the Korean of every new text goes to #224.
  - **Where the build departs from the design:** "Where the spec cannot be built as written" 1 to 11, one line each, and the Builder's calls (`openedParts`'s fallback, Telegram's unworded end-morning refusal).
  - **Known limits:** the spec's "Left open" (D3's lock-out; early loss on "Confirm all", "Filled as assumed", the Telegram settles and corrections, and #242; the Cycles tab lists day M under k+1 while the correction counts in k; waiting rows on the G5 book days do not block; owner splits stored before the bound; the candle job's pre-checks read unopened), plus: cycle 1's `laterSplits` still lists the split of M whose answer now counts in it (measured under the prototype; read-only).
  - **For G10:** 223.4 and N4 (removing an owner's split and the merge check only the active and paused runs), next to 139.6 and #153; also in the leftovers issue G8 opens for G10.
  - **Measured:** this plan's blast-radius tables, the smoke's count (Task 14), the demo seed's 195/195 (Task 15).
  - **The PR's closing list, with evidence:** **#223 closes**: 223.1 (Task 6 `ib-booking-one-step-end.test.ts`, smoke IBOS), 223.2 and N3 (Tasks 1 to 3: `http-ib-cycle-end-token.test.ts`, `wire-ib-actions-token.test.ts`, `useCycleEndAcceptToken.test.tsx`), 223.3 (Task 9 `ib-settle-undo-predict.test.ts`), 223.5 (Task 8 `http-ib-owner-split-bound.test.ts`, smoke IBFE), 223.6 fixed by G2 (`apps/server/src/domain/ib/owner-split.ts` + `apps/server/src/db/repos-price-splits.ts` `recordOwner`, one transaction), 223.7 (Task 10), 223.8 (Task 4 `ib-pending-list-open.test.ts`), m1, m2, m4 to m9 (Tasks 3, 4, 13), m3 already gone (no such test), m10 fixed by G3 (`apps/server/test/price-split-fakes.ts`); 223.4 moves to G10. **#139 stays open**: 139.3 done (G2's cash, Task 7's attribution, smoke IBFE), 139.5 (Task 4 `http-ib-cycles-open.test.ts`), 139.7 decided (Task 12's line, the known limit); keeps 139.6 (G10). **#167 stays open**: 167.5 (Tasks 1 and 12), 167.6 (Task 4), 167.7 obsolete and N2 (Task 5); keeps 167.4 (G10). **#200 stays open**: 200.18 closes (Task 10 `ibFillWarningOrderDay.test.ts`); keeps 200.10 (G12). **#161 stays open**: 161.26 checked off (Task 11).
- [ ] **Step 2:** typecheck, `bun test` (the docs checker); expected PASS; `wc -c docs/agentic_dev/strategies/ib/history.md` under 25,600.
- [ ] **Step 3: Commit.** `git commit -m "docs: the design record and followups of the IB cycle boundaries (G8)"`

---

## Self-review

- **Spec coverage:** decision 1 (Task 6; smoke IBOS), 2 (Tasks 1 server, 2 Telegram, 3 web), 3 (Task 9), 4 (Task 10), 5 (Task 4), 6 (Task 5), 7 (Task 7; smoke IBFE; deploy query in Task 16), 8 (Task 12's line and limit), 9 (Task 1 data, Task 12 lines), 10 (Task 11), 11 (Task 8; smoke IBFE), 12 (Task 16's followups and the history row), 13 (m2, m7 Task 4; m4, m5 Task 3; m1, m3, m6, m8, m9 Task 13; m10 noted); the Texts tables (Tasks 2, 3, 6, 7, 8, 9, 10, 12); the agent docs list (each task's Docs line); the smoke (Tasks 1, 2, 12, 14).
- **Type consistency:** `IbEnds`, `endToken`, `acceptsEnd`, `cycleEndsError`, `IbWriteAccept { acceptCycleEnd?: true | string; acceptCycleEndOn? }` (1, 2, 6); `settleFirstEnd(…, waitingDays)`, `guardWrite`, `IbBookDeps` (6, 10); `openedParts`, `listIbPendingPlaced(…, parts?)` (4); `heldOnMorning`, `correctionCycleOf`, `cycleOfCorrection`, `correctionDto(c, parts, …)`, `refuseEndMorning` (7); `earliestSplitDay`, `IbSplitTooEarlyError` (8); `undoRefusal`, `lastSettleView(parts, row, target)` (9); `loggedSeq`, `cycleOfLog(cycles, row)`, `IbLogLight.cycleSeq` (11); web `IbAccept`, `IbCycleEndDto.token/leaves`, `withAccept((acceptCycleEnd: string | undefined) => …)`, `IbCycleEndDialog.changed` (3, 12).
- **Proportion:** sketches only for the token, the confirm-all acceptance, `settleFirstEnd`, the end-morning attribution and the split bound; every other step is a signature, a rule, its tests and the spec's texts.
