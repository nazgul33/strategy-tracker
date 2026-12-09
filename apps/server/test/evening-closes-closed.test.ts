import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { runEveningCloses } from '../src/pipeline/evening-closes'
import { setup } from './vr-day-fixture'

const TODAY = '2026-11-24'

// Active runs TSLA (MR) and TQQQ (VR) and one IB run on CLSI closed on `closedOn`; 17:00 New York.
async function evening(closedOn: string) {
  const s = await setup({ today: () => TODAY, now: () => new Date(`${TODAY}T22:00:00Z`) }, { mr: 'TSLA', vr: 'TQQQ' })
  const id = await s.f.repos.ibRunRepo.create({ ...defaultIbSettings('CLSI', 200_000), ticker: 'CLSI', name: 'C1', costPpm: 0, startDate: '2026-11-20' })
  await s.f.repos.ibRunRepo.updateStatus(id, 'closed', null, closedOn)
  s.deps.persistClose = async (tk, d, c) => {
    s.persisted.push([tk, d, c])
    await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: tk, tradeDate: d, close: c }])
  }
  s.deps.latestStoredCloseDate = async (tk) => (await s.f.repos.priceHistoryRepo.listForTicker(tk)).at(-1)?.tradeDate ?? null
  s.deps.fetchLastClose = async (tk) => { s.fetched.push(tk); return { date: TODAY, close: 520_000n } }
  return s
}

const count = (s: Awaited<ReturnType<typeof evening>>, tk: string) => s.fetched.filter((t) => t === tk).length

describe('the evening close job and a closed IB run', () => {
  test('a run closed today alone on its ticker is fetched at 17:00 and not after its close is stored', async () => {
    const s = await evening(TODAY)
    expect(await runEveningCloses(s.deps)).toEqual({ stored: 3, behind: 0 })
    expect(s.persisted).toContainEqual(['CLSI', TODAY, 520_000n])
    expect(count(s, 'CLSI')).toBe(1)
    expect(await runEveningCloses(s.deps)).toEqual({ stored: 0, behind: 0 })
    expect(count(s, 'CLSI')).toBe(1)
  })

  test('a run closed yesterday is not fetched', async () => {
    const s = await evening('2026-11-23')
    expect(await runEveningCloses(s.deps)).toEqual({ stored: 2, behind: 0 })
    expect(count(s, 'CLSI')).toBe(0)
  })
})
