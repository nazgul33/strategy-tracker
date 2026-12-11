import { afterEach, beforeEach, describe, it, expect, spyOn } from 'bun:test'
import { addRun, DAY, enter, position, remove, THREE_FOR_TWO } from './ib-owner-split-fixture'
import type { IbSetup } from './ib-http-fixture'

const lowerCase = (s: IbSetup, id: number) => { s.f.ib.runs.find((r) => r.id === id)!.ticker = 'tqqq' }
const hold = async (s: IbSetup, id: number) => {
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: DAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 900_000n, priceAfter: 450_000n })
}

describe('IB split entered by hand: a run whose ticker is stored in lower case', () => {
  // the release of a sibling's hold is logged; the line is expected here
  let log: ReturnType<typeof spyOn>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => log.mockRestore())

  it('a run on "tqqq" enters the split under TQQQ, and the sibling on "TQQQ" is released', async () => {
    const { s, id } = await position()
    const sibling = await addRun(s, 10, 'sibling')
    lowerCase(s, id)
    await hold(s, sibling)

    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 3, denominator: 2, source: 'owner' }])
    expect(s.f.ib.runs.find((r) => r.id === sibling)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds.filter((h) => h.runId === sibling)).toMatchObject([{ toDate: DAY }])
  })

  it('a sibling stored on "tqqq" is released by the split of the run on "TQQQ"', async () => {
    const { s, id } = await position()
    const sibling = await addRun(s, 10, 'sibling')
    lowerCase(s, sibling)
    await hold(s, sibling)

    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(s.f.ib.runs.find((r) => r.id === sibling)).toMatchObject({ status: 'active', holdReason: null })
  })

  it('the entered split of a run on "tqqq" is removed through the same run', async () => {
    const { s, id } = await position()
    lowerCase(s, id)
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    const corrId = s.f.ib.corrections[0]!.id
    expect((await s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)).status).toBe(204)
    expect((await remove(s, id, DAY)).status).toBe(204)
    expect(s.f.priceSplits).toEqual([])
  })
})
