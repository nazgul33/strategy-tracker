import { Hono, type Context } from 'hono'
import type { HttpDeps } from '../app'
import { parseId } from '../params'
import { BrokerAccountError, type BrokerAccounts } from '../../wire/broker/accounts'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The five session-guarded routes of the broker accounts. A `BrokerAccountError` answers its status and `{ error: code, ...extra }`; any other
 * throw is 500 `{ error: 'internal' }`, and only its class name is logged: a driver error can carry the sealed value in its message.
 */
export function brokerAccountsRouter(deps: HttpDeps): Hono {
  const r = new Hono()

  const guarded = (run: (c: Context, service: BrokerAccounts) => Promise<Response>) => async (c: Context): Promise<Response> => {
    const service = deps.brokerAccounts
    if (!service) return c.json({ error: 'off' }, 503)
    try {
      return await run(c, service)
    } catch (e) {
      if (e instanceof BrokerAccountError) return c.json({ error: e.code, ...e.extra }, e.status)
      console.error('broker accounts request failed:', c.req.method, c.req.path, e instanceof Error ? e.name : 'non-error')
      return c.json({ error: 'internal' }, 500)
    }
  }
  const notFound = (c: Context): Response => c.json({ error: 'not-found' }, 404)
  const badBody = (c: Context): Response => c.json({ error: 'invalid-body' }, 400)

  r.get('/broker/accounts', guarded(async (c, s) => c.json(await s.list())))
  r.post('/broker/accounts', guarded(async (c, s) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return badBody(c)
    return c.json(await s.add(body), 201)
  }))
  r.patch('/broker/accounts/:id', guarded(async (c, s) => {
    const id = parseId(c.req.param('id') ?? '')
    if (id === null) return notFound(c)
    const body: unknown = await c.req.json().catch(() => null)
    if (!isObject(body)) return badBody(c)
    return c.json(await s.edit(id, body))
  }))
  r.delete('/broker/accounts/:id', guarded(async (c, s) => {
    const id = parseId(c.req.param('id') ?? '')
    if (id === null) return notFound(c)
    await s.remove(id)
    return c.json({ ok: true })
  }))
  r.post('/broker/accounts/:id/test', guarded(async (c, s) => {
    const id = parseId(c.req.param('id') ?? '')
    if (id === null) return notFound(c)
    return c.json(await s.test(id))
  }))
  return r
}
