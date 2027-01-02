import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { renderIbBooksChanged, renderIbUnsentFinal } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { runMorningPipeline, type DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendIbOrders } from '../src/wire/ib-orders'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence, seedRef } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { fixSent } from './ib-plan-fixture'

type Answer = Awaited<ReturnType<DayDeps['crossCheck']>>
const CLOSED: Answer = { agree: false, remoteOpen: false }
const PLAIN = t('ib-market-closed', 'en', { date: IB_TODAY })
const PRESS = t('ib-market-closed-press', 'en')
/** The message with a button under it, and with none (`PLAIN`). */
const MESSAGE = `${PLAIN} ${PRESS}`
const ZERO = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

/** The ib-day fixture's active run; `check` answers (or throws) and counts its requests. */
async function setup(answer: Answer | 'throw', over: Partial<DayDeps> = {}, o: { runs?: 0 | 1 } = {}) {
  const asked: string[] = []
  const s = await ibDaySetup({
    crossCheck: async (date) => {
      asked.push(date)
      if (answer === 'throw') throw new Error('site down')
      return answer
    },
    ...over,
  }, o)
  return { ...s, asked }
}

const addMrRun = async (f: Awaited<ReturnType<typeof setup>>['f']) => {
  const st = emptyState(10)
  st.cashCents = 1000000
  await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TSLA', name: 'M', poolCents: 1000000, costPpm: 30, initialRunState: st })
}

describe('the 04:30 IB job and the outside calendar', () => {
  test('{ agree: false, remoteOpen: false }: market-closed, no row, no provider request, one ib-market-closed message whole with the date', async () => {
    const restore = silence()
    try {
      const s = await setup(CLOSED)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(s.f.ib.logs).toEqual([])
      expect(s.f.ib.holds).toEqual([])
      expect(s.fetched).toEqual([])
      expect(s.preCalls).toEqual([])
      expect(s.sent).toEqual([MESSAGE])
      expect(MESSAGE).toContain(`today (${IB_TODAY})`)
      expect(MESSAGE).toContain(`add ${IB_TODAY} to the app's calendar`)
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.notifications[0]).toMatchObject({ runId: null, text: MESSAGE })
      expect(s.asked).toEqual([IB_TODAY])
    } finally {
      restore()
    }
  })

  test('the press sentence points to "The market is open", and neither closed text to a button or to "Resend to Telegram", in both languages', () => {
    expect(PRESS).toBe('If the market is open, press "The market is open" for each run below, or on its page.')
    for (const lang of ['en', 'ko'] as const) {
      // the one thing the sentence quotes is the button's own name
      const name = t('ib-btn-market-open', lang, { name: '' }).replace(/:\s*$/, '')
      expect(t('ib-market-closed-press', lang).match(/"[^"]*"/g)).toEqual([`"${name}"`])
      for (const key of ['ib-market-closed', 'ib-market-closed-some'] as const) {
        expect(t(key, lang, { date: IB_TODAY }).match(/"[^"]*"/g)).toBeNull()
      }
    }
  })

  test('a second pass that day sends nothing more and writes nothing', async () => {
    const restore = silence()
    try {
      const s = await setup(CLOSED)
      await runIbMorning(s.deps, { kind: 'early' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(s.sent).toEqual([MESSAGE])
      expect(s.f.ib.logs).toEqual([])
      expect(s.f.notifications).toHaveLength(1)
      expect(s.fetched).toEqual([])
    } finally {
      restore()
    }
  })

  test('{ agree: true, error } and { agree: true, remoteOpen: true }: the pass runs as today', async () => {
    const restore = silence()
    try {
      for (const answer of [{ agree: true, error: 'status 500' }, { agree: true, remoteOpen: true }] as Answer[]) {
        const s = await setup(answer)
        expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
        expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
        expect(s.sent.some((m) => m.startsWith(PLAIN))).toBe(false)
      }
    } finally {
      restore()
    }
  })

  test('a throwing crossCheck: the pass runs', async () => {
    const restore = silence()
    try {
      const s = await setup('throw')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
      expect(s.asked).toEqual([IB_TODAY])
    } finally {
      restore()
    }
  })

  test('no run of any strategy: neither the 04:30 pass nor the 07:30 morning asks the cross-check', async () => {
    const restore = silence()
    try {
      const s = await setup(CLOSED, {}, { runs: 0 })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(ZERO)
      expect(await runMorningPipeline(s.deps)).toBe('sent')
      expect(s.asked).toEqual([])
      expect(s.sent).toEqual([])
      const late = await setup(CLOSED, {}, { runs: 0 })
      expect(await runIbMorning(late.deps, { kind: 'retry' })).toBe('idle')
      expect(late.asked).toEqual([])
    } finally {
      restore()
    }
  })

  test('only an MR run: the 04:30 IB pass asks the check once, sends no ib-market-closed, and the 07:30 morning reuses the answer (one request; warn-conflict when closed)', async () => {
    const restore = silence()
    try {
      const { crossCheckOncePerDay } = await import('../src/pipeline/cross-check')
      const asked: string[] = []
      const s = await ibDaySetup({ crossCheck: crossCheckOncePerDay(async (d) => { asked.push(d); return CLOSED }) }, { runs: 0 })
      await addMrRun(s.f)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(asked).toEqual([IB_TODAY])
      expect(s.sent).toEqual([])
      expect(s.f.notifications).toEqual([])
      expect(await runMorningPipeline(s.deps)).toBe('conflict')
      expect(asked).toEqual([IB_TODAY])
      expect(s.sent).toEqual([t('warn-conflict', 'en')])
    } finally {
      restore()
    }
  })

  test('a final pass with an unserved run on a closed-market morning sends no ib-unsent-final, only ib-market-closed', async () => {
    const restore = silence()
    try {
      const UNSENT = renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')
      const heldThenFinal = async (finalAnswer: Answer) => {
        let answer: Answer = { agree: true, remoteOpen: true }
        const s = await ibDaySetup({ crossCheck: async () => answer, now: () => new Date(`${IB_TODAY}T15:00:00-05:00`) }, { close: 'throw' })
        await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
        expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, skipped: 1 })
        expect(s.f.ib.holds).toHaveLength(1)
        const before = s.sent.length
        answer = finalAnswer
        const result = await runIbMorning(s.deps, { kind: 'final' })
        return { result, after: s.sent.slice(before) }
      }
      const open = await heldThenFinal({ agree: true, remoteOpen: true })
      expect(open.after).toContain(UNSENT)
      const closed = await heldThenFinal(CLOSED)
      expect(closed.result).toBe('market-closed')
      expect(closed.after).toEqual([MESSAGE])
    } finally {
      restore()
    }
  })

  test('a closed answer at 05:00 after the 04:30 orders went out: market-closed, no message, nothing new written', async () => {
    const restore = silence()
    try {
      let answer: Answer = { agree: true, error: 'down' }
      const s = await ibDaySetup({ crossCheck: async () => answer })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
      const logs = s.f.ib.logs.length
      const sent = s.sent.length
      const notes = s.f.notifications.length
      answer = CLOSED
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(s.sent).toHaveLength(sent)
      expect(s.sent.some((m) => m.startsWith(PLAIN))).toBe(false)
      expect(s.f.notifications).toHaveLength(notes)
      expect(s.f.ib.logs).toHaveLength(logs)
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('Review Focus 2: a closed answer after one run was served and another was not: the some-runs text, once, from an early and from a retry pass', async () => {
    const restore = silence()
    try {
      for (const kind of ['early', 'retry'] as const) {
        let answer: Answer = { agree: true, error: 'down' }
        const s = await ibDaySetup({ crossCheck: async () => answer })
        expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
        await addIbRun(s.f, 'SOXL', 'So')
        answer = CLOSED
        const before = s.sent.length
        expect(await runIbMorning(s.deps, { kind })).toBe('market-closed')
        const some = `${t('ib-market-closed-some', 'en', { date: IB_TODAY })} ${PRESS}`
        expect(s.sent.slice(before)).toEqual([some])
        expect(await runIbMorning(s.deps, { kind })).toBe('market-closed')
        expect(s.sent.slice(before)).toEqual([some])
      }
    } finally {
      restore()
    }
    const ko = t('ib-market-closed-some', 'ko', { date: IB_TODAY })
    expect(ko).toContain(IB_TODAY)
    expect(ko).not.toContain('{')
  })

  test('a paused run or one skipped no-funds is "served" but sent nothing: another unserved run gets the plain text, not the some-runs one', async () => {
    const restore = silence()
    try {
      for (const how of ['paused', 'no-funds'] as const) {
        let answer: Answer = { agree: true, error: 'down' }
        const s = await ibDaySetup({ crossCheck: async () => answer })
        if (how === 'paused') {
          await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
          expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, paused: 1 })
        } else {
          s.f.ib.cycles[0]!.startDate = '2026-12-02'
          await ibFill(s.f, s.runId, 'buy', 1, 19_999_900n, '2026-12-03')
          await ibFill(s.f, s.runId, 'sell', 1, 1n, '2026-12-03')
          expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, skipped: 1 })
        }
        expect(s.f.ib.logs.some((l) => l.kind === 'morning' || l.kind === 'resend')).toBe(false)
        await addIbRun(s.f, 'SOXL', 'So')
        answer = CLOSED
        const before = s.sent.length
        expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('market-closed')
        expect(s.sent.slice(before)).toEqual([MESSAGE])
      }
    } finally {
      restore()
    }
  })

  test('only a paused IB run counts as a run: the check is asked', async () => {
    const restore = silence()
    try {
      const s = await setup(CLOSED)
      await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(s.asked).toEqual([IB_TODAY])
      expect(s.sent).toEqual([PLAIN])
      expect(s.f.ib.logs).toEqual([])
    } finally {
      restore()
    }
  })

  test('a run whose day was fixed and sent then counts as served', async () => {
    const restore = silence()
    try {
      const s = await setup(CLOSED, { now: () => new Date(Date.parse(`${IB_TODAY}T10:00:00Z`)) })
      await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      await seedRef(s.f, IB_TODAY, 100_000n)
      const logged = await fixSent(s.f.repos, s.runId, IB_TODAY, '05:00')
      const notify = { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.f.repos.notificationRepo }
      await sendIbOrders(notify, s.f.repos.ibDayLogRepo, s.runId, logged, logged.plan, 'en')
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('market-closed')
    } finally {
      restore()
    }
  })

  test('every run served and the outside calendar says closed: the changed books are still told, and nothing else is said', async () => {
    const restore = silence()
    try {
      let answer: Answer = { agree: true, error: 'down' }
      const s = await ibDaySetup({ crossCheck: async () => answer })
      await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
      await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
      answer = CLOSED
      const asked = s.fetched.length
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('market-closed')
      expect(s.sent.slice(1)).toEqual([renderIbBooksChanged({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, ended: false }, 'en').join('\n')])
      expect(s.fetched).toHaveLength(asked)
    } finally {
      restore()
    }
  })
})
