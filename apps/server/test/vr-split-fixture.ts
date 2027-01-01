import { prevTradingDay } from '@st/calendar'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { createApp } from '../src/http/app'
import { todayEt } from '../src/domain/ny-time'
import { answerSplit, findSplitRun, type SplitAnswerInput } from '../src/domain/run-split-answer'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import type { DayDeps } from '../src/pipeline/day'
import { processVrRuns } from '../src/pipeline/vr-day'
import { sendVrToday } from '../src/pipeline/vr-send-today'
import { resumeRun } from '../src/wire/run-resume'
import { openSplitEvents } from '../src/wire/split-events'
import { json, loginAs, makeDeps } from './http-fakes'
import { PREV, TODAY, splitWorld } from './split-open-fixture'
import { cycle1, openCycle } from './vr-day-fixture'

export { PREV, TODAY }

/** A New York wall time of a winter day. */
export const at = (day: string, time: string) => new Date(Date.parse(`${day}T${time}:00Z`) + 5 * 3600_000)
/** The start of a mid-cycle on TODAY, and the start of a cycle whose step is due on TODAY. */
export const MID = '2027-02-01'
export const DUE = '2027-01-27'

/**
 * A TQQQ VR run in mid-cycle with 100 shares and $10,000 of Pool. Its cycle 1 has two open rungs each way: buy 1 @ 75.66 and 1 @ 74.91,
 * sell 33 @ 102.34 and 33 @ 152.75. The clock is 10:45 New York of TODAY and the close the provider answers is 120.10, in the old terms.
 * `shares: 0` sold them all before every split a test uses.
 */
export async function vrSplitFixture(o: { shares?: number; start?: string; time?: string; day?: string } = {}) {
  const w = splitWorld()
  const { f, repos } = w
  const runId = await repos.vrRunRepo.create({
    ticker: 'TQQQ', name: 'Q', costPpm: 0, initialVCents: 890_000, openingCashCents: 2_000_000, openedOn: '2027-01-04',
    g: 10, formula: 'basic', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 0,
  })
  const fill = (side: 'buy' | 'sell', shares: number, filledOn: string, price = 1_000_000n) =>
    repos.vrFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual' })
  await fill('buy', 100, '2027-01-05')
  if (o.shares === 0) await fill('sell', 100, '2027-01-06')
  const start = o.start ?? MID
  const cycle = (over: Parameters<typeof cycle1>[1] = {}) => openCycle(f, cycle1(runId, {
    scheduledStart: start, startDate: start, vCents: 890_000, bandMinCents: 756_600, bandMaxCents: 1_023_400,
    openShares: 100, openPoolCents: 1_000_000, buyBudgetCents: 15_100, buyLot: 1, sellLot: 33, ...over,
  }))
  await cycle()

  const clock = { at: at(o.day ?? TODAY, o.time ?? '10:45') }
  const moveTo = (day: string, time = '07:30') => { clock.at = at(day, time) }
  const sent: string[] = []
  const market: { close: bigint | null } = { close: 1_201_000n }
  const deps: DayDeps = {
    today: () => todayEt(clock.at), now: () => clock.at,
    fetchLastClose: async () => {
      if (market.close === null) throw new Error('provider down')
      return { date: prevTradingDay(todayEt(clock.at)), close: market.close }
    },
    crossCheck: async () => ({ agree: true }), send: async (_c, text) => { sent.push(text) }, allowedChatIds: ['42'],
    repos, params: () => DEFAULT_MR_PARAMS, digestLang: 'en', persistClose: async () => {},
  }

  const run = () => f.vr.runs.find((r) => r.id === runId)!
  const events = () => repos.splitEventRepo.listForRun(runId)
  const event = async () => (await events()).at(-1)!
  /** Finds what stops the run, writing its event and pausing it; no message. */
  const pause = () => openSplitEvents(pauseDepsOf(deps), 'TQQQ', async () => {})
  const answer = async (input: Omit<SplitAnswerInput, 'effectiveOn' | 'sharesBefore'> & { sharesBefore?: number; effectiveOn?: string }) => {
    const ref = (await findSplitRun(repos, runId))!
    return answerSplit(repos, ref, { effectiveOn: TODAY, sharesBefore: 100, ...input }, deps.today(), Math.floor(clock.at.getTime() / 1000))
  }
  const confirm = () => answer({ kind: 'confirmed' })
  /** Figures of a 2 for 1, as he enters them for a split that has no ratio. */
  const edited = (sharesAfter = 200, sharesBefore = 100) =>
    answer({ kind: 'edited', sharesAfter, sharesBefore, cashInLieuCents: 0, numerator: 2, denominator: 1 })
  const noSplit = (sharesBefore = 100) => answer({ kind: 'none', sharesBefore })
  const send = () => sendVrToday(deps, runId)
  const morning = () => processVrRuns(deps, deps.today())
  const resume = () => resumeRun({ ...pauseDepsOf(deps), splitHooks: { look: async () => {}, sendToday: (id) => sendVrToday(deps, id) } }, runId)

  /** `POST /api/vr/runs/:id/fills` at the clock's day. */
  const bookFill = async (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => {
    const app = createApp({ ...makeDeps(f), today: deps.today, now: deps.now })
    const auth = await loginAs(app)
    const res = await app.request(`/api/vr/runs/${runId}/fills`, {
      method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify({ side, shares, price, fee: '0.00', filledOn }),
    })
    return { status: res.status, body: await res.json() as { error?: string } }
  }

  return { w, f, repos, runId, deps, clock, moveTo, sent, market, fill, cycle, run, events, event, pause, answer, confirm, edited, noSplit, send, morning, resume, bookFill }
}
export type VrSplitFixture = Awaited<ReturnType<typeof vrSplitFixture>>

/** The trading day after TODAY. */
export const NEXT = '2027-02-11'
/** The cycle messages that went out. */
export const ladders = (x: VrSplitFixture) => x.sent.filter((s) => s.includes('VR cycle'))
/** Whether the run's newest event keeps a ladder back. */
export const waits = async (x: VrSplitFixture) => (await x.event()).ordersWait
/** A screenshot fill of one share that waits in Pending. */
export const waiting = (x: VrSplitFixture, filledOn: string) => x.repos.vrPendingRepo.insertMany([{
  runId: x.runId, captureId: 1, side: 'buy', shares: 1, price: 756_600n, fee: null, filledOn, dateRead: true, dupPrice: null, orderPrice: null,
}])

/** Stopped by the recorded 2 for 1 and answered with its figures. */
export async function answered(o: Parameters<typeof vrSplitFixture>[0] = {}) {
  const x = await vrSplitFixture(o)
  x.market.close = 604_000n
  x.w.recorded()
  await x.pause()
  await x.confirm()
  return x
}
