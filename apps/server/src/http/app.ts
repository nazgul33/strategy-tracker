import { Hono } from 'hono'
import type { ISODate } from '@st/core'
import type { CaptureChoiceRepo } from '../domain/capture-choice'
import type { PoolBucketRepo } from '../domain/mr/pool-edit'
import type { OHLCBar, PriceOfToday } from '@st/market-data'
import type { BarSize } from '@st/market-data/intraday'
import type { CollectOutcome, CollectRange } from '../market/price-bars'
import type { CaptureReadRepo, VisionCallRepo, VisionDecisionRepo } from '../domain/vision-records-types'
import type { VisionSummaryRepo } from '../domain/vision-summary'
import type { VisionSampleRepo } from '../domain/vision-samples'
import type { FillRepo, InTransaction, NotificationRepo, OrderRepo, PendingRepo, PriceBarRepo, PriceSplitPendingRepo, PriceSplitRepo, RepoSurface, RunRepo, RunSplitRepo, SplitCalendarRepo } from '../domain/repo-types'
import type { IbRepos } from '../domain/ib/repo-types'
import type { SharedRunRepo, VrRepos } from '../domain/vr/repo-types'
import type { SimRepoSurface } from '../sim/mr-sim'
import type { IbSimRepo } from '../sim/ib-sim-types'
import { authMiddleware, makeToken } from './auth'
import type { BarCacheRepos } from '../market/bars'
import type { RouteCapture } from '../wire/capture-route'
import type { SettingsRepo } from '../db/repos-settings'
import type { LiveSettings } from '../wire/live-settings'
import type { RefusalAnswer } from '../pipeline/split-calendar-refusal'
import type { BrokerAccounts } from '../wire/broker/accounts'
import type { RunBrokerCreate } from '../domain/broker/run-broker'
import type { BrokerPanel } from '../wire/broker/panel'
import type { IbOpenAnswer } from '../wire/ib-market-open'

export interface HttpRepoSurface extends RepoSurface, VrRepos, IbRepos {
  ibRefPriceRepo: IbRepos['ibRefPriceRepo']
  ibCorrectionRepo: IbRepos['ibCorrectionRepo']
  ibCycleRepo: IbRepos['ibCycleRepo']
  sharedRunRepo: SharedRunRepo
  priceHistoryRepo: BarCacheRepos['priceHistoryRepo'] & {
    /** Writes the close and, only when `high` is a value, the high; open and low are never touched. */
    upsertClose(row: { ticker: string; tradeDate: string; close: bigint; high?: bigint | null }): Promise<void>
    listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint; high: bigint | null }[]>
    oldestDate(ticker: string): Promise<string | null>
    /** The newest stored day of the ticker, null when it has none. */
    latestDate(ticker: string): Promise<string | null>
    /** The newest stored day of the ticker with its close, null when it has none. */
    latestClose(ticker: string): Promise<{ tradeDate: ISODate; close: bigint } | null>
    /** Inserts the finished days that are not stored, never updates one; answers the dates inserted, ascending. */
    insertMissingCloses(ticker: string, rows: { date: string; close: bigint; high: bigint | null }[]): Promise<string[]>
  }
  priceSplitRepo: PriceSplitRepo
  priceSplitPendingRepo: PriceSplitPendingRepo
  priceBarRepo: Pick<PriceBarRepo, 'status' | 'restart' | 'barsOn' | 'simBars' | 'tickers'>
  splitCalendarRepo: Pick<SplitCalendarRepo, 'get' | 'listForTicker' | 'listForTickers' | 'dismiss' | 'restore' | 'watch' | 'acknowledge'>
  runSplitRepo: RunSplitRepo
  barCoverageRepo: BarCacheRepos['barCoverageRepo']
  settingsRepo: SettingsRepo
  poolEditRepo: { insert(input: { runId: number; poolCents: number }): Promise<void> }
  runRepo: RunRepo
  bucketRepo: PoolBucketRepo
  orderRepo: OrderRepo
  fillRepo: FillRepo
  notificationRepo: NotificationRepo
  pendingRepo: PendingRepo
  captureImageRepo: RepoSurface['captureImageRepo'] & {
    existingIds(captureIds: number[]): Promise<Set<number>>
    keptIds(captureIds: number[]): Promise<Set<number>>
  }
  captureReadRepo: CaptureReadRepo
  visionCallRepo: VisionCallRepo
  visionDecisionRepo: VisionDecisionRepo
  visionSummaryRepo: VisionSummaryRepo
  visionSampleRepo: VisionSampleRepo
  simRepo: SimRepoSurface
  ibSimRepo: IbSimRepo
  captureChoiceRepo: CaptureChoiceRepo
}

export interface HttpDeps {
  repos: HttpRepoSurface
  /** runs a function on repositories bound to one database transaction (D-MR1): the press writes a whole MR day in it */
  inTransaction: InTransaction
  password: string
  sessionSecret: string
  today: () => string
  defaultSettings: { defaultCostPpm: number }
  triggerMorning: () => Promise<string>
  /** the live settings `GET /api/settings` answers from (the stored overrides, what is in effect and its sources) */
  live: LiveSettings
  /** optional: called after every saved `PUT /api/settings` (`live.refresh` in production), so the cache and the language apply at once */
  settingsSaved?: () => Promise<void> | void
  /** optional: the `fetch` of the Settings page's "Test connection" probe; the global one by default */
  visionFetch?: typeof fetch
  // The price-history route relies on this reader persisting the bars it returns (production wires the cached reader); each bar carries `date`.
  fetchDailyBars: (ticker: string, from: string, to: string) => Promise<OHLCBar[]>
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  routeCapture: RouteCapture
  /** optional: the clock the dashboard and the IB pages read the New York date and time from; the real time by default */
  now?: () => Date
  /** optional: fetches one size of a ticker's candles on demand (the candle job's collector); without it the collect route answers 503 */
  collectBars?: (ticker: string, size: BarSize, range: CollectRange) => Promise<CollectOutcome>
  /** resolves when no pass of the 04:30 job is running; `ibMorningIdle` when absent */
  morningIdle?: () => Promise<void>
  /** optional: the provider's price of today, as the 04:30 job reads it */
  fetchPriceOfToday?: (ticker: string, date: string) => Promise<PriceOfToday | null>
  /** optional: the owner's answer to a refused split calendar (`answerRefusal` over the job's deps); without it POST /api/split-calendar/refusal answers 503 off */
  answerRefusal?: (token: string, kind: 'accept' | 'keep') => Promise<RefusalAnswer>
  /** optional: what follows an answer to a run's split (`afterSplitAnswer` of the wiring: the run's orders or ladder sent again); a throw is logged and the answer stands */
  afterSplitAnswer?: (runId: number) => Promise<void>
  /** optional: the look at the price and the sender of today's orders that a Resume uses; without them it resumes and sends nothing */
  splitHooks?: SplitHooks
  /** optional: "The market is open" for an IB run (`openMarket`); without it POST /api/ib/runs/:id/market-open answers 503 off */
  openMarket?: (runId: number) => Promise<IbOpenAnswer>
  /** optional: the broker accounts service; without it every `/api/broker/accounts` route answers 503 off */
  brokerAccounts?: BrokerAccounts
  /** optional: the check of a run create that names a broker account; without it such a create answers 503 broker-off */
  runBroker?: RunBrokerCreate
  /** optional: the Broker panel of an account run; without it GET /api/runs/:id/broker answers `{ broker: null }` and an answer 404 */
  brokerPanel?: BrokerPanel
}

import { mrRouter } from './routes/mr'
import { runSplitsRouter } from './routes/run-splits'
import { settingsRouter } from './routes/settings'
import { notificationsRouter } from './routes/notifications'
import { visionReviewRouter } from './routes/vision-review'
import { visionReviewsRouter } from './routes/vision-reviews'
import { visionSamplesRouter } from './routes/vision-samples'
import { capturesRouter } from './routes/captures'
import { vrRouter } from './routes/vr'
import { dashboardRouter } from './routes/dashboard'
import { ibRouter } from './routes/ib'
import { priceBarsRouter } from './routes/price-bars'
import { priceBarsCollectRouter } from './routes/price-bars-collect'
import { splitCalendarRouter } from './routes/split-calendar'
import { brokerAccountsRouter } from './routes/broker-accounts'
import { runBrokerRouter } from './routes/run-broker'
import { httpNotify } from './routes/ib-entries'
import type { PriceEnv } from '../wire/ib-split-fraction'
import type { SplitHooks } from '../wire/run-resume'
import { langOf } from '@st/telegram/i18n'

export function jsonBig(x: unknown): unknown {
  return JSON.parse(JSON.stringify(x, (_k, v) => typeof v === 'bigint' ? v.toString() : v))
}

/** What serving a stored price (the jump hold) needs, from the HTTP deps. */
export const httpPriceEnv = (deps: HttpDeps): PriceEnv => ({
  repos: deps.repos, today: deps.today, now: deps.now, notify: httpNotify(deps), lang: langOf(deps.live.lang),
})

export function createApp(deps: HttpDeps): Hono {
  const app = new Hono()
  app.use('*', authMiddleware(deps.sessionSecret))
  app.onError((e, c) => {
    console.error('unhandled request error:', c.req.method, c.req.path, String(e))
    return c.json({ error: 'internal' }, 500)
  })
  app.post('/api/login', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    if (!body || body.password !== deps.password) {
      return c.json({ error: 'invalid password' }, 401)
    }
    const expiry = Date.now() + 30 * 24 * 60 * 60 * 1000
    const token = makeToken(expiry, deps.sessionSecret)
    c.header('Set-Cookie', `st_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}; Path=/`)
    return c.json({ token })
  })
  app.get('/api/health', (c) => c.json({ ok: true }))
  app.route('/api', runSplitsRouter(deps))
  app.route('/api', visionReviewRouter(deps))
  app.route('/api', visionReviewsRouter(deps))
  app.route('/api', visionSamplesRouter(deps))
  app.route('/api', settingsRouter(deps))
  app.route('/api', notificationsRouter(deps))
  app.route('/api', capturesRouter(deps))
  app.route('/api', dashboardRouter(deps))
  app.route('/api', priceBarsRouter(deps))
  app.route('/api', priceBarsCollectRouter(deps))
  app.route('/api', splitCalendarRouter(deps))
  app.route('/api', brokerAccountsRouter(deps))
  app.route('/api', runBrokerRouter(deps))
  app.route('/api/mr', mrRouter(deps))
  app.route('/api/vr', vrRouter(deps))
  app.route('/api/ib', ibRouter(deps))
  app.post('/api/trigger/morning', async (c) => {
    try {
      const result = await deps.triggerMorning()
      return c.json({ result })
    } catch (e) {
      console.error('morning trigger failed:', String(e))
      return c.json({ error: 'pipeline-error' }, 500)
    }
  })
  // NOTE: the static SPA (apps/web/dist) is served by main.ts, not here —
  // createApp stays pure so http tests can run without the web build.
  return app
}
