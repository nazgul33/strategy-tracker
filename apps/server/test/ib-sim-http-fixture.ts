import { addDays } from '@st/calendar'
import { createApp } from '../src/http/app'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { simStory } from './ib-sim-story'

/** A SIMQ whose candles are ready (both backfills marked, the newest 30-minute candle on the last finished day), the story's daily bars and a clock the day after the story. */
export async function simHttp(o: { compounding?: boolean } = {}) {
  const f = makeFakes()
  const story = simStory({ compounding: o.compounding ?? false })
  const today = addDays(story.lastDay, 1)
  const calls: { ticker: string; from: string; to: string }[] = []
  const daily = [...story.daily]
  const provider = { failWith: null as Error | null }

  const tickers = f.bars.priceBarRepo.tickers
  await tickers.ensure(story.ticker, 'owner')
  for (const c of story.candles) f.bars.rows.push({ ...c, endAt: c.startAt + (c.size === '30m' ? 1800 : 3600), low: c.open < c.close ? c.open : c.close, volume: 0n, ticker: story.ticker, barSize: c.size })
  await tickers.markBackfilled(story.ticker, '30m')
  await tickers.markBackfilled(story.ticker, '1h')

  const deps = {
    ...makeDeps(f), today: () => today,
    fetchDailyBars: async (ticker: string, from: string, to: string) => {
      calls.push({ ticker, from, to })
      if (provider.failWith !== null) throw provider.failWith
      return daily.filter((b) => b.date >= from && b.date <= to)
    },
  }
  const app = createApp(deps)
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown, withAuth = true) => {
    const res = await app.request(path, { method, headers: { ...json, ...(withAuth ? auth : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, body: text === '' ? null : res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text }
  }
  const form = (over: Record<string, unknown> = {}) => ({ ...story.settings, ticker: story.ticker, from: '2027-01-04', to: '2027-03-31', costPpm: story.costPpm, ...over })
  return { f, story, today, calls, daily, provider, req, form, app }
}

export type SimHttp = Awaited<ReturnType<typeof simHttp>>
