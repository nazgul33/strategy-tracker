# One server per database: followups

Spec: `docs/superpowers/specs/2026-12-29-one-server-per-database-design.md`, plan `docs/superpowers/plans/2026-12-29-one-server-per-database.md`. The as-built rules are in [the server lock](../../agentic_dev/shared/runs-and-locks.md#one-server-per-database).

## Known limits
- The first server to start wins, even if it is the wrong one.
- An older version without the lock can run beside a new one; no code here can prevent it.
- Up to 5 seconds of writes can follow a lost lock while the Telegram line is sent.

## Follow-ups
- The default 5-second wait of `stopForLostLock` is run by no test.
- The lost-lock stop has never run through `main` end to end (a two-process test: kill A's lock session, let another connection take the lock, expect exit code 1), nor has a real Telegram send from either path.
- `prod_helpers/run_staging_container.sh` stops a container name the compose file does not use.
- After a deploy, the production script could poll `/api/health` for about two minutes and print the result, so a refused new server is seen at once (no health check exists in the Dockerfile or the compose files; a refused container shows "Up").
- The production script stops the old container before it builds the image; building first would shorten the time the database has no server, in which a wrong server could take it.
