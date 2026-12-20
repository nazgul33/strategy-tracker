# Trading platforms PR 2: the fills half — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A waiting fill row of MR, VR or IB can come from the broker instead of a screenshot. Such a row carries a `broker_fill_id`, and its evidence comes from an injected broker lookup. The review shows it, and the three presses book it with source `broker` and its `broker_fill_id`. Screenshots behave exactly as before.

**Architecture:** One migration adds a nullable, unique `broker_fill_id` to the three pending tables and the three fill tables. It also makes `capture_id` nullable on VR and IB pending rows, adds `broker` to the fill sources, and adds a one-source CHECK per pending table. A new domain module, `apps/server/src/domain/pending-evidence.ts`, owns the evidence type and the one reader, `pendingEvidence`. Screenshot rows go to `captureReadRepo.forPending`. Broker rows go to an optional `BrokerEvidenceRepo`, which `getRepos` wires to a lookup that finds nothing; PR 3 replaces it with the real join over `broker_orders` and `broker_fills`. All 12 `forPending` call sites move to the reader. Code that reads order facts keeps reading the evidence as it is. Code that needs a whole read (vision decisions, the edited rule, `detected`) goes through `readOf`, so a broker row writes no decision and is never edited. Each strategy's review gives broker rows source `broker`, keeps them out of the screenshot rules (marks, VR's stamp), and holds them apart from booked broker fills. Each press books them with source `broker` and their `broker_fill_id`.

**Tech Stack:** Bun workspaces, TypeScript, Hono, Drizzle (drizzle-orm 0.44.7, drizzle-kit 0.30.6) over MariaDB 11, React + Vite + Tailwind web, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`: sections "The fills half", "Data model" and "The intake", and row 2 of "Delivery". "Auto-booking" and "IB days" are read only to know what PR 3 and PR 4 build on.

---

## Global Constraints

- English only in code, comments, tests and docs. No Hanzi or Cyrillic character anywhere. Korean (Hangul) only in UX catalog strings and in broker order-type text such as `매수/LOC`.
- Money is bigint myriadths (`@st/core/money`), never float. Fees are integer cents.
- No source file over about 300 lines; split by responsibility. `packages/*` never import `apps/*`; PR 2 changes no package.
- All user-facing copy goes through the en/ko catalogs (`apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`).
- No dependency on PR 1, which is built in parallel. Import nothing from `packages/brokers`, create no `broker_*` table, and give `broker_fill_id` no foreign key. PR 3 adds the FK and the real lookup.
- Screenshot behavior stays unchanged, and existing test files stay untouched: add new test files only. Two exceptions, each listed in the task's report:
  - a shared fake in `apps/server/test/*fakes*.ts` may change only to pass a new optional field through, never to change what an existing test sees;
  - an existing test that fails `bun run typecheck` only because Task 1 widened `captureId` to `number | null` may get the smallest type-only edit (a narrowing or a cast). No value, call or assertion changes.
- A screenshot row and a screenshot fill gain no new key. Every new field is written with a conditional spread (`...(id !== undefined ? { brokerFillId: id } : {})`), and the VR and IB pending repositories drop a null `brokerFillId` on read (Task 1).
- Migrations: edit the schema, run `bun run --cwd apps/server db:generate --name broker_fill_source` from the repo root, and pin any hand-edited statement in a `migration-sql*` test. Every entry point runs from the repo root.
- Agent docs: a behavior change updates its topic file in the same commit, and a symbol named on a `Code:` line moves with its code. `bun test` runs the checker (`scripts/agentic-docs.test.ts`).
- Size caps: an index is 8192 bytes, a topic 25600. Two files are near their caps, so do not grow them:
  - `docs/agentic_dev/shared/README.md` (8178 bytes): add no shared topic and change no row. New shared facts go into `docs/agentic_dev/shared/pending-review.md`.
  - `docs/agentic_dev/strategies/ib/confirm-checked.md` (25421 bytes): the only allowed change is the two words in Task 5. IB facts go into `docs/agentic_dev/strategies/ib/pending.md`.
- Do not create `docs/agentic_dev/platforms/`; PR 1 creates it. `AGENTS.md` does not change in PR 2.
- Commit style is `feat|fix|docs|test|refactor|chore:`. Work in a dedicated worktree (the AGENTS.md default).
- Verification, from the repo root: `bun test`, `bun run typecheck`, and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. The test DB is `docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11`.

## Review Focus

1. **Screenshot rows and fills are byte-identical to before.** No new key appears on them, and no existing test file changes. Tests: Task 1's `a screenshot pending row reads back with no brokerFillId key; a broker row reads back with it`, and Task 7's diff check that only new files appear under `apps/server/test` and `apps/web/src/**/*.test.*`.
2. **The one-source rule and the unique keys hold in the database, and every CHECK runs after its table gains `broker_fill_id`.** Tests: Task 1's `each one-source check comes after its table gains broker_fill_id` and `a VR or IB pending row with both a capture and a broker fill id, or with neither, is refused`.
3. **A broker row is never treated as a read.** It writes no vision decision, is never `edited`, has `detected: null`, and gets no possible-duplicate mark. Tests: Task 3's `a broker row booked or rejected writes no vision decision and is never edited`, Task 4's `a broker row gets no mark and no stamp`, and Task 5's `a broker row gets no mark, writes no decision and keeps the label its sent orders give`.
4. **Pairing.** Against a typed fill, a broker row is `same` when price, shares and fee agree and `differs` otherwise. It never pairs with a booked broker fill; IB still pairs it with assumed fills. Tests: in each of Tasks 3, 4 and 5, `a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs` and `a second broker row of the same order is new beside the booked broker fill`.
5. **A booked broker fill keeps `broker_fill_id` and source `broker` on every write path, and no button deletes it.** The write paths are the press, MR's single confirm, MR's replace in place, VR's replace and IB's rebook move; the protection is `from-broker`. Tests: Task 2's `a right side of source broker on a booked-only or differs line is hand only from-broker`, Task 3's `a replace in place by a broker row sets the fill's source to broker and its brokerFillId`, and Task 5's `a rebook-later move keeps a broker fill's broker_fill_id and source`.

## Decisions this plan makes (the spec left them open)

1. **Evidence type.** `BrokerEvidence` reuses the read's own field names, so code that reads order facts takes it unchanged:
   - `brokerFillId`; `side`;
   - `filledOn`: the New York day of the execution;
   - `orderType`: the text;
   - `orderPrice`: `0n` for `market`, `moc` and `moo`, as a screenshot reads a market order;
   - `orderPriceRead: true`; `orderedShares`;
   - `orderTime`: `HH:MM:SS` in New York, null when unknown.

   `PendingEvidence = CaptureReadRow | BrokerEvidence`. MR's class is always `classifyOrderType(orderType)`; there is no separate class field.
2. **Order-type text.** `brokerOrderTypeText(side, type)` writes Meritz's screen words. It makes `classifyOrderType` give `target` for a limit or LOC sell, `market` for a market, MOC or MOO sell, and `unknown` for a LOO sell and for every buy. `매도/STOP(시장가)` is left to PR 5. `BrokerOrderKind` is a local union, structurally identical to the spec's `OrderType`, which PR 3 may swap in.
3. **The lookup.** It is injected and optional (`EvidenceRepos.brokerEvidenceRepo?`); absent means "finds nothing". `getRepos` wires `noBrokerEvidenceRepo` explicitly through `getBrokerEvidenceRepos(db)`, and PR 3 replaces that body. A broker row the lookup misses reads as a row with no read.
4. **The VR and IB pending repositories drop a null `brokerFillId` on read.** Two DB tests, which stay untouched, pin the exact key set of a pending row. Row types carry `brokerFillId?: number`. MR reads are left as `select()` gives them.
5. **MR's CHECK is "at most one".** MR rows with neither a capture nor a broker fill already exist. VR's and IB's CHECK is "exactly one".
6. **The fill tables gain a nullable, unique `broker_fill_id`**, without which "keeps its `broker_fill_id`" has nowhere to live. There is no CHECK on fills.
7. **Hold apart.** A waiting broker row never pairs with a booked fill of source `broker`: its `apart` lists those right keys. Otherwise a later row of a partly filled order would pair `update` with the fill its first row booked.
8. **`from-broker`.** A right side of source `broker` on a `booked-only` or `differs` line is hand only `from-broker`, so "Booked only", "Differs" and "Match screenshots" never delete or replace a broker fill (the analogue of decision 16).
9. **View sources.** `ViewSide.source` gains `broker`, used for a broker row on the left and a booked broker fill on the right. The web shows "broker" (`증권사`).
10. **Broker rows skip the screenshot rules.** They get no computed or stored possible-duplicate mark (VR and IB), and VR's cleared-`same` stamp skips them. PR 3 stores broker VR and IB rows with `date_read = true` and empty mark columns.
11. **MR's replace in place by a broker row sets the fill's source to `broker` and its `broker_fill_id`.** A screenshot replace keeps the fill's source, but this is needed for rules 7 and 8. VR already sets the source on replace.
12. **IB's rebook move (`newFillOf`) carries `brokerFillId`.**
13. **`attributeSell` is unchanged.** The broker evidence goes through `evidenceOf` like a read, so a LOC sell is `target`. Attribution by `plan_ref` is PR 4.
14. **Migration.** It is named `broker_fill_source`, with these names:
    - checks: `mr_pending_fills_one_source`, `vr_pending_fills_one_source`, `ib_pending_fills_one_source`;
    - unique indexes: `<table>_broker_fill_unique`.

    The CHECK SQL is plain text with bare column names. The pin test finds the file by the glob `[0-9][0-9][0-9][0-9]_broker_fill_source.sql`, so it survives renumbering.
15. **Docs placement.** The shared facts go into `docs/agentic_dev/shared/pending-review.md`, and each strategy's broker-row rules into its own topic. IB's go into `docs/agentic_dev/strategies/ib/pending.md`, because of the caps above. The followups file is `docs/superpowers/followups/2026-12-20-trading-platforms-pr2-followups.md`. The design record gets one line, in `docs/agentic_dev/shared/design-record.md`, naming the spec, this plan and the followups file.
16. **The web Fills tabs** (`apps/web/src/api.run.types.ts`, `apps/web/src/api.vr.types.ts`, `apps/web/src/api.ib.entries.types.ts`) learn source `broker` in PR 3, the first PR that can book a broker fill. PR 2's web change is the review only.

## Where the spec disagrees with the code

1. **"A row has exactly one of the two"** (capture or broker fill) cannot hold for MR. `mr_pending_fills.capture_id` is already nullable, and rows with neither exist: older rows, and rows the MR test fixtures insert with no screenshot. MR gets "at most one"; VR and IB get "exactly one".
2. **"A booked broker fill keeps its `broker_fill_id`"** has no column to live in. The spec adds `broker_fill_id` to the pending tables only. This plan adds it to `mr_fills`, `vr_fills` and `ib_fills`.
3. **"On an account run, a broker fill can overlap only a typed fill" is incomplete.** It also overlaps:
   - booked broker fills of the same order: a partly filled order's later rows share its identity and would pair `update`;
   - IB assumed fills: the spec's own "IB days" needs a broker row to pair with and replace them.

   The plan adds the hold-apart rule and keeps IB's order-price pairing.
4. **"`same` when price, shares and fee agree; `differs` otherwise" needs no pairing change** (`pairGroup` already gives it), but only once the screenshot rules leave broker rows alone. The spec keeps the broker out of the screenshot rules only at intake, yet the review also runs them: VR's computed marks (`vrShownMarks`), IB's `shownMarks`, and VR's cleared-`same` stamp. A marked broker row would be hand only and never auto-pressed.
5. **"A broker row's evidence fills the same fields from the broker order" matters less than it suggests.** VR and IB rows keep their order columns on the row (`order_type`, `order_price`, `ordered_shares` and `order_time` on VR; `order_price` on IB), and their presses book from the row. So the lookup's evidence changes only MR's booked order columns and IB's `market` flag. PR 3's intake must write those row columns.
6. **No step protects a booked broker fill from the review's buttons.** On a `booked-only` line, "Booked only" would delete it. The plan adds `from-broker`.
7. **The spec's list of `forPending` callers matches the code exactly**, 12 call sites. Its `plan_ref` attribution (line 499) has nothing to read until PR 3 stores `broker_orders`.

## Values the tests use

| What | Value |
| --- | --- |
| Broker fill ids | MR `9001`, `9002`; VR `9101`, `9102`; IB `9201`, `9202` |
| MR row (fixture `D` = `2026-11-10`, ticker `AAPL`) | buy 10 at `1_512_300n` ($151.23), fee `123`; evidence `brokerEvidenceOf({ brokerFillId: 9001, side: 'buy', filledOn: D, type: 'loc', price: 1_515_000n, shares: 10, orderTime: '09:31:05' })` |
| MR sell row | sell 10 at `1_530_000n`, fee `140`; evidence type `loc`, price `1_530_000n`, shares 10, time `09:31:05` (text `매도/LOC`, class `target`) |
| MR typed fill | `book('buy', 10, '151.23', { fee: '1.23' })` gives `same`; fee `'0.99'` gives `differs` |
| VR row (fixture `DAY` = `2026-11-09`) | buy 3 at `451_500n`, fee `7`, `orderType: '매수/LOC'`, `orderPrice: 451_600n`, `orderedShares: 3`, `orderTime: '09:31:05'`, `dateRead: true`, `dupPrice: null` |
| VR typed fill | buy 3 at `451_500n`, fee `7` gives `same`; fee `45` gives `differs` |
| IB row (a day of the fixture's latest cycle with sent orders) | buy 3 at `451_500n`, fee `7`, `orderPrice: 451_600n`, `dateRead: true`, `dupPrice: null`; a MOC row has `orderPrice: null` and evidence type `moc` (evidence `orderPrice: 0n`) |

Where a fixture has its own day constants, use them and keep the other values.

## Task graph

| Wave | Tasks (parallel within a wave) | Needs |
| --- | --- | --- |
| 1 | Task 1 (schema, migration, repositories) ∥ Task 2 (evidence reader, shared view rules) | — |
| 2 | Task 3 (MR) ∥ Task 4 (VR) ∥ Task 5 (IB) ∥ Task 6 (web review) | Tasks 1 and 2 (Task 6 needs only Task 2) |
| 3 | Task 7 (cross-links, known limits, design record, verification) | all |

The files of parallel tasks do not overlap; each task's Files block is its whole write set. A file outside a task's list that fails typecheck is reported back, not edited.

---

### Task 1: Columns, migration and repositories

**Files:**
- Modify: `apps/server/src/db/schema.ts`:
  - `mrPendingFills`: add `brokerFillId: int('broker_fill_id')`, plus a table config with `uniqueIndex('mr_pending_fills_broker_fill_unique').on(t.brokerFillId)` and `check('mr_pending_fills_one_source', sql\`capture_id IS NULL OR broker_fill_id IS NULL\`)`.
  - `mrFills`: add `brokerFillId`, source enum `['capture', 'manual', 'seed', 'broker']`, and `uniqueIndex('mr_fills_broker_fill_unique')`.
- Modify: `apps/server/src/db/schema-vr.ts`:
  - `vrPendingFills`: `captureId: int('capture_id')` (nullable), `brokerFillId`, `vr_pending_fills_broker_fill_unique`, and `check('vr_pending_fills_one_source', sql\`(capture_id IS NULL) <> (broker_fill_id IS NULL)\`)`.
  - `vrFills`: `brokerFillId`, source `['manual', 'capture', 'broker']`, `vr_fills_broker_fill_unique`.
- Modify: `apps/server/src/db/schema-ib.ts`:
  - `ibPendingFills`: the same as VR, with the `ib_pending_fills_*` names.
  - `ibFills`: `brokerFillId`, source `['manual', 'capture', 'assumed', 'broker']`, `ib_fills_broker_fill_unique`.
- Create (generated): `apps/server/db/migrations/NNNN_broker_fill_source.sql` and `apps/server/db/migrations/meta/NNNN_snapshot.json`. Modify (generated): `apps/server/db/migrations/meta/_journal.json`.
- Modify: `apps/server/src/domain/repo-types.ts`: `FillSource`, `PendingRow`, `FillRow`.
- Modify: `apps/server/src/domain/vr/repo-types.ts`: `VrPendingRow`, `NewVrPending`, `VrFillRow`, `NewVrFill`.
- Modify: `apps/server/src/domain/ib/repo-types-pending.ts` (`IbPendingRow`) and `apps/server/src/domain/ib/repo-types-fills.ts` (`IbFillRow`).
- Create: `apps/server/src/db/pending-broker-key.ts`.
- Modify: `apps/server/src/db/repos-vr-pending.ts`: `insertRows` writes `brokerFillId: r.brokerFillId ?? null`; `listForRun`, `get` and the rejected list read through `withoutNullBrokerFillId`.
- Modify: `apps/server/src/db/repos-ib-pending.ts`: the same in `insertMany`, `listForRun` and `get`.
- Modify, as a typecheck ripple only: the VR and IB domain files where a `captureId` is now `number | null`, or where a fill source union is too narrow. Expected:
  - VR: `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/pending-support.ts`, `apps/server/src/domain/vr/confirm-checked.ts`, `apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/domain/vr/pending-remark.ts`, `apps/server/src/domain/vr/pending-updates.ts`, `apps/server/src/domain/vr/view.ts`, `apps/server/src/domain/vr/capture-match.ts`;
  - IB: `apps/server/src/domain/ib/pending.ts`, `apps/server/src/domain/ib/confirm-checked.ts`, `apps/server/src/domain/ib/pending-view.ts`, `apps/server/src/domain/ib/pending-list.ts`, `apps/server/src/domain/ib/entry-views.ts`.

  Do not edit `apps/server/src/domain/pending-view.ts` (Task 2's file); handle a null capture at the call site.
- Test: create `apps/server/test/migration-sql-broker-fill-source.test.ts` and `apps/server/test/db-broker-fill-source.test.ts`.
- Docs:
  - `docs/agentic_dev/shared/migrations-2.md`: a new section.
  - `docs/agentic_dev/strategies/mr/states.md`: the `mr_fills.source` row of the values table gains `broker` ("a fill booked from a broker row"), and "A pending fill" gains one sentence on `broker_fill_id`.
  - `docs/agentic_dev/strategies/vr/states.md`: the `vr_fills.source` row, and the `vr_pending_fills` nullable capture and `broker_fill_id`.
  - `docs/agentic_dev/strategies/vr/books.md`: the source list on the fill line.
  - `docs/agentic_dev/strategies/ib/states-more.md`: "Waiting screenshot row" gains the two column facts.

**Interfaces:**
- Consumes: nothing new.
- Produces:
```ts
// apps/server/src/domain/repo-types.ts
export type FillSource = 'capture' | 'manual' | 'seed' | 'broker'
export interface PendingRow { /* as now */ brokerFillId?: number | null }   // absent or null: not a broker row
export interface FillRow { /* as now */ brokerFillId?: number | null }      // NewFill = Omit<FillRow, 'id'> inherits it
// apps/server/src/domain/vr/repo-types.ts
export interface VrPendingRow { /* ... */ captureId: number | null; brokerFillId?: number }
export type NewVrPending = /* as now */ & { brokerFillId?: number }
export interface VrFillRow { /* ... */ source: 'manual' | 'capture' | 'broker'; brokerFillId?: number | null }
export type NewVrFill = /* as now */ & { brokerFillId?: number }
// apps/server/src/domain/ib/repo-types-pending.ts
export interface IbPendingRow { /* ... */ captureId: number | null; brokerFillId?: number }   // NewIbPending inherits it
// apps/server/src/domain/ib/repo-types-fills.ts
export interface IbFillRow { /* ... */ source: 'manual' | 'capture' | 'assumed' | 'broker'; brokerFillId?: number | null }   // NewIbFill inherits it
// apps/server/src/db/pending-broker-key.ts
export function withoutNullBrokerFillId<T extends { brokerFillId: number | null }>(row: T): Omit<T, 'brokerFillId'> & { brokerFillId?: number }
```
A null capture means "no screenshot": no ordinal (`shot: null`), no image (`hasImage: false`, `imageKept: false`), no image drop, and no place in any capture id list. Never `!`-assert a capture id.

- [ ] **Step 1: Write the failing tests.**
  - `apps/server/test/migration-sql-broker-fill-source.test.ts`, on the pattern of `apps/server/test/migration-sql-capture-choice-masked.test.ts`:
    - `exactly one migration is named broker_fill_source`: `readdirSync('apps/server/db/migrations')` filtered by `/^\d{4}_broker_fill_source\.sql$/` has length 1.
    - `the broker_fill_source migration is the generated SQL, pinned whole`: split on `--> statement-breakpoint`, trim, and `toEqual` the expected list. Copy the list from the generated file in Step 3, after checking it holds 2 `MODIFY` of `capture_id`, 3 `MODIFY` of `source`, 6 `ADD` of `broker_fill_id`, 6 unique indexes and 3 `CHECK`s, and nothing else.
    - `each one-source check comes after its table gains broker_fill_id`: for each of the 3 pending tables, the index of its `ADD CONSTRAINT \`<t>_one_source\` CHECK` statement is greater than the index of its `ADD \`broker_fill_id\`` statement.
  - `apps/server/test/db-broker-fill-source.test.ts` (`describeIf` from `apps/server/test/db-gate.ts`; real `getRepos(db)` on the session's scratch DB; run and capture setup as `apps/server/test/db-vr-pending.test.ts` does):
    - `a VR and an IB pending row may hold a broker fill id and no capture`: `insertMany([{ ...row, captureId: null, brokerFillId: 9101 }])` resolves, and `get` gives `{ captureId: null, brokerFillId: 9101 }`. The same for IB with `9201`.
    - `a VR or IB pending row with both a capture and a broker fill id, or with neither, is refused`: all four inserts reject.
    - `an MR pending row may have neither, one or the other, but not both`: `pendingRepo.insert` with `{ captureId: null }`, `{ captureId: cap }` and `{ captureId: null, brokerFillId: 9001 }` each resolve; `{ captureId: cap, brokerFillId: 9002 }` rejects.
    - `a broker fill id is unique within each pending table and each fill table; many rows have none`: a second row with `9101` rejects, and two screenshot rows both resolve. The same for `mr_fills`, `vr_fills` and `ib_fills` through their repositories' insert, with `source: 'broker'` and the same id twice.
    - `the fill tables take source broker with a broker fill id`: one insert per fill table resolves, and `SELECT source, broker_fill_id` gives `['broker', id]`.
    - `a screenshot pending row reads back with no brokerFillId key; a broker row reads back with it`: on VR and IB, `'brokerFillId' in got` is false for the screenshot row, and `got.brokerFillId` is `9101` (or `9201`) for the broker row.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/server/test/migration-sql-broker-fill-source.test.ts` fails because no file matches. `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-broker-fill-source.test.ts` fails because there is no column.
- [ ] **Step 3: Edit the schema and generate.** Make the schema edits above. Write the `check()` SQL as plain text with bare column names, not interpolated columns, so the generated CHECK carries unqualified names. Then run `bun run --cwd apps/server db:generate --name broker_fill_source`. Read the SQL:
  - each `ADD CONSTRAINT ... CHECK` must come after its table's `ADD \`broker_fill_id\``;
  - nothing may drop or rename.

  If drizzle-kit orders a CHECK first, or does not emit one, move or append it by hand, record the hand edit in the migrations note, and keep the pin test. Fill the expected list of the pin test from the file.
- [ ] **Step 4: Change the row types and the repositories** as the Interfaces block gives them. Run `bun run typecheck`, and fix each ripple error at its call site under the null-capture rule above.
- [ ] **Step 5: Run the tests and see them pass.** Run the two new files (the DB one with `TEST_DATABASE_URL`), then `bun test` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Every existing test passes unchanged, including the key-set tests in `apps/server/test/db-vr-pending.test.ts` and `apps/server/test/db-ib-pending.test.ts`.
- [ ] **Step 6: Write the docs.** Add the `docs/agentic_dev/shared/migrations-2.md` section `## NNNN: broker fill ids on pending rows and fills`, with NNNN the number drizzle gave. It covers what the file does (the list in Step 1, with no FK yet because `broker_fills` comes in PR 3, and no row altered), "no hand edit" or the hand edit made, and the pin. Then:
  - `- Code: \`apps/server/db/migrations/*_broker_fill_source.sql\`, \`apps/server/db/migrations/meta/_journal.json\`, \`apps/server/src/db/schema.ts\` (\`mrPendingFills\`, \`mrFills\`), \`apps/server/src/db/schema-vr.ts\` (\`vrPendingFills\`, \`vrFills\`), \`apps/server/src/db/schema-ib.ts\` (\`ibPendingFills\`, \`ibFills\`)`
  - `- Tests: \`apps/server/test/migration-sql-broker-fill-source.test.ts\`, \`apps/server/test/db-broker-fill-source.test.ts\``
  - `- Spec: \`docs/superpowers/specs/2026-12-20-trading-platforms-design.md\` (The fills half)`

  Make the four strategy doc edits listed under Files. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 7: Commit.** `git add apps/server/src/db apps/server/src/domain apps/server/db/migrations apps/server/test/migration-sql-broker-fill-source.test.ts apps/server/test/db-broker-fill-source.test.ts docs/agentic_dev`, then `git commit -m "feat: broker fill ids on pending rows and fills"`.

If PR 1's migration lands first: rebase, delete this PR's SQL, snapshot and journal entry, regenerate with the same command, re-pin the expected list, and renumber the migrations note heading. The pin test's glob needs no change.

---

### Task 2: The evidence reader and the shared view rules

**Files:**
- Create: `apps/server/src/domain/pending-evidence.ts`.
- Create: `apps/server/src/db/repos-broker-evidence.ts`.
- Modify: `apps/server/src/db/repos.ts`: spread `...getBrokerEvidenceRepos(db)` into the `getRepos` answer.
- Modify: `apps/server/src/domain/pending-view.ts`: `ViewSide.source` gains `'broker'`, `HandOnly` gains `'from-broker'`, and `linesOf` sets it.
- Create (test helper): `apps/server/test/broker-evidence-fake.ts`.
- Test: create `apps/server/test/pending-evidence.test.ts` and `apps/server/test/pending-view-broker.test.ts`.
- Docs: `docs/agentic_dev/shared/pending-review.md`:
  - the Scope line says "waiting rows (from a screenshot or the broker)";
  - new section `## A waiting row's evidence is its read or its broker fill`;
  - "A line pairs a left side with a right side" names the `broker` source;
  - "linesOf pairs a view's items and sets the shared flags" names `from-broker`;
  - "Greyed and hand-only boxes" lists `from-broker`;
  - new section `## A broker row pairs with a typed fill by the identical and nearest steps`: the Decision 7 and pairing facts in general terms, with `Code: \`packages/core/src/pending-pairing.ts\` (\`pairGroup\`)`.

**Interfaces:**
- Consumes: `CaptureReadRow`, `CaptureReadRepo` and `PendingStrategy` from `apps/server/src/domain/vision-records-types.ts`; `ISODate` from `@st/core`; `DbOrTx` from `apps/server/src/db/db-type.ts`.
- Produces:
```ts
// apps/server/src/domain/pending-evidence.ts
export type BrokerOrderKind = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'
export interface BrokerEvidence {
  brokerFillId: number
  side: 'buy' | 'sell'
  filledOn: ISODate            // the New York day of the execution
  orderType: string            // brokerOrderTypeText(side, type)
  orderPrice: bigint           // myriadths; 0n for market, moc and moo
  orderPriceRead: true
  orderedShares: number
  orderTime: string | null     // 'HH:MM:SS', New York; null when unknown
}
export type PendingEvidence = CaptureReadRow | BrokerEvidence
export interface BrokerEvidenceRepo { forFills(brokerFillIds: readonly number[]): Promise<Map<number, BrokerEvidence>> }  // keyed by broker fill id
export interface EvidenceRepos { captureReadRepo: Pick<CaptureReadRepo, 'forPending'>; brokerEvidenceRepo?: BrokerEvidenceRepo }
export interface EvidenceRow { id: number; brokerFillId?: number | null }
export function isBrokerRow<T extends { brokerFillId?: number | null }>(row: T): row is T & { brokerFillId: number }
export function isBrokerEvidence(ev: PendingEvidence): ev is BrokerEvidence       // 'brokerFillId' in ev
export function readOf(ev: PendingEvidence | undefined): CaptureReadRow | undefined
export function brokerOrderTypeText(side: 'buy' | 'sell', type: BrokerOrderKind): string
export function brokerEvidenceOf(o: { brokerFillId: number; side: 'buy' | 'sell'; filledOn: ISODate; type: BrokerOrderKind; price: bigint | null; shares: number; orderTime: string | null }): BrokerEvidence
/** Keyed by row id. Screenshot rows through forPending (their ids only, skipped when none); broker rows through brokerEvidenceRepo.forFills (skipped when none or absent); a miss is no entry. */
export async function pendingEvidence(strategy: PendingStrategy, rows: readonly EvidenceRow[], repos: EvidenceRepos): Promise<Map<number, PendingEvidence>>
// apps/server/src/db/repos-broker-evidence.ts
export const noBrokerEvidenceRepo: BrokerEvidenceRepo          // forFills answers an empty Map
export function getBrokerEvidenceRepos(db: DbOrTx): { brokerEvidenceRepo: BrokerEvidenceRepo }   // PR 3 replaces the body
// apps/server/src/domain/pending-view.ts
ViewSide['source']: 'screenshot' | 'typed' | 'assumed' | 'broker' | null
HandOnly: /* as now */ | 'from-broker'
// apps/server/test/broker-evidence-fake.ts
export function fakeBrokerEvidenceRepo(list: readonly BrokerEvidence[]): BrokerEvidenceRepo & { calls: number[][] }
```

The text table of `brokerOrderTypeText`:

| type | buy | sell | sell class (`classifyOrderType`) |
| --- | --- | --- | --- |
| `limit` | `매수/보통(지정가)` | `매도/보통(지정가)` | `target` |
| `market` | `매수/시장가` | `매도/시장가` | `market` |
| `loc` | `매수/LOC` | `매도/LOC` | `target` |
| `moc` | `매수/MOC(시장가)` | `매도/MOC(시장가)` | `market` |
| `loo` | `매수/LOO(지정가)` | `매도/LOO(지정가)` | `unknown` |
| `moo` | `매수/MOO(시장가)` | `매도/MOO(시장가)` | `market` |

Every buy text classifies as `unknown`.

- [ ] **Step 1: Write the failing tests.**
  - `apps/server/test/pending-evidence.test.ts` uses a stub `captureReadRepo` that records its calls and answers a read per id:
    - `screenshot rows are read through forPending with their own ids only`: rows `[{ id: 1 }, { id: 2, brokerFillId: null }, { id: 3, brokerFillId: 9001 }]` with strategy `'vr'`. `forPending` is called once, with `('vr', [1, 2])`; `forFills` once, with `[9001]`. The keys are `[1, 2, 3]`, and `get(3)` is the fake's evidence for 9001.
    - `no forPending call when every row is a broker row, and no forFills call when none is`.
    - `a broker row has no entry when the lookup is absent or finds nothing`: with no `brokerEvidenceRepo`, and with `noBrokerEvidenceRepo`, the map has no key `3`.
    - `isBrokerEvidence tells a broker evidence from a read, and readOf answers the read or undefined`.
    - `isBrokerRow is true only for a non-null brokerFillId`.
    - `brokerOrderTypeText gives each side and type its text`: the 12 cells of the table.
    - `classifyOrderType reads target, market or unknown from each text`: the class column, and `unknown` for every buy.
    - `brokerEvidenceOf prices a market type 0 and keeps a limit price`: `type 'moc', price null` gives `{ orderType: '매도/MOC(시장가)', orderPrice: 0n, orderPriceRead: true }`, and `type 'loc', price 1_530_000n` gives `orderPrice: 1_530_000n`.
    - `evidenceOf over a broker evidence gives its class, order price, ordered shares and order time`: a sell `loc` at `1_530_000n`, 10 shares, `'09:31:05'` gives `{ type: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05' }`.
    - `noBrokerEvidenceRepo finds nothing`: `forFills([9001])` gives a Map of size 0.
  - `apps/server/test/pending-view-broker.test.ts` builds `ViewItem`s with a local helper and calls `linesOf`:
    - `a right side of source broker on a booked-only or differs line is hand only from-broker`.
    - `a right side of source broker on a same or update line is not hand only`.
    - `a left side of source broker is never given from-screenshot or from-broker`.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/server/test/pending-evidence.test.ts apps/server/test/pending-view-broker.test.ts` fails because the module is missing and `from-broker` is not set.
- [ ] **Step 3: Implement** the signatures above. In `linesOf`, the existing `from-screenshot` step gains a sibling: a right side whose `source` is `broker` on a `booked-only` or `differs` line, with no `handOnly` yet, gets `handOnly: 'from-broker'`.
- [ ] **Step 4: Run.** Run the two files, then `bun run typecheck` and `bun test`. All pass.
- [ ] **Step 5: Write the docs** (`docs/agentic_dev/shared/pending-review.md`, as listed). The evidence section's lines:
  - `- Code: \`apps/server/src/domain/pending-evidence.ts\` (\`pendingEvidence\`, \`PendingEvidence\`, \`BrokerEvidence\`, \`BrokerEvidenceRepo\`, \`EvidenceRepos\`, \`isBrokerRow\`, \`isBrokerEvidence\`, \`readOf\`, \`brokerOrderTypeText\`, \`brokerEvidenceOf\`, \`BrokerOrderKind\`), \`apps/server/src/db/repos-broker-evidence.ts\` (\`getBrokerEvidenceRepos\`, \`noBrokerEvidenceRepo\`)`
  - `- Tests: \`apps/server/test/pending-evidence.test.ts\``
  - `- Spec: \`docs/superpowers/specs/2026-12-20-trading-platforms-design.md\` (The fills half)`

  Add `apps/server/test/pending-view-broker.test.ts` to the `Tests:` line of the linesOf section. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/server/src/domain/pending-evidence.ts apps/server/src/db/repos-broker-evidence.ts apps/server/src/db/repos.ts apps/server/src/domain/pending-view.ts apps/server/test/broker-evidence-fake.ts apps/server/test/pending-evidence.test.ts apps/server/test/pending-view-broker.test.ts docs/agentic_dev/shared/pending-review.md`, then `git commit -m "feat: one reader for a pending row's evidence, read or broker fill"`.

---

### Task 3: MR reads broker rows, shows them and books them (parallel with Tasks 4, 5 and 6)

**Files:**
- Modify: `apps/server/src/domain/repo-types.ts`:
  - the repos surface that holds `captureReadRepo` gains `brokerEvidenceRepo?: BrokerEvidenceRepo`;
  - `FillPatch` gains `source?: 'broker'; brokerFillId?: number`.
- Modify: `apps/server/src/domain/booking.ts`: `BookInput.brokerFillId?`, and `fillRepo.insert` spreads it.
- Modify: `apps/server/src/domain/recompute.ts`: `RebookEdit.brokerFillId?`; when present, the patch sets `source: 'broker'` and `brokerFillId`.
- Modify: `apps/server/src/domain/confirm-pending.ts`: confirm and reject read through `pendingEvidence`. A broker row books `source: 'broker'` and `brokerFillId`. The decision is `decisionOf(readOf(ev))`, which is none for a broker row.
- Modify: `apps/server/src/domain/mr-confirm-checked-steps.ts`: reads the cleared rows' evidence through `pendingEvidence`; their records go through `readOf`.
- Modify: `apps/server/src/domain/mr-replace.ts`: reads through `pendingEvidence`. The order comes from `evidenceOf(ev)` when `ev.side === row.side`, as now. A broker row passes `brokerFillId`.
- Modify: `apps/server/src/domain/mr-pending-view.ts`: reads through `pendingEvidence`. A broker row's left item gets `apart` = the `R<id>` keys of the group's booked fills of source `broker`.
- Modify: `apps/server/src/domain/mr-pending-view-items.ts`:
  - `Placed.read` and `isUndatedRow` take `PendingEvidence | undefined`;
  - `editedRow` goes through `readOf`;
  - `rowItem` gives a broker row `source: 'broker'`, `shot: null`, `captureId: null` and `hasImage: false`;
  - `fillItem` maps `f.source === 'broker'` to `'broker'`.
- Modify: `apps/server/src/domain/capture-dedup.ts`: reads through `pendingEvidence`; `ExistingPending` gains `brokerFillId?: number | null`.
- Modify: `apps/server/src/http/routes/pending.ts`: reads through `pendingEvidence`; `detectedDto(readOf(ev))` is `null` for a broker row.
- Test: create `apps/server/test/mr-broker-rows.test.ts`, `apps/server/test/http-pending-broker.test.ts` and `apps/server/test/db-mr-broker-rows.test.ts`.
- Docs:
  - `docs/agentic_dev/strategies/mr/confirm-checked.md`: new section `## A broker row`, and the `from-screenshot` sentence gains "a fill of source `broker` is hand only `from-broker`".
  - `docs/agentic_dev/strategies/mr/edits.md`: the `replaceInPlace` line covers a broker row, which sets source `broker` and the `broker_fill_id`.
  - `docs/agentic_dev/strategies/mr/capture-confirm.md`: the single confirm of a broker row books source `broker` with its `broker_fill_id`, and writes no decision.

**Interfaces:**
- Consumes (Task 2): `pendingEvidence`, `PendingEvidence`, `readOf`, `isBrokerRow`, `BrokerEvidenceRepo`, `brokerEvidenceOf`, `fakeBrokerEvidenceRepo`. Consumes (Task 1): `PendingRow.brokerFillId`, `FillSource` with `'broker'`.
- Produces:
```ts
// apps/server/src/domain/booking.ts
export interface BookInput { /* as now */ source: FillSource; brokerFillId?: number }   // present only with source 'broker'
// apps/server/src/domain/recompute.ts
export interface RebookEdit { /* as now */ brokerFillId?: number }                       // present: the fill becomes source 'broker' with this id
// apps/server/src/domain/repo-types.ts
export interface FillPatch { /* as now */ source?: 'broker'; brokerFillId?: number }
// apps/server/src/domain/mr-pending-view-items.ts
export interface Placed { row: PendingRow; read: PendingEvidence | undefined; /* rest as now */ }
export function isUndatedRow(row: PendingRow, read: PendingEvidence | undefined): boolean
// apps/server/src/domain/capture-dedup.ts
ExistingPending: /* as now */ & { brokerFillId?: number | null }
```
Tests make a broker row with `t.f.repos.pendingRepo.insert({ runId, ticker: 'AAPL', captureId: null, brokerFillId: 9001, bucketIdx: null, side: 'buy', shares: 10, price: 1_512_300n, fee: 123, filledOn: D, status: 'pending' })`, using `pressSetup()` from `apps/server/test/mr-confirm-checked-fixture.ts`, and inject `Object.assign(t.deps.repos, { brokerEvidenceRepo: fakeBrokerEvidenceRepo([...]) })` before building groups.

- [ ] **Step 1: Write the failing tests.**
  - In `apps/server/test/mr-broker-rows.test.ts`:
    - `a broker row is shown on the left with source broker, no shot, no image and no edited tag`: the line's left is `{ key: 'L<id>', source: 'broker', shot: null, captureId: null, hasImage: false, edited: false }`, and no tag has `t: 'edited'`.
    - `a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs`: the line kinds are `'same'` and `'differs'`. A press with no ticks clears the `same` row (status `confirmed`) and leaves the typed fill's stored row deep-equal to before.
    - `the press books a ticked broker row with source broker, its brokerFillId and the order columns of its evidence`: for the sell row, the new fill `toMatchObject({ source: 'broker', brokerFillId: 9001, orderType: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05' })`.
    - `a broker row booked or rejected writes no vision decision and is never edited`: `t.records.decisions` is unchanged after a press take and after a reject.
    - `a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker`: book row 9001 by a press, then insert row 9002 with the same evidence (same order, price `1_512_400n`). The line of `L<9002>` is `'new'`, and the fill's `booked-only` line has `right.handOnly === 'from-broker'`.
    - `the single confirm books a broker row with source broker and its brokerFillId`: `confirmPendingFill(id, {}, deps)`.
    - `a replace in place by a broker row sets the fill's source to broker and its brokerFillId`: a typed fill replaced by `replaceInPlace(row, fill, deps, { keepImage: false })` gives `{ source: 'broker', brokerFillId: 9001 }` with the evidence's order columns.
    - `a broker row the lookup misses books with order type unknown, as a row with no read does`.
    - `a broker LOC sell is attributed as a screenshot read of 매도/LOC with the same values is`: two `pressSetup` runs, identical except for the row's evidence. The fills' `bucketIdx` and order columns are equal, and so are the ledgers without ids.
  - In `apps/server/test/http-pending-broker.test.ts`, on the pattern of `apps/server/test/http-pending-routes.test.ts`: `GET /api/pending lists a broker row with captureId null and detected null`.
  - In `apps/server/test/db-mr-broker-rows.test.ts` (`describeIf`, setup as `apps/server/test/db-mr-confirm-checked.test.ts`, repos `{ ...getRepos(db), brokerEvidenceRepo: fake }`): `the MR press books a broker row through the real repositories with source broker and broker_fill_id`. `SELECT source, broker_fill_id FROM mr_fills WHERE id = ?` gives `['broker', 9001]`.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/server/test/mr-broker-rows.test.ts apps/server/test/http-pending-broker.test.ts` fails on source `screenshot` and no `brokerFillId`.
- [ ] **Step 3: Implement** the Files list against the signatures. Every former `forPending` call becomes `pendingEvidence('mr', rows, deps.repos)` over the rows already in hand. `decisionOf`, `isEditedRead` and `detectedDto` take `readOf(ev)`.
- [ ] **Step 4: Run.** Run the three files (the DB one with `TEST_DATABASE_URL`), then `bun run typecheck`, `bun test`, and the DB suite. Every existing MR test passes unchanged.
- [ ] **Step 5: Write the docs** (the three MR topic files). The `## A broker row` section states:
  - the view rules (source `broker`, no shot, held apart from booked broker fills, `same` or `differs` against a typed fill);
  - the press and the single confirm (source `broker`, `broker_fill_id`, order columns from the evidence, no decision);
  - `attributeSell` unchanged.

  Its lines:
  - `- Code: \`apps/server/src/domain/mr-pending-view.ts\` (\`mrRunGroups\`), \`apps/server/src/domain/mr-pending-view-items.ts\` (\`rowItem\`, \`fillItem\`, \`isUndatedRow\`), \`apps/server/src/domain/confirm-pending.ts\` (\`confirmPendingUnlocked\`), \`apps/server/src/domain/booking.ts\` (\`BookInput\`), \`apps/server/src/domain/mr-replace.ts\` (\`replaceInPlace\`), \`apps/server/src/domain/recompute.ts\` (\`RebookEdit\`)`
  - `- Tests: \`apps/server/test/mr-broker-rows.test.ts\`, \`apps/server/test/db-mr-broker-rows.test.ts\`, \`apps/server/test/http-pending-broker.test.ts\``

  Check each symbol's real name before writing it. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add` the Files list, then `git commit -m "feat: MR reviews and books broker rows"`.

---

### Task 4: VR reads broker rows, shows them and books them (parallel with Tasks 3, 5 and 6)

**Files:**
- Modify: `apps/server/src/domain/vr/pending-support.ts`:
  - `VrPendingDeps.repos` gains `brokerEvidenceRepo?: BrokerEvidenceRepo`;
  - `pendingViews` reads through `pendingEvidence`;
  - `rowPatch` gives a broker row `source: 'broker'` and `brokerFillId`.
- Modify: `apps/server/src/domain/vr/pending.ts`:
  - edit and reject read through `pendingEvidence`, with records and `edited` through `readOf`;
  - an edit of a broker row skips `remarkVrRows` and keeps its mark columns null;
  - a broker row has no image to drop.
- Modify: `apps/server/src/domain/vr/confirm-checked.ts`: reads through `pendingEvidence`; records through `readOf`, so a broker row's record is `{ decision: null, keepCaptureId: null }`; the cleared-`same` `stamp` skips broker rows.
- Modify: `apps/server/src/domain/vr/pending-view.ts`:
  - the left item gives a broker row `source: 'broker'` and `shot: null`, and its `apart` lists the `R<id>` keys of the group's fills of source `broker`;
  - the right item maps source `broker` to `'broker'`, before the typed and screenshot rule.
- Modify: `apps/server/src/domain/vr/pending-dups.ts`: `vrShownMarks` and `loadShownMarks` compute no mark for a broker row.
- Test: create `apps/server/test/vr-broker-rows.test.ts` and `apps/server/test/db-vr-broker-rows.test.ts`.
- Docs:
  - `docs/agentic_dev/strategies/vr/confirm-checked.md`: new section `## A broker row`. The left-side sentence says "source `screenshot` or `broker`", and the right-side sentence says "`broker` for a fill booked from a broker row".
  - `docs/agentic_dev/strategies/vr/capture-records.md`: line 9 says the read is found through `pendingEvidence`.

**Interfaces:**
- Consumes (Task 2): `pendingEvidence`, `readOf`, `isBrokerRow`, `BrokerEvidenceRepo`, `brokerEvidenceOf`, `fakeBrokerEvidenceRepo`. Consumes (Task 1): `VrPendingRow.captureId: number | null`, `brokerFillId`, `NewVrFill.brokerFillId`.
- Produces:
```ts
// apps/server/src/domain/vr/pending-support.ts
export interface VrPendingDeps { repos: /* as now */ & { brokerEvidenceRepo?: BrokerEvidenceRepo }; today: ISODate }
export function rowPatch(row: VrPendingRow, costPpm: number): Omit<NewVrFill, 'runId'>   // unchanged signature; adds source 'broker' and brokerFillId for a broker row
```
Tests insert the broker row with `vrPendingRepo.insertMany([{ runId, captureId: null, brokerFillId: 9101, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: 451_600n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }])`, using `pressSetup()` from `apps/server/test/vr-confirm-checked-fixture.ts`, and inject the fake lookup on the fixture's repos with `Object.assign`.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/vr-broker-rows.test.ts`:
  - `a broker row is shown on the left with source broker, no shot and no image`.
  - `a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs`.
  - `the press books a ticked broker row with source broker, its brokerFillId and the row's order columns`: the fill `toMatchObject({ source: 'broker', brokerFillId: 9101, orderType: '매수/LOC', orderPrice: 451_600n, orderedShares: 3, orderTime: '09:31:05' })`.
  - `a broker row gets no mark and no stamp`:
    - no `mark` tag, even beside a booked fill a screenshot row would be marked against;
    - after the press clears it `same` against a typed fill, that fill keeps `source: 'manual'` and `orderType: null`, and shows as `typed`.
  - `a broker row booked, cleared or rejected writes no vision decision`.
  - `a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker`.
  - `a broker row ticked with the typed fill of its differs line replaces it with a broker fill`: the new fill has `{ source: 'broker', brokerFillId: 9101 }`, and the typed fill is gone.
  - `an edit of a broker row runs no re-mark and leaves its mark columns null`.

  In `apps/server/test/db-vr-broker-rows.test.ts` (`describeIf`, setup as `apps/server/test/db-vr-confirm-checked.test.ts`, repos `{ ...getRepos(db), brokerEvidenceRepo: fake }`): `the VR press books a broker row through writeDay with source broker and broker_fill_id`. The SQL check gives `['broker', 9101]`.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/server/test/vr-broker-rows.test.ts`.
- [ ] **Step 3: Implement** the Files list. Every former `forPending` call becomes `pendingEvidence('vr', rows, deps.repos)`. `vrRecordOf`, `isVrEdited` and `clearRecord` take `readOf(ev)`.
- [ ] **Step 4: Run.** Run the two files, then `bun run typecheck`, `bun test`, and the DB suite. Every existing VR test passes unchanged.
- [ ] **Step 5: Write the docs.** The `## A broker row` section covers:
  - the view rules: source `broker`, no marks, held apart, `same` or `differs` against a typed fill;
  - the press: source `broker`, `broker_fill_id`, order columns from the row, no decision, no stamp;
  - the edit, with no re-mark.

  Its lines:
  - `- Code: \`apps/server/src/domain/vr/pending-view.ts\` (\`vrViewGroups\`), \`apps/server/src/domain/vr/pending-support.ts\` (\`rowPatch\`, \`VrPendingDeps\`), \`apps/server/src/domain/vr/pending-dups.ts\` (\`vrShownMarks\`, \`loadShownMarks\`), \`apps/server/src/domain/vr/confirm-checked.ts\` (\`confirmCheckedVr\`), \`apps/server/src/domain/vr/pending.ts\` (\`editVrPending\`)`
  - `- Tests: \`apps/server/test/vr-broker-rows.test.ts\`, \`apps/server/test/db-vr-broker-rows.test.ts\``

  Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add` the Files list, then `git commit -m "feat: VR reviews and books broker rows"`.

---

### Task 5: IB reads broker rows, shows them and books them (parallel with Tasks 3, 4 and 6)

**Files:**
- Modify: `apps/server/src/domain/ib/pending-list.ts`:
  - `IbPendingDeps.repos` gains `brokerEvidenceRepo?: BrokerEvidenceRepo`;
  - `listIbPendingPlaced` reads through `pendingEvidence`;
  - `market` is `ev !== undefined && ev.orderPriceRead && ev.orderPrice === 0n`;
  - `edited` goes through `readOf`;
  - broker rows go into no `shownMarks` run and carry no mark.
- Modify: `apps/server/src/domain/ib/pending-view.ts`:
  - `leftItem` gives a broker row `source: 'broker'` and `shot: null`;
  - `rightItem` maps source `broker` to `'broker'`;
  - `apartOf` also holds a broker row apart from every fill of source `broker` on its side;
  - `shotOrdinals` and `shots` take only non-null captures.
- Modify: `apps/server/src/domain/ib/pending.ts`: edit and reject read through `pendingEvidence`, with records through `readOf`; a broker row has no image to drop.
- Modify: `apps/server/src/domain/ib/confirm-checked.ts`: a take of a broker row makes a `book` op with `brokerFillId`; the cleared rows' records go through `readOf`.
- Modify: `apps/server/src/domain/ib/confirm-checked-names.ts`: `IbDayOp`'s `book` gains `brokerFillId?: number`, and `dayThen` passes it into `dayRowsOf`.
- Modify: `apps/server/src/domain/ib/booking.ts`: `DayFill.brokerFillId?`; `dayRowsOf` gives a fill with `brokerFillId` the source `broker` and spreads the id; others keep the given `source`.
- Modify: `apps/server/src/domain/ib/rebook.ts`: `newFillOf` spreads `brokerFillId` when the moved fill has one.
- Test: create `apps/server/test/ib-broker-rows.test.ts` and `apps/server/test/db-ib-broker-rows.test.ts`.
- Docs:
  - `docs/agentic_dev/strategies/ib/pending.md`: new section `## A broker row`, and line 49 reads "source `capture` (`broker` and its `broker_fill_id` for a broker row) and the row's order price".
  - `docs/agentic_dev/strategies/ib/confirm-checked.md`: line 13's "source `screenshot`" becomes "source `screenshot` or `broker`". Nothing else; the file must stay at or under 25600 bytes.

**Interfaces:**
- Consumes (Task 2): `pendingEvidence`, `readOf`, `isBrokerRow`, `BrokerEvidenceRepo`, `brokerEvidenceOf`, `fakeBrokerEvidenceRepo`. Consumes (Task 1): `IbPendingRow.captureId: number | null`, `brokerFillId`, `IbFillRow.brokerFillId`.
- Produces:
```ts
// apps/server/src/domain/ib/booking.ts
export type DayFill = { body: unknown; orderPrice: bigint | null; judged?: IbDayPlace | null; brokerFillId?: number }
// apps/server/src/domain/ib/confirm-checked-names.ts
IbDayOp: /* ... */ | { kind: 'book'; key: string; body: unknown; orderPrice: bigint | null; judged: IbDayPlace | null; brokerFillId?: number }
// apps/server/src/domain/ib/pending-list.ts
export interface IbPendingDeps extends IbReadDeps { repos: /* as now */ & { brokerEvidenceRepo?: BrokerEvidenceRepo } }
```
Tests insert the broker row with `ibPendingRepo.insertMany([{ runId, captureId: null, brokerFillId: 9201, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: day, dateRead: true, dupPrice: null, orderPrice: 451_600n }])`, using the press fixture of `apps/server/test/ib-confirm-checked-fixture.ts` (or `apps/server/test/ib-pending-confirm-fixture.ts`), with the fake lookup injected by `Object.assign`.

- [ ] **Step 1: Write the failing tests** in `apps/server/test/ib-broker-rows.test.ts`:
  - `a broker row is shown on the left with source broker and no shot`.
  - `a broker row gets no mark, writes no decision and keeps the label its sent orders give`:
    - no `mark` tag;
    - an `ib-label` tag of `as-expected` for a row matching a sent LOC order;
    - `decisions` unchanged after a take and a reject.
  - `a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs`: the typed fill is owner-typed, with source `manual`, no order price and no settle record.
  - `the press books a ticked broker row with source broker, its brokerFillId and the row's order price`: `toMatchObject({ source: 'broker', brokerFillId: 9201, orderPrice: 451_600n })`.
  - `a broker row pairs with the assumed fill of its order and the press replaces it`: on an assumed day, the line pairs the row with `A`/`R` of order price `451_600n`. The press books the broker fill, and the day's assumed fill is gone.
  - `a broker MOC row is keyed market and pairs with the MOC assumed fill`: evidence type `moc` makes the left item's `orderKey` the market key.
  - `a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker`.

  In `apps/server/test/db-ib-broker-rows.test.ts` (`describeIf`, setup as `apps/server/test/db-ib-confirm-checked.test.ts` and `apps/server/test/db-ib-rebook.test.ts`):
  - `the IB press books a broker row through writeDay with source broker and broker_fill_id`: the SQL check gives `['broker', 9201]`.
  - `a rebook-later move keeps a broker fill's broker_fill_id and source`: after `rebookLaterFills` moves a later broker fill into the next cycle, the moved row has `['broker', 9202]`. The delete runs before the insert, so the unique key holds.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/server/test/ib-broker-rows.test.ts`.
- [ ] **Step 3: Implement** the Files list. Every former `forPending` call becomes `pendingEvidence('ib', rows, deps.repos)`. `isIbEdited`, `recordOf` and `decisionOfRow` take `readOf(ev)`. The source comparisons in `apps/server/src/domain/ib/pending-labels.ts` and `apps/server/src/domain/ib/pending-dups.ts` stay as they are: they feed screenshot rows' marks only.
- [ ] **Step 4: Run.** Run the two files, then `bun run typecheck`, `bun test`, and the DB suite. Every existing IB test passes unchanged.
- [ ] **Step 5: Write the docs.** The `## A broker row` section in `docs/agentic_dev/strategies/ib/pending.md` covers:
  - the view: source `broker`, no marks, labels from the sent orders, `market` from the evidence;
  - pairing: held apart from booked broker fills, paired with assumed fills by order price, `same` or `differs` against an owner-typed fill;
  - the press: source `broker`, `broker_fill_id`, no decision;
  - the rebook move keeping the id.

  Its lines:
  - `- Code: \`apps/server/src/domain/ib/pending-list.ts\` (\`listIbPendingPlaced\`, \`IbPendingDeps\`), \`apps/server/src/domain/ib/pending-view.ts\` (\`ibViewRead\`), \`apps/server/src/domain/ib/booking.ts\` (\`dayRowsOf\`, \`DayFill\`), \`apps/server/src/domain/ib/confirm-checked-names.ts\` (\`dayThen\`, \`IbDayOp\`), \`apps/server/src/domain/ib/rebook.ts\` (\`rebookLaterFills\`)`
  - `- Tests: \`apps/server/test/ib-broker-rows.test.ts\`, \`apps/server/test/db-ib-broker-rows.test.ts\``

  Check `wc -c docs/agentic_dev/strategies/ib/confirm-checked.md docs/agentic_dev/strategies/ib/pending.md`. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add` the Files list, then `git commit -m "feat: IB reviews and books broker rows"`.

---

### Task 6: The web review names a broker row and protects a broker fill (parallel with Tasks 3, 4 and 5)

**Files:**
- Modify: `apps/web/src/components/pending/pendingViewTypes.ts`: `ViewSideWire.source` gains `'broker'`, and `HandOnlyWire` gains `'from-broker'`.
- Modify: `apps/web/src/components/pending/pendingReviewText.ts`: `sourceWord` on the left answers `pendingView.source.broker` for `s.source === 'broker'`, before the shot fallback. The right side already takes `pendingView.source.${s.source}`.
- Modify: `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`:
  - `"pendingView.source.broker"`: en `"broker"`, ko `"증권사"`;
  - `"pendingView.why.fromBroker"`: en `"booked from the broker: tick it by hand to delete or replace it"`, ko `"증권사 체결로 기록됨: 삭제하거나 교체하려면 직접 선택하세요"`.
- Test: create `apps/web/src/components/pending/pendingReviewBroker.test.ts`.
- Docs: `docs/agentic_dev/shared/pending-review-web.md`: where the source words and the `from-screenshot` wording are described, add the `broker` word and the `from-broker` text.

**Interfaces:**
- Consumes (Task 2): the wire values `source: 'broker'` and `handOnly: 'from-broker'`.
- Produces: `sourceWord(t, s, place)`, with an unchanged signature.

- [ ] **Step 1: Write the failing tests** in `apps/web/src/components/pending/pendingReviewBroker.test.ts`:
  - `a broker row's source word is broker on the left, not screenshot`: en `"broker"`, ko `"증권사"`.
  - `a booked broker fill's source word is broker on the right`: a side with `bucket: null`.
  - `the hand-only reason from-broker has its en and ko text`: through the same helper the page uses for `pendingView.why.*`.
- [ ] **Step 2: Run the tests and see them fail.** `bun test apps/web/src/components/pending/pendingReviewBroker.test.ts`.
- [ ] **Step 3: Implement** the three file changes.
- [ ] **Step 4: Run.** Run the file, then `bun run typecheck` and `bun test`. The catalog tests pass with both keys in both catalogs.
- [ ] **Step 5: Write the docs** (`docs/agentic_dev/shared/pending-review-web.md`; it must stay under 25600 bytes). Add the test file to the section's `Tests:` line. Run `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit.** `git add apps/web/src/components/pending/pendingViewTypes.ts apps/web/src/components/pending/pendingReviewText.ts apps/web/src/i18n/en.json apps/web/src/i18n/ko.json apps/web/src/components/pending/pendingReviewBroker.test.ts docs/agentic_dev/shared/pending-review-web.md`, then `git commit -m "feat: the review names a broker row and keeps a broker fill hand only"`.

---

### Task 7: Cross-links, known limits, the design record and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-20-trading-platforms-pr2-followups.md`, with one item per known limit below and the deferred items:
  - the real lookup;
  - the FK on `broker_fill_id`;
  - the intake;
  - the web Fills tabs' `broker` badge;
  - routing.
- Modify: `docs/agentic_dev/shared/pending-review.md`:
  - the evidence section links the three strategy sections, `../strategies/mr/confirm-checked.md#a-broker-row`, `../strategies/vr/confirm-checked.md#a-broker-row` and `../strategies/ib/pending.md#a-broker-row`;
  - `## Known limits` gains three lines, each linking the followups file:
    - a broker row is never `edited`;
    - after one broker row of an order clears `same` against a typed fill, a second row of that order may pair `differs` with the same typed fill;
    - until PR 3, production's lookup finds nothing.
- Modify: `docs/agentic_dev/shared/design-record.md`: one line under "Specs, plans and followups": `- Trading platforms, PR 2 the fills half (broker rows in the three pending tables, the evidence reader, source \`broker\` on the fills): spec \`docs/superpowers/specs/2026-12-20-trading-platforms-design.md\`, plan \`docs/superpowers/plans/2026-12-20-trading-platforms-pr2-fills-half.md\`, \`docs/superpowers/followups/2026-12-20-trading-platforms-pr2-followups.md\``.

**Interfaces:**
- Consumes: the `## A broker row` headings of Tasks 3, 4 and 5.
- Produces: nothing in code.

- [ ] **Step 1: Write the docs** as listed. Then check:
  - `grep -rn "forPending" apps/server/src --include=*.ts` shows only `apps/server/src/domain/pending-evidence.ts`, `apps/server/src/domain/vision-records-types.ts` and `apps/server/src/db/repos-vision-records.ts`;
  - `wc -c docs/agentic_dev/shared/README.md docs/agentic_dev/shared/pending-review.md docs/agentic_dev/strategies/ib/confirm-checked.md` shows every file under its cap.
- [ ] **Step 2: Verify that existing tests are untouched.** Run `git diff --name-status <base>..HEAD -- apps/server/test 'apps/web/src/**/*.test.*' 'apps/web/src/**/*.test.tsx'`. Every line is `A` (added); an `M` is only a `*fakes*.ts` passthrough or a type-only edit named in Task 1's report, and its diff shows no changed value, call or assertion.
- [ ] **Step 3: Run the full verification.**
  - `bun run typecheck`: no errors.
  - `bun test`: all pass, the agent-docs checker included.
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: all pass, the new `db-*broker*` files included.
- [ ] **Step 4: Commit.** `git add docs`, then `git commit -m "docs: broker rows in the pending review, known limits and the design record"`.

---

## Self-review

- **Spec coverage.**
  - Every PR 2 scope item has a task: the columns, nullable capture, one source and source `broker` (Task 1); the evidence reader and its callers (Task 2, then Tasks 3 to 5 for the 12 call sites); the review and the three presses (Tasks 3 to 5); the web wire mirror (Task 6).
  - Screenshot behavior is guarded by Review Focus 1 and Task 7's diff check.
  - The things the spec asked to pin are pinned: the evidence type (Task 2), pairing against a typed fill (Review Focus 4, Tasks 3 to 5), how tests make broker rows (the repository inserts in each task), `attributeSell` (Decision 13, Task 3's equivalence test), and the migration with its pin and notes (Task 1).
- **No dependency on PR 1:** no `broker_*` table, no FK, no `packages/brokers` import, a `NNNN` migration found by a glob, and no `docs/agentic_dev/platforms/`.
- **Placeholder scan:** `NNNN` is the number drizzle-kit gives at generation; the plan names the glob and the rename rule. No TBD remains.
- **Type consistency:**
  - `brokerFillId` is `number` on new and pending broker rows, and `number | null`, optional, on fill rows read from `select()`.
  - `isBrokerRow` accepts both.
  - `BrokerEvidence` matches `ReadOrder`, `IdentityRead` and the IB `market` test field by field.
  - `PendingEvidence` reaches whole-read code only through `readOf`.
- **File overlap:** the waves' Files blocks are disjoint. Task 1 avoids `apps/server/src/domain/pending-view.ts` (Task 2's) and `apps/server/src/db/repos.ts` (Task 2's). Only Task 3 edits `apps/server/src/domain/repo-types.ts` after Task 1.
- **Known limits written down:** `edited` never applies to a broker row; a second row of an order cleared `same` may pair `differs`; there is no production lookup, intake, routing or Fills-tab badge until PR 3; IB "Edit and book" rebooks a day's fills, a broker fill among them, as typed fills (the owner's own path).

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-20-trading-platforms-pr2-fills-half.md`. Two execution options:

1. **Subagent-driven (recommended):** a fresh subagent per task, with a review between tasks. Wave 1 runs Tasks 1 and 2 in parallel, Wave 2 runs Tasks 3, 4, 5 and 6 in parallel (four at most), and Wave 3 runs Task 7. Use Sonnet 5.5 medium for Tasks 2, 6 and 7, and Sonnet 5.5 high for Tasks 1, 3, 4 and 5.
2. **Inline execution:** run the tasks in this session with executing-plans, in wave order, with a checkpoint after each wave.

Which approach?
