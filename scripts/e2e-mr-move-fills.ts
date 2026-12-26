/**
 * Moving fills and a manual buy into a chosen bucket, on a run of its own (ticker MVFL, no cut-loss), after the morning plan:
 *   bucket 0 holds 10 sh bought at 178.50 (target above 178.5), bucket 1 holds 10 sh bought at 150.00 (target above 150.30).
 * The seeded cash is the pool less both buckets' cost (1 000 000 - 178 500 - 150 000), so the replay's cash equals the stored one and a move books no `adjust`.
 * A manual sell of 5 sh at 160.00 fits only bucket 1's target, so attribution books it there; the owner moves it to bucket 0.
 * The books follow the fill and every order row stays as it was. A manual buy with `bucketIdx` of an empty bucket starts that bucket.
 */
import { jsonOf, type E2eCtx } from './e2e-ctx'

export async function checkMoveFills(c: E2eCtx, today: string, prev: string, prevPrev: string, runMorning: () => Promise<unknown>): Promise<void> {
  const created = await c.req('POST', '/mr/runs', {
    name: 'E2E move fills', ticker: 'MVFL', poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 671_500, buckets: [{ shares: 10, buyPrice: '178.50', filledOn: prev }, { shares: 10, buyPrice: '150.00', filledOn: prevPrev }] },
  }, c.token)
  c.ok(created.status === 201, 'POST /api/mr/runs MVFL (seeded, two held buckets) -> 201')
  const runId = ((await jsonOf(created)) as { id: number }).id
  await runMorning()
  const run = async () => (await jsonOf(await c.req('GET', `/mr/runs/${runId}`, undefined, c.token))).state
  const ordersOf = async () => (await jsonOf(await c.req('GET', `/mr/runs/${runId}/orders?date=${today}`, undefined, c.token))) as any[]
  const planned = await ordersOf()
  c.ok(planned.some((o) => o.kind === 'sell_loc' && o.bucketIdx === 0) && planned.some((o) => o.kind === 'sell_loc' && o.bucketIdx === 1),
    `the morning planned a target sell for each held bucket: ${JSON.stringify(planned.map((o) => [o.kind, o.bucketIdx, o.status]))}`)

  // ---- a sell lands on bucket 1 by attribution, then moves to bucket 0 ------------
  const book = await c.req('POST', `/mr/runs/${runId}/fills`, { side: 'sell', shares: 5, price: '160.00', fee: '0.50', filledOn: today }, c.token)
  c.ok(book.status === 200, 'a manual sell of 5 sh at 160.00 (fits only bucket 1\'s target) -> 200')
  const booked = await run()
  c.ok(booked.buckets[0].shares === 10 && booked.buckets[1].shares === 5, 'attribution took the 5 sh from bucket 1; bucket 0 untouched')
  const sell = ((await jsonOf(await c.req('GET', `/mr/runs/${runId}/fills`, undefined, c.token))) as any[]).find((f) => f.side === 'sell')
  c.ok(sell?.bucketIdx === 1, `the booked sell carries bucketIdx 1: ${JSON.stringify(sell)}`)
  const ordersBefore = JSON.stringify(await ordersOf())

  const moved = await c.req('POST', `/mr/runs/${runId}/fills/move`, { fillIds: [sell.id], toBucket: 0 }, c.token)
  c.ok(moved.status === 200, 'POST /api/mr/runs/:id/fills/move the sell to bucket 0 -> 200')
  const reply = await jsonOf(moved)
  c.ok(reply.ok === true && reply.moved === 1 && reply.deltaCents === 0, `the answer is { ok, moved 1, deltaCents 0 }: ${JSON.stringify(reply)}`)
  const after = await run()
  c.ok(after.buckets[0].shares === 5 && after.buckets[1].shares === 10 && after.cashCents === booked.cashCents,
    'the books follow the fill: bucket 0 holds 5 sh, bucket 1 10 sh again, the cash is as it was')
  const fillsAfter = (await jsonOf(await c.req('GET', `/mr/runs/${runId}/fills`, undefined, c.token))) as any[]
  c.ok(fillsAfter.find((f) => f.id === sell.id)?.bucketIdx === 0, 'the sell fill now carries bucketIdx 0')
  c.ok(JSON.stringify(await ordersOf()) === ordersBefore, 'every order row is unchanged by the move')
  const same = await c.req('POST', `/mr/runs/${runId}/fills/move`, { fillIds: [sell.id], toBucket: 0 }, c.token)
  c.ok(same.status === 422 && (await jsonOf(same)).error === 'same-bucket', 'moving it to the bucket it is in -> 422 same-bucket')

  // ---- a manual buy into a chosen empty bucket starts it ---------------------------
  const buy = await c.req('POST', `/mr/runs/${runId}/fills`, { side: 'buy', shares: 2, price: '100.00', fee: '0.50', filledOn: today, bucketIdx: 5 }, c.token)
  c.ok(buy.status === 200, 'a manual buy with bucketIdx 5 (empty) -> 200')
  const started = (await run()).buckets[5]
  c.ok(started.state === 'held' && started.shares === 2 && started.buyPrice === '1000000' && started.filledOn === today,
    `the buy started bucket 5: ${JSON.stringify(started)}`)
  const buckets = (await run()).buckets
  c.ok(buckets[2].state === 'empty' && buckets[0].shares === 5 && buckets[1].shares === 10, 'the lowest empty bucket (2) stayed empty; buckets 0 and 1 are as moved')
}
