import { Hono } from 'hono'
import { RUN_TRANSITIONS } from '../../domain/run-transitions'
import { cancelOpenOrders } from '../../domain/order-ops'
import { withRunLock, withRunLocks } from '../../domain/run-lock'
import type { HttpDeps } from '../app'
import { announceClosedRun } from '../close-notice'
import type { RunStatus } from '../../domain/repo-types'
import { parseId } from '../params'

export const RUN_STATUSES_SERVER = ['active', 'paused', 'closed'] as const satisfies readonly RunStatus[]
const isRunStatus = (x: unknown): x is RunStatus => (RUN_STATUSES_SERVER as readonly unknown[]).includes(x)

export function runsStatusRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.post('/runs/bulk-status', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    const ids = body?.ids
    const status = body?.status
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500
      || !ids.every((x: unknown) => Number.isInteger(x) && (x as number) > 0)) {
      return c.json({ error: 'invalid ids' }, 400)
    }
    if (!isRunStatus(status)) return c.json({ error: 'invalid status' }, 400)
    // eligible sources = every status whose transition table allows -> status;
    // one batched UPDATE applies the same guard in SQL (see runRepo.updateStatusMany)
    const from = RUN_STATUSES_SERVER.filter((f) => RUN_TRANSITIONS[f].includes(status))
    // under the runs' locks (taken in ascending id), so a close waits for a fill edit already running on a run;
    // a close cancels the open orders of each run it is about to close (the same guard as the SQL), before the status write
    const { updated, closed } = await withRunLocks(ids, async () => {
      const closing: { id: number; ticker: string; cancelled: number }[] = []
      if (status === 'closed') {
        // one read of the requested runs (mean reversion only: another strategy's id is not among them), ascending id
        const runs = (await deps.repos.runRepo.getMany(ids)).sort((a, b) => a.id - b.id)
        for (const run of runs) {
          if (from.includes(run.status)) closing.push({ id: run.id, ticker: run.ticker, cancelled: await cancelOpenOrders(deps.repos, run.id) })
        }
      }
      return { updated: await deps.repos.runRepo.updateStatusMany(ids, from, status), closed: closing }
    })
    for (const run of closed) await announceClosedRun(deps, run, run.cancelled)
    if (status !== 'closed') return c.json({ updated })
    return c.json({ updated, cancelledOrders: closed.reduce((n, run) => n + run.cancelled, 0) })
  })
  r.patch('/runs/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    const status = body?.status
    if (!isRunStatus(status)) return c.json({ error: 'invalid status' }, 400)
    if (id === null) return c.json({ error: 'not found' }, 404)
    // the check and the write run under the run's lock, so a close waits for a fill edit already running on the run
    const done = await withRunLock(id, async () => {
      const run = await deps.repos.runRepo.get(id)
      if (!run) return { error: 'not found', code: 404 as const }
      // `?? []` guards legacy `done` rows until the enum migration lands
      if (!(RUN_TRANSITIONS[run.status] ?? []).includes(status)) return { error: 'invalid transition', code: 409 as const }
      // a close cancels the run's open orders first: should the status write then fail, the close can be retried (the other way round, a closed run keeps orders nothing can cancel)
      const cancelled = status === 'closed' ? await cancelOpenOrders(deps.repos, id) : null
      await deps.repos.runRepo.updateStatus(id, status)
      return { ticker: run.ticker, cancelled }
    })
    if ('error' in done) return c.json({ error: done.error }, done.code)
    if (done.cancelled === null) return c.json({ ok: true })
    await announceClosedRun(deps, { id, ticker: done.ticker }, done.cancelled)
    return c.json({ ok: true, cancelledOrders: done.cancelled })
  })

  return r
}
