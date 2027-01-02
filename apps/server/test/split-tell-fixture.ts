import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { todayEt } from '../src/domain/ny-time'
import type { SplitEventRow, SplitEventWrite } from '../src/domain/run-split-types'
import type { SplitPauseDeps, TellWhat } from '../src/domain/split-pause-types'
import { pauseRunOf, type PauseStrategy } from '../src/domain/split-open'
import { tellSplitEvent } from '../src/wire/split-tell'
import { PREV, PRICED_AT, TODAY, splitWorld, type SplitWorld } from './split-open-fixture'

export { PREV, PREV2, TODAY, TOMORROW } from './split-open-fixture'

/** 10:45 New York of TODAY. */
export const NOW = '2027-02-10T15:45:00Z'
export const epoch = (at: string): number => Math.floor(Date.parse(at) / 1000)

export interface Sent { text: string; extra?: { reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } } }
export const buttons = (s: Sent): string[] => (s.extra?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data)
export const labels = (s: Sent): string[] => (s.extra?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.text)

export const JUMP = { before: 1_201_000n, beforeOn: PREV, after: 604_000n, afterOn: TODAY, afterAt: PRICED_AT, ratioNum: 2, ratioDen: 1 }
export const JUMP_TEXT = (id: number, name: string) => 'A price check compared TQQQ 120.10 (close of 2027-02-09) with 60.40 (2027-02-10, 04:31). '
  + `That fits a split of 2 for 1. It can also be a real fall. Look at your share count at the broker. Run ${id} "${name}" is paused.`

const row = (side: 'buy' | 'sell', type: string, kind: string, price: string, shares: number) => ({ side, type, kind, price, shares, remarks: [] })
export const IB_BUY = row('buy', 'loc', 'main', '612000', 14)
export const IB_TAKE_PROFIT = row('sell', 'limit', 'take-profit', '660000', 30)

/** `w.run` again for a strategy that has such a run already: every run keeps the name `<strategy>-TQQQ`, which the expected texts use. */
export async function runNamed(w: SplitWorld, kind: PauseStrategy, shares = 30) {
  const name = `${kind}-TQQQ`
  const same = [...w.f.runs, ...w.f.vr.runs, ...w.f.ib.runs].filter((r) => r.name === name)
  for (const r of same) r.name = `taken-${r.id}`
  const run = await w.run(kind, shares)
  for (const r of same) r.name = name
  return run
}

export function tellWorld() {
  const w = splitWorld()
  const clock = { at: new Date(NOW) }
  const sent: Sent[] = []
  const failing = { send: 0 }
  const deps: SplitPauseDeps = {
    repos: w.repos, allowedChatIds: ['42'], lang: 'en', today: () => todayEt(clock.at), now: () => clock.at,
    send: async (_chat, text, extra) => {
      if (failing.send > 0) { failing.send -= 1; throw new Error('telegram down') }
      sent.push({ text, ...(extra === undefined ? {} : { extra: extra as Sent['extra'] }) })
    },
  }

  /** A run with 30 shares (or `shares`) bought before the split, of any strategy. */
  async function run(kind: PauseStrategy, shares = 30) {
    const r = await runNamed(w, kind, shares)
    if (kind === 'ib' && shares > 0) {
      await w.repos.ibFillRepo.insert({ runId: r.id, side: 'buy', shares, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual', orderKind: null, orderPrice: null })
    }
    return r
  }
  const runOf = async (id: number) => (await pauseRunOf(w.repos, id))!

  const eventOf = async (runId: number, day: string = TODAY): Promise<SplitEventRow> =>
    (await w.repos.splitEventRepo.listForRun(runId)).find((e) => e.effectiveOn === day)!
  /** Opens the run's event as the pause does: an active run is paused with the cause `split`. */
  async function open(runId: number, over: Partial<SplitEventWrite> = {}): Promise<SplitEventRow> {
    const day = over.effectiveOn ?? TODAY
    await w.repos.splitEventRepo.open({
      runId, effectiveOn: day, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: epoch(NOW), ...over,
    })
    return eventOf(runId, day)
  }
  const tell = async (runId: number, what: TellWhat = 'pause', ratioWas: { numerator: number; denominator: number } | null = null, day: string = TODAY) =>
    tellSplitEvent(deps, await runOf(runId), await eventOf(runId, day), what, null, ratioWas)

  /** MR: the day's two open rows, BUY LOC 14 @ 61.20 and SELL LOC 30 @ 66.00. */
  const mrRows = (runId: number, tradeDate: string = TODAY) => w.repos.orderRepo.insertMany([
    { runId, tradeDate, kind: 'buy_loc', bucketIdx: 1, limitPrice: 612_000n, shares: 14, status: 'open' },
    { runId, tradeDate, kind: 'sell_loc', bucketIdx: 0, limitPrice: 660_000n, shares: 30, status: 'open' },
  ])
  /** VR: a cycle whose ladder, with 30 shares, is BUY limit 5 @ 66.00 and SELL limit 15 @ 70.00. */
  const vrLadder = (runId: number) => w.repos.vrCycleRepo.open({
    runId, seq: 1, scheduledStart: '2027-02-01', startDate: '2027-02-01', vCents: 200_000, bandMinCents: 198_000, bandMaxCents: 210_000,
    openShares: 30, openPoolCents: 100_000, buyBudgetCents: 33_000, buyLot: 5, sellLot: 15, prevClose: null, evalCents: null, poolBeforeCents: null,
    ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 99,
  }, null)
  /** IB: today's two parts with their morning row, as sent. */
  async function fixIb(runId: number, close: object[] = [IB_BUY], limit: object[] = []) {
    const at = epoch(NOW)
    const base = { stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION }
    const part = { ...base, runId, tradeDate: TODAY, cycleSeq: 1, price: null, fixedAt: at }
    await w.repos.ibDayPlanRepo.fix(
      [{ ...part, part: 'limit', ordersJson: JSON.stringify(limit) }, { ...part, part: 'close', ordersJson: JSON.stringify(close) }],
      { ...base, runId, tradeDate: TODAY, kind: 'morning', ordersJson: JSON.stringify([...close, ...limit]), delivery: 'telegram' },
    )
  }
  /** Orders out for each strategy: `LIST[kind]` is how the cancel line names them. */
  const orders = async (kind: PauseStrategy, runId: number) => {
    if (kind === 'mr') await mrRows(runId)
    else if (kind === 'vr') await vrLadder(runId)
    else await fixIb(runId)
  }

  return { w, deps, clock, sent, failing, run, runOf, eventOf, open, tell, mrRows, vrLadder, fixIb, orders }
}
export type TellWorld = ReturnType<typeof tellWorld>

export const LIST = {
  mr: 'BUY LOC 14 @ 61.20, SELL LOC 30 @ 66.00', vr: 'BUY limit 5 @ 66.00, SELL limit 15 @ 70.00', ib: 'BUY LOC 14 @ 61.20',
} as const
const FILLED = {
  book: 'If one of them has filled already, book that fill first.',
  shot: 'If one of them has filled already, do this before you answer: book a fill from before the split\'s day; for a fill of that day or later, send its screenshot, which waits in Pending.',
  after: 'If one of them has filled already: book a fill from before the split\'s day before you answer, and a fill of that day or later after you answer.',
} as const
/** `when`: how a fill of the list is booked, by whether the split gate holds the run; MR and VR paused by the split unless said. */
export const cancelLines = (list: string, when: keyof typeof FILLED = list === LIST.ib ? 'book' : 'shot'): string[] => [
  `Cancel at the broker, if they are still there: ${list}.`, FILLED[when],
]
/** The head of a message whose own line says what became of the split. */
export const plainHead = (id: number, kind: PauseStrategy): string => `Run ${id} "${kind}-TQQQ" is paused.`
export const head = (id: number, kind: PauseStrategy, ratio = '2 for 1'): string => `TQQQ split ${ratio} on 2027-02-10. Run ${id} "${kind}-TQQQ" is paused.`
