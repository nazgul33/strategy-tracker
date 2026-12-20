# Trading platforms PR 1: platforms and accounts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build PR 1 of the trading-platforms design. It adds:
- a new package, `@st/brokers`, with the platform types, the registry, Meritz's read side and a read-only fake;
- the encrypted tables `broker_accounts` and `broker_symbols`, with a token store;
- the Settings page's Accounts section with Test connection;
- `scripts/broker-check.ts`, a read-only check script that only the owner runs.

Nothing places, cancels or reserves an order.

**Architecture:**
- `packages/brokers` holds the parts that do not depend on any platform: the types and the registry. It also holds a Meritz adapter built on an injected `fetch`, clock, sleep, token store and log, and an in-memory fake that test wiring registers in Meritz's place.
- The server keeps three things:
  - the AES-256-GCM secret box (keyed by `BROKER_SECRET_KEY`);
  - the two tables and their repositories;
  - an accounts service (one cached platform session per account) behind five session-guarded routes.
- The web adds a client, an Accounts section and its dialogs to the Settings page.

**Tech Stack:** Bun + TypeScript workspaces; Hono over MariaDB with Drizzle; WebCrypto (`crypto.subtle`, AES-GCM); React, Vite and Tailwind; bun:test with injected fakes; the DB-gated suites.

**Spec:** `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. PR 1 builds these parts of it:
- the "Delivery" row 1;
- "Settings: Accounts";
- "The package: `packages/brokers`";
- "Security";
- "Meritz facts the adapter must honour";
- the `broker_accounts` and `broker_symbols` rows of the data model;
- "Agent docs";
- the PR 1 items of "To confirm against the real account".

**Branch and worktree:** `feat/platforms-pr1`, in its own worktree from `main`. Each task runs in its own worktree from `feat/platforms-pr1`, and the controller merges it back. PR 2 (the fills half) is built in parallel on another branch.

## Pre-flight: where the spec meets the code and the API

| Item | Spec says | Code or API today | Plan does |
| --- | --- | --- | --- |
| The account number check | Test connection reports whether the account number matches. | No Meritz REST read returns the account number: every read is "the account mapped to the token". `acno` arrives only in the WebSocket order notice `ohhts_cntg_exst`. | `AccountCheck.accountNumber` is `'match' \| 'mismatch' \| 'unchecked'`. Meritz answers `'unchecked'` in PR 1; PR 3 compares it with the first order notice. |
| Live prices, real-time or delayed | Taken from the stream's flag. | PR 1 has no WebSocket. | `check()` probes `ovs_market_prices` for `AAPL` at `OQ`, first with `dely_rltm_cls_code=0` (real-time), then with `1` (delayed). |
| `PlatformSession` | Lists `place`, `cancel`, `reserve`, `cancelReservation` and `stream`; the deps carry a WebSocket. | PR 1 is read-only. | Only `check`, `cash`, `holdings`, `resolve`, `todayOrders`, `executions` and `reservations` exist. The others are left out, not stubbed (PR 4 adds the order calls; PR 3 and PR 5 the stream). |
| `Platform.open` | Required. | mPOP has no orders half. | `open` is optional; mPOP has none. |
| Paging | `rsp_cd` `5762` with `tr_cont_key`. | The MCP conventions say the account family pages with `5762` and the market family with `tr_cont` `"1"`. `ovs_reserved_orders` lists `5762`. `ovs_orders_today` declares `tr_cont` but no `tr_cont_key`. | Either signal counts, but only when a key comes with it. A signal without a key stops the read and logs a line. |
| Success | Not stated. | Errors arrive as HTTP 500 JSON with `rsp_cd`. A known issue: on an HTTP 200 answer, `rsp_cd` can carry NUL bytes. | HTTP 2xx means success. NUL bytes are stripped from `rsp_cd` before the paging codes are compared. |
| Whole shares | Shares are whole numbers. | Meritz keeps fractional (`rmnd_clcd` `2`) and loan (`3`) positions, and the MCP shows a reservation for `"10.55"` shares. | Holdings are reported per ticker and kind. Every quantity keeps its whole part and sets `fraction: true` when it had a remainder. Neither case is a parse error. |
| One token per app key | Stated. | Meritz issues one token per app key. | `CredentialField.unique`: a second account with the same app key is refused (409 `credential-taken`). |
| `maskKey` | "as `maskKey` does for the vision key" | `packages/ingest/src/mask-key.ts` is not exported. | Adds the subpath `"./mask-key"` to `packages/ingest/package.json`. |
| The image | — | `Dockerfile` copies each package's `package.json` in both stages. | Both stages gain `packages/brokers`, and a test checks that every package is copied. |
| The 03:30 token renewal | A daily check renews the token. | PR 1 has no broker jobs. | PR 1 renews on use only (less than 24 h left). The 03:30 job comes in PR 3 and is listed in Known limits. |
| Migration number | — | The last migration is `0055_drop_old_vision_columns`, and PR 2 also adds one. | The migration is generated with `--name broker_accounts`, and its pin test finds the file by name. Whichever PR lands second regenerates its migration after the rebase. |
| `iqry_cls_code` of the reservations read | — | `1` means by order day, `2` by reservation day. Which one matches the spec's "reservations from/to" is unclear. | Sends `1`, together with `iqry_idnt_clcd=0` (all, cancelled included). It goes on the to-confirm list. |
| Meritz's time strings | — | `oder_exec_ymdh` and `cntg_ymdh` carry no zone (probably Seoul). | Kept as the raw text. PR 3 converts them. |
| The shared tables in `AGENTS.md` | "gains the seven new tables" | — | PR 1 adds only its two. |
| `docs/agentic_dev/shared/README.md` | — | 8178 of 8192 bytes. | Gets no row. `docs/agentic_dev/shared/settings.md` gets a pointer section instead. |

## Global Constraints

- **`AGENTS.md`:** every rule holds:
  - files of about 300 lines at most;
  - `packages/*` never import `apps/*`;
  - money in `@st/core/money` bigint myriadths, never floats;
  - all user-facing copy through the en/ko catalogs;
  - `fetch` always injectable;
  - stored timestamps in UTC;
  - commit style `feat|fix|docs|test|refactor|chore:`.
- **No Hanzi or Cyrillic character** anywhere, comments included. Korean appears only as values in `apps/web/src/i18n/ko.json`.
- **Never contact Meritz from a test.** No test, fixture builder or script may contact `openapi.imeritz.com`. The only exception is `scripts/broker-check.ts`, run by the owner alone. Tests use recorded fixtures through an injected `fetch`, and the Meritz client never reads `globalThis.fetch`.
- **Read-only.** No code in this PR places, modifies, cancels or reserves an order, and none calls Meritz's token revoke.
- **Secrets stay hidden.** No route answer, stored check, log line or error message holds:
  - an app key or app secret;
  - an access token;
  - a full account number.

  The masking is `maskKey` (`packages/ingest/src/mask-key.ts`), through `maskSecrets` (Task 1).
- **Migrations.**
  - Edit the schema, then run `bun run --cwd apps/server db:generate --name broker_accounts`.
  - A statement edited by hand is pinned in a `migration-sql*` test.
  - The server applies migrations at start-up, from the repo root.
- **Docs in the same commit.**
  - A commit that changes behavior, or names a new file or symbol, updates its topic file under `docs/agentic_dev/platforms/` in the same commit.
  - The topic header is `# Platforms: <Topic>`.
  - `bun test scripts/agentic-docs.test.ts` passes after every commit. The caps are 25600 bytes per topic, 8192 per index and 32768 for `AGENTS.md`.
- **Merging parallel tasks.** Parallel tasks add rows to `docs/agentic_dev/platforms/README.md` and edit different sections of `AGENTS.md`. On a merge conflict, the controller keeps every row, in the order of the File Structure table below.
- **Where implementers work.**
  - Only inside their own worktree, staging explicit paths (never `git add -A`).
  - Databases: only `st_t_*`, `st_e2e_*` or their own scratch databases on `127.0.0.1:3307`.
  - No browser.
  - The owner's untracked `.env*`, `docker-compose.staging.yml` and `prod_helpers/` files stay untouched.
- **Verification**, at the end of every task:
  - `bun test` (0 fail);
  - `bun run typecheck` (exit 0);
  - for a task that touches the database: `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (0 fail).

## Review Focus

1. **A Meritz answer that echoes a secret.** An error body or a reflected parameter may carry the app key, the app secret, the token or the full account number. None of them may reach a route answer, `last_check_json`, a package log line or the console. Tests: Task 2 Step 1 ("error details and log lines are masked") and Task 8 Step 1 ("a Meritz answer echoing the secrets leaves no trace").
2. **`BROKER_SECRET_KEY` replaced or lost after accounts were stored.** The list still loads. Test connection answers `secrets-unreadable` without calling Meritz. An edit that re-enters every secret field re-seals the account, while one that leaves a secret blank is refused 409 `secrets-unreadable`. Nothing answers 500. Tests: Task 7 Step 1 ("a box with another key") and Task 8 Step 1 ("no key").
3. **Meritz down, slow or answering HTML.** A thrown fetch, a timeout after `MERITZ_TIMEOUT_MS` or an HTML error page becomes kind `unreachable`. Test connection answers 200 with reason `unreachable`, never 500 and never a hang. Tests: Task 2 Step 1 ("unreachable") and Task 7 Step 1 ("a failing platform").
4. **A token that went bad before its expiry** (revoked from another session; `EGW00121`). The client clears it, issues one new token and retries once. A second `EGW00121` is a `login` failure: never a loop, and never more than two token requests for one read. Test: Task 2 Step 1 ("a revoked token").
5. **Fractional and loan positions, and fractional orders.** `rmnd_clcd` `2` or `3`, and a quantity like `"10.55"`. The check and every read still answer, each quantity keeping its whole part and `fraction: true`; there is never a parse error. Test: Task 6 Step 1 ("fractional and loan rows").

---

## File Structure

| Path | Responsibility | Task |
| --- | --- | --- |
| `packages/brokers/package.json`, `packages/brokers/tsconfig.json` | The workspace package `@st/brokers` (depends on `@st/core`, `@st/ingest`) | 1 |
| `packages/brokers/src/types.ts` | The neutral types | 1 |
| `packages/brokers/src/errors.ts` | `BrokerError` | 1 |
| `packages/brokers/src/numbers.ts` | Decimal text to myriadths and to shares | 1 |
| `packages/brokers/src/mask.ts` | `maskSecrets` over `maskKey` | 1 |
| `packages/brokers/src/registry.ts` | `makeRegistry`, `defaultRegistry`, `isPlatformId`, mPOP | 1 (Meritz's `open` added in 6) |
| `packages/brokers/src/meritz/info.ts` | `MERITZ_INFO` and the Meritz constants | 1 |
| `packages/brokers/src/index.ts` | Re-exports | 1 |
| `packages/brokers/src/meritz/token.ts` | Token reuse, issue, renewal (single-flight) | 2 |
| `packages/brokers/src/meritz/client.ts` | Requests, headers, pacing, errors, paging | 2 |
| `packages/brokers/src/fake/fake.ts` | The read-only fake broker and platform | 3 |
| `apps/server/src/wire/broker/secret-box.ts` | `parseBrokerKey`, `makeSecretBox` | 4 |
| `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/domain/broker/repo-types.ts` | The two tables and their repositories | 5 |
| `packages/brokers/src/meritz/codes.ts`, `packages/brokers/src/meritz/reads.ts`, `packages/brokers/src/meritz/prices.ts`, `packages/brokers/src/meritz/session.ts` | Meritz's code maps, reads, price probes, check, `meritzPlatform` | 6 |
| `apps/server/src/domain/broker/check-wire.ts`, `apps/server/src/domain/broker/account-input.ts`, `apps/server/src/domain/broker/symbols.ts` | The stored check's shape; the input rules; the symbol cache (`resolveCached`) | 7 |
| `apps/server/src/wire/broker/token-store.ts`, `apps/server/src/wire/broker/sessions.ts`, `apps/server/src/wire/broker/accounts.ts` | The token store, one session per account, the accounts service | 7 |
| `apps/server/src/http/routes/broker-accounts.ts` | The five routes | 8 |
| `apps/web/src/api.broker.ts`, `apps/web/src/api.broker.types.ts`, `apps/web/src/components/broker/*` | The client and the Accounts UI | 9 |
| `scripts/broker-check.ts` | The owner's read-only check | 10 |
| `docs/agentic_dev/platforms/`: `README.md`, `interface-and-registry.md`, `meritz.md`, `accounts-and-secrets.md`, `tables.md`, `routes.md`, `web.md`, `design-record.md` | The agent docs, in this row order in the index | 1, 2, 4, 5, 8, 9 |

## Parallel waves (at most 4 at once)

| Wave | Tasks | Needs |
| --- | --- | --- |
| A | 1 | — |
| B | 2, 3, 4, 5 | 1 |
| C | 6, 7 | 6 needs 2; 7 needs 1, 3, 4, 5 |
| D | 8, 9, 10 | 8 needs 6, 7; 9 needs 1 (it builds against Task 8's Interfaces); 10 needs 6, 7 |
| E | 11 | all |

---

### Task 1: The `@st/brokers` package: types, errors, numbers, masking and the registry

**Files:**
- Create: `packages/brokers/package.json`, `packages/brokers/tsconfig.json`, `packages/brokers/src/types.ts`, `packages/brokers/src/errors.ts`, `packages/brokers/src/numbers.ts`, `packages/brokers/src/mask.ts`, `packages/brokers/src/registry.ts`, `packages/brokers/src/meritz/info.ts`, `packages/brokers/src/index.ts`
- Modify:
  - `tsconfig.json`: a reference `./packages/brokers`, after `./packages/telegram`;
  - `apps/server/package.json`: `"@st/brokers": "workspace:*"`;
  - `bun.lock`: updated by `bun install`;
  - `packages/ingest/package.json`: `"./mask-key": "./src/mask-key.ts"`;
  - `Dockerfile`: `COPY packages/brokers/package.json packages/brokers/` in both stages, after the telegram line.
- Test: `packages/brokers/test/numbers.test.ts`, `packages/brokers/test/mask.test.ts`, `packages/brokers/test/registry.test.ts`, `apps/server/test/dockerfile-packages.test.ts`
- Docs:
  - create `docs/agentic_dev/platforms/README.md` (the index, with rows for `interface-and-registry.md` and `design-record.md`);
  - create `docs/agentic_dev/platforms/interface-and-registry.md` (the types, the registry, mPOP, Meritz's info, numbers, masking);
  - create `docs/agentic_dev/platforms/design-record.md`, with one line naming the spec and this plan;
  - in `docs/agentic_dev/README.md`: a "Platforms" row in Folders, and the fact-format header becomes `# <Strategy, Shared, Platforms or Testing>: <Topic>`;
  - in `AGENTS.md`: a Platforms row in the "Agent docs" table, the same fact-format change, and a repo-map line for `packages/brokers/` ("the platform types, the registry, the Meritz adapter (read side in PR 1) and the fake platform").

**Interfaces (Produces):**
```ts
// packages/brokers/src/types.ts
import type { ISODate } from '@st/core'
export type PlatformId = 'meritz' | 'mpop'
export type OrderType = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'
export type Side = 'buy' | 'sell'
/** `unique`: no two accounts of the platform may hold the same value (Meritz: one token per app key). */
export interface CredentialField { key: string; labelKey: string; secret: boolean; maxLength: number; unique: boolean }
export interface PlatformInfo {
  id: PlatformId
  markets: readonly 'us'[]
  credentials: readonly CredentialField[]
  orders: null | { types: readonly OrderType[]; stopOrders: boolean; reservations: boolean; cutoffBeforeCloseMin: number }
  fills: readonly ('api' | 'screenshot')[]
  livePrices: boolean
}
export interface AccountSecrets { accountNumber: string; credentials: Readonly<Record<string, string>> }
export interface StoredToken { token: string; expiresAt: number }            // epoch ms
export interface TokenStore { get(): Promise<StoredToken | null>; put(t: StoredToken): Promise<void>; clear(): Promise<void> }  // bound to one account
export interface PlatformDeps { fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; tokenStore: TokenStore; log: (line: string) => void }
export type CheckFailure = 'login' | 'unreachable' | 'refused' | 'unexpected'
export type AccountCheck =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: bigint; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: CheckFailure; code: string; detail: string }   // detail masked, at most 300 chars
export interface Holding { ticker: string; orderExchange: string; kind: 'normal' | 'fractional' | 'loan'; shares: number; sellable: number; fraction: boolean }
export interface SymbolRef { ticker: string; orderExchange: string; priceExchange: string }
export interface OrderRef { orderNo: string; orderDate: ISODate }
export type OrderStatus = 'open' | 'partly' | 'filled' | 'cancelled' | 'refused'
export interface OrderState {
  ref: OrderRef; originalOrderNo: string | null; ticker: string; orderExchange: string; side: Side
  type: OrderType | 'other'; kind: 'new' | 'modify' | 'cancel'
  shares: number; filledShares: number; cancelledShares: number
  price: bigint | null; avgFillPrice: bigint | null; filledAmount: bigint; fee: bigint
  status: OrderStatus; refusal: string | null; placedAt: string; fraction: boolean
}
export interface Execution { execNo: string; orderNo: string; shares: number; price: bigint; amount: bigint; filledAt: string; fraction: boolean }
export interface ReservationRef { reservationNo: string; date: ISODate }
export interface ReservationState {
  ref: ReservationRef; ticker: string; orderExchange: string; side: Side; type: OrderType | 'other'
  kind: 'normal' | 'period-remaining' | 'period' | 'day' | 'other'
  submitAt: 'open' | 'close-10' | 'close-30' | 'open+30' | 'other'
  firstDay: ISODate; lastDay: ISODate; shares: number; filledShares: number; price: bigint | null
  cancelled: boolean; cancellable: boolean; fraction: boolean
}
export interface PlatformSession {
  check(): Promise<AccountCheck>
  cash(): Promise<{ usdOrderable: bigint }>
  holdings(): Promise<Holding[]>
  resolve(ticker: string): Promise<SymbolRef | null>
  todayOrders(): Promise<OrderState[]>
  executions(ref: OrderRef): Promise<Execution[]>
  reservations(from: ISODate, to: ISODate): Promise<ReservationState[]>
}
export interface Platform { info: PlatformInfo; open?: (account: AccountSecrets, deps: PlatformDeps) => PlatformSession }

// packages/brokers/src/errors.ts
export type BrokerErrorKind = 'login' | 'unreachable' | 'refused' | 'parse'
export class BrokerError extends Error { readonly kind: BrokerErrorKind; readonly code: string; constructor(kind: BrokerErrorKind, code: string, message?: string) }  // name 'BrokerError'; message already masked

// packages/brokers/src/numbers.ts
export function toMyriadths(v: string | number): bigint            // throws BrokerError('parse', 'bad-number')
export function toMyriadthsOrNull(v: string | number | null | undefined): bigint | null   // '' / null / undefined -> null
export function toShares(v: string | number): { shares: number; fraction: boolean }        // throws BrokerError('parse', 'bad-shares')

// packages/brokers/src/mask.ts
export function maskSecrets(text: string, secrets: readonly (string | null | undefined)[]): string

// packages/brokers/src/meritz/info.ts
export const MERITZ_BASE_URL = 'https://openapi.imeritz.com:9443'
export const MERITZ_TIMEOUT_MS = 15_000
export const MERITZ_PACE_MS = 120
export const MERITZ_INFO: PlatformInfo

// packages/brokers/src/registry.ts
export const MPOP_INFO: PlatformInfo
export const mpopPlatform: Platform                       // { info: MPOP_INFO }, no open
export function isPlatformId(v: unknown): v is PlatformId
export interface Registry { get(id: string): Platform | null; list(): readonly Platform[]; withOrders(): readonly Platform[] }
export function makeRegistry(platforms: readonly Platform[]): Registry   // throws Error('duplicate platform <id>')
export function defaultRegistry(): Registry               // [{ info: MERITZ_INFO }, mpopPlatform]; Task 6 swaps in meritzPlatform
```
`packages/brokers/package.json`: `name` `@st/brokers`, `private`, version `0.0.1`, the dependencies `@st/core` and `@st/ingest` (`workspace:*`), and `exports` `{ ".": "./src/index.ts" }`. Task 3 adds `"./fake"`. `tsconfig.json` mirrors `packages/market-data/tsconfig.json`, with references to `../core` and `../ingest`.

The values of `MERITZ_INFO`:
- `id: 'meritz'`, `markets: ['us']`.
- `credentials`:
  - `{ key: 'appKey', labelKey: 'settings.accounts.field.meritz.appKey', secret: true, maxLength: 256, unique: true }`;
  - `{ key: 'appSecret', labelKey: 'settings.accounts.field.meritz.appSecret', secret: true, maxLength: 256, unique: false }`;
  - `{ key: 'macAddress', labelKey: 'settings.accounts.field.meritz.macAddress', secret: false, maxLength: 64, unique: false }`.
- `orders: { types: ['limit', 'market', 'loc', 'moc', 'loo', 'moo'], stopOrders: false, reservations: true, cutoffBeforeCloseMin: 30 }`.
- `fills: ['api']`, `livePrices: true`.

The values of `MPOP_INFO`: `id: 'mpop'`, `markets: ['us']`, `credentials: []`, `orders: null`, `fills: ['screenshot']`, `livePrices: false`.

- [ ] **Step 1: Write the failing tests.**
  - `numbers.test.ts`:
    ```ts
    test('decimal text and numbers become myriadths, rounded half away from zero', () => {
      expect(toMyriadths('252.82')).toBe(2_528_200n)
      expect(toMyriadths(252.82)).toBe(2_528_200n)
      expect(toMyriadths('12345.6700000000')).toBe(123_456_700n)
      expect(toMyriadths('1.00005')).toBe(10_001n)
      expect(toMyriadths('1.00004999')).toBe(10_000n)
      expect(toMyriadths('-0.00005')).toBe(-1n)
      expect(toMyriadths(' 0 ')).toBe(0n)
    })
    test('a malformed number is a parse error', () => {
      for (const bad of ['', '1,234.00', 'abc', '1e3', '.5', '5.', Number.NaN, Number.POSITIVE_INFINITY, 1e21])
        expect(() => toMyriadths(bad)).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-number' }))
      expect(toMyriadthsOrNull('')).toBeNull()
      expect(toMyriadthsOrNull(undefined)).toBeNull()
    })
    test('shares keep the whole part and flag a fraction', () => {
      expect(toShares('10.0000000000')).toEqual({ shares: 10, fraction: false })
      expect(toShares('10.55')).toEqual({ shares: 10, fraction: true })
      expect(toShares(3)).toEqual({ shares: 3, fraction: false })
      for (const bad of ['-1', '', 'x', '9007199254740993'])
        expect(() => toShares(bad)).toThrow(expect.objectContaining({ kind: 'parse', code: 'bad-shares' }))
    })
    ```
  - `mask.test.ts`:
    - "long secrets are masked by maskKey": `maskSecrets('key ABCDEFGHIJKLMNOP token T0K3N-1234567890-XYZ', ['ABCDEFGHIJKLMNOP', 'T0K3N-1234567890-XYZ'])` contains neither secret, and does contain `ABCD....MNOP`;
    - "a secret of 8 characters or fewer is replaced whole": `maskSecrets('s=short123', ['short123'])` is `'s=....'`;
    - "empty, null and undefined are skipped": the text comes back unchanged.
  - `registry.test.ts`:
    - "the default registry holds Meritz and mPOP": the `info.id` values of `list()` are `['meritz', 'mpop']`;
    - "withOrders lists only Meritz", and `get('mpop')?.open` is `undefined`;
    - "MERITZ_INFO pins the values": the credential keys are `['appKey', 'appSecret', 'macAddress']`, `secret` is `[true, true, false]`, and `orders?.cutoffBeforeCloseMin` is `30`;
    - "a duplicate id throws": `makeRegistry([mpopPlatform, mpopPlatform])` throws `duplicate platform mpop`;
    - "isPlatformId": `true` for `'meritz'`, `false` for `'fake'` and for `1`.
  - `apps/server/test/dockerfile-packages.test.ts`, test "both Dockerfile stages copy every workspace package's package.json": for each folder under `packages/`, the line `COPY packages/<name>/package.json packages/<name>/` appears exactly twice in `Dockerfile`.

- [ ] **Step 2: Run** `bun test packages/brokers apps/server/test/dockerfile-packages.test.ts`. Expected: FAIL, because the modules and the Dockerfile lines are missing.

- [ ] **Step 3: Implement the package files, the exports, the references and the Dockerfile lines**, as the Interfaces block gives them, then run `bun install`.
  - `toMyriadths` accepts `^-?\d+(\.\d+)?$` after trimming. A number goes through `String(v)` first.
  - `maskSecrets` hands secrets longer than 8 characters to `maskKey`. Shorter ones are replaced whole by `....`, through `split`/`join`.

- [ ] **Step 4: Write the docs** listed under Files. Each topic section ends with its `- Code:` line, as the root index describes.

- [ ] **Step 5: Run** `bun test` (0 fail) and `bun run typecheck` (exit 0).

- [ ] **Step 6: Commit** `feat: the @st/brokers package with platform types, the registry and mPOP`.

---

### Task 2: The Meritz client: token, requests, pacing, errors and paging

**Files:**
- Create: `packages/brokers/src/meritz/token.ts`, `packages/brokers/src/meritz/client.ts`
- Test:
  - `packages/brokers/test/meritz-client.test.ts`, `packages/brokers/test/meritz-token.test.ts`, `packages/brokers/test/meritz-paging.test.ts`;
  - the helpers `packages/brokers/test/meritz-fetch.ts` (`meritzFetch`, `fakeDeps`);
  - the fixtures under `packages/brokers/test/fixtures/meritz/`: `token.json`, `holdings-page1.json`, `holdings-page2.json`, `error-egw00121.json`, `error-igw50024.json`.
- Docs: create `docs/agentic_dev/platforms/meritz.md`, with sections for the token, the request rule, pacing, errors, paging and masking, and add its index row.

**Interfaces:**
- Consumes (Task 1): `AccountSecrets`, `PlatformDeps`, `StoredToken`, `BrokerError`, `maskSecrets`, `MERITZ_BASE_URL`, `MERITZ_TIMEOUT_MS`, `MERITZ_PACE_MS`.
- Produces:
```ts
// packages/brokers/src/meritz/token.ts
export const TOKEN_RENEW_BEFORE_MS = 86_400_000
export interface TokenKeeper { token(): Promise<string>; renew(): Promise<string>; current(): string | null }
export function makeTokenKeeper(secrets: AccountSecrets, deps: PlatformDeps, baseUrl: string): TokenKeeper

// packages/brokers/src/meritz/client.ts
export interface MeritzBody { rsp_cd: string; rsp_msg?: string; rsp_sub_msg?: string; tr_cont?: string; tr_cont_key?: string; data?: unknown }
export interface MeritzClient {
  get(path: string, query: Record<string, string>): Promise<MeritzBody>
  pages(path: string, query: Record<string, string>): Promise<MeritzBody[]>
  log(line: string): void          // deps.log after maskSecrets
}
export function makeMeritzClient(secrets: AccountSecrets, deps: PlatformDeps, baseUrl?: string): MeritzClient  // baseUrl defaults to MERITZ_BASE_URL

// packages/brokers/test/meritz-fetch.ts
export interface MeritzRoute { match: string | ((url: URL, init: RequestInit) => boolean); status?: number; body: unknown; text?: string; throws?: Error }
export function meritzFetch(routes: MeritzRoute[]): { fetch: typeof fetch; calls: { url: URL; method: string; headers: Headers; body: string | null }[] }
export function fakeDeps(over?: Partial<PlatformDeps>): PlatformDeps & { lines: string[]; sleeps: number[]; stored: { token: StoredToken | null }; clock: { at: number } }
export const T0: number   // Date.UTC(2026, 11, 21, 9, 0): the clock's start
```
`fakeDeps`: `now()` reads `clock.at`; `sleep(ms)` records `ms` in `sleeps` and adds it to `clock.at`; the token store reads and writes `stored.token`; `log` pushes to `lines`.
The rules:
- **Token.**
  - `token()` reuses the in-memory token, then the stored one, while more than `TOKEN_RENEW_BEFORE_MS` is left. Otherwise it sends `POST <base>/oauth2/token` with:
    - the headers `content-type: application/x-www-form-urlencoded` and `mac_address: <credentials.macAddress>`;
    - the body `grant_type=client_credentials&client_id=<appKey>&client_secret=<appSecret>&scope=login`, each value through `encodeURIComponent`.
  - From the answer: `expiresAt = now() + Number(expires_in) * 1000`. `expires_in` may be a number or a numeric string.
  - Any failure (a non-2xx answer, a missing `access_token`, a bad `expires_in`) is `BrokerError('login', <rsp_cd or 'http-<status>' or 'bad-token-answer'>)`.
  - Concurrent calls share one request (single-flight), and the token is stored through `tokenStore.put`.
  - `renew()` clears the stored and in-memory token, then issues a new one, also single-flight.
  - It logs `token reused` or `token issued`, never the token.
- **Requests.**
  - The query string is built with `encodeURIComponent` on each key and value, joined by `&`. Not `URLSearchParams`, which writes a space as `+`.
  - The headers are `authorization: Bearer <token>` and `mac_address`.
  - Each request carries `signal: AbortSignal.timeout(MERITZ_TIMEOUT_MS)`.
- **Pacing.** Before each request, the token request included, sleep `lastAt + MERITZ_PACE_MS - now()` when that is positive. The first request of a session never waits.
- **Errors.**
  - A thrown fetch is `unreachable`, code `timeout` for a `TimeoutError`, `network` otherwise.
  - A body that is not JSON is `unreachable`, code `http-<status>`.
  - A non-2xx JSON body:
    - with `rsp_cd` `EGW00121`: renew once and retry once; a second `EGW00121` is `login`, code `EGW00121`;
    - otherwise: `refused`, with `rsp_cd` (NUL-stripped and trimmed) as the code, or `http-<status>` when it is absent.
  - A 2xx JSON body is a success, whatever its `rsp_cd`.
  - Every message and log line goes through `maskSecrets(text, [appKey, appSecret, keeper.current(), accountNumber])`.
- **Paging (`pages`).**
  - Stop on `rsp_cd` `5766`, `5820` or `5822`.
  - There is more when `rsp_cd === '5762'` or `tr_cont === '1'`, and `tr_cont_key` is a string with a non-space character. The next request adds `tr_cont=1&tr_cont_key=<the exact value, spaces kept>` to the query.
  - A signal without a key stops the read and logs `paging stopped: more signalled without a key`.
  - The 51st page throws `BrokerError('parse', 'paging-cap')`. A key seen before throws `BrokerError('parse', 'paging-repeat')`.
  - Each page logs `GET <path> page <n> rsp_cd <code> rows <count of data, when it is an array>`.

- [ ] **Step 1: Write the failing tests.** The fixtures are built from `example_response` in the meritz-dev MCP (`get_api_detail` for `token` and `ovs_holdings`), changed to carry these values:
  - `token.json`: `{ access_token: 'TOKEN-AAAAAAAA-0001', expires_in: '604800', token_type: 'Bearer', scope: 'login' }`;
  - `holdings-page1.json`: `rsp_cd: '5762'`, `tr_cont: '1'`, `tr_cont_key: 'K1      '` (six trailing spaces), and two rows;
  - `holdings-page2.json`: `rsp_cd: '5766'`, with one row.

  The account is `accountNumber: '12345678'`, with the credentials `appKey: 'APPKEY-1234567890'`, `appSecret: 'SECRET-abcdefghijk'` and `macAddress: '00-11-22-33-44-55'`.
  - `meritz-token.test.ts`:
    - "issues a token with a form body and mac_address": exactly one POST, the body is exactly the form above, and the content type is form-urlencoded;
    - "reuses a stored token with more than 24 h left": `stored.token = { token: 'OLD-TOKEN-XXXXXXXX', expiresAt: T0 + 86_400_001 }`, and a GET sends `Bearer OLD-TOKEN-XXXXXXXX`, with no POST;
    - "renews a token with 24 h or less left": the same with `T0 + 86_400_000` gives one POST, and `stored.token.expiresAt === T0 + 604_800_000`;
    - "expires_in as a number": `604800` (a number) gives the same expiry;
    - "concurrent calls share one token request": `Promise.all` of three `token()` calls gives one POST;
    - "a refused token request is a login error": an HTTP 500 with `{ rsp_cd: 'EGW00116', rsp_msg: 'bad APPKEY-1234567890' }` rejects with `{ kind: 'login', code: 'EGW00116' }`, and the message does not contain `APPKEY-1234567890`.
  - `meritz-client.test.ts`:
    - "sends authorization and mac_address on every call": both headers are present;
    - "a revoked token" (Review Focus 4):
      - GET answers `error-egw00121.json` (HTTP 500), then 200: two token POSTs in all, the retry carries the new token, and the result is the 200 body;
      - when GET answers `EGW00121` twice: the read rejects `{ kind: 'login', code: 'EGW00121' }`, there are exactly two token POSTs, and there are exactly two GETs;
    - "unreachable" (Review Focus 3):
      - a thrown `TypeError` gives `{ kind: 'unreachable', code: 'network' }`;
      - a thrown `DOMException('t', 'TimeoutError')` gives `code: 'timeout'`;
      - a 502 with `text: '<html>Bad gateway</html>'` gives `{ kind: 'unreachable', code: 'http-502' }`;
    - "a refused read": `error-igw50024.json` (HTTP 500) gives `{ kind: 'refused', code: 'IGW50024' }`;
    - "NUL bytes in rsp_cd do not fail a 200": `{ rsp_cd: '00\u000000', data: { x: 1 } }` resolves;
    - "error details and log lines are masked" (Review Focus 1): a 500 whose `rsp_msg` echoes `APPKEY-1234567890 SECRET-abcdefghijk TOKEN-AAAAAAAA-0001 12345678` rejects with a message that contains none of the four, and no line in `lines` contains any of them;
    - "pacing": a token request followed by three GETs, all at `T0`, records `sleeps` `[120, 120, 120]`: one before each GET, none before the first request;
    - "the client never reads globalThis.fetch": with `globalThis.fetch` replaced by a function that throws, a GET through the injected fetch still resolves (restored in `afterEach`).
  - `meritz-paging.test.ts`:
    - "follows 5762 with the exact key":
      - two GETs; the second URL's search ends with `tr_cont=1&tr_cont_key=K1%20%20%20%20%20%20`;
      - the result has length 2;
      - `lines` holds `page 1 rsp_cd 5762 rows 2` and `page 2 rsp_cd 5766 rows 1`;
    - "follows tr_cont 1 with a key on a 0000 answer": the same, for `{ rsp_cd: '0000', tr_cont: '1', tr_cont_key: 'K2' }`;
    - "stops on 5820 and 5822": one GET each;
    - "a signal without a key stops and logs": `{ rsp_cd: '5762' }` gives one GET and the line `paging stopped: more signalled without a key`;
    - "a repeated key is a parse error": two pages, both with key `K1`, give `{ kind: 'parse', code: 'paging-repeat' }`;
    - "the page cap": the route always answers a fresh key; the read rejects `paging-cap` after 50 GETs.

- [ ] **Step 2: Run** `bun test packages/brokers/test/meritz-*.test.ts`. Expected: FAIL (the modules are missing).

- [ ] **Step 3: Implement `makeTokenKeeper` and `makeMeritzClient`** as the rules give them.
  - Both read time only through `deps.now()`.
  - The client asks the keeper for the token for each request. Its `get` follows the single EGW00121 retry rule; `pages` calls `get`.

- [ ] **Step 4: Run** `bun test packages/brokers` (PASS), then `bun test` and `bun run typecheck`.

- [ ] **Step 5: Write `docs/agentic_dev/platforms/meritz.md`** for these sections, with its row in the index.

- [ ] **Step 6: Commit** `feat: the Meritz client with token reuse, pacing, masking and paging`.

---

### Task 3: The fake platform (read side)

**Files:**
- Create: `packages/brokers/src/fake/fake.ts`
- Modify: `packages/brokers/package.json` (`"./fake": "./src/fake/fake.ts"`)
- Test: `packages/brokers/test/fake.test.ts`
- Docs: a section "The fake platform" in `docs/agentic_dev/platforms/interface-and-registry.md`

**Interfaces:**
- Consumes (Task 1): the types, `MERITZ_INFO`, `BrokerError`.
- Produces:
```ts
export interface FakeSeed {
  usdOrderable?: bigint; holdings?: Holding[]; orders?: OrderState[]
  executions?: Record<string, Execution[]>          // by orderNo
  reservations?: ReservationState[]; symbols?: Record<string, SymbolRef>
  prices?: 'realtime' | 'delayed' | 'unknown'; accountNumber?: 'match' | 'mismatch' | 'unchecked'
  fail?: 'login' | 'unreachable' | null              // every call fails with this kind (check answers ok:false)
}
export interface FakeBroker { seed: FakeSeed; calls: string[]; opened: AccountSecrets[] }
export function makeFakeBroker(seed?: FakeSeed): FakeBroker
export function fakePlatform(broker: FakeBroker, info?: PlatformInfo): Platform   // info defaults to MERITZ_INFO
```
The fake's behavior:
- `open(account, deps)` pushes `account` to `opened`.
- Every session method appends its name to `calls`: `'check'`, `'cash'`, `'holdings'`, `'resolve:AAPL'`, `'todayOrders'`, `'executions:<orderNo>'`, `'reservations:<from>:<to>'`.
- On its first call, a session reads `tokenStore.get()`. When that is `null`, it puts `{ token: 'fake-token', expiresAt: now() + 604_800_000 }`.
- `check()` with `fail` set answers `{ ok: false, reason: fail, code: 'fake', detail: 'fake ' + fail }`. Without it, `check()` answers `ok: true`, with:
  - the holdings count as the distinct tickers whose `shares > 0` or `fraction`;
  - `prices` defaulting to `'realtime'` and `accountNumber` to `'unchecked'`.
- The other methods with `fail` set throw `BrokerError(fail, 'fake')`.
- `reservations(from, to)` keeps the reservations whose `firstDay <= to` and `lastDay >= from`.
- `seed` is read on each call, so a test can change it between calls.

- [ ] **Step 1: Write the failing tests** in `fake.test.ts`:
  - "fakePlatform reuses Meritz's info": `fakePlatform(makeFakeBroker()).info` is `MERITZ_INFO`;
  - "check reports seeded cash, holdings and prices": with `usdOrderable: 123_456_700n`, two holdings (one `AAA` normal with 10 shares, one `BBB` fractional with 0 shares and `fraction: true`) and `prices: 'delayed'`, the check is `{ ok: true, accountNumber: 'unchecked', usdOrderable: 123_456_700n, holdings: 2, prices: 'delayed' }`;
  - "fail login":
    - `check()` resolves `{ ok: false, reason: 'login', code: 'fake', detail: 'fake login' }`;
    - `holdings()` rejects with `{ kind: 'login' }`;
  - "the token store gets a token on the first call": the store's `put` is called once with `token: 'fake-token'`, and not again on the second call;
  - "calls are recorded in order": `['check', 'resolve:AAPL', 'reservations:2026-12-14:2027-01-20']`.

- [ ] **Step 2: Run** `bun test packages/brokers/test/fake.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `makeFakeBroker` and `fakePlatform`.**

- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Then write the doc section.

- [ ] **Step 5: Commit** `feat: a read-only fake platform for tests`.

---

### Task 4: `BROKER_SECRET_KEY` and the secret box

**Files:**
- Create: `apps/server/src/wire/broker/secret-box.ts`
- Modify:
  - `apps/server/src/wire/deps.ts`: `EnvConfig.brokerSecretKey`, and `parseEnv`;
  - `docker-compose.yml`: `BROKER_SECRET_KEY: ${BROKER_SECRET_KEY:-}` under `app.environment`, after `VISION_API_KEY`;
  - `.env.example`: `BROKER_SECRET_KEY=`, with the comment `# 32 random bytes, base64 (openssl rand -base64 32); without it, broker accounts cannot be stored`;
  - `README.md`: a row in the environment table: `` `BROKER_SECRET_KEY` | no | unset | 32 bytes in base64 (`openssl rand -base64 32`); encrypts broker credentials and tokens. Without it, Settings cannot store accounts. Losing or changing it makes stored credentials unreadable: enter them again. ``
- Test: `apps/server/test/broker-secret-box.test.ts`, `apps/server/test/broker-env.test.ts`
- Docs:
  - create `docs/agentic_dev/platforms/accounts-and-secrets.md`, with the sections "The key", "The secret box" and "A lost or changed key", and add its index row;
  - in `AGENTS.md`, a line under Commands: `` `BROKER_SECRET_KEY` (32 bytes, base64) turns on broker accounts; see [accounts and secrets](docs/agentic_dev/platforms/accounts-and-secrets.md). ``

**Interfaces (Produces):**
```ts
// apps/server/src/wire/broker/secret-box.ts
export type SealPurpose = 'broker-secrets' | 'broker-token'
export interface SecretBox { seal(plain: string, purpose: SealPurpose): Promise<string>; open(sealed: string, purpose: SealPurpose): Promise<string> }
export function parseBrokerKey(text: string): Uint8Array | null     // strict /^[A-Za-z0-9+/]{43}=$/, 32 bytes
export function makeSecretBox(key: Uint8Array): SecretBox           // imports the CryptoKey lazily, once

// apps/server/src/wire/deps.ts
export interface EnvConfig { /* ...existing */ brokerSecretKey: Uint8Array | null }
```
The box:
- AES-256-GCM through `crypto.subtle`, with a fresh 12-byte nonce from `crypto.getRandomValues` for each seal.
- `additionalData` is the purpose's UTF-8 bytes.
- The output is `'v1:' + base64(nonce ‖ ciphertext with its tag)`.
- `open` throws `Error('sealed value unreadable')` for a missing `v1:`, a wrong key, the wrong purpose or a changed byte.

`parseEnv`:
- An unset or empty `BROKER_SECRET_KEY` gives `null`.
- A value that `parseBrokerKey` refuses is pushed to `missing`, so it lands in the `invalid environment:` list.

- [ ] **Step 1: Write the failing tests.**
  - `broker-secret-box.test.ts`:
    - "seal then open gives the text back, and two seals differ": the two outputs differ, and both start with `v1:`;
    - "the wrong purpose, a wrong key, a changed byte and a missing prefix all throw `sealed value unreadable`";
    - "parseBrokerKey accepts exactly 32 bytes in base64": `Buffer.alloc(32, 7).toString('base64')` is accepted with length 32, while 31 bytes, 33 bytes, URL-safe characters (`-`/`_`) and no padding all give `null`.
  - `broker-env.test.ts`, which builds the minimal environment the way `apps/server/test/wire.test.ts` does:
    - "unset gives null";
    - "a 32-byte key is decoded": `brokerSecretKey?.length` is `32`;
    - "a bad key is listed": `parseEnv({ ...base, BROKER_SECRET_KEY: 'short' })` throws `/invalid environment: .*BROKER_SECRET_KEY/`.

- [ ] **Step 2: Run** `bun test apps/server/test/broker-secret-box.test.ts apps/server/test/broker-env.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `secret-box.ts` and the `parseEnv` change**, then edit `docker-compose.yml`, `.env.example` and `README.md` as listed.

- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Then write the docs.

- [ ] **Step 5: Commit** `feat: BROKER_SECRET_KEY and an AES-256-GCM secret box`.

---

### Task 5: The two tables, the migration and the repositories

**Files:**
- Create: `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos-broker.ts`, `apps/server/src/domain/broker/repo-types.ts`
- Modify:
  - `apps/server/src/db/schema.ts`: `export * from './schema-broker'`;
  - `apps/server/src/db/repos.ts`: `...getBrokerRepos(db)` in the `getRepos` return;
  - generated: `apps/server/db/migrations/0056_broker_accounts.sql`, its snapshot and `apps/server/db/migrations/meta/_journal.json`.
- Test: `apps/server/test/migration-sql-broker-accounts.test.ts`, `apps/server/test/db-broker-repos.test.ts`
- Docs:
  - create `docs/agentic_dev/platforms/tables.md` (the tables, `settings_json`, the instants, the repositories) and add its index row;
  - in `docs/agentic_dev/shared/migrations-2.md`: a section `## 0056: broker accounts and symbols`, noting that it is generated with no hand edit and pinned by the new test;
  - in `docs/agentic_dev/shared/timestamps.md`: `apps/server/src/db/repos-broker.ts` (`getBrokerRepos`) among the writers and readers;
  - in `AGENTS.md`: `broker_accounts` and `broker_symbols` in the shared tables list.

**Interfaces (Produces):**
```ts
// apps/server/src/domain/broker/repo-types.ts (no @st/brokers import: Task 5 runs beside Task 1's consumers)
export interface AccountSettings { fields: Record<string, string>; secretKeys: string[] }
export interface BrokerAccountRow {
  id: number; nickname: string; platform: string; accountLast4: string; secretsEnc: string
  settings: AccountSettings; lastCheck: unknown | null; lastCheckAt: number | null; createdAt: number; updatedAt: number   // instants in epoch ms
}
export interface NewBrokerAccount { nickname: string; platform: string; accountLast4: string; secretsEnc: string; settings: AccountSettings }
export interface BrokerAccountPatch { nickname?: string; accountLast4?: string; secretsEnc?: string; settings?: AccountSettings; clearToken?: boolean; clearCheck?: boolean }
export const NICKNAME_UNIQUE = 'broker_accounts_nickname_unique'
export interface BrokerAccountRepo {
  list(): Promise<BrokerAccountRow[]>                       // by id
  get(id: number): Promise<BrokerAccountRow | null>
  insert(row: NewBrokerAccount): Promise<number>             // a taken nickname throws the driver's duplicate-key error
  update(id: number, patch: BrokerAccountPatch): Promise<boolean>   // sets updated_at = now(); false when no row
  remove(id: number): Promise<boolean>
  getToken(id: number): Promise<{ tokenEnc: string; expiresAt: number } | null>
  putToken(id: number, tokenEnc: string, expiresAt: number): Promise<void>
  clearToken(id: number): Promise<void>
  putCheck(id: number, check: unknown): Promise<number | null>      // JSON and last_check_at = now(); answers the stored instant, null when no row
}
export interface BrokerSymbolRepo {
  get(platform: string, ticker: string): Promise<{ orderExchange: string; priceExchange: string; resolvedAt: number } | null>
  put(platform: string, ref: { ticker: string; orderExchange: string; priceExchange: string }): Promise<void>   // upsert, resolved_at = now()
}

// apps/server/src/db/repos-broker.ts
export function getBrokerRepos(db: DbOrTx): { brokerAccountRepo: BrokerAccountRepo; brokerSymbolRepo: BrokerSymbolRepo }
```
The schema (`mysqlTable`, with timestamps in `{ mode: 'string' }` as in `apps/server/src/db/schema-split-calendar.ts`):
- `broker_accounts`:
  - `id` int auto-increment primary key;
  - `nickname` varchar(64) not null, with `uniqueIndex('broker_accounts_nickname_unique')`;
  - `platform` varchar(16) not null;
  - `account_last4` char(4) not null;
  - `secrets_enc` text not null;
  - `settings_json` text not null;
  - `token_enc` text, null;
  - `token_expires_at` timestamp, null;
  - `last_check_json` text, null;
  - `last_check_at` timestamp, null;
  - `created_at` and `updated_at` timestamp, not null, `defaultNow()`.
- `broker_symbols`:
  - `platform` varchar(16) and `ticker` varchar(16), together `primaryKey({ columns: [platform, ticker] })`;
  - `order_exchange` varchar(8) and `price_exchange` varchar(8), not null;
  - `resolved_at` timestamp, not null, `defaultNow()`.

How the repository handles instants and JSON:
- It writes instants with `sql\`now()\`` or `sql\`from_unixtime(${Math.floor(ms / 1000)})\``, and reads them with `unix_timestamp(col) * 1000`, as `apps/server/src/db/repos-split-calendar.ts` does.
- `settings_json` and `last_check_json` are `JSON.stringify`'d and `JSON.parse`'d in the repository.

- [ ] **Step 1: Write the failing tests.**
  - `migration-sql-broker-accounts.test.ts`, test "the broker_accounts migration creates the two tables and nothing else": the glob `*_broker_accounts.sql` matches exactly one file. Its statements (split on `--> statement-breakpoint`) are exactly the generated `CREATE TABLE \`broker_accounts\``, `CREATE TABLE \`broker_symbols\`` and the unique index, pinned verbatim in Step 4 after generating. The journal has one entry whose tag ends with `_broker_accounts`, and its `when` is greater than that of the entry before it. Nothing is asserted about the last entry, so PR 2's migration can follow it.
  - `db-broker-repos.test.ts` (with `describeIf`, `getDb` and `applyMigrations`, as `apps/server/test/db-settings-repo.test.ts` does; each test deletes both tables' rows first):
    - "insert, get and list round-trip": `settings` and `accountLast4` come back equal; `createdAt` is within 5 s of `Date.now()`; `lastCheck` and `lastCheckAt` are `null`;
    - "a taken nickname is a duplicate key": `isDuplicateKey(e, NICKNAME_UNIQUE)` is `true`;
    - "the token round-trip":
      - `putToken(id, 'v1:x', 1_798_000_000_000)`, then `getToken` gives `{ tokenEnc: 'v1:x', expiresAt: 1_798_000_000_000 }`;
      - `clearToken`, then `getToken` gives `null`;
    - "update with clearToken and clearCheck nulls the four columns and moves updated_at";
    - "putCheck stores JSON and answers the stored instant": the answer equals `(await get(id))!.lastCheckAt`; `lastCheck` deep-equals `{ ok: true, usdOrderable: '1' }`; with no row, the answer is `null`;
    - "remove answers false the second time";
    - "symbols upsert": two `put`s for `('meritz', 'TQQQ')` leave one row, carrying the second exchange pair.

- [ ] **Step 2: Run** `bun test apps/server/test/migration-sql-broker-accounts.test.ts`. Expected: FAIL (no file).

- [ ] **Step 3: Write `schema-broker.ts` and the re-export, then run** `bun run --cwd apps/server db:generate --name broker_accounts`. Expected: `0056_broker_accounts.sql`. If PR 2 has landed first, the number is the next free one; the test does not care.

- [ ] **Step 4: Pin the generated statements** in the test, implement `repo-types.ts`, `repos-broker.ts` and the `getRepos` spread, then run `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-broker-repos.test.ts apps/server/test/migration-sql-broker-accounts.test.ts`. Expected: PASS.

- [ ] **Step 5: Run** `bun test`, `bun run typecheck` and the DB suite. Then write the docs.

- [ ] **Step 6: Commit** `feat: broker_accounts and broker_symbols with their repositories`.

---

### Task 6: Meritz reads, symbol resolution, the check and `meritzPlatform`

**Files:**
- Create: `packages/brokers/src/meritz/codes.ts`, `packages/brokers/src/meritz/reads.ts`, `packages/brokers/src/meritz/prices.ts`, `packages/brokers/src/meritz/session.ts`
- Modify:
  - `packages/brokers/src/registry.ts`: `defaultRegistry()` lists `meritzPlatform`;
  - `packages/brokers/src/index.ts`: exports `meritzPlatform`.
- Test:
  - `packages/brokers/test/meritz-codes.test.ts`, `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-check.test.ts`;
  - the fixtures `estimate.json`, `holdings-mixed.json`, `orders-today.json`, `orders-detail.json`, `reserved-orders.json`, `prices-aapl.json` and `prices-empty.json` in `packages/brokers/test/fixtures/meritz/`.
- Docs: sections in `docs/agentic_dev/platforms/meritz.md` for:
  - the code maps;
  - each read;
  - fractional and loan rows;
  - resolve;
  - the check and its live-prices probe;
  - Known limits: the account number is `unchecked` until PR 3; no 03:30 renewal yet; time strings are raw.

  Also a line in `docs/agentic_dev/platforms/interface-and-registry.md` saying that the default registry carries the full Meritz platform.

**Interfaces:**
- Consumes (Tasks 1 and 2): the types, `MeritzClient`, `makeMeritzClient`, `toMyriadths`, `toMyriadthsOrNull`, `toShares`, `BrokerError`.
- Produces:
```ts
// packages/brokers/src/meritz/codes.ts
export function orderTypeOf(asprTypeCode: string): OrderType | 'other'          // 1 market, 2 limit, 4 loo, 5 loc, 6 moo, 7 moc
export function reservationTypeOf(rsevAsprTpcd: string): OrderType | 'other'    // 1 limit, 2 market, 4 loo, 5 loc, 6 moo, 7 moc
export function sideOf(selnByovClcd: string): Side                              // '1' sell, '2' buy, else BrokerError('parse','bad-side')
export function orderKindOf(code: string): 'new' | 'modify' | 'cancel'          // 0/1/2, else parse error
export function reservationKindOf(code: string): ReservationState['kind']       // 1 normal, 2 period-remaining, 3 period, 4 day
export function submitAtOf(code: string): ReservationState['submitAt']          // 0 open, 1 close-10, 2 close-30, 3 open+30
export function orderStatusOf(r: { stat: string; shares: number; filled: number; cancelled: number }): OrderStatus
export function isoOf(yyyymmdd: string): ISODate                                // BrokerError('parse','bad-date') unless a real date
export function compactOf(d: ISODate): string                                   // '2026-12-21' -> '20261221'

// packages/brokers/src/meritz/reads.ts
export function readCash(c: MeritzClient): Promise<{ usdOrderable: bigint }>
export function readHoldings(c: MeritzClient): Promise<Holding[]>
export function readTodayOrders(c: MeritzClient): Promise<OrderState[]>
export function readExecutions(c: MeritzClient, ref: OrderRef): Promise<Execution[]>
export function readReservations(c: MeritzClient, from: ISODate, to: ISODate): Promise<ReservationState[]>

// packages/brokers/src/meritz/prices.ts
export const US_EXCHANGES: readonly { priceExchange: 'OQ' | 'NY' | 'AX'; orderExchange: '0537' | '0321' | '0066' }[]
export function probePrice(c: MeritzClient, ticker: string, priceExchange: string, delayed: boolean): Promise<boolean>
export function resolveSymbol(c: MeritzClient, ticker: string): Promise<SymbolRef | null>
export function livePricesKind(c: MeritzClient): Promise<'realtime' | 'delayed' | 'unknown'>

// packages/brokers/src/meritz/session.ts
export function openMeritz(account: AccountSecrets, deps: PlatformDeps): PlatformSession
export const meritzPlatform: Platform   // { info: MERITZ_INFO, open: openMeritz }
```
The rules:
- **`readCash`**: `get('/trading/v1/overseas/orders/estimate', { intg_marg_iqry_yn: 'N' })`. Takes `toMyriadths(oder_crnc_oder_able_camt)` from the `data` row whose `crcd === 'USD'`. With no USD row, the answer is `0n` and the line `cash: no USD row` is logged.
- **`readHoldings`**: `pages('/accounts/v1/me/overseas/holdings', {})`.
  - The rows are grouped by (`ovrs_stck_symb_iscd`, `rmnd_clcd`); `rmnd_clcd` maps `1` to normal, `2` to fractional and `3` to loan. A row with any other `rmnd_clcd` is skipped and logged.
  - `shares` and `sellable` are the sums of the whole parts of `rmnd_dqty` and `seln_able_dqty`, and `fraction` is true when any quantity had a remainder.
  - `orderExchange` is `ovrs_exch_vndr_idno`.
- **`readTodayOrders`**: `pages('/trading/v1/overseas/orders/today', {})`.
  - `ref`: `orderNo` is `String(oder_no)`, `orderDate` is `isoOf(oder_date)`.
  - `originalOrderNo` is `null` when `orgl_oder_no` is `0`, `''` or absent.
  - `price` is `null` for the market types (`market`, `moo`, `moc`), and otherwise `toMyriadths(ovrs_stck_oder_prc)`.
  - `avgFillPrice` is `toMyriadths(cntg_crnc_prc)` when the filled shares are above 0, else `null`.
  - `filledAmount` is `toMyriadthsOrNull(cntg_camt) ?? 0n`, and `fee` is `toMyriadthsOrNull(oder_cfee) ?? 0n`.
  - `refusal` is `ovrs_stck_rfus_reas`, or `null` when it is empty. `placedAt` is `oder_exec_ymdh`, as given.
  - Status, in order:
    1. stat `1`, `2` or `4` gives `refused`;
    2. stat `3` gives `cancelled`;
    3. `cncl_cnfr_qty > 0` gives `cancelled`;
    4. `cntg_qty === odqt` gives `filled`;
    5. `cntg_qty > 0` gives `partly`;
    6. anything else is `open`.
- **`readExecutions`**: `pages('/trading/v1/overseas/orders/detail', { oder_sta_date: compactOf(ref.orderDate), oder_no: ref.orderNo })`.
  - Keeps only the rows with `Number(cntg_no) > 0`.
  - The fields: `execNo` is `String(cntg_no)`, the shares come from `cntg_dqty`, `price` from `cntg_crnc_prc`, `amount` from `cntg_camt`, and `filledAt` is `cntg_ymdh`, as given.
- **`readReservations`**: `pages('/trading/v1/overseas/reserved-orders', ...)` with:
  - `{ iqry_sta_date: compactOf(from), iqry_fin_date: compactOf(to), seln_byov_clcd: '0', iqry_cls_code: '1', iqry_idnt_clcd: '0', oder_rsev_cls_code: '0' }`.

  Its fields:
  - `ref` is `{ reservationNo: String(rsev_acpt_srno), date: isoOf(rsev_acpt_date) }`;
  - `price` is `null` for the market types;
  - `cancelled` is `rsev_cncl_yn === 'Y'`, and `cancellable` is `cncl_able_yn === 'Y'`;
  - `shares` comes from `odqt`, `filledShares` from `acml_cntg_qty`;
  - `firstDay` and `lastDay` come from `oder_sta_date` and `oder_fin_date`.
- **`probePrice`**:
  - sends `get('/market/v1/overseas/prices', { mrkt_div_code: 'OV', mrkt_cls_code: priceExchange, iscd: ticker, dely_rltm_cls_code: delayed ? '1' : '0' })`;
  - answers `true` when `data.iscd` is a non-empty string;
  - answers `false` on an empty `iscd` or a `refused` BrokerError;
  - rethrows the other kinds.
- **`resolveSymbol`** probes `OQ`, `NY`, then `AX`, with `delayed: true`, and answers the first hit, or `null`. The ticker is upper-cased and trimmed.
- **`livePricesKind`**: `probePrice(c, 'AAPL', 'OQ', false)` true gives `realtime`. Otherwise, if the probe with `delayed: true` is true, it gives `delayed`; otherwise `unknown`.
- **`check()`** runs `readCash`, `readHoldings` and `livePricesKind`, in that order. The first read fetches the token, so a refused login surfaces there, before any read is sent.
  - It answers `{ ok: true, accountNumber: 'unchecked', usdOrderable, holdings: <distinct tickers whose shares > 0 or fraction>, prices }`.
  - A BrokerError maps to `{ ok: false, reason, code, detail }`: `login`, `unreachable` and `refused` map to the same reason, and `parse` maps to `unexpected`. The detail is the masked message, cut to 300 characters.
  - Any other throw is `unexpected` with code `error`.

- [ ] **Step 1: Write the failing tests.** The fixtures come from the MCP's `example_response` for each api_type, changed as follows:
  - `holdings-mixed.json`:
    - an AAPL normal row (`rmnd_dqty: '10.0000000000'`, `seln_able_dqty: '8.0000000000'`, `ovrs_exch_vndr_idno: '0537'`);
    - an AAPL fractional row (`rmnd_dqty` and `seln_able_dqty` both `'0.2500000000'`, vendor `0537`);
    - a TQQQ loan row (`rmnd_dqty` and `seln_able_dqty` both `'3.0000000000'`, vendor `0537`);
  - `orders-today.json`, four rows:
    - a filled LOC buy (`aspr_type_code: '5'`, `odqt: 10`, `cntg_qty: 10`, `ovrs_stck_oder_prc: '50.12340000'`, `cntg_crnc_prc: '50.1000'`, `cntg_camt: '501.00'`, `oder_cfee: '0.25'`, `oder_no: 1234`, `oder_date: '20261221'`);
    - a partly filled limit sell;
    - a refused order (stat `'1'`, with a refusal text);
    - a market order with `odqt: 10.55`;
  - `orders-detail.json`: two executions (`cntg_no` 1 and 2) and one row with `cntg_no: 0`;
  - `reserved-orders.json`: one period-remaining LOC buy, close-10, `20261221`..`20261231`, `acml_cntg_qty: 3`, `cncl_able_yn: 'Y'`, `rsev_cncl_yn: 'N'`;
  - `prices-aapl.json`: `data.iscd: 'AAPL'`; `prices-empty.json`: `data.iscd: ''`, `prpr: '0'`.

  The tests:
  - `meritz-codes.test.ts`: tables of input and expected values, one per map, covering every listed code and one unknown (`'8'` gives `'other'` for the type maps; a parse error for side and kind). `orderStatusOf` has one case per rule in order, including stat `3` with filled shares, which gives `cancelled`. `isoOf('20260230')` throws `bad-date`.
  - `meritz-reads.test.ts`:
    - "cash reads the USD row with intg_marg_iqry_yn=N": the URL search contains `intg_marg_iqry_yn=N`, and the result is the USD row in myriadths;
    - "fractional and loan rows" (Review Focus 5): the holdings are:
      ```ts
      expect(h).toEqual([
        { ticker: 'AAPL', orderExchange: '0537', kind: 'normal', shares: 10, sellable: 8, fraction: false },
        { ticker: 'AAPL', orderExchange: '0537', kind: 'fractional', shares: 0, sellable: 0, fraction: true },
        { ticker: 'TQQQ', orderExchange: '0537', kind: 'loan', shares: 3, sellable: 3, fraction: false },
      ])
      ```
      The market order of `orders-today.json` comes back with `shares: 10`, `fraction: true` and `price: null`;
    - "today's orders map type, status, money and refs": the LOC buy is:
      ```ts
      expect(o[0]).toMatchObject({ ref: { orderNo: '1234', orderDate: '2026-12-21' }, originalOrderNo: null, side: 'buy', type: 'loc', kind: 'new', status: 'filled', price: 501_234n, avgFillPrice: 501_000n, filledAmount: 5_010_000n, fee: 2_500n })
      ```
      The refused row has `status: 'refused'` and its refusal text;
    - "executions skip cntg_no 0 and send the compact date": two executions; the URL has `oder_sta_date=20261221&oder_no=1234`;
    - "reservations send the query and map the row": the URL search contains each of the six parameters above. The row matches:
      ```ts
      { kind: 'period-remaining', submitAt: 'close-10', type: 'loc', firstDay: '2026-12-21', lastDay: '2026-12-31', filledShares: 3, cancellable: true, cancelled: false }
      ```
  - `meritz-check.test.ts`, through `meritzPlatform.open!(secrets, fakeDeps(...))`:
    - "a working account": the routes are token, estimate, holdings-mixed, then `prices-aapl.json` for `dely_rltm_cls_code=0`. The check is `{ ok: true, accountNumber: 'unchecked', usdOrderable: <fixture>, holdings: 2, prices: 'realtime' }`;
    - "delayed prices": `dely_rltm_cls_code=0` answers a 500 `IGW50002` and `=1` answers `prices-aapl.json`, giving `prices: 'delayed'`;
    - "unknown prices": both answer `prices-empty.json`;
    - "a refused login": the token answers a 500 `EGW00103`, giving `{ ok: false, reason: 'login', code: 'EGW00103' }`, and no read is sent;
    - "unreachable": the estimate throws a `TypeError`, giving `reason: 'unreachable'`;
    - "resolve":
      - `OQ` empty and `NY` with `iscd: 'KO'` give `{ ticker: 'KO', orderExchange: '0321', priceExchange: 'NY' }`, with every probe sent with `dely_rltm_cls_code=1`;
      - all three empty give `null`;
    - "the default registry opens Meritz": `defaultRegistry().get('meritz')?.open` is a function.

- [ ] **Step 2: Run** `bun test packages/brokers/test/meritz-codes.test.ts packages/brokers/test/meritz-reads.test.ts packages/brokers/test/meritz-check.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `codes.ts`, `reads.ts`, `prices.ts` and `session.ts`**, then the registry and index changes. Each file stays under 200 lines. `openMeritz` builds one `makeMeritzClient` for each session.

- [ ] **Step 4: Run** `bun test packages/brokers` (PASS), then `bun test` and `bun run typecheck`. Then write the docs.

- [ ] **Step 5: Commit** `feat: Meritz reads, symbol resolution and the account check`.

---

### Task 7: The token store, the sessions and the accounts service

**Files:**
- Create:
  - `apps/server/src/domain/broker/check-wire.ts`;
  - `apps/server/src/domain/broker/account-input.ts`;
  - `apps/server/src/domain/broker/symbols.ts`;
  - `apps/server/src/wire/broker/token-store.ts`, `apps/server/src/wire/broker/sessions.ts`, `apps/server/src/wire/broker/accounts.ts`;
  - the test helper `apps/server/test/broker-fakes.ts`, with two exports:
    - `makeBrokerRepoFake`: an in-memory `BrokerAccountRepo` that throws `Object.assign(new Error('dup ' + NICKNAME_UNIQUE), { code: 'ER_DUP_ENTRY' })` on a taken nickname;
    - `makeSymbolRepoFake`: an in-memory `BrokerSymbolRepo`.
- Test: `apps/server/test/broker-account-input.test.ts`, `apps/server/test/broker-token-store.test.ts`, `apps/server/test/broker-accounts.test.ts`, `apps/server/test/broker-accounts-edit.test.ts`, `apps/server/test/broker-symbols.test.ts`
- Docs: a section "The symbol cache" in `docs/agentic_dev/platforms/tables.md`, and these sections in `docs/agentic_dev/platforms/accounts-and-secrets.md`:
  - what is sealed (the account number and the secret fields) and what stays plain (`settings_json`);
  - the input rules;
  - one token for each account;
  - one session for each account;
  - edit rules (blank keeps; a credential change clears the token and the check);
  - the unique app key;
  - the removal check;
  - Test connection storing its result.

**Interfaces:**
- Consumes: from Tasks 1 and 3, `Registry`, `PlatformSession`, `PlatformInfo`, `AccountCheck`, `TokenStore`, `SymbolRef`, `makeFakeBroker` and `fakePlatform` (in the tests); from Task 4, `SecretBox`; from Task 5, `BrokerAccountRepo`, `BrokerSymbolRepo`, `BrokerAccountRow`, `AccountSettings`, `NICKNAME_UNIQUE`.
- Produces:
```ts
// apps/server/src/domain/broker/symbols.ts (PR 3 calls it when a run is created)
export function resolveCached(
  deps: { symbolRepo: BrokerSymbolRepo; platform: string; session: Pick<PlatformSession, 'resolve'> },
  ticker: string,
): Promise<SymbolRef | null>   // the cached row when present; otherwise session.resolve, storing a hit; a miss (null) is never cached

// apps/server/src/domain/broker/check-wire.ts
export type CheckWire =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: string; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: 'login' | 'unreachable' | 'refused' | 'unexpected' | 'secrets-unreadable'; code: string; detail: string }
export function toCheckWire(check: AccountCheck): CheckWire
export function readCheckWire(stored: unknown): CheckWire | null      // null for anything not of that shape

// apps/server/src/domain/broker/account-input.ts
export interface AccountInput { nickname?: string; accountNumber?: string; platform?: PlatformId; credentials: Record<string, string> }
export type InputRefusal =
  | { error: 'invalid-nickname' | 'invalid-platform' | 'invalid-account-number' | 'immutable-field' }
  | { error: 'invalid-credential'; field: string }
export function parseAccountInput(
  body: unknown,
  target: { mode: 'add'; platforms: readonly PlatformInfo[] } | { mode: 'edit'; info: PlatformInfo },
): AccountInput | InputRefusal

// apps/server/src/wire/broker/token-store.ts
export function makeTokenStore(deps: { repo: BrokerAccountRepo; box: SecretBox; accountId: number; log: (line: string) => void }): TokenStore

// apps/server/src/wire/broker/sessions.ts
export class SecretsUnreadable extends Error {}
export interface BrokerSessions { session(account: BrokerAccountRow): Promise<PlatformSession>; drop(accountId: number): void }
export function makeBrokerSessions(deps: {
  repo: BrokerAccountRepo; registry: Registry; box: SecretBox
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; log: (line: string) => void
}): BrokerSessions

// apps/server/src/wire/broker/accounts.ts
export interface PlatformWire { id: PlatformId; credentials: CredentialField[] }
export interface AccountWire {
  id: number; nickname: string; platform: string; accountLast4: string
  fields: Record<string, string>; hasSecret: Record<string, boolean>
  lastCheck: CheckWire | null; lastCheckAt: string | null; createdAt: string; updatedAt: string   // ISO instants
}
export interface AccountsListWire { storable: boolean; platforms: PlatformWire[]; accounts: AccountWire[] }
export class BrokerAccountError extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly code: string, readonly extra: Record<string, unknown> = {})
}
export interface BrokerAccountsDeps {
  repo: BrokerAccountRepo; registry: Registry; box: SecretBox | null
  fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; log: (line: string) => void
  runsUsing: (accountId: number) => Promise<{ id: number; name: string }[]>
}
export interface BrokerAccounts {
  readonly storable: boolean
  list(): Promise<AccountsListWire>
  add(body: unknown): Promise<AccountWire>
  edit(id: number, body: unknown): Promise<AccountWire>
  remove(id: number): Promise<void>
  test(id: number): Promise<{ check: CheckWire; checkedAt: string }>
}
export function makeBrokerAccounts(deps: BrokerAccountsDeps): BrokerAccounts
```
The rules:
- **Input** (`parseAccountInput`):
  - `nickname`: trimmed, 1 to 64 characters, no control characters. Required on add; optional on edit.
  - `platform`, on add: required, and must be a listed platform with `orders !== null`, so `mpop` is refused with `invalid-platform`. On edit, any `platform` key gives `immutable-field`.
  - `accountNumber`: hyphens and spaces are stripped, then `^\d{6,20}$`. Required on add. On edit, absent or `''` keeps the stored number.
  - `credentials` must be an object of strings, each trimmed. A key the platform does not list gives `invalid-credential` naming that key.
    - On add, every listed field is required and non-empty.
    - On edit, absent or `''` keeps the stored value.
    - A value longer than `maxLength` gives `invalid-credential`.
- **Storage.**
  - `secrets_enc` is `seal(JSON.stringify({ accountNumber, credentials: <secret fields only> }), 'broker-secrets')`.
  - `settings_json` is `{ fields: <non-secret fields>, secretKeys: <the secret keys stored> }`.
  - `account_last4` is the number's last 4 digits.
  - The session's `AccountSecrets` is `{ accountNumber, credentials: { ...fields, ...secrets } }`.
- **The token store.**
  - `get()` opens `token_enc` with the purpose `'broker-token'`. A failed open logs `token unreadable` and answers `null`.
  - `put()` seals and stores the token with its expiry; `clear()` nulls both columns.
- **Sessions.**
  - Each account id gets one session, cached until `drop(id)`.
  - Its `PlatformDeps.log` prefixes `account <id>: `, and its token store is `makeTokenStore`.
  - A failed open of `secrets_enc` throws `SecretsUnreadable`.
  - A platform with no `open` throws `Error('platform <id> has no orders half')`.
- **The service.**
  - **Every write but remove**, and `test`, needs `box`; without it they throw `BrokerAccountError(409, 'broker-key-missing')`.
  - **`list()`** works without the key and never opens `secrets_enc`. It answers:
    - `storable: box !== null`;
    - `platforms`: `registry.withOrders()`, mapped to `{ id, credentials }`;
    - `hasSecret`: `true` for each key in `secretKeys`;
    - `lastCheck` through `readCheckWire`.
  - **`add`:**
    - The input is parsed first; a refusal throws `BrokerAccountError(400, <error>, { field })`.
    - Every `unique` field is compared with the same field of the other accounts of the platform. Rows that cannot be opened are skipped and logged. A match is 409 `credential-taken`, with `field`.
    - A taken nickname is 409 `nickname-taken`, through `isDuplicateKey(e, NICKNAME_UNIQUE)`.
  - **`edit`:**
    - An unknown id is 404 `not-found`.
    - Blank fields keep their stored values. When a blank secret must be kept but `secrets_enc` cannot be opened, the edit is 409 `secrets-unreadable`. An edit that supplies every secret field re-seals without opening the old value.
    - A changed `unique` field goes through the same comparison as on add.
    - A changed secret field or a changed `macAddress` sets `clearToken` and `clearCheck`; a changed account number sets `clearCheck`.
    - It calls `sessions.drop(id)`.
  - **`remove`:**
    - An unknown id is 404.
    - When `runsUsing(id)` is not empty, it is 409 `account-in-use`, with `{ runs }`.
    - Otherwise it deletes the row and calls `drop`.
  - **`test`:**
    - An unknown id is 404.
    - `SecretsUnreadable` gives the check `{ ok: false, reason: 'secrets-unreadable', code: 'secrets', detail: '' }`, and no platform call is made.
    - Otherwise it runs `session.check()`. A throw from `check` is mapped to `{ ok: false, reason: 'unexpected', code: 'error', detail: <masked message, at most 300 characters> }`.
    - In every case it stores the check through `putCheck` and answers `{ check, checkedAt: new Date(<putCheck answer>).toISOString() }`.
  - **Logging:** each write logs one line: `account <id> added|edited|removed|tested <ok|reason>`. A line never holds a value from `credentials` or the full number.

- [ ] **Step 1: Write the failing tests.** They use `makeBrokerRepoFake()`, `makeSecretBox(<32 bytes>)`, `makeRegistry([fakePlatform(broker), mpopPlatform])` and a fake clock.
  - `broker-account-input.test.ts`, one case per rule:
    - `'12-3456 78'` becomes `'12345678'`;
    - `'12345'` gives `invalid-account-number`;
    - `{ platform: 'mpop' }` on add gives `invalid-platform`;
    - a platform on edit gives `immutable-field`;
    - `credentials: { other: 'x' }` gives `{ error: 'invalid-credential', field: 'other' }`;
    - an `appKey` of 257 characters gives `invalid-credential`;
    - a blank `appSecret` on add gives `invalid-credential`;
    - a blank `appSecret` on edit is kept, which means it is absent from `credentials`;
    - a 65-character nickname gives `invalid-nickname`.
  - `broker-token-store.test.ts`:
    - "put then get round-trips through the box, and the stored text is sealed": `token_enc` starts with `v1:` and does not contain the token;
    - "clear nulls it";
    - "a token sealed under another key reads as null and logs `token unreadable`".
  - `broker-accounts.test.ts`:
    - "add stores sealed secrets and answers no secret":
      - the answer is `{ nickname: 'Main US', platform: 'meritz', accountLast4: '5678', fields: { macAddress: '00-11-22-33-44-55' }, hasSecret: { appKey: true, appSecret: true }, lastCheck: null }`;
      - `JSON.stringify(answer)` contains neither `'12345678'`, nor the app key, nor the app secret;
      - the repository's `secretsEnc` starts with `v1:`;
    - "list works without opening secrets": with the fake's stored `secretsEnc` replaced by `'v1:garbage'`, `list()` still answers the account;
    - "a box with another key" (Review Focus 2):
      - a service built over the same repository with a different box: `test(id)` stores and answers `reason: 'secrets-unreadable'`, and `broker.calls` is empty;
      - `edit(id, { credentials: { appSecret: 'NEW-SECRET-xyz123' } })` throws 409 `secrets-unreadable`;
      - an edit with both `appKey` and `appSecret` and the account number succeeds, after which `test(id)` is `ok: true`;
    - "no key": `storable` is false; `add` throws 409 `broker-key-missing`; `list` and `remove` work;
    - "test stores the check and answers the stored instant": `check` is `{ ok: true, usdOrderable: '1234567', ... }`, `checkedAt` equals the ISO of the repository's `lastCheckAt`, and `list()` shows the same check;
    - "a failing platform" (Review Focus 3): `broker.seed.fail = 'unreachable'` gives `check.reason: 'unreachable'`, and `test` resolves;
    - "a check that throws is stored as unexpected": a platform whose `check` rejects `new Error('boom APPKEY-1234567890')` gives `reason: 'unexpected'`, with a detail that does not contain `APPKEY-1234567890`;
    - "the same app key twice is refused": 409 `credential-taken`, `extra.field === 'appKey'`;
    - "a taken nickname": 409 `nickname-taken`;
    - "remove is refused while a run uses the account": `runsUsing` answers `[{ id: 7, name: 'TQQQ IB' }]`, giving 409 `account-in-use` with `extra.runs` equal to that list; the row stays.
  - `broker-accounts-edit.test.ts`:
    - "a blank secret keeps the stored value": after an edit with only `nickname`, the session's `AccountSecrets` (recorded in `broker.opened`) still carries the old `appKey`;
    - "a new app key clears the token and the check": the repository's `getToken(id)` is `null`, and `lastCheck` is `null`;
    - "a nickname change keeps the token";
    - "edit drops the cached session": the next `test` opens a new session (`broker.opened.length` goes from 1 to 2);
    - "edit of an unknown id is 404".
  - `broker-symbols.test.ts`, with `makeSymbolRepoFake()` and a fake session that counts its `resolve` calls:
    - "a cached ticker is not resolved again": the second `resolveCached` call for `TQQQ` makes no `resolve` call;
    - "a hit is stored": `symbolRepo.get('meritz', 'TQQQ')` gives `{ orderExchange: '0537', priceExchange: 'OQ' }`;
    - "a miss is not cached": two calls for an unknown ticker make two `resolve` calls, and both answer `null`.

- [ ] **Step 2: Run** `bun test apps/server/test/broker-account-input.test.ts apps/server/test/broker-token-store.test.ts apps/server/test/broker-accounts.test.ts apps/server/test/broker-accounts-edit.test.ts apps/server/test/broker-symbols.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the six files and the two fakes.** `accounts.ts` stays under 300 lines; a helper module beside it, `apps/server/src/wire/broker/accounts-seal.ts` (`sealAccount`, `openAccount`), takes the sealing out if it does not fit.

- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Then write the docs.

- [ ] **Step 5: Commit** `feat: the broker accounts service with sealed secrets, tokens and sessions`.

---

### Task 8: The routes and the wiring

**Files:**
- Create: `apps/server/src/http/routes/broker-accounts.ts`
- Modify:
  - `apps/server/src/http/app.ts`: `HttpDeps.brokerAccounts?: BrokerAccounts`, and `app.route('/api', brokerAccountsRouter(deps))` after `splitCalendarRouter`;
  - `apps/server/src/main.ts`: one `brokerAccounts: makeBrokerAccounts({...})` entry in `createApp({...})`.
- Test: `apps/server/test/http-broker-accounts.test.ts`, `apps/server/test/http-broker-accounts-secrets.test.ts`
- Docs: create `docs/agentic_dev/platforms/routes.md` (each route, its answers and errors), with its index row.

**Interfaces:**
- Consumes: from Task 7, `BrokerAccounts`, `BrokerAccountError`, `makeBrokerAccounts`, `makeBrokerRepoFake`; from Task 6, `defaultRegistry`, `meritzPlatform`; from Task 4, `makeSecretBox`; `parseId` (`apps/server/src/http/params.ts`); `makeFakes`, `makeDeps` and `loginAs` (`apps/server/test/http-fakes.ts`).
- Produces: `brokerAccountsRouter(deps: HttpDeps): Hono`. The routes, all behind the session login:

| Route | Answer |
| --- | --- |
| `GET /api/broker/accounts` | 200 `AccountsListWire` |
| `POST /api/broker/accounts` | 201 `AccountWire` |
| `PATCH /api/broker/accounts/:id` | 200 `AccountWire` |
| `DELETE /api/broker/accounts/:id` | 200 `{ ok: true }` |
| `POST /api/broker/accounts/:id/test` | 200 `{ check, checkedAt }`, also when the check failed |

  - Without `deps.brokerAccounts`, every route answers 503 `{ error: 'off' }`.
  - A `BrokerAccountError` answers its status with `{ error: code, ...extra }`.
  - An id that `parseId` refuses is 404 `{ error: 'not-found' }`.
  - The body is read with `c.req.json().catch(() => ({}))`.
- In `main.ts`, the wiring is:
  ```ts
  makeBrokerAccounts({
    repo: repos.brokerAccountRepo, registry: defaultRegistry(),
    box: env.brokerSecretKey ? makeSecretBox(env.brokerSecretKey) : null,
    fetch, now: Date.now, sleep: Bun.sleep,
    log: (l) => console.log(`[broker] ${l}`),
    runsUsing: async () => [],
  })
  ```
  PR 3 replaces `runsUsing` with its run join.

- [ ] **Step 1: Write the failing tests.** Build the app as `createApp({ ...makeDeps(f), brokerAccounts })`.
  - `http-broker-accounts.test.ts`, with the fake platform:
    - "needs the login": `GET` without auth gives 401;
    - "off without the service": the five routes give 503 `{ error: 'off' }`;
    - "the life of an account":
      1. `POST` (201);
      2. `GET` lists it, and `platforms` is `[{ id: 'meritz', credentials: [...] }]`, with no mpop;
      3. `POST /:id/test` gives 200 with `check.ok: true`;
      4. `PATCH` the nickname (200);
      5. `DELETE` (200), after which `GET` lists none.
    - "refusals":
      - a bad account number gives 400 `invalid-account-number`;
      - a `PATCH` with a platform gives 400 `immutable-field`;
      - a second account with the same nickname gives 409 `nickname-taken`;
      - `PATCH /api/broker/accounts/0x1` and `/99` give 404 `not-found`;
      - a `DELETE` with `runsUsing` busy gives 409, with `runs`;
    - "no key" (Review Focus 2), with `box: null`:
      - `GET` gives 200 `storable: false`;
      - `POST` gives 409 `broker-key-missing`;
      - `POST /:id/test` gives 409 `broker-key-missing`.
  - `http-broker-accounts-secrets.test.ts`, test "a Meritz answer echoing the secrets leaves no trace" (Review Focus 1):
    - The service is `makeBrokerAccounts` over `makeBrokerRepoFake()`, with `log: (l) => console.log(l)` so its lines reach the capture, and the registry `makeRegistry([meritzPlatform, mpopPlatform])`. Its injected `fetch` answers:
      - the token request succeeds with `access_token: 'TOKEN-AAAAAAAA-0001'`;
      - every read answers HTTP 500 `{ rsp_cd: 'IGW00000', rsp_msg: 'APPKEY-1234567890 SECRET-abcdefghijk TOKEN-AAAAAAAA-0001 12345678' }`.
    - The run: add an account with these secrets and account number `12345678`, then `POST /:id/test`, then `GET`.
    - While it runs, `console.log`, `console.error` and `console.warn` are captured.
    - None of the four strings appears in:
      - any response text;
      - the repository's `lastCheck` JSON;
      - any captured console line.

      The account number is the exception: it may appear only as `5678`.
    - The test answer is 200, with `check.reason: 'refused'` and `check.code: 'IGW00000'`.

- [ ] **Step 2: Run** `bun test apps/server/test/http-broker-accounts.test.ts apps/server/test/http-broker-accounts-secrets.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the router, the `HttpDeps` field, the mount and the `main.ts` entry.** `main.ts` stays under 300 lines.

- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, and `bun test apps/server/test/main-boot-order.test.ts` (unchanged and passing). Then write `routes.md`.

- [ ] **Step 5: Commit** `feat: the broker accounts routes, wired in main`.

---

### Task 9: The web: client, Accounts section, dialogs and catalogs

**Files:**
- Create:
  - `apps/web/src/api.broker.types.ts`, `apps/web/src/api.broker.ts`;
  - `apps/web/src/components/broker/accountLine.ts`, `apps/web/src/components/broker/AccountsSection.tsx`, `apps/web/src/components/broker/AccountDialog.tsx`, `apps/web/src/components/broker/RemoveAccountDialog.tsx`;
  - the fixture `apps/web/src/testing/brokerAccounts.ts`.
- Modify:
  - `apps/web/src/api.call.ts`: add to `ApiErrorCode` each new code the union lacks: `invalid-nickname`, `invalid-platform`, `invalid-account-number`, `invalid-credential`, `immutable-field`, `nickname-taken`, `credential-taken`, `broker-key-missing`, `account-in-use`, `secrets-unreadable`, `not-found`;
  - `apps/web/src/pages/Settings.tsx`: `<AccountsSection />` in its own `<div className="mt-6">` after the split-calendar block;
  - `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`;
  - the stubs of `apps/web/src/pages/Settings.test.tsx`, `apps/web/src/pages/SettingsDecisions.test.tsx`, `apps/web/src/pages/SettingsInEffect.test.tsx` and `apps/web/src/pages/SettingsVisionTest.test.tsx` each gain `accountsRoute()`. An unmatched stub route answers 200 `[]`, which would show an alert, and `SettingsDecisions` asserts that there is none.
- Test:
  - `apps/web/src/api.broker.test.ts`;
  - `apps/web/src/components/broker/accountLine.test.ts`;
  - `apps/web/src/components/broker/AccountsSection.test.tsx`, `apps/web/src/components/broker/AccountDialog.test.tsx`;
  - `apps/server/test/broker-registry-catalog.test.ts`.
- Docs:
  - create `docs/agentic_dev/platforms/web.md` (the section, the dialogs, what is shown and sent), with its index row;
  - in `docs/agentic_dev/shared/settings.md`: a section `## The Accounts section` with one sentence and a link to `../platforms/web.md`;
  - in `AGENTS.md`: the repo map's components entry names `apps/web/src/components/broker`.

**Interfaces:**
- Consumes: the wire of Task 8 (`AccountsListWire`, `AccountWire`, `CheckWire`, `PlatformWire`), mirrored here as the web's own types; `call`, `ApiError`, `Http` (`apps/web/src/api.call.ts`); `getToken` (`apps/web/src/api.ts`); `Modal` with `alert`; `errorText(err, t, 'settings.accounts.err')`; `priceUsd`; `nyDateTime`; `installFetchStub`; `useT`; `useAsync`.
- Produces:
```ts
// apps/web/src/api.broker.types.ts
export type BrokerCheckDto =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: string; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: 'login' | 'unreachable' | 'refused' | 'unexpected' | 'secrets-unreadable'; code: string; detail: string }
export interface BrokerCredentialFieldDto { key: string; labelKey: string; secret: boolean; maxLength: number; unique: boolean }
export interface BrokerPlatformDto { id: string; credentials: BrokerCredentialFieldDto[] }
export interface BrokerAccountDto { id: number; nickname: string; platform: string; accountLast4: string; fields: Record<string, string>; hasSecret: Record<string, boolean>; lastCheck: BrokerCheckDto | null; lastCheckAt: string | null; createdAt: string; updatedAt: string }
export interface BrokerAccountsDto { storable: boolean; platforms: BrokerPlatformDto[]; accounts: BrokerAccountDto[] }
export interface BrokerAccountInput { nickname?: string; platform?: string; accountNumber?: string; credentials: Record<string, string> }

// apps/web/src/api.broker.ts
export interface BrokerApi {
  list(): Promise<BrokerAccountsDto>
  add(input: BrokerAccountInput): Promise<BrokerAccountDto>
  edit(id: number, input: BrokerAccountInput): Promise<BrokerAccountDto>
  remove(id: number): Promise<void>
  test(id: number): Promise<{ check: BrokerCheckDto; checkedAt: string }>
}
export function createBrokerApi(http: Http, opts?: { getToken: () => string | null }): BrokerApi   // as createSplitCalendarApi
export const brokerApi: BrokerApi
// list() throws new ApiError(200, 'http-200') when the body fails isAccountsList

// apps/web/src/components/broker/accountLine.ts
export function accountLabel(a: BrokerAccountDto, t: Translate): string         // settings.accounts.label
export function checkLines(check: BrokerCheckDto, t: Translate): string[]       // ok: one line; failure: the reason line, then `check.detail` when `detail` is not empty

// apps/web/src/testing/brokerAccounts.ts
export function brokerAccount(over?: Partial<BrokerAccountDto>): BrokerAccountDto   // id 3, 'Main US', 'meritz', '5678', fields { macAddress: '00-11-22-33-44-55' }, hasSecret both true
export function accountsList(over?: Partial<BrokerAccountsDto>): BrokerAccountsDto  // storable true, the Meritz platform, [brokerAccount()]
export function accountsRoute(list?: BrokerAccountsDto): Route                      // { url: '/api/broker/accounts', json: list }
```
The UI:
- **The section** has the title, the intro, and a line for each account with:
  - the label (`account-<id>`);
  - its check lines and `checkedAt` or `neverChecked` (`account-check-<id>`);
  - the buttons Test (`account-test-<id>`), Edit (`account-edit-<id>`) and Remove (`account-remove-<id>`).

  Add is `accounts-add`, hidden when `storable` is false; the `noKey` note shows in its place. Test, Edit and Add are disabled when `storable` is false. Remove is not.
- **The dialog** (`Modal`) has these fields:
  - `account-nickname`;
  - `account-platform` (a `Select` of `platforms`, shown on add only);
  - `account-number` (on edit, empty, with the placeholder `dialog.accountNumberKeep`);
  - one `account-field-<key>` for each credential field, with `type="password"` and `autoComplete="off"` for secret ones. On edit, secret fields start empty, with the placeholder `dialog.secretKeep`; non-secret fields start with their value.
  - `account-save` sends the request.

  What is sent:
  - On add: every field.
  - On edit: `nickname`, plus every field that is non-empty and differs from the shown value. Empty secret fields and an empty account number are left out.

  A refusal shows `errorText(err, t, 'settings.accounts.err')` in an `ErrorNote`, and the dialog stays open.
- **Remove** opens `RemoveAccountDialog` (`Modal` with `alert`) with `removeTitle`, `removeBody` and the confirm button `removeConfirm`. A 409 `account-in-use` shows the error text and the names of `body.runs`, joined with `, `.

The catalog keys, placed in `localeCompare` order with the same placeholders in en and ko. The Korean must read naturally, except for the platform names, which are fixed: `platform.meritz` is `메리츠증권` and `platform.mpop` is `mPOP (스크린샷)`.

| Key | English |
| --- | --- |
| `platform.meritz` / `platform.mpop` | `Meritz` / `mPOP (screenshots)` |
| `settings.accounts.title` | `Accounts` |
| `settings.accounts.intro` | `Broker accounts the app reads cash, holdings and orders from. Secrets are stored encrypted and never shown again.` |
| `settings.accounts.noKey` | `Accounts cannot be stored: set BROKER_SECRET_KEY on the server and restart it.` |
| `settings.accounts.empty` | `No accounts yet.` |
| `settings.accounts.add` / `.edit` / `.remove` / `.test` | `Add account` / `Edit` / `Remove` / `Test connection` |
| `settings.accounts.label` | `{nickname} · {platform} · ****{last4}` |
| `settings.accounts.checkedAt` / `.neverChecked` | `Tested {at}` / `Not tested yet` |
| `settings.accounts.check.ok` | `Account number {account} · USD available {usd} · {holdings} holdings · Live prices {prices}` |
| `settings.accounts.check.account.match` / `.mismatch` / `.unchecked` | `matches` / `does not match` / `not checked until the first order notice` |
| `settings.accounts.check.prices.realtime` / `.delayed` / `.unknown` | `real-time` / `delayed` / `unknown` |
| `settings.accounts.check.fail.login` / `.unreachable` / `.refused` / `.unexpected` / `.secrets-unreadable` | `Login refused` / `The broker did not answer` / `The broker refused a read` / `The broker answered in an unexpected form` / `The stored credentials cannot be read with this BROKER_SECRET_KEY: enter them again` |
| `settings.accounts.check.detail` | `{code}: {detail}` |
| `settings.accounts.dialog.addTitle` / `.editTitle` | `Add account` / `Edit {nickname}` |
| `settings.accounts.dialog.nickname` / `.platform` / `.accountNumber` / `.save` | `Nickname` / `Platform` / `Account number` / `Save` |
| `settings.accounts.dialog.accountNumberKeep` / `.secretKeep` | `Leave empty to keep ****{last4}` / `Stored. Leave empty to keep it.` |
| `settings.accounts.field.meritz.appKey` / `.appSecret` / `.macAddress` | `App key` / `App secret` / `mac_address value` |
| `settings.accounts.removeTitle` / `.removeBody` / `.removeConfirm` | `Remove {nickname}?` / `Its stored credentials and token are deleted.` / `Remove` |
| `settings.accounts.err.invalid-nickname` | `Enter a nickname of at most 64 characters.` |
| `settings.accounts.err.invalid-platform` | `Choose a platform.` |
| `settings.accounts.err.invalid-account-number` | `Enter the account number: 6 to 20 digits.` |
| `settings.accounts.err.invalid-credential` | `Fill in every field, within its length.` |
| `settings.accounts.err.immutable-field` | `The platform of an account cannot change.` |
| `settings.accounts.err.nickname-taken` | `Another account has this nickname.` |
| `settings.accounts.err.credential-taken` | `Another account already uses this app key.` |
| `settings.accounts.err.broker-key-missing` | `BROKER_SECRET_KEY is not set on the server.` |
| `settings.accounts.err.account-in-use` | `Runs that are not closed use this account:` |
| `settings.accounts.err.secrets-unreadable` | `The stored secrets cannot be read: enter every secret field again.` |
| `settings.accounts.err.not-found` | `This account no longer exists.` |

- [ ] **Step 1: Write the failing tests.**
  - `apps/server/test/broker-registry-catalog.test.ts`, test "every registry label key and platform name is in both web catalogs": for each platform of `defaultRegistry().list()`, `platform.<id>` and each credential's `labelKey` are keys of `apps/web/src/i18n/en.json` and of `apps/web/src/i18n/ko.json`.
  - `api.broker.test.ts`:
    - "list sends the token and validates the body": `[]` rejects `ApiError` with code `http-200`;
    - "edit is PATCH with JSON";
    - "test is POST to /:id/test";
    - "a 409 keeps its body": `body.runs` is readable.
  - `accountLine.test.ts`, in en:
    - `accountLabel` is `'Main US · Meritz · ****5678'`;
    - `checkLines` of an ok check with `usdOrderable: '123456700'`, `holdings: 2` and `prices: 'delayed'` is `['Account number not checked until the first order notice · USD available $12,345.67 · 2 holdings · Live prices delayed']`;
    - a login failure with code `EGW00103` and detail `bad key` gives `['Login refused', 'EGW00103: bad key']`;
    - `secrets-unreadable` gives one line.
  - `AccountsSection.test.tsx`:
    - "lists accounts with their last check";
    - "no key": the `noKey` text is shown, there is no `accounts-add`, and `account-test-3` is disabled;
    - "Test posts and shows the new check": a stub of `POST /api/broker/accounts/3/test` answering a delayed check; the line updates;
    - "Remove asks, then deletes": `role="alertdialog"`, then the confirm, then a `DELETE` call; the list reloads;
    - "Remove refused while in use": a 409 `{ error: 'account-in-use', runs: [{ id: 7, name: 'TQQQ IB' }] }` shows `Runs that are not closed use this account: TQQQ IB`.
  - `AccountDialog.test.tsx`:
    - "add sends every field": the POST body equals `{ nickname: 'Main US', platform: 'meritz', accountNumber: '1234-5678', credentials: { appKey: 'K', appSecret: 'S', macAddress: 'M' } }`;
    - "edit leaves blank secrets out": after changing only the nickname, the PATCH body equals `{ nickname: 'Main', credentials: {} }`;
    - "secret inputs are password fields with no value on edit";
    - "a refusal stays in the dialog": a 409 `nickname-taken` shows `Another account has this nickname.`, and the dialog is still open.

- [ ] **Step 2: Run** `bun test apps/web/src/api.broker.test.ts apps/web/src/components/broker apps/server/test/broker-registry-catalog.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the types, the client, `accountLine.ts`, the three components, the fixture, the catalog keys, the `ApiErrorCode` additions, the Settings mount and the four stub additions.** Each component stays under 200 lines.

- [ ] **Step 4: Run** `bun test` (the existing Settings tests and `apps/web/src/catalog.test.ts` included) and `bun run typecheck`. Then write the docs.

- [ ] **Step 5: Commit** `feat: the Settings Accounts section with Test connection`.

---

### Task 10: The owner's check script

**Files:**
- Create: `scripts/broker-check.ts`
- Test: `scripts/broker-check.test.ts`
- Docs:
  - a section "The check script" in `docs/agentic_dev/platforms/meritz.md`, followed by a section "To confirm with the check script" that lists, one line each:
    - what `mac_address` must hold;
    - whether asking for a token again returns the same token;
    - which orderable USD figure is right (`intg_marg_iqry_yn` `N` or `Y`), and whether it already holds back open orders;
    - whether `ovs_orders_today` pages;
    - how a reservation's daily order shows in `todayOrders` (the owner places one reservation by hand; the script lists both);
    - which `iqry_cls_code` lists the reservations the owner expects;
    - the zone of `oder_exec_ymdh` and `cntg_ymdh`;
    - whether `resolve` works with `dely_rltm_cls_code=1` on an account with real-time prices;
    - Meritz's US order window at 04:30 and 07:30 New York, and its close-order cutoff (read from the app, not the script);
  - in `AGENTS.md`, under Commands: `` Broker check (the owner's own account, read-only, never in tests): `DATABASE_URL=... BROKER_SECRET_KEY=... bun --no-env-file scripts/broker-check.ts "<nickname>" [--ticker T]`; see [the check script](docs/agentic_dev/platforms/meritz.md#the-check-script). ``

**Interfaces:**
- Consumes: from Task 7, `makeBrokerSessions`; from Task 5, `getBrokerRepos`; from Task 4, `parseBrokerKey`, `makeSecretBox`; from Task 6, `defaultRegistry`; `getDb` and `closeDb` (`apps/server/src/db/client.ts`); `todayEt` (`apps/server/src/wire/deps.ts`); `addDays` (`@st/calendar`).
- Produces:
```ts
export function parseCheckArgs(argv: readonly string[]): { nickname: string; ticker: string } | { error: string }   // ticker default 'AAPL', upper-cased
export interface CheckReport {
  check: AccountCheck
  holdings?: Holding[]; todayOrders?: OrderState[]; reservations?: ReservationState[]
  resolve?: SymbolRef | null; executions?: Record<string, Execution[]>
}
export function runBrokerCheck(session: PlatformSession, opts: { ticker: string; today: ISODate; log: (line: string) => void }): Promise<CheckReport>
export function reportJson(report: CheckReport): string    // bigints as strings, 2-space indent
```
How the script runs:
- `runBrokerCheck` calls `check()`. When that fails, it stops there. Otherwise it calls, in order:
  1. `holdings()`;
  2. `todayOrders()`;
  3. `reservations(addDays(today, -7), addDays(today, 30))`;
  4. `resolve(ticker)`;
  5. `executions(ref)` for each order with `filledShares > 0`, keyed by `orderNo`.
- `main()`, run only under `import.meta.main`:
  - requires `DATABASE_URL` and a valid `BROKER_SECRET_KEY` (otherwise it prints the reason and exits 2);
  - runs no migration;
  - finds the account by nickname in `brokerAccountRepo.list()` (none: exit 2);
  - opens its session through `makeBrokerSessions`, with the global `fetch`, `Date.now`, `Bun.sleep`, and a log to stderr;
  - prints `reportJson` to stdout, calls `closeDb`, and exits 0, or 1 when the check failed.
- The stored token is reused, and a renewed one is written back through the token store.

- [ ] **Step 1: Write the failing tests** in `scripts/broker-check.test.ts`:
  - "parseCheckArgs":
    - `['Main US']` gives `{ nickname: 'Main US', ticker: 'AAPL' }`;
    - `['Main US', '--ticker', 'tqqq']` gives the ticker `'TQQQ'`;
    - `[]` gives an error;
    - `['a', '--ticker']` gives an error;
  - "runs the reads in order": with `fakePlatform` (seed: one filled order `1234`, one open order `1235`) and `today: '2026-12-21'`, `broker.calls` equals `['check', 'holdings', 'todayOrders', 'reservations:2026-12-14:2027-01-20', 'resolve:AAPL', 'executions:1234']`;
  - "a failed check stops after check": `calls` is `['check']`, and the report has only `check`;
  - "reportJson writes bigints as strings": `usdOrderable` comes out as `"123456700"`;
  - "the script reads no environment at import": importing the module with `DATABASE_URL` unset does not throw.

- [ ] **Step 2: Run** `bun test scripts/broker-check.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the script.** The file stays under 150 lines.

- [ ] **Step 4: Run** `bun test` and `bun run typecheck` (which covers `tsc -p scripts --noEmit`). Then write the docs.

- [ ] **Step 5: Commit** `feat: scripts/broker-check.ts, a read-only Meritz check for the owner`.

---

### Task 11: The testing doc and the whole-branch checks

**Files:**
- Modify: `docs/agentic_dev/testing/unit-and-db.md`:
  - in "The server tests by area": the groups `broker-*`, `http-broker-*` and `db-broker-repos`;
  - in "Server fakes and fixtures": `apps/server/test/broker-fakes.ts` (`makeBrokerRepoFake`, `makeSymbolRepoFake`), and the package helpers `packages/brokers/test/meritz-fetch.ts` (`meritzFetch`, `fakeDeps`), with the fixtures folder `packages/brokers/test/fixtures/meritz/`;
  - in "Web test fixtures": `apps/web/src/testing/brokerAccounts.ts` (`accountsRoute`).

- [ ] **Step 1: Write the doc lines.** Run `bun test scripts/agentic-docs.test.ts`. Expected: PASS.

- [ ] **Step 2: Run the whole-branch checks.** Each must pass:
  - `bun test`: 0 fail;
  - `bun run typecheck`: exit 0;
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: 0 fail;
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: it passes unchanged, because its app has no `brokerAccounts`.

- [ ] **Step 3: Run three greps over the branch's diff.** Each must find nothing:
  - `openapi.imeritz.com` outside `packages/brokers/src/meritz/info.ts` and the docs;
  - `oauth2/revoke` anywhere;
  - any of `overseas/orders/buy`, `overseas/orders/sell`, `overseas/orders/modify`, `overseas/orders/cancel`, `overseas/reserved-orders/buy`, `overseas/reserved-orders/sell` or `overseas/reserved-orders/cancel` under `packages/` or `apps/`.

- [ ] **Step 4: Commit** `docs: the broker test groups and fixtures`.
