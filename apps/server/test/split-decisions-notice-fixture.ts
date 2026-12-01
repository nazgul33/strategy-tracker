import type { ISODate } from '@st/calendar'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { runSplitCalendar } from '../src/pipeline/split-calendar'
import { candle } from './price-bar-fixture'
import { FOUR_33, WED, setup as setupJob } from './price-bars-job-fixture'
import { makeSplitCalendarFake, type SeedRow } from './split-calendar-fakes'
import type { CalendarSplit } from '@st/market-data/split-calendar'

export { FOUR_33, WED }
export const FRESH = '2026-12-15T09:15:00.000Z'

// The candle job and the calendar job over one set of deps, with a split calendar read lately unless a test says otherwise.
// A ticker is `seed`ed as an earlier run leaves it: backfilled, its newest candle on the last finished trading day (2026-12-15) and
// its candle row made on 2026-12-01.
export async function setup(o: { now?: Date; mr?: string; owner?: string[]; readAt?: string | null; lang?: 'en' | 'ko' } = {}) {
  const t = await setupJob({ now: o.now ?? FOUR_33, mr: o.mr, owner: o.owner })
  const cal = makeSplitCalendarFake(() => t.clock.now.getTime())
  const list = { answer: [] as CalendarSplit[] }
  t.deps.splitCalendar = {
    fetch: async () => list.answer,
    repo: cal.splitCalendarRepo,
    settings: t.f.repos.settingsRepo,
    ownerTickers: async () => t.owner.list,
  }
  if (o.lang) t.deps.digestLang = o.lang
  if (o.readAt !== null) t.f.settings[SPLIT_CALENDAR_READ_AT] = o.readAt ?? FRESH

  const seed = async (ticker: string, newest: string | null = '2026-12-15') => {
    await t.bars.priceBarRepo.tickers.ensure(ticker, 'owner')
    await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
    await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '1h')
    t.bars.tickerRows.get(ticker)!.createdAt = Date.parse('2026-12-01T17:00:00Z')
    if (newest !== null) t.bars.rows.push({ ...candle(newest, 0), ticker, barSize: '30m' })
  }
  /** A held ticker whose hold kept `through` at `factorPpm`; the scripted run holds it again (it answers terms-changed). */
  const hold = async (ticker: string, through: string | null = '2026-12-14', factorPpm: number | null = 500_000) => {
    await seed(ticker)
    await t.bars.priceBarRepo.tickers.hold(ticker, { compared: 30, differed: 30, factorPpm, through: through as ISODate | null })
    t.script.answers.set(ticker, 'terms-changed')
  }
  const entry = (ticker: string, effectiveOn: string, over: Partial<SeedRow> = {}) => cal.seed([{ ticker, effectiveOn: effectiveOn as ISODate, ...over }])[0]!
  const runCalendar = () => runSplitCalendar(t.deps)
  const at = (time: string, date: string) => { t.clock.now = new Date(`${date}T${time}:00Z`) }
  return { ...t, cal, list, seed, hold, entry, runCalendar, at }
}
