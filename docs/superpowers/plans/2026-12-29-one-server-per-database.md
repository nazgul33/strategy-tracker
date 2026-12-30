# One server per database: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second server started on a database that already has one stays idle and says so, instead of running the jobs and bookings a second time.

**Architecture:** A named MariaDB lock (`GET_LOCK`) taken at the top of `main` on a connection of its own and held for the life of the process. A holder that dies lets go through a short session `wait_timeout`; a refused server never retries, it serves 503 and sends one Telegram line. The lock logic takes its connection through an injected `Connect`, so it is tested with a fake and once against a real database.

**Tech Stack:** Bun, TypeScript, `mysql2/promise`, MariaDB 11, `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-29-one-server-per-database-design.md`

## Global Constraints

- The lock is taken before `applyMigrations`. A refused server has not migrated, started a job, started the bot or opened the app's routes.
- Start-up waits for the lock up to **90 seconds**; the lock connection's session `wait_timeout` is **60 seconds**; the holder checks every **20 seconds**.
- A refused server does not exit and does not try for the lock again.
- A database that cannot be reached at start-up stays the fatal error it is today (`[main] fatal:`, exit code 1), with no "another server" line.
- A lock lost while running to another server: the Telegram line, the log line, `process.exit(1)` at once, with no drain.
- A lost connection whose lock nobody took is taken again; a database that stays down does not stop the server.
- The lock name holds the database's name and is at most 64 characters.
- Owner-facing text comes from the en/ko Telegram catalog; the idle server's language is `DIGEST_LANG` from the environment (`env.digestLang`), never the database setting. Log lines are English.
- `fetch` is injected wherever Telegram is called.
- `apps/server/src/main.ts` is at 278 lines; it gains a few lines only (limit about 300). Tests, `scripts/e2e.ts`, `scripts/demo-seed.ts` and the check scripts do not go through `main` and are not changed.
- Docs change in the same commit as the behaviour; `bun test` (with the docs checker) and `bun run typecheck` pass at every commit.
- Commit style `feat|fix|docs|test|refactor|chore:`. English only outside the ko catalog.

## Review Focus

1. **The database cannot be reached at start-up.** The connect error passes through `takeServerLock` unchanged; no idle mode, no Telegram line. Test in Task 1.
2. **`GET_LOCK` answers `NULL`** (an error on the database side). It is an error, neither "held" nor "refused". Test in Task 1.
3. **The database is down for minutes while the server runs.** Each 20-second check fails to connect; the server keeps running, logs each failure once, and takes the lock on the first check that connects. `onLost` is not called. Test in Task 1.
4. **A check is still running when the next one is due** (a slow reconnect). Checks never overlap; there is one lock connection at a time. Test in Task 1.
5. **No Telegram is configured, or the send fails.** The idle server still logs and serves 503; nothing throws. Test in Task 2.

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/server/src/db/server-lock.ts` (new) | taking, keeping and releasing the lock over an injected connection |
| `packages/telegram/src/i18n-server.ts` (new) | the two owner-facing lines, en and ko |
| `apps/server/src/wire/server-idle.ts` (new) | the refused server (log, Telegram, 503) and the lost-lock stop |
| `apps/server/src/main.ts` | calls them, in order |

---

### Task 1: The lock

**Files:**
- Create: `apps/server/src/db/server-lock.ts`
- Test: `apps/server/test/server-lock.test.ts`, `apps/server/test/db-server-lock.test.ts`

**Interfaces:**
- Produces:

```ts
export const LOCK_WAIT_SECONDS = 90
export const LOCK_SESSION_TIMEOUT_SECONDS = 60
export const LOCK_CHECK_MS = 20_000

/** One connection outside the pool. `query` resolves the rows of one statement. */
export interface LockConn { query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>; end(): Promise<void> }
export type Connect = () => Promise<LockConn>

/** `st-server:<database>`, cut to 64 characters. */
export function lockNameOf(database: string): string

export interface ServerLock { database: string; release(): Promise<void> }
export type LockResult = { held: true; lock: ServerLock } | { held: false; database: string }

export interface LockOptions {
  /** Another server holds the lock after this one lost its connection. Called once; no check runs after it. */
  onLost: (database: string) => void
  waitSeconds?: number                        // default LOCK_WAIT_SECONDS
  checkMs?: number                            // default LOCK_CHECK_MS
  every?: (ms: number, fn: () => void) => { stop(): void }   // default setInterval
  log?: (line: string) => void                // default console.error
}
export async function takeServerLock(connect: Connect, opts: LockOptions): Promise<LockResult>

/** The real connection: `mysql2/promise` `createConnection({ uri })`. */
export function mysqlConnect(databaseUrl: string): Connect
```

Statements, in this order on a new connection:
1. `SET SESSION wait_timeout = 60`
2. `SELECT DATABASE() AS db`
3. `SELECT GET_LOCK(?, ?) AS got` with the name and the wait in seconds. `1` is held; `0` is refused (the connection is ended, the result is `{ held: false, database }`); `NULL` throws.

The check, every `checkMs`, never two at once: `SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine`. `1`: nothing. Anything else, or a throw: end the old connection (ignore its error), connect anew, run 1 and `GET_LOCK(?, 0)`. Held: carry on with the new connection. Refused: call `onLost(database)` once and stop checking. A connect or query error on the way: log one line and try again at the next check.

`release()` stops the checks and ends the connection; a second call does nothing.

- [ ] **Step 1: Write the failing unit tests** (`apps/server/test/server-lock.test.ts`, a fake `Connect` that scripts each connection's answers and records its statements, and a fake `every` whose tick the test fires)

- `takes the lock: sets the session timeout, reads the database, asks with 90 seconds`: statements are exactly the three above, with params `['st-server:st_db_prod', 90]`; the result is held and `lock.database` is `'st_db_prod'`.
- `refused: GET_LOCK 0 ends the connection and reports the database`.
- `GET_LOCK NULL throws` (Review Focus 2).
- `a connect error passes through unchanged and nothing else runs` (Review Focus 1).
- `lockNameOf cuts a long name to 64 characters` and `lockNameOf('st_db_prod')` is `'st-server:st_db_prod'`.
- `a check that still holds does nothing more`.
- `a dead connection is replaced and the lock taken again with wait 0`; `onLost` is not called.
- `a lock another server took calls onLost once, and later ticks do nothing`.
- `the database stays down for three ticks: three log lines, no onLost, held again on the fourth` (Review Focus 3).
- `a tick fired while a check is running starts no second check` (Review Focus 4): the fake connect is held open; a second tick records no second connect.
- `release stops the checks and ends the connection; a second release does nothing`.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test apps/server/test/server-lock.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `apps/server/src/db/server-lock.ts`**

- [ ] **Step 4: Run the unit tests; all pass**

- [ ] **Step 5: Write the DB-gated test** (`apps/server/test/db-server-lock.test.ts`, gated with `describeIf` from `apps/server/test/db-gate.ts` like `apps/server/test/db-fresh-migrations.test.ts`; it uses the session's database URL and `mysqlConnect`)

- `the second taker is refused while the first holds, and succeeds after the first lets go`: take (held); take again with `waitSeconds: 1` (not held, same database name); `release()` the first; take a third time with `waitSeconds: 1` (held); release it.
- `a holder whose connection is killed is replaced`: take with a fake `every`; `KILL` the lock connection from a second connection (find it with `SELECT IS_USED_LOCK(?) AS id`); fire one tick; `SELECT IS_USED_LOCK(?)` is a new id and `onLost` was not called.

- [ ] **Step 6: Run both ways**

Run: `bun test apps/server/test/db-server-lock.test.ts` (skips), then `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-server-lock.test.ts`
Expected: PASS with the database.

- [ ] **Step 7: Commit**

```bash
git add apps/server/src/db/server-lock.ts apps/server/test/server-lock.test.ts apps/server/test/db-server-lock.test.ts
git commit -m "feat: a database lock that one server holds"
```

### Task 2: The refused server and the lost lock

**Files:**
- Create: `packages/telegram/src/i18n-server.ts`, `apps/server/src/wire/server-idle.ts`
- Modify: `packages/telegram/src/i18n.ts` (the catalog takes in `SERVER_CATALOG`)
- Test: `apps/server/test/server-idle.test.ts`, the telegram package's catalog test if it lists the catalogs

**Interfaces:**
- Produces:

```ts
// packages/telegram/src/i18n-server.ts
export const SERVER_CATALOG = {
  'server-second-idle': { en: 'Another server is already running on database {name}. One database takes one server. This server is idle; stop the other one and restart this one.', ko: /* in the catalog's style */ },
  'server-lock-lost': { en: 'This server stopped: another server took database {name}.', ko: /* in the catalog's style */ },
}

// apps/server/src/wire/server-idle.ts
export interface PlainTelegram { token: string; allowedChatIds: readonly (string | number)[] }
/** One `sendMessage` per chat, straight to the Bot API over `fetchFn`; never throws, a failure is logged. Nothing is written to the database. */
export async function sendPlain(tg: PlainTelegram | null, text: string, fetchFn: typeof fetch, log?: (line: string) => void): Promise<void>

export interface IdleDeps {
  database: string; port: number; lang: 'en' | 'ko'
  telegram: PlainTelegram | null
  fetch: typeof fetch
  serve: (o: { port: number; fetch: (req: Request) => Response }) => { stop(): void }
  log?: (line: string) => void
}
/** Logs the English line, sends the line in `lang` once, serves 503 with the English line as plain text on every path. Returns the server; it sets no timer and takes no lock. */
export async function runIdle(deps: IdleDeps): Promise<{ stop(): void }>

/** The stop of a running server that lost its lock: logs and sends `server-lock-lost`, then `exit(1)`. Waits at most 5 seconds for the send. */
export async function stopForLostLock(deps: { database: string; lang: 'en' | 'ko'; telegram: PlainTelegram | null; fetch: typeof fetch; exit: (code: number) => void; log?: (line: string) => void }): Promise<void>
```

- [ ] **Step 1: Write the failing tests** (`apps/server/test/server-idle.test.ts`, with a recording `fetch` and a recording `serve`)

- `sendPlain posts one sendMessage per allowed chat to https://api.telegram.org/bot<token>/sendMessage with chat_id and text`.
- `sendPlain with no telegram does nothing; a rejected fetch or a non-200 is logged and does not throw` (Review Focus 5).
- `runIdle logs the English line, sends the Korean line when lang is ko, and serves on the port`: the logged line is exactly "Another server is already running on database st_db_prod. One database takes one server. This server is idle; stop the other one and restart this one."
- `the idle server answers 503 with the line on /, /api/health and /api/mr/runs`.
- `runIdle with no telegram still serves 503` (Review Focus 5).
- `stopForLostLock sends "This server stopped: another server took database st_db_prod." and exits with 1`; `it exits with 1 when the send fails`; `it exits within 5 seconds when the send never answers` (a fake clock or an injected wait).
- The catalog has both keys in en and ko, and `t('server-lock-lost', 'en', { name: 'x' })` fills the name.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test apps/server/test/server-idle.test.ts`

- [ ] **Step 3: Implement the catalog entries and `server-idle.ts`**

- [ ] **Step 4: Run the tests, then `bun test packages/telegram`; all pass**

- [ ] **Step 5: Commit** `feat: a refused server stays idle and says so`

### Task 3: `main` takes the lock; docs

**Files:**
- Modify: `apps/server/src/main.ts`, `apps/server/src/domain/run-lock.ts` (header comment), `docs/agentic_dev/shared/runs-and-locks.md`, `docs/agentic_dev/shared/design-record.md`, `README.md`
- Test: `apps/server/test/main-boot-order.test.ts`

**Interfaces:**
- Consumes: `takeServerLock`, `mysqlConnect` (Task 1); `runIdle`, `stopForLostLock` (Task 2).

`main`, in this order:
1. `parseEnv`.
2. `takeServerLock(mysqlConnect(env.databaseUrl), { onLost: (database) => void stopForLostLock({ ... exit: process.exit }) })`.
3. Not held: `await runIdle({ database, port: env.port, lang: env.digestLang, telegram: env.telegram, fetch, serve: Bun.serve })`, then `SIGTERM` and `SIGINT` stop that server and exit 0, and `main` returns. Nothing below runs.
4. Held: `getDb`, `applyMigrations` and the rest, unchanged.
5. In `shutdown`, `await lock.release()` after `closeDb()`.

- [ ] **Step 1: Write the failing pins** in `apps/server/test/main-boot-order.test.ts` (the file's style: positions in the source text)

- `main takes the server lock before it reaches the database pool or migrates`: `takeServerLock(` comes before `getDb(` and before `await applyMigrations(db)`.
- `a refused server goes idle before anything else starts`: `runIdle(` comes before `getDb(`, `createBot(`, `startJobs(` and the app's `Bun.serve({`.
- `shutdown lets the lock go after the database closes`: `lock.release()` comes after `await closeDb()`.

- [ ] **Step 2: Run** `bun test apps/server/test/main-boot-order.test.ts` **and see the new pins fail and the old ones pass**

- [ ] **Step 3: Change `main.ts`**

- [ ] **Step 4: Run the file again, then `bun test` and `bun run typecheck` from the root; all pass**

- [ ] **Step 5: Try it by hand against the test database** (not production)

Run, in two shells from the repo root, with the same `DATABASE_URL` pointing at a scratch database on `127.0.0.1:3307` and two different `PORT`s, the other required variables set to test values and no Telegram: `bun --no-env-file run --cwd apps/server dev` twice.
Expected: the first logs `[main] listening`; the second logs the "Another server is already running" line about 90 seconds later and answers `curl -i http://127.0.0.1:<its port>/api/health` with `503`. Stop the first: the second stays idle. Stop both and drop the scratch database.

- [ ] **Step 6: Docs**

- `docs/agentic_dev/shared/runs-and-locks.md`: a new section "One server per database" with the rules of the spec's "The lock" (present tense, its `Code:` line naming `apps/server/src/db/server-lock.ts` (`takeServerLock`, `lockNameOf`, `mysqlConnect`), `apps/server/src/wire/server-idle.ts` (`runIdle`, `stopForLostLock`, `sendPlain`), `packages/telegram/src/i18n-server.ts` (`SERVER_CATALOG`), and its `Tests:` and `Spec:` lines); the first item of "Known limits" now says a second server is refused at start-up and what stays unprotected (the first to start wins; the seconds between a lost connection and its replacement).
- `apps/server/src/domain/run-lock.ts`: the header comment says a second instance is refused at start-up by the server lock, instead of "stays unprotected".
- `docs/agentic_dev/shared/design-record.md`: one line with the spec and this plan.
- `README.md`: where it describes running the server, one short paragraph: one database takes one server; a staging or test server needs a database of its own; what a refused server shows and how to recover (stop the other one, restart this one).

- [ ] **Step 7: `bun test`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, `bun run typecheck`, then commit** `feat: one server per database, taken at start-up`
