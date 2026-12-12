import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { createApp } from '../src/http/app'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { form, png, post } from './http-captures-fixture'
import { loginAs, makeDeps, makeFakes } from './http-fakes'

describe('POST /api/captures with the real routing and both strategies', () => {
  const TQ = (extra: Record<string, unknown> = {}) => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15', date: '2026-11-10', ...extra })
  const visionOf = (fills: Array<Record<string, unknown>>) =>
    (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills }) } }] }) })) as unknown as typeof fetch

  async function shared() {
    const f = makeFakes()
    await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: 'M', poolCents: 1_000_000, costPpm: 30 })
    const vrId = await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'V', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
    const app = createApp({
      ...makeDeps(f),
      routeCapture: makeCaptureRouting({
        repos: f.repos,
        vision: { baseUrl: 'http://x', baseUrlSource: 'env', model: 'm', modelSource: 'env' },
        getVisionApiKey: async () => ({ key: 'k', source: 'env' }),
        today: () => '2026-11-10',
        fetchImpl: visionOf([TQ(), TQ({ shares: 5 })]),
      }),
    })
    const ibId = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 2_000_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-11-01' })
    return { f, app, vrId, ibId }
  }

  test('a scoped upload for a shared ticker reaches only that strategy, with no fills in the answer', async () => {
    const { f, app } = await shared()
    const res = await post(app, await loginAs(app), form([['image', png()], ['strategy', 'mr']]))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text).events.map((e: { type: string }) => e.type)).toEqual(['outcome'])
    expect(text).not.toContain('"fills"')
    expect(f.choices).toEqual([])
    expect(f.vr.pending).toEqual([])
    expect(f.ib.pending).toEqual([])
  })

  test('a pinned VR upload answers with a vr-outcome', async () => {
    const { app, vrId } = await shared()
    const res = await post(app, await loginAs(app), form([['image', png()], ['runId', String(vrId)]]))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ events: [{ type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0 } }] })
  })

  const IB_OUTCOME = { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 2, 'not-checked': 0 } }

  test('a scoped ib upload answers with an ib-outcome for the IB run only', async () => {
    const { app, f, ibId } = await shared()
    const res = await post(app, await loginAs(app), form([['image', png()], ['strategy', 'ib']]))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ events: [{ type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: IB_OUTCOME }] })
    expect(f.vr.pending).toEqual([])
    expect(f.pending).toEqual([])
    expect(f.choices).toEqual([])
    expect(f.ib.pending.map((p) => p.runId)).toEqual([ibId, ibId])
  })

  test('a pinned IB upload answers with an ib-outcome', async () => {
    const { app, ibId } = await shared()
    const res = await post(app, await loginAs(app), form([['image', png()], ['runId', String(ibId)]]))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ events: [{ type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: IB_OUTCOME }] })
  })

  test('an unknown pinned id is still 404 no-run', async () => {
    const { app } = await shared()
    const res = await post(app, await loginAs(app), form([['image', png()], ['runId', '9']]))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no-run' })
  })
})
