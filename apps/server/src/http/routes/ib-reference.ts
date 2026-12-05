import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { fetchIbReference } from '../../domain/ib/fetch-reference'
import { MORNING_PASS_AT, nyNowOf } from '../../domain/ib/order-day'
import { ibMorningIdle } from '../../pipeline/ib-day'
import { sendChangedOrders } from '../../wire/ib-orders'
import { httpNotify, ibRunParam } from './ib-entries'

export function ibReferenceRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  r.post('/runs/:id/reference', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id') ?? '')
    if (!run) return c.json({ error: 'not found' }, 404)
    if (!deps.askSplits) return c.json({ error: 'off' }, 503)
    // Before 04:30 the press does nothing, so it neither waits for a pass nor asks the provider.
    if (nyNowOf(deps).time < MORNING_PASS_AT) return c.json({ outcome: 'too-early', resent: false })
    await (deps.morningIdle ?? ibMorningIdle)()
    if (await deps.askSplits(run.ticker, nyNowOf(deps).today)) return c.json({ error: 'ib-split-pending' }, 409)
    const outcome = await fetchIbReference(run, { repos: deps.repos, now: nyNowOf(deps), fetchPreMarketPrice: deps.fetchPreMarketPrice })
    const resent = outcome === 'stored' && await sendChangedOrders(run, deps.defaultSettings.digestLang, {
      repos: deps.repos, now: nyNowOf(deps), notify: httpNotify(deps),
    }, { onlyReplace: true })
    return c.json({ outcome, resent })
  })

  return r
}
