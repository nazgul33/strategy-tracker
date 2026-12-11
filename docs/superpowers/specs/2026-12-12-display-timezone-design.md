# Display time zone, UTC timestamps, and the #68 fixes: design

Status: approved by the owner 2026-12-12 (short design: a small change).

## Intent

The #68 browser check found that the web shows stored timestamps in UTC without saying so: a Telegram photo sent at 00:02 CET appears as
`23:03` of the day before. The owner wants every time on screen to be unambiguous, and to choose the zone the stored timestamps are shown in,
per browser. Two other #68 findings ride along: a Korean wording and the pending row's separator line.

## Decisions (the owner's)

1. **Storage.** Every stored timestamp is UTC. Fix the code comments and the agent docs that say otherwise (`isoDateTime` in
   `apps/web/src/format.ts` claims the server's plain stamps are New York wall-clock times; they are UTC).
2. **Display time zone selector** at the upper right of the app's top bar, remembered **per browser**. Choices:
   - **UTC** (the default),
   - **Local**: the browser's own zone,
   - **New York** (`America/New_York`),
   - **A chosen zone**: picking it shows a time zone selector to choose any zone.
   The selector governs the **stored timestamps** (created-at, notice times, Vision review times, sim times: every `isoDateTime` caller).
3. **Event times** that are New York by nature (price-bar times, split-calendar reads, IB "sent at" clocks: the `nyDateTime`, `nyClock`
   callers) stay in New York time, and the zone is shown with them.
4. **Trading dates** stay plain market dates (a fill's date, a cycle's day, an order's date): never shifted by any zone.
5. **Korean text**: `costDefaultFailed` (ko) becomes "수수료 설정을 불러오지 못했습니다. 직접 입력하세요."
6. **Approach 1** (below), and document the contract.

## Approaches

1. **(Chosen.) The web reads the server's plain timestamps as UTC.** The server pins every database connection's session to UTC and keeps
   sending `YYYY-MM-DD HH:MM:SS`; one shared web formatter reads that as UTC and shows it in the chosen zone. Small diff, no API change; the
   UTC contract is a documented convention, pinned by tests.
2. Every timestamp leaves the server as ISO 8601 with `Z`. Self-describing, but every route, DTO and test changes for no visible difference.
3. The server converts to the browser's zone per request. Ruled out: the choice is per browser, so every request would carry the zone.

## The design

- **Server: UTC session.** Every pooled MariaDB connection runs `SET time_zone = '+00:00'` (the mysql2 pool's connection event, or the
  equivalent in `apps/server/src/db/client.ts`), so `TIMESTAMP` columns (all 30-odd stored timestamps are `TIMESTAMP`) read and
  `DEFAULT CURRENT_TIMESTAMP`/`NOW()` write in UTC whatever the database server's zone is. MariaDB keeps `TIMESTAMP` in UTC internally, so
  existing rows read correctly; no migration.
- **Audit (builder):** every place the app writes a timestamp column from a JS value or a formatted string must write UTC; list what was
  found and fix any non-UTC writer. A DB-gated test pins that a connection's session is UTC and that a written `NOW()` round-trips as UTC.
- **Web: one formatter, one setting.**
  - The display zone is a per-browser setting in `localStorage` (like `st-lang` and `st-theme`), shared through a small React context so
    every timestamp re-renders when it changes. Values: `utc` (default), `local`, `ny`, or an IANA zone name.
  - `isoDateTime` (or its successor) reads a plain server stamp as UTC, and an explicit `Z`/offset as that instant, and formats it in the
    chosen zone. A bare date stays as is.
  - The zone list comes from the browser (`Intl.supportedValuesOf('timeZone')`), searchable; no new dependency.
  - The selector sits at the upper right of the top bar and names the current zone (for example "UTC", "Local · CET", "New York",
    "Asia/Seoul"); its labels are en/ko, zone codes and IANA names are not translated.
- **Event times** (`nyDateTime`, `nyClock` and the texts that embed them) show the zone as "ET". Zone codes ("ET", "UTC") are not translated: the same text in en and ko.
- **Trading dates**: no change; a test pins that a bare date is never shifted, in any chosen zone.
- **#68 row line**: the pending row's pinned actions cell (`sticky right-0` in `apps/web/src/components/forms/PendingRow.tsx`) draws its
  own bottom separator so it matches the rest of the row (the browser check showed a different, hard-to-see line under that cell).
- **Docs**: the UTC contract (server session, plain stamps are UTC) in the shared topic that owns storage and in the web shell topic; the
  display zone and the ET label in `docs/agentic_dev/shared/web-shell.md`; fix the `isoDateTime` comment.

## Non-goals

- Telegram texts keep their current New York wording.
- No server-side setting; no change to any API's format.
- The System notices list does not auto-refresh (noted in #68, not changed).

## Anti-goals

- A trading date shown on another day because of a zone.
- A time shown without its zone being knowable: a stored timestamp follows the visible selector; an event time carries "ET".

## Left to the builder

The selector's exact control (a menu or a select with a search field), its narrow-screen form, the file split, and the audit's findings.
