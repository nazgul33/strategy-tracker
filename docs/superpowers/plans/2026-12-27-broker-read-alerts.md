# Broker Read Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell the owner on Telegram when a broker account cannot be read and when it can again, and let the first good read catch up on the days missed.

**Architecture:** A pure rule (`read-outage.ts`) decides from the stored state of an account and the outcome of a read what to tell. The sweeps apply it inside the account's promise chain, so no two outcomes of one account overlap. The state is one row per account in a new table.

**Tech Stack:** Bun, TypeScript, Drizzle over MariaDB, grammY.

**Spec:** `docs/superpowers/specs/2026-12-27-broker-read-alerts-design.md`

## Global Constraints

- `AGENTS.md` holds: English only (Korean only as `ko` catalog strings), no source file over about 300 lines, every user-facing text in the en and ko catalogs, docs in the same commit as the behaviour.
- No message, log line or stored value carries a credential, a token, an account number beyond its last 4 digits, or an error's message: only its kind.
- Keeping the state never stops a read: an error while reading or writing it is logged, and the fills go in all the same.
- Instants are epoch milliseconds in the domain, days are New York days, dates in texts are `YYYY-MM-DD` and times `HH:MM` New York, as the other messages have them.
- Migration 0060 is generated (`bun run --cwd apps/server db:generate`), but for one statement added by hand after the review: it marks the accounts that are there as read.

## Review Focus

- The owner fixes the credentials while a read of the account is queued: the queued read uses the new ones, and no "login refused" follows.
- Telegram is unreachable in the same network outage: the message goes out at a later read, not never.
- An account whose only run was closed months ago gets a new run: no "not read since", no "read again", no list of days for the time between.
- The server was off for 10 days with no failed read stored: the days that a read no longer reaches are named.
- The state row cannot be read or written: fills still reach Pending and their lines still go out.

---

### Task 1: The stored state, the catch-up and the fresh account row

**Files:**
- Create: `apps/server/src/domain/broker/read-outage.ts`, `apps/server/src/db/repos-broker-reads.ts`, migration `0060`, `docs/agentic_dev/shared/migrations-3.md`
- Modify: `apps/server/src/db/schema-broker.ts`, `apps/server/src/db/repos.ts` (or where the broker repositories are joined), `apps/server/src/domain/broker/repo-types.ts`, `apps/server/src/domain/broker/account-read.ts` (`readFrom`), `apps/server/src/domain/broker/sync.ts` (`syncAccount`), `apps/server/src/wire/broker/sweeps.ts`
- Test: `apps/server/test/broker-account-read.test.ts`, `apps/server/test/broker-sweeps.test.ts`, new `apps/server/test/db-broker-reads.test.ts`, `apps/server/test/migration-sql-broker-reads.test.ts`

**Interfaces (produces):**
- Table `broker_account_reads`: `account_id` primary key with a foreign key to `broker_accounts` on delete cascade; `last_read_at`, `failed_at`, `told_at` nullable timestamps; `failures` int not null default 0; `failure`, `told_failure` nullable varchar(16).
- `type ReadFailure = 'login' | 'secrets' | 'unreachable' | 'refused' | 'parse' | 'error'`
- `interface AccountReadState { lastReadAt: number | null; failedAt: number | null; failures: number; failure: ReadFailure | null; toldAt: number | null; toldFailure: ReadFailure | null }`
- `interface BrokerReadRepo { get(accountId: number): Promise<AccountReadState | null>; put(accountId: number, state: AccountReadState): Promise<void> }` (an upsert)
- `stateSince(state: AccountReadState | null, runsSince: number): AccountReadState`: an instant before `runsSince` (the earliest `createdAt` of the account's runs that are not closed) is dropped: an old `lastReadAt` is null, an outage that began before it is none.
- `readFrom(day, oldestOpen, reason, lastRead: ISODate | null)`: the earliest of the trading day before, the oldest open order and `lastRead` (the session day of `lastReadAt`), at most 7 days back.
- `SyncResult.from: ISODate`, the first day read.

- [ ] Tests first. `readFrom('2026-12-18', null, 'sweep', '2026-12-15')` is `2026-12-15`; with `2026-12-01` it is `2026-12-11`; with `null` or `2026-12-18` it is `2026-12-17`; `startup` stays `2026-12-11`.
- [ ] Through the sweeps: a good read stores `lastReadAt` (the instant the read began) and no failure; a sweep three trading days after the last good read asks `ordersBetween` from that day; a run created after the stored `lastReadAt` makes it one trading day back.
- [ ] The account row is read inside the account's chain, right before the session is asked for: with an edit between the queueing of a refresh and its turn, the session is opened with the new row.
- [ ] A state repository that throws on `get` and `put`: the fills go into Pending, their lines go out, the log names only the kind.
- [ ] Database: `put` twice for one account keeps one row; the instants come back to the second; removing the account removes the row. Pin the migration's SQL as the neighbouring tests do.
- [ ] Docs: `docs/agentic_dev/platforms/sweeps.md`, `docs/agentic_dev/platforms/tables.md`, `docs/agentic_dev/platforms/orders-and-fills.md` where it states the window; `migrations-2.md` is full, so 0060 opens `migrations-3.md` (its row in `docs/agentic_dev/shared/README.md`, which has 11 bytes left: shorten another row; the sentence in `AGENTS.md`); the shared table list in `AGENTS.md`.
- [ ] Commit `feat: a broker read catches up from the last good one`.

### Task 2: The messages

**Files:**
- Modify: `apps/server/src/domain/broker/read-outage.ts`, `apps/server/src/wire/broker/sweeps.ts`, `apps/server/src/wire/broker/notices.ts`, `apps/server/src/wire/broker/wiring.ts` (`start`), `packages/telegram/src/broker.ts`, `packages/telegram/src/i18n-broker.ts`
- Test: new `apps/server/test/broker-read-outage.test.ts` (the rule) and `apps/server/test/broker-read-alerts.test.ts` (through the sweeps and the wiring), the renderer tests of `packages/telegram/test`, `scripts/e2e.ts`'s broker step if its fake can fail on cue

**Interfaces (produces):**
- `failureOf(e: unknown): ReadFailure`: a `BrokerError`'s kind, `secrets` for `SecretsUnreadable`, else `error`.
- `afterFailure(state: AccountReadState, i: { failure: ReadFailure; reason: BrokerSweepReason; nowMs: number }): { state: AccountReadState; tell: 'first' | 'again' | null }`
- `afterSuccess(state: AccountReadState, nowMs: number): { state: AccountReadState; recovered: boolean }`; `recovered` only when something was told.

The rule of `afterFailure`:
1. `login` and `secrets` are the owner's to fix. Any other failure with reason `notice` changes nothing and tells nothing.
2. Otherwise `failures` goes up by one, `failure` is the new one, `failedAt` keeps the first instant.
3. Not told yet: `first` when it is the owner's to fix or `failures` is 2 or more.
4. Told: `first` when it is the owner's to fix and differs from `toldFailure`; else `again` when the reason is `evening` and `toldAt` is on an earlier New York day; else null.
5. The caller sets `toldAt` and `toldFailure` only after the message was delivered to a chat, or recorded when no chat is allowed (`NoticeResult`).

The texts (en; ko to match the tone and the terms of its neighbours and of `apps/web/src/i18n/ko.json`):
- `broker-read-login`: "{account} cannot be read: login refused. Fills of {runs} are not arriving. Check the app key and secret under Settings > Accounts."
- `broker-read-secrets`: "{account} cannot be read: its stored credentials do not open with this BROKER_SECRET_KEY. Fills of {runs} are not arriving. Put the old key back, or enter the credentials again under Settings > Accounts."
- `broker-read-failing`: "{account} has not been read since {at}: {reason}. Fills of {runs} are not arriving. The app keeps trying."; with no last read `broker-read-failing-never`: "{account} cannot be read: {reason}. Fills of {runs} are not arriving. The app keeps trying." `{at}` is like "2026-12-23 20:10 New York".
- The reasons: "{platform} does not answer", "{platform} refuses the read", "{platform} answers in an unexpected form", "the app failed on it (see the server log)".
- `broker-read-still`: "Still failing: {text}" around one of the above.
- `broker-read-again`: "{account} can be read again. Orders since {from} were read; check Pending."
- `broker-read-gap`: "{account}: orders from {from} to {to} are too old to be read now. Enter the fills of {runs} from those days by hand."
- `broker-key-missing`: "Broker accounts are off: BROKER_SECRET_KEY is not set on the server. Fills of {runs} are not arriving."
- `{account}` is `accountLabel`; `{runs}` is "run #7 SOXL" or "runs #7 SOXL, #9 TQQQ", the account's runs that are not closed.

- [ ] Rule tests, one for each line of the spec's table and each numbered rule above, `unreachable` then `login`, and `login` then `unreachable` (nothing new that day).
- [ ] Through the sweeps, texts word for word: `login` at 16:20 sends one message, 20:10 the same day none, 20:10 of the next trading day "Still failing: ..."; `unreachable` at 16:20 none, at 20:10 one; a good read after it sends "can be read again" before the fills-waiting lines; a good read after one untold failure sends nothing; a restart in between (a new `makeBrokerSweeps` over the same rows) changes none of it.
- [ ] A send that throws in every chat: the next failed read tells it again as `first`.
- [ ] The gap: last good read 12 days ago, a good read now: `broker-read-gap` from that day to the day before the first day read, also with no failure stored; none for a run created since.
- [ ] Two accounts, one failing: only its runs are named, and the other's fills go in.
- [ ] The wiring without a key: `start()` sends `broker-key-missing` once when a run that is not closed names an account, nothing otherwise, and never rejects.
- [ ] Docs: `docs/agentic_dev/platforms/sweeps.md`, `docs/agentic_dev/platforms/telegram.md`, `docs/agentic_dev/platforms/accounts-and-secrets.md`, `docs/agentic_dev/platforms/design-record.md`; README's "Broker accounts" ("When something is wrong", "Known limits") and its line on what the bot sends, if it lists it; the entries that this work settles go from `docs/superpowers/followups/2026-12-27-nine-faults-followups.md` (the silent failure, the missed orders, the queued sync).
- [ ] Commit `feat: Telegram says when a broker account cannot be read`.

### Task 3: Check

- [ ] `bun run typecheck`, `bun test`, the DB suite, `scripts/e2e.ts`; a whole-branch review by a fresh Opus reviewer; its findings fixed; the PR.
