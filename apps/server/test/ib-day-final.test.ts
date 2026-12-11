import { describe, expect, spyOn, test } from 'bun:test'
import { renderIbUnsentFinal } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { logIbPlan } from '../src/domain/ib/resend'
import { runIbMorning } from '../src/pipeline/ib-day'
import { unsentAtFinal } from '../src/pipeline/ib-day-skip'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, seedCloses, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { nyNow } from './ny-now-fixture'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const at = (hhmm: string) => () => new Date(`${IB_TODAY}T${hhmm}:00-05:00`)
const UNSENT = (name: string, ticker: string) => renderIbUnsentFinal({ name, ticker, date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')

/** Runs a pass at each of the given `[kind, time]` moments. */
async function passes(s: Awaited<ReturnType<typeof waiting>>, moments: readonly (readonly ['early' | 'retry' | 'final', string])[]) {
  const results = []
  for (const [kind, time] of moments) {
    s.deps.now = at(time)
    results.push(await runIbMorning(s.deps, { kind }))
  }
  return results
}

describe('the final pass tells of a day never sent', () => {
  test('the final pass sends ib-unsent-final once to a held run, not to a sent run and not to an unsettled one', async () => {
    const restore = silence()
    try {
      const s = await waiting({}, { now: at('04:30') }) // Tq on TQQQ: the calendar lists a split nothing has answered
      await addIbRun(s.f, 'SOXL', 'Sx') // sent at 04:30
      const unsettled = await addIbRun(s.f, 'UPRO', 'Up', '2026-12-02') // its sell fills at today's close assumed: waits to be settled
      await ibFill(s.f, unsettled, 'buy', 10, 1_000_000n, '2026-12-02')
      await assumedKit(s.f, unsettled, 'UPRO').sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
      await seedCloses(s.f, 'UPRO', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])

      expect(await passes(s, [['early', '04:30']])).toEqual([{ ...none, sent: 1, skipped: 2 }])
      expect(s.f.ib.holds.map((h) => h.runId)).toEqual([s.runId]) // only the split-expected run is held
      const before = s.sent.length
      expect(before).toBe(3)

      expect(await passes(s, [['final', '15:00']])).toEqual([{ ...none, waiting: 2 }])
      expect(s.sent.slice(before)).toEqual([UNSENT('Tq', 'TQQQ')])
      expect(s.f.notifications.at(-1)).toMatchObject({ runId: s.runId, text: UNSENT('Tq', 'TQQQ') })
      expect(s.sent.filter((x) => x === UNSENT('Sx', 'SOXL') || x === UNSENT('Up', 'UPRO'))).toEqual([])
    } finally {
      restore()
    }
  })

  test('a run sent by Resend at 14:55 gets no final message', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 1_010_000n }, { now: at('04:30') })
      expect(await passes(s, [['early', '04:30']])).toEqual([{ ...none, skipped: 1 }])
      expect(s.f.ib.holds).toHaveLength(1)
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      const run = (await s.f.repos.ibRunRepo.get(s.runId))!
      const logged = await logIbPlan(run, 'en', { repos: s.f.repos, now: nyNow(IB_TODAY, '14:55') })
      expect(logged).not.toBe('blocked')
      expect(s.f.ib.holds).toEqual([])
      const before = s.sent.length
      expect(await passes(s, [['final', '15:00']])).toEqual(['idle'])
      expect(s.sent).toHaveLength(before)
      expect(s.sent.some((x) => x === UNSENT('Tq', 'TQQQ'))).toBe(false)
    } finally {
      restore()
    }
  })

  test('unsentAtFinal never throws: a failing hold read sends nothing', async () => {
    const restore = silence()
    try {
      const s = await waiting({}, { now: at('04:30') })
      await passes(s, [['early', '04:30']])
      const runs = await s.f.repos.ibRunRepo.list()
      s.f.repos.ibHoldRepo.listForRun = async () => { throw new Error('holds down') }
      const before = s.sent.length
      await unsentAtFinal(s.deps, runs, IB_TODAY)
      expect(s.sent).toHaveLength(before)
    } finally {
      restore()
    }
  })
})

describe('one error message a day', () => {
  test('ib-warn-run-error goes once per run and day over three passes; each failure is logged', async () => {
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const s = await waiting({}, { now: at('04:30') })
      const list = s.f.repos.ibFillRepo.listForRun.bind(s.f.repos.ibFillRepo)
      s.f.repos.ibFillRepo.listForRun = async (id: number) => { if (id === s.runId) throw new Error('db down'); return list(id) }
      const results = await passes(s, [['early', '04:30'], ['retry', '07:00'], ['final', '15:00']])
      expect(results).toEqual([{ ...none, failed: 1 }, { ...none, failed: 1 }, { ...none, failed: 1 }])
      expect(s.sent).toEqual([t('ib-warn-run-error', 'en', { id: s.runId, ticker: 'TQQQ' })])
      expect(s.f.notifications).toHaveLength(1)
      expect(spy.mock.calls.filter((c) => c[0] === 'ib morning run failed:')).toHaveLength(3)
    } finally {
      spy.mockRestore()
      log.mockRestore()
    }
  })

  test('ib-warn-list-error goes once a day', async () => {
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const s = await waiting({}, { now: at('04:30') })
      s.f.repos.ibRunRepo.list = async () => { throw new Error('list down') }
      const results = await passes(s, [['early', '04:30'], ['retry', '07:00'], ['final', '15:00']])
      expect(results).toEqual([{ ...none, failed: 1 }, { ...none, failed: 1 }, { ...none, failed: 1 }])
      expect(s.sent).toEqual([t('ib-warn-list-error', 'en')])
      expect(spy.mock.calls.filter((c) => c[0] === 'ib morning run list failed:')).toHaveLength(3)
    } finally {
      spy.mockRestore()
      log.mockRestore()
    }
  })
})
