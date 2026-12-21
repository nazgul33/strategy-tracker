import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { form, png, post } from './http-captures-fixture'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { staticVision } from './wire-capture-fakes'

describe('POST /api/captures pinned to an account run', () => {
  test('a web upload pinned to an account run is 409 account-run', async () => {
    const f = makeFakes()
    const id = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: 'M', poolCents: 1_000_000, costPpm: 30 })
    let visionCalls = 0
    const app = createApp({
      ...makeDeps(f),
      routeCapture: makeCaptureRouting({
        maskScreenshots: false,
        repos: { ...f.repos, runBrokerRepo: { accountRuns: async () => new Map([[id, 'meritz']]) } },
        getVision: staticVision({ baseUrl: 'http://x', model: 'm', apiKey: 'k' }),
        today: () => '2026-11-10',
        fetchImpl: (async () => { visionCalls++; throw new Error('no vision call expected') }) as unknown as typeof fetch,
      }),
    })
    const res = await post(app, await loginAs(app), form([['image', png()], ['runId', String(id)]]))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'account-run' })
    expect(visionCalls).toBe(0)
    expect(f.pending).toEqual([])
  })
})
