import { readFileSync } from 'node:fs'
import type { AccountSecrets, PlatformDeps, StoredToken } from '../src/types'

/**
 * A recorded Meritz answer. `match` is a URL path (`/oauth2/token`) or a predicate; `text` replaces the JSON of `body`;
 * `throws` makes the fetch reject. A request takes the first unused route that matches; once every matching route has
 * answered, the last matching one answers again. A request no route matches throws, so a test never goes unnoticed.
 */
export interface MeritzRoute { match: string | ((url: URL, init: RequestInit) => boolean); status?: number; body: unknown; text?: string; throws?: Error }
export interface MeritzCall { url: URL; method: string; headers: Headers; body: string | null; signal: AbortSignal | null }

export const T0 = Date.UTC(2026, 11, 21, 9, 0)

export const ACCOUNT: AccountSecrets = {
  accountNumber: '12345678',
  credentials: { appKey: 'APPKEY-1234567890', appSecret: 'SECRET-abcdefghijk', macAddress: '00-11-22-33-44-55' },
}

/** A recorded answer from `packages/brokers/test/fixtures/meritz/<name>.json`. */
export function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`./fixtures/meritz/${name}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
}

export function meritzFetch(routes: MeritzRoute[]): { fetch: typeof fetch; calls: MeritzCall[] } {
  const calls: MeritzCall[] = []
  const used = new Set<MeritzRoute>()
  const fn = async (input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input))
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : null,
      signal: init.signal ?? null,
    })
    const matching = routes.filter((r) => (typeof r.match === 'string' ? url.pathname === r.match : r.match(url, init)))
    const route = matching.find((r) => !used.has(r)) ?? matching[matching.length - 1]
    if (!route) throw new Error(`meritzFetch: no route for ${init.method ?? 'GET'} ${url.pathname}`)
    used.add(route)
    if (route.throws) throw route.throws
    return new Response(route.text ?? JSON.stringify(route.body), { status: route.status ?? 200 })
  }
  return { fetch: fn as unknown as typeof fetch, calls }
}

export function fakeDeps(over: Partial<PlatformDeps> = {}): PlatformDeps & { lines: string[]; sleeps: number[]; stored: { token: StoredToken | null }; clock: { at: number } } {
  const lines: string[] = []
  const sleeps: number[] = []
  const stored: { token: StoredToken | null } = { token: null }
  const clock = { at: T0 }
  return {
    fetch: (() => { throw new Error('fakeDeps: no fetch given') }) as unknown as typeof fetch,
    now: () => clock.at,
    sleep: async (ms) => { sleeps.push(ms); clock.at += ms },
    tokenStore: {
      get: async () => stored.token,
      put: async (t) => { stored.token = t },
      clear: async () => { stored.token = null },
    },
    log: (line) => { lines.push(line) },
    ...over,
    lines, sleeps, stored, clock,
  }
}
