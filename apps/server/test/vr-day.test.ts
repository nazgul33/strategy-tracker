import { describe, test, expect, spyOn } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { buyRungs } from '@st/strategies/value-rebalancing'
import { renderVrBuyInstruction } from '@st/telegram/vr'
import { runMorningPipeline } from '../src/pipeline/day'
import { BUY_HEAD, buy, cycle1, openCycle, sell, setup } from './vr-day-fixture'

describe('VR morning job: the first day', () => {
  test('no shares and no cycle: the buy instruction, nothing written', async () => {
    const { f, deps, sent } = await setup({ fetchLastClose: async () => ({ date: '2026-12-04', close: 500_000n }) })
    expect(await runMorningPipeline(deps)).toBe('sent')
    const expected = renderVrBuyInstruction({ runId: 100001, name: 'Q', ticker: 'TQQQ', shares: 100, targetCents: 500_000, lastClose: 500_000n, lastCloseDate: '2026-12-04' }, 'en')
    expect(expected).toBe(`${BUY_HEAD}\nLast close: $50.00 (2026-12-04)\nBuy 100 sh (target $5000.00 ÷ last close). Order type is your choice.`)
    expect(sent).toEqual([expected])
    expect(f.notifications).toHaveLength(1)
    expect(f.notifications[0]).toMatchObject({ runId: 100001, chatId: 'c1', text: expected })
    expect(f.vr.cycles).toEqual([])
  })

  test('shares and no cycle: cycle 1, no deposit even when one is configured', async () => {
    const { f, deps, sent, vrId } = await setup({}, { deposit: 25_000 })
    const fillId = await buy(f, vrId, 100, 500_000n, '2026-12-04')
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(f.vr.cycles[0]).toMatchObject({
      runId: vrId, seq: 1, scheduledStart: '2026-12-07', startDate: '2026-12-07', vCents: 500_000, bandMinCents: 425_000, bandMaxCents: 575_000,
      openShares: 100, openPoolCents: 500_000, buyBudgetCents: 250_000, buyLot: 2, sellLot: 1,
      prevClose: null, evalCents: null, poolBeforeCents: null, g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: fillId,
    })
    expect(f.vr.cash.map((m) => m.kind)).toEqual(['open'])
    expect(sent).toHaveLength(1)
    expect(sent[0]!.startsWith(
      'Q  TQQQ — VR cycle 1: 2026-12-07 to 2026-12-20\nLast close: $52.00 (2026-12-04)\nV: $5000.00  Band: $4250.00 – $5750.00\n'
      + 'Shares: 100  Pool: $5000.00  Buy budget: $2500.00\nBuy 23 rungs, 2 sh each:',
    )).toBe(true)
    expect(sent[0]).toContain('Sell 25 rungs, 1 sh each:')
    expect(f.notifications).toHaveLength(1)
    expect(f.notifications[0]!.text).toBe(sent[0]!)
  })
})

describe('VR morning job: fills already booked when a cycle opens', () => {
  test('cycle 1 on the day the opening buy is dated: its id is stored and the message lists every buy rung', async () => {
    const { f, deps, sent, vrId } = await setup()
    await buy(f, vrId, 40, 400_000n, '2026-12-03')
    const openingId = await buy(f, vrId, 60, 500_000n, '2026-12-07')
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(f.vr.cycles[0]).toMatchObject({ seq: 1, startDate: '2026-12-07', openShares: 100, openFillId: openingId })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('Buy 23 rungs, 2 sh each:')
    expect(sent[0]).not.toContain('no rungs')
    expect(sent[0]).toContain('Sell 25 rungs, 1 sh each:')
    const before = { cycles: f.vr.cycles.length, sent: sent.length, notes: f.notifications.length }
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect({ cycles: f.vr.cycles.length, sent: sent.length, notes: f.notifications.length }).toEqual(before)
  })

  test('the stored id is the highest fill id of the run, whatever the dates', async () => {
    const { f, deps, vrId } = await setup()
    await buy(f, vrId, 1, 500_000n, '2026-12-04')
    const last = await buy(f, vrId, 1, 500_000n, '2026-11-02')
    await runMorningPipeline(deps)
    expect(f.vr.cycles[0]!.openFillId).toBe(last)
  })

  test('a roll with no fill in the books stores 0', async () => {
    const { f, deps, vrId } = await setup()
    await f.repos.vrCycleRepo.open(cycle1(vrId), null)
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, openShares: 0, openFillId: 0 })
  })

  test('a roll day with a fill dated that day already booked: the new cycle lists every rung', async () => {
    const { f, deps, sent, vrId } = await setup()
    await f.repos.vrCycleRepo.open(cycle1(vrId), null)
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    const todays = await buy(f, vrId, 2, 520_000n, '2026-12-07')
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    const c2 = f.vr.cycles[1]!
    expect(c2).toMatchObject({ seq: 2, startDate: '2026-12-07', openShares: 102, openFillId: todays })
    const all = buyRungs({ minCents: c2.bandMinCents, openShares: c2.openShares, lot: c2.buyLot, budgetCents: c2.buyBudgetCents, poolCents: c2.openPoolCents })
    expect(all.length).toBeGreaterThan(1)
    expect(sent[0]).toContain(`Buy ${all.length} rungs, ${c2.buyLot} sh each:`)
    expect(sent[0]).not.toContain('no rungs')
    sent.length = 0
    await runMorningPipeline(deps)
    expect(f.vr.cycles).toHaveLength(2)
    expect(sent).toEqual([])
  })
})

describe('VR morning job: an existing cycle', () => {
  test('mid-cycle with shares: no notice, no new cycle, the close is still fetched', async () => {
    const { f, deps, sent, fetched, vrId } = await setup({ today: () => '2026-12-01' }, { close: { date: '2026-11-30', close: 520_000n } })
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
    expect(f.vr.cycles).toHaveLength(1)
    expect(fetched).toEqual(['TQQQ'])
  })

  async function dueDay(deposit: number) {
    const s = await setup({}, { deposit })
    await openCycle(s.f, cycle1(s.vrId))
    await buy(s.f, s.vrId, 100, 500_000n, '2026-11-20')
    return s
  }

  test('due day: cycle 2 with the new V, the inputs recorded and one deposit', async () => {
    const { f, deps, sent, vrId } = await dueDay(25_000)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    const c2 = f.vr.cycles[1]!
    expect(c2).toMatchObject({
      runId: vrId, seq: 2, scheduledStart: '2026-12-07', startDate: '2026-12-07', vCents: 578_162, bandMinCents: 491_438, bandMaxCents: 664_886,
      openShares: 100, openPoolCents: 525_000, buyBudgetCents: 262_500, buyLot: 2, sellLot: 1,
      prevClose: 520_000n, evalCents: 520_000, poolBeforeCents: 500_000, g: 10, formula: 'skill', depositCents: 25_000, vKept: false, openFillId: 1,
    })
    expect(f.vr.cash.filter((m) => m.kind === 'deposit')).toEqual([
      expect.objectContaining({ kind: 'deposit', amountCents: 25_000, movedOn: '2026-12-07', cycleId: c2.id, note: null, runId: vrId }),
    ])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('VR cycle 2: 2026-12-07 to 2026-12-20')
    expect(sent[0]).toContain('Deposit booked for this cycle: $250.00')
  })

  test('a negative deposit books a withdrawal', async () => {
    const { f, deps, sent, vrId } = await dueDay(-25_000)
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ vCents: 528_162, bandMinCents: 448_938, bandMaxCents: 607_386, openPoolCents: 475_000, buyBudgetCents: 237_500, depositCents: -25_000 })
    expect(f.vr.cash.filter((m) => m.kind === 'withdraw')).toEqual([
      expect.objectContaining({ kind: 'withdraw', amountCents: -25_000, movedOn: '2026-12-07', cycleId: f.vr.cycles[1]!.id, runId: vrId }),
    ])
    expect(sent[0]).toContain('Withdrawal booked for this cycle: $250.00')
  })

  test('no deposit: V rolls and no cash move is booked', async () => {
    const { f, deps } = await dueDay(0)
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ vCents: 553_162, depositCents: 0, openPoolCents: 500_000 })
    expect(f.vr.cash.map((m) => m.kind)).toEqual(['open'])
  })

  test('Review Focus 1: running the pipeline again on the due day adds no cycle and no deposit', async () => {
    const { f, deps, sent } = await dueDay(25_000)
    await runMorningPipeline(deps)
    sent.length = 0
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    expect(f.vr.cash.filter((m) => m.kind === 'deposit')).toHaveLength(1)
    expect(sent).toEqual([])
  })

  test('Review Focus 1: two pipelines at once open one cycle', async () => {
    const { f, deps } = await dueDay(25_000)
    expect(await Promise.all([runMorningPipeline(deps), runMorningPipeline(deps)])).toEqual(['sent', 'sent'])
    expect(f.vr.cycles).toHaveLength(2)
    expect(f.vr.cash.filter((m) => m.kind === 'deposit')).toHaveLength(1)
  })

  async function flat() {
    const s = await setup()
    await openCycle(s.f, cycle1(s.vrId))
    await buy(s.f, s.vrId, 100, 500_000n, '2026-11-20')
    await sell(s.f, s.vrId, 100, 500_000n, '2026-11-25')
    return s
  }

  test('Review Focus 3: a cycle and no shares: mid-cycle the buy instruction targets the cycle V', async () => {
    const { f, deps, sent } = await flat()
    await runMorningPipeline({ ...deps, today: () => '2026-12-01', fetchLastClose: async () => ({ date: '2026-11-30', close: 520_000n }) })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain(BUY_HEAD)
    expect(sent[0]).toContain('Buy 96 sh (target $5000.00 ÷ last close)')
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('Review Focus 3: on the due day the cycle message carries the instruction and no ladder', async () => {
    const { f, deps, sent } = await flat()
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, vCents: 520_943, openShares: 0, buyBudgetCents: 500_000, buyLot: 1, sellLot: 1 })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('VR cycle 2')
    expect(sent[0]).toContain('No shares held, so this cycle has no ladder.')
    expect(sent[0]).toContain('Buy 100 sh (target $5209.43 ÷ last close)')
    expect(sent[0]).not.toContain('rungs')
  })
})

describe('VR morning job: the cycle message is recorded once', () => {
  const MID = { scheduledStart: '2026-12-01', startDate: '2026-12-01' }

  async function lost() {
    const s = await setup()
    await s.f.repos.vrCycleRepo.open(cycle1(s.vrId, MID), null)
    await buy(s.f, s.vrId, 100, 500_000n, '2026-11-20')
    return s
  }

  test('a cycle whose message was never recorded is sent on the next morning run', async () => {
    const { f, deps, sent, vrId } = await lost()
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('VR cycle 1: 2026-12-01 to 2026-12-14')
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-01', 'vr-cycle')).toBe(true)
  })

  test('a recorded cycle message is not sent again by a second run', async () => {
    const { deps, sent } = await lost()
    await runMorningPipeline(deps)
    await runMorningPipeline(deps)
    expect(sent).toHaveLength(1)
  })

  test('a cycle opened before the deploy is not re-sent', async () => {
    const { f, deps, sent, vrId } = await setup()
    await openCycle(f, cycle1(vrId, MID))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
  })

  test('a notice that could not be recorded leaves the cycle unrecorded, so the next run sends it again', async () => {
    const { f, deps, sent, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-12-04')
    const insert = f.repos.notificationRepo.insert
    f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await runMorningPipeline(deps)
    } finally {
      errors.mockRestore()
      f.repos.notificationRepo.insert = insert
    }
    expect(f.vr.cycles).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(false)
    sent.length = 0
    await runMorningPipeline(deps)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('VR cycle 1')
    expect(f.vr.cycles).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-cycle')).toBe(true)
  })

  test('a lost cycle message with no usable close is not sent and not reported', async () => {
    const { f, deps, sent, vrId } = await setup({ fetchLastClose: async () => ({ date: '2026-12-03', close: 520_000n }) })
    await f.repos.vrCycleRepo.open(cycle1(vrId, MID), null)
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
    } finally {
      log.mockRestore()
    }
    expect(sent).toEqual([])
  })
})

describe('VR morning job: the roll in odd cases', () => {
  const DUE = { scheduledStart: '2026-12-07', startDate: '2026-12-07' }

  test('a roll that keeps V says so', async () => {
    const { f, deps, sent, vrId } = await setup({}, { deposit: -600_000 })
    await openCycle(f, cycle1(vrId, { scheduledStart: '2026-11-23', startDate: '2026-11-23' }))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, vCents: 500_000, vKept: true, depositCents: -600_000 })
    expect(sent[0]).toContain('V kept from the last cycle: the formula gave zero or less.')
  })

  test('a withdrawal that makes the opening Pool zero or less gives no buy rungs', async () => {
    const { f, deps, sent, vrId } = await setup({}, { deposit: -520_000 })
    await openCycle(f, cycle1(vrId, { scheduledStart: '2026-11-23', startDate: '2026-11-23' }))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await runMorningPipeline(deps)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, openPoolCents: -20_000, buyBudgetCents: 0 })
    expect(sent[0]).toContain('Pool: -$200.00')
    expect(sent[0]).toContain(t('vr-side-buy-none', 'en'))
    expect(sent[0]).not.toContain('Buy 1')
    expect(sent[0]).toContain('Sell ')
  })

  test('a no-share run on its due day rolls with E = 0 and sends the buy instruction', async () => {
    const { f, deps, sent, vrId } = await setup()
    await openCycle(f, cycle1(vrId, DUE))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await sell(f, vrId, 100, 520_000n, '2026-11-25')
    const next = { ...deps, today: () => '2026-12-21', fetchLastClose: async () => ({ date: '2026-12-18', close: 520_000n }) }
    await runMorningPipeline(next)
    expect(f.vr.cycles).toHaveLength(2)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, openShares: 0, evalCents: 0, scheduledStart: '2026-12-21', startDate: '2026-12-21' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('No shares held, so this cycle has no ladder.')
    expect(sent[0]).toContain('target $')
  })
})
