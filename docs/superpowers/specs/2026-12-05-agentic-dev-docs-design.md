# Agent docs (`docs/agentic_dev/`) — Design

## Intent and why

`AGENTS.md` is about 336 KB (roughly 80k tokens) and is loaded into every agent session. Most of it is
detail that one task rarely needs: 238 KB of strategy and subsystem bullets under Conventions, 68 KB of
e2e story descriptions and test file lists in the Repo map, an 18 KB project overview that is a feature
history, and a 9.5 KB migration narrative. The owner's words: "Main purpose is agentic development to
keep the context tidy and efficient. Root AGENTS.md will point to those files to find details easier.
Think like building indexes for source codes for you."

So this work builds a tree of agent-facing documents, `docs/agentic_dev/`, organized as indexes into
the source: for each strategy (mean reversion, Value Rebalancing, Infinite Buying) its logic, its state
transitions and its UX, and for the shared subsystems the same. Each fact says where it lives in the
code. `AGENTS.md` shrinks to the project-wide rules, commands, test matrix, a short repo map and a
pointer table, plus the rules for keeping the new tree up to date. An agent reads one index, then the
one topic file its task needs.

## Goals

- `docs/agentic_dev/` with `strategies/mr/`, `strategies/vr/`, `strategies/ib/`, `shared/` and
  `testing/`, each folder an index (`README.md`) plus topic files.
- Each strategy covers three things: **logic** (the rules the code applies), **state transitions**
  (what states its records move through and what moves them) and **UX** (what the owner sees and does
  on the web and on Telegram).
- `AGENTS.md` keeps only project-wide material (target: 30 KB or less) and gains a section of rules for
  managing the index files.
- No fact is lost: every fact taken out of `AGENTS.md` lands in exactly one topic file, checked by a
  committed coverage ledger.
- A test, run by plain `bun test` with no database, keeps the tree honest: paths and symbols resolve,
  every file is reachable from its index, sizes stay under their caps.

## Non-goals

- `README.md` (the owner's human document) does not change.
- `docs/superpowers/` (specs, plans, followups, decisions) does not change; it stays the design record
  and the agent docs link into it.
- No product code changes. The only code added is the checker test.
- No documentation of behavior that is not in the code (plans, ideas, open questions belong to the
  followups files, which the topic files link).

## Anti-goals (a failure even if it "works")

- A doc that disagrees with the code. Code wins over `AGENTS.md`, and both win over the specs; MR and
  VR are written mostly from code and specs, so they are checked against the code, not copied.
- History that costs context: "used to", "was changed in G5", "is gone". Allowed only where an agent
  would otherwise search for something that no longer exists (a removed route that now answers 404, a
  removed symbol, rows stored before a migration that still read differently), and then once, in a
  short "Removed or legacy" list at the end of the topic file.
- One fact in two places. A fact has one home; other files link to it.
- Files so fine that one task needs five of them, or so big that a small task loads 20k tokens.

## Constraints

- English only (the repo directive); no Hanzi or Cyrillic characters.
- Markdown; state diagrams as Mermaid `stateDiagram-v2` blocks (plain text, readable by agents without
  rendering).
- Every path is repo-root relative and in backticks (`apps/server/src/domain/ib/settle.ts`, never
  `domain/ib/settle.ts` as `AGENTS.md` writes them today).
- Size caps: an index `README.md` at most 8 KB; a topic file at most 25 KB (about 6k tokens, the
  document counterpart of the 300-line source rule). A topic over the cap is split and its index
  updated.
- `AGENTS.md` changes in every feature PR. The work is done on branch `docs/agentic-dev-docs` in its own
  worktree, from base commit `216bf95`. The owner has paused all other work while this runs, so no
  branch edits `AGENTS.md` meanwhile; still, just before merge, any change to `AGENTS.md` on `main`
  since that base is carried into the right topic file (the ledger records the base commit it covers).

## Approaches

1. **One file per strategy** with Logic, States and UX sections. Simplest, but the IB file would be
   around 150 KB: an agent fixing one IB screen loads all of it. Rejected.
2. **A folder per strategy with topic files and a small index (picked by the owner).** The index says
   what the strategy is, shows its state diagrams at a glance and maps each topic to its file and main
   source folders. Topic files share one fact format. An agent reads one index and one topic file.
3. **An index by source folder** (what each module does). Closest to "an index of the source", but it
   does not answer "how does a settle behave" or "what moves a run into reverse mode", and a module list
   is cheap to get with a file search. Folded into approach 2 instead: each topic file lists the
   modules it covers.

## Decided by the owner

- Root `docs/agentic_dev/` (agent-facing, kept apart from the human documents).
- Approach 2.
- The strategy detail moves out of `AGENTS.md` (not "add pointers and keep everything").
- `AGENTS.md` gets rules to manage the index files.
- **Depth of MR and VR** (the owner's "safe to go" on the proposal): their logic topics hold the rules
  their specs and `README.md` state, checked against the code, each with its `Code:` pointer; their
  `states.md` and `api.md` are complete (every state machine, every route with its error codes in the
  order the code decides them). Rules the specs never stated are not reverse-engineered now; they are
  written down when a later change touches them (the "same change" rule). Where a spec was superseded,
  the latest spec and the code decide. MR and VR come out at roughly a quarter of IB's size.

## The tree (builder's call within the caps; this is the starting layout)

```
docs/agentic_dev/
  README.md                 root index: what lives where, how to read it, the fact format, the rules (short; the rules' home is AGENTS.md)
  strategies/
    mr/  README.md  states.md  engine.md  booking.md  capture.md  web.md  telegram.md  sim.md  api.md
    vr/  README.md  states.md  method.md  books.md  capture.md  web.md  telegram.md  api.md
    ib/  README.md  states.md  engine.md  reverse.md  morning.md  assumed.md  writes.md  splits.md
         capture.md  cycle-view.md  sim.md  web.md  telegram.md  api.md  history.md
  shared/
    README.md  runs-and-locks.md  capture-and-bot.md  vision-review.md  prices-and-closes.md
    splits.md  candles.md  split-calendar.md  dashboard.md  jobs.md  web-shell.md  migrations.md
  testing/
    README.md  unit-and-db.md  e2e-mr-vr.md  e2e-ib.md  e2e-candles.md  demo-seed.md
```

What each file holds (builder may merge or split by size):

- **`strategies/<s>/README.md`**: what the strategy is in five lines; a glossary of its terms (for IB:
  N, T, cycle, order day, assumed day, settle, early day, hold, block, answer, pair); the state
  diagrams in summary (one line each, linking to `states.md`); a table "topic → file → main source
  folders"; the specs that define it.
- **`states.md`**: every state machine of the strategy as a Mermaid diagram plus a transition table
  (from, to, trigger, code). For MR: run status, bucket (`empty`, `held`, `force_sell`), order
  (`suggested`, `filled`, `skipped`, `stale`), pending fill. For VR: run status, cycle step, pending
  row. For IB: run status; cycle (open, looks ended and waiting, ended, no funds, next opened, locked);
  mode (first buy, first half, second half, reverse, back); day (sent, not counted yet, assumed, early,
  flagged, settled, settle undone); plan blocked states (`paused`, `split-expected`, `split-merge`,
  `split-books`, `split-jump`, `cycle-ended`, `unsettled`, `no-funds`, `no-close`); split (recorded,
  assumed, answered by split / manual / none, taken back; owner's split, pair, merged, kept apart);
  hold (raised by closes / missing / premarket, released by cover or explain); reference price
  (provisional, final; replaced before 09:30); pending screenshot row (pending, confirmed, rejected;
  its six labels); settle record (made, undone, locked).
- **Logic topics** (`engine.md`, `method.md`, `books.md`, `booking.md`, `reverse.md`, `morning.md`,
  `assumed.md`, `writes.md`, `splits.md`, `capture.md`, `cycle-view.md`, `sim.md`): the rules, grouped
  as the IB bullets of today's `AGENTS.md` group them: books, T and replay; reverse settings; the 04:30
  job, reference price, provisional orders and sent rows; assumed fills, take-profit by candles, early
  day, fill place; write checks, cycle end, settles, Undo, cash and manual corrections; every split
  rule; screenshot intake, labels, marks, confirm, Confirm all, vision review records; the cycle view;
  the simulator.
- **`web.md` and `telegram.md`**: the UX: pages and addresses, tabs, banners, dialogs, buttons, what
  each shows and when it is enabled, the i18n keys of the wording, the Telegram messages and callback
  data. They link to the logic topic for "why".
- **`api.md`**: the route index of the strategy, one row per route: method and path, route file,
  domain function, success answer, error codes in the order the code decides them. This is the most
  index-like file and the one agents will open most.
- **`ib/history.md`**: the feature map that is today's project overview: each built feature (assumed
  fills, screenshot intake, vision review, candles in use, sim stages, reverse threshold, T rework, G5,
  G1, G2) with its spec, plan and followups file, one line each. This is where an agent finds the
  design record and the known limits of a feature.
- **`shared/`**: the subsystems every strategy uses: run status and run locks (`withRunLock`,
  `withRunLocks`, non-reentrancy); the Telegram bot, the photo queue and `capture_choices`, the capture
  route and vision limits, the start-up sweeps; the shared Vision review page; `price_history`, the bar
  cache, the close jobs, the provider's limits; `price_splits`, the recorder, the split notice,
  `known-splits`; candles (`price_bars`, the collector's guards and holds, the job, backfill, the daily
  notice, the Settings table, the collect routes, the removal check); the split calendar (reader,
  table, job, explanations, decisions, routes, Settings UI); the dashboard; the job schedule table; the
  web shell (addresses, menus, i18n, theme); the migration notes (each migration, what was hand-edited,
  which test pins it).
- **`testing/`**: the test matrix in detail, DB-gated suites and scratch databases, the fixtures and
  fakes worth knowing, the e2e stories (moved whole from the Repo map, split by story group), the demo
  seed and the measuring scripts.

## The fact format

Every topic file starts with a header:

```
# IB: Assumed fills
Scope: what this file covers, in one line.
Read with: links to the neighbouring topic files.
Main code: `apps/server/src/domain/ib/assumed.ts`, `packages/strategies/src/ib/assume.ts`, ...
```

and then sections, one rule or one closely tied group of rules each:

```
## A day the app cannot judge is flagged
A day is flagged `bad-log`, `old-cycle`, `no-close` or `misfit` and counts as nothing filled. ...
- Code: `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`), `apps/server/src/domain/ib/assumed.ts` (`dayOf`)
- Tests: `apps/server/test/ib-assumed-flags.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1)
```

The rule text is present tense and as short as keeps it exact (the `AGENTS.md` bullets are dense and
correct; they are split into sections and lightly reworded, not summarized away: error codes, field
names, ordering rules and edge cases stay). `Code:` is a path followed by the symbols in parentheses;
`Tests:` and `Spec:` are optional where none exists. A file may end with "Removed or legacy" (see the
anti-goals) and "Known limits" (one line each, linking the followups file).

## The new `AGENTS.md`

Sections, in order:

1. **Important Directive for Agents**: unchanged.
2. **Project overview**: what the app is, one short paragraph per strategy, and "start at
   `docs/agentic_dev/README.md`".
3. **Agent docs**: the pointer table (every index file, one line on what it covers) and the rules
   below.
4. **Repo map**: top-level folders and what each package and app folder is for, about 30 lines; no
   file lists (a file search finds files; the topic files name the ones that matter).
5. **Commands**: as today, with the demo seed shortened to one line pointing at
   `docs/agentic_dev/testing/demo-seed.md` and the migration narrative replaced by four lines (edit the
   schema, `db:generate`, applied at start-up, hand-edited statements must be pinned in a
   `migration-sql*` test) pointing at `docs/agentic_dev/shared/migrations.md`.
6. **Test matrix**: unchanged.
7. **Calendar data maintenance**: unchanged.
8. **Conventions**: only the project-wide ones (file size, `packages` never import `apps`, money and
   ppm, table prefixes and the shared tables, en/ko catalogs, New York schedules, injectable `fetch`,
   commit style).

### Rules for the index files (to be written into `AGENTS.md`)

- **Read**: start at `docs/agentic_dev/README.md`, open the strategy or shared index, then only the
  topic file the task needs. Do not load a whole folder.
- **Write**: behavior, rules, routes, error codes, UX wording, Telegram texts and test stories go into
  the topic file that owns them, never into `AGENTS.md`. `AGENTS.md` changes only for project-wide
  rules, commands, the test matrix, the repo map and the pointer table.
- **Same change**: a commit that changes behavior updates its topic file in the same commit; a new,
  renamed or removed symbol or file named in a `Code:` line is updated with it (the checker fails
  otherwise). A new topic gets a new file and a row in its index.
- **One home per fact**; elsewhere a link (`[candles](../../shared/candles.md#...)`).
- **The fact format** above; present tense; history only in "Removed or legacy".
- **Size**: index at most 8 KB, topic at most 25 KB, `AGENTS.md` at most 32 KB; over the cap, split and
  re-index.
- **Design record**: specs, plans and followups stay in `docs/superpowers/`; when a feature is built,
  its as-built rules go into the topic files and its spec, plan and followups get one line in the
  strategy's `history.md` (or the shared index). Agent docs do not restate a spec's reasoning.
- **Truth order**: code, then agent docs, then specs. A doc found wrong is fixed in the same change as
  the work that found it.
- `bun test` runs the checker; it must pass.

## The checker test

A test file run by `bun test` with no database (location left to the builder; `scripts/` or a small
`docs` test next to the existing suites both work with Bun's discovery). It checks:

1. Every backticked token under `docs/agentic_dev/` and in `AGENTS.md` that looks like a repo path
   (starts with `apps/`, `packages/`, `scripts/`, `docs/` or `resources/`) exists; a token with `*` or
   `{...}` must match at least one file.
2. In every `Code:` line, each symbol in parentheses occurs as a word in the file it follows.
3. Every `.md` file under `docs/agentic_dev/` is linked from its folder's `README.md`; every folder
   index is linked from `docs/agentic_dev/README.md`; `AGENTS.md` links the root index and every folder
   index.
4. Every relative Markdown link under `docs/agentic_dev/` resolves to a file (and a heading anchor, when
   one is given, to a heading of that file).
5. The size caps.
6. No Hanzi or Cyrillic character in `docs/agentic_dev/` or `AGENTS.md`.

## How the work is done and checked

- **Coverage ledger**: before anything is removed, `AGENTS.md` at the base commit is cut into units
  (each sentence group of the overview, each Conventions bullet, each Commands item, each e2e story),
  and each unit gets its destination file and heading. The ledger is committed as
  `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` with the base commit named; a
  reviewer checks that every unit's facts are at its destination. A unit, or part of one, may be
  marked `dropped: history` with a one-line reason when it only tells the past and neither current
  behavior nor stored data depends on it ("no existing assertion changed", "where it used to book the
  others"); the reviewer checks each such reason. The Repo map's file lists may be marked
  `dropped: listing` (the short repo map and the topic files' `Code:` and `Tests:` lines replace them;
  an annotation on a listed file, such as what a test pins, is not a listing and gets a destination).
  (Builder's call, settled in the design.)
- **Disagreements**: when `AGENTS.md` or a spec says one thing and the code does another, the topic file
  describes what the code does, and the disagreement is logged in the followups file's "Doc and code
  disagree" list (what the old text said, what the code does, file and symbol, and whether it looks
  like a bug). Nothing stops on one, and no product code changes; the owner decides afterwards which
  become issues. (Builder's call, settled in the design.)
- **Reviewer**: a review subagent, not the owner, checks the ledger, the accuracy and the fresh-agent
  questions; the owner reviews the finished branch. (Builder's call, settled in the design.)
- **Writing**: subagents in the worktree, one per strategy and one for shared plus testing, working
  from the ledger, `AGENTS.md` at the base, the code, and for MR and VR the specs (latest spec and code
  win; MR's `README.md` sections on Telegram and screenshots too). The `AGENTS.md` rewrite comes last.
- **Accuracy**: each strategy's files get a review pass that reads the code behind a sample of rules in
  every topic (all of MR and VR's state tables, since those come from code) and fixes what disagrees.
- **Done when**: the checker passes, `bun test` and `bun run typecheck` pass, every ledger unit is
  placed, `AGENTS.md` is under its cap, and a fresh agent given only the new `AGENTS.md` can find, by
  following the indexes, the rule for three sample questions per strategy (the reviewer runs this).

## Left to the builder

- Final topic boundaries and file names inside each folder, within the caps (merge MR's small topics if
  they fit one file; split an IB topic that goes over 25 KB).
- The checker's location, regexes and how it parses `Code:` lines.
- How much of each Mermaid diagram is drawn versus left to the transition table.
- Heading wording and anchors.
- The order of sections within a topic file.
