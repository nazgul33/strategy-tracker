import { prevTradingDay, type ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { IB_ENGINE_VERSION, defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { todayEt } from '../src/domain/ny-time'
import { pauseRunOf, type PauseStrategy } from '../src/domain/split-open'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { createApp } from '../src/http/app'
import { makeSplitRecorder } from '../src/market/splits'
import { runMorningPipeline, type DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import type { IbPassKind } from '../src/domain/ib/session-close'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { openSplitEvents } from '../src/wire/split-events'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { afterRecord, splitHooksOf } from '../src/wire/split-hooks'
import { json, loginAs, makeDeps } from './http-fakes'
import { PREV, TODAY, splitWorld } from './split-open-fixture'

export { PREV, TODAY, TOMORROW } from './split-open-fixture'

/** 120.10, the close before the split, and 60.40, a price in the terms of a 2 for 1. */
export const CLOSE = 1_201_000n
export const HALVED = 604_000n
export const SPLIT: SplitEvent = { date: TODAY, numerator: 2, denominator: 1 }

export interface Sent { text: string; buttons: string[] }

type Keyboard = { inline_keyboard: { callback_data: string }[][] }

/**
 * `splitWorld` behind the wiring the server has: the real split recorder with `afterRecord`, the morning job and IB's passes, the hooks, the
 * Telegram button handler and the HTTP app, on one clock (`at`) and one list of sent texts. The provider answers `provider`: the close of the
 * trading day before, the price of today (null: none), and the splits it lists; `refreshFails` makes the refresh of a record fail.
 */
export function allWorld(at = '04:30', day: ISODate = TODAY) {
  const w = splitWorld()
  const instant = (hm: string, on: ISODate = day) => new Date(nyInstant(on, hm) * 1000)
  const clock = { at: instant(at) }
  const setClock = (hm: string, on: ISODate = day) => { clock.at = instant(hm, on) }
  const sent: Sent[] = []
  const send = async (_chat: string, text: string, extra?: Record<string, unknown>) => {
    const keyboard = (extra as { reply_markup?: Keyboard } | undefined)?.reply_markup
    sent.push({ text, buttons: (keyboard?.inline_keyboard ?? []).flat().map((b) => b.callback_data) })
  }
  const provider = { close: CLOSE, price: null as bigint | null, listed: [] as SplitEvent[], refreshFails: false }
  const deps: DayDeps = {
    today: () => todayEt(clock.at), now: () => clock.at,
    fetchLastClose: async () => ({ date: prevTradingDay(todayEt(clock.at)), close: provider.close, splits: provider.listed }),
    persistClose: async (ticker, tradeDate, close) => { await w.repos.priceHistoryRepo.upsertClose({ ticker, tradeDate, close }) },
    fetchPriceOfToday: async () => (provider.price === null ? null : { price: provider.price, at: Math.floor(clock.at.getTime() / 1000) - 60, session: 'pre' }),
    crossCheck: async () => ({ agree: true, remoteOpen: true }),
    send, allowedChatIds: ['c1'], repos: w.repos, params: () => DEFAULT_MR_PARAMS, digestLang: 'en',
    recordSplits: makeSplitRecorder({
      fetchBars: async () => {
        if (provider.refreshFails) throw new Error('refresh down')
        return { bars: [], splits: provider.listed }
      },
      repos: w.repos, today: () => todayEt(clock.at), now: () => clock.at, cycleStarts: async () => [],
      onRecorded: afterRecord(() => deps),
    }),
  }
  const hooks = splitHooksOf(deps)
  const actions = makeSplitHoldActions({ repos: w.repos, allowedChatIds: ['c1'], send, lang: 'en', today: deps.today, now: deps.now, splitHooks: hooks })
  const app = createApp({
    ...makeDeps(w.f), today: deps.today, now: deps.now, allowedChatIds: ['c1'], send, fetchPriceOfToday: deps.fetchPriceOfToday, splitHooks: hooks,
    triggerMorning: async () => JSON.stringify(await runMorningPipeline(deps)),
  })
  let auth: Record<string, string> | null = null
  const req = async (method: string, path: string, body?: unknown) => {
    auth ??= await loginAs(app)
    const res = await app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }

  /** IB: 30 shares bought at the close of the day before; VR: 30 shares and a cycle whose next step is due on 2027-02-15; MR: one held bucket of 30. */
  async function run(kind: PauseStrategy, ticker = 'TQQQ', ibName = `ib-${ticker}`) {
    if (kind === 'mr') return w.run('mr', 30, ticker)
    if (kind === 'vr') {
      const r = await w.run('vr', 30, ticker)
      await w.repos.vrCycleRepo.open({
        runId: r.id, seq: 1, scheduledStart: '2027-02-01', startDate: '2027-02-01', vCents: 200_000, bandMinCents: 198_000, bandMaxCents: 210_000,
        openShares: 30, openPoolCents: 100_000, buyBudgetCents: 33_000, buyLot: 5, sellLot: 15, prevClose: null, evalCents: null, poolBeforeCents: null,
        ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 99,
      }, null)
      return r
    }
    const id = await w.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 1_000_000), ticker, name: ibName, costPpm: 0, startDate: PREV })
    await w.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 30, price: CLOSE, fee: 0, filledOn: PREV, source: 'manual', orderKind: null, orderPrice: null })
    return (await pauseRunOf(w.repos, id))!
  }
  const three = async () => [await run('mr'), await run('vr'), await run('ib')] as const
  /** The close of the day before as the jobs would have stored it. */
  const stored = () => w.close(PREV, CLOSE)
  /** IB's two parts of today with their morning row, as sent. */
  async function ibSent(runId: number) {
    const base = { stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION }
    const fixedAt = Math.floor(clock.at.getTime() / 1000)
    const buy = [{ side: 'buy', type: 'loc', kind: 'half', price: '612000', shares: 14, remarks: [] }]
    const part = { ...base, runId, tradeDate: deps.today(), cycleSeq: 1, price: null, fixedAt }
    await w.repos.ibDayPlanRepo.fix(
      [{ ...part, part: 'limit', ordersJson: '[]' }, { ...part, part: 'close', ordersJson: JSON.stringify(buy) }],
      { ...base, runId, tradeDate: deps.today(), kind: 'morning', ordersJson: JSON.stringify(buy), delivery: 'telegram' },
    )
  }

  const morning = async (hm = '07:30', on: ISODate = day) => { setClock(hm, on); return runMorningPipeline(deps) }
  const ib = async (hm: string, kind: IbPassKind = 'early', on: ISODate = day) => { setClock(hm, on); return runIbMorning(deps, { kind }) }
  /** The IB passes of the day up to 07:00, as the cron table runs them. */
  const early = async () => {
    for (const hm of ['04:30', '05:00', '06:00']) await ib(hm)
    await ib('07:00', 'retry')
  }
  /** From 07:30 to the last pass of 15:00. */
  const rest = async () => {
    await morning()
    await ib('07:30', 'retry')
    for (let h = 8; h <= 14; h++) { await ib(`${h}:00`.padStart(5, '0'), 'retry'); await ib(`${h}:30`.padStart(5, '0'), 'retry') }
    await ib('15:00', 'final')
  }

  const status = async (id: number) => (await pauseRunOf(w.repos, id))!.status
  const events = (id: number) => w.repos.splitEventRepo.listForRun(id)
  /** The messages and lines of the run, oldest first. */
  const about = (id: number) => sent.filter((s) => s.text.includes(`Run ${id} "`))
  /** Presses a button of a message, as the bot hands it on. */
  const press = (data: string) => actions.onSplitHold('c1', data)
  const look = () => openSplitEvents(pauseDepsOf(deps))

  return { w, deps, clock, setClock, sent, provider, hooks, actions, app, req, run, three, stored, ibSent, morning, ib, early, rest, status, events, about, press, look }
}
export type AllWorld = ReturnType<typeof allWorld>
