import { describe, test, expect } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { ensureCycle } from '../src/domain/ib/cycles'
import { planView } from '../src/domain/ib/view'
import { withRunLock } from '../src/domain/run-lock'
import { jsonBig } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { setup } from './vr-day-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, silence } from './ib-day-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the IB 04:30 job: a new run', () => {
  test('one message with the first-buy main row, one morning row, the stored reference price', async () => {
    const { f, deps, sent, preCalls, runId } = await ibDaySetup()
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.startsWith('Tq  TQQQ')).toBe(true)
    expect(sent[0]).toContain('Buy ')
    expect(sent[0]).toContain('$11.11')
    expect(sent[0]).toContain('pre-market')
    expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
    expect(f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(f.notifications).toHaveLength(1)
    expect(f.notifications[0]).toMatchObject({ runId, chatId: 'c1', text: sent[0] })

    expect(f.ib.logs).toHaveLength(1)
    const row = f.ib.logs[0]!
    expect(row).toMatchObject({ runId, tradeDate: IB_TODAY, kind: 'morning', parts: 'both', engineVersion: IB_ENGINE_VERSION })
    expect((await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)).map((p) => p.part)).toEqual(['limit', 'close'])
    const run = (await f.repos.ibRunRepo.get(runId))!
    const { cycle, morning } = await ensureCycle(run, f.repos, IB_TODAY)
    const plan = planView({ run, cycle, morning, storedRef: f.ib.refs[0]!, ...NO_ASSUMED })
    expect(plan.orders[0]).toMatchObject({ kind: 'main', price: 111_100n })
    expect(JSON.parse(row.ordersJson)).toEqual(jsonBig(plan.orders))
    expect(JSON.parse(row.explainJson)).toEqual(jsonBig(plan.explain))
    const { orders: _o, explain: _e, closePendingDay: _c, ...state } = plan
    expect(JSON.parse(row.stateJson)).toEqual(jsonBig({ ...state, cycleSeq: 1 }))
    expect(JSON.parse(row.stateJson).ref).toEqual({ price: '101000', source: 'premarket' })
    expect(JSON.parse(row.stateJson)).not.toHaveProperty('orders')
    expect(JSON.parse(row.stateJson)).not.toHaveProperty('explain')
    expect(JSON.parse(row.ordersJson)[0]).toEqual({ side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: expect.any(Number), remarks: [] })
  })

  test('Review Focus 1: a second early pass adds no row and no message and only asks the provider again; a retry pass and a final pass answer idle and ask nothing', async () => {
    const { f, deps, sent, preCalls, fetched } = await ibDaySetup()
    await runIbMorning(deps, { kind: 'early' })
    expect(fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
    const before = { logs: f.ib.logs.length, sent: sent.length, notes: f.notifications.length, pre: preCalls.length, holds: f.ib.holds.length }
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual(NONE)
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle') // a sent run is served: no request
    expect(await runIbMorning(deps, { kind: 'final' })).toBe('idle')
    expect({ logs: f.ib.logs.length, sent: sent.length, notes: f.notifications.length, pre: preCalls.length, holds: f.ib.holds.length }).toEqual(before)
    expect(fetched).toEqual(['TQQQ', 'TQQQ', 'TQQQ']) // with both prices stored the look asks nothing
  })

  test.each([['null', null], ['a throw', 'throw'], ['no fetch wired', 'absent'], ['zero', 0n], ['negative', -5n]] as const)('pre-market price: %s → skipped for no price, nothing stored', async (_n, premarket) => {
    const { f, deps, sent } = await ibDaySetup({}, { premarket })
    const restore = silence()
    try {
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
    } finally {
      restore()
    }
    expect(f.ib.refs).toEqual([])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain(t('ib-skipped-no-price', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    expect(f.ib.logs.map((l) => [l.kind, l.ordersJson])).toEqual([['skipped', '[]']])
    const state = JSON.parse(f.ib.logs[0]!.stateJson)
    expect(state).toMatchObject({ blocked: 'no-price', ref: null, provisional: false })
  })

  test('a stored reference price is not fetched again', async () => {
    const { f, deps, sent, preCalls } = await ibDaySetup()
    await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' })
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(preCalls).toEqual([])
    expect(sent[0]).toContain('$10.20')
  })

  test('a close already stored is not asked for again for the run: the pass asks, for the look and for the splits', async () => {
    const { f, deps, fetched } = await ibDaySetup()
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: IB_PREV, close: 100_000n }])
    await runIbMorning(deps, { kind: 'early' })
    expect(fetched).toEqual(['TQQQ', 'TQQQ'])
  })

  test('a missing close is fetched and stored through persistClose', async () => {
    const { f, deps, fetched } = await ibDaySetup()
    await runIbMorning(deps, { kind: 'early' })
    expect(fetched).toEqual(['TQQQ', 'TQQQ'])
    expect((await f.repos.priceHistoryRepo.listForTicker('TQQQ')).map((r) => [r.tradeDate, r.close])).toEqual([[IB_PREV, 100_000n]])
  })
})

describe('the IB 04:30 job: several runs', () => {
  test('two runs on one ticker: one pre-market fetch, two messages, ascending id', async () => {
    const { f, deps, sent, preCalls, runId } = await ibDaySetup()
    const second = await addIbRun(f, 'TQQQ', 'T2')
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 2, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(preCalls).toHaveLength(1)
    expect(sent).toHaveLength(2)
    expect(sent[0]!.startsWith('Tq  TQQQ')).toBe(true)
    expect(sent[1]!.startsWith('T2  TQQQ')).toBe(true)
    expect(f.ib.logs.map((l) => l.runId)).toEqual([runId, second])
    expect(f.ib.refs).toHaveLength(1)
  })

  test('a run that throws inside its lock is warned about and the next run still sends', async () => {
    const restore = silence()
    try {
      const { f, deps, sent, runId } = await ibDaySetup()
      const second = await addIbRun(f, 'TQQQ', 'T2')
      const list = f.repos.ibFillRepo.listForRun.bind(f.repos.ibFillRepo)
      f.repos.ibFillRepo.listForRun = async (id: number) => { if (id === runId) throw new Error('db down'); return list(id) }
      expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 1 })
      expect(sent).toHaveLength(2)
      expect(sent[0]).toBe(t('ib-warn-run-error', 'en', { id: runId, ticker: 'TQQQ' }))
      expect(sent[1]!.startsWith('T2  TQQQ')).toBe(true)
      expect(f.ib.logs.map((l) => l.runId)).toEqual([second])
      expect(f.notifications[0]).toMatchObject({ runId, text: sent[0] })
    } finally {
      restore()
    }
  })

  // A lock taker queued behind a holder runs after the holder's `fn` returns, so it cannot answer before a macrotask goes by; one with the lock free answers in microtasks.
  const lockState = (runId: number): Promise<string> =>
    Promise.race([withRunLock(runId, async () => 'free'), new Promise<string>((r) => setTimeout(() => r('locked'), 0))])

  test('the lock probe reports a held lock', async () => {
    const { runId } = await ibDaySetup()
    expect(await withRunLock(runId, () => lockState(runId))).toBe('locked')
    expect(await lockState(runId)).toBe('free')
  })

  test('no message is sent while the run lock is held', async () => {
    const { deps, runId } = await ibDaySetup()
    const seen: string[] = []
    deps.send = async () => { seen.push(await lockState(runId)) }
    await runIbMorning(deps, { kind: 'early' })
    expect(seen).toEqual(['free'])
  })
})

describe('the IB 04:30 job: paused, closed and ended', () => {
  test('a run paused by the owner: one paused row, no message, no second row', async () => {
    const { f, deps, sent, preCalls, fetched, runId } = await ibDaySetup()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.logs).toHaveLength(1)
    expect(f.ib.logs[0]).toMatchObject({ runId, tradeDate: IB_TODAY, kind: 'paused' })
    expect(JSON.parse(f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'paused', cycleSeq: 1 })
    expect(JSON.parse(f.ib.logs[0]!.ordersJson)).toEqual([])
    expect(sent).toEqual([])
    expect(preCalls).toEqual([['TQQQ', IB_TODAY]]) // the jump look takes every live run's ticker
    expect(fetched).toEqual(['TQQQ', 'TQQQ']) // and the split step asks about a paused run's ticker too (#247.1)
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle') // its paused row serves it
    expect(f.ib.logs).toHaveLength(1)
    expect(fetched).toEqual(['TQQQ', 'TQQQ'])
  })

  test('a closed run is ignored', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await f.repos.ibRunRepo.updateStatus(runId, 'closed', null)
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(f.ib.logs).toEqual([])
    expect(sent).toEqual([])
  })

  test('a weekend and a market holiday are closed: nothing happens', async () => {
    for (const today of ['2026-12-05', '2026-12-25']) {
      const { f, deps, sent, fetched, preCalls } = await ibDaySetup({ today: () => today })
      expect(await runIbMorning(deps, { kind: 'retry' })).toBe('closed')
      expect(f.ib.logs).toEqual([])
      expect(sent).toEqual([])
      expect(fetched).toEqual([])
      expect(preCalls).toEqual([])
    }
  })

  test('a morning that finds the cycle ended opens cycle 2 and sends its first buy', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await ibFill(f, runId, 'buy', 10, 100_000n, IB_PREV)
    await ibFill(f, runId, 'sell', 10, 110_000n, IB_PREV)
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, IB_PREV], [2, IB_TODAY]])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('first buy')
    expect(sent[0]).toContain('cycle 2')
    expect(JSON.parse(f.ib.logs[0]!.stateJson)).toMatchObject({ cycleSeq: 2, kind: 'first-buy' })
  })

  test('a hold that covers today logs a paused day and sends nothing', async () => {
    const { f, deps, sent, runId } = await ibDaySetup()
    await f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'owner' })
    expect(await runIbMorning(deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
    expect(sent).toEqual([])
  })
})

describe('the IB 04:30 job: other strategies', () => {
  test('with only MR and VR runs nothing is sent or written', async () => {
    const s = await setup({ today: () => IB_TODAY }, { mr: 'SOXL', vr: 'TQQQ' })
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    expect(s.sent).toEqual([])
    expect(s.fetched).toEqual(['SOXL', 'TQQQ']) // the jump look is of every strategy's runs
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.ib.refs).toEqual([])
    expect(s.f.ib.holds).toEqual([])
    expect(s.f.notifications).toEqual([])
  })
})
