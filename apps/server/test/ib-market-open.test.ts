// "The market is open": the press, its Telegram button and its wiring.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { closedAnswer, noteClosedAnswer } from '../src/domain/ib/closed-answer'
import { setIbStatus } from '../src/domain/ib/runs'
import { nyNowOf } from '../src/domain/ib/order-day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { makeIbActions, type IbActionDeps } from '../src/wire/ib-actions'
import { lateOpenMarket, openMarket } from '../src/wire/ib-market-open'
import { resumeIb } from './ib-held-fixture'
import { IB_TODAY, addIbRun, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { noHooks } from './no-hooks'

const CLOSED = { agree: false, remoteOpen: false }
const OPEN = { agree: true, remoteOpen: true }
const closedDay = (o: Parameters<typeof holdingDay>[0] = {}) => holdingDay({ crossCheck: async () => CLOSED, ...o })
type Day = Awaited<ReturnType<typeof holdingDay>>

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const mark = (d: Day, runId = d.runId) => d.f.repos.ibDayNoticeRepo.put(runId, IB_TODAY, 'market-open')
const isMarked = (d: Day, runId = d.runId) => d.f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'market-open')
const planned = (d: Day) => [...new Set(d.f.ib.plans.map((p) => p.runId))]
const logKinds = (d: Day) => d.f.ib.logs.map((l) => l.kind)
/** Everything a press may write, and what was sent. */
const stored = (d: Day) => structuredClone({ plans: d.f.ib.plans, logs: d.f.ib.logs, holds: d.f.ib.holds, sent: d.sent, marked: d.f.notifications })

describe('a press', () => {
  test('pressing it sends that run\'s orders and leaves the other alone', async () => {
    const d = await closedDay()
    const other = await addIbRun(d.f, 'SOXL', 'So')
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
    expect(planned(d)).toEqual([d.runId])
    expect(d.sent).toHaveLength(1)
    expect([await isMarked(d), await isMarked(d, other)]).toEqual([true, false])
  })

  test('a blocked run answers no-orders and is told why', async () => {
    const d = await closedDay({ premarket: null })
    expect(await openMarket(d.deps, d.runId)).toBe('no-orders')
    expect(d.sent.at(-1)).toContain('there is no price of today')
    expect(d.f.ib.plans).toEqual([])
    expect(await isMarked(d)).toBe(true)
  })

  test('a press after the close, or on a day that is no trading day, does nothing', async () => {
    const late = await closedDay()
    late.at('16:05')
    const saturday = await closedDay({ now: () => new Date('2026-12-12T15:00:00Z') })
    for (const d of [late, saturday]) {
      expect(await openMarket(d.deps, d.runId)).toBe('not-needed')
      expect([d.f.ib.plans, d.f.ib.logs, d.sent]).toEqual([[], [], []])
      expect(await isMarked(d)).toBe(false)
    }
  })

  test('a press at 15:10 still works, and never sends the final message', async () => {
    const d = await closedDay()
    d.at('15:10')
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
    const blocked = await closedDay({ premarket: null })
    blocked.at('15:10')
    expect(await openMarket(blocked.deps, blocked.runId)).toBe('no-orders')
    expect(blocked.sent).toHaveLength(1) // the skip message alone, no `ib-unsent-final`
    expect(blocked.sent[0]).toContain('there is no price of today')
  })

  test('before the day\'s first pass (04:30 New York) a press does nothing; from then on it works', async () => {
    const d = await closedDay()
    d.at('04:29')
    expect(await openMarket(d.deps, d.runId)).toBe('not-needed')
    expect([d.f.ib.plans, d.f.ib.logs, d.f.ib.holds, d.sent]).toEqual([[], [], [], []])
    expect(await isMarked(d)).toBe(false)
    d.at('04:30')
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
  })

  test('on an early close a press from 13:00 on does nothing', async () => {
    const eve = (hhmm: string) => closedDay({ today: () => '2026-12-24', now: () => new Date(nyInstant('2026-12-24', hhmm) * 1000) })
    const after = await eve('13:00')
    expect(await openMarket(after.deps, after.runId)).toBe('not-needed')
    expect([after.f.ib.plans, after.f.ib.logs, after.sent]).toEqual([[], [], []])
    const before = await eve('12:59')
    expect(await openMarket(before.deps, before.runId)).toBe('no-orders')
    expect(before.sent).toHaveLength(1)
  })

  test('a skip message from the cutoff on does not say the app keeps trying; one before it does', async () => {
    for (const hhmm of ['15:00', '15:10']) {
      const late = await closedDay({ premarket: null })
      late.at(hhmm)
      expect(await openMarket(late.deps, late.runId)).toBe('no-orders')
      expect(late.sent[0]).toContain('there is no price of today')
      expect(late.sent[0]).not.toContain('keeps trying')
    }
    const early = await holdingDay({ premarket: null })
    early.at('07:00')
    await runIbMorning(early.deps, { kind: 'retry' })
    expect(early.sent[0]).toContain('The app keeps trying until 15:00 New York.')
  })

  test('the pass of a press is early before 07:00 and retry from 07:00: only the later one holds a run whose last closes are missing', async () => {
    const statusAt = async (hhmm: string) => {
      const s = await ibDaySetup({ crossCheck: async () => CLOSED, now: () => new Date(nyInstant(IB_TODAY, hhmm) * 1000) }, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-01', 100_000n]])
      expect(await openMarket(s.deps, s.runId)).toBe('no-orders')
      return (await s.f.repos.ibRunRepo.get(s.runId))!.status
    }
    expect(await statusAt('06:59')).toBe('active')
    expect(await statusAt('07:00')).toBe('paused')
  })

  test('a second press after the orders went out answers sent and sends nothing, undelivered orders included', async () => {
    for (const down of [false, true]) {
      const d = await closedDay()
      d.chats.down = down
      expect(await openMarket(d.deps, d.runId)).toBe('sent')
      d.chats.down = false
      const before = stored(d)
      expect(await openMarket(d.deps, d.runId)).toBe('sent')
      expect(stored(d)).toEqual(before)
    }
  })

  test('a paused run, a closed run and a cancelled day answer not-needed: no mark, no pass, nothing written or sent', async () => {
    const paused = await closedDay()
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused')
    const closedRun = await closedDay()
    await closedRun.f.repos.ibRunRepo.updateStatus(closedRun.runId, 'closed', IB_TODAY)
    // cancelled after its orders went out, and resumed
    const voided = await fixedDay()
    await setIbStatus(voided.run, 'paused', { repos: voided.f.repos, now: nyNowOf(voided.deps) })
    await resumeIb(voided.f.repos, voided.runId, nyNowOf(voided.deps))
    expect(voided.f.ib.cancels).toHaveLength(1)
    const marked = await closedDay()
    marked.f.ib.cancels.push({ runId: marked.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } })
    for (const d of [paused, closedRun, voided, marked]) {
      const before = stored(d)
      expect(await openMarket(d.deps, d.runId)).toBe('not-needed')
      expect(stored(d)).toEqual(before)
      expect(await isMarked(d)).toBe(false)
    }
  })

  test('no such run answers not-found', async () => {
    const d = await closedDay()
    expect(await openMarket(d.deps, 999)).toBe('not-found')
    expect([d.f.ib.plans, d.sent]).toEqual([[], []])
  })

  test('the outside calendar is not asked, and the closed answer stays as it was', async () => {
    for (const day of [null, IB_TODAY]) {
      let asked = 0
      const d = await holdingDay({ crossCheck: async () => { asked++; return CLOSED } })
      noteClosedAnswer(d.f.repos, day)
      expect(await openMarket(d.deps, d.runId)).toBe('sent')
      expect([asked, closedAnswer(d.f.repos), d.sent.length]).toEqual([0, day, 1])
    }
  })
})

describe('never two sends of one day', () => {
  const once = (d: Day) => {
    expect(d.f.ib.plans.map((p) => p.part).sort()).toEqual(['close', 'limit'])
    expect(logKinds(d).filter((k) => k === 'morning' || k === 'resend')).toEqual(['morning'])
    expect(d.sent.filter((s) => s.includes('Reference price'))).toHaveLength(1)
  }

  test('two presses at once', async () => {
    const d = await closedDay()
    expect(await Promise.all([openMarket(d.deps, d.runId), openMarket(d.deps, d.runId)])).toEqual(['sent', 'sent'])
    once(d)
    expect(d.sent).toHaveLength(1)
  })

  test('a press together with a cron pass on an open answer', async () => {
    const d = await holdingDay({ crossCheck: async () => OPEN })
    const [press] = await Promise.all([openMarket(d.deps, d.runId), runIbMorning(d.deps, { kind: 'early' })])
    expect(press).toBe('sent')
    once(d)
    expect(d.sent).toHaveLength(1)
  })

  test('a press together with a cron pass that serves the marked run on a closed answer', async () => {
    const d = await closedDay()
    await mark(d)
    const [press, cron] = await Promise.all([openMarket(d.deps, d.runId), runIbMorning(d.deps, { kind: 'retry' })])
    expect(press).toBe('sent')
    expect(cron).toMatchObject({ failed: 0 })
    once(d)
    expect(d.sent).toHaveLength(1)
  })
})

describe('the Telegram button', () => {
  const actions = (d: Day, over: Partial<IbActionDeps> = {}) => {
    const { onIbAction } = makeIbActions({
      repos: d.f.repos, allowedChatIds: d.deps.allowedChatIds, send: d.deps.send, lang: 'en', today: d.deps.today, now: d.deps.now,
      openMarket: (runId) => openMarket(d.deps, runId), splitHooks: noHooks, ...over,
    })
    return (runId = d.runId, day = IB_TODAY) => onIbAction('c1', `ib:mo:${runId}:${day}`)
  }
  const head = { name: 'Tq', ticker: 'TQQQ' }

  test('a press sends the orders and then says so', async () => {
    const d = await closedDay()
    await actions(d)()
    expect(d.sent).toHaveLength(2)
    expect(d.sent[0]).toContain('Reference price')
    expect(d.sent[1]).toBe(t('ib-market-open-sent', 'en', head))
    const web = (await Bun.file(new URL('../../web/src/i18n/en.json', import.meta.url)).json()) as Record<string, string>
    expect(d.sent[1]).toBe(`Tq  TQQQ — Today's orders were sent. If no orders message arrived, use "${web['ib.resend']}" on the run page.`)
  })

  test('the sent reply names the run page\'s resend button by its label, in both languages', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const web = (await Bun.file(new URL(`../../web/src/i18n/${lang}.json`, import.meta.url)).json()) as Record<string, string>
      expect(t('ib-market-open-sent', lang, head)).toContain(`"${web['ib.resend']}"`)
    }
  })

  test('a blocked run: the skip message, then the reply', async () => {
    const d = await closedDay({ premarket: null })
    await actions(d)()
    expect(d.sent).toHaveLength(2)
    expect(d.sent[1]).toBe('Tq  TQQQ — No orders could be sent. The message above or the run page says why.')
  })

  test('a button of another day, a paused run and a run that is gone: the no-longer-applies reply alone', async () => {
    const other = await closedDay()
    await actions(other)(other.runId, '2026-12-07')
    const paused = await closedDay()
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused')
    await actions(paused)()
    const gone = await closedDay()
    await actions(gone)(999)
    for (const d of [other, paused, gone]) {
      expect(d.sent).toEqual(['Nothing was sent. This button no longer applies: it is of another day or the market has closed, or the run is paused or closed, or its orders of today were cancelled.'])
      expect(d.f.ib.plans).toEqual([])
      expect(await isMarked(d)).toBe(false)
    }
  })

  test('a press that fails, or with no action wired, says that it did not work', async () => {
    const failing = await closedDay()
    await actions(failing, { openMarket: async () => { throw new Error('db down') } })()
    const unwired = await closedDay()
    await actions(unwired, { openMarket: undefined })()
    for (const d of [failing, unwired]) expect(d.sent).toEqual([t('ib-action-failed', 'en')])
  })
})

describe('the wiring', () => {
  test('a press made before the job\'s deps are ready waits for them', async () => {
    const d = await closedDay()
    const late = lateOpenMarket()
    const press = late.run(d.runId)
    expect(d.f.ib.plans).toEqual([])
    late.ready(d.deps)
    expect(await press).toBe('sent')
  })

  // main() has no seam, so the wiring is pinned on the source
  test('main hands openMarket to the Telegram buttons and to the web route, and readies it with the job\'s deps', async () => {
    const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
    expect(src).toContain('const marketOpen = lateOpenMarket()')
    expect(src).toContain('openMarket: marketOpen.run, splitHooks: splitHooks.hooks })')
    expect(src).toContain('marketOpen.ready(dayDeps)')
    expect(src).toContain('openMarket: marketOpen.run,\n')
  })
})
