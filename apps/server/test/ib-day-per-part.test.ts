import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { dayDelivery } from '../src/domain/ib/delivery'
import { nyNowOf } from '../src/domain/ib/order-day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { processRun } from '../src/pipeline/ib-day-run'
import { servedToday, skippedDay, unsentAtFinal } from '../src/pipeline/ib-day-skip'
import { releaseExplainedHolds } from '../src/wire/ib-after-split'
import { waitingRuns } from '../src/wire/ib-waiting-send'
import { order } from './ib-assumed-fixture'
import { IB_TODAY, addIbRun, silence } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly } from './ib-plan-fixture'

const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 1_150_000n, 8)

const both = fixedDay
const none = holdingDay
const limitOnly: typeof holdingDay = async (o) => {
  const s = await holdingDay(o)
  await insertLimitOnly(s.f.repos, { runId: s.runId, tradeDate: IB_TODAY, limit: [TAKE_PROFIT] })
  return s
}
/** The fixed day with a cancel mark; its `cancelled` row's message reached `delivery`. */
const marked = (delivery: 'telegram' | 'none'): typeof holdingDay => async (o) => {
  const s = await fixedDay(o)
  const logged = (await markCancelled(s.f.repos, s.runId, IB_TODAY, { cause: 'pause' }))!
  logged.turn!.done()
  await s.f.repos.ibDayLogRepo.setDelivery(logged.logId, delivery)
  return s
}
const cancelled = marked('telegram')
const untold = marked('none')

const DAYS = [['both parts', both], ['limit only', limitOnly], ['no part', none], ['cancelled, told', cancelled], ['cancelled, not told', untold]] as const
type Day = Awaited<ReturnType<typeof holdingDay>>

/** `ask` on each of the five days, by name. */
async function perDay<T>(ask: (s: Day) => Promise<T>): Promise<Record<string, T>> {
  const answers: Record<string, T> = {}
  for (const [name, make] of DAYS) answers[name] = await ask(await make())
  return answers
}
const byDay = <T>(bothParts: T, limit: T, noPart: T, told: T, notTold: T): Record<string, T> =>
  ({ 'both parts': bothParts, 'limit only': limit, 'no part': noPart, 'cancelled, told': told, 'cancelled, not told': notTold })

const statusOf = async (s: Day) => (await s.f.repos.ibRunRepo.get(s.runId))!
const served = async (s: Day) => servedToday(s.f.repos, await statusOf(s), IB_TODAY, nyNowOf(s.deps).at)
const serve = async (s: Day) => processRun(s.deps, await statusOf(s), IB_TODAY, { late: false, splitPending: false })
const pause = (s: Day) => s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
const skippedRow = (s: Day) => s.f.repos.ibDayLogRepo.insert({
  runId: s.runId, tradeDate: IB_TODAY, kind: 'skipped', stateJson: '{"blocked":"no-data","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 6,
})
const dayHold = async (s: Day) => {
  if ((await s.f.repos.ibHoldRepo.listForRun(s.runId)).length === 0) {
    await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' })
  }
}

let restore = () => {}
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const closed = (k: 'ib-market-closed' | 'ib-market-closed-some') => `${t(k, 'en', { date: IB_TODAY })} ${t('ib-market-closed-press', 'en')}`

describe('what each pass reader asks about a day', () => {
  test('servedToday, an active run: both parts yes, only the limit part no, none no, cancelled once told', async () => {
    expect(await perDay(served)).toEqual(byDay(true, false, false, true, false))
  })

  test('servedToday, a paused run: a paused row or the close part; cancelled once told', async () => {
    expect(await perDay(async (s) => { await pause(s); return served(s) })).toEqual(byDay(true, false, false, true, false))
  })

  test('planRun, an active run: the day with no part is sent, a fixed one left alone, an untold cancel repeated', async () => {
    expect(await perDay(serve)).toEqual(byDay('nothing', 'nothing', 'sent', 'nothing', 'sent'))
  })

  test('planRun, a paused run: a day whose close part is not fixed and not cancelled gets its paused row', async () => {
    expect(await perDay(async (s) => { await pause(s); return serve(s) })).toEqual(byDay('nothing', 'paused', 'paused', 'nothing', 'sent'))
  })

  test('planRun, a pending split: the limit part alone does not keep the day from being skipped', async () => {
    expect(await perDay(async (s) => processRun(s.deps, await statusOf(s), IB_TODAY, { late: false, splitPending: true })))
      .toEqual(byDay('nothing', 'skipped', 'skipped', 'nothing', 'sent'))
  })

  test('skippedDay: only a day whose close part is not fixed and that is not cancelled is read again', async () => {
    expect(await perDay((s) => skippedDay(s.deps, s.runId, IB_TODAY, 'split-expected'))).toEqual(byDay('nothing', 'replan', 'replan', 'nothing', 'nothing'))
  })

  test('the final message goes to a run with no close part and no cancel', async () => {
    expect(await perDay(async (s) => {
      await dayHold(s)
      const before = s.sent.length
      await unsentAtFinal(s.deps, [await statusOf(s)], IB_TODAY)
      return s.sent.length - before
    })).toEqual(byDay(0, 1, 1, 0, 0))
  })

  test('waitingRuns keeps a skipped run whose close part is not fixed, not a cancelled one', async () => {
    expect(await perDay(async (s) => {
      await skippedRow(s)
      return (await waitingRuns(s.after, 'TQQQ', IB_TODAY, 'x')).map((r) => r.id).length
    })).toEqual(byDay(0, 1, 1, 0, 0))
  })

  test('a released hold sends the day only when its close part is not fixed and it is not cancelled', async () => {
    expect(await perDay(async (s) => {
      await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', 'split-suspected')
      await s.f.repos.ibHoldRepo.insert({
        runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 500_000n,
      })
      const released = await releaseExplainedHolds(s.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, IB_TODAY)
      expect((await statusOf(s)).status).toBe('active')
      return released.length
    })).toEqual(byDay(0, 1, 1, 0, 0))
  })

  test('the closed answer says "some" when a run has its limit part', async () => {
    expect(await perDay(async (s) => {
      await addIbRun(s.f, 'SOXL', 'So')
      s.deps.crossCheck = async () => ({ agree: false, remoteOpen: false })
      const before = s.sent.length
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      return s.sent.slice(before)
    })).toEqual(byDay<string[]>([closed('ib-market-closed-some')], [closed('ib-market-closed-some')], [closed('ib-market-closed')], [closed('ib-market-closed-some')],
      // the untold cancel message is repeated beside it
      [closed('ib-market-closed-some'), expect.stringContaining(t('ib-day-cancelled-pause', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })) as unknown as string]))
  })

  test('dayDelivery reads the orders message only when a part is fixed, and never of a cancelled day', async () => {
    expect(await perDay(async (s) => {
      const sent = await s.f.repos.ibDayLogRepo.latestForDate(s.runId, IB_TODAY, ['morning'])
      if (sent) await s.f.repos.ibDayLogRepo.setDelivery(sent.id, 'none')
      else await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6, delivery: 'none' })
      return (await dayDelivery(s.f.repos, s.runId, IB_TODAY)).retry
    })).toEqual(byDay(true, true, false, false, false))
  })
})

describe('the passes on a fixed or cancelled day', () => {
  test('a day with only the limit part keeps its day hold', async () => {
    const s = await limitOnly()
    await dayHold(s)
    await runIbMorning(s.deps, { kind: 'retry' })
    expect((await s.f.repos.ibHoldRepo.listForRun(s.runId)).map((h) => h.reason)).toEqual(['no-data'])
    expect(s.f.ib.plans.map((p) => p.part)).toEqual(['limit'])
  })

  test('the pass that fixes the close part lifts the day hold', async () => {
    const s = await none()
    await dayHold(s)
    await runIbMorning(s.deps, { kind: 'retry' })
    expect(await s.f.repos.ibHoldRepo.listForRun(s.runId)).toEqual([])
  })

  test('a cancel message that reached no chat keeps the run unserved and is repeated, for an active and a paused run', async () => {
    for (const paused of [false, true]) {
      const s = await untold()
      if (paused) await pause(s)
      expect(await served(s)).toBe(false)
      const before = s.sent.length
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
      expect(s.sent.length - before).toBe(1)
      expect((await s.f.repos.ibDayLogRepo.latestForDate(s.runId, IB_TODAY, ['cancelled']))!.delivery).toBe('telegram')
      expect(await served(s)).toBe(true)
    }
  })

  test('an undelivered day with both parts is not served and is sent again', async () => {
    const s = await both()
    await s.f.repos.ibDayLogRepo.setDelivery(s.f.ib.logs[0]!.id, 'none')
    expect(await served(s)).toBe(false)
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning', 'resend'])
    expect(s.sent).toHaveLength(2)
  })

  test('a run paused after both parts were fixed, with no cancel mark, is served', async () => {
    const s = await both()
    await pause(s)
    expect(await served(s)).toBe(true)
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })
})
