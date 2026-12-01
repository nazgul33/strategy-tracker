import type { ISODate } from '@st/calendar'
import { MarketDataError } from '@st/market-data'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import { runSplitCalendar, type SplitCalendarDeps } from '../src/pipeline/split-calendar'
import { setup as setupDay } from './vr-day-fixture'
import { makeSplitCalendarFake } from './split-calendar-fakes'

export const WED = '2026-12-16'
export const at = (time: string, date = WED) => new Date(`${date}T${time}:00Z`) // winter: New York is UTC-5
export const FOUR_15 = at('09:15')

/** One row of Nasdaq's list: a 2-for-1 split unless a test says otherwise. */
export const listed = (symbol: string, effectiveOn: string, over: Partial<CalendarSplit> = {}): CalendarSplit => ({
  symbol, effectiveOn: effectiveOn as ISODate, numerator: 2, denominator: 1, ratioText: '2 : 1', ...over,
})

// The calendar job over a scripted list: it records the day each read asked from and answers `script.answer`, or throws.
export async function setup(o: { now?: Date; mr?: string; vr?: string | null; owner?: string[] } = {}) {
  const day = await setupDay({}, { mr: o.mr, vr: o.vr === undefined ? null : o.vr })
  const clock = { now: o.now ?? FOUR_15 }
  day.deps.now = () => clock.now
  const cal = makeSplitCalendarFake(() => clock.now.getTime())
  const asked: ISODate[] = []
  const script = { answer: [] as CalendarSplit[], fail: false }
  const owner = { list: o.owner ?? [] }
  const splitCalendar: SplitCalendarDeps = {
    fetch: async (from) => {
      asked.push(from)
      if (script.fail) throw new MarketDataError('http', 'the split list answered 503')
      return script.answer
    },
    repo: cal.splitCalendarRepo,
    settings: day.f.repos.settingsRepo,
    ownerTickers: async () => owner.list,
  }
  day.deps.splitCalendar = splitCalendar
  const run = () => runSplitCalendar(day.deps)
  return { ...day, cal, clock, asked, script, owner, splitCalendar, run }
}
