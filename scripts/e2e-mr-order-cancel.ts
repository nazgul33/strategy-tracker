/** The operator-cancelled order step of the operator e2e: the cancel route, its reason, and the Telegram and notification fan-out. */
import { formatUsd } from '../packages/core/src/money'
import { CATALOG } from '../packages/telegram/src/i18n'
import { jsonOf, type E2eCtx } from './e2e-ctx'

export async function checkOrderCancel(c: E2eCtx, runId: number, today: string, httpSends: readonly { chat: string; text: string }[]): Promise<void> {
  const openOrders = (await jsonOf(await c.req('GET', `/mr/runs/${runId}/orders?date=${today}`, undefined, c.token))) as any[]
  const sellLoc = openOrders.find((o) => o.status === 'open' && o.kind === 'sell_loc')
  c.ok(!!sellLoc, `morning plan left an open sell_loc to cancel: ${JSON.stringify(openOrders.map((o) => [o.kind, o.status]))}`)

  const cancelResp = await c.req('POST', `/mr/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'stale-price' }, c.token)
  c.ok(cancelResp.status === 200, 'POST cancel -> 200')

  const afterCancel = (await jsonOf(await c.req('GET', `/mr/runs/${runId}/orders?date=${today}`, undefined, c.token))) as any[]
  const cancelled = afterCancel.find((o) => o.id === sellLoc.id)
  c.ok(cancelled.status === 'cancelled' && cancelled.cancelReason === 'stale-price' && cancelled.skipReason === null,
    `cancelled row carries cancelReason (skipReason null): ${JSON.stringify(cancelled)}`)

  const bogus = await c.req('POST', `/mr/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'because-i-said-so' }, c.token)
  c.ok(bogus.status === 400 && (await jsonOf(bogus)).error === 'invalid-reason', 'unknown reason -> 400 invalid-reason')
  const doubleCancel = await c.req('POST', `/mr/runs/${runId}/orders/${sellLoc.id}/cancel`, { reason: 'other' }, c.token)
  c.ok(doubleCancel.status === 409 && (await jsonOf(doubleCancel)).error === 'order-not-open', 'cancelling a cancelled order -> 409 order-not-open')

  const foreignRun = (await jsonOf(await c.req('POST', '/mr/runs', { name: 'E2E Other', ticker: 'ZZZ', poolCents: 500_000, costPpm: 1_000 }, c.token))) as { id: number }
  const foreign = await c.req('POST', `/mr/runs/${foreignRun.id}/orders/${sellLoc.id}/cancel`, { reason: 'other' }, c.token)
  c.ok(foreign.status === 404 && (await jsonOf(foreign)).error === 'order-not-found', 'cancelling via a foreign run -> 404 order-not-found')

  const expectedCancelMsg = `\u{1F6AB} Cancelled: ${sellLoc.kind} bucket ${sellLoc.bucketIdx + 1} \u2014 ${CATALOG['reason-stale-price'].en} (${formatUsd(BigInt(sellLoc.limitPrice))})`
  c.ok(httpSends.length === 1 && httpSends[0].chat === 'chat-1' && httpSends[0].text === expectedCancelMsg,
    `exactly one Telegram cancel push to the allowed chat, exact text: ${JSON.stringify(httpSends)}`)
  const notifs = (await jsonOf(await c.req('GET', `/runs/${runId}/notifications`, undefined, c.token))) as any[]
  const cancelNotifs = notifs.filter((n) => n.text === expectedCancelMsg)
  c.ok(cancelNotifs.length === 1 && cancelNotifs[0].chatId === 'chat-1',
    `exactly one durable cancel-notification row for the chat, beside the morning digest row: ${JSON.stringify(notifs.map((n) => n.text.slice(0, 20)))}`)
}
