import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { runIbSlot } from '../src/pipeline/ib-startup'
import { sendIbToday } from '../src/wire/ib-send-today'
import { resumeRun } from '../src/wire/run-resume'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

/** 100_000n halved: the price in the terms of a 2-for-1 split. Against the stored close of IB_PREV it is also a jump. */
export const HALVED = 50_000n

/**
 * `premarketSetup` with the split pause on. The run holds `shares` bought at the close of IB_PREV, and the price of today is `price` until a
 * test changes `price.value`.
 */
export async function pausingSetup(o: { shares?: number; price?: bigint | null } = {}) {
  const s = await premarketSetup()
  s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
  s.price.value = o.price === undefined ? 100_000n : o.price
  const shares = o.shares ?? 10
  if (shares > 0) await ibFill(s.f, s.runId, 'buy', shares, 100_000n, IB_PREV)

  const deps = () => pauseDepsOf(s.deps)
  const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  /** The owner's 2-for-1 split, so the stored closes are read through it. */
  const split = (effectiveOn: string = IB_TODAY) =>
    s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn, numerator: 2, denominator: 1 })
  const slot = (hhmm: string) => { s.at(hhmm); return runIbSlot(s.deps) }
  const resume = () => resumeRun({ ...deps(), splitHooks: { look: async () => {}, sendToday: (id) => sendIbToday(deps(), id) } }, s.runId)
  const events = () => s.f.repos.splitEventRepo.listForRun(s.runId)
  const mark = () => s.f.repos.ibDayCancelRepo.get(s.runId, IB_TODAY)
  const holds = async () => (await s.f.repos.ibHoldRepo.listForRun(s.runId)).map((h) => [h.reason, h.fromDate, h.toDate])
  const parts = async () => (await s.f.repos.ibDayPlanRepo.forDates(s.runId, [IB_TODAY])).length

  return { ...s, pauseDeps: deps, run, split, slot, resume, events, mark, holds, parts }
}

/** Every half-hour slot from `from` to the final pass. */
export const slotsFrom = (from: string): string[] =>
  ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00'].filter((t) => t >= from)
