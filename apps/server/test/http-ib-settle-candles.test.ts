import { describe, expect, it } from 'bun:test'
import { A_DAY, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'

/** 100 shares held; Monday's orders sent at 04:30, close $31.02 with a high of $31.80: the main buy fills, and a candle after hours reaches the take-profit of $36.20. */
async function monday(afterHours = true) {
  const s = await assumedHttp()
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await k.sentAt(A_DAY, '04:30', DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  k.candle(A_DAY, '10:00', 'regular', 318_000n)
  if (afterHours) k.candle(A_DAY, '17:30', 'post', 363_000n)
  return { s, k }
}
const mondayRows = async (s: Awaited<ReturnType<typeof monday>>['s']) => (await s.detail()).plan.assumedDays[0].rows

describe('"Filled as assumed" of a take-profit reached after the close', () => {
  it('stores the take-profit fill last, after the close, and no figure of the run moves by the press', async () => {
    const { s } = await monday()
    const before = await s.books()
    expect(before.shares).toBe(37)
    const res = await s.settle(A_DAY)
    expect(res.status).toBe(200)
    expect(res.body.days).toEqual([{ date: A_DAY, fills: 2 }])
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.orderPrice, f.source, f.dayPart])).toEqual([
      ['main', 314_000n, 'assumed', 'close'], ['take-profit', 362_000n, 'assumed', 'after-close'],
    ])
    expect(await s.books()).toEqual(before)
  })

  it('the day\'s line says where the price was seen, on the run detail', async () => {
    const { s } = await monday()
    const rows = await mondayRows(s)
    expect(rows.find((r: { kind: string }) => r.kind === 'take-profit')).toMatchObject({
      outcome: 'filled', fillPrice: '362000', place: 'after-close', seen: { by: 'candle', at: new Date(nyAt(A_DAY, '17:30') * 1000).toISOString(), session: 'post' },
    })
    expect(rows.find((r: { kind: string }) => r.kind === 'main')).toMatchObject({ outcome: 'filled', place: 'close', seen: null })
    const step = (await s.detail()).plan.explain.find((x: { code: string; params: { kind?: string } }) => x.code === 'assumed-fill' && x.params.kind === 'take-profit')
    expect(step.params).toMatchObject({ place: 'after-close', seen: 'candle', session: 'post', at: new Date(nyAt(A_DAY, '17:30') * 1000).toISOString() })
  })

  it('a take-profit reached before the close is stored before the close and first', async () => {
    const { s, k } = await monday(false)
    k.candle(A_DAY, '08:00', 'pre', 363_000n)
    const rows = await mondayRows(s)
    expect(rows.find((r: { kind: string }) => r.kind === 'take-profit')).toMatchObject({ place: 'before-close', seen: { by: 'candle', session: 'pre' } })
    expect((await s.settle(A_DAY)).status).toBe(200)
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })

  it('two sent rows, the first one\'s price reached before the second was written: the fill stored is the first row\'s take-profit, and no figure moves', async () => {
    const { s, k } = await monday(false)
    await k.sentAt(A_DAY, '11:10', [DAY_ORDERS[0]!, { ...DAY_ORDERS[3]!, price: 350_000n, shares: 70 }], { kind: 'resend' })
    await k.close(A_DAY, 310_200n, 363_000n)
    k.candle(A_DAY, '10:30', 'regular', 363_000n)
    const before = await s.detail()
    expect((await s.settle(A_DAY)).status).toBe(200)
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.orderPrice, f.price, f.shares, f.source, f.dayPart])).toEqual([
      ['take-profit', 362_000n, 362_000n, 75, 'assumed', 'before-close'], ['main', 314_000n, 310_200n, 12, 'assumed', 'close'],
    ])
    const after = await s.detail()
    expect(after.books).toEqual(before.books)
    expect(after.plan.orders).toEqual(before.plan.orders)
  })

  it('"Edit and book" with the take-profit line after the close stores it last', async () => {
    const { s } = await monday()
    const line = (side: string, shares: number, price: string, orderKind: string, extra: object = {}) => ({ side, shares, price, orderKind, ...extra })
    const res = await s.settleByHand(A_DAY, [line('sell', 75, '36.2', 'take-profit', { afterClose: true }), line('buy', 12, '31.02', 'main')])
    expect(res.status).toBe(201)
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])).toEqual([['main', 'close'], ['take-profit', 'after-close']])
  })

  it('"Edit and book" puts the line of an earlier row\'s reached take-profit first, as a limit order of the day', async () => {
    const { s, k } = await monday(false)
    // A resend at 11:10 whose take-profit is a LOC order: the earlier row's limit take-profit, reached at 10:00, is the day's take-profit order.
    await k.sentAt(A_DAY, '11:10', [DAY_ORDERS[0]!, { ...DAY_ORDERS[3]!, type: 'loc', price: 350_000n }], { kind: 'resend' })
    await k.close(A_DAY, 310_200n, 363_000n)
    k.candle(A_DAY, '10:30', 'regular', 363_000n)
    const rows = await mondayRows(s)
    expect(rows.filter((r: { kind: string }) => r.kind === 'take-profit')).toMatchObject([{ type: 'limit', price: '362000', outcome: 'filled', place: 'before-close' }])
    const line = (side: string, shares: number, price: string, orderKind: string) => ({ side, shares, price, orderKind })
    const res = await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(res.status).toBe(201)
    expect(s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })
})
