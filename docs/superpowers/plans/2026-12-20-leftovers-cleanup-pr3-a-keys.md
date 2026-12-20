# Leftovers cleanup, PR 3 lane A: typed Telegram keys — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build K (#266.1). `t` takes only a catalog key (`MsgKey`), so a renamed or removed key, a key built from a template and a table that maps to a removed key fail `bun run typecheck`. A code that arrives as data goes through the one guard `isMsgKey` and keeps today's fallback. The dead key `sell-capped` goes.

**Architecture:** The fourteen area catalogs and `CATALOG` are declared `satisfies Record<string, MsgEntry>`, so their keys stay literal, and `MsgKey = keyof typeof CATALOG`. The order of the work keeps every commit green:
1. the guard and the two data-borne codes;
2. the literal catalogs, with the whole Telegram package typed;
3. the server's keys;
4. the scripts' keys;
5. last, `t(code: MsgKey, …)`, which by then changes no other file.

No cast is added. Narrowing comes from type annotations, `satisfies`, a generic argument on `test.each`, a `switch`, `Array.prototype.find` and the one guard.

**Tech Stack:** Bun + TypeScript (`tsc -b`, `strict`, no `noUncheckedIndexedAccess`), grammY Telegram package, bun:test.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (section "PR 3", item K; calls L-h and L-m; the test line "K: `bun run typecheck`, plus a unit test of `isMsgKey` and the fallback"), with the #266 rows of `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Parent plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3.md` (lane A).

**Branch and worktree:** `chore/leftovers-pr3-a`, in its own worktree from `chore/leftovers-pr3` (`/Users/nazgul33/.local/share/opencode/worktree/c34a7d/chore/`); the controller merges it back.

## Pre-flight

The spec was written against an older `main`. This is what `b4857f78` holds:

| Item | Spec says | Code today | Plan does |
| --- | --- | --- | --- |
| `CONFIRM_ERROR_KEYS` (`apps/server/src/wire/capture-confirm.ts`) | a `Record<string, MsgKey>` table | After PR 1: a `Record<string, string>` of 12 entries, every value a catalog key. The lookup carries a `!`. | Task 3: type the table and drop the `!`. |
| `'reason-' + order.cancelReason` (`apps/server/src/http/routes/order-cancel.ts`) | typed as the union or mapped through a table | `cancelOrder` (`apps/server/src/domain/order-ops.ts`) checks the reason with a cast (`CANCEL_REASONS as readonly string[]`) and returns `cancelReason: string`. | Task 3: `cancelOrder` returns `cancelReason: CancelReason`, found with `CANCEL_REASONS.find`. The route builds `` `reason-${…}` ``. No table is needed, and the old cast goes. |
| `STRATEGY_LABEL_KEYS` | a table | It lives in `apps/server/src/wire/strategy-labels.ts` as `Record<CaptureStrategy, string>`. Its readers: `capture.ts`, `capture-queue-read.ts`, `capture-queue-parts.ts`. | Task 3: `Record<CaptureStrategy, MsgKey>`. The three readers need no edit. |
| The `t(key` style sites | typed | A plain-`string` key parameter in `apps/server/src/wire/price-bars-notice.ts` (`line`), `scripts/e2e-split-calendar-kit.ts` (`line`) and `apps/server/test/split-notice-amend.test.ts` (`head`). Every other `t(key…)` site is a literal or a typed ternary already. | Tasks 3 and 4: `key: MsgKey`. |
| `n.code` in `packages/telegram/src/digest.ts` and `word()` in `packages/telegram/src/ib-words.ts` | the guard `isMsgKey`, keeping today's fallback | As the spec says. `word` tests the key by truthiness (`CATALOG[…] ?`). | Task 1. |
| `sell-capped` | dead; remove it; the web's `digest.sell-capped` stays | The key line and the area comment in `packages/telegram/src/i18n-digest.ts`. Nothing produces it. `packages/telegram/test/digest.test.ts` uses it in the "legacy stored plans" pairing test. The web keeps `digest.sell-capped` (`docs/agentic_dev/strategies/mr/sim.md`, "Removed or legacy"). | Task 1: remove it, en and ko. The pairing test moves to `shares-zero`. A new fallback test uses `sell-capped` as an unknown code. |
| Callers the spec did not name | — | `apps/server/src/wire/booking-notifier.ts` builds `` `leg-${order.kind}` `` with `OrderRow.kind: string`. `packages/telegram/src/ib-take-profit.ts` builds `` `${key}-high` ``, whose type includes the missing `ib-take-profit-misfit-high`. Two `const`s widen to `string`: `how` in `packages/telegram/src/ib-assumed.ts` and `key` in `packages/telegram/src/ib-skipped.ts` (the issue's `renderIbSkipped` example). Five scripts, two server tests and thirteen Telegram tests also need typing. | Tasks 2, 3 and 4. |
| A missing key (call L-h) | added in English; Korean to #295 | None found. Every key that a typed caller can build exists. `ib-take-profit-misfit-high` cannot be built: a misfit day is always seen in a candle (`IbTakeProfitSeenBy`). `leg-buy_loc` cannot be reached: only sell legs are cancelled or orphaned (`retireLegs` takes `SELL_SIDE_KINDS`). | No key is added and no Korean string changes. |

## Measurement and the choice (call L-m)

The change was tried in a scratch copy of the worktree (outside git), and `bun run typecheck` was run on it. The change: `satisfies` on the 15 catalogs and `t(code: MsgKey, …)`.

The first run gave **53 errors in 32 files**:

| Where | Errors | Files |
| --- | --- | --- |
| `packages/telegram/src` | 7 (6 sites) | 5 |
| `packages/telegram/test` | 26 | 13 |
| `apps/server/src` | 10 | 7 |
| `apps/server/test` | 2 | 2 |
| `scripts` | 8, plus 1 more after the first fix | 5 |
| `apps/web` | 0 | 0 |

Every error was then fixed in the scratch copy, as this plan writes it. Results:
- `bun run typecheck` passed, and `bun test` gave 11,526 pass and 0 fail.
- **No cast was needed.** The one runtime guard serves `digest.ts` and `ib-words.ts`.
- The fixes took under an hour.

**Choice: typed keys.** The source-scan fallback is not needed.

## Global Constraints

The index plan's, plus:
- **Files this lane owns:** every file in the Task 6 list, and only those. Commands run from the lane's worktree root.
- **What counts as a cast (none may be added):**
  - `x as T` (`as const` included), `as unknown as T` and `<T>x`;
  - a `!` after a catalog lookup or a key table lookup.

  These are allowed:
  - type annotations (`const how: MsgKey = …`);
  - `satisfies`;
  - generic arguments (`test.each<[MsgKey, …]>`);
  - narrowing by `switch`, by `===` and by `Array.prototype.find`;
  - the guard `isMsgKey`, which the test helper `catalogEntry` also uses;
  - one `// @ts-expect-error` in the type test of Task 5.

  An `as const` or a `!` that is already there stays, even on a line this lane edits for another reason (`status: 'cancelled' as const` in `cancelOrder`). The exception is a `!` after a catalog or key-table lookup on an edited line: it goes.
- **The fallbacks stay exactly as today:**
  - a notice code the catalog lacks reads as the code itself;
  - `word` gives the bare value;
  - `t` still answers an unknown code with itself at run time;
  - the leg word of a stored kind with no catalog word reads `leg-<kind>`.
- **Korean:** no Korean string is added or changed. One Korean line is removed with its key (`sell-capped`: `매도 상한 (가격 {price})`).
- **Doc sizes:** `docs/agentic_dev/shared/web-shell.md` is at 19,564 bytes and grows by about 1,300. `docs/agentic_dev/strategies/mr/telegram.md` is at 14,574 and grows by about 500. `docs/agentic_dev/strategies/mr/engine-morning.md` is at 8,572 and grows by about 20. All stay under 25,600.

## Review Focus

1. **A code that arrives as data and is no catalog key reads as today's fallback.** A stored plan's notice reads as the code itself, on a skip line and on its own line, in en and ko. `word` gives the bare value. Nothing crashes and no line is blank (Task 1, the digest and `word` tests).
2. **`isMsgKey` answers only for an own key of `CATALOG`.** It is false for `toString`, `constructor`, `''` and the removed `sell-capped` (Task 1).
3. **A removed key no longer compiles, and `t` still answers it with itself at run time** (Task 5, the `@ts-expect-error` test).
4. **Every cancel reason still words its notice, and an invalid reason still answers 400** (Task 3, the four-reasons test; the existing `invalid-reason` tests stay unedited).
5. **The take-profit lines and the booking leg words do not change.** The take-profit tests stay unedited (Task 2). A stored kind with no leg word reads `leg-<kind>` as before (Task 3).

## Needs from other lanes

- **Lane C:**
  - Task 4 narrows `OrderWire` in `scripts/e2e-ib-assumed-kit.ts`: `kind` becomes `IbOrderKind`, `type` becomes `IbOrderType`, `remarks` becomes `IbRemark[]`. `scripts/e2e-ib-capture-kit.ts` (lane C's) imports `OrderWire`. It compiles unchanged today.
  - Lane C's new code that builds an `OrderWire` from a plain `string` needs the union.
  - Lane C leaves the five scripts of Task 4 alone; none of them is on its list.
  - `apps/server/test/wire-ib-capture-message.test.ts` (Task 3) imports `IbPendingLabel` from `apps/server/src/domain/ib/pending-labels.ts`. If lane C moves that type, the controller fixes the import at the merge.
- **Lanes B and C:** after the merge, a new `t(…)` call with a plain-`string` key fails `bun run typecheck`. The fix is a typed key (as in this plan), never a cast.
- **Lane D:** leaves every test file in the Task 6 list alone.

---

### Task 1: The guard for codes that arrive as data, and `sell-capped` goes

**Files:**
- Modify:
  - `packages/telegram/src/i18n.ts` (`MsgKey`, `isMsgKey`)
  - `packages/telegram/src/digest.ts` (`noticeText`, `renderDigest`)
  - `packages/telegram/src/ib-words.ts` (`word`)
  - `packages/telegram/src/i18n-digest.ts` (`sell-capped`, the area comment)
- Test: `packages/telegram/test/i18n.test.ts`, `packages/telegram/test/digest.test.ts`, `packages/telegram/test/ib-words.test.ts`
- Docs: `docs/agentic_dev/shared/web-shell.md` ("The Telegram catalog and the digest language"), `docs/agentic_dev/strategies/mr/telegram.md` ("Removed or legacy")

**Interfaces:**
- Produces in `packages/telegram/src/i18n.ts`:
  - `export type MsgKey = keyof typeof CATALOG`. It is `string` until Task 2.
  - `export const isMsgKey = (code: string): code is MsgKey => Object.hasOwn(CATALOG, code)`.
- Produces in `packages/telegram/src/digest.ts`: `noticeText(n: Notice, lang: Lang): string`, which is not exported. `Notice` comes from `@st/core`. It answers `t(n.code, lang, n.params)` when `isMsgKey(n.code)`, else `n.code`.
- Changes `word(prefix, value, lang, params?)`: the same signature and the same answers. It builds `code = `${prefix}-${value}`` once and returns `isMsgKey(code) ? t(code, lang, params) : value`. It no longer imports `CATALOG`.

- [ ] **Step 1: Write the failing tests.**

  In `packages/telegram/test/i18n.test.ts`, import `isMsgKey`, then add:
```ts
  test('isMsgKey answers true only for an own key of the catalog', () => {
    expect(isMsgKey('header')).toBe(true)
    expect(isMsgKey('reason-split')).toBe(true)
    expect(isMsgKey('sell-capped')).toBe(false)
    expect(isMsgKey('no-such-key')).toBe(false)
    expect(isMsgKey('toString')).toBe(false)
    expect(isMsgKey('constructor')).toBe(false)
    expect(isMsgKey('')).toBe(false)
  })
```

  In `packages/telegram/test/ib-words.test.ts`, import `word` from `../src/ib-words` and `t` from `../src/i18n`, then add a `describe('word', …)` with:
```ts
  test('a value with a catalog word reads as that word, any other value as itself', () => {
    expect(word('ib-kind', 'main', 'en')).toBe('main row')
    expect(word('ib-kind', 'main', 'ko')).toBe(t('ib-kind-main', 'ko'))
    expect(word('ib-kind', 'mystery', 'en')).toBe('mystery')
    expect(word('ib-day', 'mystery', 'ko')).toBe('mystery')
    expect(word('ib-kind', '', 'en')).toBe('')
  })
```

  In `packages/telegram/test/digest.test.ts`, change the test "skip reason pairs with string bucket param (legacy stored plans)":
  - its two notices become `{ code: 'shares-zero', params: { bucket: '1', price: '164.50' } }` and `{ code: 'shares-zero', params: { bucket: '2', price: '150.70' } }`;
  - its three expectations become `toContain('SKIP  sell_loc  bucket 2  shares zero')`, `toContain('SKIP  sell_loc  bucket 3  shares zero')` and `out.split('\n').filter((l) => l.includes('shares zero'))` `toHaveLength(2)`.

  Below it, add:
```ts
  test('a notice code the catalog lacks reads as itself, on a skip line and on its own', () => {
    const plan: DayPlan = {
      orders: [],
      skips: [{ kind: 'sell_loc', bucketIndex: 1, limitPrice: 0n, shares: 700 }],
      notices: [{ code: 'sell-capped', params: { bucket: '1', price: 164.5 } }, { code: 'no-such-notice' }],
    }
    const en = renderDigest(run, plan, ctx, 'en').join('\n').split('\n')
    expect(en).toContain('SKIP  sell_loc  bucket 2  sell-capped')
    expect(en).toContain('no-such-notice')
    const ko = renderDigest(run, plan, ctx, 'ko').join('\n').split('\n')
    expect(ko).toContain('건너뜀  sell_loc  bucket 2  sell-capped')
    expect(ko).toContain('no-such-notice')
  })
```
- [ ] **Step 2: Run** `bun test packages/telegram/test/i18n.test.ts packages/telegram/test/digest.test.ts packages/telegram/test/ib-words.test.ts`.

  Expected: FAIL. `isMsgKey` is not exported, and the new digest test reads `sell capped (price 164.5)`. The `word` test passes already: it pins today's behaviour before the refactor.
- [ ] **Step 3: Implement.**
  - In `packages/telegram/src/i18n.ts`, add `MsgKey` and `isMsgKey` after `CATALOG`, with the doc comment `/** Whether a code that arrives as data (a stored plan's notice code, a word built from an engine value) is a catalog key. */`.
  - In `packages/telegram/src/digest.ts`, add `noticeText` above `buyLine`. Its comment: `// A notice's code arrives as data (core's Notice.code is a string): a code the catalog lacks reads as itself.` Then replace the two `t(n.code, lang, n.params)` calls with `noticeText(n, lang)`.
  - In `packages/telegram/src/ib-words.ts`, rewrite `word` as the Interfaces block says.
  - In `packages/telegram/src/i18n-digest.ts`, delete the `'sell-capped'` line, and delete `sell-capped (params.price), ` from the comment on line 4.
- [ ] **Step 4: Run** `bun test packages/telegram/test` → PASS. `bun run typecheck` → exit 0.
- [ ] **Step 5: Docs.**
  - In `docs/agentic_dev/shared/web-shell.md`, "The Telegram catalog and the digest language", add after "an unknown code is sent as itself.":
    ```markdown
    A code that arrives as data goes through the one guard `isMsgKey` (an own key of `CATALOG`, never an inherited name such as `toString`): a plan's notice code in the digest (`noticeText`) reads as the code itself when the catalog lacks it, and a word built from an engine value (`word`) reads as the bare value.
    ```
  - Its `- Code:` line becomes: `` `packages/telegram/src/i18n.ts` (`CATALOG`, `MsgKey`, `isMsgKey`, `t`, `LangSource`, `langOf`), `packages/telegram/src/digest.ts` (`noticeText`), `packages/telegram/src/ib-words.ts` (`word`), `apps/server/src/main.ts` (`main`) ``.
  - Its `- Tests:` line gains `` `packages/telegram/test/digest.test.ts` `` and `` `packages/telegram/test/ib-words.test.ts` ``.
  - In `docs/agentic_dev/strategies/mr/telegram.md`, "Removed or legacy", add:
    ```markdown
    - `sell-capped` ("sell capped (price {price})"): no plan makes it, and the Telegram catalog no longer has it; a notice code the catalog lacks reads as itself ([the Telegram catalog](../../shared/web-shell.md#the-telegram-catalog-and-the-digest-language)). The web keeps `digest.sell-capped` for stored simulations ([sim.md](sim.md#removed-or-legacy)).
    ```
  - Run `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit.**
```bash
git add packages/telegram/src/i18n.ts packages/telegram/src/digest.ts packages/telegram/src/ib-words.ts packages/telegram/src/i18n-digest.ts packages/telegram/test/i18n.test.ts packages/telegram/test/digest.test.ts packages/telegram/test/ib-words.test.ts docs/agentic_dev/shared/web-shell.md docs/agentic_dev/strategies/mr/telegram.md
git commit -m "refactor: one isMsgKey guard for Telegram codes that arrive as data; drop the dead sell-capped key"
```

### Task 2: Literal catalogs, and the Telegram package typed

**Files:**
- Create: `packages/telegram/test/catalog-entry.ts`
- Modify:
  - `packages/telegram/src/i18n.ts` (`CATALOG`)
  - the fourteen area catalogs: `packages/telegram/src/i18n-capture.ts`, `i18n-closes.ts`, `i18n-digest.ts`, `i18n-ib.ts`, `i18n-ib-assumed.ts`, `i18n-ib-capture.ts`, `i18n-ib-take-profit.ts`, `i18n-mr.ts`, `i18n-price-bars.ts`, `i18n-split-calendar.ts`, `i18n-split-holds.ts`, `i18n-split-recorded.ts`, `i18n-splits.ts`, `i18n-vr.ts` (all in `packages/telegram/src/`)
  - `packages/telegram/src/ib-assumed.ts` (`assumedDayBlocks`), `packages/telegram/src/ib-skipped.ts` (`skippedHead`), `packages/telegram/src/ib-take-profit.ts` (`renderIbTakeProfit`, `inCandle`)
- Test, in `packages/telegram/test/`:
  - `digest.test.ts`, `i18n-closes.test.ts`, `i18n-price-bars.test.ts`, `i18n-split-calendar.test.ts`, `i18n-split-holds.test.ts`
  - `ib-assumed-candles.test.ts`, `ib-buttons.test.ts`, `ib-settled.test.ts`, `ib-take-profit.test.ts`, `ib-words.test.ts`
  - `ib.test.ts`, `share-counts.test.ts`, `split-holds.test.ts`

**Interfaces:**
- Consumes: `MsgKey` and `isMsgKey` (Task 1).
- Produces:
  - `MsgKey` is now the union of the catalog's literal keys. Each area catalog's type keeps its literal keys: `keyof typeof PRICE_BARS_CATALOG` is that area's union.
  - `t` still takes `code: string`, and looks its code up through `isMsgKey` (Step 1). Task 5 narrows the parameter and drops that guard.
  - In `packages/telegram/test/catalog-entry.ts`:
    - `catalogEntry(code: string): MsgEntry | undefined` answers `isMsgKey(code) ? CATALOG[code] : undefined`;
    - `catalogKeys(area: Readonly<Record<string, MsgEntry>>): MsgKey[]` answers `Object.keys(area).filter(isMsgKey)`.

    Each has a one-line doc comment.

- [ ] **Step 1: Make the catalogs literal.**
  - In each area catalog, `export const X_CATALOG: Record<string, MsgEntry> = {` becomes `export const X_CATALOG = {`, and its closing `}` becomes `} satisfies Record<string, MsgEntry>`.
  - The same goes for `CATALOG` in `packages/telegram/src/i18n.ts`.
  - `t` still takes `code: string`, so its lookup can no longer index the literal `CATALOG`. Until Task 5, its first line becomes `const entry = isMsgKey(code) ? CATALOG[code] : undefined`, which gives the same answers.
- [ ] **Step 2: Run** `bun run typecheck`.

  Expected: FAIL with TS7053 or TS2551 (a computed or removed key indexes a literal catalog), only in these places:
  - `i18n-closes.test.ts`, `i18n-price-bars.test.ts` (2), `i18n-split-calendar.test.ts`;
  - `i18n-split-holds.test.ts` (2), `ib-assumed-candles.test.ts` (3), `ib-take-profit.test.ts`;
  - `ib-words.test.ts` (2), `ib.test.ts` (3), `share-counts.test.ts`, `split-holds.test.ts` (2).
- [ ] **Step 3: Create** `packages/telegram/test/catalog-entry.ts` as the Interfaces block gives it.
- [ ] **Step 4: Rewrite the tests without casts.**

  Each edit changes only the read path or a type. No expected value and no matcher changes.
  - **The `Object.entries(AREA)` loops** in `i18n-closes`, `i18n-price-bars`, `i18n-split-calendar`, `i18n-split-holds` and `ib-take-profit`: `expect(CATALOG[key]).toBe(entry)` becomes `expect(catalogEntry(key)).toBe(entry)`. The identity check holds, because `CATALOG` spreads the same entry objects.
  - **The removed-key checks:**
    - in `i18n-split-holds.test.ts`, `expect(CATALOG['split-recorded-other']).toBeUndefined()` becomes `expect(catalogEntry('split-recorded-other')).toBeUndefined()`;
    - in `ib-assumed-candles.test.ts`, the same change for `'ib-assumed-uncertain-nohigh'`.
  - **The literal key lists:**
    - In `ib-assumed-candles.test.ts` (the session-words loop) and `split-holds.test.ts` ("the reply keys exist in both languages"), the array gets `satisfies MsgKey[]`.
    - In `i18n-split-calendar.test.ts`, the `decision-*` loop gets `satisfies MsgKey[]`.
    - In `i18n-price-bars.test.ts`, the six `bars-*` keys get `satisfies (keyof typeof PRICE_BARS_CATALOG)[]`, and `PRICE_BARS_CATALOG[key]!.en` on that line loses its `!`.
    - In `share-counts.test.ts`, it becomes `const KEYS: MsgKey[] = [`.
  - **The area's own keys passed to `t`:** in `i18n-split-calendar.test.ts`, `for (const key of Object.keys(SPLIT_CALENDAR_CATALOG))` becomes `for (const key of catalogKeys(SPLIT_CALENDAR_CATALOG))`.
  - **`ib-words.test.ts`:** the two `CATALOG[`${prefix}-${value}`]?.en/ko` reads become `catalogEntry(`${prefix}-${value}`)?.en/ko`.
  - **`ib.test.ts`** ("every remark and every warning is worded"):
    - it becomes `const remarks: IbRemark[] = […]` and `const warnings: IbWarning[] = […]` (types from `@st/strategies/infinite-buying`);
    - the reads stay on `CATALOG` (`CATALOG[`ib-warn-${w}`]`, `CATALOG[`ib-remark-${r}`]`);
    - `CATALOG[`ib-warn-${w}`]!.en` loses its `!`.
  - **`test.each` tables passed to `t`:** in `ib-buttons.test.ts` (the split-button texts) and `ib-settled.test.ts`, `test.each([` becomes `test.each<[MsgKey, Record<string, string | number>, string, string]>([`.
  - **`digest.test.ts`** ("sell-attributed names the chosen leg…"):
    - the `leg` helper's `kind: string` becomes `kind: 'sell_loc' | 'stop_sell'`;
    - add `type WhyRule = 'order-price' | 'ordered-shares' | 'shares' | 'price' | 'older'`;
    - `why` takes `key: WhyRule`;
    - its loop array gets `satisfies WhyRule[]`.
  - **Imports:**
    - drop `CATALOG` where it is no longer read;
    - add `type MsgKey` from `../src/i18n` where it is used;
    - import `catalogEntry` and `catalogKeys` from `./catalog-entry` where they are used.
- [ ] **Step 5: Type the three renderer keys.**
  - `packages/telegram/src/ib-assumed.ts` (`assumedDayBlocks`): `const how: MsgKey = …`.
  - `packages/telegram/src/ib-skipped.ts` (`skippedHead`): `const key: MsgKey = …`.

    Both import `type MsgKey` from `./i18n`. Every combination they build exists.
  - `packages/telegram/src/ib-take-profit.ts` (`renderIbTakeProfit`):
    - delete the `as const` key;
    - narrow on `v.kind` first, so a misfit (always seen in a candle) never builds a `-high` key;
    - the body becomes:
```ts
  if (v.kind === 'misfit') return t('ib-take-profit-misfit', lang, { ...base, ...inCandle(v.seen, lang) })
  if (v.seen.by === 'day-high') return t(`ib-take-profit-${v.kind}-high`, lang, { ...base, high: px(v.seen.high) })
  return t(`ib-take-profit-${v.kind}`, lang, { ...base, ...inCandle(v.seen, lang) })
```
    - add a module-level `inCandle(seen: Extract<IbTakeProfitSeen, { by: 'candle' }>, lang: Lang)` returning `{ time: candleTime(seen.at), session: t(`ib-session-${seen.session}`, lang) }`.
- [ ] **Step 6: Run** `bun run typecheck` → exit 0. `bun test packages/telegram/test` → 0 fail. `packages/telegram/test/ib-take-profit.test.ts` and `packages/telegram/test/ib-take-profit-withdrawn.test.ts` pass unedited, apart from Step 4's one read-path line.
- [ ] **Step 7: Commit.**
```bash
git add packages/telegram/src/i18n.ts packages/telegram/src/i18n-capture.ts packages/telegram/src/i18n-closes.ts packages/telegram/src/i18n-digest.ts packages/telegram/src/i18n-ib.ts packages/telegram/src/i18n-ib-assumed.ts packages/telegram/src/i18n-ib-capture.ts packages/telegram/src/i18n-ib-take-profit.ts packages/telegram/src/i18n-mr.ts packages/telegram/src/i18n-price-bars.ts packages/telegram/src/i18n-split-calendar.ts packages/telegram/src/i18n-split-holds.ts packages/telegram/src/i18n-split-recorded.ts packages/telegram/src/i18n-splits.ts packages/telegram/src/i18n-vr.ts packages/telegram/src/ib-assumed.ts packages/telegram/src/ib-skipped.ts packages/telegram/src/ib-take-profit.ts packages/telegram/test/catalog-entry.ts packages/telegram/test/digest.test.ts packages/telegram/test/i18n-closes.test.ts packages/telegram/test/i18n-price-bars.test.ts packages/telegram/test/i18n-split-calendar.test.ts packages/telegram/test/i18n-split-holds.test.ts packages/telegram/test/ib-assumed-candles.test.ts packages/telegram/test/ib-buttons.test.ts packages/telegram/test/ib-settled.test.ts packages/telegram/test/ib-take-profit.test.ts packages/telegram/test/ib-words.test.ts packages/telegram/test/ib.test.ts packages/telegram/test/share-counts.test.ts packages/telegram/test/split-holds.test.ts
git commit -m "refactor: the Telegram catalogs keep literal keys, and the package's keys are typed"
```

### Task 3: The server's keys typed

**Files:**
- Modify:
  - `apps/server/src/wire/strategy-labels.ts` (`STRATEGY_LABEL_KEYS`)
  - `apps/server/src/wire/capture-confirm.ts` (`CONFIRM_ERROR_KEYS`, `confirmErrorText`)
  - `apps/server/src/wire/price-bars-notice.ts` (`notifyPriceBars`, its `line`)
  - `apps/server/src/domain/order-ops.ts` (`CancelReason`, `cancelOrder`)
  - `apps/server/src/http/routes/order-cancel.ts` (`orderCancelRouter`)
  - `apps/server/src/wire/booking-notifier.ts` (`legWord`, `makeBookingNotifier`)
- Test:
  - `apps/server/test/http-orders.test.ts`
  - `apps/server/test/booking-notifier.test.ts`
  - `apps/server/test/split-notice-amend.test.ts`
  - `apps/server/test/wire-ib-capture-message.test.ts`
- Docs: `docs/agentic_dev/strategies/mr/engine-morning.md` ("Cancelling an order", its `Code:` line), `docs/agentic_dev/strategies/mr/telegram.md` ("Order and booking notices")

**Interfaces:**
- Consumes: the literal `MsgKey` (Task 2).
- Produces in `apps/server/src/domain/order-ops.ts`:
  - `export type CancelReason = (typeof CANCEL_REASONS)[number]`;
  - `cancelOrder(runId: number, orderId: number, reason: string, deps: BookingDeps): Promise<OrderRecord & { cancelReason: CancelReason }>`.

  It finds the reason with `const valid = CANCEL_REASONS.find((r) => r === reason)`. When `valid === undefined` it throws `invalid-reason`, as today, and it stores and returns `valid`. The `CANCEL_REASONS as readonly string[]` cast goes.
- Produces in `apps/server/src/wire/booking-notifier.ts`: `legWord(kind: string, lang: Lang): string`, which is not exported. It uses a `switch`: `case 'sell_loc': case 'stop_sell': case 'market_sell': return t(`leg-${kind}`, lang)`, and `default: return `leg-${kind}``. Its comment: `// A stored order's kind is a plain string: a sell kind reads as its leg word, any other as its raw key, as before.`

- [ ] **Step 1: Write the tests that pin the words.**

  Both pass today: they pin behaviour before the refactor.

  In `apps/server/test/http-orders.test.ts`, inside `describe('http trigger')` after the happy-path cancel test:
```ts
  test('cancel order: each of the four reasons words its notice', async () => {
    const words = { 'broker-filled': 'filled elsewhere at broker', 'strategy-change': 'strategy change', 'stale-price': 'price no longer valid', other: 'other' }
    const { f, app, auth, runId } = await setup()
    for (const reason of CANCEL_REASONS) {
      await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-10', kind: 'sell_loc', bucketIdx: 2, limitPrice: 3500000n, shares: 1, status: 'open' }])
      const id = f.orders[f.orders.length - 1].id
      const res = await app.request(`/api/runs/${runId}/orders/${id}/cancel`, { method: 'POST', headers: auth, body: JSON.stringify({ reason }) })
      expect(res.status).toBe(200)
      expect(f.notifications.filter((n) => n.runId === runId).at(-1)?.text).toBe(`🚫 Cancelled: sell_loc bucket 3 — ${words[reason]} (350.00)`)
    }
  })
```

  In `apps/server/test/booking-notifier.test.ts`, inside `describe('booking notifier: siblingCancelled')`:
```ts
  test('a stored kind with no leg word reads as its raw key, as before', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind: 'buy_loc', bucketIdx: 1, limitPrice: parseUsd('10.00') }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 2 leg-buy_loc ($10.00) ${TAIL}` }])
  })
```
- [ ] **Step 2: Run** `bun test apps/server/test/http-orders.test.ts apps/server/test/booking-notifier.test.ts` → PASS.
- [ ] **Step 3: Type the keys.**
  - `STRATEGY_LABEL_KEYS: Record<CaptureStrategy, MsgKey>`.
  - `CONFIRM_ERROR_KEYS: Record<string, MsgKey>`. In `confirmErrorText`, `t(CONFIRM_ERROR_KEYS[code]!, lang)` becomes `t(CONFIRM_ERROR_KEYS[code], lang)` (the `Object.hasOwn` check stays).
  - In `price-bars-notice.ts`: `const line = (key: MsgKey, tickers: string[]) => …`.
  - `CancelReason` and `cancelOrder`, as the Interfaces block says. In `order-cancel.ts`, `tgT('reason-' + order.cancelReason, lang)` becomes `tgT(`reason-${order.cancelReason}`, lang)`.
  - In `booking-notifier.ts`, add `legWord` above `type Notice`. In `siblingCancelled` and `buyRemoved`, `t(`leg-${order.kind}`, lang)` becomes `legWord(order.kind, lang)`. `legText` keeps its typed `` t(`leg-${leg.kind}`, …) ``.
  - In `split-notice-amend.test.ts`: `const head = (key: MsgKey) => …`.
  - In `wire-ib-capture-message.test.ts`: the label array becomes `(['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked'] satisfies IbPendingLabel[])`.
  - Every file that names `MsgKey` imports it with `import type { MsgKey } from '@st/telegram/i18n'`, or adds `type MsgKey` to its existing import from there.
- [ ] **Step 4: Run** `bun run typecheck` → exit 0.

  Then run `bun test apps/server/test` → 0 fail (the DB-gated files skip).
- [ ] **Step 5: Docs.**
  - `docs/agentic_dev/strategies/mr/engine-morning.md`, "Cancelling an order": the `order-ops.ts` symbols in the `- Code:` line gain `CancelReason`.
  - `docs/agentic_dev/strategies/mr/telegram.md`, "Order and booking notices":
    - the sentence "A leg is `leg-sell_loc` "target", `leg-stop_sell` "stop" or `leg-market_sell` "market sell"." gains: `; a stored order of any other kind would read its raw key (`leg-<kind>`), which no booking notice meets: only sell legs are cancelled or lose their buy.`;
    - its `- Code:` line becomes `` `apps/server/src/wire/booking-notifier.ts` (`makeBookingNotifier`, `legWord`), `apps/server/src/http/routes/runs-books.ts` (`runsBooksRouter`) ``.
  - `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/wire/strategy-labels.ts apps/server/src/wire/capture-confirm.ts apps/server/src/wire/price-bars-notice.ts apps/server/src/domain/order-ops.ts apps/server/src/http/routes/order-cancel.ts apps/server/src/wire/booking-notifier.ts apps/server/test/http-orders.test.ts apps/server/test/booking-notifier.test.ts apps/server/test/split-notice-amend.test.ts apps/server/test/wire-ib-capture-message.test.ts docs/agentic_dev/strategies/mr/engine-morning.md docs/agentic_dev/strategies/mr/telegram.md
git commit -m "refactor: the server's Telegram keys are typed: label and error tables, cancel reasons, leg words"
```

### Task 4: The scripts' keys typed

**Files:**
- Modify:
  - `scripts/e2e-ib-assumed-kit.ts` (`OrderWire`, `kindWord`, `sideWord`, `typeWord`)
  - `scripts/e2e-ib-assumed-end.ts` (`fillWord`)
  - `scripts/e2e-ib-fills-msg.ts` (`wire`, `MessageSpec.how`)
  - `scripts/e2e-ib-kit.ts` (`row`)
  - `scripts/e2e-split-calendar-kit.ts` (`daily`, its `line`)

**Interfaces:**
- Consumes: the literal `MsgKey` (Task 2). From `packages/strategies/src/infinite-buying`: `IbOrderKind`, `IbOrderType` and `IbRemark`.
- Produces: `OrderWire` is `{ side: 'buy' | 'sell'; type: IbOrderType; kind: IbOrderKind; price: string | null; shares: number; remarks: IbRemark[] }`. The values come from JSON (`any`), so its readers compile unchanged.

- [ ] **Step 1: Type the keys.**
  - `scripts/e2e-ib-assumed-kit.ts`:
    - `OrderWire` as the Interfaces block gives it;
    - `kindWord = (kind: IbOrderKind)`, `sideWord = (side: 'buy' | 'sell')`, `typeWord = (type: IbOrderType)`.
  - `scripts/e2e-ib-assumed-end.ts`: `fillWord`'s `kind: IbOrderKind` (with `import type { IbOrderKind } from '../packages/strategies/src/infinite-buying'`).
  - `scripts/e2e-ib-fills-msg.ts`: `wire`'s `kind: IbOrderKind`, and `how?: MsgKey`.
  - `scripts/e2e-ib-kit.ts`: `row`'s `kind: IbOrderKind`.
  - `scripts/e2e-split-calendar-kit.ts`: `const line = (key: MsgKey, tickers: string[] | undefined)`.
  - `MsgKey` is imported as `type MsgKey` from `../packages/telegram/src/i18n`.
- [ ] **Step 2: Run** `bun run typecheck` → exit 0. `bun test scripts` → 0 fail (its unit tests and the docs checker).
- [ ] **Step 3: Commit.**
```bash
git add scripts/e2e-ib-assumed-kit.ts scripts/e2e-ib-assumed-end.ts scripts/e2e-ib-fills-msg.ts scripts/e2e-ib-kit.ts scripts/e2e-split-calendar-kit.ts
git commit -m "refactor: the e2e kits build Telegram keys from typed order kinds, types and remarks"
```

### Task 5: `t` takes only a catalog key

**Files:**
- Modify: `packages/telegram/src/i18n.ts` (`t`)
- Test: `packages/telegram/test/i18n.test.ts`
- Docs: `docs/agentic_dev/shared/web-shell.md` ("The Telegram catalog and the digest language")

**Interfaces:**
- Consumes: Tasks 1 to 4.
- Produces: `t(code: MsgKey, lang: Lang, params?: Record<string, string | number>): string`, with its pre-lane body (`const entry = CATALOG[code]`). The run-time fallback (`entry ? entry[lang] : code`) stays.

- [ ] **Step 1: Write the failing type test.** In `packages/telegram/test/i18n.test.ts` (import `t`):
```ts
  test('t takes only catalog keys, and still answers an unknown code with itself at run time', () => {
    // @ts-expect-error 'sell-capped' is not a catalog key any more
    expect(t('sell-capped', 'en')).toBe('sell-capped')
  })
```
- [ ] **Step 2: Run** `bun run typecheck`. Expected: FAIL, one error, `TS2578: Unused '@ts-expect-error' directive` in `packages/telegram/test/i18n.test.ts`.
- [ ] **Step 3: Implement** `t(code: MsgKey, …)` in `packages/telegram/src/i18n.ts`. Its first line goes back to `const entry = CATALOG[code]`: Task 2's `isMsgKey` there is no longer needed, and the guard stays only where a code arrives as data.
- [ ] **Step 4: Run** `bun run typecheck` → exit 0, with no other file touched. `bun test packages/telegram/test/i18n.test.ts` → PASS.

  If a file other than `i18n.ts` and `i18n.test.ts` now fails to typecheck, an earlier task missed a site: type it as its task says, and list it in the report.
- [ ] **Step 5: Docs.** In `docs/agentic_dev/shared/web-shell.md`, "The Telegram catalog and the digest language":
  - the sentence "`t(code, lang, params)` fills `{name}` placeholders and leaves a placeholder with no value empty; an unknown code is sent as itself." becomes:
    ```markdown
    Each area catalog and `CATALOG` are declared `satisfies Record<string, MsgEntry>`, so their keys stay literal and `MsgKey` is their union; `t(code: MsgKey, lang, params)` takes only a key, so a renamed or removed key, a key built from a template whose value is not a literal union (`` `ib-side-${side}` `` needs `side: 'buy' | 'sell'`) and a key table not typed `Record<…, MsgKey>` fail `bun run typecheck`. `t` fills `{name}` placeholders and leaves a placeholder with no value empty; at run time it still sends an unknown code as itself. Tests read an entry by a built or removed key through `catalogEntry`, and an area's keys through `catalogKeys` (`packages/telegram/test/catalog-entry.ts`).
    ```
  - the `- Code:` symbols of `packages/telegram/src/i18n.ts` gain `MsgEntry`;
  - the `- Tests:` line gains `` `packages/telegram/test/catalog-entry.ts` ``.

  Run `bun test scripts/agentic-docs.test.ts` → PASS, then `wc -c docs/agentic_dev/shared/web-shell.md` → under 25,600.
- [ ] **Step 6: Commit.**
```bash
git add packages/telegram/src/i18n.ts packages/telegram/test/i18n.test.ts docs/agentic_dev/shared/web-shell.md
git commit -m "feat: t takes only a Telegram catalog key (MsgKey)"
```

### Task 6: Lane checks and the report

**Files:** none new. Every file the lane touches:
- `packages/telegram/src/`:
  - `i18n.ts`, `digest.ts`, `ib-words.ts`, `ib-assumed.ts`, `ib-skipped.ts`, `ib-take-profit.ts`
  - the fourteen area catalogs: `i18n-capture.ts`, `i18n-closes.ts`, `i18n-digest.ts`, `i18n-ib.ts`, `i18n-ib-assumed.ts`, `i18n-ib-capture.ts`, `i18n-ib-take-profit.ts`, `i18n-mr.ts`, `i18n-price-bars.ts`, `i18n-split-calendar.ts`, `i18n-split-holds.ts`, `i18n-split-recorded.ts`, `i18n-splits.ts`, `i18n-vr.ts`
- `packages/telegram/test/`:
  - `catalog-entry.ts` (new)
  - `i18n.test.ts`, `digest.test.ts`, `ib-words.test.ts`, `i18n-closes.test.ts`, `i18n-price-bars.test.ts`
  - `i18n-split-calendar.test.ts`, `i18n-split-holds.test.ts`, `ib-assumed-candles.test.ts`, `ib-buttons.test.ts`, `ib-settled.test.ts`
  - `ib-take-profit.test.ts`, `ib.test.ts`, `share-counts.test.ts`, `split-holds.test.ts`
- `apps/server/src/`: `wire/strategy-labels.ts`, `wire/capture-confirm.ts`, `wire/price-bars-notice.ts`, `wire/booking-notifier.ts`, `domain/order-ops.ts`, `http/routes/order-cancel.ts`
- `apps/server/test/`: `http-orders.test.ts`, `booking-notifier.test.ts`, `split-notice-amend.test.ts`, `wire-ib-capture-message.test.ts`
- `scripts/`: `e2e-ib-assumed-kit.ts`, `e2e-ib-assumed-end.ts`, `e2e-ib-fills-msg.ts`, `e2e-ib-kit.ts`, `e2e-split-calendar-kit.ts`
- Docs: `docs/agentic_dev/shared/web-shell.md` (one section), `docs/agentic_dev/strategies/mr/telegram.md` ("Order and booking notices", "Removed or legacy"), `docs/agentic_dev/strategies/mr/engine-morning.md` (one `Code:` line)

- [ ] **Step 1:** `bun test` → 0 fail (the DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → ends `e2e OK — <n> assertions passed`. One rerun is allowed for the known flake #258; record it. The five scripts of Task 4 are kits that the smoke runs (the IB stories and the split-calendar story), so the smoke is their one run. The lane moves no script.
- [ ] **Step 6: The no-cast check.** Run:
```bash
git diff chore/leftovers-pr3..HEAD -U0 -- packages apps scripts | grep -E '^\+[^+]' | grep -vE '^\+\s*(//|\*|/\*\*)' | grep -nE ' as [A-Za-z(]|as unknown|\]!|\)!\.'
```
  Expected, and only these:
  - test names in English (" reads as itself");
  - the old `status: 'cancelled' as const` in `apps/server/src/domain/order-ops.ts`.

  Any other hit is a cast this plan does not allow: fix it, and list it.
- [ ] **Step 7: Report.**
  - The commits: `git log --oneline chore/leftovers-pr3..HEAD`, five commits.
  - Korean: none new or changed. The removed line is `sell-capped` → `매도 상한 (가격 {price})`, removed with its key.
  - Files of another lane that were wanted: none. Name any that a missed site in Task 5 Step 4 needed.
  - Tests whose assertions changed:
    - `packages/telegram/test/digest.test.ts`, "skip reason pairs with string bucket param": it moves from the removed `sell-capped` to `shares-zero` and still checks the same pairing.
    - The new tests are listed as new, not changed: `isMsgKey`, the digest fallback, `word`, the four cancel reasons, the raw leg key and the `t` type test.
    - Every other test edit changes a read path or a type only (Task 2 Step 4, Task 3 Step 3).
  - The size of `docs/agentic_dev/shared/web-shell.md`.
