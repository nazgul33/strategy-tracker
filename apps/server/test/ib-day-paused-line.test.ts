import { describe, test, expect } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, addIbRun, ibDaySetup, seedCloses } from './ib-day-fixture'

const buy = { side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }
const LINE = (n: number) => t(n === 1 ? 'ib-paused-day-one' : 'ib-paused-day', 'en', { name: 'Tq', ticker: 'TQQQ', n })

const sentRow = (f: Awaited<ReturnType<typeof ibDaySetup>>['f'], runId: number, tradeDate: string) =>
  f.repos.ibDayLogRepo.insert({ runId, tradeDate, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: JSON.stringify([buy]), explainJson: '[]', engineVersion: 1 })

/** A paused run with two days (12-03 and 12-04) whose buy the close filled and nobody booked: two open assumed days. */
async function pausedWithTwoDays(premarket?: bigint | null) {
  const s = await ibDaySetup({}, { runs: 0, ...(premarket === undefined ? {} : { premarket }) })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n], ['2026-12-04', 100_000n], ['2026-12-07', 100_000n]])
  await sentRow(s.f, runId, '2026-12-03')
  await sentRow(s.f, runId, '2026-12-04')
  await s.f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
  return { ...s, runId }
}

describe('the paused line of the IB 04:30 job', () => {
  test('a paused run with two open days: the first pass sends one ib-paused-day with 2 and writes one paused row; the retry pass sends nothing', async () => {
    const { f, deps, sent, runId } = await pausedWithTwoDays()
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(sent).toEqual([LINE(2)])
    expect(f.notifications.filter((n) => n.runId === runId).map((n) => n.text)).toEqual([LINE(2)])
    expect(f.ib.logs.filter((l) => l.tradeDate === IB_TODAY).map((l) => l.kind)).toEqual(['paused'])
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(sent).toEqual([LINE(2)])
    expect(f.ib.logs.filter((l) => l.tradeDate === IB_TODAY)).toHaveLength(1)
  })

  test('a paused run with no open day: the paused row only, no message', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
  })

  test('the next trading day, still two open days: one line again', async () => {
    const day1 = await pausedWithTwoDays()
    await runIbMorning(day1.deps, { kind: 'early' })
    day1.deps.today = () => '2026-12-09'
    await seedCloses(day1.f, 'TQQQ', [['2026-12-08', 100_000n]])
    expect(await runIbMorning(day1.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(day1.sent).toEqual([LINE(2), LINE(2)])
    expect(day1.f.ib.logs.map((l) => [l.kind, l.tradeDate]).filter(([k]) => k === 'paused')).toEqual([['paused', IB_TODAY], ['paused', '2026-12-09']])
  })

  test('the morning a hold is raised: the hold message only', async () => {
    const { f, deps, sent, runId } = await pausedWithTwoDays(null)
    await f.repos.ibRunRepo.updateStatus(runId, 'active', null)
    await seedCloses(f, 'TQQQ', [['2026-12-04', 100_000n], ['2026-12-07', 50_000n]])
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(await f.repos.ibRunRepo.get(runId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('$5.00')
    expect(sent[0]).toContain('The run is paused')
    expect(sent.filter((s) => s.includes('no orders go out today'))).toEqual([])
  })

  test('the line sends no orders: no morning row and no stored reference', async () => {
    const { f, deps, sent, runId } = await pausedWithTwoDays()
    await runIbMorning(deps, { kind: 'early' })
    expect(sent).toEqual([LINE(2)])
    expect(f.ib.logs.filter((l) => l.runId === runId && l.tradeDate === IB_TODAY && l.kind !== 'paused')).toEqual([])
    expect(f.ib.refs).toEqual([])
  })
})
