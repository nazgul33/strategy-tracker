import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'

/** The Broker panel's two routes: what the run's account shows, and the owner's answer to an ask. */
export function runBrokerRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  r.get('/runs/:id/broker', async (c) => {
    const panel = deps.brokerPanel
    if (!panel) return c.json({ broker: null })
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'invalid id' }, 400)
    const got = await panel.panel(id)
    if (got === null) return c.json({ error: 'not found' }, 404)
    return c.json(jsonBig(got))
  })

  r.post('/runs/:id/broker/asks/:orderId', async (c) => {
    const panel = deps.brokerPanel
    if (!panel) return c.json({ error: 'not found' }, 404)
    const id = parseId(c.req.param('id'))
    const orderId = parseId(c.req.param('orderId'))
    if (id === null || orderId === null) return c.json({ error: 'invalid id' }, 400)
    const body: unknown = await c.req.json().catch(() => null)
    const to = typeof body === 'object' && body !== null ? (body as { to?: unknown }).to : undefined
    if (to !== 'run' && to !== 'personal') return c.json({ error: 'invalid to' }, 400)
    const out = await panel.answer(id, orderId, to === 'run' ? { route: 'run', runId: id } : { route: 'personal' })
    switch (out.kind) {
      case 'now': return c.json({ answered: 'now', route: out.route, runId: out.route === 'run' ? out.runId : null })
      case 'before': return c.json({ answered: 'before', route: out.route, runId: out.runId })
      case 'stale': return c.json({ error: 'route-stale' }, 409)
      case 'no-ask': return c.json({ error: 'not found' }, 404)
    }
  })

  return r
}
