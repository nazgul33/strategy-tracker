import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { loadDashboard } from '../src/domain/dashboard'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { makeFakes } from './http-fakes'

const TODAY = '2026-12-10'
const EXPECTED = '2026-12-09'
const ORDER_DAY = '2026-12-11'
const DAY = '2026-12-08'
const DUE = { effectiveOn: DAY, found: 'due', numerator: 2, denominator: 1, seen: null, question: true } as const

// a 2-for-1 split of DAY on the calendar, a post-split close of 25.00 stored, a MR and a VR run holding 100 shares bought before it
async function seed({ listed = true }: { listed?: boolean } = {}) {
  const f = makeFakes()
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f.settings[SPLIT_PAUSE_FROM] = '2026-11-20'
  if (listed) f.cal.seed([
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
  const noValue = async (load: Awaited<ReturnType<typeof seed>>['load'], ids: { mr: number; vr: number }, split: object) => {
    const d = await load()
    expect(d.groups[0].runs[0]).toMatchObject({ id: ids.mr, shares: 100, stockCents: null, close: null, closeDate: null, closeMark: null, valueCents: 1_000, splitHold: split })
    expect(d.groups[1].runs[0]).toMatchObject({ id: ids.vr, shares: 100, stockCents: null, close: null, closeMark: null, splitHold: split })
    expect(d.groups[1].runs[0]!.valueCents).toBe(d.groups[1].runs[0]!.cashCents)
    expect(d.groups[0].incomplete).toBe(true)
    expect(d.groups[1].incomplete).toBe(true)
    expect(d.groups[0].totalCents).toBe(1_000)
    expect(d.closeDate).toBeNull()
  }

  test('an MR or VR run with an open event has splitHold and no value', async () => {
    const { mr, vr, load } = await seed()
    await noValue(load, { mr, vr }, DUE)
  })

  test('an MR or VR run with a pending split has splitHold and no value', async () => {
    const { f, mr, vr, load } = await seed({ listed: false })
    await f.repos.priceSplitPendingRepo.put(['SOXL', 'TQQQ'].map((ticker) => ({ ticker, effectiveOn: DAY, numerator: 2, denominator: 1, quiet: false })))
    await noValue(load, { mr, vr }, { ...DUE, found: 'pending' })
  })

  test('an MR or VR run with a price jump has splitHold and no value', async () => {
    const { f, mr, vr, load } = await seed({ listed: false })
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'SOXL', tradeDate: '2026-12-08', close: 500_000n }, { ticker: 'TQQQ', tradeDate: '2026-12-08', close: 500_000n },
    ])
    await noValue(load, { mr, vr }, {
      effectiveOn: '2026-12-09', found: 'jump', numerator: null, denominator: null, question: true,
      seen: { before: 500_000n, beforeOn: '2026-12-08', after: 250_000n, afterOn: '2026-12-09', ratioNum: 2, ratioDen: 1 },
    })
  })

  test('a run he paused himself shows its open question', async () => {
    const { f, mr, vr, load } = await seed()
    await f.repos.runRepo.updateStatus(mr, 'paused')
    await f.repos.vrRunRepo.updateStatus(vr, 'paused')
    const d = await load()
    for (const g of [d.groups[0], d.groups[1]]) {
      expect(g.runs[0]).toMatchObject({ status: 'paused', pauseCause: null, splitHold: DUE, stockCents: null })
    }
  })

  test('an IB run has splitHold and its value', async () => {
    const { f, load } = await seed()
    const ib = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-12-01' })
    await f.repos.ibFillRepo.insert({ runId: ib, side: 'buy', shares: 9, price: 110_000n, fee: 0, filledOn: '2026-12-01', source: 'manual', orderKind: null, orderPrice: null })
    const d = await load()
    // bought before the split day and not yet counted in new terms: the books and the close are shown as they are
    expect(d.groups[2].runs[0]).toMatchObject({ id: ib, shares: 9, close: 250_000n, stockCents: 22_500, splitHold: DUE })
    expect(d.groups[2].runs[0]!.valueCents).toBe(22_500 + d.groups[2].runs[0]!.cashCents)
    expect(d.groups[2].incomplete).toBe(false)
  })

  test('pauseCause is there for every run', async () => {
    const { f, mr, vr, load } = await seed({ listed: false })
    const ib = await f.repos.ibRunRepo.create({ ...defaultIbSettings('SOXL', 200_000), ticker: 'SOXL', name: 'I', costPpm: 0, startDate: '2026-12-01' })
    await f.repos.splitEventRepo.open({
      runId: mr, effectiveOn: DAY, found: 'missing', numerator: null, denominator: null, seen: null, was: 'active', hadFills: false, at: 1,
    })
    await f.repos.vrRunRepo.updateStatus(vr, 'paused')
    const d = await load()
    expect(d.groups.map((g) => g.runs.map((r) => [r.id, r.status, r.pauseCause]))).toEqual([
      [[mr, 'paused', 'split']], [[vr, 'paused', null]], [[ib, 'active', null]],
    ])
    // the open event alone holds the MR row; the runs with nothing open have the field too
    expect(d.groups[0].runs[0]).toMatchObject({ stockCents: null, splitHold: { effectiveOn: DAY, found: 'missing', numerator: null, question: true } })
    expect(d.groups[1].runs[0]!.splitHold).toBeNull()
    expect(d.groups[2].runs[0]!.splitHold).toBeNull()
  })

  test('an answered hold values as before, the row carries no hold', async () => {
    const { f, mr, vr, load } = await seed()
    for (const [runId, ticker, sharesBefore] of [[mr, 'SOXL', 100], [vr, 'TQQQ', 100]] as const) {
      await f.runSplits.runSplitRepo.insert({ runId, ticker, effectiveOn: DAY, numerator: 2, denominator: 1, kind: 'confirmed', sharesAfter: 200, cashInLieuCents: 0, sharesBefore, stateBefore: null })
    }
    const d = await load()
    for (const g of [d.groups[0], d.groups[1]]) {
      expect(g.runs[0]!.splitHold).toBeNull()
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
    expect(d.groups[1].runs[0]).toMatchObject({ id: vr, splitHold: DUE })
  })

  test('a held run without shares is valued as before and shows its question', async () => {
    const f = makeFakes()
    f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    f.cal.seed([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1 }])
    await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'V', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[1].runs[0]).toMatchObject({ stockCents: 0, valueCents: 1_000_000 })
    expect(d.groups[1].runs[0]!.splitHold).toMatchObject(DUE)
    expect(d.groups[1].incomplete).toBe(false)
  })
})
