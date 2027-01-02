// A server start and what happens after it, in a process of its own (`boot`): nothing a process keeps in memory is shared between two calls, as
// between two starts of the server. The start is `main`'s (apps/server/src/main.ts): the migrations, the two first-start steps, the boot sweeps
// and the clear of the untold marks, in its order (`main-boot-order.test.ts` pins it in both), on day deps with a fake clock, provider and chat.
// Left out of the real start: the server lock, the bot, the cron jobs, HTTP, the live settings, the reports of expired and re-queued
// screenshots, the daily-changed hook and the broker start; the day deps have no split calendar, so the start-up pass reads none, and no price
// bars, split sweep or capture handlers. Run from the repo root.
import { fileURLToPath } from 'node:url'
import { prevTradingDay } from '@st/calendar'
import { parseUsd } from '@st/core'
import type { SplitEvent } from '@st/market-data'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { applyMigrations, closeDb, getDb } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { todayEt } from '../src/domain/ny-time'
import { makeSplitRecorder } from '../src/market/splits'
import { crossCheckOncePerDay } from '../src/pipeline/cross-check'
import { runMorningPipeline, type DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { ibMorningLine, runIbStartupPass } from '../src/pipeline/ib-startup'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { clearUntoldBooksMarks } from '../src/wire/ib-books-notices'
import { cycleStartsOf } from '../src/wire/split-cycles'
import { ensureSplitHoldFrom } from '../src/wire/split-hold-from'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { afterRecord, splitHooksOf } from '../src/wire/split-hooks'
import { ensureSplitPause } from '../src/wire/split-pause-from'

/**
 * What happens at `at`, an ISO instant. `start-up`: the pass `main` runs itself; `early`: the 04:30 job; `retry`: a later pass; `morning`: the
 * 07:30 job; `record`: the provider lists a split and the recorder records it; `press`: a button of a message, as the bot hands it on.
 */
export type BootStep = { at: string } & (
  | { run: 'start-up' | 'early' | 'retry' | 'morning' }
  | { run: 'record'; ticker: string; split: SplitEvent }
  | { run: 'press'; button: string }
)
export interface BootPlan {
  url: string
  /** The moment of the start, an ISO instant. */
  at: string
  steps: BootStep[]
  /** By ticker, in dollars: the last close of the trading day before, and the price of today (none: the provider has none). */
  closes: Record<string, string>
  prices: Record<string, string>
}
export interface BootSent { text: string; buttons: string[] }
export interface BootRun { id: number; status: string; pauseCause: string | null }
export interface BootReport {
  /** The runs and the split events after the start, before any step. */
  started: { runs: BootRun[]; events: Record<string, unknown>[] }
  sends: BootSent[]
  /** Every console line of the process. */
  logs: string[]
}

const CHAT = 'chat-1'
const MARK = '@@boot-report '

export async function boot(plan: BootPlan): Promise<BootReport> {
  const child = Bun.spawn([process.execPath, fileURLToPath(import.meta.url), JSON.stringify(plan)], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  const report = out.split('\n').find((l) => l.startsWith(MARK))
  if (code !== 0 || report === undefined) throw new Error(`the boot process failed (${code}):\n${out}\n${err}`)
  return JSON.parse(report.slice(MARK.length)) as BootReport
}

async function startAndRun(plan: BootPlan): Promise<BootReport> {
  const logs: string[] = []
  const log = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')) }
  console.log = log
  console.warn = log
  console.error = log

  let instant = new Date(plan.at)
  const now = () => instant
  const today = () => todayEt(instant)
  const sends: BootSent[] = []

  const db = await getDb(plan.url)
  await applyMigrations(db)
  const repos = getRepos(db)
  await ensureSplitHoldFrom(repos.settingsRepo, today())
  await ensureSplitPause(repos, today(), now())
  await runBootSweeps(repos, now())
  await clearUntoldBooksMarks(repos, now())

  const [runs] = await db.$client.query('SELECT id, status, pause_cause AS pauseCause FROM strategy_runs ORDER BY id')
  const [events] = await db.$client.query(`SELECT run_id, DATE_FORMAT(effective_on, '%Y-%m-%d') AS day, found, was, told_at, asked_at, closed_at, closed_by
    FROM run_split_events ORDER BY run_id, effective_on`)
  const started = { runs: runs as BootRun[], events: events as Record<string, unknown>[] }

  const listed = new Map<string, SplitEvent[]>()
  const recordSplits = makeSplitRecorder({
    fetchBars: async (ticker) => ({ bars: [], splits: listed.get(ticker) ?? [] }), repos, today, now, cycleStarts: cycleStartsOf(repos), onRecorded: afterRecord(() => dayDeps),
  })
  const dayDeps: DayDeps = {
    today,
    now,
    fetchLastClose: async (ticker) => ({ date: prevTradingDay(today()), close: parseUsd(plan.closes[ticker]!), splits: listed.get(ticker) ?? [] }),
    recordSplits,
    crossCheck: crossCheckOncePerDay(async () => ({ agree: true, remoteOpen: true })),
    send: async (_chat, text, extra) => {
      const keyboard = (extra as { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } | undefined)?.reply_markup
      sends.push({ text, buttons: (keyboard?.inline_keyboard ?? []).flat().map((b) => b.callback_data) })
    },
    allowedChatIds: [CHAT],
    repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
    persistClose: (ticker, tradeDate, close, high) => repos.priceHistoryRepo.upsertClose({ ticker, tradeDate, close, high }),
    persistMissingCloses: (ticker, rows) => repos.priceHistoryRepo.insertMissingCloses(ticker, rows),
    latestStoredCloseDate: (ticker) => repos.priceHistoryRepo.latestDate(ticker),
    storedCloseDates: async (ticker, from) => (await repos.priceHistoryRepo.listForTicker(ticker, from)).map((r) => r.tradeDate),
    fetchPriceOfToday: async (ticker) => {
      const price = plan.prices[ticker]
      return price === undefined ? null : { price: parseUsd(price), at: Math.floor(instant.getTime() / 1000) - 60, session: 'pre' }
    },
  }
  const { onSplitHold } = makeSplitHoldActions({
    repos, allowedChatIds: dayDeps.allowedChatIds, send: dayDeps.send, lang: 'en', today, now, splitHooks: splitHooksOf(dayDeps),
  })
  for (const step of plan.steps) {
    instant = new Date(step.at)
    if (step.run === 'record') {
      listed.set(step.ticker, [step.split])
      await recordSplits(step.ticker, [step.split])
    } else if (step.run === 'press') await onSplitHold(CHAT, step.button)
    else if (step.run === 'start-up') await runIbStartupPass(dayDeps, log)
    else if (step.run === 'morning') log(`morning pipeline: ${await runMorningPipeline(dayDeps)}`)
    else log(`ib ${step.run}: ${ibMorningLine(await runIbMorning(dayDeps, { kind: step.run }))}`)
  }
  await closeDb()
  return { started, sends, logs }
}

if (import.meta.main) {
  const report = await startAndRun(JSON.parse(process.argv[2]!) as BootPlan)
  process.stdout.write(`${MARK}${JSON.stringify(report)}\n`, () => process.exit(0))
}
