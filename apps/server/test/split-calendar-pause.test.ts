import { describe, expect, it } from 'bun:test'
import { createApp } from '../src/http/app'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { SPLIT_CALENDAR_REFUSAL } from '../src/domain/split-calendar-refusal'
import { addIbRun, seedCloses, seedRef } from './ib-day-fixture'
import { json, loginAs, makeDeps } from './http-fakes'
import { at, listed, setup, WED } from './split-calendar-fixture'
import { quietConsole } from './split-events-fixture'
import { buy } from './vr-day-fixture'

quietConsole()

const SKIPPED = { tradeDate: WED, kind: 'skipped' as const, stateJson: '{"blocked":"split-expected","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
const NEXT = [listed('CCC', '2026-12-22')]

/** TQQQ runs of all three strategies, the IB run skipped for the day, at 12:15 New York. */
async function world() {
  const t = await setup({ mr: 'TQQQ', vr: 'TQQQ', now: at('17:15') })
  t.f.repos.splitCalendarRepo = t.cal.splitCalendarRepo
  t.f.settings[SPLIT_HOLD_FROM] = '2026-01-01'
  t.f.settings[SPLIT_PAUSE_FROM] = '2026-01-01'
  const ib = await addIbRun(t.f, 'TQQQ', 'Ib', '2026-12-14')
  await seedCloses(t.f, 'TQQQ', [['2026-12-14', 100_000n], ['2026-12-15', 100_000n]])
  await seedRef(t.f, WED, 100_000n)
  await t.f.repos.ibDayLogRepo.insert({ ...SKIPPED, runId: ib })
  const mr = (await t.f.repos.runRepo.list())[0]!.id
  // A run with no shares would answer the split by itself.
  await t.f.repos.fillRepo.insert({ runId: mr, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-12-01', source: 'manual' })
  await buy(t.f, t.vrId, 10, 100_000n, '2026-12-01')
  const ids = [mr, t.vrId, ib]
  const statuses = async () => [
    (await t.f.repos.runRepo.get(mr))!.status, (await t.f.repos.vrRunRepo.get(t.vrId))!.status, (await t.f.repos.ibRunRepo.get(ib))!.status,
  ]
  const events = async () => (await Promise.all(ids.map((id) => t.f.repos.splitEventRepo.listForRun(id)))).flat()
  const ordersSent = () => t.f.ib.logs.filter((l) => l.kind === 'morning')
  /** The entry is listed today, then missing from two reads in a row. */
  const drop = async () => {
    t.script.answer = NEXT
    await t.run()
    await t.run()
  }
  return { ...t, ib, ids, statuses, events, ordersSent, drop }
}
const PAUSED = ['paused', 'paused', 'paused'] as const

describe('the split calendar pauses the runs of a ticker', () => {
  it('a calendar read that lists a split of today pauses the runs', async () => {
    const t = await world()
    t.script.answer = [listed('TQQQ', WED)]
    await t.run()
    expect(await t.statuses()).toEqual([...PAUSED])
    expect(await t.events()).toMatchObject(t.ids.map((runId) => ({ runId, effectiveOn: WED, found: 'due', closedAt: null })))
  })

  it.each(['refused', 'failed'] as const)('a %s read pauses the runs by the stored entry of today', async (result) => {
    const t = await world()
    t.cal.seed([{ ticker: 'TQQQ', effectiveOn: WED, announcedAt: 1 }])
    if (result === 'failed') t.script.fail = true
    // A stored refusal holding a key the answer lacks refuses it again.
    else t.f.settings[SPLIT_CALENDAR_REFUSAL] = JSON.stringify({ token: 'abcdef012345', since: '2026-12-15T09:15:00.000Z', keys: ['ZZZ|2026-12-30'] })
    expect(await t.run()).toBe(result)
    expect(await t.statuses()).toEqual([...PAUSED])
    expect(await t.events()).toMatchObject(t.ids.map((runId) => ({ runId, effectiveOn: WED, found: 'due', closedAt: null })))
  })

  it('a read that drops the entry closes the event as gone and sends nothing until he resumes', async () => {
    const t = await world()
    t.script.answer = [listed('TQQQ', WED)]
    await t.run()
    await t.drop()
    expect(await t.events()).toMatchObject(t.ids.map((runId) => ({ runId, closedBy: 'gone' })))
    expect(await t.statuses()).toEqual([...PAUSED])
    expect(t.ordersSent()).toEqual([])
  })

  it('a paused IB run is not sent by a dropped entry', async () => {
    const t = await world()
    t.cal.seed([{ ticker: 'TQQQ', effectiveOn: WED, announcedAt: 1, missed: 1 }])
    await t.f.repos.ibRunRepo.updateStatus(t.ib, 'paused', null)
    t.script.answer = NEXT
    await t.run()
    expect(t.cal.rows[0]!.missed).toBe(2)
    expect(t.ordersSent()).toEqual([])
  })

  it('a dismissal and a restore do the same through the route', async () => {
    const t = await world()
    t.script.answer = [listed('TQQQ', WED)]
    await t.run()
    const app = createApp({ ...makeDeps(t.f), today: () => WED, now: () => t.clock.now })
    const headers = await loginAs(app)
    const entry = t.cal.rows.find((r) => r.ticker === 'TQQQ')!
    const decide = (action: string) =>
      app.request(`/api/split-calendar/${entry.id}/decision`, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify({ action }) })

    expect((await decide('dismiss')).status).toBe(200)
    expect(await t.events()).toMatchObject(t.ids.map((runId) => ({ runId, closedBy: 'gone' })))
    expect(await t.statuses()).toEqual([...PAUSED])
    expect(t.ordersSent()).toEqual([])

    await t.f.repos.ibRunRepo.updateStatus(t.ib, 'active', null)
    expect((await decide('restore')).status).toBe(200)
    expect(await t.events()).toMatchObject(t.ids.map((runId) => ({ runId, found: 'due', closedAt: null })))
    expect(await t.statuses()).toEqual([...PAUSED])
  })
})
