# Shared: Stored timestamps
Scope: how the app stores and reads a moment in time: the UTC session of every database connection, what a plain `YYYY-MM-DD HH:MM:SS` on the wire means, and who writes and reads a `TIMESTAMP` column.
Read with: [migrations.md](migrations.md), [web-shell.md](web-shell.md#the-display-time-zone), [notices.md](notices.md).
Main code: `apps/server/src/db/client.ts`, `apps/server/src/db/schema.ts`

## Every session is UTC
`getDb` creates the only connection pool of the app (the server, the scripts and the tests all go through it). `pinSessionUtc` listens to the pool's `connection` event and sends `SET time_zone = '+00:00'` (`SESSION_TIME_ZONE`) on each new connection. mysql2 emits the event after a connection connects and before the caller gets it, so the `SET` is that connection's first command and any query on it is queued behind the `SET`. A connection whose `SET` fails is logged and destroyed, never used. The pool also has `timezone: 'Z'`, so a JS `Date` bound as a parameter is sent as UTC text. A `TIMESTAMP` column keeps the instant in UTC internally; with the session in UTC, `DEFAULT CURRENT_TIMESTAMP`, `now()` and `FROM_UNIXTIME(<epoch seconds>)` write, and a `SELECT` reads, UTC text whatever zone the database server runs in.
- Code: `apps/server/src/db/client.ts` (`getDb`, `pinSessionUtc`, `SESSION_TIME_ZONE`, `SessionConn`)
- Tests: `apps/server/test/session-utc.test.ts`, `apps/server/test/db-session-utc.test.ts`

## A plain stamp on the wire is UTC
`dateStrings: true` makes the driver return a `TIMESTAMP` as the plain string `YYYY-MM-DD HH:MM:SS`, and the schema columns (`mode: 'string'`) pass it to the JSON wire as it is. That string has no zone mark and is UTC: a reader turns it into an instant by reading it as UTC (`new Date(stamp.replace(' ', 'T') + 'Z')`), never as local or New York time. A moment the server computes (an epoch in ms, an ISO string) is sent as that, not as a plain stamp. A `DATE` column (`trade_date`, `closed_on`) is a calendar day, not an instant, and has no zone.
- Code: `apps/server/src/db/client.ts` (`getDb`), `apps/server/src/pipeline/close-tickers.ts` (`createdOn`)
- Tests: `apps/server/test/db-session-utc.test.ts`

## Who writes and who reads a timestamp
The audit (every `now()`, `FROM_UNIXTIME`, `unix_timestamp`, `CURRENT_TIMESTAMP` and `createPool` in `apps/server`, `scripts` and `packages`) found:
- A `TIMESTAMP` column is created with `defaultNow()` (`DEFAULT CURRENT_TIMESTAMP`) in the schema files; the repositories do not write it, so the row's time is the database's `now()` in UTC.
- A repository stamps a moment with a raw `now()` (reports, asks, answers, holds, releases, outcomes, backfills, the split calendar's marks, IB pending detection) or with `FROM_UNIXTIME(<epoch seconds>)` (an IB day log at a given moment, the capture queue's cutoff, the simulation drafts sweep); the epoch comes from a JS `Date` as whole seconds. No writer passes a JS `Date` or a formatted string for a `TIMESTAMP`.
- An instant a caller needs as a number is read with `unix_timestamp(col)` (seconds for IB day logs, ms `* 1000` for the others), which is exact in any session zone. A plain stamp is read as a string only where the web shows it (`created_at`, `sent_at`, `edited_at`), and as such it is UTC.
- The one server reader of a plain stamp is `createdOn`, which appends `Z` before it turns a run's `createdAt` into a New York day.
- `getDb` is the only `createPool` or `createConnection` in the app, the scripts and the packages outside the tests.
- Code: `apps/server/src/db/repos-price-bars.ts` (`priceBarTickers`), `apps/server/src/db/repos-ib.ts` (`FROM_UNIXTIME`), `apps/server/src/db/repos-capture-choice.ts` (`FROM_UNIXTIME`), `apps/server/src/db/repos-sim.ts` (`sweepDrafts`), `apps/server/src/db/repos-split-calendar.ts` (`now`), `apps/server/src/pipeline/close-tickers.ts` (`createdOn`)
- Tests: `apps/server/test/db-session-utc.test.ts`
