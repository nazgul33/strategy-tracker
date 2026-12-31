import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { afterWrite } from '../src/wire/ib-after-write'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { cancelDueDays } from '../src/wire/ib-due-cancels'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { cancelDepsOf } from '../src/pipeline/ib-day-run'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly, insertSentDay, stateOfDay } from './ib-plan-fixture'

const PAUSED = 'You paused this run'
const NEXT = '2026-12-09'
const TAKE_PROFIT: IbOrder[] = [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }]

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type Day = Awaited<ReturnType<typeof holdingDay>>

const patch = (d: Day, status: 'paused' | 'active') => d.req('PATCH', `/api/ib/runs/${d.runId}`, { status })
const pause = (d: Day) => patch(d, 'paused')
const resume = (d: Day) => patch(d, 'active')
const pauses = (sent: string[]) => sent.filter((s) => s.includes(PAUSED))
const cancelRows = (f: Fakes) => f.ib.logs.filter((l) => l.kind === 'cancelled')
const holdsOf = async (d: Day) => (await d.f.repos.ibHoldRepo.listForRun(d.runId)).map((h) => [h.reason, h.fromDate, h.toDate]).sort()
const runOf = async (d: Day) => (await d.f.repos.ibRunRepo.get(d.runId))!
/** Whether the run's next send turn goes at once. */
async function turnFree(f: Fakes, runId: number): Promise<boolean> {
  const turn = takeSendTurn(f.repos.ibDayLogRepo, runId)
  const free = await Promise.race([turn.wait().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 200))])
  turn.done()
  return free
}
/** A 2-for-1 split dated today, recorded after the 04:30 orders, with the stored closes put on its basis. */
async function record(f: Fakes): Promise<void> {
  await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }], [], '2026-12-04')
  for (const s of f.priceSplits) s.recordedAtMs ??= nyInstant(IB_TODAY, '05:00') * 1000
}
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
    expect(lines.at(-1)).toBe(t('ib-day-cancelled-end-pause', 'en'))
    expect(lines).toHaveLength(10) // every sent order, 8 lines
    for (const line of lines.slice(1, -1)) expect(sent[0]).toContain(line)
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await holdsOf(d)).toEqual([['no-data', IB_TODAY, NEXT], ['owner', IB_TODAY, null]])
    expect(await runOf(d)).toMatchObject({ status: 'paused', holdReason: null })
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
    expect(await runOf(d)).toMatchObject({ status: 'paused', holdReason: null })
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
      t('ib-day-cancelled-unreadable', 'en'), t('ib-day-cancelled-end-pause', 'en'),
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
    expect(await runOf(d)).toMatchObject({ status: 'active', holdReason: null })
    expect(sent).toHaveLength(1)
    expect(await turnFree(f, runId)).toBe(true)
    expect((await pause(d)).status).toBe(200)
    expect(pauses(sent)).toHaveLength(1)
    expect((await runOf(d)).status).toBe('paused')
    expect(await turnFree(f, runId)).toBe(true)
  })
})

describe("the pause's cancel message", () => {
  test('one that reached no chat is repeated by the passes, the run still paused', async () => {
    const d = await fixedDay()
    const { f, deps, runId, chats, sent } = d
    chats.down = true
    d.at('09:00')
    expect((await pause(d)).status).toBe(200)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    expect(await turnFree(f, runId)).toBe(true)
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    await runIbMorning(deps, { kind: 'retry' })
    expect(pauses(sent)).toHaveLength(1)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])
    expect((await runOf(d)).status).toBe('paused')
  })

  test('a pass sends it from the stored rows alone, once', async () => {
    const d = await fixedDay()
    const { f, deps, runId, sent } = d
    await f.repos.ibDayCancelRepo.cancel({
      runId, tradeDate: IB_TODAY, by: { cause: 'pause' }, dayHoldTo: NEXT, pause: 'owner',
      row: { runId, tradeDate: IB_TODAY, kind: 'cancelled', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6, delivery: 'none' },
    })
    await runIbMorning(deps, { kind: 'retry' })
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(pauses(sent)).toHaveLength(1)
    expect(sent.at(-1)).toContain('11.34')
    expect(sent.at(-1)).toContain('11.50')
    expect(sent.at(-1)!.split('\n').at(-1)).toBe(t('ib-day-cancelled-end-pause', 'en'))
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['telegram'])
  })

  test('one that cannot be built lets the turn go and is sent by a later pass', async () => {
    const d = await fixedDay()
    const { f, deps, runId, sent } = d
    const forDates = f.repos.ibDayPlanRepo.forDates.bind(f.repos.ibDayPlanRepo)
    let reads = 0
    // the first read is the pause's under the lock, the second the message's
    f.repos.ibDayPlanRepo.forDates = async (...a) => { if (++reads === 2) throw new Error('db down'); return forDates(...a) }
    expect((await pause(d)).status).toBe(200)
    expect(cancelRows(f).map((l) => l.delivery)).toEqual(['none'])
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect(pauses(sent)).toHaveLength(1)
  })

  test('it goes out behind an orders message still on its way, and no run lock is held while it waits', async () => {
    const d = await fixedDay()
    const { f, runId, sent } = d
    const earlier = takeSendTurn(f.repos.ibDayLogRepo, runId)
    const done = pause(d)
    await new Promise((r) => setTimeout(r, 20))
    expect(await withRunLock(runId, async () => f.ib.cancels.length)).toBe(1)
    expect(pauses(sent)).toEqual([])
    earlier.done()
    expect((await done).status).toBe(200)
    expect(pauses(sent)).toHaveLength(1)
  })

  test('a pause that meets the pass is one or the other: no orders after the cancel', async () => {
    const d = await holdingDay()
    const { f, deps, sent } = d
    await Promise.all([runIbMorning(deps, { kind: 'early' }), pause(d)])
    const orders = sent.findIndex((s) => s.includes('11.34') && !s.includes(PAUSED))
    const cancel = sent.findIndex((s) => s.includes(PAUSED))
    expect([orders, cancel]).toEqual(f.ib.plans.length === 0 ? [-1, -1] : [0, 1])
  })
})

describe('the passes owe nothing more for a day the pause cancelled', () => {
  /** A split recorded and a stored price in its band: what would cancel or hold a run whose day has no mark. */
  async function splitShows(d: Day) {
    await record(d.f)
    d.f.ib.refs[0]!.price = 50_000n
  }

  test('a run the owner paused gets no second message, split cancel or hold', async () => {
    const d = await fixedDay()
    await pause(d)
    await splitShows(d)
    await cancelDueDays(cancelDepsOf(d.deps))
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toHaveLength(2)
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await runOf(d)).toMatchObject({ status: 'paused', holdReason: null })
  })

  test('nor does one resumed the same day', async () => {
    const d = await fixedDay()
    await pause(d)
    await resume(d)
    await splitShows(d)
    await cancelDueDays(cancelDepsOf(d.deps))
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toHaveLength(2)
    expect(d.f.ib.cancels).toEqual([{ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } }])
    expect(await runOf(d)).toMatchObject({ status: 'active', holdReason: null })
  })
})
