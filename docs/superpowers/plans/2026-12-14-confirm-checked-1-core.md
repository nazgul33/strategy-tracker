# Confirm checked — Wave 1: Shared core

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The pairing function, the server's view types, version and press loop, and the web's tick model and shared components, all against fixtures, before any strategy uses them.

**Spec:** `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (sections A–E, J, M: D1–D26, D29, D32–D35, D41, D42, D45). Global Constraints, Review Focus and the coverage matrix: [the index](2026-12-14-confirm-checked.md).

Tasks: C1 ∥ C3; C2 after C1; C4 after C3; C5 after C4. Wave gate at the end.

---

### Task C1: `pairGroup` (D9–D11, D41)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: Opus (it decides which fills a button would delete).

**Files:**
- Create: `packages/core/src/pending-pairing.ts`, `packages/core/test/pending-pairing.test.ts`
- Modify: `packages/core/package.json` (`exports`: `"./pending-pairing": "./src/pending-pairing.ts"`)

**Interfaces — Produces** (`@st/core/pending-pairing`):

```ts
export type PairSide = 'buy' | 'sell'
export type LineKind = 'same' | 'update' | 'differs' | 'new' | 'booked-only'
/** price: the fill price in myriadths; fee: cents, null = a row with no fee (the automatic fee). */
export interface PairItem { key: string; price: bigint; shares: number; fee: number | null; orderKey: string | null; link: string | null }
/** shares [booked, screenshot]; fill = left.price - right.price; fee [booked, screenshot] only when the row has a fee and it differs; apart = |left.price - right.price| (differs only). */
export interface PairNote { shares?: [number, number]; fill?: bigint; fee?: [number | null, number | null]; apart?: bigint }
export interface PairLine { kind: LineKind; left: string | null; right: string | null; note: PairNote | null }
/** D11: a new row whose nearest free fill was skipped for crossing; `crosses` is the drawn pair it would cross. */
export interface PairWhy { left: string; nearest: string; crosses: { left: string; right: string } }
/** crossed: left keys whose same-order pair was skipped for crossing (D11: hand only). */
export interface PairResult { lines: PairLine[]; why: PairWhy[]; crossed: string[] }
export function pairGroup(side: PairSide, left: readonly PairItem[], right: readonly PairItem[]): PairResult
```

The algorithm (D10), with the choices the spec leaves open pinned:
1. Column sort: buys by price high to low, sells low to high; ties by `orderKey` ascending with null last, then `shares` ascending, then `key` ascending (string compare). Positions never change.
2. Identical: same `shares`, same `price`, `left.fee === null || left.fee === right.fee`, and `orderKey`s equal or either null. Left items in column order; each takes the first free right item in column order that does not cross a drawn pair. Kind `same`, note null.
3. Same order: for each left item in column order, first the right item named by `link` (if free), else the first free right item with an equal non-null `orderKey`. A candidate that would cross a drawn pair is skipped and the next one tried; the left key goes into `crossed` when it had a same-order candidate and every one was skipped for crossing. Kind `update`; note has `shares` when they differ, `fill` when the price differs, `fee` when the row has a fee that differs.
4. Nearest: every (free left, free right) candidate, sorted by `|Δprice|`, then `|Δshares|`, then left position, then right position. A candidate is drawn when both are still free and it crosses no drawn pair; kind `differs`, note `{ apart }` plus `shares` when they differ. When a candidate is skipped for crossing and it is the first candidate of its left item whose right was still free when reached, record `{ left, nearest: right, crosses }` — `crosses` is the crossed drawn pair whose left position is nearest the row's (ties: the lower position) — and keep it only if the left item ends `new`.
5. The rest: free left `new`, free right `booked-only`.
Output: drawn pairs are anchors in column order; before, between and after anchors, free items of both columns are merged by price in the side's order, left first on a tie.

- [ ] **Step 1: Write the failing tests** in `packages/core/test/pending-pairing.test.ts`. Prices in myriadths (`31.30` is `313_000n`); a helper `it(key, price, shares, orderKey = null, fee = null, link = null)`.

```ts
// The owner's example (spec D11), buys. With order prices:
const L = [it('L1', 313_000n, 18, 'o31.30'), it('L2', 305_000n, 5, 'o30.50'), it('L3', 301_000n, 3, 'o30.10'), it('L4', 299_000n, 1, 'o29.90'), it('L5', 297_500n, 2, 'o29.75')]
const R = [it('R1', 313_200n, 15, 'o31.32'), it('R2', 310_500n, 5, null), it('R3', 309_000n, 4, 'o30.90'), it('R4', 304_500n, 5, 'o30.50'), it('R5', 299_000n, 1, 'o29.90')]
expect(pairGroup('buy', L, R).lines).toEqual([
  { kind: 'differs', left: 'L1', right: 'R1', note: { apart: 200n, shares: [15, 18] } },
  { kind: 'booked-only', left: null, right: 'R2', note: null },
  { kind: 'booked-only', left: null, right: 'R3', note: null },
  { kind: 'update', left: 'L2', right: 'R4', note: { fill: 500n } },
  { kind: 'new', left: 'L3', right: null, note: null },
  { kind: 'same', left: 'L4', right: 'R5', note: null },
  { kind: 'new', left: 'L5', right: null, note: null },
])
expect(res.why).toEqual([
  { left: 'L3', nearest: 'R3', crosses: { left: 'L2', right: 'R4' } },
  { left: 'L5', nearest: 'R3', crosses: { left: 'L4', right: 'R5' } },
])
expect(res.crossed).toEqual([])
```

Further tests (name → assertion):
- `the owner's example without order prices` → every `orderKey` null: same lines except `{ kind: 'differs', left: 'L2', right: 'R4', note: { apart: 500n } }`.
- `a read fee that differs makes the 29.90 line update on the same order and differs at 0.00 apart without one` → `L4.fee = 41`, `R5.fee = 39`: with keys `{ kind: 'update', left: 'L4', right: 'R5', note: { fee: [39, 41] } }`; all keys null: `{ kind: 'differs', ..., note: { apart: 0n } }`.
- `a row with no fee is identical whatever the fill's fee` → `L4.fee = null`, `R5.fee = 39`: `same`.
- `the nearest pair crosses and the row stays new with its why note` → a minimal three-item case of the L3 shape.
- `a crossing same-order pair leaves its left row crossed` → L `[it('L1', 100_000n, 5), it('L2', 90_000n, 3, 'K')]`, R `[it('R1', 102_000n, 3, 'K'), it('R2', 100_000n, 5)]`: lines `[booked-only R1, same L1|R2, new L2]`, `crossed` `['L2']`.
- `identical before same order before nearest` → L `[it('L1', 100_000n, 5, 'K')]`, R `[it('R1', 100_000n, 6, 'K'), it('R2', 100_000n, 5)]`: `[booked-only R1, same L1|R2]`.
- `a nearer price loses to a same-order pair` → L `[it('L1', 100_000n, 5, 'K')]`, R `[it('R1', 100_100n, 5), it('R2', 95_000n, 5, 'K')]`: `[booked-only R1, update L1|R2 note { fill: 5_000n }]`.
- `a link pairs before order keys` → `L1.link = 'R2'`, `L1.orderKey = 'K'`, `R1.orderKey = 'K'`, `R2.orderKey = 'J'`: `update L1|R2`.
- `sells sorted low to high` → sell side, identical pairs at 10.00 and 11.00 come back 10.00 first.
- `ties by order key, then shares, then key` → equal prices, all `new`: the left keys in the pinned order.
- `an empty left side gives booked-only lines in price order` / `an empty right side gives new lines in price order`.
- `free items between anchors merge by price, left first on a tie`.
- `no distance limit: 1.00 pairs with 100.00 when nothing else is free` → `differs`, `apart: 990_000n`.
- `30 rungs against 25 fills in under 50 ms` → `performance.now()` around one call; `expect(ms).toBeLessThan(50)`.

- [ ] **Step 2: Run them to see them fail** — `bun test packages/core/test/pending-pairing.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement `pairGroup`** in `packages/core/src/pending-pairing.ts` (no I/O, no imports from `apps/`), add the `exports` entry.
- [ ] **Step 4: Run** `bun test packages/core/test/pending-pairing.test.ts` and `bun run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat: pairGroup pairs a group's screenshot rows with its booked fills`.

---

### Task C2: The view core and the press core (D1–D6, D12, D13, D19–D26)

Implementer: `anthropic/claude-sonnet-5-5`, high. Review: Opus (the press decides what is written).

**Files:**
- Create: `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/pending-press.ts` (split into `apps/server/src/domain/pending-press-body.ts` for the body reader if it passes ~300 lines), `apps/server/test/pending-view.test.ts`, `apps/server/test/pending-press.test.ts`
- Create docs: `docs/agentic_dev/shared/pending-review.md` (D1–D26: groups, lines, pairing, kinds, hand-only and greyed boxes, the version, the press's shared rules and answer; a `## Known limits` section linking the followups file), `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md` (the spec's three Known limits and plan call P1, one line each)
- Modify docs: `docs/agentic_dev/shared/README.md` (a row for `pending-review.md`; tighten other rows' "Covers" so the file stays under 8192 bytes)

**Interfaces — Consumes:** C1's `pairGroup`, `PairItem`, `PairNote`, `PairWhy`, `LineKind`; `sha256` from `apps/server/src/domain/hash.ts`; `DomainError` from `@st/core`.

**Interfaces — Produces** (`apps/server/src/domain/pending-view.ts`):

```ts
export type ViewStrategy = 'mr' | 'vr' | 'ib'
export type Disabled = 'same' | 'after-today' | 'cycle-closed' | 'missing' | 'ticker-mismatch' | 'correction-stale' | 'run-closed' | 'not-last' | 'no-fill-price'
export type HandOnly = 'marked' | 'undated' | 'not-judged' | 'crossed'
export type ViewTag =
  | { t: 'ib-label'; label: string; planShares: number | null }      // IB label; planShares for "differs from the plan: the plan has 4 sh"
  | { t: 'books-as'; kind: string | null }
  | { t: 'grown'; from: number }
  | { t: 'matches-order' } | { t: 'merge-hint' } | { t: 'needs-bucket' }   // MR, outside the MR version
  | { t: 'mark'; price: bigint; kind: string | null; on: string | null; shares: number | null }
  | { t: 'edited' }
  | { t: 'undated'; day: string; shot: number }
  | { t: 'assumed'; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed'; type: 'loc' | 'moc' | 'limit'; kind: string; closeSays: 'at-close' | 'close-le-limit' | 'high-lt-limit' | null }
export interface MrPick { needsBucket: boolean; held: unknown[]; mergeable: unknown[]; empty: number[] }  // the pending route's BucketChoice lists, as today
export interface ViewSide {
  key: string                       // L<rowId> | C<correctionId> | A<bookIndex> | R<fillId>
  side: 'buy' | 'sell'; filledOn: string
  orderPrice: bigint | null; orderType: string | null; shares: number; orderedShares: number | null
  price: bigint | null              // fill price; null for an assumed order with no fill price
  fee: number | null                // cents; null = "auto"
  shot: number | null; badge: 'assumed' | null
  source: 'screenshot' | 'typed' | 'assumed' | null; bucket: number | null
  captureId: number | null; hasImage: boolean; imageKept: boolean; edited: boolean
  tags: ViewTag[]; handOnly: HandOnly | null; disabled: Disabled | null; notAlone: 'not-last' | null
  pick?: MrPick                     // MR left only
}
export interface ViewLine { kind: LineKind; left: ViewSide | null; right: ViewSide | null; note: PairNote | null }
export interface ReplacedOrder { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; filled: boolean }
export interface AssumedHead { close: bigint | null; high: bigint | null; flag: string | null; notCountedYet: boolean; nothing: { handOnly: HandOnly | null; byNew: boolean } }
export interface ViewGroup {
  key: string                       // `${day}:${side}`, or `${day}` for IB
  runId: number; day: string; side: 'buy' | 'sell' | null; version: string
  shots: { ordinal: number; captureId: number; rows: number }[]
  lines: ViewLine[]; why: PairWhy[]
  beforeCycle: boolean              // VR: the day is before the current cycle's start
  assumed: AssumedHead | null       // IB assumed day with no screenshot rows
  replaced: ReplacedOrder[]         // IB D7
  unmatched: ReplacedOrder[]        // IB D7 "Assumed filled, with no screenshot row"
}
export interface ViewAnswer { today: string; groups: ViewGroup[] }
export interface MrViewAnswer { today: string; runs: { runId: number; name: string; ticker: string; status: string; groups: ViewGroup[] }[] }
export interface ViewItem { view: ViewSide; orderKey: string | null; link: string | null }

export const groupKey: (day: string, side: 'buy' | 'sell' | null) => string
export function canonicalJson(v: unknown): string          // object keys sorted, bigint as decimal string, undefined dropped
export function groupVersion(g: Omit<ViewGroup, 'version'>, strategy: ViewStrategy): Promise<string>  // first 16 hex of sha256(canonicalJson(...))
export function linesOf(side: 'buy' | 'sell', left: readonly ViewItem[], right: readonly ViewItem[], finish?: (line: ViewLine) => void): { lines: ViewLine[]; why: PairWhy[] }
export function undatedDayOf(rows: readonly { captureId: number; dated: boolean; day: string }[]): (captureId: number) => string | null
export function shotOrdinals(captureIds: readonly number[]): Map<number, number>   // 1, 2, ... by capture id ascending
```

`linesOf` runs `pairGroup` over the items and then applies D5/D13 in this order: both sides of a `same` line `disabled: 'same'` (unless already disabled); a left side with a `mark` tag on a `new` or `differs` line `handOnly: 'marked'` (unless already set); a left key in `crossed` `handOnly: 'crossed'`; then calls `finish(line)` (the strategy's post-pairing rules: MR's `not-last`). `groupVersion` hashes the whole group except `version`; for `'mr'` it also drops every side's `pick` and the tags `needs-bucket`, `matches-order`, `merge-hint` (D12).

**Interfaces — Produces** (`apps/server/src/domain/pending-press.ts`):

```ts
export interface TakeTick { key: string; bucketIdx?: number | null; bucketIntent?: 'start' | 'add' | null }
export interface PressGroup { day: string; side: 'buy' | 'sell' | null; version: string; take: TakeTick[]; delete: string[]; settle: { filled: number[] } | null; keep: string[] }
export interface PressAccept { day: string; acceptCycleEnd?: true | string; acceptEarlyLoss?: boolean; rebookLater?: boolean }
export interface PressBody { groups: PressGroup[]; accept: PressAccept | null }
export const PRESS_MAX_GROUPS = 200, PRESS_MAX_KEYS = 1000
export function readPressBody(raw: unknown, strategy: ViewStrategy): PressBody   // throws DomainError('invalid-body')
export interface RefusedKey { key: string; error: string; by?: string; on?: string; closedOn?: string }
export type DayStatus = 'done' | 'refused' | 'stale' | 'not-run'
export interface DayCounts { booked: number; deleted: number; cleared: number; applied: number; settled: number }
export interface DayResult extends DayCounts { day: string; groups: string[]; status: DayStatus; refused: RefusedKey[] }
export type IbAsk =
  | { day: string; kind: 'cycle-end'; endsOn: string; seq: number; book: unknown[]; token: string; leaves: string[]; later: string[] }
  | { day: string; kind: 'early-loss'; dates: string[] }
  | { day: string; kind: 'rebook-later'; endsOn: string; later: string[] }
export interface PressResult { days: DayResult[]; ask: IbAsk | null; resent?: boolean; delivered?: boolean }
export class DayStale extends Error {}                                            // the day is 'stale' (`pending-view-changed`)
export class DayRefused extends Error { constructor(readonly refused: RefusedKey[]) }
export class DayAsks extends Error { constructor(readonly ask: IbAsk) }
export class PressAborted extends Error { constructor(readonly result: PressResult, cause: unknown) }
export function checkTicks(rebuilt: readonly ViewGroup[], sent: readonly PressGroup[]): void   // throws DayStale
export function heldBy(named: ReadonlyMap<string, string>, ticked: readonly string[]): RefusedKey[]
export function namedByPrefix<Op>(ops: readonly Op[], keyOf: (op: Op) => string, parse: ((op: Op) => void) | null, check: (prefix: readonly Op[]) => void, dayCode: string): RefusedKey[]
export function pressDays(body: PressBody, runDay: (day: string, groups: PressGroup[]) => Promise<DayCounts>, opts: { stopAfterFailure: boolean }): Promise<PressResult>
```

Rules pinned for the implementer:
- `readPressBody` refuses (422 `invalid-body`): not an object; `groups` not an array; more than `PRESS_MAX_GROUPS` groups or more than `PRESS_MAX_KEYS` keys in all of `take`, `delete`, `keep`, `settle.filled`; a group twice (same day and side); a `day` not an ISO date; `version` not `/^[0-9a-f]{16}$/`; `side` not `buy`/`sell` for MR and VR, or present and not null for IB; a `take` key not `L\d+`, or `C\d+` (MR only); a `delete` key not `R\d+`; a `keep` key not `L\d+`; any key given twice in the body; `bucketIdx`/`bucketIntent` outside MR; `settle` outside IB, or `filled` not distinct whole numbers ≥ 0; `accept` outside IB, or its `day` not an ISO date (the rest read as `readAccept` of `apps/server/src/domain/ib/write-errors.ts` reads it).
- `checkTicks` throws `DayStale` when a sent group's key is not among the rebuilt groups, its version differs, a ticked key is not shown in that group, is `disabled`, belongs to another group, or is a right key with `notAlone` whose line's left key is not in `take`.
- `heldBy`: the named keys carry their codes; every other ticked key is `{ key, error: 'pending-day-held', by }` with `by` the first named key in `ticked` order.
- `namedByPrefix` (D25): run `parse` on each op, naming each that throws a `DomainError` with its kind; with none, check growing prefixes and name the last op of the shortest refused prefix; with none, every op's key carries `dayCode`; then `heldBy`.
- `pressDays`: groups by day, days ascending, one `runDay` call per day with that day's groups (buys before sells). `DayStale` → status `stale`, refused `[{ key, error: 'pending-view-changed' }]` for each ticked key; `DayRefused` → `refused`; `DayAsks` → status `not-run` and `result.ask` set, and the press stops; a non-`DomainError` throw → `PressAborted(resultSoFar, cause)`. With `stopAfterFailure`, every day after a `stale`, `refused` or asking day is `not-run` with zero counts.

- [ ] **Step 1: Write the failing tests.**
  `apps/server/test/pending-view.test.ts`:
  - `canonicalJson sorts keys and writes bigints as decimal strings` → `canonicalJson({ b: 1n, a: [ { d: 2, c: null } ] }) === '{"a":[{"c":null,"d":2}],"b":"1"}'`.
  - `groupVersion is 16 lowercase hex and stable for equal groups` → `/^[0-9a-f]{16}$/`, equal for two equal objects built in different key orders.
  - `groupVersion changes with a figure, a kind, a mark, edited, handOnly, disabled, an IB label or an assumed outcome` (one mutation each, each a different version).
  - `an MR group's version ignores bucket choices, needsBucket and matches-the-order` → same version for two MR groups differing only in `pick` and those tags; different for `'vr'`.
  - `linesOf greys both boxes of a same line` → `disabled: 'same'` on both sides.
  - `linesOf makes a marked new or differs row hand only, not a marked update row`.
  - `linesOf makes a crossed same-order row hand only` → `handOnly: 'crossed'`.
  - `linesOf calls finish once per line after the rules`.
  - `undatedDayOf puts an undated row on the one day of its screenshot's dated rows` → capture 7 with dated rows all `2026-12-08` → `'2026-12-08'`.
  - `undatedDayOf answers null when the dated rows of the screenshot carry two days` (Review Focus 3), and null when the screenshot has no dated row.
  - `shot ordinals follow capture id within the group` → `shotOrdinals([12, 9, 12, 30])` → `{9→1, 12→2, 30→3}`.
  `apps/server/test/pending-press.test.ts`:
  - `readPressBody refuses invalid-body` — table-driven, one case per rule above (`DomainError` kind `invalid-body`), including `201 groups` and `1001 keys`.
  - `readPressBody accepts the D19 shape and reads accept with its day`.
  - `checkTicks: a version that differs, an unknown key, a greyed key, a key of another group, a notAlone right without its left each make the day stale`.
  - `pressDays runs days oldest first, the groups of one day together, buys before sells`.
  - `a refused day names its line and holds the others with pending-day-held and by; later days go on` (`stopAfterFailure: false`).
  - `with stopAfterFailure a refused, stale or asking day marks every later day not-run`.
  - `an ask stops the press with result.ask and the asking day not-run`.
  - `an error that is not a refusal raises PressAborted with the days done before it`.
  - `namedByPrefix: a parse failure names its own line; else the last op of the shortest refused prefix; with none every key carries the day's code`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/server/test/pending-view.test.ts apps/server/test/pending-press.test.ts` → FAIL.
- [ ] **Step 3: Implement** both modules to the interfaces above.
- [ ] **Step 4: Run** the two files, `bun run typecheck` → PASS.
- [ ] **Step 5: Docs** — `docs/agentic_dev/shared/pending-review.md` (fact format; `Code:` lines name `pairGroup`, `linesOf`, `groupVersion`, `readPressBody`, `checkTicks`, `namedByPrefix`, `pressDays`), its README row, the followups file. Run `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit** `feat: pending view types, group version and the shared press loop`.

---

### Task C3: Web wire types, ticks, outcomes and every catalog key (D13–D17, D35, D42)

Implementer: `anthropic/claude-sonnet-5-5`, high. Runs in parallel with C1 (it mirrors C2's types as wire types; compare them in review).

**Files:**
- Create: `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/api.pendingview.types.ts` (re-exports it), `apps/web/src/components/pending/pendingTicks.ts`, `apps/web/src/components/pending/pendingOutcome.ts`, tests `apps/web/src/components/pending/pendingTicks.test.ts`, `apps/web/src/components/pending/pendingOutcome.test.ts`, fixtures `apps/web/src/testing/pendingView.ts`
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (every D35 key; the English strings the spec quotes are used verbatim)

**Interfaces — Produces:**
- `pendingViewTypes.ts`: `ViewGroupWire`, `ViewLineWire`, `ViewSideWire`, `ViewTagWire`, `AssumedHeadWire`, `ViewAnswerWire`, `MrViewAnswerWire`, `PressGroupWire`, `PressBodyWire`, `PressResultWire`, `DayResultWire`, `RefusedKeyWire`, `IbAskWire` — C2's types with `bigint` as decimal `string`; `LineKind` as in C1.
- `pendingTicks.ts`:

```ts
export type TickId = string                      // `${group.key}#${sideKey}`; the Nothing filled box: `${group.key}#N`
export type Category = 'new' | 'updates' | 'differs' | 'bookedOnly'
export type ToggleState = 'on' | 'off' | 'mixed'
export interface Scope { runId?: number; groupKey?: string }     // absent: the whole view
export interface BucketPick { bucketIdx: number | null; bucketIntent: 'start' | 'add' | null }
export const tickId: (g: ViewGroupWire, key: string) => TickId
export function categoryBoxes(groups: readonly ViewGroupWire[], cat: Category, scope?: Scope): TickId[]
export function counts(groups: readonly ViewGroupWire[], scope?: Scope): Record<Category, number>
export function toggleState(groups, on: ReadonlySet<TickId>, cat: Category, scope?: Scope): ToggleState
export function pressToggle(groups, on, cat, scope?): Set<TickId>
export function matchScreenshots(groups, on, scope?): Set<TickId>
export function clearTicks(groups, on, scope?): Set<TickId>
export function openingTicks(groups): Set<TickId>                // New and Updates
export function setBox(groups, on, id: TickId, value: boolean): Set<TickId>   // D14/D15 links
export function carryOver(prev: { groups: readonly ViewGroupWire[]; on: ReadonlySet<TickId>; refusedDays: ReadonlySet<string> }, next: readonly ViewGroupWire[]): Set<TickId>
export function pressBodies(groups: readonly (ViewGroupWire & { runId: number })[], on: ReadonlySet<TickId>, picks: ReadonlyMap<TickId, BucketPick>, keeps: ReadonlySet<TickId>, accept?: PressBodyWire['accept']): { runId: number; body: PressBodyWire }[]
```

  Pinned: a category's boxes leave out `disabled` and `handOnly` boxes; "New" is the left box of `new` lines plus, on an assumed group, the orders whose `assumed` tag says `filled` and the `#N` box when `assumed.nothing.byNew`; "Updates"/"Differs" are both boxes of their lines; "Booked only" the right box. A box with `notAlone` counts only with its left. `setBox`: an MR correction (left key `C…`) ticks its right with it, and unticking the right unticks the left; unticking a left unticks a `notAlone` right; a `notAlone` right cannot be ticked while its left is off; `#N` and the group's order boxes are exclusive. `carryOver` keeps a tick whose key is still shown in a group whose version is unchanged or whose day is in `refusedDays`; groups that are new or whose version changed open with New and Updates. `pressBodies` sends, per run in ascending run id, every group with a tick or a `same` line; an assumed group sends `settle: { filled: [indexes] }`, or `{ filled: [] }` when `#N` is ticked, and is left out when neither.
- `pendingOutcome.ts`:

```ts
export type OutcomeKey = 'book' | 'bookAsFilled' | 'maybeDuplicate' | 'staysWaiting' | 'handOnly' | 'notFilled' | 'staysAssumed' | 'nothingFilled' | 'delete' | 'keep' | 'staysBooked' | 'replace' | 'replaceInPlace' | 'applyChange' | 'twice' | 'deleteOnly' | 'keepBooked' | 'bookKeepBoth' | 'alreadyBooked'
export function lineOutcome(line: ViewLineWire, l: boolean, r: boolean, ctx: { strategy: 'mr' | 'vr' | 'ib'; dayHasTick: boolean }): { key: OutcomeKey; amber: boolean }
export function nothingOutcome(ticked: boolean, anyOrderTicked: boolean): OutcomeKey | null
export interface GroupSummary { books: number; deletes: number; netShares: number; amount: bigint; after: number; ib: { bought: number; sold: number; notFilled: number; nothing: boolean; staysAssumed: boolean } | null }
export function groupSummary(g: ViewGroupWire, on: ReadonlySet<TickId>): GroupSummary
export interface FooterTotals { book: number; delete: number; ticked: number; cleared: number; staysWaiting: number; twice: number }
export function footerTotals(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>): FooterTotals
```

  `amount` = Σ booked shares × price − Σ deleted shares × price (a replace counts both); `after` = right lines − deletes + books.
- Fixtures (`apps/web/src/testing/pendingView.ts`): `OWNER_EXAMPLE` (the D11 group as the server would answer it, VR, with versions), `IB_ASSUMED_DAY` (three orders: MOC buy filled, LOC buy filled, limit sell not filled), `IB_NOTHING_DAY` (close says nothing filled, unflagged), `IB_FLAGGED_DAY`, `MR_CORRECTION_DAY` (a correction line, an update whose right is `notAlone`, a booked-only greyed `not-last`), `withVersion(g, v)`.

- [ ] **Step 1: Write the failing tests.**
  `pendingTicks.test.ts`: `opens with New and Updates on` (OWNER_EXAMPLE: the left box of L3 and both boxes of L2|R4; not L5, which carries a mark and is hand only); `each toggle is on, off and mixed with its count; disabled at 0`; `Updates and Differs tick both sides`; `Match screenshots turns all four on and leaves hand-only boxes as they were`; `Clear unticks every box, hand ticks included`; `greyed and hand-only boxes are never ticked by a button nor counted` (cases: same, marked new, undated, IB not-filled, crossed, MR not-last); `tags do not change a line's category`; `an MR correction: ticking the left ticks the right; unticking the right unticks the left`; `a notAlone right box is unticked with its left and cannot be ticked alone`; `Nothing filled is exclusive with the order boxes`; `New ticks Nothing filled only on an unflagged day whose close says nothing filled` (IB_NOTHING_DAY yes; IB_FLAGGED_DAY no, `#N` hand only); `New ticks the assumed orders the close says filled, not the others` (IB_ASSUMED_DAY: A0 and A1, not A2); `a group link acts on its group only`; `carryOver keeps ticks on a shown key in an unchanged or refused group, drops the rest; new or changed groups open with New and Updates`; `pressBodies sends every group with a tick or a same line, per run in run order; settle filled [] for Nothing filled; an assumed day with neither is left out`.
  `pendingOutcome.test.ts`: `every cell of the outcome table` (table-driven over D16: kind × {L and R, L only, R only, neither}, including MR `replaceInPlace`/`applyChange`, greyed `staysBooked`, hand-only `handOnly`, `twice` amber); `an IB assumed new line: book as filled when ticked; did not fill when the day has a tick; stays assumed when it has none`; `a marked new line ticked says may be a duplicate in amber`; `nothingOutcome: settles the day with nothing filled when ticked, stays assumed with no tick`; `groupSummary: +3 fills, −1 fill, net +12 sh, +$365.40, 9 booked after` (a fixture built to those numbers: `books 3, deletes 1, netShares 12, amount 3_654_000n, after 9`); `an IB day summary counts bought, sold and assumed orders settled as not filled`; `footerTotals counts book, delete, ticked boxes, cleared same rows, unticked rows staying and lines booking twice`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/pending/pendingTicks.test.ts apps/web/src/components/pending/pendingOutcome.test.ts`.
- [ ] **Step 3: Implement** the three modules and fixtures; add every D35 key to both catalogs (ko by the implementer; the English the spec quotes verbatim, e.g. `pendingView.out.twice` "books it twice", `pendingView.held` "not written: {line} of the same day was refused (a day goes through whole)", `pendingView.maybeBooked` "Some of it may have been booked.", `pendingView.group.why` "{price} is nearest to {nearest}, but that line would cross {pair}, so it stays new.", `ibErr.ib-settle-oldest-first` "Settle {day} first: assumed days are settled oldest first.").
- [ ] **Step 4: Run** the two files and `bun test apps/web/src/catalog.test.ts`, `bun run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat: web tick model, outcomes and catalog keys of the pending review`.

---

### Task C4: Lines, groups and the toolbar (D16, D29, D32–D34)

Implementer: `anthropic/claude-fable-5-2` (UX-heavy). After C3.

**Files:**
- Create: `apps/web/src/components/pending/PendingReviewLine.tsx`, `apps/web/src/components/pending/PendingReviewGroup.tsx`, `apps/web/src/components/pending/PendingReviewToolbar.tsx`, `apps/web/src/components/pending/useNarrow.ts` (`matchMedia('(max-width: 767px)')`), `apps/web/src/components/pending/reviewAdapter.ts`
- Tests: `apps/web/src/components/pending/PendingReviewLine.test.tsx`, `apps/web/src/components/pending/PendingReviewNarrow.test.tsx`, `apps/web/src/components/pending/PendingReviewA11y.test.tsx`

**Interfaces — Consumes:** C3's wire types, `TickId`, `lineOutcome`, `nothingOutcome`, the tick functions. **Produces:**

```ts
// reviewAdapter.ts
export interface ReviewAdapter {
  strategy: 'mr' | 'vr' | 'ib'
  testIdPrefix: string                                   // 'vrReview' | 'ibReview' | 'mrReview'
  leftCells?(side: ViewSideWire, line: ViewLineWire, g: ViewGroupWire, boxOn: boolean, replace: boolean): ReactNode   // MR: the bucket picker
  rowLinks(side: ViewSideWire, g: ViewGroupWire): ReactNode                         // Edit, Reject; MR Dismiss on a correction
  groupHead?(g: ViewGroupWire): ReactNode                                            // IB assumed head; VR "before this cycle"
  errorText(code: string, refused: RefusedKeyWire): string
  press(runId: number, body: PressBodyWire): Promise<PressResultWire>
  /** A reason that keeps "Confirm checked" disabled (MR D-MR3 "Choose a bucket"), else null. */
  blocks?(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, picks: ReadonlyMap<TickId, BucketPick>): string | null
  /** IB: answers an ask (cycle-end, early-loss, rebook-later) with the accept to press again with, or null when the owner backs out. */
  askAccept?(ask: IbAskWire): Promise<PressBodyWire['accept'] | null>
}
// components
export function PendingReviewLine(props: { line: ViewLineWire; group: ViewGroupWire; on: ReadonlySet<TickId>; onBox: (id: TickId, value: boolean) => void; adapter: ReviewAdapter; refusal?: RefusedKeyWire; narrow: boolean }): JSX.Element
export function PendingReviewGroup(props: { group: ViewGroupWire; on; onBox; onGroupAction: (action: Category | 'match' | 'clear') => void; adapter; refused: ReadonlyMap<string, RefusedKeyWire>; narrow: boolean }): JSX.Element
export function PendingReviewToolbar(props: { groups: readonly ViewGroupWire[]; on; onAction: (action: Category | 'match' | 'clear') => void; said: string | null }): JSX.Element
```

Layout as D32/D33 (wide: three columns, left tinted with its box at the left edge, right plain with its box at the right edge, middle ~150 px; ticked left green with a left bar; ticked right red and struck through; differing figures highlighted; `same` dimmed; a click anywhere on a side toggles its box, not a click inside `leftCells`. Narrow: one card per line, strip on top, left above right, each with its box at the left and "TAKE"/"DELETE"; `same` folded to its strip, a tap opens it). Group head, band, column heads, why notes (D11), IB replaced orders (D7) per D29. Accessibility per D34.

- [ ] **Step 1: Write the failing tests.**
  `PendingReviewLine.test.tsx`: `renders the kind badge, the note and the outcome in the middle` (OWNER_EXAMPLE L2|R4: "update", "fill +$0.05", "keep booked" with nothing ticked); `ticking only the left of an update says books it twice in amber`; `a ticked left side gets the taken style, a ticked right side its struck figures`; `the figures that differ on an update or differs line are highlighted`; `a same line is dimmed and both boxes are disabled with "already booked"`; `a click anywhere on a side toggles its box; a click inside the adapter's left cells does not`; `a greyed box shows its reason under the side`; `the why note of a new row names its nearest fill and the pair it would cross`; `an IB group lists its replaced assumed orders greyed with no box`.
  `PendingReviewNarrow.test.tsx` (stub `window.matchMedia` to match): `each line is one card: strip, then left, then right, each box at the left edge with TAKE or DELETE`; `a missing side takes no space`; `a same line is folded to its strip and opens on a tap`; `the toolbar keeps its counts and states`.
  `PendingReviewA11y.test.tsx`: `every box is labelled with its action and fill` ("Take: Buy 3 @ $44.39 on 2026-12-08 (shot 2)", "Delete booked fill: Buy 3 @ $44.39 on 2026-12-08 (typed)", "Book as filled: Buy 4 MOC on 2026-12-14", "Nothing filled on 2026-12-14"); `every box is described by its outcome and, when greyed or hand only, its reason`; `toggles carry aria-pressed true, false and mixed, and the word mixed`; `a group is a section labelled by its head; a line is a group labelled by its kind`; `the toolbar's said line is aria-live polite`; `tab order reaches every box in column order`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/pending/PendingReviewLine.test.tsx apps/web/src/components/pending/PendingReviewNarrow.test.tsx apps/web/src/components/pending/PendingReviewA11y.test.tsx`.
- [ ] **Step 3: Implement** the components with a stub adapter in tests.
- [ ] **Step 4: Run** the three files and `bun run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat: pending review lines, groups and toolbar (wide and narrow)`.

---

### Task C5: The view shell, footer, confirm step and result (D10, D14, D17, D21, D26, D29)

Implementer: `anthropic/claude-fable-5-2`. After C4.

**Files:**
- Create: `apps/web/src/components/pending/PendingReview.tsx`, `apps/web/src/components/pending/PendingReviewFooter.tsx`, `apps/web/src/components/pending/ConfirmCheckedDialog.tsx`, `apps/web/src/components/pending/ConfirmCheckedResult.tsx`, `apps/web/src/components/pending/usePendingView.ts`, `apps/web/src/components/pending/useConfirmChecked.ts`
- Modify: `apps/web/src/components/pending/usePendingList.ts` (widen to `load: () => Promise<T>`; existing callers keep compiling)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/ConfirmCheckedDialog.test.tsx`
- Docs: create `docs/agentic_dev/shared/pending-review-web.md` (D29–D35) with its row in `docs/agentic_dev/shared/README.md` (keep under 8192 bytes)

**Interfaces — Consumes:** C3, C4. **Produces:**

```ts
export function PendingReview(props: { runs: { runId: number; head?: ReactNode; groups: ViewGroupWire[] }[]; today: string; adapter: ReviewAdapter; reread: () => Promise<void>; reading: boolean; onPressed?: () => void }): JSX.Element
export function usePendingView<T>(load: () => Promise<T>, deps: readonly unknown[], refreshKey?: number): { data: T | undefined; error: unknown; loading: boolean; reading: boolean; read: () => Promise<void> }
export function useConfirmChecked(adapter: ReviewAdapter): {
  busy: boolean; results: Map<number, PressResultWire | { error: string }>
  press(bodies: { runId: number; body: PressBodyWire }[]): Promise<void>    // per run in the order given; a run's HTTP refusal is kept and the next run still pressed
}
export function ConfirmCheckedDialog(props: { groups: readonly ViewGroupWire[]; on; keeps: Set<TickId>; onKeep: (id: TickId, keep: boolean) => void; onConfirm: () => void; onBack: () => void; busy: boolean }): JSX.Element
export function ConfirmCheckedResult(props: { results: ReadonlyMap<number, PressResultWire | { error: string }>; errorText: ReviewAdapter['errorText'] }): JSX.Element
```

Pinned: after a press, the view is read again and `carryOver` runs with the days whose status is `refused` as `refusedDays`; a refused day's failing line shows its worded reason (`role="alert"`) and its other ticked lines `pendingView.held`; a 500 shows `pendingView.maybeBooked`. "Confirm checked (n)" is disabled while n is 0 or while `adapter.blocks?.(...)` answers a reason (shown beside it). On an `ask` in a press result, `PendingReview` reads the view again, carries the ticks over, calls `adapter.askAccept(ask)`, and with an accept presses that run again (`pressBodies(..., accept)`) with the carried-over ticks; with null it stops and keeps the ticks (plan call P4). The confirm step lists per group what it books, deletes, replaces, applies, settles (filled and not filled), clears, the "books it twice" warnings and a keep box for each ticked left row that is `edited`, has an image and is not kept (D23); Escape is Back.

- [ ] **Step 1: Write the failing tests.**
  `PendingReview.test.tsx` (stub adapter recording `press` bodies): `one section per group under a head per run`; `opens with New and Updates ticked and says so under the toolbar`; `the footer shows each group's summary, Book n · delete m, and Confirm checked (n), disabled at 0`; `the footer says how many already-booked rows are cleared, unticked rows stay and lines book twice`; `Confirm checked opens the step; Confirm posts one body per run in run order`; `a refused day keeps its ticks and shows its reason on the failing line and held on the others`; `a stale day is read again and reopens with New and Updates`; `a 409 of one run is shown on its head and the next run is still pressed` (Review Focus 5); `a 500 says Some of it may have been booked.`; `an ask reads the view again, asks the adapter and presses that run again with accept naming the asking day; null keeps the ticks and sends nothing`; `the result lists each day done, refused, stale or not run with its counts`; `every button is disabled while the view is read again`.
  `ConfirmCheckedDialog.test.tsx`: `lists per group what it books, deletes, replaces, applies, settles and clears`; `lists the books-it-twice lines in amber`; `offers Keep the screenshot for review only for ticked edited rows with a stored, unkept image`; `Escape is Back`; `busy disables Confirm while the request runs`.
- [ ] **Step 2: Run them to see them fail** — `bun test apps/web/src/components/pending/PendingReview.test.tsx apps/web/src/components/pending/ConfirmCheckedDialog.test.tsx`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** all of `apps/web/src/components/pending/`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: pending review shell, footer, confirm step and result`.

---

## Wave 1 gate

- [ ] `bun test` · `bun run typecheck` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` · `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — all PASS.
- [ ] Whole-wave review (Opus): the wire types of C3 match C2's server types field for field; the owner's example test reads exactly as spec D11.
