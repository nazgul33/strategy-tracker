import { describe, expect, test } from 'bun:test'
import { confirmIbPending } from '../src/domain/ib/pending'
import { listIbPendingDays } from '../src/domain/ib/pending-list'
import { A_DAY, A_START, order } from './ib-assumed-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'
import { confirmSetup, seenOf, threeDays } from './ib-pending-confirm-fixture'

const MORNING_AFTER = '2026-12-03'

/** Cycle 1 sold out on 12-02 and no read has opened cycle 2: its first morning is 12-03. */
async function unopenedEnd() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 300_000n, A_START)
  await t.fill('sell', 10, 320_000n, '2026-12-02')
  expect(t.f.ib.cycles).toHaveLength(1)
  return t
}

describe('a waiting row dated the end morning of an unopened end', () => {
  test('a waiting row dated the end morning reads not closed before the cycle is opened; one dated before it reads closed', async () => {
    const t = await unopenedEnd()
    const before = await t.pending({ filledOn: '2026-12-02', shares: 1, price: 310_000n })
    const onMorning = await t.pending({ filledOn: MORNING_AFTER, shares: 1, price: 310_000n })
    const after = await t.pending({ filledOn: '2026-12-04', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[before, true], [onMorning, false], [after, false]])
    expect(t.f.ib.cycles).toHaveLength(1)
  })

  test('a record-locked end whose morning the order day has not reached keeps every row closed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    // Dated after the order day (12-09), so the replay to the order day finds the cycle running; the record alone locks it.
    await t.fill('sell', 10, 320_000n, '2026-12-10')
    await t.f.repos.ibSettledDayRepo.settle(t.runId, { cycleId: t.f.ib.cycles[0]!.id, how: 'close', endedCycle: true }, [], [])
    const early = await t.pending({ filledOn: '2026-12-08', shares: 1, price: 310_000n })
    const today = await t.pending({ filledOn: '2026-12-09', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[early, true], [today, true]])
  })

  test('the press books a row dated the end morning of an unopened end', async () => {
    const t = await unopenedEnd()
    await t.sent(MORNING_AFTER, [order('buy', 'loc', 'main', 330_000n, 3)])
    await t.close(MORNING_AFTER, 320_000n)
    const id = await t.pending({ filledOn: MORNING_AFTER, side: 'buy', shares: 3, price: 320_000n })
    const p = pressTools(t)
    const result = await p.pressAll()
    expect(result.ask).toBeNull()
    expect(result.days.find((d) => d.day === MORNING_AFTER)).toMatchObject({ status: 'done', booked: 1, refused: [] })
    expect(await p.status(id)).toBe('confirmed')
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(t.f.ib.fills.at(-1)).toMatchObject({ filledOn: MORNING_AFTER, side: 'buy', shares: 3, source: 'capture' })
  })
})

describe('m2: the parts are loaded once before a confirm stores', () => {
  /** `ibCycleRepo.listForRun` is what `loadIbParts` reads the cycles with: its calls count the loads. */
  function countLoads(t: Awaited<ReturnType<typeof threeDays>>) {
    const seen = { loads: 0, atStore: -1 }
    const list = t.f.repos.ibCycleRepo.listForRun.bind(t.f.repos.ibCycleRepo)
    t.f.repos.ibCycleRepo.listForRun = (...a: Parameters<typeof list>) => { seen.loads++; return list(...a) }
    const confirm = t.f.repos.ibPendingRepo.confirm.bind(t.f.repos.ibPendingRepo)
    t.f.repos.ibPendingRepo.confirm = (...a: Parameters<typeof confirm>) => { seen.atStore = seen.loads; return confirm(...a) }
    const writeDay = t.f.repos.ibPendingRepo.writeDay.bind(t.f.repos.ibPendingRepo)
    t.f.repos.ibPendingRepo.writeDay = (...a: Parameters<typeof writeDay>) => { seen.atStore = seen.loads; return writeDay(...a) }
    return seen
  }

  test('m2: a single confirm and a press day load the run\'s parts once each', async () => {
    const single = await threeDays()
    const id = await single.pending()
    const seenOfSingle = await seenOf(single, id)
    const one = countLoads(single)
    await confirmIbPending(single.run, id, single.deps, seenOfSingle)
    expect((await single.f.repos.ibPendingRepo.get(single.runId, id))!.status).toBe('confirmed')
    expect(one.atStore).toBe(1)
    // The one more load is the read after the write, which opens a cycle the write ended.
    expect(one.loads).toBe(2)

    const all = await threeDays()
    const rowId = await all.pending()
    const pressed = pressTools(all)
    const body = await pressed.bodyOf({ [A_DAY]: { take: [L(rowId)] } })
    const two = countLoads(all)
    expect((await pressed.pressBody(body)).days).toMatchObject([{ status: 'done', booked: 1, refused: [] }])
    expect(await pressed.status(rowId)).toBe('confirmed')
    expect(two.atStore).toBe(1)
    expect(two.loads).toBe(2)
  })
})
