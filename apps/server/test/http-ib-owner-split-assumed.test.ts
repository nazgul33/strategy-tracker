import { describe, it, expect } from 'bun:test'
import { assumedKit, order } from './ib-assumed-fixture'
import { addRun, DAY, enter, enteredAndTakenBack, position, refused, remove, sell, THU_AM } from './ib-owner-split-fixture'
import type { IbSetup } from './ib-http-fixture'

const HALVE = { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 }

/**
 * Run `id` holds 10 shares and has a buy of 10 assumed on 2026-12-03 (the close of $88.00 fills the LOC buy at $90.00): 20 shares are shown.
 * A sell dated 2026-12-09 that 10 booked shares cannot carry but 20 can needs that assumed buy, and is refused until the day is settled.
 */
async function withAssumedBuy(s: IbSetup, id: number) {
  const kit = assumedKit(s.f, id)
  s.f.ib.runs.find((r) => r.id === id)!.assumeFrom = '2026-12-01'
  await kit.sent('2026-12-03', [order('buy', 'loc', 'main', 900_000n, 10)])
  await kit.close('2026-12-03', 880_000n)
}

describe('IB split entered or removed by hand: the hard refusal comes before the one the owner settles away', () => {
  it('entering: a sibling that cannot carry the split is named, not the settle the entering run would be asked for', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await withAssumedBuy(s, id)
    s.setNow(THU_AM)
    expect((await sell(s, id, 8)).status).toBe(201)
    expect((await sell(s, other, 8)).status).toBe(201)
    // The entering run alone: its booked 10 shares halved cannot carry the sell of 8, its 20 shown shares can: settle first.
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-07')
    expect(await enter(s, id, HALVE)).toEqual(refused('ib-settle-first'))
    // With the sibling live again both refuse, and the sibling's code is the one that stands: settling would not help.
    await s.f.repos.ibRunRepo.updateStatus(other, 'active', null)
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
  })

  it('removing: a sibling that needs the split is named, not the settle the removing run would be asked for', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await enteredAndTakenBack(s, id)
    await withAssumedBuy(s, id)
    s.setNow(THU_AM)
    // With the 3-for-2 split 10 shares are 15 and 20 are 30: a sell of 15 fits the run, a sell of 12 fits its sibling.
    expect((await sell(s, id, 15)).status).toBe(201)
    expect((await sell(s, other, 12)).status).toBe(201)
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-07')
    expect(await remove(s, id, DAY)).toEqual(refused('ib-settle-first'))
    await s.f.repos.ibRunRepo.updateStatus(other, 'active', null)
    expect(await remove(s, id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [other] } })
    expect(s.f.priceSplits).toHaveLength(1)
  })
})
