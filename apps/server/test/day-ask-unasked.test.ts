import { describe, test, expect, spyOn } from 'bun:test'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import type { DayDeps } from '../src/pipeline/day'
import { runMorningPipeline } from '../src/pipeline/day'
import { makeRepos } from './day-fakes'
import { setup } from './vr-day-fixture'
import { QUESTION_EN, asker } from './wire-capture-question-fixture'

const base = (over: Partial<DayDeps> = {}): DayDeps => ({
  today: () => '2026-11-10',
  fetchLastClose: async () => ({ date: '2026-11-09', close: 100n }),
  crossCheck: async () => ({ agree: true }),
  send: async () => {},
  allowedChatIds: ['c1'],
  repos: makeRepos().repos,
  params: () => DEFAULT_MR_PARAMS,
  digestLang: 'en',
  ...over,
})

describe('the morning pipeline asks the unasked strategy questions', () => {
  test('a failed question send is asked at the end of the morning run with no VR run', async () => {
    const a = await asker({ vr: false, chats: ['777'] })
    a.fail.next = 1
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try { await a.photo(42) } finally { err.mockRestore() }
    expect(a.choices[0]!.askedAt).toBeNull()
    const result = await runMorningPipeline(base({ askUnasked: a.handlers.askUnasked }))
    expect(result).toBe('sent')
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN])
    expect(a.choices[0]!.askedAt).not.toBeNull()
  })

  test('it runs once, after the runs are planned', async () => {
    const calls: string[] = []
    const f = makeRepos()
    await runMorningPipeline(base({ repos: f.repos, send: async () => { calls.push('send') }, askUnasked: async () => { calls.push('ask') } }))
    expect(calls.filter((c) => c === 'ask')).toEqual(['ask'])
    expect(calls.at(-1)).toBe('ask')
  })

  test('a failing ask does not fail the morning', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(base({ askUnasked: async () => { throw new Error('telegram down') } }))).toBe('sent')
    } finally {
      err.mockRestore()
    }
  })

  test('every run asks at its end: a weekend, a closed day and a calendar conflict too', async () => {
    const calls: string[] = []
    const askUnasked = async () => { calls.push('ask') }
    expect(await runMorningPipeline(base({ today: () => '2026-11-07', askUnasked }))).toBe('weekend')
    expect(await runMorningPipeline(base({ today: () => '2026-11-26', askUnasked }))).toBe('closed')
    // the outside calendar is asked only while some run is live
    const live = await setup({ askUnasked, crossCheck: async () => ({ agree: false, remoteOpen: false }) }, { mr: 'TQQQ', vr: null })
    expect(await runMorningPipeline(live.deps)).toBe('conflict')
    expect(calls).toEqual(['ask', 'ask', 'ask'])
  })

  test('a throwing pipeline asks too, after its warning, and still throws the pipeline error', async () => {
    const calls: string[] = []
    const f = makeRepos()
    f.repos.runRepo.list = async () => { throw new Error('db down') }
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(runMorningPipeline(base({ repos: f.repos, send: async () => { calls.push('send') }, askUnasked: async () => { calls.push('ask') } }))).rejects.toThrow('db down')
    } finally {
      err.mockRestore()
    }
    expect(calls.at(-1)).toBe('ask')
  })

  test('a failing ask never replaces the pipeline error', async () => {
    const f = makeRepos()
    f.repos.runRepo.list = async () => { throw new Error('db down') }
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(runMorningPipeline(base({ repos: f.repos, askUnasked: async () => { throw new Error('telegram down') } }))).rejects.toThrow('db down')
    } finally {
      err.mockRestore()
    }
  })
})
