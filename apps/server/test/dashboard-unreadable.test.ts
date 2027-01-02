import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { buildDashboard, loadDashboard, type DashboardRepos, type DashboardRunInput } from '../src/domain/dashboard'
import { createApp } from '../src/http/app'
import { loginAs, makeDeps, makeFakes } from './http-fakes'

const TODAY = '2026-11-26'
const EXPECTED = '2026-11-25'
const ORDER_DAY = '2026-11-27'
const run = (over: Partial<DashboardRunInput>): DashboardRunInput => ({
  id: 1, name: 'r', ticker: 'SOXL', status: 'active', shares: 0, cashCents: 0, waiting: 0, lastClose: null, ...over,
})
const at = (date: string, close: bigint) => ({ date, close })

describe('buildDashboard: a run whose books cannot be read', () => {
  test('its row carries the error marker and its identity, no amounts; the group is incomplete and the total leaves it out', () => {
    const d = buildDashboard({
      today: TODAY, expectedClose: EXPECTED,
      mr: [run({ id: 1, shares: 10, cashCents: 500, lastClose: at('2026-11-25', 100_000n) }), run({ id: 2, name: 'Broken', ticker: 'TQQQ', unreadable: true })],
      vr: [], ib: [],
    })
    expect(d.groups[0].runs[1]).toEqual({
      id: 2, name: 'Broken', ticker: 'TQQQ', status: 'active', shares: 0, close: null, closeDate: null, closeMark: null,
      stockCents: null, cashCents: 0, valueCents: 0, waiting: 0, error: 'books-unreadable', splitHold: null, pauseCause: null, blocked: null,
    })
    expect(d.groups[0].runs[0]).toMatchObject({ id: 1, valueCents: 10_500 })
    expect('error' in d.groups[0].runs[0]!).toBe(false)
    expect(d.groups[0].totalCents).toBe(10_500)
    expect(d.groups[0].incomplete).toBe(true)
    expect(d.groups[1].incomplete).toBe(false)
  })

  test('an unreadable run takes no part in the page date or the older mark', () => {
    const d = buildDashboard({
      today: TODAY, expectedClose: EXPECTED, mr: [], vr: [], ib: [run({ unreadable: true, lastClose: at('2026-11-27', 100_000n) }), run({ id: 2, shares: 1, lastClose: at('2026-11-25', 100_000n) })],
    })
    expect(d.closeDate).toBe('2026-11-25')
    expect(d.groups[2].olderClose).toBe(false)
  })
})

describe('loadDashboard: one run that throws', () => {
  const heldState = () => {
    const st = emptyState(10)
    st.buckets[0] = { index: 0, state: 'held', shares: 100, buyPrice: 361_800n, buyFeeCents: 0, filledOn: '2026-11-03' }
    st.cashCents = 2_010_510
    return st
  }
  const mrInput = (name: string) => ({ strategyKey: 'mean-reversion', ticker: 'SOXL', name, poolCents: 1_000_000, costPpm: 0, initialRunState: heldState() })
  const vrInput = (name: string) =>
    ({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  const ibInput = (name: string) => ({ ...defaultIbSettings('NVDA', 200_000), ticker: 'NVDA', name, costPpm: 0, startDate: '2026-11-02' })
  const load = (repos: DashboardRepos) => loadDashboard({ repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })

  async function seeded() {
    const f = makeFakes()
    const ids = {
      mrOk: await f.repos.runRepo.create(mrInput('mr ok')),
      mrBad: await f.repos.runRepo.create(mrInput('mr bad')),
      vrOk: await f.repos.vrRunRepo.create(vrInput('vr ok')),
      vrBad: await f.repos.vrRunRepo.create(vrInput('vr bad')),
      ibOk: await f.repos.ibRunRepo.create(ibInput('ib ok')),
      ibBad: await f.repos.ibRunRepo.create(ibInput('ib bad')),
    }
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'SOXL', tradeDate: '2026-11-25', close: 361_800n },
      { ticker: 'TQQQ', tradeDate: '2026-11-25', close: 714_000n },
      { ticker: 'NVDA', tradeDate: '2026-11-25', close: 120_000n },
    ])
    const repos: DashboardRepos = {
      ...f.repos,
      bucketRepo: { loadState: async (id: number) => (id === ids.mrBad ? Promise.reject(new Error('boom')) : f.repos.bucketRepo.loadState(id)) },
      vrFillRepo: { listForRun: async (id: number) => (id === ids.vrBad ? Promise.reject(new Error('boom')) : f.repos.vrFillRepo.listForRun(id)) },
      ibFillRepo: { ...f.repos.ibFillRepo, listForRun: async (id: number) => (id === ids.ibBad ? Promise.reject(new Error('boom')) : f.repos.ibFillRepo.listForRun(id)) },
    }
    return { f, ids, repos }
  }

  test('each strategy answers the other rows normally, the failing row with the marker and its identity, and the group incomplete', async () => {
    const { ids, repos } = await seeded()
    const errors = console.error
    console.error = () => {}
    let d
    try {
      d = await load(repos)
    } finally {
      console.error = errors
    }
    const [mr, vr, ib] = d.groups
    expect(mr.runs.map((r) => [r.id, r.error ?? null])).toEqual([[ids.mrOk, null], [ids.mrBad, 'books-unreadable']])
    expect(vr.runs.map((r) => [r.id, r.error ?? null])).toEqual([[ids.vrOk, null], [ids.vrBad, 'books-unreadable']])
    expect(ib.runs.map((r) => [r.id, r.error ?? null])).toEqual([[ids.ibOk, null], [ids.ibBad, 'books-unreadable']])
    expect(mr.runs[1]).toMatchObject({ name: 'mr bad', ticker: 'SOXL', status: 'active' })
    expect(vr.runs[1]).toMatchObject({ name: 'vr bad', ticker: 'TQQQ' })
    expect(ib.runs[1]).toMatchObject({ name: 'ib bad', ticker: 'NVDA' })
    expect(mr.runs[0]).toMatchObject({ shares: 100, valueCents: 361_800 + 2_010_510 })
    expect(mr.totalCents).toBe(mr.runs[0]!.valueCents)
    expect([mr.incomplete, vr.incomplete, ib.incomplete]).toEqual([true, true, true])
  })

  test('the failure is logged with the run, not swallowed', async () => {
    const { ids, repos } = await seeded()
    const lines: unknown[][] = []
    const errors = console.error
    console.error = (...a: unknown[]) => void lines.push(a)
    try {
      await load(repos)
    } finally {
      console.error = errors
    }
    const ours = lines.filter((l) => l[0] === 'dashboard books unreadable:')
    expect(ours.map((l) => JSON.stringify(l[1])).sort()).toEqual([`{"strategy":"infinite-buying","runId":${ids.ibBad}}`, `{"strategy":"mean-reversion","runId":${ids.mrBad}}`, `{"strategy":"value-rebalancing","runId":${ids.vrBad}}`].sort())
  })

  test('GET /api/dashboard answers 200 with the marked row', async () => {
    const { f, ids, repos } = await seeded()
    const deps = makeDeps(f)
    const app = createApp({ ...deps, repos: { ...deps.repos, ...repos } as typeof deps.repos })
    const auth = await loginAs(app)
    const errors = console.error
    console.error = () => {}
    try {
      const res = await app.request('/api/dashboard', { headers: auth })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.groups.map((g: { incomplete: boolean }) => g.incomplete)).toEqual([true, true, true])
      expect(body.groups[0].runs.find((r: { id: number }) => r.id === ids.mrBad)).toMatchObject({ error: 'books-unreadable', name: 'mr bad', ticker: 'SOXL' })
    } finally {
      console.error = errors
    }
  })
})
