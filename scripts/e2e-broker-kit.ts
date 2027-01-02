/** Plumbing of the broker story (`scripts/e2e-broker.ts`): its own wiring over the fake platform, its app, its clock, and the loopback check of the runtime's WebSocket. */
import { makeRegistry, mpopPlatform } from '../packages/brokers/src/index'
import { fakePlatform, makeFakeBroker } from '../packages/brokers/src/fake/fake'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeBrokerWiring, runtimeWebSocket } from '../apps/server/src/wire/broker/wiring'
import { ok } from './e2e-ctx'
import type { Repos } from './e2e-harness'

/** The story's session day D (Friday, EST: Korea = New York + 14 h) and its 16:20 New York sweep instant. */
export const DAY = '2026-12-18'
export const SWEEP = Date.parse('2026-12-18T21:20:00Z')
export const CHAT = 'chat-1'
export const SYMBOLS = {
  SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' },
  TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' },
}
export const ACCOUNT = {
  nickname: 'Main US', platform: 'meritz', accountNumber: '1234567801',
  credentials: { appKey: 'E2EAPPKEY-1234567890', appSecret: 'E2EAPPSECRET-abcdefghij', macAddress: '00-11-22-33-44-55' },
}

export interface Sent { chatId: string; text: string; extra?: Record<string, unknown> }

/** The wiring and the app of the story: no WebSocket (so the live state is `off`), a throwing `fetch`, and a clock the story moves with `at`. */
export function makeBrokerStory(repos: Repos, http: HttpDeps) {
  let clock = SWEEP
  const sent: Sent[] = []
  const fake = makeFakeBroker({ symbols: SYMBOLS })
  const w = makeBrokerWiring({
    repos,
    env: { brokerSecretKey: crypto.getRandomValues(new Uint8Array(32)), telegram: { token: 'e2e-bot-token', allowedChatIds: [CHAT] } },
    send: async (chatId, text, extra) => { sent.push({ chatId, text, ...(extra ? { extra } : {}) }) },
    lang: () => 'en',
    registry: makeRegistry([fakePlatform(fake), mpopPlatform]),
    fetch: (async () => { throw new Error('no network in the e2e') }) as unknown as typeof fetch,
    now: () => clock, sleep: async () => {}, log: () => {},
  })
  const app = createApp({ ...http, today: () => DAY, now: () => new Date(clock), brokerAccounts: w.accounts, runBroker: w.runCreate, brokerPanel: w.panel })
  return { w, fake, sent, app, at: (ms: number) => { clock = ms } }
}
export type BrokerStory = ReturnType<typeof makeBrokerStory>

/** A request under /api with the smoke's login token; an upload form goes as it is. */
export const requestOf = (app: ReturnType<typeof createApp>, token: string) => (method: string, path: string, body?: unknown): Response | Promise<Response> =>
  app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  })

/** The runtime's WebSocket (what the notice stream is given in production) against an in-process echo server on 127.0.0.1: open, send, echo, close. */
export async function checkRuntimeWebSocket(): Promise<void> {
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response('no', { status: 400 })),
    websocket: { message: (ws, m) => { ws.send(`echo ${String(m)}`) } },
  })
  try {
    const Ctor = runtimeWebSocket()
    const ws = new Ctor(`ws://127.0.0.1:${server.port}/`)
    const seen: string[] = []
    await new Promise<void>((resolve) => {
      ws.onopen = () => { seen.push(`open ${ws.readyState}`); ws.send('hi') }
      ws.onmessage = (ev) => { seen.push(String(ev.data)); ws.close() }
      ws.onclose = (ev) => { seen.push(`close ${typeof ev.code}`); resolve() }
      ws.onerror = () => { seen.push('error'); resolve() }
    })
    ok(JSON.stringify(seen) === JSON.stringify(['open 1', 'echo hi', 'close number']), `the runtime WebSocket opens, sends, gets its echo and closes on a loopback server: ${JSON.stringify(seen)}`)
  } finally {
    await server.stop(true)
  }
}
