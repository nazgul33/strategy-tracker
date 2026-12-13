// The fixtures and plumbing of the operator smoke (`scripts/e2e.ts`): its constants, the fake vision endpoint and the HTTP app.
import { getRepos } from '../apps/server/src/db/repos'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { makeCachedBarReader } from '../apps/server/src/market/bars'
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { VisionFill } from './e2e-ctx'
import { countingUpstream } from './e2e-sim-drafts'

export const PASSWORD = 'e2e-password'
export const SECRET = 'e2e-session-secret'
export const TODAY: ISODate = '2026-11-09' // Monday
export const PREV: ISODate = prevTradingDay(TODAY) // previous open = Friday 2026-11-06
export const IMG = { base64: 'ZTJlLWZhZ2UtcG5n', mime: 'image/png' } // 'e2e-fake-png'
export const VISION_FILLS: VisionFill[] = [{ side: 'buy', ticker: 'NVDA', shares: 30, price: '179.50', fee: '0.50' }]

export type Repos = ReturnType<typeof getRepos>

/** The fake vision endpoint on 127.0.0.1: `fake.hits` are the request bodies it got, `fake.fills` what it answers (a capture swaps it). */
export function startFakeVision() {
  const fake = { hits: [] as any[], fills: VISION_FILLS }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      fake.hits.push(await req.json().catch(() => null))
      return Response.json({ choices: [{ message: { content: JSON.stringify({ fills: fake.fills }) } }] })
    },
  })
  console.log(`fake vision on http://127.0.0.1:${server.port}/v1`)
  return { server, fake }
}
export type FakeVision = ReturnType<typeof startFakeVision>

/** The real Hono wiring over the repos with injected fakes; `req` calls it under `/api`, `httpSends` collects what it sent to Telegram. */
export function makeHarness(repos: Repos, vision: FakeVision['server']) {
  const httpSends: { chat: string; text: string }[] = []
  const barSource = countingUpstream()
  const httpDeps: HttpDeps = {
    repos,
    password: PASSWORD,
    sessionSecret: SECRET,
    today: () => TODAY,
    defaultSettings: { visionBaseUrl: `http://127.0.0.1:${vision.port}/v1`, visionModel: 'e2e-vision', digestLang: 'en', defaultCostPpm: 700 },
    live: makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: `http://127.0.0.1:${vision.port}/v1`, visionModel: 'e2e-vision', digestLang: 'en' } }),
    triggerMorning: async () => 'sent',
    fetchDailyBars: makeCachedBarReader({ upstream: async (t, from, to) => ({ bars: await barSource.upstream(t, from, to), splits: [] }), repos, today: () => TODAY }),
    allowedChatIds: ['chat-1'],
    send: async (chatId: string, text: string) => { httpSends.push({ chat: chatId, text }) },
    routeCapture: makeCaptureRouting({ repos, vision: { baseUrl: `http://127.0.0.1:${vision.port}/v1`, baseUrlSource: 'env', model: 'e2e-vision', modelSource: 'env' }, getVisionApiKey: async () => ({ key: 'e2e-key', source: 'env' as const }), today: () => httpDeps.today() }),
  }
  const app = createApp(httpDeps)
  const req = (method: string, path: string, body?: unknown, token?: string) =>
    app.request(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return { httpSends, barSource, httpDeps, app, req }
}
export type Harness = ReturnType<typeof makeHarness>
