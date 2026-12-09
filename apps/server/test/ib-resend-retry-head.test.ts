import { describe, expect, test } from 'bun:test'
import type { NyNow } from '../src/domain/ib/order-day'
import { logIbPlan, resendIfChanged } from '../src/domain/ib/resend'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const TUE_10H: NyNow = nyNow(IB_TODAY, '10:00')
const REPLACE = 'These replace the orders sent earlier today.'
const REASON = 'The earlier orders used the last close because no pre-market price was available'

/** A run on TQQQ since Monday with Monday's close stored, read on Tuesday at 10:00; `ref: false` leaves Tuesday's reference price out. */
async function setup(o: { ref?: boolean } = {}) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  const ref = () => f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  if (o.ref !== false) await ref()
  const deps = { repos: f.repos, now: TUE_10H }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  /** The plan logged (a message row, `pending`), its turn released, then set to what the test says it was. */
  const logAs = async (kind: 'morning' | 'resend', delivery: 'telegram' | 'none') => {
    const logged = await logIbPlan(await run(), 'en', deps)
    if (logged === 'blocked') throw new Error('the plan is blocked')
    logged.turn.done()
    const row = f.ib.logs.find((l) => l.id === logged.logId)!
    row.kind = kind
    row.delivery = delivery
  }
  const retry = async () => {
    const res = await resendIfChanged(await run(), 'en', deps, { undelivered: true })
    res?.turn.done()
    return res
  }
  return { f, runId, ref, run, logAs, retry }
}

describe('the head of an undelivered retry is decided against the newest row that reached the owner', () => {
  test('reached orders A, then a replacement B that reached no chat: the retry of B carries the replace head', async () => {
    const s = await setup()
    await s.logAs('morning', 'telegram')
    await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
    await s.logAs('resend', 'none') // B: the plan now; its first send failed
    const res = (await s.retry())!
    expect(res.chunks[0]!.split('\n')[1]).toBe(REPLACE)
    expect(s.f.ib.logs.map((l) => [l.kind, l.delivery])).toEqual([['morning', 'telegram'], ['resend', 'none'], ['resend', 'pending']])
    expect(s.f.ib.logs[2]!.ordersJson).toBe(s.f.ib.logs[1]!.ordersJson)
  })

  test('reached orders A, then B with the same orders that reached no chat: the retry carries no head', async () => {
    const s = await setup()
    await s.logAs('morning', 'telegram')
    await s.logAs('resend', 'none') // the same plan again: the owner already holds these orders
    expect(s.f.ib.logs[1]!.ordersJson).toBe(s.f.ib.logs[0]!.ordersJson)
    const res = (await s.retry())!
    expect(res.chunks.join('\n')).not.toContain(REPLACE)
  })

  test('a reached provisional morning, then a final replacement that reached no chat: the retry carries the provisional reason line', async () => {
    const s = await setup({ ref: false })
    await s.logAs('morning', 'telegram') // provisional: no reference price stored yet
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: true })
    await s.ref()
    await s.logAs('resend', 'none') // final
    expect(JSON.parse(s.f.ib.logs[1]!.stateJson).provisional).not.toBe(true)
    const res = (await s.retry())!
    expect(res.chunks[0]!.split('\n')[1]).toBe(REPLACE)
    expect(res.chunks[0]).toContain(REASON)
  })

  test('every earlier row none: no head, as before', async () => {
    const s = await setup()
    await s.logAs('morning', 'none')
    const res = (await s.retry())!
    expect(res.chunks.join('\n')).not.toContain(REPLACE)
  })
})
