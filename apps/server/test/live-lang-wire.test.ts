import { describe, expect, test } from 'bun:test'
import { t, type Lang } from '@st/telegram/i18n'
import { createApp } from '../src/http/app'
import { runReminder, type DayDeps } from '../src/pipeline/day'
import { startJobs } from '../src/pipeline/wire'
import { makeIbActions } from '../src/wire/ib-actions'
import { makeIbSplitMerge } from '../src/wire/ib-split-merge'
import { makeSplitCalendarActions } from '../src/wire/split-calendar-actions'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { renderReminder } from '@st/telegram/digest'
import { renderIbCycleEnds } from '@st/telegram/ib'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { makeRepos } from './day-fakes'
import { seedIbFill } from './ib-http-fixture'
import { addRun, TUE_AM } from './ib-owner-split-fixture'
import { OWNER_ON, paired, SPLIT as MERGE_SPLIT } from './ib-split-merge-fixture'
import { fillsSetup } from './ib-actions-fixture'
import { A_TICKER } from './ib-assumed-fixture'
import { ctxOf } from './recorded-ctx'
import { DAY, mrWorld } from './run-split-answer-fixture'
import { setup as noticeSetup, SPLIT } from './split-notice-fixture'
import { setup as dayJobSetup } from './vr-day-fixture'
import { noHooks } from './no-hooks'

// Each one switches a getter from en to ko between two actions and rebuilds nothing.
const live = (): { get(): Lang; set(l: Lang): void } => {
  let cur: Lang = 'en'
  return { get: () => cur, set: (l) => void (cur = l) }
}

describe('the Telegram actions read the language on every call', () => {
  test('makeIbActions', async () => {
    const lang = live()
    const f = makeFakes()
    const sent: string[] = []
    const actions = makeIbActions({ repos: f.repos, allowedChatIds: ['c1'], lang: lang.get, today: () => '2026-12-08', send: async (_c, text) => { sent.push(text) }, splitHooks: noHooks })
    await actions.onIbAction('c1', 'ib:s:x:y')
    lang.set('ko')
    await actions.onIbAction('c1', 'ib:s:x:y')
    expect(sent).toEqual([t('ib-action-failed', 'en'), t('ib-action-failed', 'ko')])
  })

  test('makeSplitHoldActions', async () => {
    const lang = live()
    const w = await mrWorld()
    const sent: string[] = []
    const actions = makeSplitHoldActions({
      repos: w.f.repos, allowedChatIds: ['c1'], lang: lang.get, today: () => '2026-12-08', send: async (_c, text) => { sent.push(text) }, splitHooks: noHooks,
    })
    const old = `sp:c:${w.runId}:${DAY}`
    await actions.onSplitHold('c1', old)
    lang.set('ko')
    await actions.onSplitHold('c1', old)
    const refused = (code: 'en' | 'ko') => t('split-pause-refused', code, { ticker: 'SOXL', day: DAY })
    expect(sent).toEqual([refused('en'), refused('ko')])
  })

  test('makeSplitCalendarActions', async () => {
    const lang = live()
    const sent: string[] = []
    const actions = makeSplitCalendarActions({ answer: async () => ({ result: 'kept' as const }), send: async (_c, text) => { sent.push(text) }, lang: lang.get })
    await actions.onSplitCalendarAnswer('42', 'sc:k:abcdef012345')
    lang.set('ko')
    await actions.onSplitCalendarAnswer('42', 'sc:k:abcdef012345')
    expect(sent).toEqual([t('calendar-refusal-kept', 'en'), t('calendar-refusal-kept', 'ko')])
  })

  test('makeSplitNotice', async () => {
    const lang = live()
    const s = noticeSetup({ lang: lang.get })
    await s.notice(SPLIT, ctxOf(false))
    lang.set('ko')
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]![1]).not.toMatch(/[\uAC00-\uD7A3]/)
    expect(s.sent[1]![1]).toMatch(/[\uAC00-\uD7A3]/)
  })

  test('makeIbSplitMerge', async () => {
    const lang = live()
    // A run that booked a fill between the two days: nothing merges, so the step asks, and asks again on the second call.
    const { s } = await paired()
    const other = await addRun(s, 10, 'other')
    await seedIbFill(s, other, 'buy', 1, 900_000n, OWNER_ON)
    const sent: string[] = []
    const step = makeIbSplitMerge({ repos: s.f.repos, allowedChatIds: ['c1'], send: async (_c, text) => { sent.push(text) }, lang: lang.get, today: () => '2026-12-08', now: () => new Date(TUE_AM) })
    await step(MERGE_SPLIT, ctxOf(false))
    lang.set('ko')
    await step(MERGE_SPLIT, ctxOf(false))
    expect(sent).toHaveLength(2)
    expect(sent[0]).not.toMatch(/[\uAC00-\uD7A3]/)
    expect(sent[1]).toMatch(/[\uAC00-\uD7A3]/)
  })

  test('a press that ends the cycle: the warning and its buttons follow the language', async () => {
    const lang = live()
    const s = await fillsSetup({ lang: lang.get })
    await s.fill('buy', 20, 500_000n, '2026-12-02')
    await s.fill('sell', 10, 600_000n, '2026-12-03', 'quarter')
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [])
    const press = `ib:s:${s.runId}:2026-12-04`
    await s.pressData(press)
    lang.set('ko')
    await s.pressData(press)
    const head = { name: 'Tq', ticker: 'TQQQ', seq: 1, endsOn: '2026-12-04', book: [] }
    const labels = (m: { extra?: Record<string, unknown> }) =>
      (m.extra!.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.flat().map((b) => b.text)
    expect(s.messages.map((m) => m.text)).toEqual([renderIbCycleEnds(head, 'en'), renderIbCycleEnds(head, 'ko')])
    expect(labels(s.messages[0]!)).toEqual([t('ib-cycle-end-confirm', 'en'), t('ib-cycle-end-cancel', 'en')])
    expect(labels(s.messages[1]!)).toEqual([t('ib-cycle-end-confirm', 'ko'), t('ib-cycle-end-cancel', 'ko')])
  })
})

describe('the jobs and the routes read the language on every use', () => {
  test('a DayDeps job (runReminder)', async () => {
    const lang = live()
    const f = makeRepos()
    const sends: string[] = []
    const deps: DayDeps = {
      today: () => '2026-11-06', fetchLastClose: async () => ({ date: '2026-11-05', close: 3402300n }), crossCheck: async () => ({ agree: true }),
      send: async (_c, text) => { sends.push(text) }, allowedChatIds: ['c1'], repos: f.repos, params: () => DEFAULT_MR_PARAMS, digestLang: lang.get,
    }
    await runReminder(deps)
    lang.set('ko')
    await runReminder(deps)
    expect(sends).toEqual([renderReminder('en'), renderReminder('ko')])
  })

  test('the close notice of an HTTP route', async () => {
    const lang = live()
    const f = makeFakes()
    const deps = makeDeps(f)
    deps.live = { ...deps.live, lang: lang.get }
    const app = createApp(deps)
    const auth = await loginAs(app)
    const close = async (ticker: string): Promise<void> => {
      const id = await createRun(app, auth, { name: ticker, ticker, costPpm: 0, poolCents: 1_000_000 })
      await f.repos.orderRepo.insertMany([{ runId: id, tradeDate: '2026-11-10', kind: 'sell_loc', bucketIdx: 0, limitPrice: 110000n, shares: 10, status: 'open' }])
      await app.request(`/api/mr/runs/${id}`, { method: 'PATCH', headers: { ...json, ...auth }, body: JSON.stringify({ status: 'closed' }) })
    }
    await close('AAPL')
    lang.set('ko')
    await close('MSFT')
    const [a, b] = f.sent.map((m) => m.text)
    expect(a).toBe(t('run-closed-orders-cancelled', 'en', { id: f.runs[0]!.id, ticker: 'AAPL', count: 1 }))
    expect(b).toBe(t('run-closed-orders-cancelled', 'ko', { id: f.runs[1]!.id, ticker: 'MSFT', count: 1 }))
  })

  test('a cron job refreshes the settings at its start, before it runs', async () => {
    const { deps } = await dayJobSetup({ today: () => '2026-11-26' }, { vr: null })
    const calls: string[] = []
    const jobs = startJobs(deps, (m) => calls.push(`log:${m}`), async () => { calls.push('refresh') })
    try {
      await jobs.find((j) => j.getPattern() === '5 16 * * 1-5')!.trigger()
      expect(calls[0]).toBe('refresh')
      expect(calls.filter((c) => c === 'refresh')).toHaveLength(1)
      expect(calls.some((c) => c.startsWith('log:reminder'))).toBe(true)
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('a refresh that throws is logged and the job still runs', async () => {
    const { deps } = await dayJobSetup({ today: () => '2026-11-26' }, { vr: null })
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m), async () => { throw new Error('refresh-down') })
    try {
      await jobs.find((j) => j.getPattern() === '5 16 * * 1-5')!.trigger()
      expect(logs.some((l) => l.startsWith('settings refresh error'))).toBe(true)
      expect(logs.some((l) => l.startsWith('reminder'))).toBe(true)
    } finally {
      for (const j of jobs) j.stop()
    }
  })
})
