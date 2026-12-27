import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const DAY = '2026-12-08'
const NEXT = '2026-12-09'
const AM = '2026-12-08T10:00:00Z' // 05:00 New York
const PM = '2026-12-08T20:00:00Z' // 15:00 New York, the order day is still DAY

const pendingShown = { aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: NEXT, aboveTenths: 180, isDefault: false, onPrice: false } }
const runShown = { aboveTenths: 150, isDefault: false, onPrice: false, pending: null }

const save = (s: IbSetup, id: number, body: Record<string, unknown>) => s.req('POST', `/api/ib/runs/${id}/settings`, body)
const check = (s: IbSetup, id: number) => s.req('POST', `/api/ib/runs/${id}/settings/check`, { reverseAboveTenths: 174 })
const takeBack = (s: IbSetup, id: number) => s.req('DELETE', `/api/ib/runs/${id}/reverse-changes/${NEXT}`)
const reverseOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.reverse
const runValue = async (s: IbSetup, id: number) => (await s.f.repos.ibRunRepo.get(id))!.reverseAboveTenths ?? null
const rows = (s: IbSetup) => s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths])

/** T is 17.5 of 20, a change to 180 waits for NEXT, then the sell-out typed on DAY ends the cycle and the reverse threshold is saved as 150. */
async function endedThenSaved() {
  const s = await ibSetup(AM)
  const id = await newIbRun(s, { costPpm: 0, splits: 20 })
  startCycleOn(s, id, '2026-12-07')
  await seedIbFill(s, id, 'buy', 175, 100_000n, '2026-12-07')
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 100_000n, source: 'premarket' })
  expect((await save(s, id, { reverseAboveTenths: 180, reverseFrom: 'next' })).status).toBe(204)
  expect(await reverseOf(s, id)).toEqual(pendingShown)

  s.setNow(PM)
  const sell = { side: 'sell', shares: 175, price: '110', fee: '0', filledOn: DAY }
  expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sell, ...a }))).status).toBe(201)
  expect(s.f.ib.settles).toMatchObject([{ endedCycle: true }])
  expect(s.f.ib.cycles).toHaveLength(1)
  expect((await save(s, id, { reverseAboveTenths: 150 })).status).toBe(204)
  expect(rows(s)).toEqual([[NEXT, 180]])
  return { s, id }
}

describe('the reverse settings of a cycle that an accepted write ended, before its end morning', () => {
  test('the run detail shows the run\'s values and no pending change', async () => {
    const { s, id } = await endedThenSaved()
    expect(await reverseOf(s, id)).toEqual(runShown)
  })

  test('the take-back is refused ib-cycle-closed and the value saved since stays, the next cycle included', async () => {
    const { s, id } = await endedThenSaved()
    expect(await takeBack(s, id)).toEqual({ status: 409, body: { error: 'ib-cycle-closed' } })
    expect(rows(s)).toEqual([[NEXT, 180]])
    expect(await runValue(s, id)).toBe(150)
    s.setNow('2026-12-09T15:00:00Z')
    expect(await reverseOf(s, id)).toEqual(runShown)
    expect(s.f.ib.cycles.map((c) => c.reverseAboveTenths ?? null)).toEqual([null, 150])
  })

  test('the settings check asks no day: the save writes nothing onto the cycle', async () => {
    const { s, id } = await endedThenSaved()
    expect((await check(s, id)).body).toMatchObject({ flip: null, deferrable: false })
  })

  // No route undoes an accepted end, so the record and the sale are taken out of the store: the ended state is read, never kept.
  test('without the ending write the pending change shows again and can be taken back', async () => {
    const { s, id } = await endedThenSaved()
    s.f.ib.settles.length = 0
    s.f.ib.fills.splice(s.f.ib.fills.findIndex((f) => f.side === 'sell'), 1)
    expect(await reverseOf(s, id)).toEqual(pendingShown)
    expect((await check(s, id)).body).toMatchObject({ flip: 'enters', deferrable: true })
    expect(await takeBack(s, id)).toEqual({ status: 204, body: null })
    expect(rows(s)).toEqual([])
    expect((await reverseOf(s, id)).pending).toBeNull()
  })
})
