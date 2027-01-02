import { dropOldTermsPrice } from '../src/domain/reference-price'
import { createApp } from '../src/http/app'
import { sendIbToday } from '../src/wire/ib-send-today'
import type { SplitHooks } from '../src/wire/run-resume'
import { json, loginAs, makeDeps } from './http-fakes'
import { IB_TODAY, addIbRun, ibFill, IB_PREV } from './ib-day-fixture'
import { HALVED, pausingSetup } from './ib-split-pass-fixture'

/** How a day's new list begins, and how one with the same orders as the list before does. */
export const NEW_LIST = 'New orders for today'
export const SAME_LIST = 'Nothing changed.'
export const NOT_SENT = 'The new list for today was not sent.'

/**
 * `pausingSetup` with the web app over it, and the day as the second list needs it: sent at 04:31 on the price 100_000n. Once a split is
 * "recorded after that", the price source answers in its terms and the stored price is dropped, as a record does.
 */
export async function secondSetup(o: Parameters<typeof pausingSetup>[0] = {}) {
  const s = await pausingSetup(o)
  const splitHooks: SplitHooks = { look: async () => {}, sendToday: (id) => sendIbToday(s.pauseDeps(), id) }
  const app = createApp({
    ...makeDeps(s.f), today: s.deps.today, now: s.deps.now, send: (chat, text, extra) => s.deps.send(chat, text, extra),
    allowedChatIds: s.deps.allowedChatIds, fetchPriceOfToday: s.deps.fetchPriceOfToday, splitHooks,
  })
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }

  /** Rewrites the day's stored price by hand: for a story that starts from such a row (a jump, a split taken back, an amended ratio). */
  const priced = (price: bigint) => { for (const ref of s.f.ib.refs) if (ref.tradeDate === IB_TODAY) ref.price = price }
  const recorded = async () => {
    await s.split()
    s.price.value = HALVED
    await dropOldTermsPrice(s.f.repos, 'TQQQ', IB_TODAY)
  }
  const amended = async (numerator: number, price: bigint) => {
    await s.f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator, denominator: 1 }], [], '2026-12-04')
    s.price.value = price
    priced(price)
  }
  /** Sent at 04:31, voided at 10:45 by the split recorded meanwhile; the clock then reads 11:00. */
  const voided = async () => { await s.pass('04:31'); await recorded(); await s.slot('10:45'); s.at('11:00') }

  const at = (hhmm: string) => Date.parse(`${IB_TODAY}T${hhmm}:00-05:00`) / 1000
  const newLists = () => s.sent.filter((text) => text.includes(NEW_LIST) || text.startsWith(SAME_LIST))
  const full = (runId: number = s.runId) => s.f.repos.ibDayPlanRepo.full(runId, IB_TODAY)
  const voidedParts = (runId: number = s.runId) => s.f.repos.ibDayPlanRepo.voidedParts(runId, IB_TODAY)
  /** A second run on the ticker, holding what the first one holds. */
  const sibling = async () => {
    const id = await addIbRun(s.f, 'TQQQ', 'T2')
    await ibFill(s.f, id, 'buy', 10, 100_000n, IB_PREV)
    return id
  }
  return { ...s, req, priced, recorded, amended, voided, atEpoch: at, newLists, full, voidedParts, sibling }
}
export type SecondSetup = Awaited<ReturnType<typeof secondSetup>>
