/** Shared plumbing for the e2e step modules (scripts/e2e.ts drives them in order), including the `ok` check counter and the smoke's clock. */
import type { ISODate } from '../packages/calendar/src/index'
import type { DailyChanged } from '../apps/server/src/db/repos-bars'
import { nyInstant } from '../apps/server/src/sim/ib-sim-prices'
import type { DailyChangedHook } from '../apps/server/src/wire/ib-after-closes'

/** The smoke's clock: New York wall time `hhmm` on `day`. The app, the jobs and the bot commands are given it, so that no step depends on the hour the smoke runs at. */
export const storyAt = (day: ISODate, hhmm: string): Date => new Date(nyInstant(day, hhmm) * 1000)

/** The smoke's late-bound daily hook: null except while a story sets it; `call` is what `getRepos` is given. */
export const e2eDaily: { hook: DailyChangedHook | null; call: DailyChanged } = { hook: null, call: (t, d) => e2eDaily.hook?.(t, d) }

/** `hook` with a record of what the writers reported to it (`calls`: "TICKER date,date" each), so that a story can show that the hook was called. */
export function spiedHook(hook: DailyChangedHook): { hook: DailyChangedHook; calls: string[] } {
  const calls: string[] = []
  const spied = Object.assign((ticker: string, dates: string[]) => { calls.push(`${ticker} ${dates.join(',')}`); hook(ticker, dates) }, { idle: hook.idle }) as DailyChangedHook
  return { hook: spied, calls }
}

export interface VisionFill { side: string; ticker: string; shares: number; price: string; fee?: string; date?: string; orderType?: string; orderPrice?: string; orderedShares?: number | string; orderTime?: string }

/** The bot's handlers called directly, with the messages they send and the fills the fake vision endpoint answers with. */
export interface E2eBot {
  msgs: { text: string; extra?: Record<string, unknown> }[]
  onPhoto: (chatId: string, image: { base64: string; mime: string }, caption?: string) => void | Promise<void>
  onChoice: (chatId: string, data: string) => Promise<void>
  onStatus: (chatId: string) => Promise<void>
  onOrders: (chatId: string) => Promise<void>
  /** What the fake vision endpoint answers with from now on; without an argument, the default of the script. */
  setFills: (fills?: VisionFill[]) => void
}

export interface E2eCtx {
  ok: (cond: unknown, label: string) => void
  req: (method: string, path: string, body?: unknown, token?: string) => Response | Promise<Response>
  token: string
  /** Sends a photo through the real capture handler, answers its strategy question (default mean reversion), while the fake vision endpoint answers with `fills`. */
  photo: (fills: VisionFill[], image: { base64: string; mime: string }, strategy?: 'mr' | 'vr' | 'ib') => Promise<void>
  /** Posts `form` to POST /api/captures while the fake vision endpoint answers with `fills`. */
  upload: (fills: VisionFill[], form: FormData) => Promise<Response>
  bot: E2eBot
  /** How many times the fake vision endpoint has been asked so far. */
  visionCalls: () => number
}

export const jsonOf = async (r: Response): Promise<any> => r.json()

let checks = 0
/** Throws on a failed check; counts and prints a passed one. */
export function ok(cond: unknown, label: string): void {
  if (!cond) throw new Error(`E2E FAILED: ${label}`)
  checks++
  console.log(`  ok  ${label}`)
}
export const checksPassed = (): number => checks

const faults: string[] = []
/** A check that fails for a reported product fault (`name`): it is printed and counted, the stories go on, and the smoke ends red. */
export function fault(cond: unknown, label: string, name: string): void {
  if (cond) return ok(cond, label)
  faults.push(name)
  console.log(`  FAULT ${label}\n        ${name}`)
}
export const faultsFound = (): readonly string[] => faults
