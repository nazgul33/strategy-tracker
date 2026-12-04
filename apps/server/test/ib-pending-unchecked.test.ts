import { describe, test, expect } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import { addIbFill } from '../src/domain/ib/booking'
import { confirmIbPending, listIbPending } from '../src/domain/ib/pending'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_START, DAY_ORDERS, assumedOf, latestCycle, order } from './ib-assumed-fixture'
import { confirmSetup, seenOf, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const THU = '2026-12-10'
const TP_ROW = { side: 'sell', shares: 75, price: 362_000n, fee: 0, orderPrice: 362_000n, filledOn: WED } as const

/** 100 shares booked; today's orders (the order day, 12-09) are sent and no close is stored for it yet. */
async function today(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(WED, DAY_ORDERS)
  return t
}
/** The books a reader sees on 12-10, once today's close is stored: the booked fills and the assumed ones that count. */
async function booksOnThursday(t: ConfirmSetup) {
  await t.close(WED, 310_200n)
  const p = await t.partsAt(THU)
  const slice = sliceOf(p, latestCycle(p))
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return { shares: b.shares, avg: b.avg, cashCents: b.cashCents, assumed: assumedOf(p).days.map((d) => [d.date, d.flag, d.fills.map((f) => [f.side, f.shares])]) }
}

describe('a row of a day that is not checked yet names its order', () => {
  test('a take-profit fill confirmed before the close is booked as one: the books equal the typed fill\'s', async () => {
    const confirmed = await today()
    const id = await confirmed.pending(TP_ROW)
    expect((await listIbPending(confirmed.run, confirmed.deps))[0]).toMatchObject({
      label: 'not-checked', order: { side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 75, outcome: null, fillPrice: null },
    })
    const fillId = await confirmIbPending(confirmed.run, id, confirmed.deps, await seenOf(confirmed, id))
    expect(await confirmed.f.repos.ibFillRepo.get(confirmed.runId, fillId)).toMatchObject({ source: 'capture', orderKind: 'take-profit', orderPrice: 362_000n })

    const typed = await today()
    await addIbFill(typed.run, { side: 'sell', shares: 75, price: '36.20', fee: '0', filledOn: WED, orderKind: 'take-profit' }, typed.deps)

    const books = await booksOnThursday(confirmed)
    expect(books).toEqual(await booksOnThursday(typed))
    // The day is still assumed: the main buy of 12 that the close fills counts.
    expect(books.shares).toBe(100 + 12 - 75)
    expect(books.assumed).toEqual([[WED, null, [['buy', 12]]]])
  })

  test('a row with a LOC order\'s price is booked with that order\'s kind', async () => {
    const t = await today()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, filledOn: WED })
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ label: 'not-checked', order: { kind: 'main', outcome: null, fillPrice: null } })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ orderKind: 'main', orderPrice: 314_000n })
  })

  test('a sell with no order price and the take-profit order\'s shares is for that order; with other shares or a buy it names none', async () => {
    const t = await today()
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n, filledOn: WED })
    const other = await t.pending({ side: 'sell', shares: 20, price: 362_000n, filledOn: WED }, false)
    const buy = await t.pending({ shares: 75, price: 310_000n, filledOn: WED }, false)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label, r.order?.kind ?? null])).toEqual([
      [tp, 'not-checked', 'take-profit'], [other, 'not-checked', null], [buy, 'not-checked', null],
    ])
    const fillId = await confirmIbPending(t.run, tp, t.deps, await seenOf(t, tp))
    expect((await t.f.repos.ibFillRepo.get(t.runId, fillId))!.orderKind).toBe('take-profit')
    expect((await t.f.repos.ibFillRepo.get(t.runId, await confirmIbPending(t.run, other, t.deps, await seenOf(t, other))))!.orderKind).toBeNull()
  })

  test('on a checked day with the take-profit uncertain, a row with no order price and its shares is `differs`, books as take-profit and leaves the rest of the day assumed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    // The day's high of $31.80 did not reach the take-profit limit at $36.20: the order is uncertain, counted as not filled.
    await t.close(A_DAY, 310_200n, 318_000n)
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n })
    const other = await t.pending({ side: 'sell', shares: 74, price: 362_000n }, false)
    const rows = await listIbPending(t.run, t.deps)
    expect(rows.map((r) => [r.id, r.label, r.order?.kind ?? null, r.order?.outcome ?? null])).toEqual([[tp, 'differs', 'take-profit', 'uncertain'], [other, 'not-expected', null, null]])
    const fillId = await confirmIbPending(t.run, tp, t.deps, await seenOf(t, tp))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ orderKind: 'take-profit', orderPrice: null })
    const day = assumedOf(await t.partsAt(WED)).days[0]!
    expect([day.date, day.flag, day.fills.map((f) => [f.side, f.shares])]).toEqual([A_DAY, null, [['buy', 12]]])
    expect(await t.shares()).toBe(100 + 12 - 75)
  })

  test('a row that has an order price keeps its own order: the take-profit pass leaves what the exact passes took', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'limit', 'take-profit', 362_000n, 75), order('sell', 'limit', 'take-profit', 380_000n, 75)])
    await t.close(A_DAY, 310_200n, 365_000n)
    const exact = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const bare = await t.pending({ side: 'sell', shares: 75, price: 380_000n }, false)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label, r.order?.price ?? null])).toEqual([
      [exact, 'as-expected', 362_000n], [bare, 'differs', 380_000n],
    ])
  })
})
