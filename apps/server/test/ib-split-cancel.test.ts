import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { holdSplitJumps } from '../src/wire/ib-split-jump'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { CANCEL_PENDING_STALE_SECONDS, markCancelled } from '../src/domain/ib/cancel-day'
import { cancelAgain } from '../src/wire/ib-day-cancel'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { withRunLock } from '../src/domain/run-lock'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, silence, type Fakes } from './ib-day-fixture'
import { fixedDay, holdingDay, insertSentDay, stateOfDay } from './ib-plan-fixture'

const SPLIT = { ticker: 'TQQQ', effectiveOn: IB_TODAY }
const FROM = { numerator: 2, denominator: 1 }
const CANCEL = 'Cancel at your broker'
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
const envOf = (d: Day) => ({
  repos: d.f.repos, today: d.deps.today, now: d.after.now,
  notify: { allowedChatIds: d.deps.allowedChatIds, send: d.deps.send, notificationRepo: d.f.repos.notificationRepo }, lang: 'en' as const,
})
const cancelRow = (f: Fakes) => f.ib.logs.find((l) => l.kind === 'cancelled')
/** The order lines of the cancel message of the same day, one per stored order. */
async function cancelLines(): Promise<string[]> {
  const { sent, afterSplit } = await splitDay()
  await afterSplit(SPLIT)
  const lines = sent.at(-1)!.split('\n').slice(1, -2)
  expect(lines).toHaveLength(8)
  return lines
}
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
    const { f, deps, req, runId: one, sent } = await holdingDay()
    f.settings[SPLIT_PAUSE_FROM] = IB_PREV
    const two = await addIbRun(f, 'TQQQ', 'T2')
    await ibFill(f, two, 'buy', 10, 100_000n, IB_PREV)
    await runIbMorning(deps, { kind: 'early' })
    expect((await req('POST', `/api/ib/runs/${one}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect(f.ib.cancels.map((c) => c.runId).sort()).toEqual([one, two].sort())
    // the acting run's own cancel message; the other run is told by the split pause, whose message is not this test's
    expect(cancels(sent).filter((s) => s.includes('Tq  TQQQ'))).toHaveLength(1)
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
    // the entry stopped the other run; he resumes it, and it counts the split
    expect((await req('PATCH', `/api/ib/runs/${two}`, { status: 'active' })).status).toBe(200)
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
    const { f, after, sent } = await fixedDay({ held: false })
    expect(sent[0]).toContain('11.11')
    await record(f, 2)
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(0)
    expect(f.ib.cancels).toEqual([])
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
    const forDates = f.repos.ibDayPlanRepo.forDates.bind(f.repos.ibDayPlanRepo)
    let reads = 0
    // the first read is the comparison under the lock, the second the message's
    f.repos.ibDayPlanRepo.forDates = async (...a) => { if (++reads === 2) throw new Error('db down'); return forDates(...a) }
    expect((await cancelForSplit(after, SPLIT, 'a recorded split')).size).toBe(1)
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'cancelled', delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
    await runIbMorning(deps, { kind: 'retry' })
    expect(cancels(sent)).toHaveLength(1)
  })

  test('a jump found with orders out writes the mark with the split hold', async () => {
    const d = await fixedDay()
    const { f, run, runId, sent } = d
    f.ib.refs[0]!.price = 50_000n
    expect(await holdSplitJumps(envOf(d), 'TQQQ', [run])).toEqual([runId])
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect((await f.repos.ibRunRepo.get(runId))!.holdReason).toBe('split-suspected')
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    const lines = sent[1]!.split('\n')
    const at = lines.indexOf(t('ib-split-cancel-list', 'en'))
    expect(at).toBeGreaterThan(0)
    expect(lines.slice(at + 1, -2)).toEqual(await cancelLines())
    expect(lines.at(-2)).toBe(t('ib-day-cancelled-filled', 'en'))
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(await turnFree(f, runId)).toBe(true)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('idle')
    expect(sent).toHaveLength(2)
  })

  test('a hold message that reached no chat leaves the cancel to the passes, which say the price moved', async () => {
    const d = await fixedDay()
    const { f, run, deps, chats, sent } = d
    f.ib.refs[0]!.price = 50_000n
    chats.down = true
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    chats.down = false
    await runIbMorning(deps, { kind: 'retry' })
    expect(sent).toHaveLength(2)
    expect(sent[1]!.split('\n')[0]).toBe(t('ib-day-cancelled-jump', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    expect(sent[1]).toContain('11.50')
    // The run stays held until the owner answers, so the message promises no next orders.
    expect(sent[1]!.split('\n').slice(-2)).toEqual([t('ib-day-cancelled-filled', 'en'), t('ib-split-answer', 'en')])
    expect(sent[1]).not.toContain(t('ib-day-cancelled-end', 'en'))
  })

  test('a hold message that cannot be built lets the turn go and leaves the cancel to the passes', async () => {
    const d = await fixedDay()
    const { f, run, runId } = d
    f.ib.refs[0]!.price = 50_000n
    f.repos.ibDayPlanRepo.forDates = async () => { throw new Error('db down') }
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
  })

  test('a pause row that cannot be written after the cancel lets the turn go and leaves the cancel to the passes', async () => {
    const d = await fixedDay()
    const { f, run, runId } = d
    f.ib.refs[0]!.price = 50_000n
    const insert = f.repos.ibDayLogRepo.insert.bind(f.repos.ibDayLogRepo)
    f.repos.ibDayLogRepo.insert = async (row) => { if (row.kind === 'paused') throw new Error('db down'); return insert(row) }
    await holdSplitJumps(envOf(d), 'TQQQ', [run])
    expect(cancelRow(f)).toMatchObject({ delivery: 'none' })
    expect(await turnFree(f, runId)).toBe(true)
  })

  test.each(['mark', 'row', 'day hold'] as const)('a split cancel whose %s cannot be written writes nothing, and the next pass cancels and tells', async (step) => {
    const { f, runId, deps, sent, afterSplit } = await splitDay()
    BREAK[step](f)
    await afterSplit(SPLIT)
    expect([f.ib.cancels, cancelRow(f), f.ib.holds, cancels(sent)]).toEqual([[], undefined, [], []])
    await runIbMorning(deps, { kind: 'retry' })
    expect(f.ib.cancels).toEqual([{ runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect(cancels(sent)).toHaveLength(1)
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(f.ib.holds.map((h) => h.reason)).toEqual(['no-data'])
    expect(await turnFree(f, runId)).toBe(true)
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
    expect(cancels(sent)).toHaveLength(1)
  })

  test.each(['event', 'mark', 'row', 'day hold'] as const)('a jump hold whose %s cannot be written writes nothing, and the next pass holds and tells', async (step) => {
    const d = await fixedDay()
    const { f, run, runId, deps, sent } = d
    f.ib.refs[0]!.price = 50_000n
    BREAK[step](f)
    expect(await holdSplitJumps(envOf(d), 'TQQQ', [run])).toEqual([])
    expect((await f.repos.ibRunRepo.get(runId))!).toMatchObject({ status: 'active', holdReason: null })
    expect([f.ib.cancels, cancelRow(f), f.ib.holds]).toEqual([[], undefined, []])
    expect(sent).toHaveLength(1)
    await runIbMorning(deps, { kind: 'retry' })
    expect((await f.repos.ibRunRepo.get(runId))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(f.ib.cancels).toHaveLength(1)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain(t('ib-split-cancel-list', 'en'))
    expect(cancelRow(f)).toMatchObject({ delivery: 'telegram' })
    expect(await runIbMorning(deps, { kind: 'retry' })).toBe('idle')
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

  test('a hold message of a day whose orders cannot be read says to cancel every open order', async () => {
    const d = await loggedDay('not orders')
    d.f.ib.refs[0]!.price = 50_000n
    await holdSplitJumps(envOf(d), 'TQQQ', [d.run])
    expect(d.sent.at(-1)).toContain(t('ib-day-cancelled-unreadable', 'en'))
    expect(d.sent.at(-1)).not.toContain(t('ib-split-cancel-list', 'en'))
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'telegram' })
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

  test('the hold message of a day fixed with no orders says nothing of cancelling', async () => {
    const d = await loggedDay([])
    d.f.ib.refs[0]!.price = 50_000n
    await holdSplitJumps(envOf(d), 'TQQQ', [d.run])
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).not.toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(d.sent[0]).not.toContain(t('ib-split-cancel-list', 'en'))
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

  test('a hold message goes out without the orders when they cannot be read from the store', async () => {
    const d = await holdingDay()
    d.f.ib.refs[0]!.price = 50_000n
    d.f.repos.ibDayPlanRepo.forDates = async () => { throw new Error('db down') }
    await holdSplitJumps(envOf(d), 'TQQQ', [d.run])
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).toContain(t('ib-split-answer', 'en'))
    expect(d.sent[0]).not.toContain(t('ib-split-cancel-list', 'en'))
  })

  test('a hold message that could not list the orders is followed by the cancel message', async () => {
    const d = await fixedDay()
    d.f.ib.refs[0]!.price = 50_000n
    const forDates = d.f.repos.ibDayPlanRepo.forDates.bind(d.f.repos.ibDayPlanRepo)
    d.f.repos.ibDayPlanRepo.forDates = async () => { d.f.repos.ibDayPlanRepo.forDates = forDates; throw new Error('db down') }
    await holdSplitJumps(envOf(d), 'TQQQ', [d.run])
    expect(d.sent).toHaveLength(2)
    expect(d.sent[1]).not.toContain(t('ib-split-cancel-list', 'en'))
    expect(cancelRow(d.f)).toMatchObject({ delivery: 'none' })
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
