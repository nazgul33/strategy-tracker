import type { IbOrder } from '@st/strategies/infinite-buying'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { afterWrite } from '../src/wire/ib-after-write'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'
import { NEXT, cancelRows, pause, pauses, record, resume, runOf, turnFree, type Day } from './ib-pause-fixture'
import { fixedDay, holdingDay, insertLimitOnly, insertSentDay, stateOfDay } from './ib-plan-fixture'

const TAKE_PROFIT: IbOrder[] = [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }]

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const holdsOf = async (d: Day) => (await d.f.repos.ibHoldRepo.listForRun(d.runId)).map((h) => [h.reason, h.fromDate, h.toDate]).sort()
/** A day logged as sent with `orders` for a run holding shares. */
async function loggedDay(orders: [] | string) {
  const d = await holdingDay()
  await insertSentDay(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, orders, state: await stateOfDay(d.run, d.plans), delivery: 'telegram' })
  return d
}

describe("the owner's pause cancels the day", () => {
  test('a pause at 11:00 with the day fixed: one cancel message with the orders, the mark, a hold from today', async () => {
    const d = await fixedDay()
    const { f, runId, sent } = d
    d.at('11:00')
    expect((await pause(d)).status).toBe(200)
    expect(pauses(sent)).toHaveLength(1)
    expect(sent.at(-1)).toContain('11.50') // the take-profit
    expect(sent.at(-1)).toContain('11.34') // the main buy: every order is named
    const lines = sent.at(-1)!.split('\n')
    expect(lines[0]).toBe(t('ib-day-cancelled-pause', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    expect(lines.slice(-2)).toEqual([t('ib-day-cancelled-filled', 'en'), t('ib-day-cancelled-end-pause', 'en')])
    expect(lines).toHaveLength(11) // every sent order, 8 lines
    for (const line of lines.slice(1, -2)) expect(sent[0]).toContain(line)
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await holdsOf(d)).toEqual([['no-data', IB_TODAY, NEXT], ['owner', IB_TODAY, null]])
    expect(await runOf(d)).toMatchObject({ status: 'paused', pauseCause: null })
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', ordersJson: '[]', delivery: 'telegram' })
    expect(f.ib.plans).toHaveLength(2) // the parts are not touched
    expect(await turnFree(f, runId)).toBe(true)
  })

  test('with only the limit part out the message names that one order', async () => {
    const d = await holdingDay()
    await insertLimitOnly(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, limit: TAKE_PROFIT, state: await stateOfDay(d.run, d.plans), delivery: 'telegram' })
    await pause(d)
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).toContain('11.50')
    expect(d.sent[0]).not.toContain('11.34')
    expect(d.f.ib.cancels).toHaveLength(1)
  })

  test('a pause before any part is fixed cancels nothing and holds from today', async () => {
    const d = await holdingDay()
    expect((await pause(d)).status).toBe(200)
    expect([d.sent, d.f.ib.cancels]).toEqual([[], []])
    expect(await holdsOf(d)).toEqual([['owner', IB_TODAY, null]])
    expect(await runOf(d)).toMatchObject({ status: 'paused', pauseCause: null })
  })

  test('a pause after the close cancels nothing and holds from the next trading day', async () => {
    const d = await fixedDay()
    d.at('16:05')
    await pause(d)
    expect([d.sent.length, d.f.ib.cancels]).toEqual([1, []])
    expect(await holdsOf(d)).toEqual([['owner', NEXT, null]])
  })

  test('a pause after the close with only the limit part out cancels nothing and holds from today', async () => {
    const d = await holdingDay()
    await insertLimitOnly(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, limit: TAKE_PROFIT, state: await stateOfDay(d.run, d.plans), delivery: 'telegram' })
    d.at('16:05')
    await pause(d)
    expect([d.sent, d.f.ib.cancels]).toEqual([[], []])
    expect(await holdsOf(d)).toEqual([['owner', IB_TODAY, null]])
  })

  test('a resume the same day fixes nothing that day; the next morning sends', async () => {
    const d = await fixedDay()
    const { f, deps, after, sent } = d
    d.at('11:00')
    await pause(d)
    d.at('11:30')
    expect((await resume(d)).status).toBe(200)
    await runIbMorning(deps, { kind: 'retry' })
    await sendWaitingOrders(after, 'TQQQ')
    expect(f.ib.plans.filter((p) => p.tradeDate === IB_TODAY)).toHaveLength(2) // the first two, untouched
    expect(f.ib.logs.filter((l) => l.kind === 'morning')).toHaveLength(1)
    expect(sent).toHaveLength(2)
    await seedCloses(f, 'TQQQ', [[IB_TODAY, 100_000n]])
    await runIbMorning({ ...deps, today: () => NEXT, now: () => new Date(nyInstant(NEXT, '04:30') * 1000) }, { kind: 'early' })
    expect(f.ib.plans.filter((p) => p.tradeDate === NEXT)).toHaveLength(2)
  })

  test('a resume of a run paused before any part was fixed gets its orders from the next pass', async () => {
    const d = await holdingDay()
    d.at('05:00')
    await pause(d)
    d.at('05:10')
    await resume(d)
    await runIbMorning(d.deps, { kind: 'early' })
    expect(d.f.ib.plans).toHaveLength(2)
    expect(d.f.ib.cancels).toEqual([])
  })

  test('a pause of a day a split cancelled sends no second message', async () => {
    const d = await fixedDay()
    await record(d.f)
    await cancelForSplit(d.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, 'a recorded split')
    expect((await pause(d)).status).toBe(200)
    expect(d.sent.filter((s) => s.includes('Cancel at your broker'))).toHaveLength(1)
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(d.f.ib.cancels[0]!.by.cause).toBe('split')
    expect(cancelRows(d.f)).toHaveLength(1)
    expect(await holdsOf(d)).toEqual([['no-data', IB_TODAY, NEXT], ['owner', IB_TODAY, null]])
    expect((await runOf(d)).status).toBe('paused')
  })

  test('a late fill after a pause-cancel raises no plain notice, and "Resend" answers 409', async () => {
    const d = await fixedDay()
    const { f, after, runId, sent } = d
    await pause(d)
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    expect(await afterWrite(await runOf(d), after, 'a fill')).toBeNull()
    expect((await d.req('POST', `/api/ib/runs/${runId}/resend`, {})).status).toBe(409)
    expect(sent).toHaveLength(2)
  })

  test('a day fixed with no orders gets the mark and the hold, and no message', async () => {
    const d = await loggedDay([])
    expect((await pause(d)).status).toBe(200)
    expect(d.sent).toEqual([])
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(cancelRows(d.f).map((l) => l.delivery)).toEqual([null])
    expect(await holdsOf(d)).toEqual([['no-data', IB_TODAY, NEXT], ['owner', IB_TODAY, null]])
    expect(await servedToday(d.f.repos, await runOf(d), IB_TODAY, nyInstant(IB_TODAY, '04:30'))).toBe(true)
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toEqual([])
    expect(await turnFree(d.f, d.runId)).toBe(true)
  })

  test('a day whose orders cannot be read is told to cancel every open order', async () => {
    const d = await loggedDay('not orders')
    await pause(d)
    expect(d.sent.at(-1)!.split('\n')).toEqual([
      t('ib-day-cancelled-pause', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }),
      t('ib-day-cancelled-unreadable', 'en'), t('ib-day-cancelled-filled', 'en'), t('ib-day-cancelled-end-pause', 'en'),
    ])
  })
})

describe('the pause and its cancel are one write', () => {
  /** Makes `target[method]` throw the first time `when` takes its first argument, as a write that fails once. */
  function failOnce<K extends string>(target: Record<K, (...a: any[]) => Promise<any>>, method: K, when: (arg: any) => boolean = () => true): void {
    const real = target[method].bind(target)
    let failed = false
    target[method] = async (...a) => {
      if (!failed && when(a[0])) { failed = true; throw new Error('db down') }
      return real(...a)
    }
  }
  const BREAK = {
    status: (f: Fakes) => failOnce(f.repos.ibRunRepo, 'updateStatus'),
    'owner hold': (f: Fakes) => failOnce(f.repos.ibHoldRepo, 'insert', (h) => h.reason === 'owner'),
    mark: (f: Fakes) => failOnce(f.repos.ibDayCancelRepo, 'put'),
    row: (f: Fakes) => failOnce(f.repos.ibDayLogRepo, 'insert', (r) => r.kind === 'cancelled'),
    'day hold': (f: Fakes) => failOnce(f.repos.ibHoldRepo, 'insert', (h) => h.reason === 'no-data'),
  }

  test.each(['status', 'owner hold', 'mark', 'row', 'day hold'] as const)('a pause whose %s cannot be written writes nothing and says so; the next one cancels and tells', async (step) => {
    const d = await fixedDay()
    const { f, runId, sent } = d
    BREAK[step](f)
    expect((await pause(d)).status).toBe(500)
    expect([f.ib.cancels, cancelRows(f), f.ib.holds]).toEqual([[], [], []])
    expect(await runOf(d)).toMatchObject({ status: 'active', pauseCause: null })
    expect(sent).toHaveLength(1)
    expect(await turnFree(f, runId)).toBe(true)
    expect((await pause(d)).status).toBe(200)
    expect(pauses(sent)).toHaveLength(1)
    expect((await runOf(d)).status).toBe('paused')
    expect(await turnFree(f, runId)).toBe(true)
  })
})
