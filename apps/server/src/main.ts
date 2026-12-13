import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { calendarCrossCheck } from '@st/calendar'
import { createBot } from '@st/telegram'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { fetchDailyBarsAndSplits, fetchLastClose, fetchPreMarketPrice } from '@st/market-data'
import { fetchSplitCalendar } from '@st/market-data/split-calendar'
import { applyMigrations, closeDb, getDb } from './db/client'
import { getRepos } from './db/repos'
import { ensureSplitHoldFrom } from './wire/split-hold-from'
import { ensureVrShownFrom } from './wire/vr-shown-from'
import type { DailyChanged } from './db/repos-bars'
import { ownerBarTickers } from './domain/bar-tickers'
import { createApp } from './http/app'
import { makeCachedBarReader } from './market/bars'
import { makeSplitRecorder } from './market/splits'
import { crossCheckOncePerDay } from './pipeline/cross-check'
import { runMorningPipeline, type DayDeps } from './pipeline/day'
import { askTickerSplits } from './pipeline/ib-day'
import { runIbStartupPass } from './pipeline/ib-startup'
import { runIbStartupResend } from './pipeline/ib-startup-resend'
import { answerRefusal } from './pipeline/split-calendar-refusal'
import { makeAfterSplitAnswer, makeSplitHoldStart } from './pipeline/split-hold-jobs'
import { startJobs } from './pipeline/wire'
import { runBootSweeps } from './wire/boot-sweeps'
import { makeCaptureHandlers, type CaptureDeps } from './wire/capture'
import { drainReads, limitWithin, makeCaptureInflight } from './wire/capture-inflight'
import { makeCaptureRouting, type VisionSource } from './wire/capture-route'
import { parseEnv, resolveVisionTimeoutMs, todayEt } from './wire/deps'
import { makeIbActions } from './wire/ib-actions'
import { makeLiveSettings, type SettingSource } from './wire/live-settings'
import { makeDailyChangedHook } from './wire/ib-after-closes'
import { inOrder, makeIbAfterSplit } from './wire/ib-after-split'
import { makePriceBarsDeps } from './wire/price-bars'
import { makeChatAction, makeSend } from './wire/send'
import { makeIbSplitMerge } from './wire/ib-split-merge'
import { cycleStartsOf } from './wire/split-cycles'
import { lateAnswer, makeSplitCalendarActions } from './wire/split-calendar-actions'
import { lateAfterSplitAnswer, makeSplitHoldActions } from './wire/split-hold-actions'
import { makeSplitNotice } from './wire/split-notice'

async function main(): Promise<void> {
  const env = parseEnv(process.env)
  const db = await getDb(env.databaseUrl)
  await applyMigrations(db)
  // The one repositories object: send turns are kept per object (`takeSendTurn`), so every sender must be handed this one, never a copy.
  // A changed daily close or high is told to the hook that `dailyChanged` becomes once `dayDeps` is built (set before the jobs and the start-up pass start).
  let dailyChanged: DailyChanged | null = null
  const repos = getRepos(db, { onDailyChanged: (ticker, dates) => dailyChanged?.(ticker, dates) })
  // The first start after the deploy: a split dated before today holds no mean reversion or VR run.
  await ensureSplitHoldFrom(repos.settingsRepo, todayEt())
  // The first start after the deploy: the VR screenshots read before it have no shown records, so Confirm all replaces nothing on their days.
  await ensureVrShownFrom(repos.settingsRepo, repos.captureRepo)
  // The owner's answer to a refused split calendar, ready once `dayDeps` is built; a press before that waits for it.
  const splitCalendarAnswer = lateAnswer()

  // Must stay ahead of the bot, the cron jobs and the HTTP server: the screenshot sweep is only safe while no confirm can be in flight.
  const swept = await runBootSweeps(repos, new Date())

  // The one settings cache: every saved PUT refreshes it (`settingsSaved`), and `GET /api/settings` answers from it.
  const live = makeLiveSettings({
    settingsRepo: repos.settingsRepo,
    env: { visionBaseUrl: env.visionBaseUrl, visionModel: env.visionModel, visionApiKey: env.visionApiKey, digestLang: env.digestLang },
  })
  await live.refresh()
  // The values the capture route, the bot and the jobs are built with at start, by the one rule (the vision key is read through `live` on every capture).
  const inEffect = live.snapshot().inEffect
  const visionBaseUrl = inEffect.visionBaseUrl.value ?? ''
  const visionModel = inEffect.visionModel.value ?? ''
  const digestLang = inEffect.digestLang.value
  const startSource = (s: SettingSource): VisionSource => (s === 'settings' ? 'settings' : 'env')
  if (env.telegram && (inEffect.visionBaseUrl.value === null || inEffect.visionModel.value === null)) {
    console.warn('[main] the vision URL or model has no value in the settings or the environment: a screenshot is refused until both are set on the Settings page')
  }

  // bot is optional: without a token every send just logs (dev + first boot before setup)
  let bot: ReturnType<typeof createBot> | null = null
  const send: CaptureDeps['send'] = makeSend(() => bot?.api ?? null)

  // one routing core for the Telegram handlers and the web upload route; the one in-flight counter is the morning job's too
  const captureInflight = makeCaptureInflight()
  const captureRouteDeps = {
    repos,
    vision: { baseUrl: visionBaseUrl, baseUrlSource: startSource(inEffect.visionBaseUrl.source), model: visionModel, modelSource: startSource(inEffect.visionModel.source) },
    getVisionApiKey: async () => {
      const v = await live.vision()
      return { key: v.apiKey ?? '', source: v.apiKeySource }
    },
    getVisionTimeoutMs: async () => resolveVisionTimeoutMs((await repos.settingsRepo.getAll()).visionTimeoutSec),
    today: todayEt,
    inflight: captureInflight,
  }
  const handlers = makeCaptureHandlers({
    ...captureRouteDeps,
    lang: digestLang,
    allowedChatIds: env.telegram?.allowedChatIds ?? [],
    send,
    chatAction: makeChatAction(() => bot?.api ?? null),
  })
  const ibActions = makeIbActions({ repos, allowedChatIds: env.telegram?.allowedChatIds ?? [], send, lang: digestLang, today: todayEt, fetchPreMarketPrice: (ticker, date) => fetchPreMarketPrice(ticker, date) })

  // The orders that follow a split answer need `dayDeps`, built after the bot: a press made before then waits for it (`afterSplitAnswer.ready`).
  const afterSplitAnswer = lateAfterSplitAnswer()
  const splitHoldActions = makeSplitHoldActions({ repos, allowedChatIds: env.telegram?.allowedChatIds ?? [], send, lang: digestLang, today: todayEt, afterSplitAnswer: afterSplitAnswer.run })

  const tg = env.telegram
  if (tg) {
    bot = createBot({
      token: tg.token,
      allowedChatIds: tg.allowedChatIds,
      lang: digestLang,
      onPhoto: handlers.onPhoto,
      onConfirm: handlers.onConfirm,
      onChoice: handlers.onChoice,
      onIbAction: ibActions.onIbAction,
      onSplitHold: splitHoldActions.onSplitHold,
      onSplitCalendarAnswer: makeSplitCalendarActions({
        answer: splitCalendarAnswer.answer,
        send,
        lang: digestLang,
      }).onSplitCalendarAnswer,
      onStatus: handlers.onStatus,
      onOrders: handlers.onOrders,
      blocked: handlers.blocked,
    })
    // resolves once polling stops (bot.stop() / shutdown)
    void bot.start().catch((e) => console.error('[bot] polling ended:', e))
    console.log('[main] Telegram bot polling started')
  } else {
    console.log('[main] TELEGRAM_BOT_TOKEN not set — Telegram bot disabled')
  }
  // After the bot exists, so the line reaches Telegram; without a bot, send only logs.
  await handlers.reportExpired(swept.expiredChoices)

  // one recorder for every price request: the close jobs and the bar cache
  const recordSplits = makeSplitRecorder({
    fetchBars: fetchDailyBarsAndSplits,
    repos,
    today: todayEt,
    cycleStarts: cycleStartsOf(repos),
    // An owner's split next to the record is merged first (or the owner is asked), so that the notice does not point at a row that is gone;
    // the MR and VR runs on the ticker are asked (a quietly recorded split holds them too); the owner is told; then a run that was skipped for a
    // split the calendar listed gets its orders.
    onRecorded: inOrder('[splits] what follows a recorded split failed:', [
      makeIbSplitMerge({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: digestLang, today: todayEt }),
      (split, ctx) => makeSplitHoldStart(dayDeps)(split, ctx),
      makeSplitNotice({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: digestLang }),
      makeIbAfterSplit({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: digestLang, today: todayEt, fetchPreMarketPrice: (ticker, date) => fetchPreMarketPrice(ticker, date) }),
    ]),
  })

  const dayDeps: DayDeps = {
    today: todayEt,
    fetchLastClose,
    recordSplits,
    crossCheck: crossCheckOncePerDay(calendarCrossCheck),
    send,
    allowedChatIds: tg?.allowedChatIds ?? [],
    repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang,
    persistClose: (ticker, tradeDate, close, high) => repos.priceHistoryRepo.upsertClose({ ticker, tradeDate, close, high }),
    persistMissingCloses: (ticker, rows) => repos.priceHistoryRepo.insertMissingCloses(ticker, rows),
    latestStoredCloseDate: (ticker) => repos.priceHistoryRepo.latestDate(ticker),
    storedCloseDates: async (ticker, from) => (await repos.priceHistoryRepo.listForTicker(ticker, from)).map((r) => r.tradeDate),
    fetchPreMarketPrice: (ticker, date) => fetchPreMarketPrice(ticker, date),
    priceBars: makePriceBarsDeps({ repos, recordSplits, today: todayEt }),
    splitCalendar: {
      fetch: (from) => fetchSplitCalendar(from),
      repo: repos.splitCalendarRepo,
      settings: repos.settingsRepo,
      ownerTickers: () => ownerBarTickers(repos.settingsRepo),
    },
    splitSweep: { fetchBars: fetchDailyBarsAndSplits },
    captureInflight,
    remindParked: handlers.remindParked,
    askUnasked: handlers.askUnasked,
    requeueStranded: handlers.requeueStranded,
    takeInPinned: handlers.takeInPinnedFronts,
  }
  dailyChanged = makeDailyChangedHook(dayDeps)
  splitCalendarAnswer.ready((tk, k) => answerRefusal(dayDeps, tk, k))
  afterSplitAnswer.ready(makeAfterSplitAnswer(dayDeps))
  const jobs = startJobs(dayDeps, (m) => console.log(`[jobs] ${m}`))
  // A start-up on a trading day between 04:30 and the cutoff runs the IB pass at once; HTTP is served meanwhile (the pass never rejects).
  // After it, whatever it answered or if it throws, the orders that changed while the server was down are sent again (neither should reject; a throw is logged).
  const logJob = (m: string): void => console.log(`[jobs] ${m}`)
  void (async () => {
    try {
      await runIbStartupPass(dayDeps, logJob)
    } finally {
      await runIbStartupResend(dayDeps, logJob)
    }
  })().catch((e) => console.error('[main] IB start-up failed:', e))

  const app = createApp({
    repos,
    password: env.appPassword,
    sessionSecret: env.sessionSecret,
    today: todayEt,
    defaultSettings: { visionBaseUrl, visionModel, digestLang, defaultCostPpm: env.defaultCostPpm },
    live,
    settingsSaved: live.refresh,
    triggerMorning: async () => JSON.stringify(await runMorningPipeline(dayDeps)),
    // one cache for the simulator and the price chart
    fetchDailyBars: makeCachedBarReader({ upstream: fetchDailyBarsAndSplits, recordSplits, repos, today: todayEt }),
    allowedChatIds: tg?.allowedChatIds ?? [],
    send,
    routeCapture: makeCaptureRouting(captureRouteDeps),
    collectBars: dayDeps.priceBars!.collect,
    askSplits: (ticker, today) => askTickerSplits(dayDeps, ticker, today),
    fetchPreMarketPrice: dayDeps.fetchPreMarketPrice,
    answerRefusal: (tk, k) => answerRefusal(dayDeps, tk, k),
    afterSplitAnswer: afterSplitAnswer.run,
  })

  // web build if `bun run --cwd apps/web build` was run; SPA fallback for deep links
  const dist = resolve(import.meta.dir, '../../web/dist')
  const hasDist = existsSync(resolve(dist, 'index.html'))

  const server = Bun.serve({
    port: env.port,
    idleTimeout: 255, // seconds, Bun's maximum; Bun's default is 10, and a web upload waits for vision up to its time limit (at most 240 s)
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (!path.startsWith('/api') && hasDist) {
        let abs: string
        try {
          const rel = path === '/' ? 'index.html' : decodeURIComponent(path).slice(1)
          abs = resolve(dist, rel)
        } catch {
          return new Response('not found', { status: 404 })
        }
        if (abs.startsWith(`${dist}/`)) {
          const file = Bun.file(abs)
          if (await file.exists()) return new Response(file)
          return new Response(Bun.file(resolve(dist, 'index.html')))
        }
        return new Response('not found', { status: 404 })
      }
      return app.fetch(req)
    },
  })
  console.log(`[main] listening on :${env.port} (static: ${hasDist ? 'apps/web/dist' : 'none'})`)
  // The photos a take-in never finished are asked about again or, pinned, read again at once (a chat's queue moves on, so it needs the bot too).
  // Not awaited: a pinned photo's vision read can take minutes, and the start goes on meanwhile.
  void handlers.reportRequeued(swept.requeued).catch((e) => console.error('[main] re-queued screenshots failed:', e))

  const shutdown = async (): Promise<void> => {
    for (const job of jobs) job.stop()
    try {
      await bot?.stop()
    } catch (e) {
      console.error('[main] bot stop failed:', e)
    }
    server.stop()
    // A read still running when the database closes would lose its take-in (the row stays claimed for the next boot).
    try {
      const limitMs = await limitWithin(async () => resolveVisionTimeoutMs((await repos.settingsRepo.getAll()).visionTimeoutSec))
      if (!(await drainReads(captureInflight, limitMs, (ms) => new Promise((done) => setTimeout(done, ms))))) {
        console.warn('[main] a screenshot read was still in flight at shutdown:', { inflight: captureInflight.count() })
      }
    } catch (e) {
      console.error('[main] waiting for screenshot reads failed:', e)
    }
    try {
      await closeDb()
    } catch (e) {
      console.error('[main] db close failed:', e)
    }
    process.exit(0)
  }
  process.on('SIGTERM', () => void shutdown())
  process.on('SIGINT', () => void shutdown())
}

main().catch((e) => {
  console.error('[main] fatal:', e)
  process.exit(1)
})
