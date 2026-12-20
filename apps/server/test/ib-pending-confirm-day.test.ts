import { describe, test, expect } from 'bun:test'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { bookRow } from './ib-confirm-checked-fixture'
import { confirmSetup, shownOf, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { viewRows } from './ib-view-rows'

const FRIDAY = '2026-12-04'
const booked = (t: ConfirmSetup) => t.f.repos.ibFillRepo.listForRun(t.runId)

/**
 * 50 shares booked. 12-04 is assumed: its close fills a main buy of 60. 12-07 is assumed: a main buy of 12 and a take-profit sell of 100 both fill.
 * The shown shares are 50 + 60 + 12 - 100 = 22. The rows of 12-07 are the buy (the lower id) and the sell, both as expected.
 */
async function twoOpenDays() {
  const t = await confirmSetup()
  await t.fill('buy', 50, 315_000n, A_START)
  await t.sent(FRIDAY, [order('buy', 'loc', 'main', 320_000n, 60)])
  await t.close(FRIDAY, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', 362_000n, 100)])
  await t.close(A_DAY, 310_200n, 365_000n)
  const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
  const sell = await t.pending({ side: 'sell', shares: 100, price: 362_000n, orderPrice: 362_000n }, false)
  return { t, buy, sell }
}

describe('the kind a confirm books is the row\'s, labelled with all the day\'s waiting rows', () => {
  test('a row that only differs gives the order to the row that matches it exactly, so the press books it with no kind', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    // Labelled alone, the 7-share row would take the main order (as `differs`); the 12-share row, with the higher id, matches it exactly.
    const odd = await t.pending({ shares: 7, price: 310_200n, orderPrice: 314_000n })
    const exact = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    expect(await shownOf(t, odd)).toMatchObject({ label: 'not-expected', kind: null })
    expect(await shownOf(t, exact)).toMatchObject({ label: 'as-expected', kind: 'main' })
    await bookRow(t, odd)
    expect((await booked(t)).at(-1)).toMatchObject({ shares: 7, source: 'capture', orderKind: null })
    // With the 7-share row gone, the other one is the day's only waiting row and still matches.
    expect(await shownOf(t, exact)).toMatchObject({ label: 'as-expected', kind: 'main' })
  })
})

describe('a day read alone is the day as the full view shows it', () => {
  test('labels, order and marks of each day are the same', async () => {
    const { t, buy, sell } = await twoOpenDays()
    await t.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 305_500n, 12)])
    await t.close(A_NEXT, 300_000n)
    const later = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const marked = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, filledOn: A_NEXT, dupPrice: 111_000n }, false)
    const other = await t.pending({ side: 'sell', shares: 3, price: 300_000n, filledOn: A_NEXT }, false)
    await t.fill('buy', 24, 299_000n, A_NEXT)
    const full = await viewRows(t)
    expect(full.map((r) => r.id)).toEqual([buy, sell, later, marked, other])
    expect(full.map((r) => r.dupPrice)).toEqual([null, null, 299_000n, 111_000n, null])
    const parts = await t.partsAt(WED)
    const all = await ibViewGroups(t.run, t.deps, parts)
    expect(all.map((g) => g.day)).toEqual(expect.arrayContaining([A_DAY, A_NEXT]))
    for (const day of [A_DAY, A_NEXT]) {
      expect(await ibViewGroups(t.run, t.deps, parts, [day])).toEqual(all.filter((g) => g.day === day))
    }
    expect(await ibViewGroups(t.run, t.deps, parts, [])).toEqual([])
  })
})
