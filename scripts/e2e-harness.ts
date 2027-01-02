// The fixtures and plumbing of the operator smoke (`scripts/e2e.ts`): its constants, the fake vision endpoint and the HTTP app.
import { getRepos } from '../apps/server/src/db/repos'
import type { InTransaction } from '../apps/server/src/domain/repo-types'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { makeCachedBarReader } from '../apps/server/src/market/bars'
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { storyAt, type VisionFill } from './e2e-ctx'
import { countingUpstream } from './e2e-mr-sim-drafts'
import { noHooks } from '../apps/server/test/no-hooks'
import type { Pool } from './e2e-price-bars-kit'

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

/**
 * The real Hono wiring over the repos with injected fakes; `req` calls it under `/api`, `httpSends` collects what it sent to Telegram.
 * The database stamps a new run with the machine's time, and a split reaches only a run made before its day, so `req` restamps a run it creates
 * with the app's clock (`pool`: the scratch database's).
 */
export function makeHarness(repos: Repos, vision: FakeVision['server'], inTransaction: InTransaction, pool: Pool) {
  const httpSends: { chat: string; text: string }[] = []
  const barSource = countingUpstream()
  const live = makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: `http://127.0.0.1:${vision.port}/v1`, visionModel: 'e2e-vision', visionApiKey: 'e2e-key', digestLang: 'en' } })
  const httpDeps: HttpDeps = {
    repos,
    inTransaction,
    password: PASSWORD,
    sessionSecret: SECRET,
    today: () => TODAY,
    // 07:45 of the app's day (after the morning job, before the close), until a story sets a clock of its own
    now: () => storyAt(httpDeps.today(), '07:45'),
    defaultSettings: { defaultCostPpm: 700 },
    live,
    triggerMorning: async () => 'sent',
    splitHooks: noHooks,
    fetchDailyBars: makeCachedBarReader({ upstream: async (t, from, to) => ({ bars: await barSource.upstream(t, from, to), splits: [] }), repos, today: () => TODAY }),
    allowedChatIds: ['chat-1'],
    send: async (chatId: string, text: string) => { httpSends.push({ chat: chatId, text }) },
    routeCapture: makeCaptureRouting({ maskScreenshots: false, repos, getVision: live.vision, today: () => httpDeps.today() }),
  }
  const app = createApp(httpDeps)
  const req = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (method === 'POST' && /^\/(mr|vr|ib)\/runs$/.test(path) && res.status === 201) {
      const { id } = (await res.clone().json()) as { id: number }
      await pool.query('UPDATE strategy_runs SET created_at = FROM_UNIXTIME(?) WHERE id = ?', [Math.floor(httpDeps.now!().getTime() / 1000), id])
    }
    return res
  }
  return { httpSends, barSource, httpDeps, app, req }
}
export type Harness = ReturnType<typeof makeHarness>
