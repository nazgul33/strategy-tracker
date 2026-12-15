import { describe, test, expect } from 'bun:test'
import { confirmIbPending, listIbPending } from '../src/domain/ib/pending'
import { settleByHand } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { pressTools } from './ib-confirm-checked-fixture'
import { seenOf, threeDays } from './ib-pending-confirm-fixture'


describe('a day settled with "Edit and book"', () => {
  test('its rows are listed settledByHand; a confirm by hand books one', async () => {
    const t = await threeDays()
    const first = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const other = await t.pending({ shares: 12, price: 320_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const flags = async () => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.settledByHand])
    expect(await flags()).toEqual([[first, false], [other, false]])
    // The owner books 12-07 as nothing filled.
    await settleByHand(t.run, A_DAY, { fills: [] }, t.deps)
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[A_DAY, 'manual']])
    expect(await flags()).toEqual([[first, true], [other, false]])
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ label: 'as-expected', dupPrice: null })
    const fillId = await confirmIbPending(t.run, first, t.deps, await seenOf(t, first))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ source: 'capture', orderKind: 'main', shares: 12, filledOn: A_DAY })
  })

  test('a day with an assumed mark books its ticked row by the press', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await t.mark(A_DAY, 'assumed')
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ id, settledByHand: false, label: 'as-expected' })
    const p = pressTools(t)
    expect((await p.pressAll()).days.find((d) => d.day === A_DAY)).toMatchObject({ status: 'done', booked: 1 })
    expect(await p.status(id)).toBe('confirmed')
  })
})
