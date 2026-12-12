# Display time zone, UTC timestamps and the #68 fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every time on the web is unambiguous: stored timestamps are UTC and shown in a zone the owner picks per browser, New York event times carry "ET", trading dates never move; plus the Korean wording and the pending row line from #68.

**Architecture:** The server pins every pooled MariaDB session to UTC and keeps sending plain `YYYY-MM-DD HH:MM:SS`. The web keeps one setting (`localStorage`, shared through a React context) and one formatter, `isoDateTime(iso, timeZone)`, that reads a plain stamp as UTC and writes it in the chosen zone; a select in the top bar changes the setting. `nyDateTime` and `nyClock` append "ET" themselves, so no caller can leave it out.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB (mysql2 3.x), React, Vite, Tailwind, `Intl.DateTimeFormat`; `bun test` (happy-dom for components, no testing-library).

**Spec:** `docs/superpowers/specs/2026-12-12-display-timezone-design.md`

## Global Constraints

- Every stored timestamp is UTC. The server keeps sending `YYYY-MM-DD HH:MM:SS`; no API's format changes; no migration; no server-side setting.
- Display zone values: `utc` (the default), `local`, `ny`, or an IANA zone name. Per browser, in `localStorage` under `st-zone` (planner's call: the key, next to `st-lang` and `st-theme`).
- The selector governs stored timestamps only. Event times (`nyDateTime`, `nyClock`) stay New York and carry `ET`. Trading dates (a bare `YYYY-MM-DD`) are never shifted by any zone.
- Zone codes (`ET`, `UTC`) and IANA names are not translated: the same text in en and ko, written in code, not in the catalogs. Every other label is in both catalogs (same keys, `localeCompare` order).
- The zone list comes from `Intl.supportedValuesOf('timeZone')`; no new dependency.
- ko `costDefaultFailed` is exactly `수수료 설정을 불러오지 못했습니다. 직접 입력하세요.`
- Telegram texts are unchanged. The System notices list still does not auto-refresh.
- `AGENTS.md`: a behavior change updates its topic file in the same commit (fact format, `Code:` lines, caps: topic 25600 bytes, index 8192); files stay under ~300 lines; English only in code and docs (Korean only in UX strings); commit style `feat|fix|docs|test|refactor|chore:`. `bun test` (it runs the docs checker) and `bun run typecheck` pass at the end of every task.

## Review Focus

- A stored `st-zone` that is no zone (hand-edited, or a zone this browser does not know): the app shows UTC and the selector says UTC; no blank time, no crash. Tests in Task 2.
- Daylight saving days in the chosen zone (Paris 2026-03-29, New York 2026-11-01): the shown clock is the zone's wall clock on both sides of the change. Test in Task 2.
- A connection the pool opens later (growth under load, a reconnect) runs in UTC like the first one. Test in Task 1 (five connections held at once).
- Searching by city words in any case, with spaces for underscores (`new york`, `SEOUL`, `america/new`): the zone is found. Tests in Task 4.
- A browser without `Intl.supportedValuesOf`: the picker still takes a typed zone name, and nothing throws. Tests in Task 4.

---

### Task 1: Server: every session is UTC, the audit, the contract

Independent of Tasks 2 to 5.

**Files:** Modify `apps/server/src/db/client.ts`, the comments at `FROM_UNIXTIME` in `apps/server/src/db/repos-ib.ts` and `apps/server/src/db/repos-capture-choice.ts`, `AGENTS.md`, `docs/agentic_dev/shared/README.md`, `docs/agentic_dev/shared/design-record.md`. Create `docs/agentic_dev/shared/timestamps.md`, `apps/server/test/session-utc.test.ts`, `apps/server/test/db-session-utc.test.ts`.

**Interfaces:** Produces, in `apps/server/src/db/client.ts`: `export const SESSION_TIME_ZONE = '+00:00'` and `export function pinSessionUtc(pool: { on(event: 'connection', listener: (conn: SessionConn) => void): unknown }): void`, with `SessionConn = { query(sql: string, done: (err: unknown) => void): unknown; destroy(): void }`. `getDb` keeps its signature.

- [ ] **Step 1: Failing unit tests** in `apps/server/test/session-utc.test.ts` (no database; a fake pool that records its listener):
  - `pinSessionUtc sets the session zone on each new connection`: the fake connection's `query` receives exactly `SET time_zone = '+00:00'`; `destroy` is not called.
  - `a connection whose session could not be set is destroyed`: `query` calls back with an error; `destroy` is called once and the error is logged (`console.error` spied).
- [ ] **Step 2: Failing DB-gated tests** in `apps/server/test/db-session-utc.test.ts` (`describeIf` on `TEST_DATABASE_URL`, `getDb` + `applyMigrations` as in `apps/server/test/db-notifications.test.ts`; the pool is `db.$client`):
  - `every pooled connection runs its session in UTC`: five connections from `getConnection()` held at once each answer `SELECT @@session.time_zone AS tz` with `+00:00`.
  - `a default timestamp and now() read back as UTC text`: insert one `notifications` row through `notificationRepo.insert`; with `plain = sent_at` and `epoch = UNIX_TIMESTAMP(sent_at)` of that row, `Date.parse(plain.replace(' ', 'T') + 'Z') / 1000` equals `Number(epoch)` and is within 60 s of `Date.now() / 1000`; the same two checks for `SELECT NOW() AS plain, UNIX_TIMESTAMP() AS epoch`.
  - `FROM_UNIXTIME writes the instant as UTC text`: `SELECT FROM_UNIXTIME(1797030182) AS t` is `2026-12-11 23:03:02`.
  - `a JS Date parameter is written as UTC`: `SELECT UNIX_TIMESTAMP(?) AS epoch` with `new Date('2026-12-11T23:03:02Z')` is `1797030182`.
- [ ] **Step 3: Run** `bun test apps/server/test/session-utc.test.ts` (fails: no `pinSessionUtc`) and, with the test database, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-session-utc.test.ts` (fails: `SYSTEM`). Without a test database say so in the report; do not claim the DB tests ran.
- [ ] **Step 4: Implement** `pinSessionUtc` and call it in `getDb` right after `createPool`; add `timezone: 'Z'` to the pool options (planner's call: a JS `Date` bound by a future writer is then sent as UTC text; a connection that could not be pinned is destroyed, never used). mysql2's promise pool hands the `connection` event the callback-style connection, before the caller gets it, so the `SET` is that connection's first command. Rewrite the comment in `getDb`: `TIMESTAMP` columns are read and written in UTC; the plain strings on the wire are UTC.
- [ ] **Step 5: The audit.** Run, from the repo root:
  `grep -rniE "now\(\)|from_unixtime|unix_timestamp|current_timestamp|curdate|convert_tz" apps/server/src scripts --include=*.ts` and
  `grep -rnE "createPool|createConnection" apps/server/src scripts packages --include=*.ts`.
  Expected, from the planner's pass: columns default to `CURRENT_TIMESTAMP`; repositories write `now()` or `FROM_UNIXTIME(<epoch seconds>)`; instants are read with `unix_timestamp(col)`; `createdOn` in `apps/server/src/pipeline/close-tickers.ts` already reads a plain stamp as UTC; `getDb` is the only pool outside tests; no writer passes a JS `Date` or a formatted string. Fix any writer that differs, and the two `FROM_UNIXTIME` comments ("the session is UTC"). List the findings in the task report.
- [ ] **Step 6: Docs.** `docs/agentic_dev/shared/timestamps.md` (`# Shared: Stored timestamps`; planner's call: no shared topic owns storage today, so the contract gets its own) with the sections `## Every session is UTC`, `## A plain stamp on the wire is UTC`, `## Who writes and who reads a timestamp` (the audit's list); a row and the Scope words in `docs/agentic_dev/shared/README.md`; one line (this spec and plan) in `docs/agentic_dev/shared/design-record.md`; in `AGENTS.md` one Conventions line ("Stored timestamps are UTC: every DB session runs in UTC, and a plain `YYYY-MM-DD HH:MM:SS` on the wire is UTC") and "stored timestamps" in the shared row of the pointer table.
- [ ] **Step 7: Run** `bun test` and `bun run typecheck`: all pass. With the test database also `TEST_DATABASE_URL=... bun test`.
- [ ] **Step 8: Commit** `feat: every database session runs in UTC`.

### Task 2: Web: the display zone setting and the one formatter

**Files:** Create `apps/web/src/zone.ts`, `apps/web/src/zone.test.ts`, `apps/web/src/displayZone.tsx`, `apps/web/src/displayZone.test.tsx`. Modify `apps/web/src/format.ts`, `apps/web/src/format.test.ts`, `apps/web/src/main.tsx`, the callers below, `apps/web/src/components/NoticeList.test.tsx`, `apps/web/src/components/forms/PendingRow.test.tsx`, `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/timestamps.md`, `docs/agentic_dev/strategies/mr/web-pending.md`.

**Interfaces:**
- `apps/web/src/zone.ts`: `ZONE_KEY = 'st-zone'`; `NY_ZONE = 'America/New_York'`; `type DisplayZone = string` (`utc` | `local` | `ny` | an IANA name); `isZone(name: string): boolean` (true when `Intl.DateTimeFormat` accepts it as `timeZone`); `parseZone(stored: string | null): DisplayZone` (`utc`, `local`, `ny` or a name `isZone` accepts, as is; anything else `utc`); `localZone(): string` (the browser's zone, `UTC` when it gives none); `timeZoneOf(zone: DisplayZone, local: string = localZone()): string` (`utc` → `UTC`, `local` → `local`, `ny` → `NY_ZONE`, else the name).
- `apps/web/src/format.ts`: `isoDateTime(iso: string | null | undefined, timeZone: string): string`. The zone is required (planner's call), so the compiler finds every caller.
- `apps/web/src/displayZone.tsx` (planner's call, the file split: the pure rules in `zone.ts`, the context here, neither in `apps/web/src/i18n/index.tsx`): `DisplayZoneProvider({ children })`; `useDisplayZone(): { zone: DisplayZone; setZone: (zone: DisplayZone) => void; timeZone: string }`; `useStamp(): (iso: string | null | undefined) => string`. Without a provider: `utc`, `UTC`, a `setZone` that does nothing.

- [ ] **Step 1: Failing formatter tests**: replace the `isoDateTime` block of `apps/web/src/format.test.ts`:

```ts
describe('isoDateTime', () => {
  it('reads a plain server stamp as UTC and shows it in the given zone', () => {
    expect(isoDateTime('2026-12-11 23:03:02', 'UTC')).toBe('2026-12-11 23:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'Europe/Paris')).toBe('2026-12-12 00:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'America/New_York')).toBe('2026-12-11 18:03');
    expect(isoDateTime('2026-12-11 23:03:02', 'Asia/Seoul')).toBe('2026-12-12 08:03');
  });
  it('never shifts a bare date, in any zone', () => {
    for (const zone of ['UTC', 'Europe/Paris', 'America/New_York', 'Asia/Seoul', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])
      expect(isoDateTime('2026-12-11', zone)).toBe('2026-12-11');
  });
  it('reads every form of one instant alike', () => {
    for (const iso of ['2026-12-11 23:03:02', '2026-12-11T23:03:02', '2026-12-11T23:03', '2026-12-11 23:03:02.500',
      '2026-12-11T23:03:02Z', '2026-12-11T23:03:02.000Z', '2026-12-12T08:03:02+09:00', '2026-12-11T18:03:02-05:00'])
      expect(isoDateTime(iso, 'Europe/Paris')).toBe('2026-12-12 00:03');
  });
  it('follows the daylight saving time of the zone', () => {
    expect(isoDateTime('2026-03-29 00:30:00', 'Europe/Paris')).toBe('2026-03-29 01:30');
    expect(isoDateTime('2026-03-29 01:30:00', 'Europe/Paris')).toBe('2026-03-29 03:30');
    expect(isoDateTime('2026-11-01 05:30:00', 'America/New_York')).toBe('2026-11-01 01:30');
    expect(isoDateTime('2026-11-01 06:30:00', 'America/New_York')).toBe('2026-11-01 01:30');
  });
  it('shows a dash for nothing or garbage, and UTC for a zone that is none', () => {
    for (const iso of [null, undefined, '', 'bogus']) expect(isoDateTime(iso, 'UTC')).toBe('—');
    expect(isoDateTime('2026-12-11 23:03:02', 'Mars/Phobos')).toBe('2026-12-11 23:03');
  });
});
```

- [ ] **Step 2: Failing zone tests** in `apps/web/src/zone.test.ts`: `parseZone` keeps `utc`, `local`, `ny`, `Asia/Seoul` and answers `utc` for `null`, `''`, `Mars/Phobos`, `seoul`; `timeZoneOf('utc')` is `UTC`, `timeZoneOf('ny')` is `America/New_York`, `timeZoneOf('local', 'Europe/Paris')` is `Europe/Paris`, `timeZoneOf('Asia/Seoul')` is `Asia/Seoul`; `isZone('Mars/Phobos')` is false.
- [ ] **Step 3: Failing context tests** in `apps/web/src/displayZone.test.tsx` (the happy-dom harness of `apps/web/src/components/NoticeList.test.tsx`; a probe component shows `useStamp()('2026-12-11 23:03:02')`; `st-zone` is cleared around each test):
  - `shows UTC with nothing stored, and without a provider`: `2026-12-11 23:03`.
  - `reads the stored zone`: `Europe/Paris` → `2026-12-12 00:03`; `ny` → `2026-12-11 18:03`.
  - `a stored value that is no zone shows UTC`: `Mars/Phobos` → `2026-12-11 23:03`, and `st-zone` is `utc` after the mount.
  - `setZone re-renders every stamp on screen and stores the choice`: two probes and a button calling `setZone('Asia/Seoul')`; both show `2026-12-12 08:03`; `st-zone` is `Asia/Seoul`.
  - `a bare date is unchanged under every setting`: a probe of `2026-12-11` under `utc`, `ny`, `Europe/Paris`, `Pacific/Kiritimati`.
- [ ] **Step 4: Run** the three files: they fail (missing modules, the old signature).
- [ ] **Step 5: Implement** `apps/web/src/zone.ts`, then `isoDateTime`: a bare date as is; a date-time with no zone designator read as UTC, one with `Z` or an offset as that instant; `YYYY-MM-DD HH:MM` (`hourCycle: 'h23'`) in `timeZone`, in UTC when `isZone(timeZone)` is false; one cached `Intl.DateTimeFormat` per zone name (a notices list formats a thousand rows). Rewrite its comment: plain server stamps are UTC, not New York wall-clock times. Then `apps/web/src/displayZone.tsx`, modelled on `LangProvider` in `apps/web/src/i18n/index.tsx` (state from `parseZone(localStorage.getItem(ZONE_KEY))`, an effect that stores it), and wrap `<App />` in `DisplayZoneProvider` in `apps/web/src/main.tsx`.
- [ ] **Step 6: Callers.** Each takes `const stamp = useStamp()` and shows `stamp(x)` instead of `isoDateTime(x)`: `apps/web/src/components/RunHeader.tsx`, `apps/web/src/components/VisionReviewEntry.tsx`, `apps/web/src/components/SystemNotices.tsx`, `apps/web/src/components/NoticeList.tsx`, `apps/web/src/pages/IbSim.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/pages/VrRun.tsx`, `apps/web/src/pages/RunsList.tsx`, `apps/web/src/pages/Sim.tsx`. The Pending table's Detected cell in `apps/web/src/components/forms/PendingRow.tsx` shows `stamp(row.createdAt).slice(0, 10)` instead of `isoDate(row.createdAt)` (planner's call: it is a stored timestamp, so its day follows the selector). No other `isoDate` caller changes: they show trading dates.
- [ ] **Step 7: Caller tests.** `apps/web/src/components/NoticeList.test.tsx`, `a notice time follows the display zone`: under `DisplayZoneProvider` with `st-zone` = `Europe/Paris`, `sentAt: '2026-12-11 23:03:02'` shows `2026-12-12 00:03`. `apps/web/src/components/forms/PendingRow.test.tsx`, `Detected follows the display zone and the trade date does not`: `createdAt: '2026-12-11 23:03:02'` shows `2026-12-11` under `utc` and `2026-12-12` under `Europe/Paris`; the trade-date input holds `2026-11-10` under both.
- [ ] **Step 8: Run** `bun test apps/web` and `bun run typecheck`: all pass (a test that pinned a `Z` stamp in the machine's zone now pins its UTC text).
- [ ] **Step 9: Docs.** `docs/agentic_dev/shared/web-shell.md`: a section `## The display time zone` (the key, the four values, the fallback to `utc`, what `isoDateTime` reads and writes, that a bare date is never shifted, the Detected day), `Code:` and `Tests:` lines for the files above; `docs/agentic_dev/shared/timestamps.md`: link that section from `Read with:`; `docs/agentic_dev/strategies/mr/web-pending.md`: Detected is the arrival day in the display zone (a link, not a restatement).
- [ ] **Step 10: Commit** `feat: stored timestamps are shown in the display time zone`.

### Task 3: Web: New York event times carry "ET"

**Files:** Modify `apps/web/src/format.ts`, `apps/web/src/format.test.ts`, `apps/web/src/nyClock.test.ts`, `apps/web/src/catalog.test.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, the web tests that pin a New York clock, `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/candles-ui.md`, `docs/agentic_dev/shared/split-decisions.md`, `docs/agentic_dev/strategies/ib/cycle-view.md`, `docs/agentic_dev/strategies/ib/web.md`.

**Interfaces:** Produces `export const ET = 'ET'` in `apps/web/src/format.ts`. `nyDateTime` answers `YYYY-MM-DD HH:MM ET`, `nyClock` `HH:MM ET`; `nyDate` still answers `YYYY-MM-DD`; `—` stays `—`. (Planner's call: the code goes into the formatters, so every text that embeds them gets it and en and ko cannot differ.)

- [ ] **Step 1: Failing tests.** In `apps/web/src/nyClock.test.ts` and the `nyDateTime` block of `apps/web/src/format.test.ts` every expected clock gains ` ET` (`nyClock('2026-12-08T15:00:00.000Z')` is `10:00 ET`; `nyDateTime('2026-11-09T20:30:00Z')` is `2026-11-09 15:30 ET`); the `nyDate` expectations stay. In `apps/web/src/catalog.test.ts`, `the zone code reads the same in en and ko`:
  - `ib.cycles.detail.sent` with `time: nyClock('2026-12-08T09:30:00.000Z')`: en `Sent 04:30 ET`, ko `04:30 ET 발송`.
  - `settings.splits.readAt` with `time: nyDateTime('2026-12-11T17:15:00Z')`: en `Last read 2026-12-11 12:15 ET`, ko `마지막으로 읽은 시각 2026-12-11 12:15 ET`.
  - `ib.undo.line` with `how: 'H', days: 'D', n: 2, time: '2026-12-11 12:15 ET'`: en `Last settle: H for D (2 fills), 2026-12-11 12:15 ET.`, ko `마지막 확정: D, H (체결 2건), 2026-12-11 12:15 ET.`
- [ ] **Step 2: Run** the three files: they fail.
- [ ] **Step 3: Implement** `ET` and the two formatters. In both catalogs drop the New York words that follow `{time}` in `settings.splits.readAt` and `ib.undo.line` (the values in Step 1). (Planner's call: only these two; the column heads "Newest (New York)" and "Oldest (New York)" and the prose that names a clock, such as "17:00 New York time", stay.)
- [ ] **Step 4: Run** `bun test apps/web`. A failing assertion that pins a clock from `nyClock` or `nyDateTime` gains ` ET`; no other edit to an existing test is acceptable. Then `bun run typecheck`.
- [ ] **Step 5: Docs.** `docs/agentic_dev/shared/web-shell.md`: a section `## Event times carry ET` (which formatters, that the code is not translated, that `nyDate` is a New York date with no code). Where a topic quotes these texts or names the formatters, state the new form and link that section: `docs/agentic_dev/shared/candles-ui.md` (the table's times), `docs/agentic_dev/shared/split-decisions.md` ("Last read {time}"; this file is 349 bytes under its cap, so the edit must not grow it), `docs/agentic_dev/strategies/ib/cycle-view.md` (the Sent cell, "resent HH:MM ET"), `docs/agentic_dev/strategies/ib/web.md` (`ibSeenText.ts`).
- [ ] **Step 6: Run** `bun test`: all pass. **Commit** `feat: New York event times carry ET`.

### Task 4: Web: the time zone selector

**Files:** Create `apps/web/src/components/ZoneSelect.tsx`, `apps/web/src/components/ZonePicker.tsx` and a test next to each. Modify `apps/web/src/zone.ts`, `apps/web/src/zone.test.ts`, `apps/web/src/components/Layout.tsx`, `apps/web/src/AppMenu.test.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `docs/agentic_dev/shared/web-shell.md`.

**Interfaces:**
- Consumes `useDisplayZone`, `parseZone`, `isZone`, `localZone` (Task 2).
- `apps/web/src/zone.ts` gains: `zoneCode(timeZone: string, at: Date): string` (the short name from `Intl` with `timeZoneName: 'short'`: the `en-GB` name unless it starts with `GMT`, else the `en-US` name; so `CET`, `EST`, or `GMT+9` where the browser has no letters); `zoneLabel(zone: DisplayZone, t: (key: string) => string, local: string = localZone(), at: Date = new Date()): string`; `zoneNames(intl: { supportedValuesOf?: (key: 'timeZone') => string[] } = Intl): string[]` (without `UTC`, the selector's first choice; `[]` when the function is missing); `searchZones(names: string[], query: string): string[]`.
- `ZoneSelect({ onChoose, local, at }: { onChoose: () => void; local?: string; at?: Date })`; `ZonePicker({ onClose, names }: { onClose: () => void; names?: string[] })`.

The control (planner's call): a native `<select data-testid="zoneSelect">` in the top bar's right group, before the theme button. Options, by value: `utc` "UTC", `local` "Local · CET", `ny` "New York", then, only while the setting is an IANA name, that name as its own option, then `pick` "Choose a zone…". The selected option names the current zone. `pick` never becomes the value: it calls `onChoose`. `Layout` holds the open state and renders `ZonePicker` after `</footer>`, outside `<header>`: the header's `backdrop-blur` makes it the containing block of a `fixed` child, so a dialog inside it would be clipped to the bar. `ZonePicker` is the shared `Modal` with a search `Input` (`data-testid="zoneSearch"`, `data-autofocus`) over one button per zone (`data-zone="<name>"`, the current one `aria-current="true"`); a click, or Enter in the field on the first match, calls `setZone(name)` and `onClose()`.

Narrow screens (planner's call): the right group already wraps under the menu (`flex-wrap`); the select is capped at `max-w-[10rem]` and truncates, so a long zone name cannot push Sign out off the bar; the dialog is the full-width `Modal` and its list scrolls inside `max-h-[50vh] overflow-y-auto`.

Catalog keys (both files, sorted):

| Key | en | ko |
| --- | --- | --- |
| `zone.choose` | Choose a zone… | 시간대 선택… |
| `zone.hint` | Stored times are shown in this time zone. Times marked ET are New York time. Trading dates never change. | 저장된 시각을 이 시간대로 표시합니다. ET로 표시된 시각은 뉴욕 시간입니다. 거래일은 바뀌지 않습니다. |
| `zone.label` | Time zone | 시간대 |
| `zone.local` | Local | 현지 시간 |
| `zone.none` | No time zone matches. | 일치하는 시간대가 없습니다. |
| `zone.ny` | New York | 뉴욕 |
| `zone.pickTitle` | Choose a time zone | 시간대 선택 |
| `zone.search` | Search time zones | 시간대 검색 |

`zone.label` is the select's `aria-label`, `zone.hint` its `title`, `zone.pickTitle` the dialog's title, `zone.search` the field's label and placeholder.

- [ ] **Step 1: Failing zone tests** in `apps/web/src/zone.test.ts`:
  - `zoneCode`: `Europe/Paris` at `2026-12-12T10:00:00Z` is `CET`, at `2026-07-01T10:00:00Z` `CEST`; `America/New_York` in December `EST`; `Asia/Seoul` `GMT+9`.
  - `zoneLabel` with the real catalogs (`lookup`), `local` = `Europe/Paris`, `at` = `2026-12-12T10:00:00Z`: `utc` → `UTC` in en and ko; `local` → `Local · CET` / `현지 시간 · CET`; `ny` → `New York` / `뉴욕`; `Asia/Seoul` → `Asia/Seoul` in both.
  - `zoneNames()` has `Asia/Seoul` and `America/New_York` and no `UTC`; `zoneNames({})` is `[]`.
  - `searchZones` over `['Asia/Seoul', 'America/New_York', 'Europe/Paris']`: `''` gives all three in order; `new york`, `New_York` and `america/new` give `['America/New_York']`; `SEOUL` gives `['Asia/Seoul']`; `zzz` gives `[]`. `searchZones([], 'Asia/Seoul')` is `['Asia/Seoul']` and `searchZones([], 'Mars/Phobos')` is `[]`: when no name matches, a query that is itself a zone is the one result.
- [ ] **Step 2: Failing component tests.** `apps/web/src/components/ZoneSelect.test.tsx` (under `LangProvider` and `DisplayZoneProvider`, `local="Europe/Paris"`, `at` = `2026-12-12T10:00:00Z`):
  - `names the current zone, UTC by default`: value `utc`; the option texts are `UTC`, `Local · CET`, `New York`, `Choose a zone…`.
  - `a chosen zone is its own option`: with `st-zone` = `Asia/Seoul` the values are `utc`, `local`, `ny`, `Asia/Seoul`, `pick` and the value is `Asia/Seoul`.
  - `choosing New York stores ny and re-renders a stamp on screen`: a probe of `2026-12-11 23:03:02` turns to `2026-12-11 18:03`; `st-zone` is `ny`.
  - `Choose a zone… asks for the picker and leaves the setting`: `onChoose` called once, value still `utc`.
  - `Korean labels, the same codes`: under `st-lang` = `ko` the texts are `UTC`, `현지 시간 · CET`, `뉴욕`, `시간대 선택…`.

  `apps/web/src/components/ZonePicker.test.tsx` (`names` = the three zones above):
  - `filters as the owner types`: `new york` leaves only the `America/New_York` button.
  - `choosing a zone stores it and closes`: a click on `Asia/Seoul`: `st-zone` is `Asia/Seoul`, `onClose` called once.
  - `Enter chooses the first match`: `paris` then Enter: `st-zone` is `Europe/Paris`.
  - `no match says so`: `zzz` shows "No time zone matches." and no button.
  - `with no zone list a typed zone can still be chosen`: `names` = `[]`, `Asia/Seoul` typed: one button, `Asia/Seoul`.
  - `closing changes nothing`: Escape: `onClose` called, `st-zone` as before.

  `apps/web/src/AppMenu.test.tsx`, `the top bar has the time zone selector and its picker opens outside the header` (the app under `DisplayZoneProvider`): `header [data-testid="zoneSelect"]` exists; after choosing `pick`, `[role=dialog]` exists and `header [role=dialog]` does not.
- [ ] **Step 3: Run** the four files: they fail.
- [ ] **Step 4: Implement** the four `zone.ts` functions (`searchZones` compares lower-cased text with `_` and `/` read as spaces), the catalog keys, `ZoneSelect`, `ZonePicker`, and the `Layout` wiring. The select takes the look of the theme and language buttons (`rounded border border-border px-2 py-1 text-xs`).
- [ ] **Step 5: Run** `bun test apps/web` and `bun run typecheck`: all pass.
- [ ] **Step 6: Docs.** `docs/agentic_dev/shared/web-shell.md`: the selector in the first row's sentence of "The two-row menu", and a section `## The time zone selector` (the choices and their labels, that codes and IANA names are not translated, the picker and its search, the typed-name rule, why the dialog is outside the header, the narrow-screen form), with `Code:` (`ZoneSelect`, `ZonePicker`, `Layout`, the `zone.ts` functions) and `Tests:` lines.
- [ ] **Step 7: Run** `bun test`: all pass. **Commit** `feat: the display time zone selector in the top bar`.

### Task 5: The #68 fixes: the Korean wording and the pending row's line

**Files:** Modify `apps/web/src/i18n/ko.json`, `apps/web/src/components/forms/CreateRunFormCost.test.tsx`, `apps/web/src/components/forms/PendingRow.tsx`, `apps/web/src/components/forms/PendingTable.tsx`, `apps/web/src/components/forms/PendingRowLayout.test.tsx`, `docs/agentic_dev/strategies/mr/web-pending.md`.

- [ ] **Step 1: Failing tests.** In `apps/web/src/components/forms/CreateRunFormCost.test.tsx` the pinned text becomes `expect(lookup('ko', 'costDefaultFailed')).toBe('수수료 설정을 불러오지 못했습니다. 직접 입력하세요.')`; the en text stays `Couldn't load the default cost. Enter one.` In `apps/web/src/components/forms/PendingRowLayout.test.tsx`, `the pinned actions cell draws its own bottom line`: the row's last cell has the classes `sticky right-0`, `!border-b-0` and `shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]`; the header's last cell has `sticky right-0`, `!border-b-0` and `shadow-[inset_0_-1px_0_hsl(var(--border))]`.
- [ ] **Step 2: Run** both files: they fail.
- [ ] **Step 3: Implement.** The ko value; the two class lists (planner's call: the technique, and the header cell with the row cell). In a `border-collapse` table the row line belongs to the table grid, and the pinned cell's `bg-card` covers half of it; the cell therefore gives up its grid border and draws the same line as an inset shadow, the row at 60% like `Td`, the header at full strength like `Th`.
- [ ] **Step 4: Run** `bun test apps/web`: all pass.
- [ ] **Step 5: Look at it in a browser** (tests cannot see a line): on a database with a mean-reversion pending row (the demo seed builds only IB runs), open `#/mr/pending` at a width where the table scrolls sideways and compare the line under the Confirm and Reject cell with the rest of the row, in dark and light, scrolled and not. With no browser or no such row, or if the line sits a pixel off, say so in the report: do not tune blind, do not claim it was checked.
- [ ] **Step 6: Docs.** `docs/agentic_dev/strategies/mr/web-pending.md`: the pinned cell draws its own row line (one clause where the columns are listed).
- [ ] **Step 7: Run** `bun test` and `bun run typecheck`: all pass. **Commit** `fix: the pending row's line under the pinned cell, and the Korean default-cost text`.
