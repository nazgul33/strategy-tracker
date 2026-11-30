import { describe, expect, it } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { bookedSliceOf } from '../src/domain/ib/load'
import { loadIbDetail } from '../src/domain/ib/runs'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, DAY_ORDERS, assumedOf, assumedSetup, latestCycle, order } from './ib-assumed-fixture'

const BUY = order('buy', 'loc', 'main', 314_000n, 12)

describe('assumption flags', () => {
  it('bad-log: orders that cannot be read', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, 'not json')
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toEqual([
      { date: A_DAY, close: 310_200n, high: 318_000n, flag: 'bad-log', rows: [], fills: [], open: true },
    ])
    // One order the engine could not have written spoils the whole row.
    await s.sent(A_DAY, JSON.stringify([{ side: 'buy', type: 'stop', kind: 'main', price: '314000', shares: 12, remarks: [] }]), { kind: 'resend' })
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: A_DAY, flag: 'bad-log', rows: [], fills: [] }])
  })

  it('bad-log: the run still gets its orders', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, 'not json')
    await s.close(A_DAY, 310_200n, 318_000n)
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const detail = await loadIbDetail(run, { repos: s.f.repos, now: { today: A_NEXT, time: '05:00' } })
    expect(detail.plan).toMatchObject({ date: A_NEXT, blocked: null, kind: 'first-buy', shares: 0, cashCents: 1_000_000 })
    expect(detail.plan.orders.length).toBeGreaterThan(0)
  })

  it('old-cycle: the row was logged for an earlier cycle', async () => {
    const s = await assumedSetup()
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    await s.sent(A_DAY, [BUY], { cycleSeq: 1 })
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toEqual([
      { date: A_DAY, close: 310_200n, high: 318_000n, flag: 'old-cycle', rows: [], fills: [], open: true },
    ])
    // A resend logged for the current cycle clears it.
    await s.sent(A_DAY, [BUY], { kind: 'resend', cycleSeq: 2 })
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: A_DAY, flag: null, open: true, fills: [{ side: 'buy', shares: 12 }] }])
  })

  it('old-cycle: a row that names no cycle is not flagged', async () => {
    const s = await assumedSetup()
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    await s.sent(A_DAY, [BUY], { cycleSeq: null })
    await s.close(A_DAY, 310_200n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: A_DAY, flag: null, fills: [{ side: 'buy', shares: 12 }] }])
  })

  it('no-close: an older day without a stored close', async () => {
    const s = await assumedSetup()
    await s.sent('2026-12-04', [BUY])
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    const a = assumedOf(await s.partsAt(A_NEXT))
    expect(a.notCountedYet).toBeNull()
    expect(a.days).toMatchObject([
      { date: '2026-12-04', close: null, high: null, flag: 'no-close', rows: [], fills: [], open: true },
      { date: A_DAY, flag: null, fills: [{ id: ASSUMED_FILL_ID_BASE, shares: 12 }] },
    ])
    // The newest finished day is no longer 12-07 once the order day moves on: without its close it is flagged too.
    await s.sent(A_NEXT, [BUY])
    const later = assumedOf(await s.partsAt('2026-12-10'))
    expect(later.notCountedYet).toBeNull()
    expect(later.days.map((d) => [d.date, d.flag])).toEqual([['2026-12-04', 'no-close'], [A_DAY, null], [A_NEXT, 'no-close']])
  })

  it('the flag goes away once the close is stored', async () => {
    const s = await assumedSetup()
    await s.sent('2026-12-04', [BUY])
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days[0]).toMatchObject({ date: '2026-12-04', flag: 'no-close' })
    await s.close('2026-12-04', 312_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([
      { date: '2026-12-04', close: 312_000n, flag: null, fills: [{ id: ASSUMED_FILL_ID_BASE, price: 312_000n }] },
      { date: A_DAY, flag: null, fills: [{ id: ASSUMED_FILL_ID_BASE + 1, price: 310_200n }] },
    ])
  })

  it('misfit: the books cannot carry the day\'s assumed sell', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    const sell = order('sell', 'moc', 'quarter', null, 25)
    await s.sent(A_DAY, [sell])
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt(A_NEXT)
    // The row stays for display; the fill is dropped.
    expect(assumedOf(p).days).toEqual([{
      date: A_DAY, close: 310_200n, high: null, flag: 'misfit', open: true, fills: [],
      rows: [{ order: sell, outcome: 'filled', fillPrice: 310_200n, feeCents: 54 }],
    }])
    expect(sliceOf(p, latestCycle(p))).toEqual(bookedSliceOf(p, latestCycle(p)))
  })

  it('misfit: the books cannot pay the day\'s assumed buy', async () => {
    const s = await assumedSetup()
    // $10,000 of cash; 400 shares at $31.02 cost $12,408.
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 400)])
    await s.close(A_DAY, 310_200n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ flag: 'misfit', fills: [], rows: [{ outcome: 'filled' }] }])
  })

  it('a misfit day\'s fills are left out whole and later days are judged without them', async () => {
    const s = await assumedSetup()
    // 12-04 buys 10 and sells 25 of a holding of none: the day does not fit, so its buy does not count either.
    await s.sent('2026-12-04', [order('buy', 'loc', 'main', 314_000n, 10), order('sell', 'moc', 'quarter', null, 25)])
    await s.close('2026-12-04', 312_000n)
    // 12-07 sells 5: it would fit with the 10 shares of 12-04, and does not without them.
    await s.sent(A_DAY, [order('sell', 'moc', 'reverse-sell', null, 5)])
    await s.close(A_DAY, 310_200n)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 3)])
    await s.close(A_NEXT, 311_000n)
    const p = await s.partsAt('2026-12-09')
    const days = assumedOf(p).days
    expect(days.map((d) => [d.date, d.flag, d.rows.map((r) => r.outcome), d.fills.length])).toEqual([
      ['2026-12-04', 'misfit', ['filled', 'filled'], 0],
      [A_DAY, 'misfit', ['filled'], 0],
      [A_NEXT, null, ['filled'], 1],
    ])
    // The fills that count are numbered without a gap.
    expect(days[2]!.fills).toMatchObject([{ id: ASSUMED_FILL_ID_BASE, side: 'buy', shares: 3, price: 311_000n, filledOn: A_NEXT }])
    expect(sliceOf(p, latestCycle(p)).fills).toEqual(days[2]!.fills)
  })

  it('a day is judged with the earlier days\' assumed fills that count', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    // 12-08 sells the 12 shares that only the assumption of 12-07 holds.
    await s.sent(A_NEXT, [order('sell', 'moc', 'reverse-sell', null, 12)])
    await s.close(A_NEXT, 311_000n)
    const days = assumedOf(await s.partsAt('2026-12-09')).days
    expect(days.map((d) => [d.date, d.flag, d.fills.map((f) => [f.id, f.side, f.shares])])).toEqual([
      [A_DAY, null, [[ASSUMED_FILL_ID_BASE, 'buy', 12]]], [A_NEXT, null, [[ASSUMED_FILL_ID_BASE + 1, 'sell', 12]]],
    ])
  })

  it('a day is judged on the books through that day: what is booked for a later day does not flag it', async () => {
    // A sell of 15 of the 20 shares held is assumed for 12-07; a sell of 10 is booked for 12-08, which the booked fills alone carry.
    const sold = await assumedSetup()
    await sold.fill('buy', 20, 315_000n, '2026-12-01')
    await sold.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 15)])
    await sold.close(A_DAY, 310_200n)
    await sold.fill('sell', 10, 311_000n, A_NEXT)
    expect(assumedOf(await sold.partsAt('2026-12-09')).days).toMatchObject([{ date: A_DAY, flag: null, fills: [{ side: 'sell', shares: 15 }] }])
    // A buy is assumed for 12-07; all the cash but $100 is taken out on 12-08.
    const paid = await assumedSetup()
    await paid.sent(A_DAY, [BUY])
    await paid.close(A_DAY, 310_200n)
    await paid.f.repos.ibCorrectionRepo.insert({
      runId: paid.runId, kind: 'cash', effectiveOn: A_NEXT, amountCents: -990_000, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, note: null,
    })
    expect(assumedOf(await paid.partsAt('2026-12-09')).days).toMatchObject([{ date: A_DAY, flag: null, fills: [{ side: 'buy', shares: 12 }] }])
  })

  it('a fill too large for the books is a misfit, and nothing throws', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, Number.MAX_SAFE_INTEGER)])
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt(A_NEXT)
    expect(assumedOf(p).days).toMatchObject([{ date: A_DAY, flag: 'misfit', fills: [], open: true }])
    expect(sliceOf(p, latestCycle(p)).fills).toEqual([])
  })

  it('a day whose fills take the books out of the range they can count is a misfit', async () => {
    const s = await assumedSetup()
    // A close of nothing makes any share count affordable; two such days hold more shares than a number can count.
    const huge = [order('buy', 'loc', 'main', 314_000n, Number.MAX_SAFE_INTEGER)]
    await s.sent('2026-12-04', huge)
    await s.close('2026-12-04', 0n)
    await s.sent(A_DAY, huge)
    await s.close(A_DAY, 0n)
    const p = await s.partsAt(A_NEXT)
    expect(assumedOf(p).days.map((d) => [d.date, d.flag, d.fills.length])).toEqual([['2026-12-04', null, 1], [A_DAY, 'misfit', 0]])
    const slice = sliceOf(p, latestCycle(p))
    expect(ibBooks(slice.cycle, slice.fills, slice.corrections).shares).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('a flagged day is open and counts as nothing filled', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent('2026-12-03', 'not json')
    await s.close('2026-12-03', 312_000n)
    await s.sent('2026-12-04', DAY_ORDERS)
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 125)])
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt(A_NEXT)
    const days = assumedOf(p).days
    expect(days.map((d) => [d.date, d.flag, d.open, d.fills])).toEqual([
      ['2026-12-03', 'bad-log', true, []], ['2026-12-04', 'no-close', true, []], [A_DAY, 'misfit', true, []],
    ])
    const slice = sliceOf(p, latestCycle(p))
    expect(slice.fills).toHaveLength(1)
    expect(ibBooks(slice.cycle, slice.fills, slice.corrections)).toMatchObject({ shares: 100, cashCents: 1_000_000 - 315_000 })
  })
})
