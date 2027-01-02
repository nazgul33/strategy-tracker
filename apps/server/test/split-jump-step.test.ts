import { describe, expect, it } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { takeSendTurn } from '../src/domain/send-turns'
import { lookForJumps, testJumpNow } from '../src/wire/split-jump'
import { JUMPED, jumpFixture, LAST_CLOSE } from './split-jump-fixture'
import { quietConsole } from './split-events-fixture'
import { KINDS, PREV, TODAY } from './split-open-fixture'
import { cycle1, openCycle } from './vr-day-fixture'

quietConsole()

const JUMP = { effectiveOn: TODAY, found: 'jump', numerator: null, seen: { before: LAST_CLOSE, after: JUMPED, ratioNum: 2, ratioDen: 1 } }

describe('a price jump is looked for on every ticker with a run', () => {
  it('N7: a ticker with only an MR run is looked at, and the run is paused', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toMatchObject([JUMP])
    expect(await x.status(run)).toBe('paused')
    expect(x.told).toMatchObject([{ runId: run.id, what: 'pause' }])

    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.told).toHaveLength(1)
  })

  it('N7: the same with only a VR run in mid-cycle', async () => {
    const x = jumpFixture()
    const run = await x.w.run('vr')
    await openCycle(x.w.f, cycle1(run.id, { scheduledStart: '2027-02-08', startDate: '2027-02-08' }))
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toMatchObject([JUMP])
    expect(await x.status(run)).toBe('paused')
  })

  it.each(KINDS)('a run with no shares is paused too: %s', async (kind) => {
    const x = jumpFixture()
    const run = await x.w.run(kind, 0)
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toMatchObject([{ ...JUMP, closedAt: null }])
    expect(await x.status(run)).toBe('paused')
  })

  it('two callers at once for one ticker make one finding', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    await Promise.all([lookForJumps(x.deps, ['TQQQ'], x.tell), testJumpNow(x.pauseDeps, 'TQQQ', x.tell)])
    expect(await x.events(run)).toHaveLength(1)
    expect(x.calls.price).toHaveLength(1)
  })

  it('two spellings of one ticker are looked at once', async () => {
    const x = jumpFixture()
    const runs = [await x.w.run('mr', 30, 'tqqq'), await x.w.run('vr', 30, 'TQQQ')]
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls).toEqual({ close: ['TQQQ'], price: ['TQQQ'] })
    expect(await Promise.all(runs.map(x.status))).toEqual(['paused', 'paused'])
  })

  it('the fetch is outside the turn: a recorder that calls testJumpNow for the same ticker ends', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    let inside = 0
    // the recorder's chain ends in a send that stores the day's price and tests the jump for the ticker
    x.deps.recordSplits = async () => {
      await testJumpNow(x.pauseDeps, 'TQQQ', x.tell)
      inside++
      return { recorded: 0, pending: 0 }
    }
    await lookForJumps(x.deps, undefined, x.tell)
    expect(inside).toBe(1)
    expect(await x.events(run)).toHaveLength(1)
  })

  it('a message is sent outside the turn: one that calls testJumpNow for the same ticker ends', async () => {
    const x = jumpFixture()
    await x.w.run('mr')
    let inside = 0
    await lookForJumps(x.deps, undefined, async (...args) => {
      await x.tell(...args)
      await testJumpNow(x.pauseDeps, 'TQQQ', x.tell)
      inside++
    })
    expect(inside).toBe(1)
  })

  it("a cancel's send turn is held until its message was told", async () => {
    const x = jumpFixture()
    const run = await x.w.run('ib')
    const row = { stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION, runId: run.id, tradeDate: TODAY }
    const part = { ...row, cycleSeq: 1, price: null, fixedAt: 1 }
    const order = { side: 'buy', type: 'loc', kind: 'half', price: '612000', shares: 14, remarks: [] }
    await x.w.repos.ibDayPlanRepo.fix(
      [{ ...part, part: 'limit', ordersJson: '[]' }, { ...part, part: 'close', ordersJson: JSON.stringify([order]) }],
      { ...row, kind: 'morning', ordersJson: JSON.stringify([order]), delivery: 'telegram' },
    )
    let later = false
    let laterWhileTelling = null as boolean | null
    let turned: Promise<void> = Promise.resolve()
    await lookForJumps(x.deps, undefined, async (deps, paused, event, what, cancelled) => {
      expect(cancelled?.turn).toBeTruthy()
      const next = takeSendTurn(x.w.repos.ibDayLogRepo, paused.id)
      turned = next.wait().then(() => { later = true; next.done() })
      await new Promise((resolve) => setTimeout(resolve, 20))
      laterWhileTelling = later
      await x.tell(deps, paused, event, what, null)
    })
    await turned
    expect(laterWhileTelling).toBe(false)
    expect(later).toBe(true)
  })

  it("no price of today: no pause, and the next look asks again", async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    x.provider.price = null
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toEqual([])
    expect(await x.status(run)).toBe('active')

    x.provider.price = JUMPED
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls.price).toHaveLength(2)
    expect(await x.events(run)).toMatchObject([JUMP])
  })

  it('no last close: no pause, asked again', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    x.provider.close = null
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toEqual([])

    x.provider.close = LAST_CLOSE
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls.close).toHaveLength(2)
    expect(await x.events(run)).toMatchObject([JUMP])
  })

  it('a split reported with the close is recorded and is no jump', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    x.provider.splits = [{ date: TODAY, numerator: 2, denominator: 1 }]
    x.deps.recordSplits = async (_ticker, splits) => {
      for (const s of splits) x.w.recorded(s.date, s.numerator, s.denominator)
      return { recorded: splits.length, pending: 0 }
    }
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toMatchObject([{ effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, seen: null }])
  })

  it('a pending split of the ticker: nothing is stored, tested or asked', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    x.w.close(PREV, LAST_CLOSE)
    x.w.pending()
    await testJumpNow(x.pauseDeps, 'TQQQ', x.tell)
    x.deps.recordSplits = async () => ({ recorded: 0, pending: 1 })
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls.price).toEqual([])
    expect(await x.storedPrice()).toBeNull()
    expect(await x.events(run)).toEqual([])
    expect(await x.status(run)).toBe('active')
  })

  it('a stored price and close cost no request', async () => {
    const x = jumpFixture()
    await x.w.run('mr')
    await lookForJumps(x.deps, undefined, x.tell)
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls).toEqual({ close: ['TQQQ'], price: ['TQQQ'] })
  })

  it("only the day's first price counts", async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr')
    x.w.price(TODAY, 1_200_000n)
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls.price).toEqual([])
    expect(await x.storedPrice()).toBe(1_200_000n)
    expect(await x.events(run)).toEqual([])
  })

  it('the fractional notice goes out when this call stored the price, and not when it found one stored', async () => {
    const notices = async (stored: boolean) => {
      const x = jumpFixture()
      const run = await x.w.run('ib')
      await x.w.repos.ibFillRepo.insert({ runId: run.id, side: 'buy', shares: 10, price: 1_500_000n, fee: 0, filledOn: '2027-02-05', source: 'manual', orderKind: null, orderPrice: null })
      x.w.close(PREV, 1_500_000n)
      x.provider.price = 1_000_000n
      if (stored) x.w.price(TODAY, 1_000_000n)
      const sent: string[] = []
      x.pauseDeps.send = async (_chat, text) => { sent.push(text) }
      await testJumpNow(x.pauseDeps, 'TQQQ', x.tell)
      expect(await x.events(run)).toEqual([])
      return sent
    }
    const sent = await notices(false)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('3-for-2')
    expect(await notices(true)).toEqual([])
  })

  it('one ticker that fails does not stop the next', async () => {
    const x = jumpFixture()
    await x.w.run('mr', 30, 'SOXL')
    const run = await x.w.run('vr')
    const list = x.w.repos.priceHistoryRepo.listForTicker.bind(x.w.repos.priceHistoryRepo)
    x.w.repos.priceHistoryRepo.listForTicker = async (ticker, from) => {
      if (ticker === 'SOXL') throw new Error('db down')
      return list(ticker, from)
    }
    await lookForJumps(x.deps, undefined, x.tell)
    expect(await x.events(run)).toMatchObject([JUMP])
  })

  it('no live run on the ticker: nothing is asked', async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr', 30, 'SOXL')
    await lookForJumps(x.deps, ['TQQQ'], x.tell)
    await x.w.repos.runRepo.updateStatus(run.id, 'closed')
    await lookForJumps(x.deps, undefined, x.tell)
    expect(x.calls).toEqual({ close: [], price: [] })
  })

  it('the tickers given are looked at in any spelling', async () => {
    const x = jumpFixture()
    await x.w.run('mr', 30, 'SOXL')
    const run = await x.w.run('vr')
    await lookForJumps(x.deps, [' tqqq'], x.tell)
    expect(x.calls.close).toEqual(['TQQQ'])
    expect(await x.status(run)).toBe('paused')
  })
})
