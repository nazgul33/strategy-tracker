/**
 * Demo seed: a database of twelve Infinite Buying runs, a mean reversion and a VR run to look at in a browser, built with the real jobs and
 * routes, so that every page of the assumed-fills, screenshot-intake, candle-health and split-pause features has something to show. Not part of the tests; the operator smoke (scripts/e2e.ts) is the check.
 *
 *   bun scripts/demo-seed.ts [database] [--at <ISO instant>]      (from the repository root; MariaDB container st-mariadb-test on 127.0.0.1:3307)
 *
 * `database` defaults to st_demo_ib and must start with st_demo_: the script drops and recreates that database (no other one is touched),
 * applies the migrations, seeds the runs on fake tickers DEMOA..DEMON over the trading days that end "today" (New York), verifies them through
 * the in-process HTTP app and prints a table. The database stays for a server to be started against it.
 *   A  take-profit and a buy on one day, assumed     B  three kinds of days, one flagged     C  the cycle looks finished (assumed sell-out)
 *   D  many unsettled days, sent orders differ       E  closed with a day to settle           F  assumes from a later day
 *   G  screenshot fills waiting: one row of every label, made through the real intake (a fake vision endpoint answers the uploads, every
 *      upload sends a sample picture), and one kept screenshot with an edited, confirmed fill and a rejected one (Vision review page)
 *   H  blocked by a split the calendar lists for today (1 : 10), with a second entry five trading days ahead
 *   I  an early take-profit seen by a pre-market candle of today
 *   J  a take-profit filled after the close (seen by a post-market candle) and booked; today's orders cancelled by a pause and a resume
 *   K  an MR run a split of today paused: this morning's orders to cancel and a question
 *   L  a VR run the same, with its ladder to cancel
 *   M  an IB run a split paused after today's list went out: the list is voided
 *   N  an IB run whose price of today is still on the share count before a split: no list, and why
 *   and the states: DEMOX held for changed prices, DEMOY failing, and a refused split calendar read (twelve keys, unanswered)
 *
 * Without `--at` the real clock is used and the script refuses after 16:00 New York and on a day the market is closed, because then the real
 * "today" of a server is not the day the data were built for. `--at 2026-11-30T10:00:00-05:00` builds and verifies everything as of that
 * instant (the in-process app gets that clock; the same two refusals apply to the instant). A server started later runs on the real clock.
 *
 * To look at it (from the repository root, after `bun run --cwd apps/web build`):
 *   DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_demo_ib APP_PASSWORD=demo SESSION_SECRET=demo-secret PORT=8081 bun apps/server/src/main.ts
 * The tickers are fake: the real price provider's requests for them fail and are logged; the seeded closes stay as they are.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { applyMigrations, closeDb, getDb } from '../apps/server/src/db/client'
import { getRepos } from '../apps/server/src/db/repos'
import { makeInTransaction } from '../apps/server/src/db/transaction'
import { createApp, type HttpDeps } from '../apps/server/src/http/app'
import { makeCaptureRouting } from '../apps/server/src/wire/capture-route'
import { makeLiveSettings } from '../apps/server/src/wire/live-settings'
import { etTime, parseEnv, todayEt } from '../apps/server/src/wire/deps'
import { isTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { VisionFill } from './e2e-ctx'
import { check, checkCount, type Made, type Shared } from './demo-seed-kit'
import { storyG } from './demo-seed-capture'
import { storyA, storyB, storyC, storyD, storyE, storyF } from './demo-seed-runs'
import { startSplitPause, storyK, storyL, storyM, storyN, verifyPause } from './demo-seed-pause'
import { seedStates, storyH, storyI, storyJ, verifySplits } from './demo-seed-splits'
import { describe, verify } from './demo-seed-verify'
import { noHooks } from '../apps/server/test/no-hooks'

const PARENT_URL = 'mysql://root:test@127.0.0.1:3307/'
const DEFAULT_DB = 'st_demo_ib'

/**
 * The pictures the uploads send: sample broker screenshots, so that a screenshot link on the pages shows a picture (the fake vision answer decides
 * the fills, the picture is only what the owner sees). The same picture handed in twice for one run is a duplicate screenshot, so the n-th upload of
 * the seed takes the n-th file and a sixth upload is refused here, before it could be mistaken for a duplicate.
 */
const PICTURES = ['IMG_2109.jpg', 'IMG_2110.jpg', 'IMG_2111.jpg', 'IMG_2112.jpg', 'IMG_2113.jpg']
const PICTURE_DIR = 'resources/trade_images/mpop'

/** An ISO date and time that ends in `Z` or an offset of the form `+hh:mm`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** A refusal to start: its message is the whole report. */
class Refusal extends Error {}
const fail = (message: string): never => { throw new Refusal(message) }

/** The command line: the database name (default st_demo_ib, which must start with st_demo_) and the instant given by `--at`, if any. */
function parseArgs(args: string[]): { dbName: string; at: Date | null } {
  const atIndex = args.indexOf('--at')
  let at: Date | null = null
  if (atIndex >= 0) {
    const given = args[atIndex + 1] ?? ''
    // A date alone or a local time has no instant: only an offset (`Z` or `+hh:mm`) names one.
    at = ISO_INSTANT.test(given) ? new Date(given) : new Date(Number.NaN)
    if (Number.isNaN(at.getTime())) fail('--at needs an ISO instant with an offset, for example --at 2026-11-30T10:00:00-05:00')
  }
  const rest = atIndex < 0 ? args : args.filter((_, i) => i !== atIndex && i !== atIndex + 1)
  const unknown = rest.filter((a) => a.startsWith('--'))
  if (unknown.length > 0) fail(`unknown option ${unknown[0]}; usage: bun scripts/demo-seed.ts [database] [--at <ISO instant>]`)
  if (rest.length > 1) fail('usage: bun scripts/demo-seed.ts [database] [--at <ISO instant>]')
  const dbName = rest[0] ?? DEFAULT_DB
  if (!/^st_demo_[a-z0-9_]+$/.test(dbName)) fail(`refusing the database name '${dbName}': it must start with st_demo_ (letters, digits and underscores only); nothing was touched`)
  return { dbName, at }
}

async function main(): Promise<void> {
  const { dbName, at } = parseArgs(process.argv.slice(2))
  if (!existsSync('apps/server/db/migrations')) fail('run this from the repository root: bun scripts/demo-seed.ts')
  const instant = at ?? new Date()
  const today = todayEt(instant)
  if (!isTradingDay(today)) fail(`${today} is not a trading day in New York: the demo's "this morning" needs one`)
  if (etTime(instant) >= '16:00') fail(`it is ${etTime(instant)} in New York: after 16:00 the order day is the next trading day, so the clock would show another day. Use a time before 16:00 New York (for example --at ${today}T10:00:00-05:00).`)
  const P = (n: number): ISODate => {
    let d: ISODate = today
    for (let i = 0; i < n; i++) d = prevTradingDay(d)
    return d
  }

  // database
  let db = await getDb(PARENT_URL)
  await db.$client.query(`DROP DATABASE IF EXISTS \`${dbName}\``)
  await db.$client.query(`CREATE DATABASE \`${dbName}\``)
  await closeDb()
  db = await getDb(PARENT_URL + dbName)
  await applyMigrations(db)
  const repos = getRepos(db)
  await repos.settingsRepo.set('digestLang', 'en')
  console.log(`database ${dbName} created, migrations applied; today ${today}${at ? ` (as of ${at.toISOString()})` : ''}, previous trading days ${[1, 2, 3, 4, 5, 6, 7, 8].map(P).join(', ')}`)

  // a fake vision endpoint for the uploads of story G: it answers with the fills the story sets
  let visionFills: VisionFill[] = []
  const vision = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      await req.json().catch(() => null)
      return Response.json({ choices: [{ message: { content: JSON.stringify({ fills: visionFills }) } }] })
    },
  })
  const visionUrl = `http://127.0.0.1:${vision.port}/v1`

  try {
    // the in-process HTTP app (the kits move its clock for each story and put it back; with `--at` it is the instant's clock)
    const sent: { text: string }[] = []
    const live = makeLiveSettings({ settingsRepo: repos.settingsRepo, env: { visionBaseUrl: visionUrl, visionModel: 'demo-vision', visionApiKey: 'demo-key', digestLang: 'en' } })
    const http: HttpDeps = {
      repos: repos as unknown as HttpDeps['repos'],
      inTransaction: makeInTransaction(db),
      password: 'demo',
      sessionSecret: 'demo-session-secret',
      today: at ? () => today : todayEt,
      ...(at ? { now: () => at } : {}),
      defaultSettings: { defaultCostPpm: parseEnv({ DATABASE_URL: 'x', APP_PASSWORD: 'x', SESSION_SECRET: 'x' }).defaultCostPpm },
      live,
      triggerMorning: async () => 'unused',
      splitHooks: noHooks,
      fetchDailyBars: async () => [],
      allowedChatIds: [], // as the server runs without a Telegram token: notices are recorded for the web, sends are only logged
      send: async (_chat, text) => { sent.push({ text }) },
      routeCapture: (request, emit) => routeCapture(request, emit),
    }
    const routeCapture = makeCaptureRouting({ maskScreenshots: false,
      repos: repos as never,
      getVision: live.vision,
      today: () => http.today(),
    })
    const realNow = http.now
    const realToday = http.today
    const app = createApp(http)
    const login = await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'demo' }) })
    const { token } = (await login.json()) as { token: string }
    const req = async (method: string, path: string, body?: unknown, tk?: string): Promise<Response> =>
      app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
    let uploads = 0
    const upload: Shared['upload'] = async (runId, name, fills) => {
      const file = PICTURES[uploads++]
      if (file === undefined) throw new Error(`the seed has ${PICTURES.length} sample pictures and no more for the upload ${name}`)
      const form = new FormData()
      form.append('image', new File([await Bun.file(join(PICTURE_DIR, file)).arrayBuffer()], `${name}.jpg`, { type: 'image/jpeg' }))
      form.append('runId', String(runId))
      visionFills = fills
      try {
        const res = await app.request('/api/captures', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
        check(res.status === 200, `upload ${name} -> 200 (got ${res.status})`)
        return ((await res.json()) as { events: any[] }).events
      } finally {
        visionFills = []
      }
    }
    const s: Shared = { db, repos, http, c: { ok: check, req, token }, sent, today, at: instant, P, upload }

    const made: Made[] = []
    for (const story of [storyA, storyB, storyC, storyD, storyE, storyF, storyG, storyH, storyI, storyJ]) {
      const m = await story(s)
      made.push(m)
      console.log(`  seeded ${m.label}: #${m.id} ${m.name}`)
    }
    await seedStates(s)
    console.log('  seeded the states: DEMOX held, DEMOY failing, a refused split calendar read')

    // verification on the seed's own clock: the kits restored http.now / http.today
    check(http.now === realNow && http.today === realToday, at ? 'the HTTP deps run on the --at clock again' : 'the HTTP deps run on the real clock again')
    try {
      await verify(s, made, app, token)
      await verifySplits(s, made)
    } catch (e) {
      await describe(s, made, app, token, dbName) // what the pages hold, to see why a check failed
      throw e
    }
    // The split pause stories come after those checks: they store the settings a split pause reads, and add two IB runs to the lists checked above.
    await startSplitPause(s)
    const paused: Made[] = []
    // IB first: its morning job re-checks the closes of every paused run, with that story's fake prices.
    for (const story of [storyM, storyN, storyK, storyL]) {
      const m = await story(s)
      paused.push(m)
      console.log(`  seeded ${m.label}: #${m.id} ${m.name}`)
    }
    await verifyPause(s, paused)
    await describe(s, [...made, ...paused], app, token, dbName)
    console.log(`\n${checkCount()} checks passed; database ${dbName} is left in place`)
  } finally {
    vision.stop(true)
  }
  await closeDb()
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e)
  if (!(e instanceof Refusal || (e instanceof Error && e.message.startsWith('DEMO CHECK FAILED')))) console.error(e)
  try { await closeDb() } catch { /* ignore */ }
  process.exit(1)
})
