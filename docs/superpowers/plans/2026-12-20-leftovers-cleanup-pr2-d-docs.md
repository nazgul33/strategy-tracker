# Leftovers cleanup, PR 2 lane D: the agent docs and the README draft — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Docs items of the leftovers design that are not lane B's (#230.4 to #230.6, #230.8 to #230.14, #230.16, #301.16) and the README draft R (#257.3, #148.12, the #107.8 masking sentence, the X4 twin-rows paragraph, plus the README lines that lane A's W2, W10 and X7 change).

**Architecture:** Documentation only, plus one comment in `scripts/e2e-ib-capture.ts`. The checker's rules are written once, in `AGENTS.md`; the agent docs' wrong or loose sentences are fixed where they live; the README, the owner's document, gets one draft for him to read before merge (call L-d). No code behaviour changes, so no test changes; the docs checker guards every step.

**Tech Stack:** Markdown, the docs checker (`scripts/agentic-docs.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 2: Docs, R; calls L-b, L-d), with each item's row in `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Branch and worktree:** `chore/leftovers-pr2-d`, in its own worktree from `chore/leftovers-pr2`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`).
- Commands run from the lane's worktree root.
- What this lane owns: `AGENTS.md`, `README.md`, `docs/agentic_dev/README.md`, the sentences each task names in the topic files, and the comment in `scripts/e2e-ib-capture.ts`. Other lanes edit other sections of some of the same topic files (`docs/agentic_dev/shared/capture-and-bot.md`: lane A's "Take-in failures" and "An image sent as a file" neighbourhood; `docs/agentic_dev/shared/settings.md`: lane C's "The save rule" section; `docs/agentic_dev/shared/capture-routing.md`: lane C's masked-key paragraph; `docs/agentic_dev/strategies/ib/confirm-checked.md`: lane B's): change only the lines a task names, so the merge is by line.
- Every sentence written states only what the code or a topic file states: check each against the code it describes (the checker's rules against `scripts/agentic-docs-check.ts`, `scripts/agentic-docs-md.ts` and `scripts/agentic-docs-repo.ts`; README facts against the topic files they come from) before committing.
- The README is plain prose for the owner, wrapped at about 100 characters like the lines around it, in his vocabulary (screens, buttons, messages), with no code names other than those it already uses.
- No user-facing string changes, so no Korean string to report.
- Caps: `AGENTS.md` 32,768 bytes (now 17,728), an index 8,192, a topic file 25,600. `docs/agentic_dev/strategies/vr/capture.md` is at 24,805: this lane does not add to it.

## Review Focus

1. The checker description in `AGENTS.md` matches the checker's code, clause by clause (globs, folders, fenced blocks, `Code:` paths and symbols, links in code spans); `docs/agentic_dev/README.md` no longer repeats it (Task 1).
2. No bare file name left without its folder named, outside the kept kinds (Task 2's scan).
3. Each corrected sentence is true of the code (`calendarShown`'s `through`, the `missing` trigger on a `retry` or `final` pass, the button's replacement at any hour) (Task 3).
4. The README section on the split hold of mean-reversion and Value Rebalancing runs says what the five `run-split-holds*` topic files say and nothing more; the two "not adjusted" sentences are gone (Task 5).
5. The README's time-out and masking sentences match the catalogs and the D3 change; the twin-rows paragraph matches X4 as lane B builds it (Task 5; the controller checks it again after the merge).

---

### Task 1: The checker's rules, written once (#230.4)

**Files:**
- Modify: `AGENTS.md` ("The checker" item of "Agent docs"), `docs/agentic_dev/README.md` ("Keeping it true")

- [ ] **Step 1:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 2: `AGENTS.md`.** Read `scripts/agentic-docs-check.ts` (`checkFile`, `symbolWord`, `hasWord`), `scripts/agentic-docs-md.ts` (`pathTokens`, `nameTokens`, `codeSpans`, `linkTargets`, `headingSlugs`) and `scripts/agentic-docs-repo.ts` (`exists`, `filesOf`, `hasName`, `GLOB_CHARS_RE`). Then replace the whole "The checker" item with:
```markdown
- **The checker**: `bun test` runs `scripts/agentic-docs.test.ts` (its rules are in `scripts/agentic-docs-check.ts`, with `scripts/agentic-docs-md.ts` and `scripts/agentic-docs-repo.ts`): every backticked path under `apps/`, `packages/`, `scripts/`, `docs/` or `resources/` exists (one ending in `/` must be a folder); every backticked bare file name ending in `.ts`, `.tsx`, `.sql`, `.json`, `.md` or `.sh` is the name of a file at the root or under those folders or `prod_helpers/` (`node_modules` left out), except in a `## Removed or legacy` section; a path or a bare name may be a glob (`*`, `?` or `{`), which passes when it matches at least one file or folder; every backticked span of a `Code:` line outside its parentheses is a repo-root path or a `<placeholder>`; every `Code:` symbol occurs as a whole word in its file, or in one of the files its glob or folder takes in (the word is the symbol cut at its first `(`, a trailing `.*` of a catalog family taken off, then cut at its last `.`; a hyphen counts as part of the word, and an occurrence in a comment counts); every topic is linked from its folder index, every folder index from the root index and every index from this file; every relative link and anchor resolves (a link starting with `/` from the repo root); paths and bare names inside a fenced block are checked like any other, but a fenced block's headings make no anchors, and its links, like a link inside backticks, are not checked; every file is under its cap; and no Hanzi or Cyrillic character appears. It must pass.
```
If any clause does not match the code, word it as the code does and say so in the report.
- [ ] **Step 3: `docs/agentic_dev/README.md`.** "Keeping it true" keeps its heading and its last paragraph (the ledger). Its first paragraph and the six bullets under it become:
```markdown
The rules for this tree (where a fact goes, the fact format, the size caps, updating a topic file in the same change as the code) and what the checker checks are written once, in [the "Agent docs" section of `AGENTS.md`](../../AGENTS.md#agent-docs) ("The checker"). `bun test` runs the checker, `scripts/agentic-docs.test.ts`.
```
- [ ] **Step 4: Check.** `bun test scripts/agentic-docs.test.ts` → PASS. `grep -n "every backticked" docs/agentic_dev/README.md` → no output.
- [ ] **Step 5: Commit.**
```bash
git add AGENTS.md docs/agentic_dev/README.md
git commit -m "docs: the checker's rules are written once, with globs and fenced blocks"
```

### Task 2: Bare file names get their folder (#230.5)

**Files:**
- Modify: the topic files Step 2 lists.

- [ ] **Step 1: Scan.**
```bash
for f in $(grep -rlE '`[A-Za-z0-9_.-]+\.(ts|tsx|sql|json|md|sh)`' docs/agentic_dev); do grep -q "bare name" "$f" || echo "$f: $(grep -oE '`[A-Za-z0-9_.-]+\.(ts|tsx|sql|json|md|sh)`' "$f" | sort -u | tr '\n' ' ')"; done
```
- [ ] **Step 2: Fix.** `AGENTS.md` allows a bare file name only where its table or list names the file's folder. For each hit, read its sentence:
  - **Kept**: a name in a `## Removed or legacy` section; a name whose own sentence, table or list names its folder (the file tables of `docs/agentic_dev/strategies/ib/web-index.md`, `web-entries.md` and `web-pending.md`, `docs/agentic_dev/strategies/mr/web-pending.md`, the catalog list of `docs/agentic_dev/shared/web-shell.md`, the migration tables of `docs/agentic_dev/shared/migrations.md` and `migrations-2.md`, the helper table of `docs/agentic_dev/testing/unit-and-db.md`); the design records (`docs/agentic_dev/strategies/ib/history.md` and every `design-record.md`); a root file (`AGENTS.md`, `README.md`).
  - **A code file** becomes its repo-root path. Expected (2026-12-20): `main.ts` → `apps/server/src/main.ts` in `docs/agentic_dev/shared/splits.md` (two), `docs/agentic_dev/strategies/ib/reference.md`, `docs/agentic_dev/shared/capture-and-bot.md` ("The start-up sweeps"), `docs/agentic_dev/shared/split-notice.md`, `docs/agentic_dev/shared/close-jobs.md`, `docs/agentic_dev/shared/prices-and-closes.md`, `docs/agentic_dev/testing/e2e-confirm-checked.md`; `yahoo.ts` → `packages/market-data/src/yahoo.ts` and `intraday.ts` → `packages/market-data/src/intraday.ts` (`prices-and-closes.md`); `cycles.ts` → `apps/server/src/domain/ib/cycles.ts` (`docs/agentic_dev/strategies/ib/states-plan.md`); `assumed.ts` → `apps/server/src/domain/ib/assumed.ts` (`docs/agentic_dev/strategies/ib/engine.md`); `split-hold-rule.ts`, `split-hold.ts`, `view.ts` → `apps/server/src/domain/ib/split-hold-rule.ts`, `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/domain/ib/view.ts` (`docs/agentic_dev/strategies/ib/split-holds.md`); `day-plan.ts` → `apps/server/src/pipeline/day-plan.ts` (`docs/agentic_dev/shared/run-split-holds-jobs.md`); `repos-mr-runs.ts` → `apps/server/src/db/repos-mr-runs.ts` (`docs/agentic_dev/shared/run-split-holds.md`); `mask-pixels.ts` → `apps/server/src/domain/mask-pixels.ts` (`docs/agentic_dev/shared/capture-routing.md`). Find any other with `git ls-files | grep -E '(^|/)<name>$'`; with two matches, pick by the sentence and say so in the report.
  - **An agent doc** becomes a relative link: `split-expected.md` and `split-holds.md` in `docs/agentic_dev/strategies/ib/reference.md` and `morning.md` become `[split-expected.md](split-expected.md)` and `[split-holds.md](split-holds.md)`; `day-log.md` in `docs/agentic_dev/strategies/ib/morning-resend.md` (two) becomes `[day-log.md](day-log.md)`.
  - The scan also lists `KeepNotices.tsx` (`docs/agentic_dev/strategies/mr/capture-confirm.md`), `vrText.ts` (`docs/agentic_dev/shared/pending-web.md`), `price-bar-daily.ts` (`docs/agentic_dev/shared/candles-collect.md`) and `known-splits.ts` (`splits.md`): kept when in a `## Removed or legacy` section or beside their folder; otherwise report them.
- [ ] **Step 3: Check.** Rerun Step 1: every hit left is of a kept kind (list them in the report). `bun test scripts/agentic-docs.test.ts` → PASS (each new path exists, each link resolves, each file under its cap).
- [ ] **Step 4: Commit** (the files changed, by name).
```bash
git add <the changed topic files>
git commit -m "docs: bare file names get their repo-root path or a link"
```

### Task 3: The loose and wrong sentences (#230.6, #230.8 to #230.14)

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/README.md`, `docs/agentic_dev/strategies/ib/states-plan.md`, `docs/agentic_dev/strategies/ib/states.md`, `docs/agentic_dev/shared/splits.md`, `docs/agentic_dev/shared/prices-and-closes.md`, `docs/agentic_dev/shared/settings.md`, `docs/agentic_dev/shared/candles-ui.md`, `docs/agentic_dev/shared/candles-store.md`

- [ ] **Step 1: #230.6 and #230.14, `docs/agentic_dev/strategies/ib/README.md`** ("State machines"):
  - `ended by a write or with no funds` → `ended by an accepted write or with no funds`.
  - `order day, not counted yet, early, assumed, flagged, settled, undone.` → `order day, not counted yet, an early take-profit, assumed, flagged, settled, a settle undone.`
  - `provisional, final, replaced before 09:30.` → `provisional, final, replaced before 09:30 or by the button at any hour.`
  Check each against the diagrams of `docs/agentic_dev/strategies/ib/states.md` ("Cycle", "Day") and `docs/agentic_dev/strategies/ib/states-plan.md` ("Reference price": `psent --> final: the button's own run, any hour`).
- [ ] **Step 2: #230.14, `docs/agentic_dev/strategies/ib/states-plan.md`**, `Scope:`: `(provisional, final, replaced before 09:30)` → `(provisional, final, replaced before 09:30 or by the button at any hour)`.
- [ ] **Step 3: #230.13.**
  - `docs/agentic_dev/strategies/ib/states-plan.md`, the plan-blocked table's `no-close` row (6): its last cell becomes
```text
a missing last close, or a `no-close` plan under the lock, is a skipped day `no-data` with the day hold, unless on a `retry` or `final` pass neither of the two closes before today is stored while an older one is: then the safety-net split check holds the run first (trigger `missing`, step 6 of [a pass](morning.md#how-a-pass-serves-one-run))
```
    Check it against `docs/agentic_dev/strategies/ib/morning.md` steps 5 to 7 and the `missing` trigger in `docs/agentic_dev/strategies/ib/split-holds.md`.
  - `docs/agentic_dev/strategies/ib/states.md`, the Mode diagram: after `reverse --> ce: no share after a sale` add the line `  held --> ce: no share after a sale` (the table's `any | cycle-ended` row covers it). The tables keep no Code column (decision #230.13).
- [ ] **Step 4: #230.8, `docs/agentic_dev/shared/splits.md`** (the paragraph that begins `` `price_history` holds the provider's split-adjusted figures``): `([which candles, and when not](candles-store.md#a-providers-split-adjusts-the-stored-candles))` → `([which candles, and when not](candles-store.md#a-providers-split-adjusts-the-stored-candles); [a split dated on or before a restart adjusts none](candles-store.md#a-split-dated-on-or-before-a-restart-adjusts-nothing))`.
- [ ] **Step 5: #230.9, `docs/agentic_dev/shared/prices-and-closes.md`** (the `fetchCloseOutcome` paragraph): `counts as missing as well.` → `counts as missing.`
- [ ] **Step 6: #230.10, `docs/agentic_dev/shared/settings.md`** (the `SettingsPage` paragraph): `"Vision API key" (a password field, always empty; its placeholder` → `"Vision API key" (a password field the page never fills, since the stored key is not sent back; its placeholder`.
- [ ] **Step 7: #230.11, `docs/agentic_dev/shared/candles-ui.md`** ("The Settings field and the candle table"): the clause
```text
it sends `barTickers` only when it changed, and a 400
```
becomes
```text
it is saved by [the page's save rule](settings.md#the-save-rule-only-changed-fields-are-sent), and a 400
```
- [ ] **Step 8: #230.12, `docs/agentic_dev/shared/candles-store.md`** ("The hold columns"): right after `[Guard 4](candles-collect.md#guard-4-a-majority-up-to-a-day-at-the-line-of-11))` add
```text
, or, for a hold by the split calendar's factor, the day of the newest candle that matched the entry's factor (`calendarShown`)
```
and the section's `- Code:` line gains `` `apps/server/src/market/price-bar-terms.ts` (`calendarShown`) ``. Check it against `calendarShown` in `apps/server/src/market/price-bar-terms.ts` and its use in `apps/server/src/market/price-bars.ts` (`through: shown.through`).
- [ ] **Step 9: Check.** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 10: Commit.**
```bash
git add docs/agentic_dev/strategies/ib/README.md docs/agentic_dev/strategies/ib/states-plan.md docs/agentic_dev/strategies/ib/states.md docs/agentic_dev/shared/splits.md docs/agentic_dev/shared/prices-and-closes.md docs/agentic_dev/shared/settings.md docs/agentic_dev/shared/candles-ui.md docs/agentic_dev/shared/candles-store.md
git commit -m "docs: the loose and wrong sentences the agent docs review found"
```

### Task 4: The marks rule once, the duplicate scan, the IBCP paragraph (#230.16, #301.16)

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/capture.md` ("Matching against what the run has"), `docs/agentic_dev/testing/e2e-ib.md` ("IBCP: screenshot intake"), `scripts/e2e-ib-capture.ts` (one comment)

- [ ] **Step 1: The marks rule.** `docs/agentic_dev/strategies/vr/capture.md` keeps the sentence "a mark never drops a fill and never uses an entry up, so several fills can be marked against one entry." In `docs/agentic_dev/strategies/ib/capture.md`, the bullet that begins `- **Marks** next, for every kept fill: a mark never drops a fill and never uses an entry up, so several fills can be marked against one entry.` begins instead `- **Marks** next, for every kept fill, under [VR's rule](../vr/capture.md#matching-against-what-the-run-already-has) that a mark drops nothing and uses no entry up.`; the rest of the bullet (from `The first that finds an entry gives the mark`) is unchanged.
- [ ] **Step 2: The scan.** Run it once:
```bash
bun -e 'const g=new Bun.Glob("docs/agentic_dev/**/*.md");const seen=new Map();for await(const f of g.scan(".")){for(const s of (await Bun.file(f).text()).split(/(?<=\.)\s+/)){const k=s.trim();if(k.length<80||k.startsWith("- Code:")||k.startsWith("|"))continue;if(seen.has(k)&&seen.get(k)!==f)console.log(seen.get(k)+" | "+f+" | "+k.slice(0,120));else seen.set(k,f)}}'
```
Expected left: the design records' header lines (`Main code: none: ...`, `Read with: ...`, "The rules as built are in the topic files..."), the bare-name statement of the pending review files ("Every file named here by its bare name is in `apps/web/src/components/pending/`."), the `Read with:` line of `docs/agentic_dev/shared/vision-review.md` and `capture-upload.md`, the MR and VR index line of their run status, and the upload-dialog link line of the IB and VR web docs. These are per-file headers, index summaries and links, not facts in two homes: they stay. Any other line printed is folded into its owner and linked from the other file. List what is left in the report.
- [ ] **Step 3: #301.16.** `docs/agentic_dev/testing/e2e-ib.md`, "IBCP: screenshot intake": `the row that differs confirmed by hand (the changed orders sent)` → `the row that differs booked by a press of that row alone (`pressRow` of the kit: a capture fill of kind `ladder`, the changed orders sent again)`. In `scripts/e2e-ib-capture.ts`, the comment `// 4. The row that differs, confirmed by hand: the ladder buy is booked` → `// 4. The row that differs, booked by a press of that row alone: the ladder buy is booked` (the rest of the comment unchanged).
- [ ] **Step 4: Check.** `bun test scripts/agentic-docs.test.ts` → PASS. `bun run typecheck` → exit 0 (the script's comment only).
- [ ] **Step 5: Commit.**
```bash
git add docs/agentic_dev/strategies/ib/capture.md docs/agentic_dev/testing/e2e-ib.md scripts/e2e-ib-capture.ts
git commit -m "docs: the marks rule has one home; the IBCP row is booked by a press"
```

### Task 5: The README draft (R: #257.3, #148.12, #107.8, X4; W2, W10, X7)

**Files:**
- Modify: `README.md`

The owner reads this draft before the merge (call L-d); write it for him.

- [ ] **Step 1: The split hold of mean-reversion and Value Rebalancing runs (#257.3).** Read `docs/agentic_dev/shared/run-split-holds.md`, `run-split-holds-jobs.md`, `run-split-holds-answer.md`, `run-split-holds-web.md` and `run-split-holds-books.md`.
  - Under `## Split calendar`, after `### An Infinite Buying run on a split morning` and before `### What the Telegram messages say`, add `### A mean-reversion or Value Rebalancing run on a split`: about 25 to 40 lines covering, in this order: which splits hold a run (a recorded split, the provider's or one entered by hand, or an open calendar entry, from its trading day; a run created on or after the split's day is not held; a paused run is held like an active one); what a held run does (mean reversion plans nothing, Value Rebalancing takes no cycle step, one held line each morning, a fill dated on or after the split's day is refused); the answer the app gives by itself (no shares before the split's day and no fill around it); the Telegram question, sent once per run and split (the split and where it came from, shares after and before, cash in lieu, estimated; Confirm and No split; "To edit the figures, open the run's page"); the banner on the run's page (Confirm, Edit figures, No split; the figures form; the answered line with Take back, the newest answer only and only while nothing has changed since); what an answer does (mean reversion's buckets are adjusted, Value Rebalancing reads its books through the answers; the day is planned again, or the ladder sent again); the held runs in `/status`, `/orders` and the run lists; and `splitHoldFrom` (the first start after the update sets it; a split dated before it holds no run).
  - The sentence in the split-calendar announcement item, `Mean-reversion and Value Rebalancing books are not adjusted for a split (GitHub issue #158): the message names their runs, as the split announcement does.`, becomes `Mean-reversion and Value Rebalancing runs on the ticker are held for the split until you answer it (see "A mean-reversion or Value Rebalancing run on a split" below): the message names their runs, as the split announcement does.` Check the first half against "Which splits hold a run" (a calendar entry holds from its trading day) and reword if it does not hold for the case the item describes.
  - In `## Bar-cache caveat (corporate actions)`, `Infinite Buying runs assume the split until you answer it on the run page; mean-reversion and Value Rebalancing books are not adjusted.` → `Infinite Buying runs assume the split until you answer it on the run page; mean-reversion and Value Rebalancing runs are held until you answer it (see "A mean-reversion or Value Rebalancing run on a split").`
  - `grep -n "not adjusted\|#158" README.md` → nothing about mean-reversion or Value Rebalancing books.
- [ ] **Step 2: The time-out line (#148.12).** In `### Reading a failed capture`: `Telegram and the web word a failed capture the same way.` → `Telegram and the web word a failed capture the same way, except for the end of the time-out line.` The sentence `A read that ran out of the vision time limit is the fifth message: one line, "Vision took too long to answer", with no "In use" line or advice, on the web and on Telegram.` becomes:
```text
A read that ran out of the
vision time limit is the fifth message: one line with no "In use" line or advice. On Telegram it reads
"Vision took too long to answer — nothing was taken in. Send the screenshot again."; on the web,
"Vision took too long to answer — nothing was booked. Upload the file again."
```
  (rewrap with the lines around it). Check both against `capture-vision-timeout` (`packages/telegram/src/i18n-capture.ts`) and `upload.visionTimeout` (`apps/web/src/i18n/en.json`).
- [ ] **Step 3: The masking sentence (#107.8).** The service's text keeps its punctuation after D3 (lane C removes `stripTrailingPunctuation`). `The dots can come out shorter in two places: at the very end of the line they are trimmed with the sentence punctuation, and where the 200-character limit cuts the line they are cut short with it.` → `The dots can come out shorter only where the 200-character limit cuts the line: they are cut short with it.`
- [ ] **Step 4: Twin rows (X4).** In the "Possible duplicates" paragraph of `### The Pending tab`: `Two equal rows of one order, with the same order price, are booked in one press: tick the second (marked) row by hand too. Booked one at a time, the second would read *Same* and be cleared.` → `Two equal rows of one order, with the same order price, can be booked in one press (tick the second, marked row by hand too) or one at a time: once the first is booked, the second still shows as *New*, ticked by hand only, with its mark. If you book only the marked row and leave the other unticked, the other then reads *Same* and is cleared: you have judged the two one fill.` The controller checks this against lane B's X4 after the merge.
- [ ] **Step 5: Lane A's lines (W2, W10, X7).**
  - The quoted take-profit line under `### The take-profit during the day`: `74 shares are assumed sold at $11.50` → `74 sh are assumed sold at $11.50` (rewrap the quote if needed).
  - Under `## Telegram`, the item `An image sent as a file (a Telegram document) is not read: the bot answers "Send the screenshot as a photo, not as a file." Other files get no reply.` → `An image sent as a file (a Telegram document) is not read: the bot answers "Send the screenshot as a photo, not as a file.", once for an album of such files. Other files get no reply.`
  - In the item that ends `that reply is also listed under System notices.`, add after it: `Every reply about a screenshot, the failure lines included, is sent as a reply to that photo.`
- [ ] **Step 6: Check.** `bun test scripts/agentic-docs.test.ts` → PASS (it does not read `README.md`; this confirms nothing else moved). Read the diff once as the owner would: every sentence plain, no code name the README did not already use, lines wrapped like their neighbours.
- [ ] **Step 7: Commit.**
```bash
git add README.md
git commit -m "docs: README draft: the MR and VR split hold, the time-out line, masking, twin rows, threaded replies"
```

### Task 6: Lane checks

- [ ] **Step 1:** `bun test` → 0 fail (the DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** from the worktree root, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → ends `e2e OK — <n> assertions passed` (one rerun allowed for the known flake #258, recorded).
- [ ] **Step 6:** `git log --oneline chore/leftovers-pr2..HEAD` → the five commits. Report: the commits, the check results, any checker clause worded differently from Task 1's text, the bare names kept or reported (Task 2), what the duplicate scan left (Task 4), the README sections changed, and that no Korean string changed.
