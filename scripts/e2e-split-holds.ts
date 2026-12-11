/**
 * The split hold stories of the operator e2e (G15, step 19; the last step), one for each strategy, on tickers and runs of their own (SHMR, SHVR) over
 * the first days of December 2027 (EST), through the real HTTP app, the real jobs and handlers, and a clock and a fake provider of the step's own:
 *   SHMR  e2e-split-holds-mr.ts: a 1-for-10 split the calendar lists, a run with three buckets of 15 shares, held at 07:30, confirmed on Telegram
 *   SHRT  e2e-split-holds-mr-ratio.ts: a listed split with no readable ratio, a run of 50 shares held, a confirm refused, answered with an edited 7 : 10
 *   SHVR  e2e-split-holds-vr.ts: a 4-for-1 split the recorder records mid-cycle, a run with 100 shares, answered with "edit figures" on the web
 * `splitHoldFrom` is stored here and nowhere earlier (the smoke does not run main.ts), after the earlier stories, which read it as absent. The step
 * gives the jobs its own DayDeps (clock, send, closes, the calendar list) over the run lists of its two tickers; the HTTP clock and the answer hook
 * are put back when it ends.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { makeAfterSplitAnswer } from '../apps/server/src/pipeline/split-hold-jobs'
import { makeSplitHoldActions } from '../apps/server/src/wire/split-hold-actions'
import { SPLIT_HOLD_FROM } from '../apps/server/src/domain/repo-types'
import { ensureSplitHoldFrom } from '../apps/server/src/wire/split-hold-from'
import { calendarDeps, makeList, type FakeList } from './e2e-split-calendar-kit'
import { etInstant, only, type Pool } from './e2e-price-bars-kit'
import type { E2eCtx } from './e2e-ctx'
import { mrSplitHold } from './e2e-split-holds-mr'
import { mrSplitHoldRatio } from './e2e-split-holds-mr-ratio'
import { vrSplitHold } from './e2e-split-holds-vr'
import type { SeededRepos } from '../apps/server/test/price-seed'

export type Repos = SeededRepos<ReturnType<typeof getRepos>>
export interface Sent { text: string; extra?: Record<string, unknown> }

export interface HoldKit {
  c: E2eCtx
  repos: Repos
  /** raw access to the scratch database, for what no repository does (the story that needs a row older) */
  pool: Pool
  http: HttpDeps
  deps: DayDeps
  list: FakeList
  /** every message the jobs sent, with its extra (the question's keyboard) */
  sends: Sent[]
  /** every reply of the Telegram handler */
  replies: string[]
  /** the provider's last close by ticker, in the terms it answers in now */
  closes: Record<string, bigint>
  /** the tickers whose runs the jobs see */
  live: Set<string>
  /** moves the clock of the jobs and of the HTTP app to New York wall time `hms` of `day` */
  at(day: ISODate, hms: string): void
  /** a press of the question's button, through the handler as the bot calls it */
  press(data: string): Promise<void>
}

export async function checkSplitHolds(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const clock = { day: '2027-12-01' as ISODate, hms: '04:00:00' }
  const now = () => etInstant(clock.day, clock.hms)
  const live = new Set<string>()
  const list = makeList()
  const sends: Sent[] = []
  const replies: string[] = []
  const closes: Record<string, bigint> = {}
  const deps: DayDeps = {
    ...dayDeps,
    repos: { ...dayDeps.repos, runRepo: only(dayDeps.repos.runRepo, (r) => live.has(r.ticker)), vrRunRepo: only(dayDeps.repos.vrRunRepo, (r) => live.has(r.ticker)), ibRunRepo: only(dayDeps.repos.ibRunRepo, () => false) },
    today: () => clock.day,
    now,
    send: async (_chat, text, extra) => { sends.push({ text, extra }) },
    fetchLastClose: async (ticker) => ({ date: prevTradingDay(clock.day), close: closes[ticker]! }),
    persistClose: async (ticker, tradeDate, close) => { await repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }]) },
    splitCalendar: calendarDeps(repos, list),
  }
  const afterSplitAnswer = makeAfterSplitAnswer(deps)
  const actions = makeSplitHoldActions({ repos, allowedChatIds: ['chat-1'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today: () => clock.day, afterSplitAnswer })
  const kit: HoldKit = {
    c, repos, pool, http, deps, list, sends, replies, closes, live,
    at: (day, hms) => { clock.day = day; clock.hms = hms; http.today = () => day; http.now = now },
    press: (data) => actions.onSplitHold('chat-1', data),
  }
  const realToday = http.today
  const realNow = http.now
  try {
    c.ok(!Object.prototype.hasOwnProperty.call(await repos.settingsRepo.getAll(), SPLIT_HOLD_FROM), 'splitHoldFrom is absent until this step: the earlier stories ran without it')
    await ensureSplitHoldFrom(repos.settingsRepo, clock.day)
    c.ok((await repos.settingsRepo.getAll())[SPLIT_HOLD_FROM] === clock.day, `the start-up key splitHoldFrom is stored as ${clock.day}`)
    http.afterSplitAnswer = afterSplitAnswer
    await mrSplitHold(kit)
    await mrSplitHoldRatio(kit)
    await vrSplitHold(kit)
  } finally {
    delete http.afterSplitAnswer
    http.today = realToday
    http.now = realNow
  }
}
