import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { ingestVrCapture } from '../src/domain/vr/capture'
import type { IntakeCall } from '../src/domain/capture-reads'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'

export const TODAY = '2026-11-10'
export const img = (n: number) => ({ base64: Buffer.from(`vr-reads-${n}`).toString('base64'), mime: 'image/png' })
export const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: '2026-11-09', ...over })
export const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }
export const idf = (over: Partial<RawFill> = {}) => fill({ orderPrice: '44.39', ...ID, ...over })

/** `cycles`: the scheduled start of each cycle the run has, oldest first (a cycle spans 14 days from it); `today` is the day of the intake and of every decision. */
export async function setup(opts: { cycles?: string[]; today?: string } = {}) {
  const h = makeFakes()
  const b = fakeRepos(h.records)
  const repos = { ...h.repos, captureRepo: b.repos.captureRepo }
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  for (const [i, start] of (opts.cycles ?? ['2026-11-03']).entries()) {
    await repos.vrCycleRepo.open({
      runId, seq: i + 1, scheduledStart: start, startDate: start, vCents: 935_000, bandMinCents: 794_750, bandMaxCents: 1_075_250, openShares: 176, openPoolCents: 100_000,
      buyBudgetCents: 50_000, buyLot: 3, sellLot: 2, prevClose: null, evalCents: null, poolBeforeCents: null, ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 0,
    }, null)
  }
  const deps = { repos, today: opts.today ?? TODAY }
  // Every read is one call of the fake records, so a read's call can be found by its id.
  const take = async (image: ReturnType<typeof img>, fills: RawFill[]) => {
    const id = await h.records.visionCallRepo.insert({
      source: 'telegram', purpose: 'read', strategy: 'vr', runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: fills.length, ms: 5, imageHash: `h${fills.length}`,
    })
    const call: IntakeCall = { id, positionOf: (f) => fills.indexOf(f) }
    return ingestVrCapture(run, image, fills, { ...deps, call })
  }
  const book = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string, extra: object = {}) =>
    repos.vrFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual', ...extra })
  return { h, repos, run, runId, deps, take, book, reads: h.records.reads, images: h.captureImages }
}

