import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { buildDashboard, loadDashboard, type DashboardRunInput } from '../src/domain/dashboard'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { makeFakes } from './http-fakes'

const TODAY = '2026-12-10'
const EXPECTED = '2026-12-09'
const ORDER_DAY = '2026-12-11'
const DAY = '2026-12-08'
const BADGE = { effectiveOn: DAY, numerator: 2, denominator: 1 }

// a 2-for-1 split of DAY on the calendar, a post-split close of 25.00 stored, a MR and a VR run holding 100 shares bought before it
async function seed() {
  const f = makeFakes()
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f.cal.seed([
    { ticker: 'SOXL', effectiveOn: DAY, numerator: 2, denominator: 1 },
    { ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1 },
  ])
  await f.repos.priceHistoryRepo.upsertMany([
    { ticker: 'SOXL', tradeDate: '2026-12-09', close: 250_000n }, { ticker: 'TQQQ', tradeDate: '2026-12-09', close: 250_000n },
  ])
  const st = emptyState(10)
  st.buckets[0] = { index: 0, state: 'held', shares: 100, buyPrice: 500_000n, buyFeeCents: 0, filledOn: '2026-12-01' }
  st.cashCents = 1_000
  const mr = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name: 'M', poolCents: 1_000_000, costPpm: 0, initialRunState: st })
  const vr = await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'V', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  await f.repos.vrFillRepo.insert({ runId: vr, side: 'buy', shares: 100, price: 500_000n, fee: 0, filledOn: '2026-12-04', source: 'manual' })
  const load = () => loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
  return { f, mr, vr, load }
}

describe('the dashboard on a split hold', () => {
  test('a held MR run and a held VR run show no stock value, carry the hold and make their groups incomplete', async () => {
    const { mr, vr, load } = await seed()
    const d = await load()
    expect(d.groups[0].runs[0]).toMatchObject({ id: mr, shares: 100, stockCents: null, close: null, closeDate: null, closeMark: null, valueCents: 1_000, splitHold: BADGE })
    expect(d.groups[1].runs[0]).toMatchObject({ id: vr, shares: 100, stockCents: null, close: null, closeMark: null, splitHold: BADGE })
    expect(d.groups[1].runs[0]!.valueCents).toBe(d.groups[1].runs[0]!.cashCents)
    expect(d.groups[0].incomplete).toBe(true)
    expect(d.groups[1].incomplete).toBe(true)
    expect(d.groups[0].totalCents).toBe(1_000)
  })

  test('an answered hold values as before, the row carries no hold', async () => {
    const { f, mr, vr, load } = await seed()
    for (const [runId, ticker, sharesBefore] of [[mr, 'SOXL', 100], [vr, 'TQQQ', 100]] as const) {
      await f.runSplits.runSplitRepo.insert({ runId, ticker, effectiveOn: DAY, numerator: 2, denominator: 1, kind: 'confirmed', sharesAfter: 200, cashInLieuCents: 0, sharesBefore, stateBefore: null })
    }
    const d = await load()
    for (const g of [d.groups[0], d.groups[1]]) {
      expect(g.runs[0]!.splitHold).toBeUndefined()
      expect(g.incomplete).toBe(false)
    }
    expect(d.groups[0].runs[0]).toMatchObject({ shares: 100, close: 250_000n, stockCents: 250_000, cashCents: 1_000, valueCents: 251_000 })
    expect(d.groups[1].runs[0]).toMatchObject({ shares: 200, close: 250_000n, stockCents: 500_000, cashCents: 500_000, valueCents: 1_000_000 })
  })

  test('a hold read that throws makes that row books-unreadable and the page still answers', async () => {
    const { f, mr, vr } = await seed()
    const repos = { ...f.repos, runSplitRepo: { listForRun: async (id: number) => (id === mr ? Promise.reject(new Error('boom')) : f.repos.runSplitRepo.listForRun(id)) } }
    const errors = console.error
    console.error = () => {}
    let d
    try {
      d = await loadDashboard({ repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    } finally {
      console.error = errors
    }
    expect(d.groups[0].runs[0]).toMatchObject({ id: mr, error: 'books-unreadable', stockCents: null, valueCents: 0 })
    expect(d.groups[0].incomplete).toBe(true)
    expect(d.groups[1].runs[0]).toMatchObject({ id: vr, splitHold: BADGE })
  })

  test('a held run without shares is valued as before', async () => {
    const f = makeFakes()
    f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    f.cal.seed([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1 }])
    await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'V', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[1].runs[0]).toMatchObject({ stockCents: 0, valueCents: 1_000_000 })
    expect(d.groups[1].runs[0]!.splitHold).toBeUndefined()
    expect(d.groups[1].incomplete).toBe(false)
  })
})

describe('buildDashboard with a held row', () => {
  test('a held input is valued at its cash and its group is incomplete', () => {
    const input: DashboardRunInput = { id: 1, name: 'r', ticker: 'X', status: 'active', shares: 5, cashCents: 70, waiting: 0, lastClose: { date: EXPECTED, close: 100_000n }, splitHold: BADGE }
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [], vr: [input], ib: [] })
    expect(d.groups[1].runs[0]).toMatchObject({ stockCents: null, valueCents: 70, splitHold: BADGE })
    expect(d.groups[1].incomplete).toBe(true)
    expect(d.closeDate).toBeNull()
  })
})
