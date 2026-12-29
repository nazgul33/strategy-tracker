# One server per database: design

Status: approved by the owner on 2026-12-29.

## Intent
On 2026-12-21 the production run "28 SOXL" got its morning orders twice: `mr_orders` rows 91 to 93 and again 94 to 96, the same three orders, and the digest was sent twice.

What happened:
- From 2026-12-11 to 2026-12-24 two servers ran on the production database. Every evening has two "16:05 fill capture reminder" rows, and most mornings have the digest plus "today's orders were already planned, so this run was not planned again", both written in the same second.
- The second server was most likely the staging container. It got its own database on 2026-12-28 (the staging database's first row is from that night), and from that day each job runs once again. This is read from the timestamps; the old staging settings are not in git.
- The morning plan checks "does this run have orders today?" and then writes, under `withRunLock`. That lock lives in one process (`apps/server/src/domain/run-lock.ts` says so: "a second app instance on the same DB stays unprotected"). On most mornings one server wrote first and the other saw its orders. On 2026-12-21 both passed the check.

The duplicate orders are the visible damage. The same hole is under every booking, edit and job: all of them rely on locks that one process holds.

Goal: a second server on a database that already has one does not run.

Non-goals: several servers sharing one database, a lock per run in the database, a change to any job.

Must not happen: the one real server refuses to start after a normal redeploy or after a crash, stops for good because the database restarted, or loses its database to a wrong server that kept retrying.

## Approaches
- **A. One server per database, enforced at start-up (recommended).** A named database lock held for the life of the process. Closes the hole for every job and every booking at once, in one small place. A wrongly configured second server stays idle and says so, in its log, on Telegram and on its web address.
- **B. A unique key on `mr_orders` (run, trade date, kind, bucket).** Stops this one duplicate. Reminders, bookings and the other strategies stay unprotected, and the agent docs name two orders of one kind for one bucket on one day as a case that exists (`docs/agentic_dev/strategies/mr/capture.md`, Known limits), so the key could refuse a row the app writes today.
- **C. Run locks in the database** (transactions with `SELECT ... FOR UPDATE`). The real answer if two servers were ever wanted. A large change to every write path, for a set-up the owner does not want.
- **D. Clean the three rows and do nothing else.** Staging has its own database now, so the cause is gone today. Nothing stops it from happening again with the next copied settings file.

## The lock
- **When.** In `main` of `apps/server/src/main.ts`, before the migrations, so two servers never migrate one database at once either. The lock connection is the server's first contact with the database (`getDb` only prepares a pool). A database that cannot be reached is the plain fatal error it is today, not a refusal.
- **What.** `GET_LOCK` on a name that holds the database's name (MariaDB lock names are shared by the whole database server, and the name is at most 64 characters; one that does not fit is cut and ends with `:` and the first 8 hex characters of the SHA-256 of the database's name, changed after the final review, 2026-12-29: two databases sharing their first 54 characters got one lock name), taken on a connection of its own, outside the pool, kept open until the process ends.
- **A dead holder lets go by itself.** The production database is on another host than the app. A server that dies without closing its connection (power loss, a network cut) would otherwise hold the lock for hours. So the lock connection sets its own session `wait_timeout` to 60 seconds, and the server checks on it every 20 seconds that it still holds the lock, which also keeps the connection alive. A dead server's lock is free about a minute after it died.
- **Not free at start.** The server tries for up to 90 seconds, longer than the 60 above, so a server restarted after a crash always gets the lock its dead predecessor held. After that it is refused. It asks without a wait first and, if that is refused, logs that it waits (changed after the final review, 2026-12-29: the log stayed empty for the whole wait).
- **A refused server stays up and does nothing.** It does not migrate, start a job or start the bot, and it does not try for the lock again. It does three things:
  - logs "Another server is already running on database {name}. One database takes one server. This server ({host}) is idle. If it should not use this database, stop it and give it a database of its own. If it is the right one, stop the other server, then restart this one.", where `{host}` is the machine's host name (changed after the final review, 2026-12-29: the line names its server and does not assume which one is wrong);
  - sends that line once to the allowed Telegram chats, straight to Telegram with nothing written to the database, in the language of `DIGEST_LANG` (the language setting in the database is not read);
  - opens its port and answers every request, `/api/health` too, with 503 and "This server is idle: another server is already running on its database. See the server log." (changed after the final review, 2026-12-29: the line showed the database's name to anyone who reaches the port).
- **Why not exit.** The production container has `restart: unless-stopped`. A server that exits would be started again and again, and would take the lock the next time the real server is down for a redeploy (`docker stop`, then a build that takes minutes). An idle server never takes it. The two-week double run of December also went unseen because nothing said so; the Telegram line and the 503 page say so.
- **Lost while running.** If the 20-second check finds the connection gone (the database restarted), the server connects again and takes the lock again.
- **Its own old session is not another server (added during the build, 2026-12-29).** After a connection is lost without a clean close, the database keeps the old session, and its lock, for up to the 60 seconds above, so the new connection is at first refused by the server's own old session. The lock knows the connection ids it opened during the outage; a refusal by one of them is not a loss, and the next check tries again, until 90 seconds from when its own old session is first seen holding the lock; the clock starts again when another of its own sessions holds it, and it is one the wall clock cannot move (changed after the final review, 2026-12-29: counted from the first failed check, a long outage ended in a false "another server" stop). What this costs is told in [the server lock's checks](../../agentic_dev/shared/runs-and-locks.md#the-server-locks-checks) (changed after the final review, 2026-12-29: the sentence here claimed more than can happen).
- **A free lock is never a loss (added during the build).** If the new connection is refused and the lock then reads as held by nobody (the old session ended between the two questions), the server tries again at the next check. It stops only for a real other session, or for one of its own still holding 90 seconds after it was first seen holding it; a lock read as free starts that clock again (changed after the final review, 2026-12-29: the same reason).
- **A check that hangs has failed (added during the build).** A check, or its new connection, that gets no answer in 10 seconds counts as a failed check, so a half-open connection cannot hide a lost lock. A connection the server gives up on is closed at the socket, so a stalled database does not collect one more connection at every check. At the first take at start-up each statement has the same 10 seconds, and the `GET_LOCK` that waits has its 90 on top; a timeout there is the ordinary fatal exit, never a refusal (changed after the final review, 2026-12-29: a network that dropped left the start waiting for ever, with no port, log line or message).
- **Lost to another server.** If another server has the lock by then, it sends the Telegram line "This server ({host}) stopped: another server took database {name}." (changed after the final review, 2026-12-29: the line names its server and does not assume which one is wrong), logs it, and exits at once with code 1, without the usual wait for work in flight: the database is no longer its own to write.
- **Released** by closing the connection at shutdown, after the jobs and the bot have stopped.
- **A stop signal** (changed after the final review, 2026-12-29: the server, PID 1 in its container, ignored it until the wait was over, and an exit at once during the start could leave a half-applied migration). `SIGTERM` and `SIGINT` are listened to before the lock is taken. While the server waits for the lock or is idle, it exits at once; from the lock being held until the start is finished, the signal is remembered and the ordinary shutdown runs when the start is finished. Docker's stop grace still applies.
- **Who is not touched.** The tests, the e2e smoke, the demo seed and the check scripts do not go through `main`, so they keep working beside a running server. `bun run --cwd apps/server dev` does go through `main` and is held to the rule.
- **What it does not decide.** The lock cannot tell the real server from a wrong one: the first to start wins. A wrong server started by hand while production is down takes the database, and production then comes up idle and says so.
- **Deploys.** A deploy must stop the old server before it starts the new one. Compose, which `prod_helpers/run_prod_container.sh` and `prod_helpers/run_staging_container.sh` run, replaces the old container before it starts the new one (changed after the final review, 2026-12-29: the staging script's own stop names a container that does not exist). A roll-out that starts the new one first would leave it idle.

## The three rows
Rows 94, 95 and 96 of `mr_orders` in production were deleted by hand on 2026-12-29, with the owner's word, after their content was saved to a file. They are exact copies of rows 91, 92 and 93 (same run, date, kind, bucket, shares, price and status, compared again just before the delete). Nothing stores an order's id: no column, no stored state, no notice and no Telegram button; a booked fill keeps what its screenshot said of the order (type, price, shares, time), not the order's id. No migration is written for this.

## Left to the builder
- Where the lock code lives and how it is injected so `main` stays testable.
- The catalog keys of the two Telegram lines (en and ko, as all owner-facing text).
- The exact lock name and how the database name is read (from the URL or with `SELECT DATABASE()`).

## Checks
- A DB-gated test on a scratch database: the second taker is refused while the first holds the lock, and succeeds after the first lets go.
- Unit tests with a fake connection: the 90-second wait, the refusal (nothing migrated, no job, no bot, the 503 answer, the one Telegram line), the lost connection that is taken again, the lost connection that another server took.
- `apps/server/test/main-boot-order.test.ts` pins the order of `main` on its source text; the lock is added to it (before `applyMigrations`) and its existing pins still hold.
- `bun test` with and without `TEST_DATABASE_URL`, and `bun run typecheck`, clean.
- Docs in the same change: the rule in `docs/agentic_dev/shared/runs-and-locks.md`, one line in `docs/agentic_dev/shared/design-record.md`, the comment in `apps/server/src/domain/run-lock.ts`, and a line in the owner's `README.md` that a staging or test server needs a database of its own.
