/**
 * A closed mean-reversion run is a record, on a run of its own (ticker CLRC, one seeded bucket, its orders planned by the morning): closing it cancels its open orders (strategy-change); once it is closed, a manual fill, a
 * recalculation, a pool edit and a screenshot pinned to it answer `run-closed` and change nothing; the gaps edit stays allowed.
 */
import { jsonOf, type E2eCtx } from './e2e-ctx'

export async function checkClosedRun(c: E2eCtx, prev: string, today: string, runMorning: () => Promise<unknown>): Promise<void> {
  const created = await c.req('POST', '/mr/runs', {
    name: 'E2E closed run', ticker: 'CLRC', poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 800_000, buckets: [{ shares: 10, buyPrice: '20.00', filledOn: prev }] },
  }, c.token)
  c.ok(created.status === 201, 'POST /api/mr/runs CLRC (seeded, one held bucket) -> 201')
  const runId = ((await jsonOf(created)) as { id: number }).id
  await runMorning()
  const ordersOf = async () => (await jsonOf(await c.req('GET', `/mr/runs/${runId}/orders`, undefined, c.token))) as Array<{ status: string; cancelReason: string | null }>
  const open = (await ordersOf()).filter((o) => o.status === 'open').length
  c.ok(open > 0, `the morning planned ${open} open order(s) for the CLRC run`)
  const close = await c.req('PATCH', `/mr/runs/${runId}`, { status: 'closed' }, c.token)
  c.ok(close.status === 200 && (await jsonOf(close)).cancelledOrders === open, `PATCH the CLRC run closed -> 200, cancelling its ${open} open order(s)`)
  const after = await ordersOf()
  c.ok(after.every((o) => o.status !== 'open') && after.filter((o) => o.status === 'cancelled').every((o) => o.cancelReason === 'strategy-change'), 'no order of the closed run is open; the cancelled ones carry strategy-change')
  const books = async () => JSON.stringify([
    await jsonOf(await c.req('GET', `/mr/runs/${runId}`, undefined, c.token)),
    await jsonOf(await c.req('GET', `/mr/runs/${runId}/fills`, undefined, c.token)),
  ])
  const before = await books()

  const refused: Array<[string, string, string, unknown]> = [
    ['a manual fill', 'POST', `/mr/runs/${runId}/fills`, { side: 'buy', shares: 1, price: '20.00', filledOn: today }],
    ['a recalculation', 'POST', `/mr/runs/${runId}/recalc`, undefined],
    ['a pool edit', 'POST', `/mr/runs/${runId}/pool`, { amountCents: 2_000_000, fromPoolCents: 1_000_000 }],
  ]
  for (const [name, method, path, body] of refused) {
    const res = await c.req(method, path, body, c.token)
    c.ok(res.status === 409 && (await jsonOf(res)).error === 'run-closed', `${name} on a closed run -> 409 run-closed`)
  }
  const form = new FormData()
  form.append('image', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'closed.png', { type: 'image/png' }))
  form.append('runId', String(runId))
  const askedBefore = c.visionCalls()
  const upload = await c.upload([{ side: 'buy', ticker: 'CLRC', shares: 1, price: '20.00', date: today }], form)
  const events = ((await jsonOf(upload)) as { events: Array<{ type: string }> }).events
  c.ok(upload.status === 200 && events.length === 1 && events[0]!.type === 'run-closed', `a screenshot pinned to the closed run -> one run-closed event: ${JSON.stringify(events)}`)
  c.ok(c.visionCalls() === askedBefore, `the fake vision endpoint was not asked for the pinned closed-run upload (${askedBefore} calls before and after)`)
  c.ok(await books() === before, 'the closed run is as it was: its state and fills are unchanged')
  const gaps = await c.req('POST', `/mr/runs/${runId}/gaps`, { buyGapPpm: 5_000, sellGapPpm: 5_000 }, c.token)
  c.ok(gaps.status === 204, 'the gaps edit stays allowed on a closed run -> 204')
}
