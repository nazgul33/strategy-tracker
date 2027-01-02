import { describe, expect, test } from 'bun:test'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { runIbMorning } from '../src/pipeline/ib-day'
import { makeIbActions } from '../src/wire/ib-actions'
import { afterWrite } from '../src/wire/ib-after-write'
import { order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, seedCloses, silence } from './ib-day-fixture'
import { fixedDay, holdingDay, insertSentDay } from './ib-plan-fixture'
import { nyNow } from './ny-now-fixture'
import { noHooks } from './no-hooks'

const CHANGED = 'no longer match the books'
const notices = (sent: readonly string[]) => sent.filter((s) => s.includes(CHANGED))

/**
 * A run of its own, holding 10 shares since 2026-12-02, with `orders` sent for IB_PREV and no fill booked for that day, so the day is assumed.
 * The fixture's run is closed.
 */
async function assumedRun(orders: Parameters<typeof insertSentDay>[1]['orders'], o?: Parameters<typeof holdingDay>[0]) {
  const day = await holdingDay({ ...o, held: false })
  await day.f.repos.ibRunRepo.updateStatus(day.runId, 'closed')
  const runId = await addIbRun(day.f, 'TQQQ', 'Up', '2026-12-02')
  await ibFill(day.f, runId, 'buy', 10, 100_000n, '2026-12-02')
  await insertSentDay(day.f.repos, { runId, tradeDate: IB_PREV, orders })
  return { ...day, runId, run: (await day.f.repos.ibRunRepo.get(runId))! }
}

describe('afterWrite', () => {
  test('the notice goes out once per run and day', async () => {
    const { f, runId, run, after, sent } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    expect(await afterWrite(run, after, 'a fill')).toBe('differ')
    expect(await afterWrite(run, after, 'a fill')).toBe('differ')
    expect(notices(sent)).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
    expect(f.ib.plans).toHaveLength(2)
  })

  test('a day skipped unsettled through the final pass, settled before the close, gets its first orders', async () => {
    const off = silence()
    try {
      const { f, deps, runId, run, after, at, sent } = await assumedRun([order('sell', 'loc', 'quarter', 95_000n, 10)])
      expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ skipped: 1, sent: 0 })
      at('15:00')
      expect(await runIbMorning(deps, { kind: 'final' })).toMatchObject({ waiting: 1, sent: 0 })
      at('15:59')
      await settleAsAssumed(run, IB_PREV, { repos: f.repos, now: nyNow(IB_TODAY, '15:59') }, { acceptCycleEnd: true })
      const before = sent.length
      expect(await afterWrite(run, after, 'a settle')).toBe('sent')
      expect(sent).toHaveLength(before + 1)
      expect(f.ib.logs.filter((l) => l.runId === runId && l.tradeDate === IB_TODAY).map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(f.ib.plans.filter((p) => p.tradeDate === IB_TODAY).map((p) => p.cycleSeq)).toEqual([2, 2])
      expect(notices(sent)).toEqual([])
    } finally {
      off()
    }
  })

  test('a skipped day with no price of today gets no first orders', async () => {
    const off = silence()
    try {
      const { f, deps, runId, run, after, sent } = await holdingDay({ premarket: null })
      await runIbMorning(deps, { kind: 'early' })
      const before = sent.length
      await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
      expect(await afterWrite(run, after, 'a fill')).toBeNull()
      expect(sent).toHaveLength(before)
      expect(f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      expect(f.ib.plans).toEqual([])
    } finally {
      off()
    }
  })

  test('nothing fixed and nothing skipped: silence', async () => {
    const { run, after, sent } = await holdingDay()
    expect(await afterWrite(run, after, 'a fill')).toBeNull()
    expect(sent).toEqual([])
  })

  test('after the close the order day is tomorrow and nothing is told', async () => {
    const { f, runId, run, after, at, sent } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    at('16:05')
    expect(await afterWrite(run, after, 'a fill')).toBeNull()
    expect(notices(sent)).toEqual([])
  })
})

describe('the writes of the owner end in afterWrite', () => {
  test('the answer to an assumed split raises the plain notice, not a cancel', async () => {
    const { f, deps, runId, req, sent } = await holdingDay({ premarket: 50_500n })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    await seedCloses(f, 'TQQQ', [['2026-12-04', 50_000n], [IB_PREV, 50_000n]])
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    const res = await req('POST', `/api/ib/runs/${runId}/corrections`, { kind: 'manual', effectiveOn: IB_TODAY, shares: 19, avgPrice: '5.00' })
    expect(res.status).toBe(201)
    expect(notices(sent)).toHaveLength(1)
    expect(f.ib.cancels).toEqual([])
  })

  test('POST /assumed that changes the orders answers orders: differ and no resent key', async () => {
    const { f, deps, runId, req, sent } = await assumedRun([order('buy', 'loc', 'main', 110_000n, 5)])
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    await seedCloses(f, 'TQQQ', [[IB_PREV, 120_000n]]) // the day's close is corrected: the buy did not fill
    const res = await req('POST', `/api/ib/runs/${runId}/assumed`, { through: IB_PREV })
    expect(res).toMatchObject({ status: 200, body: { orders: 'differ' } })
    expect(res.body).not.toHaveProperty('resent')
    expect(res.body).not.toHaveProperty('delivered')
    expect(notices(sent)).toHaveLength(1)
  })

  test('a settings save with reverseFrom "now" that changed nothing answers orders: null', async () => {
    const { runId, req, sent } = await fixedDay()
    expect(await req('POST', `/api/ib/runs/${runId}/settings`, { splits: 20, reverseFrom: 'now' })).toEqual({ status: 200, body: { orders: null } })
    expect(sent).toHaveLength(1)
  })

  test('a fill added, edited or deleted raises the notice; the answers do not change', async () => {
    const { f, runId, req, sent } = await fixedDay()
    const held = f.ib.fills[0]!.id
    const fill = { side: 'buy', shares: 5, price: '9.00', filledOn: IB_PREV }
    const told = async () => {
      const count = notices(sent).length
      await f.repos.ibDayNoticeRepo.remove(runId, IB_TODAY, 'books-changed') // once per run and day: cleared so that the next write is heard
      return count
    }
    const added = await req('POST', `/api/ib/runs/${runId}/fills`, fill)
    expect(added).toEqual({ status: 201, body: { id: expect.any(Number) } })
    expect(await told()).toBe(1)
    expect(await req('PUT', `/api/ib/runs/${runId}/fills/${added.body.id}`, { ...fill, shares: 6 })).toEqual({ status: 204, body: null })
    expect(await told()).toBe(2)
    // The fill the orders were sent on goes: the books stay different from them.
    expect(await req('DELETE', `/api/ib/runs/${runId}/fills/${held}`)).toEqual({ status: 204, body: null })
    expect(await told()).toBe(3)
    expect(f.ib.plans).toHaveLength(2)
  })

  test('a cash correction raises the notice', async () => {
    const { runId, req, sent } = await fixedDay({ held: false }) // cash is taken only before the cycle's first buy
    expect((await req('POST', `/api/ib/runs/${runId}/corrections`, { kind: 'cash', amountCents: 1_000_000 })).status).toBe(201)
    expect(notices(sent)).toHaveLength(1)
  })

  test('a correction deleted after the orders went out on it raises the notice', async () => {
    const { f, deps, runId, req, sent } = await holdingDay({ premarket: 50_500n })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    await seedCloses(f, 'TQQQ', [['2026-12-04', 50_000n], [IB_PREV, 50_000n]])
    // "Fix shares and price" says 19 shares; taken back, the 20 of the split as recorded are assumed again.
    const id = await f.repos.ibCorrectionRepo.insert({
      runId, kind: 'manual', effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: 19, avgPrice: 50_000n, amountCents: null, note: null,
    })
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    expect((await req('DELETE', `/api/ib/runs/${runId}/corrections/${id}`)).status).toBe(204)
    expect(notices(sent)).toHaveLength(1)
  })

  test('a reverse change taken back raises the notice of books that no longer match', async () => {
    const { f, runId, req, sent } = await fixedDay()
    expect((await req('POST', `/api/ib/runs/${runId}/settings`, { reverseAboveTenths: 174, reverseFrom: 'next' })).status).toBe(200)
    expect(notices(sent)).toEqual([])
    // Booked behind the routes, so that nothing has told it yet.
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const date = f.ib.reverseChanges[0]!.effectiveOn
    expect((await req('DELETE', `/api/ib/runs/${runId}/reverse-changes/${date}`)).status).toBe(204)
    expect(notices(sent)).toHaveLength(1)
  })

  test('a decided pair raises the notice', async () => {
    const { f, deps, runId, req, sent } = await holdingDay({ held: false })
    f.ib.cycles[0]!.startDate = '2026-12-01'
    await ibFill(f, runId, 'buy', 15, 100_000n, '2026-12-02')
    await seedCloses(f, 'TQQQ', [['2026-12-02', 100_000n], ['2026-12-03', 100_000n]])
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    await f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 }, [])
    expect((await req('POST', `/api/ib/runs/${runId}/splits/2026-12-03/merge`, { action: 'merge' })).status).toBe(204)
    expect(notices(sent)).toHaveLength(1)
  })

  test('the Telegram split answer raises the notice after its reply', async () => {
    const { f, deps, runId, sent } = await holdingDay({ premarket: 50_500n })
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    await seedCloses(f, 'TQQQ', [['2026-12-04', 50_000n], [IB_PREV, 50_000n]])
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    // Booked behind the routes: the answer "as assumed" itself changes no figure.
    await ibFill(f, runId, 'buy', 5, 45_000n, IB_PREV)
    const actions = makeIbActions({ splitHooks: noHooks, repos: f.repos, allowedChatIds: deps.allowedChatIds, lang: 'en', today: deps.today, now: () => new Date(`${IB_TODAY}T14:40:00Z`), send: deps.send })
    const before = sent.length
    await actions.onIbAction('c1', `ib:s:${runId}:${IB_TODAY}`)
    expect(f.ib.corrections).toMatchObject([{ kind: 'split' }])
    expect(notices(sent.slice(before))).toHaveLength(1)
    expect(sent.at(-1)).toContain(CHANGED)
  })

  test('first orders that reach no chat answer sent, and the run page reads undelivered', async () => {
    const off = silence()
    try {
      const { f, deps, runId, run, after, at, req, chats } = await assumedRun([order('sell', 'loc', 'quarter', 95_000n, 10)])
      await runIbMorning(deps, { kind: 'early' })
      at('15:59')
      await settleAsAssumed(run, IB_PREV, { repos: f.repos, now: nyNow(IB_TODAY, '15:59') }, { acceptCycleEnd: true })
      chats.down = true
      expect(await afterWrite(run, after, 'a settle')).toBe('sent')
      expect((await req('GET', `/api/ib/runs/${runId}`)).body.undelivered).toBe(true)
    } finally {
      off()
    }
  })
})
