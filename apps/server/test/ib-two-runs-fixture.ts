import type { ISODate } from '@st/core'
import { t } from '@st/telegram/i18n'
import { createApp } from '../src/http/app'
import type { CollectOutcome } from '../src/market/price-bars'
import type { IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { IB_PREV, IB_TODAY, addIbRun, ibFill } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'
import { json, loginAs, makeDeps } from './http-fakes'

export const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
export const JUMP = 50_500n // $5.05 against the last close of $10.00: a 2-for-1 split band
export const STORED: Record<string, CollectOutcome> = { TQQQ: 'stored' }
export const replaced = (message: string): boolean => message.includes(t('ib-orders-replace', 'en'))

type Setup = Awaited<ReturnType<typeof premarketSetup>>
export interface TwoRuns { s: Setup; b: number }

/** `shares`: who holds 10 shares bought at the last close, so that a split on the morning changes its books. */
export interface Holding { shares?: 'a' | 'both' }
const hold = async (s: Setup, b: number, { shares }: Holding) => {
  if (shares !== undefined) await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  if (shares === 'both') await ibFill(s.f, b, 'buy', 10, 100_000n, IB_PREV)
}

/** Two runs on TQQQ: A sent provisional orders at 04:30, B created at 04:45 and so still open. */
export async function servedAndOpen(o: Holding = {}): Promise<TwoRuns> {
  const s = await premarketSetup()
  if (o.shares !== undefined) await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  await s.pass('04:30')
  s.at('04:45')
  const b = await addIbRun(s.f, 'TQQQ', 'T2')
  if (o.shares === 'both') await ibFill(s.f, b, 'buy', 10, 100_000n, IB_PREV)
  return { s, b }
}

/**
 * Two runs on TQQQ at 04:30 with no price: the calendar lists a split dated Friday, which blocks B (begun before it) and not A (begun
 * after it), so A sent provisional orders and B was skipped. `dismiss` takes the entry away through the web route at `hhmm`.
 */
export async function servedAndSkipped(o: Holding = {}) {
  const s = await premarketSetup()
  const b = await addIbRun(s.f, 'TQQQ', 'T2', '2026-12-01')
  await hold(s, b, o)
  const [entry] = s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-04' as ISODate }])
  await s.pass('04:30')
  const sender: IbWaitingSendDeps = {
    repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: s.deps.now,
    fetchPreMarketPrice: s.deps.fetchPreMarketPrice,
  }
  const dismiss = async (hhmm: string) => {
    s.at(hhmm)
    const app = createApp({ ...makeDeps(s.f), today: () => IB_TODAY, now: s.deps.now, send: s.deps.send, allowedChatIds: ['c1'], fetchPreMarketPrice: s.deps.fetchPreMarketPrice })
    const headers = await loginAs(app)
    return app.request(`/api/split-calendar/${entry!.id}/decision`, { method: 'POST', headers: { ...json, ...headers }, body: '{"action":"dismiss"}' })
  }
  return { s, b, sender, dismiss, entryId: entry!.id }
}
