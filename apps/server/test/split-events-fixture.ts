import { afterEach, beforeEach, spyOn } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import type { IbCancelLogged } from '../src/domain/ib/cancel-day'
import { todayEt } from '../src/domain/ny-time'
import type { SplitEventRow } from '../src/domain/run-split-types'
import type { SplitPauseDeps, TellSplit, TellWhat } from '../src/domain/split-pause-types'
import type { SplitPauseRun } from '../src/domain/split-open'
import { openSplitEvents } from '../src/wire/split-events'
import { KINDS, TODAY, splitWorld } from './split-open-fixture'

export { KINDS, PREV, PREV2, TODAY, TOMORROW } from './split-open-fixture'

/** 10:45 New York of TODAY. */
export const NOW = '2027-02-10T15:45:00Z'

export interface Told {
  runId: number; what: TellWhat; event: SplitEventRow; cancelled: IbCancelLogged | null; ratioWas: { numerator: number; denominator: number } | null
}

const ORDER = { side: 'buy', type: 'loc', kind: 'half', price: '612000', shares: 14, remarks: [] }

/**
 * TQQQ runs in `splitWorld`: `mr` and `vr` with that many shares, `ib` on its own. `tell` records what it is handed and does what the message
 * owes its caller: it ends a cancel's send turn, and marks the event told, and for MR and VR asked, unless `failing` says that the send or the
 * question fails (counted down).
 */
export async function splitEventsFixture(o: { mr?: number; vr?: number; ib?: boolean } = { mr: 30, vr: 30, ib: true }) {
  const w = splitWorld()
  const runs: { mr?: SplitPauseRun; vr?: SplitPauseRun; ib?: SplitPauseRun } = {}
  if (o.mr !== undefined) runs.mr = await w.run('mr', o.mr)
  if (o.vr !== undefined) runs.vr = await w.run('vr', o.vr)
  if (o.ib) runs.ib = await w.run('ib')
  const clock = { at: new Date(NOW) }
  const deps: SplitPauseDeps = {
    repos: w.repos, allowedChatIds: ['42'], lang: 'en', today: () => todayEt(clock.at), now: () => clock.at, send: async () => {},
  }
  const told: Told[] = []
  const failing = { send: 0, ask: 0 }
  const tell: TellSplit = async (_deps, run, event, what, cancelled, ratioWas) => {
    told.push({ runId: run.id, what, event: structuredClone(event), cancelled, ratioWas: ratioWas ?? null })
    cancelled?.turn?.done()
    if (failing.send > 0) { failing.send -= 1; return }
    const at = Math.floor(clock.at.getTime() / 1000)
    await w.repos.splitEventRepo.setTold(run.id, event.effectiveOn, at)
    if (run.strategy === 'ib' || event.closedAt !== null || event.found === 'removed') return
    if (failing.ask > 0) { failing.ask -= 1; return }
    await w.repos.splitEventRepo.setAsked(run.id, event.effectiveOn, at)
  }
  const pass = (ticker?: string) => openSplitEvents(deps, ticker, tell)

  const events = (runId: number) => w.repos.splitEventRepo.listForRun(runId)
  const runRow = async (id: number) => (await w.repos.runRepo.get(id)) ?? (await w.repos.vrRunRepo.get(id)) ?? (await w.repos.ibRunRepo.get(id))
  const status = async (...list: SplitPauseRun[]) => Promise.all(list.map(async (r) => (await runRow(r.id))!.status))
  const cause = async (r: SplitPauseRun) => (await runRow(r.id))!.pauseCause
  const holds = async (id: number) => (await w.repos.ibHoldRepo.listForRun(id)).filter((h) => h.reason !== 'no-data')
  const mark = async (id: number, day: string = TODAY) => (await w.repos.ibDayCancelRepo.get(id, day))?.by ?? null

  /** The morning's two open rows of an MR run. */
  const mrRows = (runId: number, tradeDate: string = TODAY) => w.repos.orderRepo.insertMany((['buy_loc', 'sell_loc'] as const).map((kind, bucketIdx) => (
    { runId, tradeDate, kind, bucketIdx, limitPrice: 612_000n, shares: 14, status: 'open' as const }
  )))
  const mrOrders = async (runId: number) => (await w.repos.orderRepo.listForRun(runId)).map((x) => [x.status, x.cancelReason])

  /** Both parts of an IB day with their morning row, as sent. */
  const fixIb = async (runId: number, tradeDate: string = TODAY) => {
    const at = Math.floor(clock.at.getTime() / 1000)
    const row = { stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION }
    const part = { ...row, runId, tradeDate, cycleSeq: 1, price: null, fixedAt: at }
    await w.repos.ibDayPlanRepo.fix(
      [{ ...part, part: 'limit', ordersJson: '[]' }, { ...part, part: 'close', ordersJson: JSON.stringify([ORDER]) }],
      { ...row, runId, tradeDate, kind: 'morning', ordersJson: JSON.stringify([ORDER]), delivery: 'telegram' },
    )
  }

  /** As a Resume does it: the event closed, the run active, IB's holds ended. */
  const resume = (runId: number, day: string = TODAY) => w.repos.splitEventRepo.close(runId, day, {
    closedBy: 'resumed', at: Math.floor(clock.at.getTime() / 1000), activate: true, ...(runId === runs.ib?.id ? { ibHoldEndsOn: todayEt(clock.at) } : {}),
  })

  return { w, deps, runs, clock, told, failing, tell, pass, events, status, cause, holds, mark, mrRows, mrOrders, fixIb, resume }
}
export type SplitEventsFixture = Awaited<ReturnType<typeof splitEventsFixture>>

/** The fixture with the one run of that strategy. */
export async function oneRun(kind: (typeof KINDS)[number], shares = 30) {
  const x = await splitEventsFixture(kind === 'ib' ? { ib: true } : { [kind]: shares })
  return { x, run: x.runs[kind]! }
}

/** Mutes what a failing pass and IB's writes log, for every test of the calling file. */
export function quietConsole(): void {
  let quiet: { mockRestore(): void }[] = []
  beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})] })
  afterEach(() => { for (const s of quiet) s.mockRestore() })
}

type Calls<K extends string> = Record<K, (...a: never[]) => Promise<unknown>>

/**
 * After the next `write` of `repo`, the first call among `then` throws, once; by default the next `setTold` or `listForRun` of the split events.
 */
export function failAfter<K extends string>(x: SplitEventsFixture, repo: Calls<K>, write: K, then?: [Calls<string>, string][]): void {
  const events = x.w.repos.splitEventRepo as unknown as Calls<string>
  const real = repo[write]
  repo[write] = (async (...a: never[]) => {
    const written = await real(...a)
    repo[write] = real
    const armed = (then ?? [[events, 'setTold'], [events, 'listForRun']]).map(([of, name]) => ({ of, name, call: of[name]! }))
    const restore = () => { for (const { of, name, call } of armed) of[name] = call }
    for (const { of, name } of armed) of[name] = async () => { restore(); throw new Error('db down') }
    return written
  }) as typeof real
}

/** An MR or IB run left active with the told event of TODAY: both splits stopped it, and he resumed from the older one. */
export async function activeWithTold(kind: (typeof KINDS)[number]) {
  const { x, run } = await oneRun(kind)
  x.w.recorded()
  await x.pass()
  x.w.recorded('2027-01-20', 3, 1)
  await x.pass()
  await x.resume(run.id, '2027-01-20')
  x.told.length = 0
  return { x, run }
}
