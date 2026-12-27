# Nine faults: followups

Plan: `docs/superpowers/plans/2026-12-27-nine-faults.md`. It fixed the nine suspected faults of `docs/superpowers/followups/2026-12-26-mr-naming-followups.md`; what was noticed on the way and left alone is here. "Read" means found by reading the code and not run.

## Can cost a fill or a wrong order
- A broker read that keeps failing (expired keys, a changed `BROKER_SECRET_KEY`) is only logged: no Telegram message and no sign on the panel (`apps/server/src/wire/broker/sweeps.ts`; read).
- After a day or two of failed broker reads, orders that were never stored are missed until a restart reads the last 7 days (`readFrom` in `apps/server/src/domain/broker/account-read.ts`; read).
- Closing a run drops its orders that are not taken in yet, with a log line only (`apps/server/src/domain/broker/intake.ts`; read).
- A sync queued while its account is edited asks for a session with the row read before the edit, and could keep one with the old credentials (`apps/server/src/wire/broker/sweeps.ts`; read).
- A pending split that another job writes in the middle of an Infinite Buying pass is not seen by that pass (`planRun` in `apps/server/src/pipeline/ib-day-run.ts`; read).
- The message of a pre-market jump hold takes no send turn: with two jobs at the same moment, "cancel the orders" can arrive before the orders it means (`apps/server/src/wire/ib-split-jump.ts`; read).

- A mean-reversion run that fault 1 had already damaged (a confirmed answer with 0 shares, then an edit or an "Update" that brought the old shares back): with those shares sold since, a recalculation is refused (`bucket-not-held`) until that sale is deleted (read); with a later split answered from the wrong count, every recalculation that takes in that answer is refused (`split-stale`), with no way out in the app (reproduced on `rebuildState` in `apps/server/src/domain/mr/recompute.ts`). Nothing is written by a refused one. The query in the pull request finds such runs.

## Several Infinite Buying runs on one ticker
- From 07:00 the stored-closes fraction notice names only the runs not served yet (`ibMorningPass` in `apps/server/src/pipeline/ib-day.ts`; read).
- A screenshot that is not pinned to a run books nothing and is answered as ambiguous (`apps/server/src/wire/capture-route.ts`); by design, but frequent with several runs.

## Minor
- On a cycle that a write has ended, the settings route still counts `reverseFrom: 'now'` as honoured, and the run detail's `cycle.ended` is false until the end morning (read).
- When the newest order list has no limit take-profit, a withdrawn take-profit sends no line (`apps/server/src/wire/ib-take-profit-notice.ts`; read).
- After a fully successful "Confirm checked" the focus falls to the page's body; on a press that only clears, the confirm step is still titled "Confirm checked" and the group's line says "no change".
- The way out of a held run with fills on or after the split's day (delete them, answer, book them again) is told only after an answer is refused, not in the banner or the question.
- A price or a fee that does not parse can still answer the raw `invalid usd` (`apps/server/src/domain/mr/confirm-pending.ts`), and a Telegram "Yes" on a row with a refused price names only the code.
- The 16:05 screenshot reminder goes out also when every run is on a broker account (`runReminder` in `apps/server/src/pipeline/day.ts`; read).
- `docker-compose.yml` uses `MARIADB_PORT` with no default, and neither `README.md` nor `.env.example` names it (not tried).
- `docs/agentic_dev/shared/migrations-2.md` is at its size cap: the next migration's notes need a new file.
