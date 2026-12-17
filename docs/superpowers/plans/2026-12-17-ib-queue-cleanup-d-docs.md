# IB queue cleanup, PR D: principles P1 to P4 and the README draft Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Write the four principles P1 to P4 into the "Known limits" of their owning topic files, so that about 48 queue items close against them, and draft the owner's `README.md` update (call C-d): the six stale spots plus the Pending tab as #296 and PR A leave it.

**Architecture:** Docs only. Tasks 1 to 4 each rewrite one topic file's `## Known limits` (one principle each, a lead paragraph plus one line per case, every line linking its followups file or the topic file that owns the fact). Tasks 5 and 6 edit `README.md`, the owner's document, from the fact lists below; the owner reviews them in the PR.

**Tech Stack:** Markdown; the agent-docs checker `scripts/agentic-docs.test.ts` (Bun).

**Spec:** `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (Cluster 6, call C-d, the order of work), with `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md` (every item's disposition).

## Global Constraints

- Docs only: no file under `apps/`, `packages/` or `scripts/` changes. Files touched: `docs/agentic_dev/strategies/ib/assumed.md`, `docs/agentic_dev/strategies/ib/telegram.md`, `docs/agentic_dev/shared/runs-and-locks.md`, `docs/agentic_dev/strategies/ib/splits.md`, `README.md`.
- English only; no Hanzi or Cyrillic anywhere. Korean is not touched.
- Topic files: present tense, no history; a Known limits item is one line; every backticked path is repo-root relative and exists; a Markdown link between docs is relative to the linking file and its anchor exists.
- Size caps: a topic file at most 25600 bytes. Current sizes: `assumed.md` 16468, `telegram.md` 17529, `runs-and-locks.md` 10450, `splits.md` 12127; none comes near the cap.
- One home per fact: a principle line names a case and links the Known limits that already owns it; it restates a fact only where no agent doc holds it yet (then that line becomes its home).
- `README.md` is the owner's document: second person ("you"), his existing headings kept, no agent-doc jargon (no symbol names; catalog texts quoted in English as the app shows them). The PR says the README commit is a draft for his review.
- Tasks 5 and 6 start only after PR A and PR C have merged to `main` and this branch is rebased on it; their facts below are stated as A and C leave the app. Before writing, check each quoted text against the catalogs then on `main` (`packages/telegram/src/i18n-ib*.ts`, `apps/web/src/i18n/en.json`).
- The design-record line in `docs/agentic_dev/strategies/ib/history.md` is not part of this plan (one line for the whole cleanup, added by the controller with the last PR).
- Commit style `docs: ...`; the controller commits.

## Review Focus

1. **A fact dropped while lines are merged.** Every fact of a replaced Known limits line must appear in the new block (or in the file it links). Each of Tasks 1 to 4 has a step that ticks the old lines off one by one.
2. **A conflict with PR A on `assumed.md`.** PR A rewrites the "single confirm" wording; if it merged first and touched the Known limits line "A confirm, a settle or a correction ...", keep the block of Task 1 as written here (it already names only the paths that do not ask). Task 1 checks it.
3. **An anchor that does not resolve.** Every `#known-limits` link points at a file that has that heading; Tasks 1 to 4 list the targets, and the checker fails on a bad one.
4. **README text that describes the app before PR A or PR C.** Tasks 5 and 6 run after both merge and check each quoted text against the catalogs.
5. **README stale phrases left behind elsewhere in the file.** Tasks 5 and 6 end with a grep for each stale phrase over the whole file, expecting none.

## What each principle covers

| Principle | File | Old Known limits lines it replaces | Decisions items | Followups files linked |
| --- | --- | --- | --- | --- |
| P1 Assumed fills are placeholders | `docs/agentic_dev/strategies/ib/assumed.md` | all nine (see Task 1) | #251.2, #251.3, #251.4, #251.6, #249.3, #249.7, #249.8, #249.10, #249.12, #249.13, #242.2, #242.4, #242.6, #228.7, #200.15, #200.17; the manual line for #244.2, #260.6, #242.5 | `2026-11-30-ib-assumed-fills-followups.md`, `2026-12-01-ib-candles-in-use-followups.md`, `2026-12-04-ib-fills-vs-assumed-followups.md`, `2026-12-07-ib-assumptions-followups.md`, `2026-12-09-ib-safe-candles-followups.md` |
| P2 Telegram is best effort | `docs/agentic_dev/strategies/ib/telegram.md` | the claims line (kept, reworded, linked to P3); the candle-step line kept as it is | #251.8, #249.9, #249.11, #242.7, #240.1, #240.3, #240.4, #240.9, #225.3, #225.5; the manual lines for #240.2, #225.4, #238.1 | `2026-12-01-ib-candles-in-use-followups.md`, `2026-12-07-ib-messages-followups.md`, `2026-12-07-ib-assumptions-followups.md` |
| P3 One server, one owner | `docs/agentic_dev/shared/runs-and-locks.md` | the one line (the per-process lock) | #251.7 (call C-h), #249.4, #249.5, #242.3, #238.2, #228.12a, #228.12b | `2026-12-06-ib-split-mornings-followups.md`, `2026-12-07-ib-assumptions-followups.md` |
| P4 Rare split oddities are the owner's to answer | `docs/agentic_dev/strategies/ib/splits.md` | none (the file has no Known limits yet) | #247.4, #247.11, #244.6, #238.3, #238.6, #236.1 (call C-e), #236.5, #236.9, #228.9, #228.14 | `2026-12-06-ib-split-recorder-followups.md`, `2026-12-06-ib-split-mornings-followups.md`, `2026-12-08-ib-closed-record-followups.md` |

Not covered by P1 although the decisions file says "Accept P1": #221.4a (`ibBudgetCents` answers a negative cash as it is) and #221.12 to #221.15 (#206's removal-day window, T rounded at sells, one fee rate per cycle, the strict price line) are engine limits, not assumed-fill limits; #221.13 to #221.15 already stand in `docs/agentic_dev/strategies/ib/engine.md` ("Known limits"). They close as plain Accept; P1's text does not name them. Likewise #225.5 (a ticker with no price asked once per pass and candle run, `docs/agentic_dev/strategies/ib/reference.md`) is a provider-request limit; P2 does not name it.

---

### Task 1: P1 in `assumed.md`

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/assumed.md` (the whole `## Known limits` section, the file's last section)

**Interfaces:**
- Produces: the heading `## Known limits` of `assumed.md` stays (anchor `#known-limits`).

- [ ] **Step 1: Replace the section's nine lines with this block, exactly**

```markdown
## Known limits
Assumed fills are placeholders (principle P1 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): the app assumes from the stored closes, highs and candles only until the owner settles the day from his broker. Where those prices leave a case open, the day reads `uncertain` or is flagged, or the books carry the assumption as it stands, and the owner books the day ("Edit and book", a typed fill, or a screenshot row on the Pending tab). No case below gets more logic; one is reopened only when settling the day cannot fix it.
- What the candles cannot tell: a candle's high at the price is taken as a fill; the window starts with the half hour the orders were written in, before the owner placed them, and an undelivered row (delivery `none`) opens a window as a delivered one does; a day with candles for only part of it, a stopped ticker and the winter 19:00 and 19:30 candles of a day not collected live leave a price in the missing part `uncertain` (the coverage side is G11): [the candles-in-use followups](../../../superpowers/followups/2026-12-01-ib-candles-in-use-followups.md#known-limits).
- What the candle guard cannot tell: a rise of 40% or a fall of about 29% or more within a day (`differs`, either way: a real crash or spike, a leveraged ETF's crash day with a real sale included) looks like a change of terms, so the day is judged without its candles and its early sale does not count until its close is stored; a dropped day is told only in the server log, and its rows are judged by the daily high whatever their time, even a high reached before a row was sent; a ticker's first session has no previous close, so a day with no stored close and candles on other terms is used: [the G11a followups](../../../superpowers/followups/2026-12-09-ib-safe-candles-followups.md#known-limits).
- What the stored closes cannot tell: a close can be late, missing, stored at 17:00 on a half day or corrected after the day was settled, and only the log names a changed close ([the closes' limits](../../shared/prices-and-closes.md#known-limits)).
- What moves after a day is judged: partial fills are not modelled; which assumed day gives way is a rule, not a search (a newer day is flagged though an older one was the cause; two fills that fit only together can both be dropped); an assumption that moves without changing today's orders is told only by the next orders message: [the assumed-fills followups](../../../superpowers/followups/2026-11-30-ib-assumed-fills-followups.md#known-limits).
- A changed close or high resends today's orders only through a day the owner has not settled, so a settled day's change sends nothing even when it moves today's orders by another path (the last close in the message, reverse mode's star price); the withdrawn take-profit line can blame "corrected price data" for later regular candles, follow a 17:00 high that differs slightly, come twice when a candle run and a close write race, and needs a placed take-profit on the newest row; a `misfit` day keeps its `take-profit` mark, so fixing the fills later does not tell the line again: [the G7 followups](../../../superpowers/followups/2026-12-07-ib-assumptions-followups.md#known-limits).
- An automatic split merge counts booked fills only, so an unsettled assumed day between the two split days can change with no question ([split-pairs.md](split-pairs.md#known-limits)).
- A write that does not ask (Telegram's settle, "Filled as assumed", a correction) and makes an early sale stop counting is written: the Orders tab says `ib.early.misfit`, the Pending tab flags the day `misfit` with "Edit and book", and the owner rebooks that day or leaves it; no question is added: [the fills-vs-assumed followups](../../../superpowers/followups/2026-12-04-ib-fills-vs-assumed-followups.md#known-limits), [the rule](writes.md#the-early-sale-that-stops-counting).
```

- [ ] **Step 2: Tick off every old line against the new block**

The nine old lines and where each fact now stands:
1. "Partial fills ... which day gives way ... told only by the next orders message" → "What moves after a day is judged".
2. "A candle's high at the price ... window starts with the candle the orders were written in" → "What the candles cannot tell".
3. "A confirm, a settle or a correction that makes an early sale stop counting is accepted" → the last line (reworded to the paths that do not ask, owner decision 5; the press and "Edit and book" ask `early-loss`).
4. "A price reached in the half hour the orders were written ...; an undelivered row ..." → "What the candles cannot tell".
5. "A rise of 40% or a fall of about 29% ..." → "What the candle guard cannot tell".
6. "A ticker's first session has no previous close ..." → "What the candle guard cannot tell".
7. "A day with candles for only part of it ... (the coverage side is G11)" → "What the candles cannot tell".
8. "Which assumed day gives way is a rule, not a search ... reopen on a real case" → "What moves after a day is judged" (a duplicate of line 1; the lead's "reopened only when" replaces "reopen on a real case").
9. "A changed close or high resends today's orders only through a day the owner has not settled ..." → the "A changed close or high" line.

If PR A merged first and changed old line 3, the block above still stands; keep any new fact PR A added to it.

- [ ] **Step 3: Run the checker**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS. Link targets used: `prices-and-closes.md#known-limits`, `split-pairs.md#known-limits`, `writes.md#the-early-sale-that-stops-counting`, and the `#known-limits` heading of each of the five followups files.

- [ ] **Step 4: Check the size**

Run: `wc -c docs/agentic_dev/strategies/ib/assumed.md`
Expected: below 25600 (about 18000).

- [ ] **Step 5: Commit**

```bash
git add docs/agentic_dev/strategies/ib/assumed.md
git commit -m "docs: IB principle P1, assumed fills are placeholders"
```

### Task 2: P2 in `telegram.md`

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/telegram.md` (the whole `## Known limits` section, the file's last section)

**Interfaces:**
- Consumes: Task 3's `## Known limits` of `docs/agentic_dev/shared/runs-and-locks.md` (the heading already exists, so the link resolves before Task 3 too).

- [ ] **Step 1: Replace the section with this block, exactly**

```markdown
## Known limits
- The step after a candle run waits for a running morning pass with no upper bound and logs one line when it starts to wait: [the candles-in-use followups](../../../superpowers/followups/2026-12-01-ib-candles-in-use-followups.md).

Telegram is best effort (principle P2 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): a message can be lost, late, repeated or worded for the common case. Only orders messages record a delivery; the run page's Orders tab says when the day's last orders message reached no chat, and its "Resend to Telegram" sends the day's orders again ([the Orders panel](web.md#the-orders-panel), ["Resend"](morning-resend.md#resend)). No further delivery record, retry or send claim is built: each case below is the owner's to fix from the run page.
- A lost skipped-day, waiting, paused, final or split message is in the server log only; the Notices feed does not mark an undelivered message, and the cycle view's "resent {time}" does not mark delivery: [the G6 followups](../../../superpowers/followups/2026-12-07-ib-messages-followups.md#known-limits).
- A swept or timed-out `none` row may have reached the owner, so its replacement carries no replace line, and a `pending` earlier row counts as reached, so a replacement can say it replaces orders that never arrived; a failing `setDelivery` leaves its row `pending` until the next start-up sweep ([day-log.md](day-log.md#known-limits)): the same followups.
- An undelivered day is sent again only by the passes up to the cutoff, and a replacement of provisional orders is tried once, by the call that stored the price ([reference.md](reference.md#known-limits)); after that the owner presses "Resend": the same followups.
- A "Resend" in the seconds after 04:30:00, before the pass reaches the run, makes the passes skip that run's checks for the day ([morning.md](morning.md#known-limits)).
- A crash or a failed undo between the claim of a take-profit mark and the record of its line loses that line ([telegram-take-profit.md](telegram-take-profit.md#known-limits)).
- The `settle-waiting` and `split-fraction` claims are not atomic: the read of the mark, the send and the `put` are separate steps, so two concurrent senders can both send ([one server, one owner](../../shared/runs-and-locks.md#known-limits)): [the candles-in-use followups](../../../superpowers/followups/2026-12-01-ib-candles-in-use-followups.md).
- The 15:00 final message does not repeat the provisional-orders reminder: [the G7 followups](../../../superpowers/followups/2026-12-07-ib-assumptions-followups.md#known-limits).
- The closes' 07:30 and 19:00 lines are not tracked or resent: the 19:00 line needs the 19:00 run, and a manual morning run may say the 07:30 line again ([the closes' limits](../../shared/prices-and-closes.md#known-limits), [the catch-up](../../shared/close-jobs.md#the-morning-catch-up)).
```

- [ ] **Step 2: Tick off the old lines**

- "All in the candles-in-use followups:" lead → each line carries its own link now.
- "The step after a candle run waits ..." → kept word for word as the first item (not a delivery case, so it stands before the principle).
- "The `settle-waiting` and `split-fraction` claims are not atomic ..." → kept, with the link to P3 (call C-h puts #251.7 under P3; the fact's home stays here).

- [ ] **Step 3: Run the checker**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS. Link targets used: `web.md#the-orders-panel`, `morning-resend.md#resend`, `day-log.md#known-limits`, `reference.md#known-limits`, `morning.md#known-limits`, `telegram-take-profit.md#known-limits`, `../../shared/runs-and-locks.md#known-limits`, `../../shared/prices-and-closes.md#known-limits`, `../../shared/close-jobs.md#the-morning-catch-up`, and the followups files' `#known-limits`.

- [ ] **Step 4: Check the size**

Run: `wc -c docs/agentic_dev/strategies/ib/telegram.md`
Expected: below 25600 (about 19500).

- [ ] **Step 5: Commit**

```bash
git add docs/agentic_dev/strategies/ib/telegram.md
git commit -m "docs: IB principle P2, Telegram is best effort"
```

### Task 3: P3 in `runs-and-locks.md`

**Files:**
- Modify: `docs/agentic_dev/shared/runs-and-locks.md` (the whole `## Known limits` section, the file's last section)

**Interfaces:**
- Produces: the heading `## Known limits` (anchor `#known-limits`), which Task 2 links as "one server, one owner".

- [ ] **Step 1: Replace the section's one line with this block, exactly**

```markdown
## Known limits
One server, one owner (principle P3 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): the app runs as one server process for one owner. The run lock and the send turns are in process only, so a second app instance on the same database is not protected (no `SELECT ... FOR UPDATE` around a booking; the source is the header comment of `apps/server/src/domain/run-lock.ts`). A crash between two writes that are not one transaction, or a race between two writers measured in seconds, gets no further guard: the owner fixes what it leaves by hand (resume the run, answer the question again, press "Resend", or [Undo a settle](../strategies/ib/settles.md#undo-the-latest-settle) and settle again). When code with such a gap is changed anyway, one transaction under the lock is the tool (`makeInTransaction` in `apps/server/src/db/transaction.ts`, [above](#a-lock-hold-may-wrap-one-transaction)). The cases:
- An IB split hold: `pauseForJump` does not re-check the jump block under the lock and a hold's release is two writes ([split-holds.md](../strategies/ib/split-holds.md#known-limits)); the sent row and the day hold's removal share the lock but not one transaction, so a crash between them leaves a sent day held: [the G4 followups](../../superpowers/followups/2026-12-06-ib-split-mornings-followups.md#known-limits).
- The day-price writers read, then write, with no lock: two racing writers can miss one change report, the queued after-closes steps are lost on a restart, and a bar-cache write followed by a quote rewrite can send two replacements: [the G7 followups](../../superpowers/followups/2026-12-07-ib-assumptions-followups.md#known-limits).
- The `settle-waiting` and `split-fraction` marks are read, sent and put in separate steps, so two concurrent senders can both send ([telegram.md](../strategies/ib/telegram.md#known-limits)).
- A 07:30 morning that stops before the close catch-up, or an active run whose morning failed before its fetch, is not re-checked that morning ([the closes' limits](prices-and-closes.md#known-limits)).
- Mean reversion's and VR's split answers: a take-back's writes, and `planMrAfterSplitAnswer`'s cancel and save, are not one transaction ([run-split-holds.md](run-split-holds.md#known-limits)).
```

- [ ] **Step 2: Tick off the old line**

"The run lock is per process; multi-instance protection ... does not exist. No followups file records it; the source is the header comment of `apps/server/src/domain/run-lock.ts` (`withRunLock`)." → the lead's second sentence (the pointer to the header comment kept; "no followups file records it" is dropped, as the design now records it).

- [ ] **Step 3: Run the checker**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS. Paths used: `apps/server/src/domain/run-lock.ts`, `apps/server/src/db/transaction.ts` (both exist). Link targets: `../strategies/ib/settles.md#undo-the-latest-settle`, `#a-lock-hold-may-wrap-one-transaction`, `../strategies/ib/split-holds.md#known-limits`, `../strategies/ib/telegram.md#known-limits`, `prices-and-closes.md#known-limits`, `run-split-holds.md#known-limits`, two followups `#known-limits`.

- [ ] **Step 4: Check the size**

Run: `wc -c docs/agentic_dev/shared/runs-and-locks.md`
Expected: below 25600 (about 12200).

- [ ] **Step 5: Commit**

```bash
git add docs/agentic_dev/shared/runs-and-locks.md
git commit -m "docs: principle P3, one server, one owner"
```

### Task 4: P4 in `splits.md`

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/splits.md` (add `## Known limits` right before `## Removed or legacy`, the order `docs/agentic_dev/strategies/ib/web-pending.md` uses)

- [ ] **Step 1: Insert this block before `## Removed or legacy`, exactly**

```markdown
## Known limits
Rare split oddities are the owner's to answer (principle P4 of `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`): a split the provider reports late, oddly, twice or never, a pair only closed runs touch, or a board that lags a run's answer gets no more code. The run page, the Settings page's "Needs your decision" and the split messages show what the app sees, and the owner answers there: enter the split, fix shares and price, "no split", decide the pair, dismiss the calendar entry, or, by hand in SQL, delete a `price_split_pending` row.
- A split the recorder can never record keeps the ticker's closes missing and its IB runs skipped `split-pending` every morning, with no page for pending splits, until the pending row is deleted by hand; it is accepted until it happens once, then fixed with that case at hand (call C-e of the design): [the G3 followups](../../../superpowers/followups/2026-12-06-ib-split-recorder-followups.md#known-limits).
- A ratio the provider flips back and forth is amended, announced and sent again each time, and one refresh that records several split groups sends one "older splits" summary per group: the same followups.
- A quiet or alone record can bring `ib-split-merged` or `ib-split-merge-ask` about a provider split the owner was never told of; the Settings list's `run` state counts a correction up to three trading days after the entry while the run's unblock counts any later one, so the board can ask again about an entry a run already answered: [the G4 followups](../../../superpowers/followups/2026-12-06-ib-split-mornings-followups.md#known-limits).
- A pair only closed runs touch cannot be decided when its automatic merge asks (the decision is refused from a closed run; no live run reads it): [the G10 followups](../../../superpowers/followups/2026-12-08-ib-closed-record-followups.md#known-limits).
- The shared split notices and the split board's run answers leave closed runs out, so a closed run's later split is not announced (`apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/split-cycles.ts`, `apps/server/src/domain/split-decisions.ts`; issue #247).
- A run blocked `split-jump` but not held has no "no split" and no "fix shares and price" for that day ([split-holds.md](split-holds.md#known-limits)); an owner's split stored before the date bound, or dated before every run that could take it back, stays ([split-owner.md](split-owner.md#known-limits)); after a merge deletes the owner's row, an ended cycle's answer on that day may read `answersSplit: false` on `GET /corrections`, display only ([split-pairs.md](split-pairs.md#known-limits)).
```

- [ ] **Step 2: Run the checker**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS. Paths used: `apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/split-cycles.ts`, `apps/server/src/domain/split-decisions.ts` (all exist). Link targets: `split-holds.md#known-limits`, `split-owner.md#known-limits`, `split-pairs.md#known-limits`, three followups `#known-limits`. The `## Removed or legacy` section stays last.

- [ ] **Step 3: Check the size**

Run: `wc -c docs/agentic_dev/strategies/ib/splits.md`
Expected: below 25600 (about 14600).

- [ ] **Step 4: Commit**

```bash
git add docs/agentic_dev/strategies/ib/splits.md
git commit -m "docs: IB principle P4, rare split oddities are the owner's to answer"
```

### Task 5: README, the six stale spots (call C-d)

Runs after PR A and PR C have merged (Global Constraints). Each spot names the README heading and the facts the new text must state; the wording is the implementer's, in the README's own voice. A fact marked (A) or (C) is as that PR leaves the app.

**Files:**
- Modify: `README.md`

- [ ] **Step 1: #251.13 (G11a; wording source: "Left open" of `docs/superpowers/followups/2026-12-09-ib-safe-candles-followups.md`)**

Heading "### The take-profit during the day", the paragraph that lists cases (1) to (4):
- Before a day is judged, its candles are checked against its stored prices; candles that disagree (the regular session's highest high above the stored daily high by more than 2%, the 15:30 candle's close more than 2% off the stored close, or any candle's close 1.4 times the stored close either way) are not used.
- Before the day's close is stored, the candles are checked against the previous stored close instead (1.4 times either way); such a day's take-profit is not counted during the day.
- A day whose candles are not used is judged as "a day with no stored candles": case (2), the daily high, then reads it for any order's time.
- Only the server log says a day's candles were not used.

Heading "## Price candles", the **Start again** item:
- Its dialog adds that, until the candles are fetched again (within half an hour on a trading day after 08:00 New York, else from 08:00 of the next trading day), Infinite Buying judges the open days of that ticker by the day's high, and orders that change then are sent again.

Heading "## Calendar caveat (NYSE data)", first paragraph:
- The table covers 2024 to 2028.
- The December 1 nudge names the missing year ("December: the app's NYSE calendar has no 2029. Add 2029 to packages/calendar/src/nyse-data.ts and redeploy before January 1.") and is sent only when next year is missing.
- Each trading morning of a year the table lacks, the 07:30 morning sends one warning that the calendar has no such year (every weekday counts as a trading day) and carries on.

Same heading, second paragraph (the cross-check):
- It is asked by the 04:30 Infinite Buying passes as well as the 07:30 morning, one request per trading day in total, and only while an active or paused run of any strategy exists; not on weekends or on a day the table already says is closed.
- At 07:30 a disagreement sends a warning and the morning plans nothing; an outside answer that cannot be read counts as agreeing.
- When the outside calendar says "closed" at 04:30, the Infinite Buying passes send no orders and one message says the market is closed (do not quote it: PR C rewords it for a morning with some runs served, #251.12).
- On an unscheduled closure, add the day to `packages/calendar/src/nyse-data.ts` and redeploy before the next 04:30 (#251.9).

- [ ] **Step 2: #249.14 (G9; wording source: "Left open" of `docs/superpowers/followups/2026-12-09-ib-closes-followups.md`)**

Heading "## Schedules", the table:
- 07:30 row: after mean reversion and VR, the close catch-up re-checks the previous trading day's close of every ticker held by a paused run only and of an Infinite Buying run closed that day, and fetches any close missing among the last five trading days; one line names the tickers still missing a recent close; a ticker without a close for five trading days gets one final line, then nothing more while it is still fetched.
- 17:00, 18:00, 19:00 row: it also stores the close of the ticker of an Infinite Buying run closed that day; the 19:00 run sends one line naming the tickers whose close of the day is still missing (so "no message" is no longer true; the split notice stays).

Under the table, one new sentence:
- Every close request also stores the finished days missing from its ten-day answer, and never overwrites a stored day.

- [ ] **Step 3: #247.9 (G10; wording source: "Left open" of `docs/superpowers/followups/2026-12-08-ib-closed-record-followups.md`)**

Heading "## Telegram", the `/status` and `/orders` item:
- An Infinite Buying run that is paused is listed too, with a "paused" (or "held for a split") line after its run line; a closed run is not listed.

Heading "## Infinite Buying: unbooked days run on assumed fills", one new paragraph after "A day the app cannot judge ...":
- A paused run with days to settle gets one 04:30 line each trading morning ("... paused, so no orders go out today. N days wait to be settled on the run page."); no orders go out.
- A closed run is a record: its figures freeze as of its close day; nothing dated after that day can be booked; splits after it are only listed on the Cycles tab and not assumed; it takes no cash, settings or owner's split change; a closed run cannot be reopened (the close dialog says so).
- (A) A waiting screenshot row dated after a run's close day cannot be ticked (its box is greyed with the reason); reject it.

Heading "## Infinite Buying: unbooked days ...", the paragraph "**The reference price of a day**", the sentence "A run that is paused or blocked when the price arrives is not sent later by itself either; press **Resend**.":
- Unchanged for the orders; add that a paused run's days to settle get the paused line above.

- [ ] **Step 4: #244.7 (G8; wording source: "Left open" of `docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`)**

Heading "## Infinite Buying: unbooked days ...", the paragraph "Typing a fill on the Fills tab also settles its day ...":
- The fill dialog warns when a fill settles a day whose assumed fills then stop counting, and when it makes an assumed take-profit stop counting.
- It also warns when a sell typed as a take-profit lands on a day whose take-profit order is not assumed filled with those shares while another sell order of the same shares is (it names that order), and on the order day and the day not counted yet when the take-profit sent has other shares or was not sent.
- (A) "Edit and book" and the Pending tab's "Confirm checked" ask the same early-sale question ("Save anyway"); there is no single confirm any more.

Same heading, the paragraph "A day the app cannot judge ... Booked fills must stand on their own ...":
- A sell-out (typed, edited, "Edit and book" or a pressed screenshot day) that needs the still-assumed buys of earlier days asks once: the warning lists those days, and accepting it books them with the sell-out and ends the cycle.
- A fill that needs them and ends no cycle is still refused until you settle those days.
- A screenshot row still waiting on one of those days stops it: book or reject the rows first (#244.5).

Heading "## Bar-cache caveat (corporate actions)", the paragraph "A split you enter by hand on an Infinite Buying run ...":
- A split is dated no earlier than the first fill of the current cycle of every active or paused Infinite Buying run on the ticker (a cycle with no fill counts from its start); a date before that is refused and the app names the earliest date.

- [ ] **Step 5: #242.1 (G7; wording source: "Left open" of `docs/superpowers/followups/2026-12-07-ib-assumptions-followups.md`, eight passages)**

Heading "## Infinite Buying: unbooked days ...":
1. The **Edit and book** item: the dialog lists every order sent that day with a mark ("Likely filled", "Unlikely to have filled", "Not known" with its reason) and a tick "It filled"; the likely ones start ticked with their line; ticking any other adds a line at its price; unticking removes the line.
2. The sentence "A take-profit the app shows as "uncertain" ...": in the dialog the word is "Unlikely to have filled: no stored price of the day reached it" or "Not known" with its reason (the day's high reached it but not while the order was live; the close is not stored yet); the Orders tab and the day tables still say "uncertain".

Heading "### The take-profit during the day", the paragraph "**During the day.**":
3. The basis line now reads "Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 98 shares, cash $5,131.20, average $60.86."
4. (A) "Edit and book" works on that day before its close, from its own button on the "not counted yet" line; Telegram's "Filled as assumed" waits for the close.
5. The quoted Telegram line ends "If it did not fill, use "Edit and book" there once the day is over."

Same heading, the paragraph "Orders sent again later the same day ...":
6. (C) The booked line is quoted from `ib-orders-early-booked` as PR C leaves it (today: "Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell."); it shows with no stored candle at all, and on `/orders` too.
7. A sale that does not fit the run's fills ("misfit") gets a line in the orders message (quote `ib-orders-early-misfit`) and one Telegram line when a candle shows its price (quote `ib-take-profit-misfit`); a take-profit line already sent whose price the stored prices no longer show is taken back with one line. Remove "Nothing is said when ... a take-profit that does not fit the run's fills" and "no line is sent" from the "If it filled otherwise" item.

Same heading, the "**If it did not fill**" item:
8. "Edit and book" on the day not counted yet records it before the close is stored, and the assumed sale stops counting once the day is marked; remove "Before that there is no way to say it did not fill".

- [ ] **Step 6: #240.6 (G6; wording source: "Known limits" of `docs/superpowers/followups/2026-12-07-ib-messages-followups.md`)**

Heading "### An Infinite Buying run on a split morning", the paragraph "The run's page shows a banner ...":
- After any of the three ways out, the day's orders go out at once, by themselves, to every allowed chat; replace "the page shows the day's orders as not sent and **Resend** sends them".

Heading "### The take-profit during the day", the paragraph "**When a past day's candles arrive late.**", the sentences from "The app does not remember which days gained candles" to "press **Resend**.":
- After a restart on a trading day, from 04:30 until the close, the server sends each active run its orders again when they differ from those sent today (not a provisional or blocked plan).
- Every orders message records whether it reached Telegram: the Orders tab says "The last orders message for this day did not reach Telegram", and the 04:30 job's passes, until their cutoff, send an undelivered message again; after that, press **Resend** (#240.2).

- [ ] **Step 7: Check that the stale phrases are gone**

Run each; expected: no output.
```bash
grep -n "2025–2028\|time to load next year" README.md
grep -n "the page shows the day's orders as not sent" README.md
grep -n "Today's orders were computed from the position" README.md
grep -n "Do not place the take-profit below" README.md
grep -n "no way to say it did not fill" README.md
grep -n 'reads "sent"' README.md
grep -n "no message, except the notice" README.md
```

- [ ] **Step 8: Run the test suite**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS (the checker does not read `README.md`; this proves the branch is still clean).

- [ ] **Step 9: Commit**

```bash
git add README.md
git commit -m "docs: README draft for the IB queue cleanup (six stale spots, for the owner's review)"
```

### Task 6: README, the Pending tab and the web "Filled as assumed" (call C-d)

Runs after PR A has merged (it removes the web "Filled as assumed (N days)" button and the single confirm, owner decision 4). Sources: `docs/agentic_dev/shared/pending-review.md`, `docs/agentic_dev/shared/pending-review-web.md`, `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md`, `docs/agentic_dev/strategies/ib/capture.md` (as PR A leaves them).

**Files:**
- Modify: `README.md`

- [ ] **Step 1: The three ways to settle**

Heading "## Infinite Buying: unbooked days run on assumed fills", the list after "You settle a day in one of three ways":
- **Filled as assumed** is the button under the morning message only (Telegram); it books what was assumed for every assumed day up to that one and changes no figure (keep the cycle-end exception). The web has no such button.
- **On the Pending tab** (replaces "A screenshot" as the third way, which moves into the new subsection below): each assumed day is a group of the orders sent that day; tick the orders that filled, or "Nothing filled", and press **Confirm checked**; an order you leave unticked on a ticked day is settled as not filled. "New" ticks the orders the close says filled, but only when the close judges the whole day; otherwise you tick each order yourself.
- **Edit and book** stays as Task 5 left it.

- [ ] **Step 2: A new subsection "### The Pending tab" right after the paragraph "After the upgrade, an existing run assumes ..."**

Facts it states:
- Screenshots: upload on the run's page or on `#/ib/pending`, or send to the bot and press IB (or caption the run id). Nothing is booked by itself; the fills wait on the run's Pending tab, each labelled against the orders sent that day (keep the six labels and their meanings from the old "A screenshot" item).
- Above the review: the "assumed from" line, the "not counted yet" line with its own "Edit and book", the line for today's assumed take-profit, what the last settle did, and Undo of the latest settle.
- The review is one group per day, oldest first, buys then sells. Each group shows the day's close and high, the flag of a day the app cannot judge, "Edit and book", and the screenshots by number.
- Left: the waiting screenshot rows of that day, or, on an assumed day with no waiting row, the orders sent that day (marked "assumed") with a "Nothing filled" box. Right: the fills already booked for that day. A row of a day that also has assumed orders replaces them (they are listed, greyed).
- Each line pairs a row with the booked fill it resembles: *New* (nothing booked like it), *Update* (the same order, other figures), *Differs* (the nearest price), *Same* (already booked: its box is greyed, and Confirm clears the row from waiting), *Booked only* (a booked fill no row matches; ticking it deletes that fill).
- The toolbar toggles New, Updates, Differs and Booked only, and has "Match screenshots" (all four) and "Clear"; each group has its own. The view opens with New and Updates ticked. The middle column says what each tick does, in amber when it may book something twice.
- Some boxes are ticked by hand only, with the reason under them: a row marked as a possible duplicate, a row with no date read, a line that would cross another, an assumed order the close does not judge, a booked fill on an assumed day, and a fill booked from a screenshot. Some are greyed with the reason: after today, an ended cycle, already booked, no price, a run closed before that day.
- Possible duplicates (A): a fill equal to one already booked, waiting or rejected is dropped when the screenshot comes in (the bot's reply counts it); one that looks like such an entry is marked. Later, a fill you type or settle (not one booked from a screenshot) that equals a waiting row marks it, and so does a booked fill of the day and side that cannot be tied to one sent order (a day you typed as one total; on a day with no orders sent, every booked fill). A marked row is booked only when you tick it by hand, unless a typed fill of its day at that price and with the row's shares explains the mark; then "New" ticks it and the middle column warns. Two equal rows booked in two presses both book.
- Each row has Edit (side, shares, price, fee: left empty it is the automatic fee, the date and which order) and Reject; no row has a Confirm of its own, and there is no "Confirm all".
- The footer sums each group up and holds **Confirm checked (n)**. Its confirm step lists, per group, what is booked, deleted, replaced, settled as filled and as not filled, and the rows already booked that leave the list.
- The press writes day by day, oldest first; each day is written whole or not at all. Assumed days are settled oldest first. A refused day keeps your ticks, its failing line says why and the day's other lines say they were held; a day that changed since you looked is read again; the run's later days are not written.
- Before writing a day it may ask: a cycle end (the cycle-end warning), an early take-profit that would stop counting ("Save anyway"), or fills that move to the next cycle. Accepting presses that run again; cancelling sends nothing and keeps your ticks.
- After a press that wrote, the changed orders are sent to you once, and a line says whether they reached Telegram.
- A confirmed fill is a fill like a typed one (keep the old item's sentences on standing on its own, settling its day except a take-profit fill, and the not-counted-yet day naming its order).
- The Pending pages of mean reversion (`#/mr/pending`) and VR (`#/vr/pending`) use the same review.

- [ ] **Step 3: The paragraph "**Before and after an update that changes how days are judged.**"**

- Settle every open assumed day before the deploy with **Confirm checked** on the Pending tab, **Edit and book**, or Telegram's **Filled as assumed**; the rest (open the Pending tab before pressing a button under an older message) stays.

- [ ] **Step 4: Heading "### Keeping an Infinite Buying screenshot for review"**

- **Reject** asks "Keep the screenshot for review?" when the row has its screenshot and it is not kept yet (unchanged).
- A row you edited is kept from the confirm step of **Confirm checked**: it has a "Keep the screenshot for review" box for each ticked row you edited whose screenshot is stored and not kept; it starts unticked each time. This replaces "when you confirm a row you edited".
- Remove "**Confirm all as expected** never asks and never keeps." and every other "Confirm all" (the records of rows decided later are written by "Confirm checked").
- While the question is open, no other row action or press starts.

- [ ] **Step 5: Heading "### The bot asks first", the paragraph "For Infinite Buying the bot answers with one message ..."**

- "the fills are confirmed on the web" becomes: they are ticked and confirmed on the run's Pending tab ("The Pending tab" above).

- [ ] **Step 6: Check that the stale phrases are gone**

Run each; expected: no output.
```bash
grep -n "Confirm all" README.md
grep -n "Confirm a row one at a time" README.md
grep -n "on the run page's$" README.md
grep -n "Pending tab's \"Filled as assumed\"" README.md
grep -n "confirm a row you edited" README.md
```

- [ ] **Step 7: Run the test suite**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add README.md
git commit -m "docs: README draft, the IB Pending tab after Confirm checked (for the owner's review)"
```

## Self-review

- Spec coverage: Cluster 6's four principles (Tasks 1 to 4, each in the file the design names, each linking its followups files); call C-d's six spots (Task 5) and #296's Pending tab with owner decision 4 (Task 6); "the items close on GitHub against it" is the controller's bookkeeping, fed by the table "What each principle covers".
- The decisions file's "Accept P1" for #221.4a and #221.12 to #221.15, and "Accept P2" for #225.5, do not fit their principle; the table says so and the texts leave them out.
- Proportion: the plan carries the exact principle texts (fixed copy) and the README facts as lists, not prose.
