# Shared: Run split holds
Scope: the split hold of a mean reversion (MR) or Value Rebalancing (VR) run: the tables that keep the owner's answers and the questions asked, their repository and fakes, the settings key that says from which day a split can hold a run, the rule of which splits hold a run, the pre-fill and the closes read through an answer. Infinite Buying is not part of it.
Read with: [What an answer does to the books](run-split-holds-books.md), [The answer, the take-back and the routes](run-split-holds-answer.md), [Telegram and the jobs](run-split-holds-jobs.md), [the web](run-split-holds-web.md), [splits.md](splits.md), [split-calendar.md](split-calendar.md), [settings.md](settings.md), [migrations.md](migrations.md).
Main code: `apps/server/src/db/schema-run-splits.ts`, `apps/server/src/db/repos-run-splits.ts`, `apps/server/src/domain/run-split-types.ts`, `apps/server/src/domain/run-split-hold.ts`, `apps/server/src/domain/run-split-prefill.ts`, `apps/server/src/wire/split-hold-from.ts`

## The answers and asks tables
Two shared tables (migration `0044`). `run_split_answers` has one row per run and split day: `id`, `run_id` (a `strategy_runs` id), `ticker`, `effective_on` (the split's day), `numerator` and `denominator` (the ratio answered; for `none` the listed one), `kind` (`confirmed`, `edited`, `none` or `auto`), `shares_after` (INT, null for `none`), `cash_in_lieu_cents` (BIGINT, default 0), `shares_before` (INT, the balance the pre-fill was computed from), `state_before` (MEDIUMTEXT, MR only: the bucket layout and cash the answer replaced, kept for the take-back) and `created_at`; the unique index `run_split_answers_run_day_idx` on (`run_id`, `effective_on`) lets a run answer a split once. `run_split_asks` has one row per run and split day (primary key `run_id`, `effective_on`; `asked_at`): the question was sent. No row of either table is ever written by a fill, an order or a cycle, and no stored fill, order or cycle row is rewritten by an answer.
- Code: `apps/server/src/db/schema-run-splits.ts` (`runSplitAnswers`, `runSplitAsks`), `apps/server/src/db/schema.ts` (`export *`)
- Tests: `apps/server/test/migration-sql-run-splits.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 3)

## runSplitRepo
`runSplitRepo` (`RunSplitRepo`, from `getRunSplitRepos`, on the repositories object and on `HttpRepoSurface`) has six calls. `listForRun(runId)` answers the run's answers ascending by `effective_on`, then `id`, with `createdAtMs` (epoch milliseconds, read by the database as `unix_timestamp(created_at) * 1000`, so the connection's time zone does not matter). `insert` answers the new id; a second answer for the same run and day throws `DomainError('split-answered')`. `insertWithState(row, state, ledger)` is `insert` plus, in one transaction, the run's state (`saveStateWith`, exported by `repos-mr-runs.ts`) and the ledger row `ledger(answerId)` (none for null): any failure leaves no answer, no ledger row and the old state; the fake takes a `run.write` hook (`runWriteOver`: the ledger row, then the state, as the real repository does, and the ledger row taken back when the state fails; the HTTP, booking, capture and day fixtures all pass it). `remove(runId, id)` is true when that run's answer was deleted. `asked(runId, effectiveOn)` and `markAsked` read and write `run_split_asks`; `markAsked` is idempotent. `makeRunSplitFake` is the in-memory copy with the same contract (`answers` and `asks` are its tables).
- Code: `apps/server/src/db/repos-run-splits.ts` (`getRunSplitRepos`), `apps/server/src/db/repos-mr-runs.ts` (`saveStateWith`), `apps/server/src/domain/run-split-types.ts` (`RunSplitRepo`, `RunSplitAnswerRow`, `NewRunSplitAnswer`, `SplitAnswerKind`), `apps/server/src/domain/repo-types.ts` (`RunSplitRepo`), `apps/server/src/http/app.ts` (`HttpRepoSurface`)
- Tests: `apps/server/test/db-run-splits.test.ts`, `apps/server/test/run-split-fakes.test.ts`, `apps/server/test/run-split-fakes.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 3)

## splitHoldFrom: the first day a split can hold a run
`splitHoldFrom` is a `settings` key holding a New York day. `ensureSplitHoldFrom(settingsRepo, todayEt())` runs in `main` right after the repositories are built and writes today's day only when the key is absent, so the first start after the deploy sets it and later starts leave it (an empty stored value counts as present). A failure to read or write is logged (`[main] could not store splitHoldFrom:`) and never stops the start. A split dated before the key holds no run: there is no back-fill of splits before the deploy.
- Code: `apps/server/src/wire/split-hold-from.ts` (`ensureSplitHoldFrom`), `apps/server/src/domain/run-split-types.ts` (`SPLIT_HOLD_FROM`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/split-hold-from.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (call C2)

## Which splits hold a run
`applyingSplits` lists the splits that apply to a run, oldest first; `splitHoldOf` answers the oldest one without an answer (`HeldSplit`: `effectiveOn`, ratio, `recorded`, `source`), null when none. A closed run, a missing `splitHoldFrom`, a split whose trading day (`tradingDayOf`: the day, or the next trading day) is before `splitHoldFrom`, and a split dated on or before the run's creation day (`createdAt` day) apply nothing; a paused run is held like an active one. A split row of either source counts (`recorded` is true only for a provider row) when its trading day is on or before today. A calendar entry counts only when open (`isOpen`), both ratio parts are whole numbers of at least 1, its trading day is on or before today and no split row is near it (`answeredBy`), so a row and an entry near each other are one split: the row's day and ratio (a row dated after today applies nothing, yet it answers a near entry, so neither holds until the row's day). An answer covers a split when its day is `near` the split's trading day (three trading days either way), whatever its ratio (`answerFor`). `loadSplitHold` reads the ticker's splits and entries, the settings and the run's answers afresh and answers the hold with the answers and splits it read.
- Code: `apps/server/src/domain/run-split-hold.ts` (`applyingSplits`, `splitHoldOf`, `answerFor`, `tradingDayOf`, `loadSplitHold`, `HeldSplit`, `SplitHoldRun`, `SplitHoldRepos`)
- Tests: `apps/server/test/run-split-hold.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 1, calls C1, C10)

## The pre-fill
`splitPrefill` gives the answer the owner confirms: `sharesAfter` is `floor(sharesBefore * n / d)` and the cash in lieu is the fraction `(sharesBefore * n mod d) / d` of a share at the last close in the new terms, in whole cents, half up (`roundDiv`). A close dated before the split that the provider has not recorded is in the old terms and is multiplied by d / n first; no close gives 0 cash. The arithmetic lives in `@st/core`: `splitFigures` takes a close in the old terms (converted by before / after, so `n` is the After part and `d` the Before part), `splitFiguresAtNewPrice` takes a price already in the new terms (a recorded close), and `averageAfterSplit` gives an average cost in the new terms (old average x before / after, half up); `splitPrefill` decides whether the close is in the old terms and calls one of the first two.
- Code: `apps/server/src/domain/run-split-prefill.ts` (`splitPrefill`), `packages/core/src/split-figures.ts` (`splitFigures`, `splitFiguresAtNewPrice`, `averageAfterSplit`)
- Tests: `apps/server/test/run-split-prefill.test.ts`, `packages/core/test/split-figures.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 3, call C2)

## Closes through an answer
`closeThroughAnswers` puts a stored close into the terms of a day: for each answer that is not `none`, has no provider row near its day and satisfies `close.date < effectiveOn <= day`, the close is multiplied by d / n (the owner case of `ibCloseAt`).
- Code: `apps/server/src/domain/run-split-prefill.ts` (`closeThroughAnswers`)
- Tests: `apps/server/test/run-split-prefill.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (call C9)

## Telegram and the jobs
What an answer does to the books: [Run split holds: what an answer does to the books](run-split-holds-books.md). The answer, the take-back and the routes: [Run split holds: the answer, the take-back and the routes](run-split-holds-answer.md). The web (the banner, the list badge, the client): [Run split holds: the web](run-split-holds-web.md). The question and its buttons, a press, `/status` and `/orders`, the jobs (the morning plan, the VR step, the recorder step, the re-send after an answer): [Run split holds: Telegram and the jobs](run-split-holds-jobs.md).

## Known limits
- C9: a provider that adjusted its daily prices before reporting the split is read through the answer twice for a day.
- C10: an answer for a calendar day the provider records elsewhere keeps its day; fills between the two are on the wrong side until re-answered.
- A VR cycle opened between the split's day and the hold keeps the V computed from old shares and that morning's close.
- C5: an MR bucket closed with no whole share reads as a loss in its tranche; the run's total is right.
- After an edited VR answer the ladder's sold count (n/d) and the cycle's rungs (after/before) can differ by about one rung.
- A take-back's state, ledger and cancel writes, and the cancel and the save of `planMrAfterSplitAnswer`, are not one transaction (an answer's are): a crash between them leaves a difference between the state and the ledger that Recalc repairs (it books the difference as an `adjust` ledger row). The question can repeat once after a crash between send and mark.
- Followups: `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md`.
