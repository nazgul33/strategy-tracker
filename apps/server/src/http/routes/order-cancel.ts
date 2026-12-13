import { Hono } from 'hono'
import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import { langOf, bucketNo, t as tgT } from '@st/telegram/i18n'
import { cancelOrder } from '../../domain/booking'
import type { HttpDeps } from '../app'
import { parseId } from '../params'
import { refusalStatus } from '../split-conflict'
import { broadcastNotice } from '../../wire/broadcast'

// The owner's cancel of one open order. A closed run is a record: it answers 409 `run-closed` and cancels nothing.
export function orderCancelRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.post('/runs/:id/orders/:orderId/cancel', async (c) => {
    const id = parseId(c.req.param('id'))
    const orderId = parseId(c.req.param('orderId'))
    if (id === null || orderId === null) return c.json({ error: 'order-not-found' }, 404)
    const body = await c.req.json().catch(() => ({}))
    let order
    try {
      order = await cancelOrder(id, orderId, body?.reason, { repos: deps.repos, today: deps.today() })
    } catch (e: any) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      const code = e?.message
      if (code === 'invalid-reason') return c.json({ error: 'invalid-reason' }, 400)
      if (code === 'order-not-found') return c.json({ error: 'order-not-found' }, 404)
      if (code === 'order-not-open') return c.json({ error: 'order-not-open' }, 409)
      return c.json({ error: code ?? 'error' }, 422)
    }
    const lang = langOf(deps.defaultSettings.digestLang)
    const text = tgT('order-cancelled', lang, {
      kind: order.kind,
      bucket: bucketNo(order.bucketIdx),
      price: formatUsd(order.limitPrice),
      reason: tgT('reason-' + order.cancelReason, lang),
    })
    await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      id, text, { kind: 'order-cancelled', extra: { orderId } },
    )
    return c.json({ ok: true })
  })
  return r
}
