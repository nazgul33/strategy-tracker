# Agent docs (`docs/agentic_dev/`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the strategy and subsystem detail out of the 336 KB `AGENTS.md` into an indexed tree of agent docs under `docs/agentic_dev/`, keep `AGENTS.md` at 32 KB or less with rules for maintaining the tree, and add a test that keeps the tree honest.

**Architecture:** Two small Bun scripts come first: a checker (run by `bun test`) that validates paths, symbols, links, reachability, sizes and characters, and a coverage tool that cuts the base `AGENTS.md` into numbered units and lists the backticked tokens of a unit that no doc holds yet. A ledger in the followups file assigns every unit a destination. Content tasks then write one area each, using the coverage tool as their failing test and the checker as their passing test. `AGENTS.md` is rewritten last, and a final review verifies the whole.

**Tech Stack:** Bun 1.x test runner (`bun:test`), TypeScript (strict, `scripts/tsconfig.json`), Markdown, Mermaid `stateDiagram-v2`.

**Spec:** `docs/superpowers/specs/2026-12-05-agentic-dev-docs-design.md`

## Global Constraints

- Work only in the worktree `/home/nazgul33/.local/share/opencode/worktree/c34a7d/agentic-dev-docs`, branch `docs/agentic-dev-docs`. The base commit is `216bf95`: "the base `AGENTS.md`" is `git show 216bf95:AGENTS.md`.
- No product code changes: nothing under `apps/` or `packages/` is edited. Only these are new code: `scripts/agentic-docs-check.ts`, `scripts/agentic-docs.test.ts`, `scripts/agentic-docs-coverage.ts`, `scripts/agentic-docs-coverage.test.ts`.
- English only. No Hanzi or Cyrillic character anywhere, tests included (write such characters in tests as `\u` escapes).
- Every path is repo-root relative and in backticks. The base `AGENTS.md` writes server paths relative to `apps/server/src/` (`domain/`, `wire/`, `pipeline/`, `market/`, `db/`, `http/`, `sim/`) and web paths relative to `apps/web/src/` (`components/`, `pages/`, `api.*.ts`, `routes.ts`, `i18n/`): expand them. Never add line numbers to a path.
- Size caps: every `README.md` under `docs/agentic_dev/` is at most 8 KB (8192 bytes), every other file there at most 25 KB (25600 bytes), and `AGENTS.md` at most 32 KB (32768 bytes). A topic that would go over is split into two files, both linked from the folder index.
- The fact format (spec "The fact format"). Each topic file starts with:

  ```
  # <Strategy or Shared>: <Topic>
  Scope: <one line>.
  Read with: <links to neighbouring topic files that exist already>.
  Main code: `<path>`, `<path>`, ...
  ```

  It then has `##` sections, one rule or a tight group of rules each. A section is the rule text, in present tense, followed by `- Code: \`<path>\` (\`<symbol>\`, \`<symbol>\`), \`<path>\` (...)`, then `- Tests: \`<path>\`, ...` and `- Spec: \`<path>\` (<part>)` where they exist. A file may end with `## Removed or legacy` (things an agent might search for that no longer exist, or old stored rows that still read differently) and `## Known limits` (one line each, linking the followups file).
- Rewording rule: the base bullets are dense and correct. Split them into sections and fix the grammar for the new layout, but keep every condition, error code, field name, ordering rule, number and exception. Shorten only history ("used to", "is gone", "no existing assertion changed"), which goes to "Removed or legacy" or is dropped in the ledger with a reason.
- One home per fact. Other files link to it (`[the cycle end](writes.md#a-write-that-ends-the-cycle)`).
- Truth order: code, then the base `AGENTS.md`, then specs. When they disagree, the doc says what the code does and a row is added to "Doc and code disagree" in the followups file. Nothing stops on a disagreement.
- The followups file is `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md`. Its sections are `## Ledger`, `## Doc and code disagree`, `## Dropped tokens`, and later `## Fresh-agent check`.
- Every content task: before it writes, `bun scripts/agentic-docs-coverage.ts missing <its units>` lists tokens (exit 1). When it is done, the same command prints nothing (exit 0), `bun test scripts/agentic-docs.test.ts` passes, its ledger rows name the final destinations, and one commit holds its files.
- "Read with" may only link files that exist when the line is written. Task 14 revisits the IB ones; Tasks 16 and 17 do the same for MR and VR.
- Commit messages: `test:` for the checker and coverage tasks, `docs:` for the rest.

## Review Focus

1. **A rule that keeps its tokens but loses a condition** (an "unless", an order of checks, "only while"). The coverage tool cannot see it. Every content task's review step compares each of its units sentence by sentence with the destination sections.
2. **A `Code:` pointer whose symbol exists but does not implement the rule** (the checker only proves the word occurs). Every content task opens each pointed function before committing.
3. **MR and VR states taken from superseded specs.** Tasks 15 to 17 build every state list from the schema enums and types, then check each value with grep.
4. **One fact written in two files**, which will drift. Task 19 runs the duplicate-sentence scan.
5. **An index whose scope lines send an agent to the wrong file.** Task 19's fresh-agent check asks questions that can only be answered by following the indexes.

---

### Task 1: The checker and the skeleton tree

**Files:**
- Create: `scripts/agentic-docs-check.ts`
- Create: `scripts/agentic-docs.test.ts`
- Create: `docs/agentic_dev/README.md`, `docs/agentic_dev/strategies/mr/README.md`, `docs/agentic_dev/strategies/vr/README.md`, `docs/agentic_dev/strategies/ib/README.md`, `docs/agentic_dev/shared/README.md`, `docs/agentic_dev/testing/README.md`

**Interfaces:**
- Produces (in `scripts/agentic-docs-check.ts`):
  - `export const INDEX_MAX_BYTES = 8192`, `export const TOPIC_MAX_BYTES = 25600`, `export const AGENTS_MAX_BYTES = 32768`
  - `export function pathTokens(md: string): string[]`: backticked spans matching `^(apps|packages|scripts|docs|resources)/[^\s]*$`, in order, fenced blocks included
  - `export function codeLines(md: string): { path: string; symbols: string[] }[]`: for lines matching `^\s*- Code: `, each backticked path token with the backticked spans inside the `( ... )` that follows it
  - `export function linkTargets(md: string): string[]`: targets of `[text](target)`, skipping `http:`, `https:` and `mailto:`
  - `export function slug(heading: string): string`: GitHub style: lowercase, backticks removed, every character other than letters, digits, space, `-` and `_` removed, each space turned into `-`
  - `export function headingSlugs(md: string): Set<string>`: slugs of the `#` headings outside fenced blocks
  - `export function forbiddenChars(text: string): string[]`: distinct characters in `\u3400-\u4DBF`, `\u4E00-\u9FFF` or `\u0400-\u04FF`, in order of first occurrence
  - `export function checkDocs(root: string, opts: { agents: boolean }): string[]`: problems, each `"<repo-relative file>: <message>"`

- [ ] **Step 1: Write the failing tests** in `scripts/agentic-docs.test.ts`

```ts
import { describe, test, expect } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathTokens, codeLines, linkTargets, slug, forbiddenChars, checkDocs, TOPIC_MAX_BYTES } from './agentic-docs-check'

const ROOT = join(import.meta.dir, '..')
const IB = 'docs/agentic_dev/strategies/ib'

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agentic-docs-'))
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true })
    writeFileSync(join(root, p), body)
  }
  return root
}

const CLEAN = {
  'apps/x.ts': 'export function f() {}\n',
  'docs/agentic_dev/README.md': '[ib](strategies/ib/README.md)\n',
  [`${IB}/README.md`]: '[a](a.md)\n',
  [`${IB}/a.md`]: '# IB: A\n## Rule one\nText.\n- Code: `apps/x.ts` (`f`)\n',
}

describe('parsers', () => {
  test('pathTokens keeps repo-root paths only', () => {
    expect(pathTokens('`apps/a.ts`, `packages/b/`, `domain/ib/x.ts`, `/api/ib`, `ib-cycle-ends`')).toEqual(['apps/a.ts', 'packages/b/'])
  })
  test('codeLines reads each path with its symbols', () => {
    expect(codeLines('- Code: `apps/a.ts` (`f`, `repo.g`), `apps/b.ts`\n- Tests: `apps/t.test.ts`')).toEqual([
      { path: 'apps/a.ts', symbols: ['f', 'repo.g'] },
      { path: 'apps/b.ts', symbols: [] },
    ])
  })
  test('linkTargets skips web links', () => {
    expect(linkTargets('[a](b.md#c) [d](https://x.y) [e](#f)')).toEqual(['b.md#c', '#f'])
  })
  test('slug follows GitHub', () => {
    expect(slug('A day the app cannot judge is flagged')).toBe('a-day-the-app-cannot-judge-is-flagged')
    expect(slug('`ib-cycle-ends`: the 409')).toBe('ib-cycle-ends-the-409')
    expect(slug('Books, T and replay')).toBe('books-t-and-replay')
  })
  test('forbiddenChars finds Hanzi and Cyrillic, not Hangul', () => {
    expect(forbiddenChars('abc \uD55C\uAD6D')).toEqual([])
    expect(forbiddenChars('x \u4E2D y')).toEqual(['\u4E2D'])
    expect(forbiddenChars('\u0414\u0430')).toEqual(['\u0414', '\u0430'])
  })
})

describe('checkDocs', () => {
  test('a clean tree has no problems', () => {
    expect(checkDocs(tree(CLEAN), { agents: false })).toEqual([])
  })
  test('a topic missing from its index', () => {
    expect(checkDocs(tree({ ...CLEAN, [`${IB}/b.md`]: '# IB: B\n' }), { agents: false }))
      .toEqual([`${IB}/b.md: not linked from ${IB}/README.md`])
  })
  test('a missing path and a missing symbol', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n- Code: `apps/y.ts` (`f`), `apps/x.ts` (`g`)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/a.md: missing path apps/y.ts`,
      `${IB}/a.md: symbol g not found in apps/x.ts`,
    ])
  })
  test('a broken link and a broken anchor', () => {
    const t = tree({ ...CLEAN, [`${IB}/README.md`]: '[a](a.md#nope) [z](z.md)\n' })
    expect(checkDocs(t, { agents: false })).toEqual([
      `${IB}/README.md: broken anchor a.md#nope`,
      `${IB}/README.md: broken link z.md`,
    ])
  })
  test('a topic over its cap', () => {
    const t = tree({ ...CLEAN, [`${IB}/a.md`]: '# IB: A\n' + 'x'.repeat(TOPIC_MAX_BYTES) })
    expect(checkDocs(t, { agents: false })).toEqual([`${IB}/a.md: ${TOPIC_MAX_BYTES + 8} bytes, over ${TOPIC_MAX_BYTES}`])
  })
  test('agents mode wants AGENTS.md to link every index', () => {
    const t = tree({ ...CLEAN, 'AGENTS.md': '[root](docs/agentic_dev/README.md)\n' })
    expect(checkDocs(t, { agents: true })).toEqual([`AGENTS.md: not linked to ${IB}/README.md`])
  })
  test('the real tree has no problems', () => {
    expect(checkDocs(ROOT, { agents: false })).toEqual([])
  })
})
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: FAIL (cannot resolve `./agentic-docs-check`).

- [ ] **Step 3: Implement `scripts/agentic-docs-check.ts`** with the Interfaces above. `checkDocs` reads every `docs/agentic_dev/**/*.md` (with `Bun.Glob`), and in agents mode also `AGENTS.md`. Its rules:
  1. Each path token exists. A token with `*`, `?` or `{` must match at least one file (`Bun.Glob` against `root`). A token ending in `/` must be a directory.
  2. For each `Code:` path that exists, each of its symbols, cut at its first `(` and then at its last `.`, occurs as a whole word in the path's file, or in any file the glob matches. The symbols of a missing path are not checked: rule 1 already reports the path.
  3. A non-`README.md` file is linked from the `README.md` in its own folder. A link's file part counts, so `a.md#x` links `a.md`. Each non-root `README.md` is linked from `docs/agentic_dev/README.md`. In agents mode, `AGENTS.md` links `docs/agentic_dev/README.md` and every non-root `README.md` (message `AGENTS.md: not linked to <path>`).
  4. Each relative link resolves to a file or a directory. A `#anchor` on a `.md` target, or on the same file, must be in that file's `headingSlugs` (message `broken anchor <target>`, else `broken link <target>`).
  5. Sizes: `README.md` against `INDEX_MAX_BYTES`, other files against `TOPIC_MAX_BYTES`, and in agents mode `AGENTS.md` against `AGENTS_MAX_BYTES` (message `<bytes> bytes, over <cap>`).
  6. `forbiddenChars` finds nothing (message `forbidden characters <chars>`).

  Problems are sorted by file, then in the order of the rules above.

- [ ] **Step 4: Write the skeleton tree.**
  - `docs/agentic_dev/README.md` (at most 8 KB) has these sections:
    - `# Agent docs`
    - What this tree is for (agents; the human docs are `README.md` and `docs/superpowers/`).
    - How to read it: this index, then one folder index, then one topic file.
    - `## Folders`: a table linking the five folder `README.md` files, with one line each on what they cover.
    - `## The fact format`: the header and the section format from Global Constraints, with this example section:
      - heading: `## A day the app cannot judge is flagged`
      - `- Code: \`apps/server/src/domain/ib/assumed-fit.ts\` (\`daysThatGiveWay\`)`
      - `- Tests: \`apps/server/test/ib-assumed-flags.test.ts\``
    - `## Keeping it true`: one paragraph saying that the rules live in the "Agent docs" section of `AGENTS.md` and that `bun test` runs the checker `scripts/agentic-docs.test.ts`. Do not name the followups file yet: it does not exist until Task 2, and the checker would report it as a missing path.
  - Each folder `README.md` starts with:
    - a title: `# Mean reversion (MR): agent index`, `# Value Rebalancing (VR): agent index`, `# Infinite Buying (IB): agent index`, `# Shared subsystems: agent index` or `# Testing: agent index`;
    - a `Scope:` line;
    - `## Topics` with the table header `| File | Covers | Main code |` and no rows;
    - `## Design record`, empty.

- [ ] **Step 5: Run the tests and see them pass**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: PASS, all tests.

Run: `bun run typecheck`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
git add scripts/agentic-docs-check.ts scripts/agentic-docs.test.ts docs/agentic_dev
git commit -m "test: checker for the agent docs tree, and its skeleton"
```

---

### Task 2: The coverage tool and the ledger

**Files:**
- Create: `scripts/agentic-docs-coverage.ts`
- Create: `scripts/agentic-docs-coverage.test.ts`
- Create: `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md`

**Interfaces:**
- Produces (in `scripts/agentic-docs-coverage.ts`):
  - `export type Unit = { id: string; section: string; text: string }`
  - `export function unitsOf(agentsMd: string): Unit[]`: the units of the sections below, in file order. Ids are a letter and a two-digit number counted per letter:
    - `D`: "Important Directive for Agents.", one unit per `- ` bullet.
    - `O`: "Project overview", one unit per sentence of the paragraph, split on `/(?<=\.)\s+(?=[A-Z])/`.
    - `R`: "Repo map", one unit per non-empty line inside the code fence.
    - `K`: "Commands", one unit per `- ` bullet.
    - `T`: "Test matrix", one unit for the whole section body.
    - `M`: "Calendar data maintenance", one unit for the whole section body.
    - `C`: "Conventions", one unit per `- ` bullet.
  - `export function backticked(text: string): string[]`: the backticked spans
  - `export function droppedTokens(followupsMd: string): Set<string>`: the first backticked span of each `- ` line under `## Dropped tokens`, up to the next `## `
  - `export function missingTokens(unit: Unit, corpus: string, dropped: Set<string>): string[]`: distinct tokens of the unit that are neither a substring of `corpus` nor in `dropped`
  - CLI, guarded by `import.meta.main`: `bun scripts/agentic-docs-coverage.ts list | show <ids...> | missing [<ids...>] [--with-agents] [--base <rev>]`.
    - The base defaults to `216bf95` and is read with `git show <rev>:AGENTS.md`.
    - `list` prints `<id>\t<first 80 characters>`.
    - `show` prints each unit's id and full text.
    - `missing` prints `<id>\t<token>` for each missing token of the given units (all units when none are given), minus the dropped tokens of the followups file. Its corpus is every `docs/agentic_dev/**/*.md`, plus the current `AGENTS.md` only with `--with-agents`: until Task 18 rewrites it, the current `AGENTS.md` still holds every token. It exits 1 when it printed anything, else 0.

- [ ] **Step 1: Write the failing tests** in `scripts/agentic-docs-coverage.test.ts`

```ts
import { test, expect } from 'bun:test'
import { unitsOf, backticked, droppedTokens, missingTokens } from './agentic-docs-coverage'

const SAMPLE = [
  '# x', '', '## Important Directive for Agents.', '- one', '- two', '',
  '## Project overview', '', 'First sentence. Second `a.ts` sentence.', '',
  '## Repo map', '', '```', 'line one', '', '  line two', '```', '',
  '## Commands', '', '- `bun test`', '',
  '## Test matrix', '', 'table', '',
  '## Calendar data maintenance', '', 'text', '',
  '## Conventions', '', '- c one `x`', '- c two',
].join('\n')

test('unitsOf numbers every unit per section letter', () => {
  const units = unitsOf(SAMPLE)
  expect(units.map((u) => u.id)).toEqual(['D-01', 'D-02', 'O-01', 'O-02', 'R-01', 'R-02', 'K-01', 'T-01', 'M-01', 'C-01', 'C-02'])
  expect(units[3].text).toBe('Second `a.ts` sentence.')
  expect(units[5].text).toBe('  line two')
})
test('backticked spans', () => {
  expect(backticked('a `x` b `y`')).toEqual(['x', 'y'])
})
test('droppedTokens reads only its own section', () => {
  expect(droppedTokens('## Dropped tokens\n- `#7` caption example\n- `foo` gone\n## Next\n- `bar` x')).toEqual(new Set(['#7', 'foo']))
})
test('missingTokens skips what the corpus holds and what was dropped', () => {
  expect(missingTokens({ id: 'C-01', section: 'Conventions', text: '- a `x` `y` `z` `y`' }, 'has x', new Set(['z']))).toEqual(['y'])
})
```

- [ ] **Step 2: Run them and see them fail**

Run: `bun test scripts/agentic-docs-coverage.test.ts`
Expected: FAIL (cannot resolve the module).

- [ ] **Step 3: Implement `scripts/agentic-docs-coverage.ts`** with the Interfaces above.

- [ ] **Step 4: Run the tests and the tool**

Run: `bun test scripts/` then `bun run typecheck`
Expected: PASS; exit 0.

Run: `bun scripts/agentic-docs-coverage.ts list | cut -c1 | sort | uniq -c`
Expected: `94 C`, `4 D`, `8 K`, `1 M`, `32 O`, `58 R`, `1 T`.

Run: `bun scripts/agentic-docs-coverage.ts missing C-36 | head -3`
Expected: three `C-36\t<token>` lines (the tree has no topic yet), exit 1.

- [ ] **Step 5: Write the followups file** with these sections:
  - A head paragraph naming the base `216bf95`.
  - `## Ledger`: a table `| Unit | Starts with | Destination |`, one row per unit from `list`, with the destination taken from the mapping below. Write destinations as repo-relative paths under `docs/agentic_dev/`, or `AGENTS.md`, or `dropped: listing`, or `dropped: history — <reason>`.
  - `## Doc and code disagree`: a table `| Doc | Old text said | Code does | Code | Looks like a bug? |`, with no rows yet.
  - `## Dropped tokens`: no lines yet.

  Then add one sentence to the "Keeping it true" section of `docs/agentic_dev/README.md`, naming the ledger and its path (`docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md`).

  **Mapping.** A unit split over two files lists both. Writers may move a row's destination when they split differently; they update the row.

  | Units | Destination |
  |---|---|
  | D-01…D-04, K-01…K-06, T-01, M-01, C-01, C-02, C-03, C-91…C-94 | `AGENTS.md` |
  | O-01, O-02 | `AGENTS.md` (short overview) |
  | C-04 | `AGENTS.md` (prefix rule and shared table list); its IB notes go to `strategies/ib/reverse.md` and `strategies/ib/sim.md`; the `runRepo` note goes to `shared/runs-and-locks.md` |
  | O-03 | `strategies/mr/README.md`, `strategies/vr/README.md` (design record) |
  | O-04, O-05, O-06 | `strategies/vr/README.md`, `strategies/vr/capture.md` |
  | O-07…O-14, O-22, O-24…O-32 | `strategies/ib/history.md` |
  | O-15 | `shared/dashboard.md` |
  | O-16, O-17, O-18 | `shared/web-shell.md`, `shared/capture-and-bot.md` |
  | O-19, O-20, O-21, O-23 | `shared/README.md` (design record) |
  | R-01…R-12, R-13…R-15, R-26, R-27, R-29…R-31, R-34…R-36 | `AGENTS.md` (short repo map); their file lists are `dropped: listing`; R-10's and R-12's test annotations go to the IB topic that owns each test |
  | R-16…R-22 | `dropped: listing` |
  | R-23, R-24 | `shared/migrations.md` |
  | R-25, R-28 | `testing/unit-and-db.md` |
  | R-32, R-33 | `strategies/ib/cycle-view.md`, `strategies/ib/sim.md` |
  | R-37, R-38, R-39 | `testing/README.md`, `testing/e2e-mr-vr.md` |
  | R-40…R-43 | `testing/e2e-mr-vr.md` |
  | R-44…R-47 | `testing/e2e-ib.md` |
  | R-48…R-52 | `testing/e2e-ib-more.md` |
  | R-53, R-55 | `testing/e2e-candles.md` |
  | R-54, R-56 | `testing/e2e-calendar-and-sim.md` |
  | R-57, R-58, K-07 | `testing/tools.md` (K-07 also a one-line pointer in `AGENTS.md`) |
  | K-08 | `shared/migrations.md` (and four lines in `AGENTS.md`) |
  | C-05…C-08 | `shared/capture-and-bot.md` |
  | C-09 | `strategies/vr/books.md` (the ladder sentences: `strategies/vr/method.md`) |
  | C-10 | `strategies/vr/capture.md` |
  | C-11 | `shared/dashboard.md` |
  | C-12, C-15, C-34, C-89 | `shared/prices-and-closes.md` |
  | C-13, C-14, C-60 | `shared/splits.md` |
  | C-16, C-17, C-18 | `shared/candles-store.md` |
  | C-19, C-21 | `shared/candles-collect.md` |
  | C-20, C-22, C-24 | `shared/candles-job.md` |
  | C-23 | `shared/candles-ui.md` |
  | C-25…C-28 | `shared/split-calendar.md` |
  | C-29…C-33 | `shared/split-decisions.md` |
  | C-35 | `strategies/ib/engine.md` (the replay), `strategies/ib/day-log.md` (`ib_day_logs` and the sent rows) |
  | C-37, C-72 | `strategies/ib/engine.md` |
  | C-59 | `strategies/ib/day-log.md` |
  | C-36 | `strategies/ib/reverse.md` |
  | C-61, C-62, C-63, C-65 | `strategies/ib/morning.md` |
  | C-48, C-50, C-51, C-58 | `strategies/ib/telegram.md` |
  | C-38…C-44, C-47 | `strategies/ib/assumed.md` |
  | C-46 | `strategies/ib/settles.md` |
  | C-45, C-54, C-57 | `strategies/ib/writes.md` |
  | C-53, C-55, C-56 | `strategies/ib/splits.md` |
  | C-66, C-67 | `strategies/ib/split-expected.md` |
  | C-69, C-70, C-71 | `strategies/ib/split-holds.md` |
  | C-73…C-77 | `strategies/ib/capture.md` |
  | C-78…C-81 | `strategies/ib/pending.md` |
  | C-82…C-87 | `strategies/ib/vision-review.md` |
  | C-64 | `strategies/ib/cycle-view.md` |
  | C-88 | `strategies/ib/sim.md` |
  | C-49, C-52, C-68 | `strategies/ib/web.md` |
  | C-90 | `strategies/mr/engine.md` |

- [ ] **Step 6: Commit**

```bash
git add scripts/agentic-docs-coverage.ts scripts/agentic-docs-coverage.test.ts docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md
git commit -m "test: coverage tool for the AGENTS.md move, and the ledger"
```

---

### How every content task runs (Tasks 3 to 17)

Each content task below gives its files, its units, its sources and what its files hold. Every content task follows these steps:

- [ ] **Step 1: See the gap.** Run `bun scripts/agentic-docs-coverage.ts missing <the task's units>`. Expected: token lines and exit 1. (A task whose sources are code and specs only, such as MR and VR, skips this step and checks its states against the schema instead, as the task says.)
- [ ] **Step 2: Read the sources.** Run `bun scripts/agentic-docs-coverage.ts show <units>`, then read the specs and the code the task names. Open every function the task will point at.
- [ ] **Step 3: Write the files** in the fact format and within the caps:
  - Add one row per new file to the folder `README.md` topic table (`| [file.md](file.md) | <covers> | \`<main code dir or file>\` |`).
  - Update the task's ledger rows.
  - Log each disagreement in "Doc and code disagree".
  - Add each token deliberately left out under "Dropped tokens" (`- \`token\` — reason`), for history or listing only.
- [ ] **Step 4: Check the move.** Compare each unit with its sections sentence by sentence (Review Focus 1). Then run `bun scripts/agentic-docs-coverage.ts missing <units>` (expected: no output, exit 0) and `bun test scripts/` (expected: PASS).
- [ ] **Step 5: Commit** the task's files, the folder index and the followups file: `git commit -m "docs: agent docs: <area>"`.

### Task 3: Shared, part 1 (runs, capture and bot, notices, prices, splits, dashboard, jobs, web shell, migrations)

**Files:** `docs/agentic_dev/shared/`: `runs-and-locks.md`, `capture-and-bot.md`, `vision-review.md`, `notices.md`, `prices-and-closes.md`, `splits.md`, `dashboard.md`, `jobs.md`, `web-shell.md`, `migrations.md`; `shared/README.md` (rows, and the design record of these subsystems).

**Units:** C-05, C-06, C-07, C-08, C-11, C-12, C-13, C-14, C-15, C-34, C-60, C-89, O-15, O-16, O-17, O-18, R-23, R-24, K-08, and C-04's `runRepo` note.

**Sources:** the units; `README.md` sections "Telegram", "The bot asks first", "Screenshot upload (web)", "Reading a failed capture", "Web app addresses", "Schedules", "Calendar caveat (NYSE data)" and "Bar-cache caveat (corporate actions)"; specs `2026-11-23-pipeline-notices-and-system-feed-design.md`, `2026-11-23-notice-followups-design.md`, `2026-11-23-web-errors-and-a11y-design.md`, `2026-11-24-capture-error-messages-design.md`, `2026-11-24-web-screenshot-upload-design.md`, `2026-11-26-runs-dashboard-design.md`, `2026-11-29-strategy-menus-design.md`, `2026-11-16-pending-vision-review-design.md` (the shared page only); code under `apps/server/src/wire/`, `apps/server/src/pipeline/wire.ts`, `apps/server/src/domain/run-lock.ts`, `apps/server/src/market/`, `apps/web/src/routes.ts`, `apps/web/src/App.tsx`, `apps/server/db/migrations/`.

**Contents:**
- `runs-and-locks.md`: `strategy_runs`, statuses, `withRunLock` and `withRunLocks` (not reentrant, sorted ids), and the `runRepo` note.
- `capture-and-bot.md`: C-05 to C-08, the captures route, the failed-capture messages, and the start-up sweep's shared part.
- `vision-review.md`: the shared page and entry (MR and IB sources link here; IB's own rules stay in Task 11).
- `notices.md`: `broadcastNotice`, `notifications`, the System notices feed.
- `prices-and-closes.md`: `price_history`, the bar cache, the close jobs, the provider's limits.
- `splits.md`: `price_splits`, the recorder, the split notice, `known-splits`.
- `jobs.md`: the cron table, one row per job (time, file, function, the topic that owns it).
- `web-shell.md`: addresses, menus, not-available pages, i18n, theme.
- `migrations.md`: one section per migration note of K-08, plus the how-to.

### Task 4: Shared, part 2 (candles)

**Files:** `docs/agentic_dev/shared/`: `candles-store.md`, `candles-collect.md`, `candles-job.md`, `candles-ui.md`; `shared/README.md` rows and design record (O-19, O-20, O-23).

**Units:** C-16, C-17, C-18, C-19, C-20, C-21, C-22, C-23, C-24, O-19, O-20, O-23.

**Sources:** the units; `README.md` "Price candles"; specs `2026-12-01-intraday-candles-design.md`, `2026-12-01-candle-holds-design.md` and `2026-12-02-ib-sim-design.md` (stage 1); code under `apps/server/src/market/price-bars.ts`, `apps/server/src/market/price-bar-terms.ts`, `apps/server/src/pipeline/price-bars.ts`, `apps/server/src/pipeline/bar-removal.ts`, `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/db/price-bar-adjust.ts`, `apps/server/src/wire/price-bars*.ts`, `apps/server/src/http/routes/price-bars*.ts`, `packages/market-data/src/intraday.ts` and `apps/web/src/components/PriceBar*.tsx`.

**Contents:**
- `candles-store.md`: the tables, `store`, the hold columns, `restart`, `remove`, split adjustment.
- `candles-collect.md`: `collectBars`, its guards in code order, the hold and its release, and backfill.
- `candles-job.md`: the 34 runs, the takeover, the three IB steps (linking the IB topics once those exist; until then naming the functions), the daily notice, the removal check.
- `candles-ui.md`: `barTickers`, the status route, the restart route, the collect and ready routes, the Settings table.

A state diagram of a ticker (collected, backfilling, behind, held, no candles, not collected, told, removed) goes in `candles-job.md`, under its own heading.

### Task 5: Shared, part 3 (split calendar)

**Files:** `docs/agentic_dev/shared/split-calendar.md`, `docs/agentic_dev/shared/split-decisions.md`; `shared/README.md` rows and design record (O-21).

**Units:** C-25, C-26, C-27, C-28, C-29, C-30, C-31, C-32, C-33, O-21.

**Sources:** the units; `README.md` "Split calendar"; spec `2026-12-01-split-calendar-design.md`; code `packages/market-data/src/split-calendar.ts`, `apps/server/src/db/repos-split-calendar.ts`, `apps/server/src/domain/split-calendar*.ts`, `apps/server/src/domain/split-decisions.ts`, `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `apps/server/src/wire/split-decisions-notice.ts`, `apps/server/src/http/routes/split-calendar.ts`, and `apps/web/src/components/Split*.tsx` and `useSplitDecision.ts`.

**Contents:**
- `split-calendar.md`: the reader, the table, the entry states (with a state diagram: upcoming, waiting, recorded, owner, decision, dismissed, gone), and the job.
- `split-decisions.md`: hold explanations, the board's three decision kinds, the routes, the decision messages, and the Settings UI.

### Task 6: Testing

**Files:** `docs/agentic_dev/testing/`: `README.md` (rows and an overview of the smoke), `unit-and-db.md`, `e2e-mr-vr.md`, `e2e-ib.md`, `e2e-ib-more.md`, `e2e-candles.md`, `e2e-calendar-and-sim.md`, `tools.md`.

**Units:** R-25, R-28, R-37 … R-58, K-07.

**Sources:** the units; the "Test matrix" and "Testing" sections of `AGENTS.md` and `README.md`; `scripts/e2e.ts` (step order).

**Contents:**
- The e2e story texts move whole, one `##` section per story group, each starting with a `- Files:` line that lists the story's scripts. They are reworded only to fix paths and history.
- `unit-and-db.md`: the DB-gated files and scratch databases, the test-name groups by area of R-25, and the web test fixtures of R-28.
- `tools.md`: the demo seed (all of K-07), `measure-ib-routes.ts`, `measure-ib-routes-seed.ts`, `measure-bar-backfill.ts` and `ib-run-log.ts`.
- Split `e2e-ib-more.md` again if it goes over 25 KB (for example, a separate `e2e-ib-candles.md`).

### Task 7: IB, part 1 (engine, day log, reverse settings)

**Files:** `docs/agentic_dev/strategies/ib/`: `engine.md`, `day-log.md`, `reverse.md`; IB `README.md` rows.

**Units:** C-35, C-36, C-37, C-59, C-72, C-04 (the `ib_reverse_changes` note), R-10 (the annotations of `ib-books-stepper`, `ib-replay-closes`, `ib-reverse`, `ib-replay-reverse`, `ib-explain-reverse`, `ib-books-t`, `ib-replay-price` and `ib-books-manual-cash`; the last goes to `writes.md` in Task 9, so leave it in the ledger for Task 9).

**Sources:** the units; `docs/superpowers/specs/2026-11-28-ib-v4-method.md` section 11; specs `2026-12-04-ib-t-rework-design.md`, `2026-12-03-ib-reverse-threshold-design.md` and `2026-12-03-ib-reverse-followups-design.md`; code `packages/strategies/src/ib/` (all), `apps/server/src/domain/ib/{load,cycles,view,day-log,log-check,log-light,sent-orders,reverse-change,settings-check,reverse-view,reverse-take-back,plan-blocked,runs}.ts`, `apps/server/src/http/routes/ib-settings.ts` and `apps/server/src/http/routes/ib-log.ts`.

**Contents:**
- `engine.md`: what is replayed and from what; closes through splits (`ibCloseAt`); T and K; the budget; reverse mode entry, stay and exit and `reverseReason`; `IB_ENGINE_VERSION`; the cycle's fee rate.
- `day-log.md`: row kinds and `SENT_KINDS`; provisional versus `resend` logging; the four reads; `created_at` from the app's clock; `sentOrdersOf`; the log check and what is not checkable; closed cycles reading no `price_history`.
- `reverse.md`: the threshold and the price trigger, their three stores, the save, the check, `reverseFrom`, take back, the run detail's `reverse`, and the UI fields and modal wording.

### Task 8: IB, part 2 (the 04:30 job, reference price, Telegram)

**Files:** `docs/agentic_dev/strategies/ib/morning.md`, `docs/agentic_dev/strategies/ib/telegram.md`; IB `README.md` rows.

**Units:** C-48, C-50, C-51, C-58, C-61, C-62, C-63, C-65, R-12 (its telegram test annotations).

**Sources:** the units; `README.md` "Infinite Buying: unbooked days run on assumed fills" (its reference-price and during-the-day parts); specs `2026-12-05-ib-reference-price-design.md` and `2026-12-03-ib-fetch-reference-design.md`; code `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/pipeline/ib-morning-state.ts`, `apps/server/src/domain/ib/{reference-price,fetch-reference,resend,order-day}.ts`, `apps/server/src/wire/{ib-premarket,ib-orders,ib-actions,ib-status,ib-take-profit-notice,ib-after-candles}.ts`, `apps/server/src/http/routes/ib-reference.ts` and `packages/telegram/src/{ib,ib-assumed,ib-take-profit,ib-cycle-end,ib-words,bot}.ts` with the `i18n-ib*.ts` catalogs.

**Contents:**
- `morning.md`: passes and their order, the pending set, provisional plans, `storeReference` and its four storing paths, `finalizeReference` and `replaceProvisional`, and "Try fetching the current price".
- `telegram.md`: every IB message, by catalog key: when it is sent, its kind for `broadcastNotice`, and its marks in `ib_day_notices`. Also every callback (`ib:s:`, `ib:f:`, `ib:fc:`, `ib:sc:`, `ib:x:`), the take-profit line, gained days, and `/status`.

### Task 9: IB, part 3 (assumed fills, settles, write rules)

**Files:** `docs/agentic_dev/strategies/ib/assumed.md`, `settles.md`, `writes.md`; IB `README.md` rows.

**Units:** C-38, C-39, C-40, C-41, C-42, C-43, C-44, C-45, C-46, C-47, C-54, C-57, R-10 (the `ib-books-manual-cash` annotation).

**Sources:** the units; `README.md` "Infinite Buying: unbooked days run on assumed fills" and "The take-profit during the day"; specs `2026-11-29-ib-assumed-fills-design.md` (Parts 1 and 2), `2026-12-01-ib-candles-in-use-design.md` and `2026-12-04-ib-fills-vs-assumed-design.md`; code `apps/server/src/domain/ib/{assumed,assumed-fit,assumed-views,assumed-early,day-judgement,fill-place,slice,settle,settle-undo,entry,booking,corrections,cash-rule,cycle-end,write-errors,cycles,early-loss}.ts`, `packages/strategies/src/ib/{assume,take-profit,books}.ts`, `apps/server/src/db/repos-ib-settle.ts` and `apps/server/src/http/routes/ib-entries.ts`.

**Contents:**
- `assumed.md`: assumed days, what a close implies, flags and fit, candles loaded, take-profit judgement, orders as judged, the day itself (early), and fill place.
- `settles.md`: the two settles, the records, sending changed orders, and Undo.
- `writes.md`: `checkWrite` and `ib-settle-first`, the order of checks, `beginWrite` and `landing`, the lock of an ended cycle, a write that ends the cycle (409 and 422), `IbClosing`, cash and manual corrections, and "no cycle opens on an assumption".

### Task 10: IB, part 4 (splits)

**Files:** `docs/agentic_dev/strategies/ib/splits.md`, `split-holds.md`, `split-expected.md`; IB `README.md` rows.

**Units:** C-53, C-55, C-56, C-66, C-67, C-69, C-70, C-71, R-10 (the `ib-math` annotation).

**Sources:** the units; `README.md` "An Infinite Buying run on a split morning" and "What the Telegram messages say"; specs `2026-11-29-ib-assumed-fills-design.md` (Part 4) and `2026-12-05-ib-splits-design.md`; code `apps/server/src/domain/ib/{splits,split-views,owner-split,owner-split-remove,replaceable-answer,split-merge,split-merge-run,split-others,ticker-locks,split-hold,split-hold-rule,split-check,split-block,expected-split,corrections}.ts`, `apps/server/src/wire/{ib-after-split,ib-split-jump,ib-split-fraction,ib-split-merge}.ts`, `apps/server/src/pipeline/ib-day.ts` (the waiting paths) and `packages/strategies/src/ib/math.ts`.

**Contents:**
- `splits.md`: assumed splits and answers, mismatches, the owner's split (entry, replace, ticker locks, other runs, removal), and pairs and the merge.
- `split-holds.md`: holds (triggers, cover and explain, release), the plan's split block, and the pre-market jump and fractional notice.
- `split-expected.md`: blocked by an expected split, the 04:30 job's waiting paths, and `makeIbAfterSplit`.

### Task 11: IB, part 5 (screenshots, pending rows, vision review)

**Files:** `docs/agentic_dev/strategies/ib/capture.md`, `pending.md`, `vision-review.md`; IB `README.md` rows.

**Units:** C-73 … C-87.

**Sources:** the units; `README.md` "Infinite Buying: unbooked days run on assumed fills" (the screenshot part) and "Keeping an Infinite Buying screenshot for review"; specs `2026-11-29-ib-assumed-fills-design.md` (Part 3) and `2026-12-01-ib-vision-review-design.md`; code `apps/server/src/domain/ib/{capture,capture-match,pending,pending-all,pending-days,pending-dups,pending-labels,pending-list,pending-review}.ts`, `apps/server/src/db/repos-ib-pending.ts`, `apps/server/src/db/repos-ib-vision.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/http/routes/ib-vision-review.ts` and `apps/web/src/components/ib/IbPending*.tsx`.

**Contents:**
- `capture.md`: intake, matching, labels, marks, and loose fills.
- `pending.md`: the routes, confirm, Confirm all, and the counts.
- `vision-review.md`: what a row remembers, the frozen records, `dropImageIfDone`, the routes, the keep question, and the page. It links `shared/vision-review.md`.

### Task 12: IB, part 6 (cycle view, simulator)

**Files:** `docs/agentic_dev/strategies/ib/cycle-view.md`, `docs/agentic_dev/strategies/ib/sim.md`; IB `README.md` rows.

**Units:** C-64, C-88, R-32, R-33, C-04 (the `ib_sim_` note).

**Sources:** the units; spec `2026-12-02-ib-sim-design.md` (stages 2 and 3); code `apps/server/src/domain/ib/{cycle-days,cycle-day-detail,day-filled,view-cycles}.ts`, `apps/server/src/http/routes/ib-cycles.ts`, `apps/server/src/sim/ib-sim*.ts`, `apps/server/src/db/repos-ib-sim.ts`, `apps/server/src/http/routes/ib-sim.ts`, `apps/web/src/components/ib/cycles/`, `apps/web/src/components/ib/sim/` and `apps/web/src/pages/IbSim*.tsx`.

### Task 13: IB, part 7 (web UX and the route index)

**Files:** `docs/agentic_dev/strategies/ib/web.md`, `docs/agentic_dev/strategies/ib/api.md`; IB `README.md` rows.

**Units:** C-49, C-52, C-68.

**Sources:** the units; the IB topic files written so far; code `apps/server/src/http/routes/ib*.ts` (every route), `apps/web/src/pages/Ib*.tsx`, `apps/web/src/components/ib/` and `apps/web/src/api.ib*.ts`.

**Contents:**
- `web.md`:
  - the IB pages and run-page tabs;
  - a component index with one row per component of `apps/web/src/components/ib/` and `apps/web/src/pages/Ib*.tsx`: what it shows, and a link to the section that owns its rule;
  - the UX facts of C-49, C-52 and C-68.
- `api.md`: one table row per IB route, read from the route files:
  - method and path;
  - route file;
  - domain function;
  - success status and body;
  - errors in the order the code decides them.

  Split it into `api.md` and `api-more.md` if it goes over 25 KB. Each row links the topic section that owns the route.

### Task 14: IB, part 8 (states, history, index)

**Files:** `docs/agentic_dev/strategies/ib/states.md`, `docs/agentic_dev/strategies/ib/history.md`, `docs/agentic_dev/strategies/ib/README.md` (full); the "Read with" lines of every IB file.

**Units:** O-07 … O-14, O-22, O-24 … O-32.

**Contents:**
- `states.md`: one `stateDiagram-v2` and one transition table (from, to, trigger, code link) for each of these, built from the IB topics and checked against the types (`IbPlanView['blocked']`, the enums in `apps/server/src/db/schema-ib.ts`):
  - run status;
  - cycle;
  - mode;
  - day;
  - plan blocked;
  - split and answer;
  - pair;
  - hold;
  - reference price;
  - pending row and its labels;
  - settle record.
- `history.md`: one row per built feature (its name, the spec, the plan and the followups file, and one line on what it added), with the facts of the O units placed or linked.
- `README.md`: what IB is (five lines), the glossary (N, T, cycle, order day, assumed day, settle, early day, hold, block, answer, pair), one line per state machine linking `states.md`, the full topics table, and the design record pointing to `history.md` and the method document.

**Last step before commit:**
- Every IB topic's "Read with" line links its true neighbours.
- `docs/agentic_dev/shared/candles-job.md` links the IB sections of its three IB steps (`telegram.md`, `morning.md`).
- `docs/agentic_dev/shared/split-calendar.md` links `split-expected.md`.

### Task 15: MR, part 1 (logic)

**Files:** `docs/agentic_dev/strategies/mr/`: `engine.md`, `booking.md`, `capture.md`, `sim.md`; MR `README.md` rows.

**Units:** C-90. Every other fact comes from code and specs (the spec decision on MR depth: the rules the specs and `README.md` state, checked against the code).

**Sources:**
- `README.md` sections "Telegram" and "Schedules".
- Specs, newest wins where they overlap:
  - `2026-11-10-strategy-tracker-design.md`
  - `2026-11-11-buy-sell-gap-design.md`
  - `2026-11-11-cancel-reason-design.md`
  - `2026-11-11-capture-auto-split-design.md`
  - `2026-11-11-planned-orders-age-cancel-design.md`
  - `2026-11-11-run-lifecycle-bulk-status-design.md`
  - `2026-11-12-auto-fee-prefill-design.md`
  - `2026-11-12-manual-fill-ticker-design.md`
  - `2026-11-13-fill-edit-delete-design.md`
  - `2026-11-14-bucket-last-fill-delete-design.md`
  - `2026-11-14-buy-next-bucket-design.md`
  - `2026-11-14-partial-sell-history-design.md`
  - `2026-11-14-recalc-followups-design.md`
  - `2026-11-15-capture-conflict-and-trade-date-design.md`
  - `2026-11-15-capture-dedup-design.md`
  - `2026-11-15-capture-followups-design.md`
  - `2026-11-15-capture-reupload-design.md`
  - `2026-11-15-fill-corrections-design.md`
  - `2026-11-15-fill-corrections-followups-design.md`
  - `2026-11-15-trade-date-edit-and-capture-design.md`
  - `2026-11-16-cut-loss-and-sim-drafts-design.md`
  - `2026-11-16-pending-vision-review-design.md`
  - `2026-11-23-digest-data-error-and-orders-ticker-design.md`
  - `2026-11-23-emptied-bucket-legs-and-test-split-design.md`
  - `2026-11-23-order-type-attribution-and-future-dated-fills-design.md`
  - `2026-11-24-mr-table-split-design.md`
  - `2026-11-25-buy-add-to-bucket-design.md`
- Code:
  - `packages/strategies/src/mean-reversion.ts`
  - the non-IB, non-VR files of `apps/server/src/domain/`
  - `apps/server/src/pipeline/day.ts`
  - `apps/server/src/sim/{sim,serialize}.ts`
  - `apps/server/src/db/schema.ts` (the `mr_` tables)
  - `apps/server/src/db/repos*.ts` (the MR ones)
- Followups: `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md` and `docs/superpowers/decisions/2026-11-22-followup-issues.md`.

**Contents:**
- `engine.md`: buckets and budget, pool edits, the daily buy and sells, forced exit and cut-loss, order types, partial fills, the morning pipeline and the unconfirmed-orders line.
- `booking.md`: confirming and typing fills, sell attribution and legs, edits and deletes, corrections and recalculation, future-dated fills.
- `capture.md`: the MR pending fill flow (Yes / No, dedup, conflicts, trade dates, auto split, re-upload, flags) and the MR side of vision review.
- `sim.md`: the simulator and its fill model, drafts, and its tables.

The coverage tool covers only C-90 here. Step 1 is instead: list the rules each spec states, as a checklist in the task's scratch notes (not committed). Step 4 checks that every listed rule is either in a section or logged as superseded in "Doc and code disagree".

### Task 16: MR, part 2 (states, UX, routes, index)

**Files:** `docs/agentic_dev/strategies/mr/`: `states.md`, `web.md`, `telegram.md`, `api.md`, `README.md` (full).

**Units:** O-03 (MR half).

**Sources:** the MR topics; `apps/server/src/db/schema.ts` and the `mr_` schema enums; `apps/server/src/http/routes/{runs,fills,pending,corrections,sim,notifications,vision-review,captures}.ts`; `packages/telegram/src/{digest,bot,i18n}.ts`; and `apps/web/src/pages/{RunsList,RunDetail,Pending,VisionReview,Sim,SimRun}.tsx` with `apps/web/src/components/` (the non-`vr`, non-`ib` ones).

**Contents:**
- `states.md`: run status, bucket, order, pending fill and capture, each state taken from a schema enum or type and checked by grep before commit (Review Focus 3).
- `api.md`: as IB's.
- `web.md` and `telegram.md`: as IB's.
- `README.md`: as IB's, with a design record listing the MR specs.

Revisit the "Read with" lines of the MR files.

### Task 17: VR (everything)

**Files:** `docs/agentic_dev/strategies/vr/`: `README.md` (full), `states.md`, `method.md`, `books.md`, `capture.md`, `web.md`, `telegram.md`, `api.md`.

**Units:** C-09, C-10, O-03 (VR half), O-04, O-05, O-06.

**Sources:** the units; specs `2026-11-25-vr-core-design.md` and `2026-11-26-vr-capture-design.md`; followups `2026-11-26-vr-capture-followups.md`; code `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/domain/vr/`, `apps/server/src/db/schema-vr.ts`, `apps/server/src/db/repos-vr.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/wire/{vr-status,vr-capture-message}.ts`, `apps/server/src/http/routes/vr*.ts`, `packages/telegram/src/vr.ts`, `apps/web/src/pages/Vr*.tsx` and `apps/web/src/components/vr/`.

**Contents:** states from the schema enums, checked by grep (Review Focus 3); method (starting a run, each cycle, the ladder and its rounding); books (computed, cash moves, late and edited entries); capture (pending rows, matching, the hold on the next cycle step); web, telegram and api as IB's.

---

### Task 18: The new `AGENTS.md`

**Files:**
- Modify: `AGENTS.md` (rewrite)
- Modify: `scripts/agentic-docs.test.ts` (the real-tree test switches to agents mode)

- [ ] **Step 1: Make the test demand the new `AGENTS.md`.** In `scripts/agentic-docs.test.ts`, change the last test to `expect(checkDocs(ROOT, { agents: true })).toEqual([])`.

- [ ] **Step 2: Run it and see it fail**

Run: `bun test scripts/agentic-docs.test.ts`
Expected: FAIL, listing `AGENTS.md: 336… bytes, over 32768` and `AGENTS.md: not linked to …` lines.

- [ ] **Step 3: Rewrite `AGENTS.md`** with these sections, in this order:
  1. `## Important Directive for Agents.`: unchanged.
  2. `## Project overview`: one paragraph on what the app is, one sentence per strategy, and "Start at [`docs/agentic_dev/README.md`](docs/agentic_dev/README.md)."
  3. `## Agent docs`: a table linking the root index and the five folder indexes, one line each. Then the rules, copied in substance from the spec's "Rules for the index files": Read, Write, Same change, One home per fact, The fact format, Size, Design record, Truth order, and `bun test` runs the checker. Add one more rule: paths are repo-root relative.
  4. `## Repo map`: at most 30 lines, giving the top-level folders and each package's and app folder's role (from R-01 to R-36, with no file lists).
  5. `## Commands`: K-01 to K-06 unchanged. The demo seed is one line pointing at `docs/agentic_dev/testing/tools.md`. Migrations are four lines (edit `apps/server/src/db/schema.ts`, run `bun run --cwd apps/server db:generate`, they are applied at start-up from the repo root, and a hand-edited statement must be pinned in a `migration-sql*` test), pointing at `docs/agentic_dev/shared/migrations.md`.
  6. `## Test matrix`: T-01 unchanged.
  7. `## Calendar data maintenance`: M-01 unchanged.
  8. `## Conventions`: C-01, C-02, C-03, C-04 (the prefix rule and the shared table list only) and C-91 to C-94.

- [ ] **Step 3b: Mark the units placed in `AGENTS.md`.** Update their ledger rows. If any C-04 or R-unit fact has no home yet, place it in its topic file.

- [ ] **Step 4: Run the checks**

Run: `bun test scripts/` then `bun scripts/agentic-docs-coverage.ts missing --with-agents`
Expected: PASS; no output, exit 0.

Run: `wc -c AGENTS.md`
Expected: at most 32768.

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md scripts/agentic-docs.test.ts docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md docs/agentic_dev
git commit -m "docs: AGENTS.md points to docs/agentic_dev and keeps only project-wide rules"
```

---

### Task 19: Final review

**Files:**
- Modify: `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` (adds `## Fresh-agent check` and `## Known limits`)
- Modify: any doc file the review finds wrong

- [ ] **Step 1: Port check.**

Run: `git fetch origin && git diff 216bf95 origin/main -- AGENTS.md`
Expected: empty, since the owner has paused other work. When it is not empty, place each added fact in its topic file, add ledger rows for it (ids `P-01`…), and note the new base.

- [ ] **Step 2: Coverage, tests, types**

Run: `bun scripts/agentic-docs-coverage.ts missing --with-agents && bun test && bun run typecheck`
Expected: no coverage output; all tests pass (the DB-gated ones skip); typecheck exit 0.

- [ ] **Step 3: Duplicate scan** (Review Focus 4).

Run:

```bash
bun -e 'const g=new Bun.Glob("docs/agentic_dev/**/*.md");const seen=new Map();for await(const f of g.scan(".")){for(const s of (await Bun.file(f).text()).split(/(?<=\.)\s+/)){const k=s.trim();if(k.length<80||k.startsWith("- Code:")||k.startsWith("|"))continue;if(seen.has(k)&&seen.get(k)!==f)console.log(seen.get(k)+" | "+f+" | "+k.slice(0,80));else seen.set(k,f)}}'
```

Expected: no output. For each line printed, keep the sentence in its owning file and replace the other copy with a link.

- [ ] **Step 4: Ledger review.** Give a fresh review subagent the spec, this plan, the followups file and `git show 216bf95:AGENTS.md`. It checks:
  - every C unit, sentence by sentence, against its destination;
  - every O, R and K unit's facts;
  - that every `dropped:` reason is history or listing;
  - that every "Doc and code disagree" row has the code that proves it.

  Fix what it finds.

- [ ] **Step 5: Fresh-agent check** (Review Focus 5). Give a fresh subagent only this instruction: "Read `AGENTS.md` in this repository and follow its pointers; answer each question with the file and heading where the answer is and the answer itself". Ask these questions:
  - **IB:**
    - What does a typed sell-out answer when it would end the cycle and the body has no `acceptCycleEnd`?
    - Which paths store a day's reference price, and which never do?
    - What labels can a waiting screenshot row have, and which ones does "Confirm all" book?
  - **MR:**
    - How is a sell order's limit price computed?
    - What happens to a suggested order that is not confirmed by the end of its day?
    - Which route books a typed fill, and what does it answer for a fill dated after today?
  - **VR:**
    - How are buy and sell rung prices rounded, and how many rungs are there?
    - What holds the next cycle step of a VR run?
    - Where are VR books computed?
  - **Shared:**
    - When is a ticker's candle collection held, and what ends the hold?
    - What does the split calendar job do when an answer drops most of the listed rows?
    - Which job runs at 09:45 New York?

  Record each answer and whether the code agrees in `## Fresh-agent check`. Fix the index or topic file behind any wrong or unfound answer, and ask that question again.

- [ ] **Step 6: Finish the followups file** with `## Known limits`, covering what was not reverse-engineered for MR and VR and the disagreements left for the owner to triage. Then commit:

```bash
git add -A docs AGENTS.md
git commit -m "docs: agent docs review: ledger checked, fresh-agent questions answered"
```
