import { describe, test, expect } from 'bun:test'
import { crossCheckOncePerDay, type CrossCheck } from '../src/pipeline/cross-check'
import { ibDaySetup, silence } from './ib-day-fixture'
import { runIbMorning } from '../src/pipeline/ib-day'
import { runMorningPipeline } from '../src/pipeline/day'
import { t } from '@st/telegram/i18n'

type Answer = Awaited<ReturnType<CrossCheck>>

function counting(answers: Answer[]) {
  const asked: string[] = []
  const check: CrossCheck = async (date) => {
    asked.push(date)
    return answers[Math.min(asked.length, answers.length) - 1]!
  }
  return { asked, check }
}

describe('crossCheckOncePerDay', () => {
  test('two calls for a date: one request', async () => {
    const { asked, check } = counting([{ agree: true, remoteOpen: true }])
    const once = crossCheckOncePerDay(check)
    expect(await once('2026-12-08')).toEqual({ agree: true, remoteOpen: true })
    expect(await once('2026-12-08')).toEqual({ agree: true, remoteOpen: true })
    expect(asked).toEqual(['2026-12-08'])
  })

  test('an error answer is asked again; a new date asks again and drops the old answer', async () => {
    const { asked, check } = counting([
      { agree: true, error: 'down' },
      { agree: false, remoteOpen: false },
      { agree: true, remoteOpen: true },
      { agree: true, remoteOpen: true },
    ])
    const once = crossCheckOncePerDay(check)
    expect(await once('2026-12-08')).toEqual({ agree: true, error: 'down' })
    expect(await once('2026-12-08')).toEqual({ agree: false, remoteOpen: false })
    expect(await once('2026-12-08')).toEqual({ agree: false, remoteOpen: false })
    expect(asked).toEqual(['2026-12-08', '2026-12-08'])
    expect(await once('2026-12-09')).toEqual({ agree: true, remoteOpen: true })
    expect(await once('2026-12-08')).toEqual({ agree: true, remoteOpen: true })
    expect(asked).toEqual(['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-08'])
  })

  test('two calls in flight at once make one request and both get the same answer; an in-flight error answer is asked again afterwards', async () => {
    const asked: string[] = []
    const gates: ((a: Answer) => void)[] = []
    const once = crossCheckOncePerDay((date) => {
      asked.push(date)
      return new Promise<Answer>((resolve) => { gates.push(resolve) })
    })
    const first = once('2026-12-08')
    const second = once('2026-12-08')
    expect(asked).toEqual(['2026-12-08'])
    gates[0]!({ agree: true, error: 'down' })
    expect(await first).toEqual({ agree: true, error: 'down' })
    expect(await second).toEqual({ agree: true, error: 'down' })
    const third = once('2026-12-08')
    expect(asked).toEqual(['2026-12-08', '2026-12-08'])
    gates[1]!({ agree: false, remoteOpen: false })
    expect(await third).toEqual({ agree: false, remoteOpen: false })
    expect(await once('2026-12-08')).toEqual({ agree: false, remoteOpen: false })
    expect(asked).toHaveLength(2)
  })

  test('a throw passes through and is asked again', async () => {
    let calls = 0
    const once = crossCheckOncePerDay(async () => {
      if (++calls === 1) throw new Error('boom')
      return { agree: true, remoteOpen: true }
    })
    await expect(once('2026-12-08')).rejects.toThrow('boom')
    expect(await once('2026-12-08')).toEqual({ agree: true, remoteOpen: true })
    expect(calls).toBe(2)
  })

  test('error at 04:30, closed at 05:00: the 05:00 pass holds and tells nobody (the 04:30 orders went out); the 07:30 morning answers conflict with no new request', async () => {
    const restore = silence()
    try {
      const { asked, check } = counting([{ agree: true, error: 'down' }, { agree: false, remoteOpen: false }])
      const s = await ibDaySetup({ crossCheck: crossCheckOncePerDay(check) })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(asked).toHaveLength(1)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(asked).toHaveLength(2)
      expect(s.sent.filter((m) => m.startsWith(t('ib-market-closed', 'en', { date: '2026-12-08' })))).toHaveLength(0)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toBe('market-closed')
      expect(s.sent.filter((m) => m.startsWith(t('ib-market-closed', 'en', { date: '2026-12-08' })))).toHaveLength(0)
      expect(await runMorningPipeline(s.deps)).toBe('conflict')
      expect(asked).toHaveLength(2)
      expect(s.sent.filter((m) => m === t('warn-conflict', 'en'))).toHaveLength(1)
    } finally {
      restore()
    }
  })
})
