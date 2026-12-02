import { describe, expect, spyOn, test } from 'bun:test'
import { A_COST_PPM } from './ib-assumed-fixture'
import { ORDERS, REACHED, SETTLED_LINE, WED, setup } from './ib-take-profit-fixture'

describe('the line for a day that is settled already, what it leaves out and how it reads', () => {
  test('a newest sent row that cannot be read: nothing is told for a settled day', async () => {
    const t = await setup()
    await t.withOrders()
    await t.sentAt(WED, '09:00', 'not json', { kind: 'resend' })
    await t.fill('buy', 12, 314_000n, WED, 'main')
    t.candle(WED, '13:00', 'regular', REACHED)
    t.at('13:33')
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
    expect(t.sent).toEqual([])
  })

  test('orders sent for a cycle that has ended: nothing is told for a settled day', async () => {
    const t = await setup()
    const first = t.f.ib.cycles[0]!
    const mark = (await t.f.repos.ibFillRepo.listForRun(t.runId)).at(-1)!.id
    await t.f.repos.ibCycleRepo.open({
      runId: t.runId, seq: 2, startDate: '2026-12-08', poolCents: 1_000_000, surplusCents: 0, splits: 20, volatilityPpm: first.volatilityPpm, costPpm: A_COST_PPM, openFillId: mark,
    })
    await t.fill('buy', 100, 315_000n, '2026-12-08')
    await t.sentAt(WED, '04:30', ORDERS, { cycleSeq: 1 })
    await t.mark(WED)
    t.candle(WED, '13:00', 'regular', REACHED)
    t.at('13:33')
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
    expect(t.sent).toEqual([])
  })

  test('only the stored high reaching the price (no candle does): the settled line says the regular session and the high', async () => {
    const t = await setup()
    await t.withOrders()
    await t.mark(WED, 'assumed')
    await t.close(WED, 310_200n, REACHED)
    t.at('17:03')
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([
      'Tq (TQQQ): the take-profit price $52.10 was reached in the regular session (the day\'s high was $52.30), but 2026-12-09 is already settled, so nothing is assumed. If the order filled, book it on the run\'s page.',
    ])
  })

  test('a day settled by a typed fill needs no read of its own for candles; a day settled by "Filled as assumed" makes one', async () => {
    const t = await setup()
    await t.withOrders()
    const barsOn = spyOn(t.f.repos.priceBarRepo, 'barsOn')
    await t.fill('buy', 12, 314_000n, WED, 'main')
    t.candle(WED, '13:00', 'regular', REACHED)
    t.at('17:03')
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([SETTLED_LINE('13:00', 'regular session')])
    expect(barsOn).toHaveBeenCalledTimes(1) // the parts' own

    const m = await setup()
    await m.withOrders()
    const marked = spyOn(m.f.repos.priceBarRepo, 'barsOn')
    await m.mark(WED, 'assumed')
    m.candle(WED, '13:00', 'regular', REACHED)
    m.at('17:03')
    expect(await m.step()).toBe(1)
    expect(m.sent).toEqual([SETTLED_LINE('13:00', 'regular session')])
    expect(marked).toHaveBeenCalledTimes(2) // the parts' own and today's
    expect(marked.mock.calls[1]).toEqual(['TQQQ', [WED]])
  })
})
