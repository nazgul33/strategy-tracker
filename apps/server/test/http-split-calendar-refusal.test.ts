import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { SPLIT_CALENDAR_REFUSAL, type RefusalState } from '../src/domain/split-calendar-refusal'
import type { RefusalAnswer } from '../src/pipeline/split-calendar-refusal'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

const TOKEN = 'abcdef012345'

const state = (over: Partial<RefusalState> = {}): RefusalState => ({
  token: TOKEN, since: '2026-11-09T09:15:00.000Z', keys: ['AAA|2026-11-20'], listed: 12, missing: 1, askedAt: '2026-11-09T09:15:01.000Z', answer: null, answeredAt: null, ...over,
})

async function setup(o: { answer?: RefusalAnswer | null; stored?: RefusalState } = {}) {
  const f = makeFakes()
  f.settings.barTickers = 'TQQQ'
  if (o.stored !== undefined) f.settings[SPLIT_CALENDAR_REFUSAL] = JSON.stringify(o.stored)
  const calls: [string, string][] = []
  const answer = o.answer === undefined ? { result: 'kept' as const } : o.answer
  const app = createApp({
    ...makeDeps(f),
    ...(answer === null ? {} : { answerRefusal: async (token: string, kind: 'accept' | 'keep'): Promise<RefusalAnswer> => { calls.push([token, kind]); return answer } }),
  })
  const headers = await loginAs(app)
  const get = async () => ((await (await app.request('/api/split-calendar', { headers })).json()) as { refusal: unknown }).refusal
  const post = (body: unknown) =>
    app.request('/api/split-calendar/refusal', { method: 'POST', headers: { ...json, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  return { f, app, headers, calls, get, post }
}

describe('GET /api/split-calendar refusal', () => {
  test('the board carries refusal with five examples, the tracked first', async () => {
    const keys = ['AAA|2026-11-20', 'BBB|2026-11-21', 'CCC|2026-11-22', 'DDD|2026-11-23', 'EEE|2026-11-24', 'FFF|2026-11-25', 'TQQQ|2026-12-01']
    const t = await setup({ stored: state({ keys, listed: 20, missing: 7, answer: 'keep', answeredAt: '2026-11-09T10:00:00.000Z' }) })
    expect(await t.get()).toEqual({
      token: TOKEN, since: '2026-11-09T09:15:00.000Z', listed: 20, missing: 7, answer: 'keep', answeredAt: '2026-11-09T10:00:00.000Z',
      examples: [
        { ticker: 'TQQQ', effectiveOn: '2026-12-01' }, { ticker: 'AAA', effectiveOn: '2026-11-20' }, { ticker: 'BBB', effectiveOn: '2026-11-21' },
        { ticker: 'CCC', effectiveOn: '2026-11-22' }, { ticker: 'DDD', effectiveOn: '2026-11-23' },
      ],
    })
  })

  test('null without a state', async () => {
    const t = await setup()
    expect(await t.get()).toBeNull()
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = ''
    expect(await t.get()).toBeNull()
  })
})

describe('POST /api/split-calendar/refusal', () => {
  test('accept and keep answer 200 with their result', async () => {
    for (const result of ['accepted', 'accepted-later', 'kept'] as const) {
      const t = await setup({ answer: result === 'accepted' ? { result, missing: 3 } : { result } })
      const res = await t.post({ action: result === 'kept' ? 'keep' : 'accept', token: TOKEN })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ result })
      expect(t.calls).toEqual([[TOKEN, result === 'kept' ? 'keep' : 'accept']])
    }
  })

  test('a stale token is 409 stale', async () => {
    const t = await setup({ answer: { result: 'stale', none: false } })
    const res = await t.post({ action: 'accept', token: TOKEN })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'stale' })
  })

  test('a bad body is 400', async () => {
    const t = await setup()
    for (const body of [{ action: 'delete', token: TOKEN }, { action: 'keep' }, { token: TOKEN }, { action: 'keep', token: 'ABCDEF012345' }, { action: 'keep', token: 'abc' }, { action: 'keep', token: 1 }, [], 'not json', 'null']) {
      const res = await t.post(body)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-body' })
    }
    expect(t.calls).toEqual([])
  })

  test('without answerRefusal it is 503 off', async () => {
    const t = await setup({ answer: null })
    const res = await t.post({ action: 'keep', token: TOKEN })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'off' })
  })

  test('behind the sign-in', async () => {
    const t = await setup()
    expect((await t.app.request('/api/split-calendar/refusal', { method: 'POST', headers: json, body: JSON.stringify({ action: 'keep', token: TOKEN }) })).status).toBe(401)
    expect(t.calls).toEqual([])
  })
})
