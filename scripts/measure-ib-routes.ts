/**
 * Measures what the Infinite Buying settings check and the cycle-view routes cost on a run whose one cycle has 730 trading days (issues #209 and
 * #215; the owner's bar is 500 ms a request). It only measures. Not part of the smoke.
 *
 * Run from the repo ROOT (applyMigrations resolves apps/server/db/migrations from cwd):
 *
 *   TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
 *
 * It makes a scratch database st_measure_<random> on that server, applies the migrations, seeds the run (`measure-ib-routes-seed.ts`: the
 * simulator's own 731-day result stored through the real repositories), calls the routes through the real Hono app in this process (one warm-up,
 * then 5 timed calls each) and always drops the scratch database again; no other database is touched. The routes are timed twice: on the run
 * with one log row a day, then after `RESENDS_PER_DAY` `resend` rows more on every day (copies of the day's `morning` row, a minute apart).
 */
import os from 'node:os'
import { prevTradingDay } from '../packages/calendar/src/index'
import { getDb, closeDb, applyMigrations } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { makeInTransaction } from '../apps/server/src/db/transaction'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { IB_ENGINE_VERSION } from '../packages/strategies/src/ib/types'
import { simulateIb } from '../apps/server/src/sim/ib-sim'
import { nyInstant, sentMoment } from '../apps/server/src/sim/ib-sim-prices'
import { buildStory, COST_PPM, seedRun, TICKER, TRADING_DAYS } from './measure-ib-routes-seed'
import { noHooks } from '../apps/server/test/no-hooks'

const PASSWORD = 'measure-password'
const BAR_MS = 500
const TIMED_CALLS = 5
/** The second shape: this many `resend` rows on every day, next to its `morning` row (the first shape has one row a day). */
const RESENDS_PER_DAY = 10

async function main(): Promise<void> {
  const parentUrl = process.env.TEST_DATABASE_URL ?? ''
  if (!/^mysql(2)?:\/\//.test(parentUrl)) {
    console.error('TEST_DATABASE_URL is required, e.g. mysql://root:test@127.0.0.1:3307/st_test')
    process.exit(1)
  }
  const u = new URL(parentUrl)
  const SCRATCH = `st_measure_${Math.random().toString(36).slice(2, 10)}`
  if (!/^st_measure_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch name ${SCRATCH}`)
  const scratchUrl = `${u.protocol}//${u.username}:${u.password}@${u.host}/${SCRATCH}`

  try {
    const parent = await getDb(parentUrl)
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    await closeDb()
    const db = await getDb(scratchUrl)
    await applyMigrations(db)
    const repos = getRepos(db)

    const story = buildStory()
    const sim = simulateIb(
      { ticker: TICKER, from: story.from, to: story.to, settings: story.settings, costPpm: COST_PPM },
      { daily: story.daily, candles: story.candles },
    )
    const orderDay = story.to
    const before = sim.days.filter((d) => d.date < orderDay).length
    if (sim.cycles.length !== 1 || sim.stop !== null || before < 730) {
      throw new Error(`the story does not hold: ${sim.cycles.length} cycles, stop ${JSON.stringify(sim.stop)}, ${before} days before ${orderDay}`)
    }
    const { runId } = await seedRun(repos, story, sim)

    const deps: HttpDeps = {
      repos, inTransaction: makeInTransaction(db), password: PASSWORD, sessionSecret: 'measure-secret', today: () => orderDay, now: () => new Date(nyInstant(orderDay, '10:00') * 1000), splitHooks: noHooks,
      defaultSettings: { defaultCostPpm: COST_PPM },
      live: makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: 'http://127.0.0.1:1/v1', visionModel: 'unused', digestLang: 'en' } }),
      triggerMorning: async () => 'sent',
      fetchDailyBars: async () => { throw new Error('no price provider in the measurement') },
      allowedChatIds: [],
      send: async () => {},
      routeCapture: (async () => { throw new Error('no captures in the measurement') }) as unknown as HttpDeps['routeCapture'],
    }
    const app = createApp(deps)
    const login = await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) })
    const { token } = (await login.json()) as { token: string }
    const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
      app.request(`/api${path}`, {
        method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body),
      })
    const json = async (method: string, path: string, body?: unknown) => {
      const res = await call(method, path, body)
      if (res.status !== 200) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
      return (await res.json()) as any
    }

    // The sanity check: the run page's plan for D is the sim's day D.
    const detail = await json('GET', `/ib/runs/${runId}`)
    const simD = JSON.parse(sim.days.find((d) => d.date === orderDay)!.stateJson)
    const defined = [simD.kind, simD.t, simD.shares, detail.plan.kind, detail.plan.t, detail.plan.shares].every((x) => x !== undefined && x !== null)
    const planOk = defined && detail.plan.kind === simD.kind && detail.plan.t === simD.t && detail.plan.shares === simD.shares
    if (!planOk) {
      throw new Error(`the stored run is not the sim's: plan ${detail.plan.kind} T ${detail.plan.t} ${detail.plan.shares} sh, sim ${simD.kind} T ${simD.t} ${simD.shares} sh`)
    }
    if (!(detail.pendingCount >= 1)) throw new Error(`the three unsettled days assume no fill: pendingCount ${detail.pendingCount}`)
    console.log(`sanity: plan for ${orderDay} is ${detail.plan.kind}, T ${detail.plan.t}, ${detail.plan.shares} shares, as the sim has it; pendingCount ${detail.pendingCount}`)

    const { reverseAboveTenths: _stored, ...settings } = detail.run.settings as Record<string, unknown>
    const base = { ...settings, costPpm: detail.run.costPpm }
    const check = async (over: Record<string, unknown>) => {
      const res = await call('POST', `/ib/runs/${runId}/settings/check`, { ...base, ...over })
      if (res.status !== 200) throw new Error(`settings/check ${JSON.stringify(over)}: ${res.status} ${await res.text()}`)
      return (await res.json()) as any
    }
    // A threshold that flips the mode of the trading day after the order day (the answer's `date`): the order day's orders are out (`closeFixed`).
    const tThousandths = BigInt(String(detail.plan.t).replace('.', ''))
    let flipTenths: number | null = null
    for (const v of [Number(tThousandths / 100n) - 1, 199, 100]) {
      if (v < 100 || v > 199) continue
      const a = await check({ reverseAboveTenths: v })
      if (a.flip !== null && a.closeFixed === true) { flipTenths = v; break }
    }
    if (flipTenths === null) throw new Error(`no threshold flips the trading day after ${orderDay} (on ${orderDay}: T ${detail.plan.t}, ${detail.plan.kind})`)

    interface Row { label: string; run: () => Promise<Response>; verify?: (res: Response) => Promise<void> }
    const day365 = story.dates[364]!
    const rows: Row[] = [
      {
        label: `POST settings/check (threshold ${flipTenths}, flips)`,
        run: () => call('POST', `/ib/runs/${runId}/settings/check`, { ...base, reverseAboveTenths: flipTenths }),
        verify: async (res) => { const a = (await res.clone().json()) as any; if (a.flip === null || a.closeFixed !== true) throw new Error(`no flip: ${JSON.stringify(a)}`) },
      },
      { label: 'POST settings/check (fee only)', run: () => call('POST', `/ib/runs/${runId}/settings/check`, { ...base, costPpm: COST_PPM + 100 }) },
      { label: 'GET cycles', run: () => call('GET', `/ib/runs/${runId}/cycles`) },
      { label: 'GET cycles/1/days?offset=0&limit=10', run: () => call('GET', `/ib/runs/${runId}/cycles/1/days?offset=0&limit=10`) },
      { label: 'GET cycles/1/days?offset=360&limit=10', run: () => call('GET', `/ib/runs/${runId}/cycles/1/days?offset=360&limit=10`) },
      { label: `GET cycles/1/days/${day365} (the 365th day)`, run: () => call('GET', `/ib/runs/${runId}/cycles/1/days/${day365}`) },
      { label: 'GET run (context)', run: () => call('GET', `/ib/runs/${runId}`) },
      { label: 'POST settings, no key, no flip (context)', run: () => call('POST', `/ib/runs/${runId}/settings`, base) },
    ]

    const timeRows = async (): Promise<{ label: string; min: number; max: number }[]> => {
      const results: { label: string; min: number; max: number }[] = []
      for (const row of rows) {
        const ok = (res: Response) => res.status === 200 || res.status === 204
        const warm = await row.run()
        if (!ok(warm)) throw new Error(`${row.label}: ${warm.status} ${await warm.text()}`)
        const ms: number[] = []
        for (let i = 0; i < TIMED_CALLS; i++) {
          const t0 = process.hrtime.bigint()
          const res = await row.run()
          await res.clone().arrayBuffer()
          ms.push(Number((process.hrtime.bigint() - t0) / 1_000_000n))
          if (!ok(res)) throw new Error(`${row.label}: ${res.status} ${await res.text()}`)
          await row.verify?.(res)
        }
        results.push({ label: row.label, min: Math.min(...ms), max: Math.max(...ms) })
      }
      return results
    }
    const results = await timeRows()

    // The same routes on a run with many `resend` rows a day: each is a copy of the day's `morning` row (the orders stay the day's own).
    // They are inserted after every morning row, so log ids do not rise with the trade date; that does not change the timings.
    for (const d of sim.days) {
      for (let i = 1; i <= RESENDS_PER_DAY; i++) {
        await repos.ibDayLogRepo.insert({
          runId, tradeDate: d.date, kind: 'resend', parts: 'both', stateJson: d.stateJson, ordersJson: d.ordersJson, explainJson: d.explainJson, engineVersion: IB_ENGINE_VERSION,
          at: sentMoment(d.date, d.candles) + 60 * i,
        })
      }
    }
    const crowded = await timeRows()

    const count = async (sql: string): Promise<number> => Number(((await db.$client.query(sql)) as [any[], unknown])[0][0].n)
    const [versionRows] = (await db.$client.query('SELECT VERSION() AS v')) as [any[], unknown]
    const table = (heading: string, list: { label: string; min: number; max: number }[]): void => {
      console.log(`\n${heading}\nroute | min ms | max ms | over ${BAR_MS} ms`)
      for (const r of list) console.log(`${r.label} | ${r.min} | ${r.max} | ${r.max > BAR_MS ? 'OVER' : 'no'}`)
      console.log(`over the bar: ${list.filter((r) => r.max > BAR_MS).map((r) => r.label).join('; ') || 'none'}`)
    }
    table('one log row a day', results)
    table(`${RESENDS_PER_DAY} resend rows a day more (${await count(`SELECT COUNT(*) AS n FROM ib_day_logs WHERE run_id = ${runId}`)} log rows)`, crowded)
    console.log(`\ntrading days: ${TRADING_DAYS} (D ${orderDay}, sim days ${sim.days.length}, the last three before D not settled: from ${prevTradingDay(prevTradingDay(prevTradingDay(orderDay)))})`)
    const reverse = sim.days.map((d) => d.kind === 'reverse')
    const stretches = reverse.filter((r, i) => r && !reverse[i - 1]).length
    console.log(`days with fills: ${new Set(sim.fills.map((f) => f.filledOn)).size}; reverse days: ${reverse.filter(Boolean).length} in ${stretches} stretch(es); assumed days open: ${detail.pendingCount}`)
    console.log(`fills: ${await count(`SELECT COUNT(*) AS n FROM ib_fills WHERE run_id = ${runId}`)} (sim ${sim.fills.length})`)
    console.log(`log rows: ${await count(`SELECT COUNT(*) AS n FROM ib_day_logs WHERE run_id = ${runId}`)}`)
    console.log(`candles 30m: ${await count(`SELECT COUNT(*) AS n FROM price_bars WHERE bar_size = '30m'`)}, 1h: ${await count(`SELECT COUNT(*) AS n FROM price_bars WHERE bar_size = '1h'`)}`)
    console.log(`MariaDB ${versionRows[0].v}; ${os.cpus()[0]?.model}; Bun ${Bun.version}`)
  } finally {
    try { await closeDb() } catch { /* already closed */ }
    try {
      const p = await getDb(parentUrl)
      await p.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
      await closeDb()
    } catch (e) { console.error(`could not drop ${SCRATCH}:`, e) }
  }
}

try {
  await main()
} catch (err) {
  console.error(err)
  process.exitCode = 1
}
