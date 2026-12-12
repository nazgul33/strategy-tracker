# Agent docs

This tree is for coding agents. It indexes the source: each fact has one home, says what the code does and points at the code that does it. The human documents are `README.md` (the owner's) and `docs/superpowers/` (specs, plans, followups and decisions: the design record).

How to read it: start at this index, open the one folder index your task belongs to, then only the topic file the task needs. Do not load a whole folder.

## Folders

| Index | Covers |
| --- | --- |
| [Mean reversion (MR)](strategies/mr/README.md) | Mean-reversion runs: states, the engine, booking, screenshot fills, the simulator, the web pages, Telegram and the routes. |
| [Value Rebalancing (VR)](strategies/vr/README.md) | Value Rebalancing runs: states, the method and its ladder, books, screenshot fills, the web pages, Telegram and the routes. |
| [Infinite Buying (IB)](strategies/ib/README.md) | Infinite Buying runs: states, the engine, T and replay, reverse mode, the 04:30 job, assumed fills, writes and cycle ends, splits, screenshot intake, the cycle view, the simulator, the web pages, Telegram, the routes and the feature history. |
| [Shared subsystems](shared/README.md) | What every strategy uses: run status and locks, the Telegram bot and capture queue, vision review, notices, prices and closes, recorded splits, intraday candles, the split calendar, the dashboard, the job schedule, settings, the web shell and the migrations. |
| [Testing](testing/README.md) | The test detail (the test matrix itself is in `AGENTS.md`): DB-gated suites and scratch databases, fixtures and fakes, the e2e smoke stories, the demo seed and the measuring scripts. |

## The fact format

Each topic file starts with this header:

```
# <Strategy, Shared or Testing>: <Topic>
Scope: <one line>.
Read with: <links to neighbouring topic files>.
Main code: `<path>`, `<path>`, ...
```

It then has `##` sections, one rule or a tight group of rules each. A section is the rule text, in present tense, followed by a `- Code:` line (each path with its symbols in parentheses), then a `- Tests:` line and a `- Spec:` line (a spec path with the part of it) where they exist:

```
- Code: `<path>` (`<symbol>`, `<symbol>`), `<path>` (...)
- Tests: `<path>`, ...
- Spec: `<path>` (<part>)
```

An example section:

```
## A day the app cannot judge is flagged
While the booked entries and the fills of every unflagged assumed day do not fit together, the newest counted day dated on or before the first failing date gives way and is flagged `misfit`. ...
- Code: `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`)
- Tests: `apps/server/test/ib-assumed-flags.test.ts`
```

Every path is repo-root relative and in backticks, with no line numbers; a bare file name is allowed only where its table or list names the file's folder. One fact has one home; other files link to it. History is kept out, except that a file may end with `## Removed or legacy` (things an agent might search for that no longer exist, or old stored rows that still read differently) and `## Known limits` (one line each, linking the followups file of the feature).

## Keeping it true

The rules for this tree (where a fact goes, the fact format, the size caps, updating a topic file in the same change as the code) live in the "Agent docs" section of `AGENTS.md`. `bun test` runs the checker `scripts/agentic-docs.test.ts` (rules in `scripts/agentic-docs-check.ts`, with `scripts/agentic-docs-md.ts` and `scripts/agentic-docs-repo.ts`):
- every backticked path under `apps/`, `packages/`, `scripts/`, `docs/` or `resources/` exists;
- every backticked bare file name (no `/`, ending in `.ts`, `.tsx`, `.sql`, `.json`, `.md` or `.sh`) is the name of a file at the repo root or under those folders or `prod_helpers/`, `node_modules` left out; a `## Removed or legacy` section is not checked;
- every `Code:` symbol occurs in its file as a whole word: a hyphen counts as part of the word (`ib-cycle` is not found in `ib-cycle-ends`), and an occurrence in a comment counts;
- every topic is linked from its folder index and every folder index from this one;
- every relative link and anchor resolves (a link starting with `/` from the repo root);
- every file is under its size cap, and no Hanzi or Cyrillic character appears.

The ledger that maps every unit of the old `AGENTS.md` to its home, the disagreements found between docs and code, and the tokens deliberately dropped are in `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md`.
