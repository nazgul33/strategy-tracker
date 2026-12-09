import { describe, test, expect } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { emptyState } from '@st/core'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { t } from '@st/telegram/i18n'
import { runDecemberNudge, runMorningPipeline, type DayDeps } from '../src/pipeline/day'
import { makeFakes } from './http-fakes'

async function setup(over: Partial<DayDeps> = {}) {
  const f = makeFakes()
  const st = emptyState(10)
  st.cashCents = 1000000
  await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TSLA', name: 'T', poolCents: 1000000, costPpm: 30, initialRunState: st })
  const sent: string[] = []
  const deps: DayDeps = {
    today: () => '2026-11-06',
    fetchLastClose: async () => ({ date: '2026-11-05', close: 3402300n }),
    crossCheck: async () => ({ agree: true }),
    send: async (_chatId, text) => { sent.push(text) },
    allowedChatIds: ['c1'],
    repos: f.repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
    ...over,
  }
  return { f, deps, sent }
}

describe('the December nudge names the missing year', () => {
  test('Dec 1 2027 sends nothing and answers covered 2028', async () => {
    const { deps, sent, f } = await setup({ today: () => '2027-12-01' })
    expect(await runDecemberNudge(deps)).toEqual({ failed: 0, covered: '2028' })
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
  })

  test('Dec 1 2028 names 2029', async () => {
    const { deps, sent } = await setup({ today: () => '2028-12-01' })
    expect(await runDecemberNudge(deps)).toEqual({ failed: 0, covered: null })
    expect(sent).toEqual([t('december-nudge-missing', 'en', { year: '2029' })])
    expect(sent[0]).toContain('no 2029')
    expect(t('december-nudge-missing', 'ko', { year: '2029' })).toContain('(2029)')
  })
})

describe('a year the table lacks is warned about each trading morning', () => {
  test('a 2029 weekday morning sends calendar-uncovered and still plans; a 2028 morning sends none', async () => {
    const date = '2029-01-02'
    const prev = prevTradingDay(date)
    const uncovered = await setup({ today: () => date, fetchLastClose: async () => ({ date: prev, close: 3402300n }) })
    expect(await runMorningPipeline(uncovered.deps)).toBe('sent')
    expect(uncovered.sent).toHaveLength(2)
    expect(uncovered.sent[0]).toBe(t('calendar-uncovered', 'en', { year: '2029' }))
    expect(uncovered.sent[1]!.split('\n')[0]).toBe('T  TSLA')
    expect(uncovered.f.orders.length > 0).toBe(true)

    const covered = await setup({ today: () => '2028-11-06', fetchLastClose: async () => ({ date: prevTradingDay('2028-11-06'), close: 3402300n }) })
    expect(await runMorningPipeline(covered.deps)).toBe('sent')
    expect(covered.sent).toHaveLength(1)
    expect(covered.sent.some((m) => m === t('calendar-uncovered', 'en', { year: '2028' }))).toBe(false)
  })

  test('a 2029 weekend sends no warning', async () => {
    const { deps, sent } = await setup({ today: () => '2029-01-06' })
    expect(await runMorningPipeline(deps)).toBe('weekend')
    expect(sent).toEqual([])
  })
})
