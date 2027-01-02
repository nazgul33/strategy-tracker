import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { testJumpNow } from '../src/wire/split-jump'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { CANCEL_PENDING_STALE_SECONDS, markCancelled } from '../src/domain/ib/cancel-day'
import { cancelAgain } from '../src/wire/ib-day-cancel'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, priceOfToday, silence, type Fakes } from './ib-day-fixture'
import { fixedDay, holdingDay, insertSentDay, stateOfDay } from './ib-plan-fixture'

const SPLIT = { ticker: 'TQQQ', effectiveOn: IB_TODAY }
const FROM = { numerator: 2, denominator: 1 }
const CANCEL = 'Cancel at your broker'
/** The list of a pause message: the day's cancel message of a run a split paused. */
const LIST = 'Cancel at the broker'
/** The fixtures' clock as they start: 04:30 New York, epoch seconds. */
const NOW = nyInstant(IB_TODAY, '04:30')

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** An `n`-for-1 split dated today as the recorder writes it (a second call amends the ratio), with the stored closes put on its basis. */
async function record(f: Fakes, n: number): Promise<void> {
  await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: n, denominator: 1 }], [], '2026-12-04')
  // the moment the database stamps on a new row, after the 04:30 orders
  for (const s of f.priceSplits) s.recordedAtMs ??= nyInstant(IB_TODAY, '05:00') * 1000
}

type Day = Awaited<ReturnType<typeof holdingDay>>

/** The step that follows a record, taking the recorder's context as the recorder hands it. */
const stepOf = (d: Day): ((split: typeof SPLIT, ctx?: { amendedFrom: typeof FROM }) => Promise<void>) => makeIbAfterSplit(d.after)

/** The day fixed at 04:30, then a 2-for-1 split dated today recorded. */
async function splitDay() {
  const d = await fixedDay()
  await record(d.f, 2)
  return { ...d, afterSplit: stepOf(d) }
}

const cancels = (sent: string[]) => sent.filter((s) => s.includes(CANCEL))
/** The price test of now: the stored price of today is in a split band, so the runs of the ticker are paused and told. */
const jump = (d: Day) => {
  d.f.settings[SPLIT_PAUSE_FROM] = IB_PREV
  return testJumpNow(pauseDepsOf(d.deps), 'TQQQ')
}
const pauseList = (sent: string[]) => sent.filter((m) => m.includes(LIST))
const cancelRow = (f: Fakes) => f.ib.logs.find((l) => l.kind === 'cancelled')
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
  event: (f: Fakes) => failOnce(f.repos.splitEventRepo, 'open'),
  mark: (f: Fakes) => failOnce(f.repos.ibDayCancelRepo, 'put'),
  row: (f: Fakes) => failOnce(f.repos.ibDayLogRepo, 'insert', (r) => r.kind === 'cancelled'),
  'day hold': (f: Fakes) => failOnce(f.repos.ibHoldRepo, 'insert', (h) => h.reason === 'no-data'),
}
/** A day logged as sent with `orders` for a run holding shares. */
async function loggedDay(orders: [] | string) {
  const d = await holdingDay()
  await insertSentDay(d.f.repos, { runId: d.runId, tradeDate: IB_TODAY, orders, state: await stateOfDay(d.run, d.plans), delivery: 'telegram' })
  return d
}
/** Whether the run's next send turn goes at once. */
async function turnFree(f: Fakes, runId: number): Promise<boolean> {
  const turn = takeSendTurn(f.repos.ibDayLogRepo, runId)
  const free = await Promise.race([turn.wait().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 200))])
  turn.done()
  return free
}

describe('a split cancels the day', () => {
  test('a recorded split cancels the day: one message with the orders, a mark, a held day', async () => {
    const { f, runId, sent, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    expect(cancels(sent)).toHaveLength(1)
    expect(sent.at(-1)).toContain('11.50') // the take-profit of 115_000n
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await f.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate, h.toDate])).toEqual([['no-data', IB_TODAY, '2026-12-09']])
    expect(f.ib.plans).toHaveLength(2) // the parts are not touched
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', ordersJson: '[]', delivery: 'telegram' })
    const lines = sent.at(-1)!.split('\n')
    expect(lines[0]).toBe(t('ib-day-cancelled-split', 'en', { name: 'Tq', ticker: 'TQQQ', splitOn: IB_TODAY, date: IB_TODAY }))
    expect(lines.slice(-2)).toEqual([t('ib-day-cancelled-filled', 'en'), t('ib-day-cancelled-end', 'en')])
    expect(lines).toHaveLength(11) // every sent order, 8 lines
  })

  test('a second record, and an amended ratio, cancel nothing twice', async () => {
    const { f, sent, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    await afterSplit(SPLIT)
    await record(f, 3)
    await afterSplit(SPLIT, { amendedFrom: FROM })
    expect(cancels(sent)).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled')).toHaveLength(1)
  })

  test('an amended ratio after a day fixed on the old one cancels it', async () => {
    const d = await holdingDay({ premarket: 50_500n })
    await record(d.f, 2)
    await runIbMorning(d.deps, { kind: 'early' })
    const afterSplit = stepOf(d)
    await afterSplit(SPLIT)
    expect(d.f.ib.cancels).toEqual([]) // the day was fixed on 2-for-1
    await record(d.f, 3)
    await afterSplit(SPLIT, { amendedFrom: FROM })
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(cancels(d.sent)).toHaveLength(1)
  })

  test('a split the owner enters cancels every run on the ticker whose day it changes, and stops the others', async () => {
    let market = 101_000n
    const { f, deps, req, runId: one, sent } = await holdingDay({ fetchPriceOfToday: async (_ticker, day) => priceOfToday(market, day) })
    f.settings[SPLIT_PAUSE_FROM] = IB_PREV
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    await runIbMorning(deps, { kind: 'early' })
    market = 50_500n // the price source answers in the split's terms by the time he enters it
    expect((await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    // the acting run's own cancel message; the other run is told by the split pause, whose message is not this test's
    expect(cancels(sent).filter((s) => s.includes('Tq  TQQQ'))).toHaveLength(1)
    // the acting run has his answer and stays active, so its day is fixed again at once and its mark is gone
    expect(sent.filter((s) => s.startsWith('New orders for today'))).toHaveLength(1)
    expect(f.ib.cancels.map((c) => c.runId)).toEqual([two])
    expect([(await f.repos.ibRunRepo.get(one))!.status, (await f.repos.ibRunRepo.get(two))!.status]).toEqual(['active', 'paused'])
  })

  test('removing an owner\'s split after the orders went out cancels the day', async () => {
    const { f, deps, req, runId: one, sent } = await holdingDay({ premarket: 50_500n })
    f.settings[SPLIT_PAUSE_FROM] = IB_PREV
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    const entered = await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(entered.status).toBe(201)
    // the stored closes stay: the runs read them halved through the split, beside today's price of 50_500n
    // only a split no run has answered can be removed: the answer the entry wrote is taken back, and both runs assume the split
    expect((await req('DELETE', `/api/ib/runs/${one}/corrections/${entered.body.id}`)).status).toBe(204)
    // the entry stopped the other run; he resumes it, and the pass stops this one for the split it has no answer to
    expect((await req('PATCH', `/api/ib/runs/${two}`, { status: 'active' })).status).toBe(200)
    await runIbMorning(deps, { kind: 'early' })
    // resumed too, both count the split
    expect((await req('PATCH', `/api/ib/runs/${one}`, { status: 'active' })).status).toBe(200)
    await runIbMorning(deps, { kind: 'early' })
    expect(sent.at(-1)).toContain('Assumed until you answer')
    expect(f.ib.cancels).toEqual([])
    // with the split gone, today's price against the last close is a jump again: the run is paused for it, and the reply names it
    expect(await req('DELETE', `/api/ib/runs/${one}/splits/${IB_TODAY}`)).toMatchObject({ status: 200, body: { paused: { effectiveOn: IB_TODAY, found: 'jump', question: true } } })
    expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
    expect(sent.filter((s) => s.includes('no longer match the books'))).toEqual([])
  })

  test('a cancel message that reached no chat is repeated by the passes until one gets it, then no more', async () => {
    const { f, run, runId, deps, after, chats, sent } = await splitDay()
    chats.down = true
    await cancelForSplit(after, SPLIT, 'a recorded split')
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
    expect(await servedToday(f.repos, run, IB_TODAY, NOW)).toBe(false)
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
    expect(f.ib.logs.filter((l) => l.kind === 'cancelled').map((l) => l.delivery)).toEqual(['telegram'])
    expect(f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(f.ib.plans.filter((p) => p.runId === runId)).toHaveLength(2)
  })

  test('a process that dies between the mark and the send repeats the cancel after the next start', async () => {
    const { f, runId, deps, sent } = await splitDay()
    const logged = await markCancelled(f.repos, runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'pending' })
    logged!.turn!.done() // the turns are in memory: they die with the process
    await f.repos.ibDayLogRepo.sweepPendingDelivery()
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a run that holds nothing and whose orders are the same keeps its day', async () => {
    const { f, after, sent } = await fixedDay({ held: false, premarket: 85_000n })
    expect(sent[0]).toContain('9.35')
    // 5 for 4: 85 is nearer the close of 100 read through the split (80) than 100, and no jump either way, so the plan stays the same
    await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 5, denominator: 4 }], [], '2026-12-04')
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(0)
    expect(f.ib.cancels).toEqual([])
  })

  test('a run that holds nothing is cancelled too when the price its day was fixed on is from before the split', async () => {
    const { f, after } = await fixedDay({ held: false })
    // 101 is nearer the close of 100 than the 80 it is read as through 5 for 4
    await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 5, denominator: 4 }], [], '2026-12-04')
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(1)
    expect(f.ib.cancels).toHaveLength(1)
  })

  test('a split dated tomorrow, or an answered one that changes nothing, cancels nothing', async () => {
    const { f, runId, after, sent } = await fixedDay()
    expect((await cancelForSplit(after, { ticker: 'TQQQ', effectiveOn: '2026-12-09' }, 'x')).size).toBe(0)
    await f.repos.ibCorrectionRepo.insert({ runId, kind: 'none', effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
    await record(f, 2)
    expect((await cancelForSplit(after, SPLIT, 'x')).size).toBe(0)
    expect(f.ib.cancels).toEqual([])
    expect(cancels(sent)).toEqual([])
  })

  test('the message goes out behind an orders message still on its way, and no run lock is held while it waits', async () => {
    const { f, runId, after, sent } = await splitDay()
    const earlier = takeSendTurn(f.repos.ibDayLogRepo, runId)
    const done = cancelForSplit(after, SPLIT, 'a recorded split')
    await new Promise((r) => setTimeout(r, 10))
    expect(await withRunLock(runId, async () => f.ib.cancels.length)).toBe(1)
    expect(cancels(sent)).toEqual([])
    earlier.done()
    expect((await done).size).toBe(1)
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a cancel message that cannot be built lets the turn go and is sent by a later pass', async () => {
    const { f, runId, after, deps, sent } = await splitDay()
    const voidedParts = f.repos.ibDayPlanRepo.voidedParts.bind(f.repos.ibDayPlanRepo)
    let reads = 0
    // only the message's list reads the voided parts here
    f.repos.ibDayPlanRepo.voidedParts = async (...a) => { if (++reads === 1) throw new Error('db down'); return voidedParts(...a) }
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(1)
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a jump found with orders out writes the mark with the split hold, and the pause message lists the orders', async () => {
    const d = await fixedDay()
    const { f, runId, sent } = d
    f.ib.refs[0]!.price = 50_000n
    await jump(d)
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await f.repos.ibRunRepo.get(runId))!.pauseCause).toBe('split')
    expect(sent).toHaveLength(2)
    expect(pauseList(sent)).toHaveLength(1)
    expect(sent[1]).toContain('11.50')
    expect(sent[1]).toContain(t('split-pause-filled', 'en'))
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(sent).toHaveLength(2)
  })

  test.each(['mark', 'row', 'day hold'] as const)('a split cancel whose %s cannot be written writes nothing, and the next pass cancels and tells', async (step) => {
    const { f, runId, deps, sent, afterSplit } = await splitDay()
    f.settings[SPLIT_PAUSE_FROM] = IB_PREV
    BREAK[step](f)
    await afterSplit(SPLIT)
    expect([f.ib.cancels, cancelRow(f), f.ib.holds, cancels(sent)]).toEqual([[], undefined, [], []])
    // the pass's split events find the recorded split: one pause message, which lists the orders
    await runIbMorning(deps, { kind: 'retry' })
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect([pauseList(sent).length, cancels(sent).length]).toEqual([1, 0])
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(f.ib.holds.map((h) => h.reason).sort()).toEqual(['no-data', 'owner'])
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect([pauseList(sent).length, cancels(sent).length]).toEqual([1, 0])
  })

  test.each(['event', 'mark', 'row', 'day hold'] as const)('a jump pause whose %s cannot be written writes nothing, and the next pass pauses and tells', async (step) => {
    const d = await fixedDay()
    const { f, runId, deps, sent } = d
    f.ib.refs[0]!.price = 50_000n
    BREAK[step](f)
    await jump(d)
    expect((await f.repos.ibRunRepo.get(runId))!).toMatchObject({ status: 'active', pauseCause: null })
    expect([f.ib.cancels, cancelRow(f), f.ib.holds]).toEqual([[], undefined, []])
    expect(sent).toHaveLength(1)
    await runIbMorning(deps, { kind: 'retry' })
    expect((await f.repos.ibRunRepo.get(runId))!).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(f.ib.cancels).toHaveLength(1)
    expect(sent).toHaveLength(2)
    expect(pauseList(sent)).toHaveLength(1)
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    await runIbMorning(deps, { kind: 'retry' })
    expect(sent).toHaveLength(2)
  })

  test('a mark of the order day with no cancelled row is told by the next pass, which writes the row', async () => {
    const { f, runId, run, deps, sent } = await fixedDay()
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    expect(await servedToday(f.repos, run, IB_TODAY, NOW)).toBe(false)
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(f.ib.holds.map((h) => h.reason)).toEqual(['no-data'])
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a day whose orders cannot be read is told to cancel every open order', async () => {
    const d = await loggedDay('not orders')
    await record(d.f, 2)
    await cancelForSplit(d.after, SPLIT, 'a recorded split')
    expect(d.sent.at(-1)!.split('\n')).toEqual([
      t('ib-day-cancelled-split', 'en', { name: 'Tq', ticker: 'TQQQ', splitOn: IB_TODAY, date: IB_TODAY }),
      t('ib-day-cancelled-unreadable', 'en'), t('ib-day-cancelled-filled', 'en'), t('ib-day-cancelled-end', 'en'),
    ])
  })

  test('a day whose orders cannot be read: the pause message says to cancel every open order, and stands for the cancel message', async () => {
    const d = await loggedDay('not orders')
    d.f.ib.refs[0]!.price = 50_000n
    await jump(d)
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).toContain(t('ib-day-cancelled-unreadable', 'en'))
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'telegram' })
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(d.sent).toHaveLength(1)
  })

  test('a day fixed with no orders gets the mark and the hold, and no message', async () => {
    const d = await loggedDay([])
    await record(d.f, 2)
    expect(storedDaysOf(await d.f.repos.ibDayPlanRepo.forDates(d.runId, [IB_TODAY]))[0]!.orders).toEqual([])
    expect((await cancelForSplit(d.after, SPLIT, 'a recorded split')).has(d.runId)).toBe(true)
    expect(d.f.ib.cancels).toHaveLength(1)
    expect(d.f.ib.holds.map((h) => h.reason)).toEqual(['no-data'])
    expect(cancelRow(d.f)!.delivery).toBeNull()
    expect(d.sent).toEqual([])
    expect(await servedToday(d.f.repos, d.run, IB_TODAY, NOW)).toBe(true)
    expect(await turnFree(d.f, d.runId)).toBe(true)
  })

  test('the pause message of a day fixed with no orders says nothing of cancelling', async () => {
    const d = await loggedDay([])
    d.f.ib.refs[0]!.price = 50_000n
    await jump(d)
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).not.toContain(LIST)
    expect(cancelRow(d.f)!.delivery).toBeNull()
    expect(await turnFree(d.f, d.runId)).toBe(true)
  })

  test('a run whose latest cycle began after the split keeps its day', async () => {
    const { f, after } = await splitDay()
    expect((await cancelForSplit(after, { ticker: 'TQQQ', effectiveOn: IB_PREV }, 'x')).size).toBe(1)
    const later = await splitDay()
    later.f.ib.cycles[0]!.startDate = IB_TODAY
    expect((await cancelForSplit(later.after, { ticker: 'TQQQ', effectiveOn: IB_PREV }, 'x')).size).toBe(0)
    expect(later.f.ib.cancels).toEqual([])
    expect(f.ib.cancels).toHaveLength(1)
  })

  test('a run that fails does not stop the next one', async () => {
    const { f, deps, runId: one, after, sent } = await holdingDay()
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    await runIbMorning(deps, { kind: 'early' })
    await record(f, 2)
    const forDates = f.repos.ibDayPlanRepo.forDates.bind(f.repos.ibDayPlanRepo)
    f.repos.ibDayPlanRepo.forDates = async (id, days) => { if (id === one) throw new Error('db down'); return forDates(id, days) }
    expect([...await cancelForSplit(after, SPLIT, 'a recorded split')]).toEqual([two])
    expect(cancels(sent)).toHaveLength(1)
  })

  /** A day cancelled and never told: its row is `delivery`, stored `age` seconds ago. */
  async function untold(age: number, delivery: 'pending' | 'none' = 'pending') {
    const d = await splitDay()
    const logged = await markCancelled(d.f.repos, d.runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    logged!.turn!.done()
    Object.assign(cancelRow(d.f)!, { delivery, createdAt: new Date((NOW - age) * 1000).toISOString().slice(0, 19).replace('T', ' ') })
    return d
  }

  test('a cancel row left pending for longer than the limit is sent by the next pass', async () => {
    const d = await untold(CANCEL_PENDING_STALE_SECONDS + 1)
    expect(await servedToday(d.f.repos, d.run, IB_TODAY, NOW)).toBe(false)
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(cancels(d.sent)).toHaveLength(1)
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'telegram' })
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('idle')
    expect(cancels(d.sent)).toHaveLength(1)
  })

  test('a younger pending row is left to the send that is on its way', async () => {
    const d = await untold(CANCEL_PENDING_STALE_SECONDS)
    expect(await servedToday(d.f.repos, d.run, IB_TODAY, NOW)).toBe(true)
    expect(await cancelAgain(d.after, d.run, IB_TODAY)).toBe('nothing')
    expect(cancels(d.sent)).toEqual([])
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'pending' })
  })

  test.each(['pending', 'none'] as const)('two passes cannot both send an old %s row', async (delivery) => {
    const d = await untold(CANCEL_PENDING_STALE_SECONDS + 1, delivery)
    let release = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const send = d.after.send
    d.after.send = async (...a) => { await gate; await send(...a) }
    const first = cancelAgain(d.after, d.run, IB_TODAY)
    await new Promise((r) => setTimeout(r, 10))
    const second = cancelAgain(d.after, d.run, IB_TODAY)
    await new Promise((r) => setTimeout(r, 10))
    release()
    expect([await first, await second]).toEqual(['sent', 'nothing'])
    expect(cancels(d.sent)).toHaveLength(1)
  })

  test('a pause message that could not list the orders is followed by the cancel message', async () => {
    const d = await fixedDay()
    d.f.ib.refs[0]!.price = 50_000n
    const full = d.f.repos.ibDayPlanRepo.full.bind(d.f.repos.ibDayPlanRepo)
    let failed = false
    // the first read once the day is marked is the message's
    d.f.repos.ibDayPlanRepo.full = async (...a) => { if (!failed && d.f.ib.cancels.length > 0) { failed = true; throw new Error('db down') } return full(...a) }
    await jump(d)
    expect(d.sent).toHaveLength(2)
    expect(pauseList(d.sent)).toEqual([])
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'none' })
    expect(await turnFree(d.f, d.runId)).toBe(true)
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(cancels(d.sent)).toHaveLength(1)
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'telegram' })
  })

  test('no plain notice follows a cancel', async () => {
    const { run, after, afterSplit } = await splitDay()
    await afterSplit(SPLIT)
    expect(await noticeBooksChanged(run, after)).toBe(false)
  })
})
