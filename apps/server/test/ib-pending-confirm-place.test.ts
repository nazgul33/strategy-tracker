import { describe, test, expect, spyOn } from 'bun:test'
import { listIbPendingPlaced } from '../src/domain/ib/pending-list'
import { A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { bookRow } from './ib-confirm-checked-fixture'
import { WED, confirmSetup, shownOf } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const TP = 362_000n
const OTHER_PRICE = 350_000n
const AT_16_30 = nyNow(WED, '16:30')

/** 100 shares booked; WED's DAY_ORDERS sent at 04:30; no close for WED; the clock at 16:30 on WED, so WED is not counted yet. */
async function setup(ticker?: string, send = (k: ReturnType<typeof candlesKit>): Promise<unknown> => k.sentAt(WED, '04:30', DAY_ORDERS)) {
  const t = await confirmSetup(ticker, AT_16_30)
  const k = candlesKit(t.f, t.runId, t.run.ticker)
  await t.fill('buy', 100, 315_000n, A_START)
  await send(k)
  return { t, k }
}
type Setup = Awaited<ReturnType<typeof setup>>

const takeProfitRow = (s: Setup, over: { orderPrice?: bigint | null; price?: bigint } = {}) =>
  s.t.pending({ side: 'sell', shares: 75, price: over.price ?? TP, orderPrice: 'orderPrice' in over ? over.orderPrice! : TP, filledOn: WED })

const confirm = async (s: Setup, id: number) => {
  await bookRow(s.t, id)
  return (await s.t.f.repos.ibFillRepo.listForRun(s.t.runId)).at(-1)!
}

describe('a take-profit row of a day not counted yet is stored with the place of the candles\' judgement', () => {
  test('a take-profit row confirmed at 16:30 with a post candle reaching the price is stored after-close', async () => {
    const s = await setup()
    s.k.candle(WED, '16:00', 'post', 363_000n)
    const id = await takeProfitRow(s)
    expect(await shownOf(s.t, id)).toEqual({ label: 'not-checked', kind: 'take-profit', marked: false })
    expect(await confirm(s, id)).toMatchObject({ side: 'sell', shares: 75, orderKind: 'take-profit', dayPart: 'after-close' })
  })

  test('with a regular candle reaching it: before-close', async () => {
    const s = await setup()
    s.k.candle(WED, '10:00', 'regular', 363_000n)
    expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
  })

  test('with no candle reaching it: before-close (the typed rule)', async () => {
    const s = await setup()
    s.k.candle(WED, '10:00', 'regular', 340_000n)
    expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
  })

  test('with a 10× candle (dropped, previous close 310_000n stored for 2026-12-08): before-close', async () => {
    const s = await setup('IBC2')
    await s.t.close('2026-12-08', 310_000n)
    s.k.candle(WED, '16:00', 'post', 3_620_000n)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
      expect(log.mock.calls.filter((c) => String(c[0]).includes('[ib-candles] dropped IBC2 2026-12-09'))).toHaveLength(1)
    } finally { log.mockRestore() }
  })

  test('a buy row of that day is stored at the close as today', async () => {
    const s = await setup()
    s.k.candle(WED, '16:00', 'post', 363_000n)
    const id = await s.t.pending({ side: 'buy', shares: 12, price: 314_000n, orderPrice: 314_000n, filledOn: WED })
    expect(await confirm(s, id)).toMatchObject({ side: 'buy', orderKind: 'main', dayPart: 'close' })
  })

  test('a price reached before an unchanged resend: a row at that price gets the candle\'s place, a row at another price the typed rule', async () => {
    const twoRows = async () => {
      // An old day: sent again, unchanged, before the parts were stored.
      const s = await setup(undefined, (k) => k.oldDayAt(WED, ['04:30', DAY_ORDERS], ['11:10', DAY_ORDERS]))
      s.k.candle(WED, '10:00', 'regular', 363_000n)
      return s
    }
    const reached = await twoRows()
    const idReached = await takeProfitRow(reached)
    const [listed] = await listIbPendingPlaced(reached.t.run, reached.t.deps)
    expect(listed).toMatchObject({ view: { id: idReached, label: 'not-checked', bookKind: 'take-profit' }, judged: 'before-close' })
    expect(listed!.view.order).toMatchObject({ kind: 'take-profit', price: TP, outcome: null, fillPrice: null })
    expect(await confirm(reached, idReached)).toMatchObject({ orderKind: 'take-profit', orderPrice: TP, dayPart: 'before-close' })

    const other = await twoRows()
    const idOther = await takeProfitRow(other, { orderPrice: OTHER_PRICE, price: OTHER_PRICE })
    expect((await listIbPendingPlaced(other.t.run, other.t.deps))[0]).toMatchObject({ view: { label: 'not-checked', order: null, bookKind: null }, judged: null })
    expect(await confirm(other, idOther)).toMatchObject({ orderKind: null, dayPart: 'close' })
  })
})
